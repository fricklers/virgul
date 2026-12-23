import { isEnglish } from './locale.ts';
import { readSettings, updateSettings } from './settings.ts';
import {
  ALL_SITES,
  hasAccess,
  isOn,
  originsOf,
  switchAll,
  switchSite,
  switchStrict,
  isDocsEditor,
  isSupported,
} from './sites.ts';

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`Missing #${id}`);
  return found;
}

const site = element('site', HTMLSpanElement);
const active = element('active', HTMLInputElement);
const writingRow = element('writing-row', HTMLLabelElement);
const writing = element('writing', HTMLSelectElement);
const all = element('all', HTMLInputElement);
const model = element('model', HTMLInputElement);
const english = element('english', HTMLSelectElement);
const status = element('status', HTMLParagraphElement);
const websites = element('websites', HTMLElement);
const noSites = element('no-sites', HTMLParagraphElement);
const siteList = element('sites', HTMLUListElement);
const noWords = element('no-words', HTMLParagraphElement);
const wordList = element('words', HTMLUListElement);

let host: string | null = null;
let needsReload = false;

async function run(action: () => Promise<void>): Promise<void> {
  try {
    await action();
  } catch (error) {
    console.error(error);
    status.textContent = 'Something went wrong. Reopen this popup to try again.';
    status.hidden = false;
  }
}

async function currentHost(): Promise<string | null> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !URL.canParse(tab.url)) return null;
  const url = new URL(tab.url);
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !isSupported(url)) return null;
  needsReload = isDocsEditor(url);
  return url.hostname;
}

function showList(list: HTMLUListElement, empty: HTMLElement, items: string[], drop: (item: string) => void): void {
  empty.hidden = items.length > 0;
  list.replaceChildren(
    ...items
      .toSorted((a, b) => a.localeCompare(b))
      .map((text) => {
        const item = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = text;
        const remove = document.createElement('button');
        remove.textContent = 'Remove';
        remove.setAttribute('aria-label', `Remove ${text}`);
        remove.addEventListener('click', () => drop(text));
        item.append(label, remove);
        return item;
      }),
  );
}

async function render(): Promise<void> {
  const settings = await readSettings();
  settings.allSites &&= await hasAccess(ALL_SITES);
  const allowed = await Promise.all(settings.sites.map((name) => hasAccess(originsOf(name))));
  settings.sites = settings.sites.filter((_, index) => allowed[index]);
  site.textContent = host ? `Check ${host}` : 'Not available on this page';
  active.hidden = host === null;
  active.disabled = host === null;
  active.checked = host !== null && isOn(settings, host);
  writingRow.hidden = host === null;
  writing.disabled = !active.checked;
  writing.value = host !== null && settings.strictSites.includes(host) ? 'strict' : 'casual';
  all.checked = settings.allSites;
  model.checked = settings.model;
  model.disabled = host !== null && !active.checked;
  english.value = settings.english;
  websites.hidden = settings.allSites;
  showList(siteList, noSites, settings.sites, (name) =>
    change(() => updateSettings(({ sites }) => ({ sites: sites.filter((other) => other !== name) }))),
  );
  showList(wordList, noWords, settings.words, (word) =>
    change(() => updateSettings(({ words }) => ({ words: words.filter((other) => other !== word) }))),
  );
}

function change(action: () => Promise<void>): void {
  void run(async () => {
    try {
      await action();
    } finally {
      await render();
    }
  });
}

active.addEventListener('change', () => {
  const name = host;
  const on = active.checked;
  const needsAccess = on && !all.checked;
  if (name === null) return;
  change(async () => {
    if (needsAccess && !(await chrome.permissions.request({ origins: originsOf(name) }))) return;
    await updateSettings((latest) => switchSite(latest, name, on));
    status.textContent = 'Reload this document to start checking it.';
    status.hidden = !(on && needsReload);
  });
});
writing.addEventListener('change', () => {
  const name = host;
  const strict = writing.value === 'strict';
  if (name !== null) change(() => updateSettings((latest) => switchStrict(latest, name, strict)));
});
all.addEventListener('change', () => {
  const allSites = all.checked;
  change(async () => {
    if (allSites && !(await chrome.permissions.request({ origins: ALL_SITES }))) return;
    await updateSettings((latest) => switchAll(latest, allSites));
  });
});
model.addEventListener('change', () => {
  const checked = model.checked;
  change(() => updateSettings(() => ({ model: checked })));
});
english.addEventListener('change', () => {
  const { value } = english;
  if (isEnglish(value)) change(() => updateSettings(() => ({ english: value })));
});

void run(async () => {
  host = await currentHost();
  await render();
});
