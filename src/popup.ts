import { readSettings, updateSettings } from './settings.ts';

function element<T extends HTMLElement>(id: string, type: new () => T): T {
  const found = document.getElementById(id);
  if (!(found instanceof type)) throw new Error(`Missing #${id}`);
  return found;
}

const site = element('site', HTMLSpanElement);
const active = element('active', HTMLInputElement);
const model = element('model', HTMLInputElement);
const status = element('status', HTMLParagraphElement);
const empty = element('empty', HTMLParagraphElement);
const list = element('words', HTMLUListElement);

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
  return url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname : null;
}

async function showWords(): Promise<void> {
  const { words } = await readSettings();
  empty.hidden = words.length > 0;
  list.replaceChildren(
    ...words
      .toSorted((a, b) => a.localeCompare(b))
      .map((word) => {
        const item = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = word;
        const remove = document.createElement('button');
        remove.textContent = 'Remove';
        remove.setAttribute('aria-label', `Remove ${word}`);
        remove.addEventListener(
          'click',
          () =>
            void run(async () => {
              await updateSettings(({ words: latest }) => ({ words: latest.filter((other) => other !== word) }));
              await showWords();
            }),
        );
        item.append(label, remove);
        return item;
      }),
  );
}

void run(async () => {
  const host = await currentHost();
  site.textContent = host ? `Check ${host}` : 'Not available on this page';
  active.hidden = host === null;
  active.disabled = host === null;
  if (host !== null) {
    active.checked = !(await readSettings()).offHosts.includes(host);
    model.disabled = !active.checked;
    active.addEventListener(
      'change',
      () =>
        void run(async () => {
          const checked = active.checked;
          model.disabled = !checked;
          await updateSettings(({ offHosts }) => {
            const others = offHosts.filter((other) => other !== host);
            return { offHosts: checked ? others : [...others, host] };
          });
        }),
    );
  }
  model.checked = (await readSettings()).model;
  model.addEventListener('change', () => {
    const checked = model.checked;
    void run(() => updateSettings(() => ({ model: checked })));
  });
  await showWords();
});
