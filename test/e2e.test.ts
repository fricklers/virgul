import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, test, type TestContext } from 'node:test';
import { browserPath } from './browser.ts';
import { chromium, type BrowserContext, type CDPSession, type Page } from 'playwright';

const DOCS = 'https://docs.google.com/document/d/1/edit';
const SHOTS = '/tmp/playwright-mcp/virgul';
const HTML = `<!doctype html><meta charset="utf-8"><title>Fixture</title>
<style>body{font:16px/1.5 system-ui;padding:24px}textarea,input,#rich{display:block;width:460px;margin:0 0 20px;padding:10px;font:inherit;border:1px solid #999}textarea{height:80px}</style>
<textarea id="area"></textarea><input id="line"><input id="secret" type="password"><input id="shown" name="password" type="text">
<div id="rich" contenteditable></div><dialog id="modal"><textarea id="inside"></textarea></dialog>`;

let server: Server;
let origin = '';
let executablePath = '';

before(async () => {
  await mkdir(SHOTS, { recursive: true });
  executablePath = await browserPath();
  server = createServer((_, response) => response.setHeader('content-type', 'text/html').end(HTML));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(() => server.close());

type Session = { context: BrowserContext; page: Page; cdp: CDPSession; outside: string[] };
type Node = {
  nodeId: number;
  nodeName: string;
  nodeValue: string;
  attributes?: string[];
  children?: Node[];
  shadowRoots?: Node[];
};

async function openPopup(context: BrowserContext, url = origin): Promise<Page> {
  const popup = await context.newPage();
  await popup.setViewportSize({ width: 292, height: 440 });
  await popup.addInitScript((address) => {
    Object.defineProperty(chrome.tabs, 'query', { value: () => Promise.resolve([{ url: address }]) });
  }, url);
  await popup.goto(`chrome-extension://${new URL(context.serviceWorkers()[0]?.url() ?? '').hostname}/popup.html`);
  await popup.getByText(/^(Check (?!all)|Not available)/).waitFor();
  return popup;
}

const registered = (context: BrowserContext): Promise<string[]> =>
  context.serviceWorkers()[0]?.evaluate(async () => {
    const [script] = await chrome.scripting.getRegisteredContentScripts({ ids: ['site'] });
    return (script?.matches ?? []).toSorted();
  }) ?? Promise.resolve([]);

async function approve(context: BrowserContext, origins: string[]): Promise<void> {
  const id = new URL(context.serviceWorkers()[0]?.url() ?? '').hostname;
  const settings = await context.newPage();
  await settings.goto('chrome://extensions');
  await settings.evaluate(
    async ({ id: extension, origins: wanted }) => {
      const { developerPrivate } = chrome as unknown as {
        developerPrivate: { addHostPermission: (extension: string, origin: string) => Promise<void> };
      };
      for (const origin of wanted) await developerPrivate.addHostPermission(extension, origin);
    },
    { id, origins },
  );
  await settings.close();
}

async function switchOn(context: BrowserContext): Promise<void> {
  const popup = await openPopup(context);
  await popup.getByRole('switch', { name: 'Check 127.0.0.1' }).check();
  await waitFor('site access', async () => (await registered(context)).includes('http://127.0.0.1/*'));
  await popup.close();
}

async function open(t: TestContext, extension = resolve('dist'), on = true): Promise<Session> {
  const profile = await mkdtemp(join(tmpdir(), 'virgul-'));
  const context = await chromium.launchPersistentContext(profile, {
    executablePath,
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  t.after(async () => {
    await context.close();
    await rm(profile, { recursive: true });
  });
  const outside: string[] = [];
  context.on('request', (request) => {
    if (![origin, 'chrome-extension://', 'chrome://'].some((known) => request.url().startsWith(known)))
      outside.push(request.url());
  });
  if (context.serviceWorkers().length === 0) await context.waitForEvent('serviceworker');
  await approve(context, ['http://127.0.0.1/*', 'https://127.0.0.1/*']);
  if (on) await switchOn(context);
  const page = await context.newPage();
  await page.goto(origin);
  return { context, page, cdp: await context.newCDPSession(page), outside };
}

async function openDocs(t: TestContext, on = true): Promise<Session> {
  const session = await open(t, resolve('dist'), false);
  const { context, page } = session;
  const scripts = async (): Promise<number> =>
    (await context.serviceWorkers()[0]?.evaluate(() => chrome.scripting.getRegisteredContentScripts()))?.length ?? 0;
  await waitFor('Docs scripts', async () => (await scripts()) === 3);
  if (!on) {
    await context.serviceWorkers()[0]?.evaluate(() => chrome.storage.local.set({ sites: [] }));
    await waitFor('no scripts', async () => (await scripts()) === 0);
  }
  const body = await readFile('test/docs.html', 'utf8');
  await context.route(/^https:\/\/docs\.google\.com\/document\//, (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body }),
  );
  await page.goto(DOCS);
  await page.mouse.click(300, 300);
  session.outside.length = 0;
  return session;
}

const docsText = (page: Page): Promise<string> =>
  page.evaluate(() => (window as unknown as { fake: { text: string } }).fake.text);
const fakeDocs = (page: Page, change: object): Promise<void> =>
  page.evaluate((next) => void Object.assign((window as unknown as { fake: object }).fake, next), change);

async function overlayNodes(cdp: CDPSession): Promise<Node[]> {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const all: Node[] = [];
  const visit = (node: Node, inside: boolean): void => {
    if (inside) all.push(node);
    for (const child of node.children ?? []) visit(child, inside);
    for (const shadow of node.shadowRoots ?? []) visit(shadow, inside || node.nodeName === 'DIV');
  };
  visit(root, false);
  return all;
}

const hasClass = (node: Node, name: string): boolean => (node.attributes?.[1] ?? '').split(' ').includes(name);
const label = (node: Node): string => node.nodeValue || (node.children ?? []).map(label).join('');

async function waitFor<T>(what: string, probe: () => Promise<T | undefined | false>): Promise<T> {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    const value = await probe();
    if (value) return value;
    await new Promise((done) => setTimeout(done, 60));
  }
  throw new Error(`Timed out waiting for ${what}`);
}

const lines = async (cdp: CDPSession): Promise<Node[]> =>
  (await overlayNodes(cdp)).filter((node) => hasClass(node, 'line'));
const waitLines = (cdp: CDPSession, count: number): Promise<Node[]> =>
  waitFor(`${count} underlines`, async () => {
    const found = await lines(cdp);
    return found.length === count && (count > 0 ? found : [...found, { nodeId: 0, nodeName: '', nodeValue: '' }]);
  });

async function center(cdp: CDPSession, node: Node): Promise<[number, number]> {
  const { model } = await cdp.send('DOM.getBoxModel', { nodeId: node.nodeId });
  const [x1, y1, x2, , , y3] = model.border as [number, number, number, number, number, number];
  return [(x1 + x2) / 2, (y1 + y3) / 2];
}

async function clickLine({ page, cdp }: Session, index = 0): Promise<void> {
  const [x, y] = await waitFor(`underline ${index}`, async () => {
    const target = (await lines(cdp))[index];
    return target && center(cdp, target).catch(() => undefined);
  });
  await page.mouse.click(x, y - 5);
}

async function clickButton({ page, cdp }: Session, text: string): Promise<void> {
  const button = await waitFor(`button ${text}`, async () =>
    (await overlayNodes(cdp)).find((node) => node.nodeName === 'BUTTON' && label(node) === text),
  );
  await page.mouse.click(...(await center(cdp, button)));
}

describe('extension', { concurrency: 3 }, () => {
  test('textarea: underline, fix, undo', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    await page.click('#area');
    await page.keyboard.type('She dont like apples. The colour is nice.');
    await waitLines(cdp, 2);
    await clickLine(session);
    await waitFor('card', async () => (await overlayNodes(cdp)).some((node) => hasClass(node, 'card')));
    await page.screenshot({ path: `${SHOTS}/textarea.png` });
    await clickButton(session, "don't");
    await waitFor('fix', async () => (await page.inputValue('#area')).startsWith("She don't like"));
    await waitLines(cdp, 1);
    await page.keyboard.press('Meta+z');
    assert.match(await page.inputValue('#area'), /^She dont like/);
    assert.deepEqual(session.outside, []);
  });

  test('the card opens on hover, stays while the pointer is on it and closes after it leaves', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    const card = async (): Promise<boolean> => (await overlayNodes(cdp)).some((node) => hasClass(node, 'card'));
    await page.click('#area');
    await page.keyboard.type('I like this replacment a lot.');
    const [line] = await waitLines(cdp, 1);
    assert.ok(line);
    const [x, y] = await center(cdp, line);
    await page.mouse.move(x, y - 5);
    await waitFor('card', card);
    await page.screenshot({ path: `${SHOTS}/hover.png` });
    const shown = (await overlayNodes(cdp)).find((node) => hasClass(node, 'card'));
    assert.equal(shown && label(shown), 'replacementrepaymentreplacementsAdd to dictionaryIgnore');
    const fix = (await overlayNodes(cdp)).find((node) => node.nodeName === 'BUTTON');
    assert.ok(fix);
    await page.mouse.move(...(await center(cdp, fix)), { steps: 4 });
    await page.waitForTimeout(500);
    assert.equal(await card(), true);
    await page.mouse.move(x + 300, y + 300);
    await waitFor('closed card', async () => !(await card()));
    await page.mouse.move(x, y - 5);
    await clickButton(session, 'replacement');
    await waitFor('fix', async () => (await page.inputValue('#area')) === 'I like this replacement a lot.');
  });

  test('underlines appear while typing continues, stay put and skip the word being typed', async (t) => {
    const { page, cdp } = await open(t);
    await page.click('#area');
    await page.keyboard.type('Warm up the checker first. ');
    await page.waitForTimeout(1500);
    let typing = true;
    const counts: number[] = [];
    const typed = page.keyboard
      .type('My colleagues was very helpful last week and we finished the work before the evening came', { delay: 70 })
      .then(() => (typing = false));
    while (typing) {
      const found = await lines(cdp);
      if (typing) counts.push(found.length);
    }
    await typed;
    const first = counts.indexOf(1);
    assert.ok(
      first > 0 && first < counts.length / 2,
      `first at ${first} of ${counts.length}, seen ${[...new Set(counts)].join()}`,
    );
    assert.ok(
      counts.slice(first).every((count) => count === 1),
      `first at ${first} of ${counts.length}, seen ${[...new Set(counts)].join()}`,
    );
  });

  test('the last word is checked without punctuation or a space after it', async (t) => {
    const { page, cdp } = await open(t);
    for (const text of ['replacment', 'I want a replacment', 'He can sings', 'My colleagues was']) {
      await page.fill('#area', '');
      await waitLines(cdp, 0);
      await page.click('#area');
      await page.keyboard.type(text);
      await waitLines(cdp, 1).catch(() => assert.fail(text));
    }
  });

  test('grammar model: a suggestion goes when its sentence changes while others are still waiting', async (t) => {
    const { page, cdp } = await open(t);
    const others = Array.from({ length: 90 }, (_, index) => `Room ${index} is on the second floor of the building.`);
    await page.fill('#area', `My colleagues was very helpful last week. ${others.join(' ')}`);
    await page.evaluate(() => {
      const area = document.querySelector<HTMLTextAreaElement>('#area');
      area?.focus();
      area?.setSelectionRange(13, 13);
      area?.scrollTo(0, 0);
    });
    await waitLines(cdp, 1);
    await page.keyboard.press('Backspace');
    await page.waitForTimeout(700);
    assert.equal((await lines(cdp)).length, 0);
  });

  test('hover works again after a clicked card closes by itself', async (t) => {
    const session = await open(t);
    const { context, page, cdp } = session;
    const card = async (): Promise<boolean> => (await overlayNodes(cdp)).some((node) => hasClass(node, 'card'));
    await page.click('#area');
    await page.keyboard.type('My colleagues was very helpful. I like this replacment.');
    await waitLines(cdp, 2);
    await page.waitForTimeout(800);
    const found = await lines(cdp);
    const spelling = found.find((node) => hasClass(node, 'spelling'));
    const grammar = found.findIndex((node) => !hasClass(node, 'spelling'));
    assert.ok(spelling);
    const [x, y] = await center(cdp, spelling);
    await clickLine(session, grammar);
    await waitFor('card', card);
    await context.serviceWorkers()[0]?.evaluate(() => chrome.storage.local.set({ model: false }));
    await waitFor('closed card', async () => !(await card()));
    await page.mouse.move(x, y - 5);
    await waitFor('hover card', card);
  });

  test('grammar model: finds what the rules miss and can be switched off', async (t) => {
    const session = await open(t);
    const { context, page, cdp } = session;
    const worker = context.serviceWorkers()[0];
    assert.ok(worker);
    await page.click('#area');
    await page.keyboard.type('My colleagues was very helpful last week.');
    await waitLines(cdp, 1);
    await page.screenshot({ path: `${SHOTS}/model.png` });
    await clickLine(session);
    await clickButton(session, 'were');
    await waitFor('fix', async () => (await page.inputValue('#area')).startsWith('My colleagues were'));

    const popup = await context.newPage();
    await popup.setViewportSize({ width: 292, height: 260 });
    await popup.goto(`chrome-extension://${new URL(worker.url()).hostname}/popup.html`);
    await popup.getByRole('switch', { name: 'Deeper grammar check' }).uncheck();
    await popup.screenshot({ path: `${SHOTS}/popup-model.png` });
    await page.bringToFront();
    await page.fill('#area', '');
    await page.click('#area');
    await page.keyboard.type('The files was sent on Monday. She dont know.');
    await waitLines(cdp, 1);
    await page.waitForTimeout(1500);
    assert.equal((await lines(cdp)).length, 1);
    assert.deepEqual(session.outside, []);
  });

  test('grammar model: checks text that was already there and closes a card it no longer backs', async (t) => {
    const session = await open(t);
    const { context, page, cdp } = session;
    const card = async (): Promise<boolean> => (await overlayNodes(cdp)).some((node) => hasClass(node, 'card'));
    await page.evaluate(() => {
      const area = document.querySelector<HTMLTextAreaElement>('#area');
      if (area) area.value = 'My colleagues was very helpful last week.';
    });
    await page.focus('#area');
    await waitLines(cdp, 1);
    await clickLine(session);
    await waitFor('card', card);
    const worker = context.serviceWorkers()[0];
    assert.ok(worker);
    await worker.evaluate(() => chrome.storage.local.set({ model: false }));
    await waitLines(cdp, 0);
    await waitFor('closed card', async () => !(await card()));
    await worker.evaluate(() => chrome.storage.local.set({ model: true }));
    await waitLines(cdp, 1);
  });

  test('grammar model: another tab does not stop a long check', async (t) => {
    const { context, page, cdp } = await open(t);
    const other = await context.newPage();
    await other.goto(origin);
    const fine = Array.from({ length: 30 }, (_, index) => `Room ${index} is on the second floor of the building.`);
    await page.bringToFront();
    await page.evaluate(
      (text) => {
        const area = document.querySelector<HTMLTextAreaElement>('#area');
        if (!area) return;
        area.style.height = '600px';
        area.value = text;
      },
      `${fine.join(' ')} The files was sent on Monday.`,
    );
    await page.focus('#area');
    await page.waitForTimeout(700);
    await other.bringToFront();
    await other.click('#area');
    await other.keyboard.type('My colleagues was very helpful last week.');
    await waitLines(await context.newCDPSession(other), 1);
    await page.bringToFront();
    await waitLines(cdp, 1);
  });

  test('a broken model is reported and the other checks keep working', async (t) => {
    const broken = await mkdtemp(join(tmpdir(), 'virgul-broken-'));
    t.after(() => rm(broken, { recursive: true }));
    await cp('dist', broken, { recursive: true });
    await writeFile(join(broken, 'grammar.onnx'), 'not a model');
    const session = await open(t, broken);
    const { context, page, cdp } = session;
    await page.click('#area');
    await page.keyboard.type('She dont know. The files was sent on Monday.');
    await waitLines(cdp, 1);
    const worker = context.serviceWorkers()[0];
    assert.ok(worker);
    await waitFor('badge', async () => (await worker.evaluate(() => chrome.action.getBadgeText({}))) === '!');
    assert.match(await worker.evaluate(() => chrome.action.getTitle({})), /grammar model stopped working/);
    await page.keyboard.type(' Lets go.');
    await waitLines(cdp, 2);
  });

  test('grammar rules: missing words and wrong words are fixed in place', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    await page.click('#area');
    await page.keyboard.type('She is engineer here. Can you explain me this?');
    await waitLines(cdp, 2);
    await clickLine(session, 1);
    await clickButton(session, 'explain this to me');
    await waitLines(cdp, 1);
    await clickLine(session);
    await page.screenshot({ path: `${SHOTS}/rule.png` });
    await clickButton(session, 'an engineer');
    await waitFor(
      'fixes',
      async () => (await page.inputValue('#area')) === 'She is an engineer here. Can you explain this to me?',
    );
  });

  test('single-line input and native dialog', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    await page.click('#line');
    await page.keyboard.type('This is an test.');
    await waitLines(cdp, 1);
    await clickLine(session);
    await clickButton(session, 'a');
    await waitFor('fix', async () => (await page.inputValue('#line')) === 'This is a test.');
    await page.evaluate(() => document.querySelector<HTMLDialogElement>('#modal')?.showModal());
    await page.click('#inside');
    await page.keyboard.type('She dont know.');
    await waitLines(cdp, 1);
    await clickLine(session);
    await clickButton(session, "don't");
    await waitFor('dialog fix', async () => (await page.inputValue('#inside')) === "She don't know.");
  });

  test('rich text: fix keeps formatting, code and other languages are skipped', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    await page.evaluate(() => {
      const rich = document.querySelector('#rich');
      if (rich)
        rich.innerHTML =
          '<p>She <b>dont</b> like apples.</p><p>Run <code>instal_pkgg</code> now.</p><p>Merhaba, yarın toplantı saat kaçta?</p>';
    });
    await page.click('#rich');
    await waitLines(cdp, 1);
    await page.screenshot({ path: `${SHOTS}/rich.png` });
    await clickLine(session);
    await clickButton(session, "don't");
    await waitFor('fix', async () => (await page.innerHTML('#rich')).includes("<b>don't</b>"));
    await waitLines(cdp, 0);
  });

  test('dictionary and site switch work through the popup', async (t) => {
    const session = await open(t);
    const { context, page, cdp } = session;
    await page.click('#area');
    await page.keyboard.type('We use fricklerzz at the office.');
    await waitLines(cdp, 1);
    await clickLine(session);
    await clickButton(session, 'Add to dictionary');
    await waitLines(cdp, 0);
    const id = new URL(context.serviceWorkers()[0]?.url() ?? '').hostname;
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await popup.getByText('fricklerzz', { exact: true }).waitFor();
    await popup.setViewportSize({ width: 292, height: 300 });
    await popup.screenshot({ path: `${SHOTS}/popup.png` });
    await popup.evaluate(() => chrome.storage.local.set({ sites: [] }));
    await page.bringToFront();
    await page.fill('#area', 'She dont like it.');
    await page.waitForTimeout(1200);
    assert.equal((await lines(cdp)).length, 0);
    await popup.evaluate(() => chrome.storage.local.set({ sites: ['127.0.0.1'] }));
    await waitLines(cdp, 1);
    const blocked = await popup.evaluate(() =>
      fetch('https://example.com/').then(
        () => 'sent',
        () => 'blocked',
      ),
    );
    assert.equal(blocked, 'blocked');
  });

  test('a site is untouched until it is switched on, then works in the open tab', async (t) => {
    const { context, page, cdp } = await open(t, resolve('dist'), false);
    assert.deepEqual(
      await waitFor('default sites', async () => {
        const found = await registered(context);
        return found.length > 0 && found;
      }),
      ['https://app.notion.com/*', 'https://docs.google.com/*', 'https://mail.google.com/*'],
    );
    await page.click('#area');
    await page.keyboard.type('She dont know.');
    await page.waitForTimeout(1200);
    assert.equal(await page.locator('[popover]').count(), 0);
    const popup = await openPopup(context);
    const site = popup.getByRole('switch', { name: 'Check 127.0.0.1' });
    const model = popup.getByRole('switch', { name: 'Deeper grammar check' });
    assert.equal(await site.isChecked(), false);
    assert.equal(await model.isEnabled(), false);
    assert.equal(await model.isChecked(), true);
    await popup.screenshot({ path: `${SHOTS}/popup-site-off.png` });
    await popup.getByText('Check 127.0.0.1').click();
    await page.bringToFront();
    await waitLines(cdp, 1);
    assert.equal(await model.isEnabled(), true);
    await popup.screenshot({ path: `${SHOTS}/popup-site-on.png` });
    await popup.getByRole('button', { name: 'Remove 127.0.0.1' }).click();
    await waitLines(cdp, 0);
    await waitFor('access given up', () =>
      popup.evaluate(async () => !(await chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] }))),
    );
    assert.equal(await site.isChecked(), false);
    await site.check();
    await waitLines(cdp, 1);
    assert.equal(await page.locator('[popover]').count(), 1);
    for (const name of ['mail.google.com', 'docs.google.com', 'app.notion.com', '127.0.0.1'])
      await popup.getByRole('button', { name: `Remove ${name}` }).click();
    await waitFor('nothing registered', async () => (await registered(context)).length === 0);
    await popup.getByText('None yet.').waitFor();
  });

  test('all websites can be switched on, with exceptions, and off again', async (t) => {
    const { context, page, cdp } = await open(t, resolve('dist'), false);
    await page.click('#area');
    await page.keyboard.type('She dont know.');
    await approve(context, ['http://*/*', 'https://*/*']);
    const popup = await openPopup(context);
    const all = popup.getByRole('switch', { name: 'Check all websites' });
    const site = popup.getByRole('switch', { name: 'Check 127.0.0.1' });
    assert.equal(await all.isChecked(), false);
    await all.check();
    await waitLines(cdp, 1);
    await waitFor('site on', () => site.isChecked());
    assert.equal(await popup.getByText('Websites', { exact: true }).isVisible(), false);
    await popup.screenshot({ path: `${SHOTS}/popup-all.png` });
    await site.uncheck();
    await waitLines(cdp, 0);
    await site.check();
    await waitLines(cdp, 1);
    await all.uncheck();
    await waitLines(cdp, 0);
    await waitFor('only the chosen sites', async () => (await registered(context)).length === 3);
    await popup.getByText('mail.google.com', { exact: true }).waitFor();
  });

  test('a form embedded from another site is only read when that site is on too', async (t) => {
    const { context, page } = await open(t, resolve('dist'), false);
    const worker = context.serviceWorkers()[0];
    assert.ok(worker);
    await approve(context, ['http://*/*', 'https://*/*']);
    const popup = await openPopup(context);
    const all = popup.getByRole('switch', { name: 'Check all websites' });
    await all.check();
    await waitFor('all sites', async () => (await registered(context)).includes('http://*/*'));
    await all.uncheck();
    await waitFor('the default sites', async () => (await registered(context)).includes('https://mail.google.com/*'));
    await popup.close();
    await page.bringToFront();
    await worker.evaluate(() => {
      const seen: unknown[] = [];
      Object.assign(globalThis, { seen });
      chrome.runtime.onMessage.addListener((message) => void seen.push(message));
    });
    const seen = (): Promise<unknown[]> => worker.evaluate(() => (globalThis as unknown as { seen: unknown[] }).seen);
    const embedded = origin.replace('127.0.0.1', 'localhost');
    await page.evaluate(async (src) => {
      const frame = document.createElement('iframe');
      frame.src = src;
      const loaded = new Promise((done) => frame.addEventListener('load', done));
      document.body.prepend(frame);
      await loaded;
    }, embedded);
    await switchOn(context);
    await page.bringToFront();
    const area = page.frameLocator('iframe').locator('#area');
    const asked = await waitFor('the frame to ask', async () => {
      await area.blur();
      await area.click();
      const found = await seen();
      return found.length > 0 && found;
    });
    assert.deepEqual(asked[0], { type: 'site', host: '127.0.0.1' });
    await page.keyboard.type('She dont know.');
    await page.waitForTimeout(1200);
    const texts = async (): Promise<unknown[]> =>
      (await seen()).filter((message) => typeof message === 'object' && message !== null && 'text' in message);
    assert.deepEqual(await texts(), []);
    await worker.evaluate(() => chrome.storage.local.set({ sites: ['127.0.0.1', 'localhost'] }));
    await waitFor('the text to be checked', async () => (await texts()).length > 0);
  });

  test('a refused permission leaves the site off', async (t) => {
    const { context } = await open(t, resolve('dist'), false);
    const popup = await openPopup(context);
    await popup.evaluate(() => {
      Object.defineProperty(chrome.permissions, 'request', { value: () => Promise.resolve(false) });
    });
    for (const name of ['Check 127.0.0.1', 'Check all websites']) {
      const toggle = popup.getByRole('switch', { name });
      await toggle.click();
      await waitFor('switch back off', async () => !(await toggle.isChecked()));
    }
    assert.equal((await registered(context)).length, 3);
    assert.equal(await popup.evaluate(async () => Object.keys(await chrome.storage.local.get()).length), 0);
  });

  test('Google Docs: underlines the right words and applies fixes', async (t) => {
    const session = await openDocs(t);
    const { page, cdp } = session;
    await page.keyboard.type('Meeting notes');
    await page.keyboard.press('Enter');
    await page.keyboard.type(
      'We talked for a while and then agreed that my colleague Sam likes this replacment a lot.',
    );
    const [line] = await waitLines(cdp, 1);
    assert.ok(line);
    const [x] = await center(cdp, line);
    const expected = await page.evaluate(() => {
      const label = [...document.querySelectorAll('text')].find((node) => node.textContent?.includes('replacment'));
      const start = label?.textContent?.indexOf('replacment') ?? 0;
      const from = label?.getStartPositionOfChar(start).x ?? 0;
      const to = label?.getEndPositionOfChar(start + 'replacment'.length - 1).x ?? 0;
      return (from + to) / 2;
    });
    assert.ok(Math.abs(x - expected) < 2, `${x} is not ${expected}`);
    await page.screenshot({ path: `${SHOTS}/docs.png` });
    await clickLine(session);
    await clickButton(session, 'replacement');
    await waitFor('fix', async () => (await docsText(page)).includes('likes this replacement a lot.'));
    await waitLines(cdp, 0);
    await page.keyboard.type('!');
    assert.match((await docsText(page)).slice(1), /^Meeting notes\nWe talked .* this replacement! a lot\.\n$/);
    assert.deepEqual(session.outside, []);
  });

  test('Google Docs: a word that has to go is removed without touching its neighbors', async (t) => {
    const session = await openDocs(t);
    await session.page.keyboard.type('I saw the the house.');
    await waitLines(session.cdp, 1);
    await clickLine(session);
    const button = await waitFor('fix button', async () =>
      (await overlayNodes(session.cdp)).find((node) => node.nodeName === 'BUTTON'),
    );
    await session.page.mouse.click(...(await center(session.cdp, button)));
    await waitFor('fix', async () => (await docsText(session.page)) === '\u0003I saw the house.\n');
  });

  test('Google Docs: links stay untouched and a paste that Docs ignores is not repeated', async (t) => {
    const session = await openDocs(t);
    const { page, cdp } = session;
    await page.keyboard.type('She dont know.');
    await waitLines(cdp, 1);
    await fakeDocs(page, { links: [{ start: 1, end: 10 }] });
    await waitLines(cdp, 0);
    await fakeDocs(page, { links: [], ignorePaste: true });
    await waitLines(cdp, 1);
    await clickLine(session);
    await clickButton(session, "don't");
    await page.waitForTimeout(2000);
    assert.equal(await docsText(page), '\u0003She dont know.\n');
    assert.equal(
      await page.evaluate(() => (window as unknown as { fake: { setSelections: number } }).fake.setSelections),
      1,
    );
  });

  test('Google Docs: checking survives a visit to another field and stops in a view-only document', async (t) => {
    const { page, cdp } = await openDocs(t);
    await page.keyboard.type('She dont know.');
    await waitLines(cdp, 1);
    await page.evaluate(() => {
      document.querySelector<HTMLElement>('#title')?.focus();
      document.querySelector('iframe')?.contentDocument?.querySelector<HTMLElement>('[contenteditable]')?.focus();
    });
    await page.keyboard.type(' He dont care.');
    await waitLines(cdp, 2);
    await page.evaluate(() => document.querySelector('#docs-toolbar-mode-switcher')?.remove());
    await waitLines(cdp, 0);
  });

  test('Google Docs: an open document is not read while Docs is switched off', async (t) => {
    const { context, page, cdp } = await openDocs(t);
    const reads = (): Promise<number> =>
      page.evaluate(() => (window as unknown as { fake: { reads: number } }).fake.reads);
    const setSites = (sites: string[]): Promise<void> | undefined =>
      context.serviceWorkers()[0]?.evaluate((next) => chrome.storage.local.set({ sites: next }), sites);
    await page.keyboard.type('She dont know.');
    await waitLines(cdp, 1);
    await setSites([]);
    await waitLines(cdp, 0);
    await page.waitForTimeout(300);
    const before = await reads();
    await page.keyboard.type(' He dont care.');
    await page.mouse.click(300, 300);
    await page.waitForTimeout(1500);
    assert.equal(await reads(), before);
    await setSites(['docs.google.com']);
    await waitLines(cdp, 2);
  });

  test('Google Docs: nothing is loaded when it is switched off, and Sheets is not available', async (t) => {
    const { context, page } = await openDocs(t, false);
    await page.waitForTimeout(500);
    assert.equal(await page.evaluate(() => '_docs_annotate_canvas_by_ext' in window), false);
    const sheet = await openPopup(context, 'https://docs.google.com/spreadsheets/d/1/edit');
    await sheet.getByText('Not available on this page').waitFor();
    assert.equal(await sheet.getByRole('switch').count(), 2);
    const popup = await openPopup(context, DOCS);
    await popup.getByRole('switch', { name: 'Check docs.google.com' }).check();
    await popup.getByText('Reload this document to start checking it.').waitFor();
  });

  test('a fix never lands in another field when focus moves', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    await page.fill('#area', 'keep this');
    await page.click('#rich');
    await page.keyboard.type('She dont know.');
    await waitLines(cdp, 1);
    await page.evaluate(() =>
      document.addEventListener('selectionchange', () => {
        if (document.getSelection()?.toString() !== 'dont') return;
        const area = document.querySelector<HTMLTextAreaElement>('#area');
        area?.focus();
        area?.select();
        document.title = 'moved';
      }),
    );
    await clickLine(session);
    await clickButton(session, "don't");
    await page.waitForFunction(() => document.title === 'moved');
    await page.waitForTimeout(200);
    assert.equal(await page.inputValue('#area'), 'keep this');
    assert.equal(await page.textContent('#rich'), 'She dont know.');
  });

  test('a fix is dropped when the selection moves inside the same editor', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    await page.click('#rich');
    await page.keyboard.type('She dont know.');
    await waitLines(cdp, 1);
    await page.evaluate(() =>
      document.addEventListener('selectionchange', () => {
        const selection = document.getSelection();
        const text = selection?.anchorNode;
        if (!selection || !text || selection.toString() !== 'dont') return;
        selection.setBaseAndExtent(text, 9, text, 13);
        document.title = 'moved';
      }),
    );
    await clickLine(session);
    await clickButton(session, "don't");
    await page.waitForFunction(() => document.title === 'moved');
    await page.waitForTimeout(200);
    assert.equal(await page.textContent('#rich'), 'She dont know.');
  });

  test('a fix is dropped when the selection grows over a line break, paragraph or image', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    await page.evaluate(() =>
      document.addEventListener('selectionchange', () => {
        const selection = document.getSelection();
        const rich = document.querySelector('#rich');
        const next = rich?.querySelector('[data-end]');
        if (!selection || !next || document.title === 'moved' || selection.toString() !== 'dont') return;
        document.title = 'moved';
        const range = selection.getRangeAt(0);
        if (next.tagName === 'P') range.setEnd(next, 0);
        else range.setEndAfter(next);
        selection.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
      }),
    );
    for (const html of [
      '<p>She dont<br data-end="">know.</p>',
      '<p>She dont</p><p data-end="">Fine here.</p>',
      '<p>She dont<img data-end="" alt=""> know.</p>',
    ]) {
      await page.evaluate((value) => {
        document.title = 'ready';
        const rich = document.querySelector('#rich');
        if (rich) rich.innerHTML = value;
      }, html);
      await page.focus('#rich');
      await waitLines(cdp, 1);
      await clickLine(session);
      await clickButton(session, "don't");
      await page.waitForFunction(() => document.title === 'moved');
      await page.waitForTimeout(200);
      assert.equal(await page.innerHTML('#rich'), html);
      await page.evaluate(() => document.querySelector<HTMLElement>('#rich')?.blur());
    }
  });

  test('nothing is suggested across an image, a link edge or a line break', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    const image = '<img alt="" width="16" height="16">';
    const rest = [
      `<p>How ${image} it works?</p>`,
      `<p>How <span contenteditable="false">${image}</span> it works?</p>`,
      '<p>How <span contenteditable="false"></span> it works?</p>',
      '<p>How <svg width="16" height="16"></svg> it works?</p>',
      `<p>I like it ${image} ${image} very much.</p>`,
      '<p>How <a href="https://example.com/">it</a> works?</p>',
      '<p>How it<br>works?</p>',
    ].join('');
    await page.evaluate((html) => {
      const rich = document.querySelector('#rich');
      if (rich) rich.innerHTML = html;
    }, `<p>She dont ${image} know.</p><p>See <a href="https://example.com/">how it works?</a></p>${rest}`);
    await page.focus('#rich');
    await waitLines(cdp, 1);
    await page.waitForTimeout(2000);
    assert.equal((await lines(cdp)).length, 1);
    await clickLine(session);
    await clickButton(session, "doesn't");
    await waitFor('fix', async () => (await page.innerHTML('#rich')).includes("doesn't"));
    assert.equal(
      await page.innerHTML('#rich'),
      `<p>She doesn't ${image} know.</p><p>See <a href="https://example.com/">how it works?</a></p>${rest}`,
    );
  });

  test('a suggestion goes away when its text becomes code and returns when it is text again', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    await page.click('#rich');
    await page.keyboard.type('She dont know.');
    await waitLines(cdp, 1);
    await page.waitForTimeout(1500);
    await clickLine(session);
    await waitFor('card', async () => (await overlayNodes(cdp)).some((node) => hasClass(node, 'card')));
    await page.evaluate(() => {
      const text = document.querySelector('#rich')?.firstChild;
      if (!text) return;
      const range = document.createRange();
      range.setStart(text, 4);
      range.setEnd(text, 8);
      range.surroundContents(document.createElement('code'));
    });
    await waitLines(cdp, 0);
    assert.equal(
      (await overlayNodes(cdp)).some((node) => hasClass(node, 'card')),
      false,
    );
    await page.evaluate(() => {
      const code = document.querySelector('#rich code');
      code?.replaceWith(...code.childNodes);
    });
    await waitLines(cdp, 1);
  });

  test('text on a switched-off site is never sent, and checking resumes when it is switched on', async (t) => {
    const { context, page, cdp } = await open(t);
    const worker = context.serviceWorkers()[0];
    assert.ok(worker);
    await worker.evaluate(() => {
      const seen: unknown[] = [];
      Object.assign(globalThis, { seen });
      chrome.runtime.onMessage.addListener((message) => void seen.push(message));
    });
    const seen = (): Promise<unknown[]> => worker.evaluate(() => (globalThis as unknown as { seen: unknown[] }).seen);
    await worker.evaluate(() => chrome.storage.local.set({ sites: [] }));
    await page.click('#area');
    await page.keyboard.type('She dont know.');
    await page.waitForTimeout(1200);
    assert.deepEqual(await seen(), [{ type: 'site', host: '127.0.0.1' }]);
    await worker.evaluate(() => chrome.storage.local.set({ sites: ['127.0.0.1'] }));
    await waitLines(cdp, 1);
    await worker.evaluate(() => chrome.storage.local.set({ sites: [] }));
    await waitLines(cdp, 0);
    const texts = async (): Promise<number> =>
      (await seen()).filter((message) => typeof message === 'object' && message !== null && 'text' in message).length;
    const before = await texts();
    await page.keyboard.type(' He dont know.');
    await page.waitForTimeout(1200);
    assert.equal(await texts(), before);
  });

  test('a word at the length limit is not mistaken for a typo', async (t) => {
    const { page, cdp } = await open(t);
    const start = 'She dont know.';
    const body = 'All of this is fine. '.repeat(2379);
    const gap = '\n'.repeat(50_000 - 'I want to replac'.length - start.length - body.length);
    await page.evaluate((text) => {
      const area = document.querySelector<HTMLTextAreaElement>('#area');
      if (!area) return;
      area.value = text;
      area.scrollTop = area.scrollHeight;
    }, `${start}${gap}${body}I want to replace it.`);
    await page.focus('#area');
    await page.waitForTimeout(3500);
    assert.equal((await lines(cdp)).length, 0);
    await page.evaluate(() => document.querySelector('#area')?.scrollTo(0, 0));
    await waitLines(cdp, 1);
  });

  test('rich text inside a shadow root can be fixed', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    await page.evaluate(() => {
      const host = document.createElement('section');
      const editor = document.createElement('div');
      editor.id = 'shadowed';
      editor.contentEditable = 'true';
      editor.innerHTML = '<p>Fine here.</p><p>She <b>dont</b> know.</p>';
      host.attachShadow({ mode: 'open' }).append(editor);
      document.body.prepend(host);
    });
    await page.click('#shadowed');
    await waitLines(cdp, 1);
    await clickLine(session);
    await clickButton(session, "don't");
    await waitFor('fix', async () => (await page.innerHTML('#shadowed')).includes("<b>don't</b>"));
  });

  test('a focused input that becomes a password is dropped and stays dropped', async (t) => {
    const { page, cdp } = await open(t);
    await page.click('#line');
    await page.keyboard.type('This is an test.');
    await waitLines(cdp, 1);
    const setType = (type: string): Promise<void> =>
      page.evaluate((value) => document.querySelector('#line')?.setAttribute('type', value), type);
    await setType('password');
    await waitLines(cdp, 0);
    await page.keyboard.type(' She dont know.');
    await page.waitForTimeout(900);
    assert.equal((await lines(cdp)).length, 0);
    await setType('text');
    await page.click('#area');
    await page.click('#line');
    await page.keyboard.type(' an test');
    await page.waitForTimeout(900);
    assert.equal((await lines(cdp)).length, 0);
  });

  test('checking resumes when a field grows or becomes editable again', async (t) => {
    const { page, cdp } = await open(t);
    await page.evaluate(() => {
      const area = document.querySelector<HTMLTextAreaElement>('#area');
      if (!area) return;
      area.value = 'She dont know.';
      area.style.width = '30px';
    });
    await page.focus('#area');
    await page.waitForTimeout(700);
    assert.equal((await lines(cdp)).length, 0);
    await page.evaluate(() => document.querySelector<HTMLElement>('#area')?.style.setProperty('width', '460px'));
    await waitLines(cdp, 1);
    await page.evaluate(() => document.querySelector('#area')?.setAttribute('readonly', ''));
    await waitLines(cdp, 0);
    await page.evaluate(() => document.querySelector('#area')?.removeAttribute('readonly'));
    await page.keyboard.type(' ');
    await waitLines(cdp, 1);
  });

  test('drawing many underlines does not force a layout for each one', async (t) => {
    const { page, cdp } = await open(t);
    await page.setViewportSize({ width: 1200, height: 1000 });
    await page.evaluate(() => {
      const area = document.querySelector<HTMLTextAreaElement>('#area');
      if (!area) return;
      area.style.cssText = 'width:1100px;height:900px;font-size:10px;line-height:12px';
      area.value = 'She dont know. '.repeat(2000);
    });
    await page.focus('#area');
    await waitLines(cdp, 400);
    await cdp.send('Performance.enable');
    const layouts = async (): Promise<number> =>
      (await cdp.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'LayoutCount')?.value ?? NaN;
    const start = await layouts();
    await page.evaluate(async () => {
      window.dispatchEvent(new Event('resize'));
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    });
    const used = (await layouts()) - start;
    assert.ok(used > 0 && used < 10, `${used} layouts`);
  });

  test('removing two words at once removes both', async (t) => {
    const { context } = await open(t);
    const id = new URL(context.serviceWorkers()[0]?.url() ?? '').hostname;
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${id}/popup.html`);
    await popup.evaluate(() => chrome.storage.local.set({ words: ['Alphaa', 'Betaa', 'Gammaa'] }));
    await popup.reload();
    await popup.getByText('Gammaa', { exact: true }).waitFor();
    await popup.evaluate(() => {
      for (const word of ['Alphaa', 'Betaa'])
        document.querySelector<HTMLElement>(`[aria-label="Remove ${word}"]`)?.click();
    });
    await waitFor('both removals', () =>
      popup.evaluate(async () => {
        const { words } = await chrome.storage.local.get('words');
        return JSON.stringify(words) === '["Gammaa"]';
      }),
    );
  });

  test('hostile page: no access, no forged clicks, no markup, no passwords', async (t) => {
    const session = await open(t);
    const { page, cdp } = session;
    for (const id of ['#secret', '#shown']) {
      await page.click(id);
      await page.keyboard.type('replacment dont');
      await page.waitForTimeout(900);
      assert.equal((await lines(cdp)).length, 0, id);
    }
    await page.click('#area');
    await page.keyboard.type('<img src=x onerror=window.pwned=1> She dont know.');
    await waitFor('underlines', async () => (await lines(cdp)).length > 0);
    const seen = await page.evaluate(() => {
      const hosts = [...document.querySelectorAll('[popover]')];
      const area = document.querySelector('#area');
      const box = area?.getBoundingClientRect();
      for (let x = 0; box && x < box.width; x += 6) {
        area?.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: box.left + x, clientY: box.top + 20 }));
      }
      return {
        hosts: hosts.length,
        roots: hosts.filter((host) => host.shadowRoot).length,
        runtime: typeof chrome !== 'undefined' && 'runtime' in chrome && Boolean(chrome.runtime?.id),
      };
    });
    assert.deepEqual(seen, { hosts: 1, roots: 0, runtime: false });
    assert.equal(
      (await overlayNodes(cdp)).some((node) => hasClass(node, 'card')),
      false,
    );
    const count = (await lines(cdp)).length;
    for (let index = 0; index < count; index++) await clickLine(session, index);
    assert.equal(await page.evaluate(() => 'pwned' in window), false);
    assert.equal(
      (await overlayNodes(cdp)).some((node) => node.nodeName === 'IMG'),
      false,
    );
    assert.deepEqual(session.outside, []);
  });
});
