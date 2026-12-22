import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import * as ort from 'onnxruntime-web/wasm';

import { DeepChecker, ModelRunner } from '../src/deep.ts';
import { Gector, type ModelData, type ModelEdit } from '../src/gector.ts';
import { modelIssues } from '../src/issues.ts';
import { parseRequest } from '../src/messages.ts';
import { editPosition, splitSentences } from '../src/text.ts';

const apply = (text: string, edits: ModelEdit[]): string =>
  edits.reduceRight((result, edit) => result.slice(0, edit.start) + edit.text + result.slice(edit.end), text);

describe('grammar model', () => {
  let gector: Gector;
  before(async () => {
    ort.env.wasm.numThreads = 1;
    const session = await ort.InferenceSession.create(await Bun.file('model/grammar.onnx').bytes());
    const data = (await Bun.file('model/grammar.json').json()) as ModelData;
    gector = new Gector(data, async (tokens) => {
      const shape = [1, tokens.length];
      const output = await session.run({
        input_ids: new ort.Tensor('int64', BigInt64Array.from(tokens, BigInt), shape),
        attention_mask: new ort.Tensor('int64', new BigInt64Array(tokens.length).fill(1n), shape),
      });
      const labels = output.logits_labels?.data;
      const errors = output.logits_d?.data;
      assert.ok(labels instanceof Float32Array && errors instanceof Float32Array);
      return { labels, errors };
    });
  });

  for (const [wrong, right] of [
    ['My colleagues was very helpful last week.', 'My colleagues were very helpful last week.'],
    ['The files was sent on Monday.', 'The files were sent on Monday.'],
    ['Did you received my email?', 'Did you receive my email?'],
    ['She doesn’t likes the blue version.', 'She doesn’t like the blue version.'],
    ['I saw the the cat.', 'I saw the cat.'],
  ] as const) {
    test(`fixes "${wrong}"`, async () => assert.equal(apply(wrong, await gector.correct(wrong)), right));
  }

  for (const text of [
    'All I had to do was send the file.',
    'Does everyone have a laptop?',
    'I have worked here since 2019.',
    'meltmedia is a custom software company.',
    'The interviews in in-person rooms went well.',
    '😀 We shipped it, and it works well.',
    '',
    '!!!',
  ]) {
    test(`leaves "${text}" alone`, async () => assert.deepEqual(await gector.correct(text), []));
  }

  test('skips sentences that are too long', async () => {
    assert.deepEqual(await gector.correct('She go home '.repeat(100)), []);
  });

  test('very long words cost nothing and do not hide other mistakes', async () => {
    const id = 'a1b2c3d4'.repeat(1_000);
    const text = `The files was sent to ${id} on Monday.`;
    const start = performance.now();
    assert.equal(apply(text, await gector.correct(text)), text.replace('was', 'were'));
    assert.deepEqual(await gector.correct(`Open ${'a1b2c3d4-'.repeat(1_000)} now.`), []);
    assert.ok(performance.now() - start < 1000);
  });
});

describe('deep checker', () => {
  const never = new AbortController().signal;
  const sentences = (...texts: string[]): { text: string; start: number }[] =>
    texts.map((text, index) => ({ text, start: index * 10 }));
  const recording = (seen: string[]): DeepChecker =>
    new DeepChecker((text) => {
      seen.push(text);
      return Promise.resolve([]);
    });

  test('lets other work run between sentences', async () => {
    const seen: string[] = [];
    setTimeout(() => seen.push('other work'));
    await recording(seen).check(sentences('a', 'b'), 0, never);
    assert.deepEqual(seen, ['a', 'other work', 'b']);
  });

  test('takes a small batch near the edit, once per distinct sentence', async () => {
    const seen: string[] = [];
    const checker = recording(seen);
    await checker.check(sentences('a', 'b', 'c', 'c', 'd', 'e', 'f', 'g'), 70, never);
    assert.deepEqual(seen, ['g', 'f', 'e', 'd', 'c']);
    assert.deepEqual(checker.lookup('c'), []);
    assert.equal(checker.lookup('a'), undefined);
    await checker.check(sentences('g', 'a'), 0, never);
    assert.deepEqual(seen, ['g', 'f', 'e', 'd', 'c', 'a']);
  });

  test('checks from different tabs do not cancel each other', async () => {
    const seen: string[] = [];
    const checker = recording(seen);
    await Promise.all([checker.check(sentences('a', 'b'), 0, never), checker.check(sentences('c', 'd'), 0, never)]);
    assert.deepEqual(seen.toSorted(), ['a', 'b', 'c', 'd']);
  });

  test('stops when the model is switched off', async () => {
    const seen: string[] = [];
    const off = new AbortController();
    const checker = new DeepChecker((text) => {
      seen.push(text);
      off.abort();
      return Promise.resolve([]);
    });
    await checker.check(sentences('a', 'b'), 0, off.signal);
    assert.deepEqual(seen, ['a']);
  });

  test('a failure is reported and not remembered', async () => {
    const checker = new DeepChecker(() => Promise.reject(new Error('broken')));
    await assert.rejects(checker.check(sentences('a'), 0, never));
    assert.equal(checker.lookup('a'), undefined);
  });
});

