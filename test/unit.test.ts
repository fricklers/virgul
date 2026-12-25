import { readSettings, type Settings } from '../src/settings.ts';
import { fromRaw, pickWindow, placeGroups, toRaw, toReadable } from '../src/docs-text.ts';
import { ALL_SITES, DEFAULT_SITES, isOn, originsOf, switchAll, switchSite } from '../src/sites.ts';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, describe, test } from 'node:test';
import { binary } from 'harper.js/binary';
import { browserEnglish } from '../src/locale.ts';
import { Engine } from '../src/engine.ts';
import { parseRequest } from '../src/messages.ts';
import { checkRules, RULES } from '../src/rules.ts';
import { MAX_TEXT, type Issue } from '../src/types.ts';
import manifest from '../static/manifest.json';

Object.defineProperty(navigator, 'languages', { value: ['en-US'] });

describe('engine', () => {
  let engine: Engine;
  const issuesIn = async (text: string): Promise<Issue[]> => (await engine.check(text, true)).issues;
  before(() => {
    engine = new Engine(binary, 'en-US');
  });

  test('fixes common mistakes', async () => {
    for (const [text, wrong, fix] of [
      ['She dont like apples.', 'dont', "don't"],
      ['He go to school every day.', 'go', 'goes'],
      ['The colour is nice.', 'colour', 'color'],
      ['Good mornign', 'mornign', 'morning'],
    ] as const) {
      const found = (await issuesIn(text)).find((item) => item.text === wrong);
      assert.ok(
        found?.fixes.some((option) => option.text === fix),
        text,
      );
    }
  });

  test('spelling and fixes follow the chosen English', async () => {
    const british = new Engine(binary, 'en-GB');
    const lookup = () => [{ start: 7, end: 13, text: 'cancelled' }];
    for (const [checker, right, wrong, fix] of [
      [engine, 'The color is nice.', 'The colour is nice.', 'canceled'],
      [british, 'The colour is nice.', 'The color is nice.', 'cancelled'],
    ] as const) {
      assert.deepEqual((await checker.check(right, true)).issues, []);
      assert.equal((await checker.check(wrong, true)).issues.length, 1);
      const [issue] = (await checker.check('I have cancel the trip.', true, lookup)).issues;
      assert.equal(issue?.fixes[0]?.text, fix);
    }
    const fixesIn = async (checker: Engine, text: string) =>
      (await checker.check(text, true)).issues
        .filter(({ spelling }) => !spelling)
        .flatMap(({ fixes }) => fixes[0]?.text);
    assert.deepEqual(await fixesIn(engine, 'Yesterday I organise the files.'), ['organized']);
    assert.deepEqual(await fixesIn(british, 'Yesterday I organise the files.'), ['organised']);
    const removal = [{ start: 7, end: 14, text: '' }];
    const [repeated] = (await british.check('I have gotten gotten better.', true, () => removal)).issues;
    assert.equal(repeated?.fixes[0]?.label, 'Remove “gotten”');
    await british.setWords(['reno']);
    assert.deepEqual((await british.check('I wrote about the reno with a biro.', true)).issues, []);
    assert.equal((await british.check('We left. biro ink is blue.', true)).issues[0]?.fixes[0]?.text, 'Biro');
    const text = 'We ate dosa and paneer for lunch.';
    const indian = new Engine(binary, 'en-IN');
    await indian.setWords(['fricklerzz']);
    assert.deepEqual((await indian.check(`${text} We met at fricklerzz.`, true)).issues, []);
    assert.equal((await issuesIn(text)).length, 2);
    assert.equal(browserEnglish(['nl-NL', 'en-GB', 'en-US']), 'en-GB');
    assert.equal(browserEnglish(['tr', 'en']), 'en-US');
  });

  test('casual leaves chat language alone and strict flags it', async () => {
    const flagged = async (text: string, strict: boolean): Promise<string[]> =>
      (await engine.check(text, strict)).issues.map((issue) => issue.text);
    for (const [text, strict] of [
      ['I dont know.', ['dont']],
      ['We are gonna be late.', ['gonna']],
      ['It works for me tbh.', ['tbh']],
      ['Maybe i can come.', ['i']],
      ['We need eggs, milk and bread.', ['milk']],
      ['Me and him went home.', ['Me and him']],
      ['Me and Tom went home.', ['Me and Tom']],
      ['I wont go.', ['wont']],
      ['They werent there.', ['werent']],
      ['They arent here.', ['arent']],
      ['Itll be fine.', ['Itll']],
      ['There are less bugs now.', ['less']],
      ['How it works?', ['How it works']],
      ['The food was very good.', ['very good']],
      ['Wait.. I will check.', []],
      ['Wait... I will check.', []],
    ] as const) {
      assert.deepEqual(await flagged(text, true), strict, text);
      assert.deepEqual(await flagged(text, false), [], text);
    }
    for (const [text, wrong] of [
      ['Can you send me teh file?', 'teh'],
      ['Your welcome to join us.', 'Your'],
      ['Lets go to the park.', 'Lets'],
      ["It has it's own room.", "it's"],
      ['There is many people here.', 'is'],
    ] as const)
      assert.deepEqual(await flagged(text, false), [wrong], text);
    const lookup = () => [
      { start: 0, end: 6, text: "I don't" },
      { start: 12, end: 15, text: 'were' },
    ];
    const [only, ...rest] = (await engine.check('i dont know was it is.', false, lookup)).issues;
    assert.deepEqual([only?.text, rest], ['was', []]);
    for (const [text, fix] of [
      ['I wont go.', "won't"],
      ['They werent there.', "weren't"],
      ['I aint going.', "ain't"],
      ['Im late.', "I'm"],
      ['Itll be fine.', "It'll"],
    ] as const)
      assert.equal((await engine.check(text, true)).issues[0]?.fixes[0]?.text, fix);
    const pronoun = () => [{ start: 0, end: 2, text: 'I' }];
    assert.deepEqual((await engine.check('Me and Tom went home.', false, pronoun)).issues, []);
    assert.equal((await engine.check('Id like like that.', false)).issues[0]?.fixes[0]?.text, 'like');
    const misread = () => [{ start: 0, end: 2, text: "I'm" }];
    assert.deepEqual((await engine.check('Id like that.', false, misread)).issues, []);
    const agreement = () => [{ start: 4, end: 8, text: "doesn't" }];
    assert.equal((await engine.check('She dont know.', false, agreement)).issues.length, 1);
  });

  test('leaves correct English and other languages alone', async () => {
    for (const text of [
      'We shipped the update yesterday, and it works well.',
      'We have waiting lists.',
      'Merhaba, yarın toplantı saat kaçta?',
      'Kolay gelsin',
      'Ik kom morgen iets later op kantoor',
      'Je suis en retard, désolé',
    ])
      assert.deepEqual(await issuesIn(text), [], text);
  });

  test('names and everyday words are not typos, but typos still are', async () => {
    await engine.setWords([]);
    for (const text of [
      'Santorini was lovely in May.',
      'We met Juan del Rio at the office.',
      'Bring snacks, drinks, etc and arrive early.',
      'The waiters served falafel and kombucha.',
    ])
      assert.deepEqual(await issuesIn(text), [], text);
    for (const [text, wrong] of [
      ['Tomorow we leave.', 'Tomorow'],
      ['Wensday works for me.', 'Wensday'],
      ['Definately a good idea.', 'Definately'],
      ['I like del food.', 'del'],
    ] as const)
      assert.deepEqual(
        (await issuesIn(text)).filter(({ spelling }) => spelling).map((issue) => issue.text),
        [wrong],
        text,
      );
  });

  test('offsets match the text across paragraphs and emoji', async () => {
    const text = 'Hello there.\n\n😀😀 This is an test.\n\nMerhaba, yarın görüşürüz.\n\nShe dont know.';
    const issues = await issuesIn(text);
    assert.deepEqual(
      issues.map((item) => item.text),
      ['an', 'dont'],
    );
    for (const item of issues) assert.equal(text.slice(item.start, item.end), item.text);
  });

  test('very long words are skipped and the rest is still checked', async () => {
    for (const run of ['ab3'.repeat(16_000), 'qwxz'.repeat(1_250), `https://example.com/${'a1b2'.repeat(500)}`]) {
      const text = `😀 Open ${run} now. She dont know.`;
      const start = performance.now();
      const issues = await issuesIn(text);
      assert.ok(performance.now() - start < 1000);
      assert.deepEqual(
        issues.map((item) => text.slice(item.start, item.end)),
        ['dont'],
      );
    }
  });

  test('dictionary words are accepted, then flagged again after removal', async () => {
    const text = 'We use fricklerzz at the office.';
    assert.equal((await issuesIn(text)).length, 1);
    await engine.setWords(['fricklerzz']);
    assert.equal((await issuesIn(text)).length, 0);
    await engine.setWords([]);
    assert.equal((await issuesIn(text)).length, 1);
  });
});

