export type Settings = { words: string[]; offHosts: string[]; model: boolean };

export function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

export async function readSettings(): Promise<Settings> {
  const stored = await chrome.storage.local.get(['words', 'offHosts', 'model']);
  return { words: strings(stored.words), offHosts: strings(stored.offHosts), model: stored.model !== false };
}

export async function updateSettings(change: (latest: Settings) => Partial<Settings>): Promise<void> {
  await navigator.locks.request('settings', async () => {
    await chrome.storage.local.set(change(await readSettings()));
  });
}