describe('model runner', () => {
  const setup = (correct: (text: string) => Promise<ModelEdit[]>): { runner: ModelRunner; log: string[] } => {
    const log: string[] = [];
    const runner = new ModelRunner(() => {
      log.push('load');
      return Promise.resolve({
        correct: async (text) => {
          log.push(`start ${text}`);
          await Bun.sleep(2);
          log.push(`end ${text}`);
          return correct(text);
        },
        release: () => {
          log.push('release');
          return Promise.resolve();
        },
      });
    });
    return { runner, log };
  };

  test('runs one sentence at a time and releases after the last one', async () => {
    const { runner, log } = setup(() => Promise.resolve([]));
    await Promise.all([runner.correct('a'), runner.correct('b'), runner.close()]);
    assert.deepEqual(log, ['load', 'start a', 'end a', 'start b', 'end b', 'release']);
    await runner.close();
    await runner.correct('c');
    assert.deepEqual(log.slice(6), ['load', 'start c', 'end c']);
  });

  test('releases after a failed sentence and loads again', async () => {
    const { runner, log } = setup((text) =>
      text === 'bad' ? Promise.reject(new Error('broken')) : Promise.resolve([]),
    );
    await assert.rejects(runner.correct('bad'), /broken/);
    assert.deepEqual(await runner.correct('good'), []);
    assert.deepEqual(log, ['load', 'start bad', 'end bad', 'release', 'load', 'start good', 'end good']);
  });

  test('a failed load is reported and tried again', async () => {
    let loads = 0;
    const runner = new ModelRunner(() => {
      loads++;
      return Promise.reject(new Error('missing'));
    });
    await assert.rejects(runner.correct('a'), /missing/);
    await assert.rejects(runner.correct('a'), /missing/);
    await runner.close();
    assert.equal(loads, 2);
  });
});

test('splitSentences keeps offsets and skips fragments', () => {
  const text = 'Hi.  This is one sentence.\nAnd here is another one! Ok.';
  const found = splitSentences(text);
  assert.deepEqual(
    found.map((item) => item.text),
    ['This is one sentence.', 'And here is another one!'],
  );
  for (const item of found) assert.equal(text.slice(item.start, item.start + item.text.length), item.text);
});

test('model edits on misspelled words only pass when they add an apostrophe', () => {
  const typo = { start: 4, end: 8, text: 'dont', message: '', spelling: true, fixes: [] };
  const sentence = { start: 0, text: 'She dont know.' };
  assert.equal(modelIssues(sentence, [{ start: 4, end: 8, text: 'donts' }], [typo]).length, 0);
  assert.equal(modelIssues(sentence, [{ start: 4, end: 8, text: "doesn't" }], [typo]).length, 1);
});

test('editPosition finds the first difference', () => {
  assert.equal(editPosition('abc', 'abXc'), 2);
  assert.equal(editPosition('abc', 'abc'), 3);
});

test('deep requests need a finite position', () => {
  const request = { type: 'deep', host: 'a', text: 'b' };
  assert.equal(parseRequest(request), null);
  assert.equal(parseRequest({ ...request, near: Infinity }), null);
  assert.deepEqual(parseRequest({ ...request, near: 1 }), { ...request, near: 1 });
});
