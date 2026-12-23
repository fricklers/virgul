import type { Settings } from './settings.ts';

export const DEFAULT_SITES = ['mail.google.com', 'docs.google.com', 'app.notion.com'];
export const STRICT_SITES = ['docs.google.com', 'app.notion.com'];
export const ALL_SITES = ['http://*/*', 'https://*/*'];
export const DOCS_HOST = 'docs.google.com';
export const DOCS_PAGES = [`https://${DOCS_HOST}/document/*`, `https://${DOCS_HOST}/a/*/document/*`];
export const UNSUPPORTED_PAGES = ['spreadsheets', 'presentation', 'drawings'].flatMap((name) => [
  `https://${DOCS_HOST}/${name}/*`,
  `https://${DOCS_HOST}/a/*/${name}/*`,
]);

type Place = { hostname: string; pathname: string };

export function isDocsEditor({ hostname, pathname }: Place): boolean {
  return hostname === DOCS_HOST && /^\/(?:a\/[^/]+\/)?document\//.test(pathname);
}

export function isSupported({ hostname, pathname }: Place): boolean {
  return hostname !== DOCS_HOST || !/^\/(?:a\/[^/]+\/)?(?:spreadsheets|presentation|drawings)\//.test(pathname);
}

export function originsOf(host: string): string[] {
  return DEFAULT_SITES.includes(host) ? [`https://${host}/*`] : [`http://${host}/*`, `https://${host}/*`];
}

export function isOn({ sites, allSites, offHosts }: Settings, host: string): boolean {
  return allSites ? !offHosts.includes(host) : sites.includes(host);
}

export function areOn(settings: Settings, hosts: string[]): boolean {
  return hosts.every((host) => isOn(settings, host));
}

export function frameHost({ url, origin }: { url?: string; origin?: string }): string {
  const hosts = [url, origin].map((address) => (address && URL.canParse(address) ? new URL(address).hostname : ''));
  return hosts.find((host) => host !== '') ?? '';
}

export function switchSite({ sites, allSites, offHosts }: Settings, host: string, on: boolean): Partial<Settings> {
  const list = allSites ? offHosts : sites;
  const others = list.filter((other) => other !== host);
  const next = on === allSites ? others : [...others, host];
  return allSites ? { offHosts: next } : { sites: next };
}

export function switchStrict({ strictSites }: Settings, host: string, strict: boolean): Partial<Settings> {
  const others = strictSites.filter((other) => other !== host);
  return { strictSites: strict ? [...others, host] : others };
}

export function hasAccess(origins: string[]): Promise<boolean> {
  return chrome.permissions.contains({ origins });
}
