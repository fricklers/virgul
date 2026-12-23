import { DEFAULT_SITES } from './sites.ts';

export type Settings = { words: string[]; sites: string[]; allSites: boolean; offHosts: string[]; model: boolean };

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

export async function readSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(['words', 'sites', 'allSites', 'offHosts', 'model']);
  const offHosts = strings(stored.offHosts);
  return {
    words: strings(stored.words),
    sites:
      stored.sites === undefined ? DEFAULT_SITES.filter((site) => !offHosts.includes(site)) : strings(stored.sites),
    allSites: stored.allSites === true,
    offHosts,
    model: stored.model !== false,
  };
}

export async function updateSettings(change: (latest: Settings) => Partial<Settings>): Promise<void> {
  await navigator.locks.request('settings', async () => {
    await chrome.storage.local.set(change(await readSettings()));
  });
}
