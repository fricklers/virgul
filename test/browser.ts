import { constants } from 'node:fs';
import { access, cp, mkdtemp, rename, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, relative } from 'node:path';
import { chromium } from 'playwright-core';

const exists = (path: string): Promise<boolean> =>
  access(path).then(
    () => true,
    () => false,
  );

export async function browserPath(): Promise<string> {
  const original = chromium.executablePath();
  if (process.platform !== 'darwin') return original;
  const app = original.slice(0, original.indexOf('.app/') + '.app'.length);
  const revision = /chromium-(\d+)/.exec(original)?.[1];
  if (!app.endsWith('.app') || !revision) throw new Error(`Unexpected Chromium path: ${original}`);
  const home = join(tmpdir(), `virgul-chromium-${revision}`);
  if (!(await exists(home))) {
    const draft = await mkdtemp(join(tmpdir(), 'virgul-chromium-draft-'));
    const copy = join(draft, basename(app));
    await cp(app, copy, { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE });
    await Bun.$`plutil -replace LSBackgroundOnly -bool true ${join(copy, 'Contents/Info.plist')}`.quiet();
    try {
      await rename(draft, home);
    } catch (error) {
      await rm(draft, { recursive: true });
      if (!(await exists(home))) throw error;
    }
  }
  return join(home, basename(app), relative(app, original));
}