test('parseRequest rejects anything malformed', () => {
  for (const bad of [
    null,
    'check',
    {},
    { type: 'other' },
    { type: 'site' },
    { type: 'prepare' },
    { type: 'site', host: 'a'.repeat(256) },
    { type: 'check', host: 1, text: '' },
    { type: 'check', host: 'a' },
    { type: 'check', host: 'a', text: 'x'.repeat(MAX_TEXT + 1) },
    { type: 'add-word', word: '' },
    { type: 'add-word', word: '<b>' },
    { type: 'add-word', word: 'a b' },
    { type: 'add-word', word: 'a'.repeat(65) },
  ])
    assert.equal(parseRequest(bad), null);
  assert.ok(parseRequest({ type: 'add-word', word: "Gerçek's" }));
  assert.deepEqual(parseRequest({ type: 'site', host: 'a', text: 'b' }), { type: 'site', host: 'a' });
});

test('switchSite edits the list that is in use', () => {
  const settings = {
    words: [],
    sites: ['a.com'],
    allSites: false,
    offHosts: ['b.com'],
    strictSites: [],
    model: true,
    english: 'en-US' as const,
  };
  assert.deepEqual(switchSite(settings, 'c.com', true), { sites: ['a.com', 'c.com'], offHosts: ['b.com'] });
  assert.deepEqual(switchSite(settings, 'a.com', true), { sites: ['a.com'], offHosts: ['b.com'] });
  assert.deepEqual(switchSite(settings, 'a.com', false), { sites: [] });
  const everywhere = { ...settings, allSites: true };
  assert.deepEqual(switchSite(everywhere, 'c.com', false), { offHosts: ['b.com', 'c.com'] });
  assert.deepEqual(switchSite(everywhere, 'b.com', true), { offHosts: [] });
  assert.deepEqual(
    [isOn(settings, 'a.com'), isOn(settings, 'c.com'), isOn(everywhere, 'c.com'), isOn(everywhere, 'b.com')],
    [true, false, true, false],
  );
  const after = (...steps: ((latest: Settings) => Partial<Settings>)[]): string[] =>
    steps.reduce<Settings>((latest, step) => ({ ...latest, ...step(latest) }), settings).sites;
  const all = (on: boolean) => (latest: Settings) => switchAll(latest, on);
  const a = (on: boolean) => (latest: Settings) => switchSite(latest, 'a.com', on);
  assert.deepEqual(after(all(true), all(false)), ['a.com']);
  assert.deepEqual(after(all(true), a(false), all(false)), []);
  assert.deepEqual(after(all(true), a(false), a(true), all(false)), ['a.com']);
  assert.deepEqual(after(all(true), a(false), all(false), a(true), all(true), all(false)), ['a.com']);
  assert.deepEqual(switchAll({ ...settings, offHosts: ['a.com'] }, false), { allSites: false });
});

