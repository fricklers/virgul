import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';
import * as ort from 'onnxruntime-web/wasm';

import { Gector, type ModelData, type ModelEdit } from '../src/gector.ts';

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

  test('fixes grammar and leaves correct text alone', async () => {
    for (const [text, right] of [
      ['The files was sent on Monday.', 'The files were sent on Monday.'],
      ['Did you received my email?', 'Did you receive my email?'],
      ['All I had to do was send the file.', 'All I had to do was send the file.'],
      ['😀 We shipped it, and it works well.', '😀 We shipped it, and it works well.'],
    ] as const)
      assert.equal(apply(text, await gector.correct(text)), right);
  });
});
