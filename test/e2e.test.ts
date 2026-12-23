import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, before, describe, test, type TestContext } from 'node:test';
import { browserPath } from './browser.ts';
import { chromium, type BrowserContext, type CDPSession, type Page } from 'playwright-core';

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
  backendNodeId?: number;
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
  await context.serviceWorkers()[0]?.evaluate(() => chrome.storage.local.set({ strictSites: ['127.0.0.1'] }));
  if (on) await switchOn(context);
  const page = await context.newPage();
  await page.goto(origin);
  return { context, page, cdp: await context.newCDPSession(page), outside };
}

async function openDocs(t: TestContext): Promise<Session> {
  const session = await open(t, resolve('dist'), false);
  const { context, page } = session;
  const scripts = async (): Promise<number> =>
    (await context.serviceWorkers()[0]?.evaluate(() => chrome.scripting.getRegisteredContentScripts()))?.length ?? 0;
  await waitFor('Docs scripts', async () => (await scripts()) === 3);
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
    const modes = await openPopup(context);
    await modes.getByRole('combobox', { name: 'Writing here' }).selectOption('Casual');
    await page.bringToFront();
    await waitLines(cdp, 0);
    await modes.getByRole('combobox', { name: 'Writing here' }).selectOption('Strict');
    await waitLines(cdp, 1);
    assert.deepEqual(session.outside, []);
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
    await page.keyboard.type('She dont know the colour.');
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
    await waitLines(cdp, 2);
    await popup.getByLabel('English').selectOption('British');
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

  test('a form embedded from another site is only read when that site is on too', async (t) => {
    const { context, page } = await open(t, resolve('dist'), false);
    const worker = context.serviceWorkers()[0];
    assert.ok(worker);
    await approve(context, ['http://*/*', 'https://*/*']);
    await worker.evaluate(() =>
      chrome.storage.local.set({ sites: ['mail.google.com', 'docs.google.com', 'app.notion.com'] }),
    );
    const popup = await openPopup(context);
    const all = popup.getByRole('switch', { name: 'Check all websites' });
    await all.check();
    await waitFor('all sites', async () => (await registered(context)).includes('http://*/*'));
    const gmail = await openPopup(context, 'https://mail.google.com/');
    await gmail.getByRole('switch', { name: 'Check mail.google.com' }).uncheck();
    await waitFor('the exception', () =>
      worker.evaluate(async () => {
        const { offHosts } = await chrome.storage.local.get('offHosts');
        return Array.isArray(offHosts) && offHosts.includes('mail.google.com');
      }),
    );
    await all.uncheck();
    await waitFor('the chosen sites', async () => !(await registered(context)).includes('http://*/*'));
    assert.deepEqual(await registered(context), ['https://app.notion.com/*', 'https://docs.google.com/*']);
    await gmail.close();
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

  test('Google Docs: underlines the right words and applies fixes', async (t) => {
    const session = await openDocs(t);
    const { page, cdp } = session;
    await page.keyboard.type('Meeting notes');
    await page.keyboard.press('Enter');
    await page.keyboard.type(
      'We talked for a while and then agreed that my colleague Sam likes this replacment a lot.',
    );
    const [x] = await waitFor('underline', async () => {
      const [line] = await lines(cdp);
      return line && center(cdp, line).catch(() => undefined);
    });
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

  test('Google Docs: links stay untouched and a paste that Docs ignores is not repeated', async (t) => {
    const session = await openDocs(t);
    const { page, cdp } = session;
    await page.keyboard.type('I like this replacment.');
    await waitLines(cdp, 1);
    await fakeDocs(page, { links: [{ start: 1, end: 23 }] });
    await waitLines(cdp, 0);
    await fakeDocs(page, { links: [], ignorePaste: true });
    await waitLines(cdp, 1);
    await clickLine(session);
    await clickButton(session, 'replacement');
    await page.waitForTimeout(2000);
    assert.equal(await docsText(page), '\u0003I like this replacment.\n');
    assert.equal(
      await page.evaluate(() => (window as unknown as { fake: { setSelections: number } }).fake.setSelections),
      1,
    );
  });

  test('Google Docs: a suggestion that touches code is neither shown nor applied', async (t) => {
    const session = await openDocs(t);
    const { page, cdp } = session;
    const redraw = (code: string): Promise<void> =>
      page.evaluate((next) => {
        const { fake } = window as unknown as { fake: { code: string; draw: () => void } };
        fake.code = next;
        fake.draw();
      }, code);
    await page.keyboard.type('It depends of the weather.');
    await waitLines(cdp, 1);
    await redraw('of');
    await waitLines(cdp, 0);
    await redraw('weather');
    await waitLines(cdp, 1);
    const card = async (): Promise<boolean> => (await overlayNodes(cdp)).some((node) => hasClass(node, 'card'));
    await clickLine(session);
    await waitFor('the pinned card', card);
    await redraw('of');
    await waitFor('the card to close', async () => !(await card()));
    await redraw('weather');
    const [line] = await waitLines(cdp, 1);
    const [x, y] = await center(cdp, line as Node);
    await page.mouse.move(x, y + 100);
    await page.mouse.move(x, y - 5);
    await redraw('of');
    await waitLines(cdp, 0);
    await page.waitForTimeout(400);
    assert.equal(await card(), false);
    await redraw('weather');
    await waitLines(cdp, 1);
    await page.mouse.move(x + 1, y - 5);
    await waitFor('the hover card', card);
    await page.evaluate(() => {
      const { fake } = window as unknown as { fake: { code: string; draw: () => void } };
      const turnIntoCode = (): void => {
        fake.code = 'of';
        fake.draw();
      };
      window.addEventListener('click', turnIntoCode, { capture: true, once: true });
    });
    await clickButton(session, 'depends on');
    await page.waitForTimeout(500);
    assert.equal(await docsText(page), '\u0003It depends of the weather.\n');
    assert.equal(
      await page.evaluate(() => (window as unknown as { fake: { setSelections: number } }).fake.setSelections),
      0,
    );
  });

  test('Google Docs: underlines are redrawn only when something moved or changed', async (t) => {
    const { page, cdp } = await openDocs(t);
    const reads = (): Promise<number> =>
      page.evaluate(() => (window as unknown as { fake: { reads: number } }).fake.reads);
    const only = async (): Promise<Node> => (await waitLines(cdp, 1))[0] as Node;
    await page.keyboard.type('I like this replacment.');
    await only();
    await page.waitForTimeout(1500);
    const drawn = await only();
    const [x, y] = await center(cdp, drawn);
    const before = await reads();
    await waitFor('three polls', async () => (await reads()) >= before + 3);
    assert.equal((await only()).backendNodeId, drawn.backendNodeId);
    const movedTo = (left: number, top: number): Promise<boolean> =>
      waitFor<boolean>(`the underline at ${left} ${top}`, async () => {
        const at = await center(cdp, await only()).catch(() => null);
        return at !== null && Math.abs(at[0] - left) < 1 && Math.abs(at[1] - top) < 1;
      });
    const style = (selector: string, css: string): Promise<void> =>
      page.locator(selector).evaluate((node, next) => node.setAttribute('style', next), css);
    await style('.kix-canvas-tile-content', 'margin-left: 50px');
    await movedTo(x + 50, y);
    await page.locator('.kix-appview-editor').evaluate((node) => node.scrollTo(0, 10));
    await movedTo(x + 50, y - 10);
    await page.locator('rect').evaluate((node) => node.setAttribute('y', '60'));
    await movedTo(x + 50, y + 30);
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