test('sites switched off before the website list existed stay off', async (t) => {
  let stored: Record<string, unknown> = {};
  const before = Object.getOwnPropertyDescriptor(globalThis, 'chrome');
  t.after(() => {
    if (before) Object.defineProperty(globalThis, 'chrome', before);
    else Reflect.deleteProperty(globalThis, 'chrome');
  });
  Object.defineProperty(globalThis, 'chrome', {
    configurable: true,
    value: { storage: { local: { get: () => Promise.resolve(stored) } } },
  });
  assert.deepEqual((await readSettings()).sites, DEFAULT_SITES);
  stored = { offHosts: ['mail.google.com', 'a.com'] };
  assert.deepEqual((await readSettings()).sites, ['docs.google.com', 'app.notion.com']);
  stored = { offHosts: ['docs.google.com'] };
  assert.deepEqual((await readSettings()).sites, ['mail.google.com', 'app.notion.com']);
  stored = { offHosts: ['mail.google.com'], sites: ['mail.google.com'] };
  assert.deepEqual((await readSettings()).sites, ['mail.google.com']);
});

test('Docs text keeps positions through paragraph breaks and hides objects', () => {
  const raw = '\u0003Title\nA\u00a0chip \ue909 and a line\u000bbreak.\nEnd\n';
  const { text, breaks } = toReadable(raw, [{ start: 1, end: 3 }]);
  assert.equal(text, '\n\n\ufffc\ufffctle\n\nA chip \ufffc and a line\nbreak.\n\nEnd\n\n');
  for (const word of ['tle', 'A', 'and', 'break', 'End']) {
    const shown = text.indexOf(word);
    assert.equal(toRaw(breaks, shown), raw.indexOf(word), word);
    assert.equal(fromRaw(breaks, raw.indexOf(word)), shown, word);
  }
});

