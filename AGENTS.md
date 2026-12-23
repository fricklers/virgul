# Working on virgül

virgül is a private grammar checker for Chrome that has to be fast, accurate and safe on any page. `README.md` explains what it does and how the parts fit together. This file covers what the code does not show.

## What good looks like

- **Private:** text stays on the computer. virgül makes no network requests at runtime, stores only settings and dictionary words, and reads a page only after the background worker confirms that the site is on.
- **Safe:** pages are untrusted, so their text is rendered with `textContent`, and events the page could fake are ignored.
- **Careful with someone's writing:** a fix is applied only where the text still matches what was checked. A missed mistake is better than a false alarm or a damaged document.
- **Quiet:** the suggestion card shows fixes without explanations. The name is lowercase everywhere.

Do what was asked. If you notice other work worth doing, list it at the end and leave it alone. Check with the owner before adding a permission, a runtime dependency, a network request or another language.

## Testing

Tests here are few on purpose. Add one for a bug that was fixed or for something that would break without anyone noticing, and extend an existing test when you can. Grammar rules carry their own `bad` and `ok` examples in `src/rules.ts`, so they need no separate test.

While working, run the tests for what you changed, once. Run `bun run verify` once at the end. Skip benchmarks and repeat runs unless asked.

- One-off browser scripts should use `browserPath()` from `test/browser.ts`, because the original Chromium app makes the macOS Dock resize on every launch.
- Headless Chromium cannot click the permission dialog, so tests call `approve()` before switching a site on.

## Shipping

- bun handles everything: installing, building, testing, linting and formatting.
- A change to the extension bumps the version in both `package.json` and `static/manifest.json`. Docs and tests do not need a bump.
- `README.md` and `docs/screenshots/` change together with the behavior they describe.
- The repo is public, so names, local paths and private text stay out of code, screenshots and commits.
- A default site is listed in two places: `DEFAULT_SITES` in `src/sites.ts` and `host_permissions` in `static/manifest.json`.

## Google Docs

Docs support relies on an undocumented Google feature that can change at any time. `test/docs.html` only imitates it, so when something breaks, look at a real document first. Use a document you own, because typing in someone else's notifies them.
