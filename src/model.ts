import * as ort from 'onnxruntime-web/wasm';
import { Gector, type ModelData, type ModelEdit } from './gector.ts';

export type Model = { correct: (text: string) => Promise<ModelEdit[]>; release: () => Promise<void> };

async function load(name: string): Promise<Response> {
  const response = await fetch(chrome.runtime.getURL(name));
  if (!response.ok) throw new Error(`Could not read ${name}`);
  return response;
}

export async function loadModel(): Promise<Model> {
  const [wasm, weights, data] = await Promise.all([
    load('ort.wasm').then((response) => response.arrayBuffer()),
    load('grammar.onnx').then((response) => response.arrayBuffer()),
    load('grammar.json').then((response): Promise<ModelData> => response.json()),
  ]);
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = wasm;
  const session = await ort.InferenceSession.create(new Uint8Array(weights));
  const gector = new Gector(data, async (tokens) => {
    const shape = [1, tokens.length];
    const output = await session.run({
      input_ids: new ort.Tensor('int64', BigInt64Array.from(tokens, BigInt), shape),
      attention_mask: new ort.Tensor('int64', new BigInt64Array(tokens.length).fill(1n), shape),
    });
    const labels = output.logits_labels?.data;
    const errors = output.logits_d?.data;
    if (!(labels instanceof Float32Array) || !(errors instanceof Float32Array)) throw new Error('Unexpected output');
    return { labels, errors };
  });
  return { correct: (text) => gector.correct(text), release: () => session.release() };
}
