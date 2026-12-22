import { createBinaryModuleFromUrl } from 'harper.js';
import { DeepChecker, ModelRunner } from './deep.ts';
import { Engine, type Checks } from './engine.ts';
import { parseRequest } from './messages.ts';
import { loadModel } from './model.ts';
import { readSettings, strings, updateSettings, type Settings } from './settings.ts';
import { MAX_WORDS, type CheckResponse, type Refresh, type Request } from './types.ts';

type Part = 'checker' | 'grammar model';

const runner = new ModelRunner(loadModel);
const deep = new DeepChecker(runner.correct);
const failing = new Set<Part>();

let enginePromise: Promise<Engine> | null = null;
let modelSwitch = new AbortController();
let settings: Promise<Settings> | null = null;
let reloads: Promise<void> = Promise.resolve();

const locked = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

async function startEngine(): Promise<Engine> {
  const engine = new Engine(createBinaryModuleFromUrl(chrome.runtime.getURL('harper.wasm'), 'full'));
  await engine.setWords((await readSettings()).words);
  return engine;
}

async function showBadge(): Promise<void> {
  const broken = failing.size > 0;
  await chrome.action.setBadgeText({ text: broken ? '!' : '' });
  await chrome.action.setTitle({
    title: broken ? `virgül: the ${[...failing].join(' and ')} stopped working` : 'virgül',
  });
}

async function fail(part: Part, error: unknown): Promise<CheckResponse> {
  failing.add(part);
  console.error(`virgül ${part} failed`, error instanceof Error ? error.name : 'unknown error');
  await showBadge();
  return { status: 'error' };
}

async function currentSettings(): Promise<Settings> {
  await locked;
  settings ??= readSettings();
  return settings;
}

async function checkSite(host: string): Promise<CheckResponse> {
  try {
    const { offHosts } = await currentSettings();
    return offHosts.includes(host) ? { status: 'off' } : { status: 'ok', issues: [], pending: [] };
  } catch (error) {
    settings = null;
    return fail('checker', error);
  }
}

async function scan(host: string, text: string): Promise<Checks | null> {
  try {
    const { offHosts, model } = await currentSettings();
    if (offHosts.includes(host)) return null;
    enginePromise ??= startEngine();
    const checks = await (await enginePromise).check(text, model ? deep.lookup : undefined);
    if (failing.delete('checker')) await showBadge();
    return checks;
  } catch (error) {
    settings = null;
    enginePromise = null;
    throw error;
  }
}

async function prepare(host: string): Promise<CheckResponse> {
  const checked = await check(host, '');
  if (checked.status !== 'ok') return checked;
  try {
    if ((await currentSettings()).model) await runner.prepare();
    return checked;
  } catch (error) {
    return fail('grammar model', error);
  }
}

async function check(host: string, text: string): Promise<CheckResponse> {
  try {
    const checks = await scan(host, text);
    if (!checks) return { status: 'off' };
    return {
      status: 'ok',
      issues: checks.issues,
      pending: checks.unchecked.map(({ start, text: sentence }) => ({ start, end: start + sentence.length })),
    };
  } catch (error) {
    return fail('checker', error);
  }
}

async function checkDeep(host: string, text: string, near: number): Promise<CheckResponse> {
  const { signal } = modelSwitch;
  const unchecked = await scan(host, text).then(
    (checks) => checks?.unchecked ?? [],
    () => [],
  );
  try {
    await deep.check(unchecked, near, signal);
    if (unchecked.length > 0 && failing.delete('grammar model')) await showBadge();
  } catch (error) {
    return fail('grammar model', error);
  }
  return check(host, text);
}

function addWord(word: string): Promise<void> {
  return updateSettings(({ words }) => {
    if (words.includes(word)) return {};
    if (words.length >= MAX_WORDS) throw new Error('Dictionary is full');
    return { words: [...words, word] };
  });
}

async function handle(request: Request): Promise<CheckResponse> {
  if (request.type === 'site') return checkSite(request.host);
  if (request.type === 'prepare') return prepare(request.host);
  if (request.type === 'check') return check(request.host, request.text);
  if (request.type === 'deep') return checkDeep(request.host, request.text, request.near);
  try {
    await addWord(request.word);
    return { status: 'ok', issues: [], pending: [] };
  } catch (error) {
    console.error('virgül could not save the word', error);
    return { status: 'error' };
  }
}

async function reloadDictionary(): Promise<void> {
  if (!enginePromise) return;
  try {
    await (await enginePromise).setWords((await readSettings()).words);
  } catch (error) {
    enginePromise = null;
    console.error('virgül could not reload the dictionary', error);
  }
}

async function refreshTabs(hosts: string[] | null): Promise<void> {
  const message: Refresh = { type: 'refresh', hosts };
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
    tabs.flatMap((tab) => (tab.id === undefined ? [] : [chrome.tabs.sendMessage(tab.id, message)])),
  );
}

async function onSettingsChanged({
  words,
  offHosts,
  model,
}: Record<string, chrome.storage.StorageChange>): Promise<void> {
  settings = null;
  if (model) {
    failing.delete('grammar model');
    await showBadge();
    if (model.newValue === false) {
      modelSwitch.abort();
      modelSwitch = new AbortController();
      await runner.close();
    }
    await refreshTabs(null);
  }
  if (words) {
    reloads = reloads.then(reloadDictionary);
    await reloads;
    await refreshTabs(null);
  }
  if (offHosts) {
    const before = strings(offHosts.oldValue);
    const after = strings(offHosts.newValue);
    await refreshTabs([...before, ...after].filter((host) => before.includes(host) !== after.includes(host)));
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;
  const request = parseRequest(message);
  if (!request) return false;
  void handle(request).then(respond);
  return true;
});

chrome.storage.onChanged.addListener((changes) => void onSettingsChanged(changes));
