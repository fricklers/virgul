import { createBinaryModuleFromUrl } from 'harper.js';
import { DeepChecker, ModelRunner } from './deep.ts';
import { Engine, type Checks } from './engine.ts';
import { parseRequest } from './messages.ts';
import { loadModel } from './model.ts';
import { readSettings, strings, updateSettings, type Settings } from './settings.ts';
import {
  ALL_SITES,
  areOn,
  DEFAULT_SITES,
  DOCS_HOST,
  DOCS_PAGES,
  frameHost,
  hasAccess,
  isDocsEditor,
  isOn,
  isSupported,
  originsOf,
  switchAll,
  UNSUPPORTED_PAGES,
} from './sites.ts';
import { MAX_WORDS, type CheckResponse, type Refresh, type Request } from './types.ts';

type Part = 'checker' | 'grammar model' | 'website list';

const runner = new ModelRunner(loadModel);
const deep = new DeepChecker(runner.correct);
const failing = new Set<Part>();

let enginePromise: Promise<Engine> | null = null;
let modelSwitch = new AbortController();
let settings: Promise<Settings> | null = null;
let reloads: Promise<void> = Promise.resolve();
let syncs: Promise<void> = Promise.resolve();

const locked = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });

async function startEngine(): Promise<Engine> {
  const { words, english } = await readSettings();
  const engine = new Engine(createBinaryModuleFromUrl(chrome.runtime.getURL('harper.wasm'), 'full'), english);
  await engine.setWords(words);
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

async function checkSite(hosts: string[]): Promise<CheckResponse> {
  try {
    return areOn(await currentSettings(), hosts) ? { status: 'ok', issues: [], pending: [] } : { status: 'off' };
  } catch (error) {
    settings = null;
    return fail('checker', error);
  }
}

function isStrict({ strictSites }: Settings, [page = '']: string[]): boolean {
  return strictSites.includes(page);
}

async function scan(hosts: string[], text: string): Promise<Checks | null> {
  try {
    const latest = await currentSettings();
    if (!areOn(latest, hosts)) return null;
    enginePromise ??= startEngine();
    const checks = await (
      await enginePromise
    ).check(text, isStrict(latest, hosts), latest.model ? deep.lookup : undefined);
    if (failing.delete('checker')) await showBadge();
    return checks;
  } catch (error) {
    settings = null;
    enginePromise = null;
    throw error;
  }
}

async function prepare(hosts: string[]): Promise<CheckResponse> {
  const checked = await check(hosts, '');
  if (checked.status !== 'ok') return checked;
  try {
    if ((await currentSettings()).model) await runner.prepare();
    return checked;
  } catch (error) {
    return fail('grammar model', error);
  }
}

async function check(hosts: string[], text: string): Promise<CheckResponse> {
  try {
    const checks = await scan(hosts, text);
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

async function checkDeep(hosts: string[], text: string, near: number): Promise<CheckResponse> {
  const { signal } = modelSwitch;
  const unchecked = await scan(hosts, text).then(
    (checks) => checks?.unchecked ?? [],
    () => [],
  );
  try {
    await deep.check(unchecked, near, signal);
    if (unchecked.length > 0 && failing.delete('grammar model')) await showBadge();
  } catch (error) {
    return fail('grammar model', error);
  }
  return check(hosts, text);
}

function addWord(word: string): Promise<void> {
  return updateSettings(({ words }) => {
    if (words.includes(word)) return {};
    if (words.length >= MAX_WORDS) throw new Error('Dictionary is full');
    return { words: [...words, word] };
  });
}

function handleText(request: Exclude<Request, { type: 'add-word' }>, hosts: string[]): Promise<CheckResponse> {
  if (request.type === 'site') return checkSite(hosts);
  if (request.type === 'prepare') return prepare(hosts);
  if (request.type === 'check') return check(hosts, request.text);
  return checkDeep(hosts, request.text, request.near);
}

async function handle(request: Request, frame: string): Promise<CheckResponse> {
  if (request.type !== 'add-word') return handleText(request, [request.host, frame]);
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

async function refreshTabs(restart: boolean): Promise<void> {
  const message: Refresh = { type: 'refresh', restart };
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
    tabs.flatMap((tab) => (tab.id === undefined ? [] : [chrome.tabs.sendMessage(tab.id, message)])),
  );
}

async function allowedOrigins(): Promise<string[]> {
  const { sites, allSites } = await readSettings();
  if (allSites && (await hasAccess(ALL_SITES))) return ALL_SITES;
  const origins = await Promise.all(
    sites.map(originsOf).map(async (wanted) => ((await hasAccess(wanted)) ? wanted : [])),
  );
  return origins.flat();
}

function scriptsFor(matches: string[], docs: boolean): chrome.scripting.RegisteredContentScript[] {
  if (matches.length === 0) return [];
  const site: chrome.scripting.RegisteredContentScript = {
    id: 'site',
    matches,
    excludeMatches: [...DOCS_PAGES, ...UNSUPPORTED_PAGES],
    js: ['content.js'],
    allFrames: true,
    runAt: 'document_idle',
  };
  if (!docs) return [site];
  return [
    site,
    { id: 'docs-page', matches: DOCS_PAGES, js: ['docs-page.js'], runAt: 'document_start', world: 'MAIN' },
    { id: 'docs', matches: DOCS_PAGES, js: ['content.js'], runAt: 'document_start' },
  ];
}

async function registerScripts(scripts: chrome.scripting.RegisteredContentScript[]): Promise<void> {
  const known = (await chrome.scripting.getRegisteredContentScripts()).map(({ id }) => id);
  const gone = known.filter((id) => !scripts.some((script) => script.id === id));
  const kept = scripts.filter(({ id }) => known.includes(id));
  const added = scripts.filter(({ id }) => !known.includes(id));
  if (gone.length > 0) await chrome.scripting.unregisterContentScripts({ ids: gone });
  if (kept.length > 0) await chrome.scripting.updateContentScripts(kept);
  if (added.length > 0) await chrome.scripting.registerContentScripts(added);
}

async function addToOpenTabs(matches: string[]): Promise<void> {
  if (matches.length === 0) return;
  const tabs = await chrome.tabs.query({ url: matches, discarded: false });
  await Promise.allSettled(
    tabs.flatMap(({ id, url }) => {
      if (id === undefined || !url) return [];
      const place = new URL(url);
      if (isDocsEditor(place) || !isSupported(place)) return [];
      return [chrome.scripting.executeScript({ target: { tabId: id, allFrames: true }, files: ['content.js'] })];
    }),
  );
}

function syncSites(openTabs: boolean): Promise<void> {
  syncs = syncs.then(async () => {
    try {
      const matches = await allowedOrigins();
      const docs = isOn(await readSettings(), DOCS_HOST) && (await hasAccess(originsOf(DOCS_HOST)));
      await registerScripts(scriptsFor(matches, docs));
      if (openTabs) await addToOpenTabs(matches);
      if (failing.delete('website list')) await showBadge();
    } catch (error) {
      await fail('website list', error);
    }
  });
  return syncs;
}

async function dropAccess(hosts: string[]): Promise<void> {
  const origins = hosts.filter((host) => !DEFAULT_SITES.includes(host)).flatMap(originsOf);
  if (origins.length === 0) return;
  try {
    await chrome.permissions.remove({ origins });
  } catch (error) {
    console.error('virgül could not give up access to a site', error);
  }
}

async function onAccessAdded({ origins = [] }: chrome.permissions.Permissions): Promise<void> {
  if (origins.length === 0) return;
  const everywhere = ALL_SITES.every((origin) => origins.includes(origin));
  const hosts = origins.flatMap((origin) => (URL.canParse(origin) ? [new URL(origin).hostname] : []));
  const chosen = hosts.filter((host) => !host.includes('*'));
  await updateSettings(({ sites, allSites, offHosts }) => {
    if (everywhere) return { allSites: true };
    const added = [...new Set([...sites, ...chosen])];
    return allSites ? { sites: added } : { sites: added, offHosts: offHosts.filter((host) => !chosen.includes(host)) };
  });
  await syncSites(true);
}

async function onAccessRemoved(): Promise<void> {
  if (!(await hasAccess(ALL_SITES))) await updateSettings((latest) => switchAll(latest, false));
  await syncSites(false);
}

async function onSettingsChanged({
  words,
  sites,
  allSites,
  offHosts,
  strictSites,
  model,
  english,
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
    await refreshTabs(false);
  }
  if (words) {
    reloads = reloads.then(reloadDictionary);
    await reloads;
    await refreshTabs(false);
  }
  if (english) {
    enginePromise = null;
    await refreshTabs(false);
  }
  if (strictSites) await refreshTabs(false);
  if (sites || allSites || offHosts) {
    await syncSites(true);
    await refreshTabs(true);
  }
  if (sites) {
    const after = strings(sites.newValue);
    await dropAccess(strings(sites.oldValue).filter((host) => !after.includes(host)));
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return false;
  const request = parseRequest(message);
  if (!request) return false;
  void handle(request, frameHost(sender)).then(respond);
  return true;
});

chrome.storage.onChanged.addListener((changes) => void onSettingsChanged(changes));
chrome.runtime.onInstalled.addListener(() => void syncSites(false));
chrome.permissions.onAdded.addListener((added) => void onAccessAdded(added));
chrome.permissions.onRemoved.addListener(() => void onAccessRemoved());