test('Docs lines are matched to the text, also when they repeat', () => {
  const text = '\u0003Agenda\nSame line\nOnly here\nSame line\nAgenda\nLast one\n';
  const placed = placeGroups(text, [
    ['●', 'Same line'],
    ['Only', 'here'],
    ['●', 'Same line'],
    ['Agenda'],
    ['1.', 'Last one'],
  ]);
  assert.deepEqual(placed, [[-1, 8], [18, 23], [-1, 28], [38], [-1, 45]]);
  assert.deepEqual(placeGroups('a b a b', [['a b']]), [null]);
  assert.deepEqual(placeGroups('some text', [['other']]), [null]);
});

test('the caret is always inside the checked part, which never cuts a word', () => {
  const texts = {
    paragraph: 'word '.repeat(12_000),
    sentences: 'A line of text here. '.repeat(3_000),
    lines: 'A line of text here.\n'.repeat(3_000),
    unbroken: 'x'.repeat(60_000),
  };
  for (const [name, raw] of Object.entries(texts)) {
    let window = { start: 0, end: 0 };
    for (const caret of [55_000, raw.length, 0, 29_999, 30_001, 31_000, 45_000, 20_000]) {
      window = pickWindow(raw, caret, window);
      assert.ok(window.start <= caret && caret <= window.end, `${name} ${caret} ${JSON.stringify(window)}`);
      assert.ok(window.end - window.start <= 35_000, name);
      if (name === 'unbroken') continue;
      assert.ok(window.start === 0 || /\s/.test(raw[window.start - 1] ?? ''), name);
      assert.ok(window.end === raw.length || /\s/.test(raw[window.end - 1] ?? ''), name);
    }
  }
  const raw = texts.paragraph;
  const window = pickWindow(raw, 40_000, { start: 0, end: 0 });
  const shifted = `ab${raw}`;
  assert.match(shifted[pickWindow(shifted, 40_002, window).start - 1] ?? '', /\s/);
});

test('manifest stays locked down', () => {
  assert.deepEqual(manifest.permissions, ['storage', 'activeTab', 'scripting']);
  assert.deepEqual(manifest.host_permissions, DEFAULT_SITES.flatMap(originsOf));
  assert.deepEqual(manifest.optional_host_permissions, ALL_SITES);
  for (const key of ['content_scripts', 'optional_permissions', 'externally_connectable', 'web_accessible_resources']) {
    assert.ok(!(key in manifest), key);
  }
  const policy = manifest.content_security_policy.extension_pages;
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /connect-src 'self';/);
  assert.doesNotMatch(policy, /'unsafe-|https?:/);
});

test('source has no HTML injection, eval or network calls', async () => {
  for (const file of [
    'background',
    'content',
    'docs',
    'docs-page',
    'docs-text',
    'deep',
    'engine',
    'field',
    'issues',
    'overlay',
    'rules',
    'popup',
    'settings',
    'sites',
  ]) {
    const source = await readFile(`src/${file}.ts`, 'utf8');
    assert.doesNotMatch(
      source,
      /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|fetch\(|XMLHttpRequest|WebSocket|sendBeacon/,
      file,
    );
  }
});

describe('rules', () => {
  const apply = (text: string, edits: ReturnType<typeof checkRules>): string =>
    edits.reduceRight((result, edit) => result.slice(0, edit.start) + edit.fixes[0] + result.slice(edit.end), text);

  test('every rule fixes its bad examples and leaves its ok examples alone', () => {
    for (const { id, bad, ok } of RULES) {
      for (const [wrong, right] of bad) {
        const edits = checkRules(wrong).filter((edit) => edit.id === id);
        assert.equal(apply(wrong, edits), right, id);
      }
      for (const text of ok) assert.deepEqual(checkRules(text), [], `${id}: ${text}`);
    }
  });

  test('stay fast on hostile input', () => {
    for (const unit of [
      ' ',
      '\n',
      'a',
      'was send ',
      'will when i ',
      'there is many ',
      'i am working ',
      'id really ',
      'the list of items ',
      'what you are doing ',
      'i have seen him ',
      'i was tired and id ',
      'they enjoy to ',
      'in monday ',
    ]) {
      const text = unit.repeat(Math.ceil(MAX_TEXT / unit.length)).slice(0, MAX_TEXT);
      const start = performance.now();
      checkRules(text);
      assert.ok(performance.now() - start < 1000, JSON.stringify(unit));
    }
  });
});
