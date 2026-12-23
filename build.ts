import { cp, mkdir, rm } from 'node:fs/promises';

const RELEASE = 'https://github.com/fricklers/virgul/releases/download/model-v1';
const MODEL = {
  'grammar.onnx': '40c5b4ac3b664a153855cada7c0438b1de796d2448b17f0916ae6f83b1bd439c',
  'grammar.json': 'aa2f5efc5f2b3b676d7fd16a78c5fda2df6b212a89dff4c39c93b152a8f03cc5',
};
const REFUSE_IMPORT =
  "function refuseImport() { return Promise.reject(new Error('virgül does not load code at runtime')); }";

async function digest(path: string): Promise<string> {
  const hash = new Bun.CryptoHasher('sha256');
  for await (const part of Bun.file(path).stream()) hash.update(part);
  return hash.digest('hex');
}

async function ensureModel(): Promise<void> {
  await mkdir('model', { recursive: true });
  for (const [name, expected] of Object.entries(MODEL)) {
    const path = `model/${name}`;
    if (!(await Bun.file(path).exists())) {
      console.log(`Downloading ${name}`);
      const response = await fetch(`${RELEASE}/${name}`);
      if (!response.ok) throw new Error(`Could not download ${name}: HTTP ${response.status}`);
      await Bun.write(path, response);
    }
    if ((await digest(path)) !== expected)
      throw new Error(`${path} does not match its checksum. Delete it and rebuild.`);
  }
}

await ensureModel();
await rm('dist', { recursive: true, force: true });
await mkdir('dist');
const result = await Bun.build({
  entrypoints: ['src/background.ts', 'src/content.ts', 'src/popup.ts', 'src/docs-page.ts'],
  outdir: 'dist',
  target: 'browser',
  format: 'iife',
  external: ['fs', 'module', 'worker_threads'],
  minify: { syntax: true },
  define: { 'import.meta.url': '"about:blank"' },
});
for (const log of result.logs) console.warn(log);
if (!result.success) throw new Error('Build failed');
for (const { path } of result.outputs) {
  const code = await Bun.file(path).text();
  const blocked = code.replace(/\bimport\s*\(/g, 'refuseImport(');
  if (blocked !== code) await Bun.write(path, `${REFUSE_IMPORT}\n${blocked}`);
}
await cp('static', 'dist', { recursive: true });
await cp('node_modules/harper.js/dist/harper_wasm_bg.wasm', 'dist/harper.wasm');
await cp('node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm', 'dist/ort.wasm');
for (const name of Object.keys(MODEL)) await cp(`model/${name}`, `dist/${name}`);
console.log('Built dist/');
