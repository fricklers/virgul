# Working on virgül

Read `README.md` first for what virgül does and how the parts fit together. This file only has the rules that are easy to miss.

## Always

- Use bun for everything. Run `bun run verify` before you call a change done.
- Every change to the extension itself bumps the version in both `package.json` and `static/manifest.json`. Changes to docs or tests alone do not.
- Update `README.md` in the same change when behavior, permissions or limits change. Retake `docs/screenshots/` when the interface changes.
- This repo is public. Keep names, local paths and private text out of code, tests, screenshots and commits.

## Ask first

- New permissions, host permissions or runtime dependencies.
- Anything that sends data out. virgül makes no network requests at runtime, and only `build.ts` downloads anything.
- Languages other than US English. Other languages are skipped on purpose.

## Code

- Page text is untrusted. Render it with `textContent`, never as HTML, and ignore events that are not trusted.
- Read nothing from a page until the background worker confirms that the site is on, and stop when it is switched off.
- Never log or store what someone typed. Only the settings and dictionary words are saved.
- Add new files in `src/` to the list in the "source has no HTML injection" test in `test/unit.test.ts`.
- A default site needs an entry in `DEFAULT_SITES` (`src/sites.ts`) and in `host_permissions` (`static/manifest.json`).
- Each rule in `src/rules.ts` carries its own `bad` and `ok` examples. A missed mistake is better than a false alarm.
- The suggestion card shows fixes only, no explanations. The name is always lowercase: virgül.

## Browser tests

- Start Chromium with `browserPath()` from `test/browser.ts`, also in one-off scripts. The original app makes the macOS Dock resize on every launch.
- Headless Chromium cannot click the permission dialog. Use `approve()` in `test/e2e.test.ts` before switching a site on.

## Google Docs

- It relies on an undocumented Google feature. When it breaks, check on a real document first, because `test/docs.html` only imitates it.
- Apply a fix only if the document still has the text that was checked, and never repeat a fix that failed.
- Never type in or suggest changes to a document that is not yours.
