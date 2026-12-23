import { readSettings } from '../src/settings.ts';
import { fromRaw, pickWindow, placeGroups, toRaw, toReadable } from '../src/docs-text.ts';
import {
  ALL_SITES,
  areOn,
  DEFAULT_SITES,
  frameHost,
  isDocsEditor,
  isOn,
  isSupported,
  originsOf,
  switchSite,
} from '../src/sites.ts';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { before, describe, mock, test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { LocalLinter } from 'harper.js';
import { binary } from 'harper.js/binary';
import { Engine } from '../src/engine.ts';
import { isProtected, type Segment } from '../src/field.ts';
import { quiet, withoutOverlap } from '../src/issues.ts';
import { parseRequest } from '../src/messages.ts';
import { clip, maskLongRuns, shiftIssues, shiftSpans, splitChunks } from '../src/text.ts';
import { checkRules, RULES } from '../src/rules.ts';
import { MAX_TEXT, type Issue } from '../src/types.ts';
import manifest from '../static/manifest.json';

const issue = (start: number, end: number): Issue => ({ start, end, text: '', message: '', spelling: true, fixes: [] });

describe('engine', () => {
  let engine: Engine;
  const issuesIn = async (text: string): Promise<Issue[]> => (await engine.check(text)).issues;
  before(() => {
    engine = new Engine(binary);
  });

  for (const [text, wrong, fix] of [
    ['She dont like apples.', 'dont', "don't"],
    ['He go to school every day.', 'go', 'goes'],
    ['I wanna create a replacment for it', 'replacment', 'replacement'],
    ['The colour is nice.', 'colour', 'color'],
    ['replacment', 'replacment', 'replacement'],
    ['I have went there before.', 'went', 'gone'],
    ['Good mornign', 'mornign', 'morning'],
    ['Hello worlld', 'worlld', 'world'],
    ['Speling mistake', 'Speling', 'Spelling'],
    ['Definately tomorow', 'tomorow', 'tomorrow'],
    ['Publically availble', 'Publically', 'Publicly'],
  ] as const) {
    test(`fixes "${wrong}" in "${text}"`, async () => {
      const found = (await issuesIn(text)).find((item) => item.text === wrong);
      assert.ok(
        found?.fixes.some((option) => option.text === fix),
        JSON.stringify(found),
      );
    });
  }

  for (const text of [
    'Merhaba, yarın toplantı saat kaçta?',
    'Bugün hava çok güzel ama ben evdeyim',
    'Tamam, görüşürüz',
    'Teşekkürler',
    'Ik kom morgen iets later op kantoor',
    'Dank je wel!',
    'Je suis en retard, désolé',
    'Merci beaucoup',
    'Hafta sonu görüşelim',
    'Haftaya konusuruz',
    'Kolay gelsin',
    'Fijne avond',
    'Goedemorgen allemaal',
    'Bonne journée',
    'Joyeux anniversaire',
    'We shipped the update yesterday, and it works well.',
    'We have waiting lists.',
    'We have talking points.',
    'They have sitting rooms.',
    'We have working code.',
  ]) {
    test(`leaves "${text}" alone`, async () => assert.deepEqual(await issuesIn(text), []));
  }

  test('offsets match the text across paragraphs and emoji', async () => {
    const text = 'Hello there.\n\n😀😀 This is an test.\n\nMerhaba, yarın görüşürüz.\n\nShe dont know.';
    const issues = await issuesIn(text);
    assert.deepEqual(
      issues.map((item) => item.text),
      ['an', 'dont'],
    );
    for (const item of issues) assert.equal(text.slice(item.start, item.end), item.text);
  });

  test('rechecking a long document only lints the paragraphs that changed', async () => {
    const paragraphs = Array.from({ length: 600 }, (_, index) => `Room ${index} is an test.`);
    const first = await issuesIn(paragraphs.join('\n\n'));
    assert.equal(first.length, 600);
    const lint = mock.method(LocalLinter.prototype, 'lint');
    try {
      assert.deepEqual(await issuesIn(paragraphs.join('\n\n')), first);
      assert.equal(lint.mock.callCount(), 0);
      paragraphs[300] = 'She dont know this room.';
      assert.equal((await issuesIn(paragraphs.join('\n\n'))).length, 600);
      assert.equal(lint.mock.callCount(), 1);
    } finally {
      lint.mock.restore();
    }
  });

  test('a short check is answered while a long one is still running', async () => {
    const long = Array.from({ length: 900 }, (_, index) => `Desk ${index} is next to the window on the left.`);
    const finished: string[] = [];
    const slow = engine.check(long.join(' ')).then(() => finished.push('long'));
    await sleep(60);
    await engine.check('She dont know.').then(() => finished.push('short'));
    await slow;
    assert.deepEqual(finished, ['short', 'long']);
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

  test('unchecked sentences are only collected when the model is on', async () => {
    const text = 'Merhaba, yarın toplantı saat kaçta?\n\nThis part is fine. That part is fine.';
    assert.deepEqual((await engine.check(text)).unchecked, []);
    const { unchecked } = await engine.check(text, (sentence) => (sentence.startsWith('This') ? [] : undefined));
    assert.deepEqual(unchecked, [{ start: text.indexOf('That'), text: 'That part is fine.' }]);
  });

  test('text recognised as another language never reaches Harper', async () => {
    const lint = mock.method(LocalLinter.prototype, 'lint');
    try {
      assert.deepEqual(await issuesIn('Yarın toplantı için biraz geç kalacağım, çok özür dilerim.'), []);
      assert.equal(lint.mock.callCount(), 0);
    } finally {
      lint.mock.restore();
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

test('splitChunks keeps offsets and drops blanks', () => {
  assert.deepEqual(splitChunks('a\nb\n\n  \nc'), [
    { start: 0, text: 'a\nb' },
    { start: 8, text: 'c' },
  ]);
  assert.deepEqual(splitChunks('  \n\n'), []);
});

test('splitChunks cuts long paragraphs between sentences and never inside a word', () => {
  const link = `https://example.com/${'a1b2'.repeat(400)}`;
  const sentence = 'We met e.g. the new team, and it went well. ';
  for (const text of [
    sentence.repeat(100),
    'word '.repeat(700),
    `${sentence.repeat(10)}${link} ${sentence.repeat(30)}`,
    `item\n`.repeat(500),
    link,
  ]) {
    const chunks = splitChunks(text);
    assert.equal(
      chunks
        .map((chunk) => chunk.text)
        .join('')
        .replaceAll(/\s/g, ''),
      text.replaceAll(/\s/g, ''),
    );
    for (const { start, text: piece } of chunks) {
      assert.equal(text.slice(start, start + piece.length), piece);
      assert.ok(piece.length <= 1000 || piece.includes('https:'));
      assert.match(text.slice(start - 1, start), /^\s?$/);
      assert.match(text.slice(start + piece.length)[0] ?? ' ', /\s/);
    }
  }
  for (const chunk of splitChunks(sentence.repeat(100))) assert.match(chunk.text, /^We met .*went well\.\s?$/);
});

test('clip ends at a sentence, then a line, then a word', () => {
  assert.equal(clip('One two. Three four.', 20), 'One two. Three four.');
  assert.equal(clip('One two is here. Three four.', 25), 'One two is here.');
  assert.equal(clip('One two, e.g. three four five', 25), 'One two, e.g. three four');
  assert.equal(clip('First one here\nSecond one', 22), 'First one here');
  assert.equal(clip('We met them today. We saw i.e. Bio labs', 33), 'We met them today.');
  assert.equal(clip('He came late today. I saw Dr. Smith there', 32), 'He came late today.');
  assert.equal(clip('x'.repeat(30), 25), 'x'.repeat(25));
});

test('maskLongRuns keeps the length and leaves normal words alone', () => {
  const long = 'x'.repeat(65);
  assert.deepEqual(maskLongRuns(`a ${long} b`), { masked: `a ${'0'.repeat(65)} b`, runs: [{ start: 2, end: 67 }] });
  assert.deepEqual(maskLongRuns('x'.repeat(64)), { masked: 'x'.repeat(64), runs: [] });
});

test('shiftIssues moves later issues and drops edited ones', () => {
  assert.deepEqual(
    shiftIssues([issue(0, 2), issue(6, 8)], 'ab cd ef', 'ab cXXd ef').map((i) => i.start),
    [0, 8],
  );
  assert.deepEqual(shiftIssues([issue(0, 2)], 'ab', 'aXb'), []);
  assert.deepEqual(shiftIssues([issue(0, 2)], 'ab', 'ab'), [issue(0, 2)]);
  const model: Issue = { ...issue(8, 11), model: true };
  assert.deepEqual(shiftIssues([model], 'My cats was ok', 'My cat was ok'), []);
  assert.equal(shiftIssues([model], 'My cats was ok', 'My cats was ok now').length, 1);
  assert.equal(shiftIssues([model], 'Oh. It. was', 'Ohh. It. was').length, 1);
});

test('shiftSpans follows an edit before, inside and after a span', () => {
  const span = [{ start: 3, end: 6 }];
  assert.deepEqual(shiftSpans(span, 'ab cde fg', 'Xab cde fg'), [{ start: 4, end: 7 }]);
  assert.deepEqual(shiftSpans(span, 'ab cde fg', 'ab cXde fg'), [{ start: 3, end: 7 }]);
  assert.deepEqual(shiftSpans(span, 'ab cde fg', 'ab cde fgX'), span);
});

test('isProtected covers code, gaps and the edges of links', () => {
  const node = {} as Text;
  const first = {} as Element;
  const second = {} as Element;
  const segments: Segment[] = [
    { node, start: 0, end: 4, code: false, link: null },
    { node, start: 4, end: 4, code: true, link: null },
    { node, start: 4, end: 9, code: true, link: null },
    { node, start: 11, end: 15, code: false, link: null },
    { node, start: 15, end: 15, code: false, link: first },
    { node, start: 15, end: 20, code: false, link: first },
    { node, start: 20, end: 25, code: false, link: first },
    { node, start: 25, end: 30, code: false, link: second },
  ];
  const cases = [
    [0, 4, false],
    [3, 5, true],
    [8, 12, true],
    [9, 11, true],
    [9, 15, true],
    [11, 15, false],
    [12, 17, true],
    [15, 18, true],
    [16, 20, false],
    [17, 25, false],
    [22, 27, true],
    [27, 30, false],
    [27, 31, true],
    [30, 31, true],
  ] as const;
  for (const [start, end, expected] of cases)
    assert.equal(isProtected(segments, start, end), expected, `${start} to ${end}`);
  assert.equal(isProtected([], 0, 5), false);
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
  const settings = { words: [], sites: ['a.com'], allSites: false, offHosts: ['b.com'], model: true };
  assert.deepEqual(switchSite(settings, 'c.com', true), { sites: ['a.com', 'c.com'] });
  assert.deepEqual(switchSite(settings, 'a.com', true), { sites: ['a.com'] });
  assert.deepEqual(switchSite(settings, 'a.com', false), { sites: [] });
  const everywhere = { ...settings, allSites: true };
  assert.deepEqual(switchSite(everywhere, 'c.com', false), { offHosts: ['b.com', 'c.com'] });
  assert.deepEqual(switchSite(everywhere, 'b.com', true), { offHosts: [] });
  assert.deepEqual(
    [isOn(settings, 'a.com'), isOn(settings, 'c.com'), isOn(everywhere, 'c.com'), isOn(everywhere, 'b.com')],
    [true, false, true, false],
  );
});

test('an embedded frame needs its own site switched on', () => {
  const settings = { words: [], sites: ['a.com', 'b.com'], allSites: false, offHosts: ['b.com'], model: true };
  const everywhere = { ...settings, allSites: true };
  assert.equal(areOn(settings, ['a.com', 'b.com']), true);
  assert.equal(areOn(settings, ['a.com', 'c.com']), false);
  assert.equal(areOn(settings, ['a.com', '']), false);
  assert.equal(areOn(everywhere, ['a.com', 'c.com']), true);
  assert.equal(areOn(everywhere, ['a.com', 'b.com']), false);
  assert.equal(frameHost({ url: 'https://a.com/form', origin: 'null' }), 'a.com');
  assert.equal(frameHost({ url: 'about:blank', origin: 'https://a.com' }), 'a.com');
  assert.equal(frameHost({ url: 'about:srcdoc', origin: 'null' }), '');
  assert.equal(frameHost({}), '');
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

test('long Docs are checked around the caret and the window only moves near its edge', () => {
  const raw = 'A line of text here.\n'.repeat(10_000);
  const first = pickWindow(raw, 100_000, { start: 0, end: 0 });
  assert.ok(first.start < 100_000 && first.end > 100_000 && first.end - first.start <= 35_000);
  assert.equal(raw[first.start - 1], '\n');
  assert.deepEqual(pickWindow(raw, 103_000, first), first);
  assert.notDeepEqual(pickWindow(raw, first.end - 100, first), first);
  assert.deepEqual(pickWindow('short', 2, first), { start: 0, end: 5 });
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

test('only the Docs editor gets the Docs scripts', () => {
  const at = (path: string): [boolean, boolean] => {
    const url = new URL(`https://docs.google.com${path}`);
    return [isDocsEditor(url), isSupported(url)];
  };
  assert.deepEqual(at('/document/d/1/edit'), [true, true]);
  assert.deepEqual(at('/a/example.com/document/d/1/edit'), [true, true]);
  assert.deepEqual(at('/forms/d/1/viewform'), [false, true]);
  assert.deepEqual(at('/spreadsheets/d/1/edit'), [false, false]);
  assert.deepEqual(
    [
      isDocsEditor(new URL('https://example.com/document/d/1')),
      isSupported(new URL('https://example.com/spreadsheets/')),
    ],
    [false, true],
  );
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

  for (const rule of RULES) {
    test(rule.id, () => {
      for (const [wrong, right] of rule.bad) {
        assert.equal(
          apply(
            wrong,
            checkRules(wrong).filter((edit) => edit.id === rule.id),
          ),
          right,
        );
      }
      for (const text of rule.ok) assert.deepEqual(checkRules(text), [], text);
    });
  }

  test('every edit covers visible text and keeps capitals', () => {
    for (const [wrong] of RULES.flatMap((rule) => rule.bad)) {
      for (const edit of checkRules(wrong)) assert.notEqual(wrong.slice(edit.start, edit.end).trim(), '', wrong);
    }
    assert.equal(apply('More easier ways exist.', checkRules('More easier ways exist.')), 'Easier ways exist.');
  });

  test('curly apostrophes match and stay curly', () => {
    assert.deepEqual(
      checkRules('She doesn’t likes it. Lets go.').map((edit) => edit.fixes[0]),
      ['like', 'Let’s'],
    );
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
      'the list of items ',
    ]) {
      const text = unit.repeat(Math.ceil(MAX_TEXT / unit.length)).slice(0, MAX_TEXT);
      const start = performance.now();
      checkRules(text);
      assert.ok(performance.now() - start < 1000, JSON.stringify(unit));
    }
  });
});

test('quiet hides names inside a sentence and keeps contractions first', () => {
  const spelled = (start: number, text: string, ...fixes: string[]): Issue => ({
    ...issue(start, start + text.length),
    text,
    fixes: fixes.map((fix) => ({ label: fix, text: fix })),
  });
  const text = 'Recieve it from Selina, he wont mind.';
  const kept = quiet(text, [
    spelled(0, 'Recieve', 'Receive'),
    spelled(16, 'Selina', 'Greek'),
    spelled(27, 'wont', 'wonk', "won't"),
  ]);
  assert.deepEqual(
    kept.map((item) => [item.text, item.fixes.map((fix) => fix.text)]),
    [
      ['Recieve', ['Receive']],
      ['wont', ["won't"]],
    ],
  );
});

test('withoutOverlap prefers the earlier group', () => {
  assert.deepEqual(
    withoutOverlap([issue(5, 9)], [issue(0, 6), issue(0, 4)]).map((item) => item.start),
    [0, 5],
  );
});

test('withoutOverlap keeps the first of any issues that share text', () => {
  const issues = Array.from({ length: 400 }, (_, index) => {
    const start = (index * 7919) % 1_000;
    return issue(start, start + 1 + (index % 9));
  });
  const expected: Issue[] = [];
  for (const item of issues)
    if (!expected.some((other) => item.start < other.end && other.start < item.end)) expected.push(item);
  assert.deepEqual(
    withoutOverlap(issues),
    expected.toSorted((a, b) => a.start - b.start),
  );
});
