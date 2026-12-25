# virgül

A private English grammar and spelling checker for Chrome. It runs entirely on your computer: no server, no account, and nothing you type leaves the browser. It runs [Harper](https://github.com/Automattic/harper) as WebAssembly inside the extension, and a small local grammar model catches what Harper misses.

<img src="docs/screenshots/grammar.png" width="640" alt="A message with four underlined mistakes. A small card under &quot;was&quot; suggests &quot;were&quot;.">

## Install

1. Download or clone this repo, install [bun](https://bun.com) 1.5 or newer, then run `bun ci && bun run build`. The first build downloads the grammar model (112 MB) from this repo's `model-v1` release and checks its checksum.
2. Open `chrome://extensions` and activate Developer mode.
3. Choose "Load unpacked" and select `dist/`.
4. Reload Gmail, Google Docs and Notion tabs that were already open.

After a code change, build again and press the reload icon on the extension card.

## Use

Point at or click underlined text to see fixes. Red is spelling, blue is everything else. The toolbar popup lists your websites and your dictionary. A `!` on the icon means the checker failed.

<img src="docs/screenshots/spelling.png" width="640" alt="A card under &quot;replacment&quot; with three spelling suggestions, Add to dictionary and Ignore.">

<img src="docs/screenshots/popup.png" width="292" alt="The toolbar popup with a switch and a writing mode for the site, then the deeper grammar check and the kind of English, the websites with a switch for all of them, and the dictionary.">

virgül only runs on the websites you choose. Gmail, Google Docs and Notion (`app.notion.com`) are on from the start, and you can remove them. To add a site, open it and switch on "Check ..." in the popup. Chrome asks once for access to that site, and open tabs work right away, except a Google Doc, which needs a reload. "Check all websites" is off by default. While it is on, switching a site off makes it an exception, and the site stays off after you switch "Check all websites" off. A form embedded from another site is only checked if that site is switched on too.

"Writing mode" in the popup sets how strict virgül is on the site you are on. **Casual** leaves chat language alone: "gonna", "tbh", "dont", a lowercase "i", "less people", "Me and Tom went", "I have seen him yesterday" and questions like "How it works?" and "What you are doing?". It still flags typos, wrong words and broken agreement. **Strict** flags those too, along with style points such as a missing Oxford comma. Google Docs and Notion start as Strict (`STRICT_SITES` in `src/sites.ts`), every other site as Casual, and virgül remembers what you choose. What only Strict flags is decided in `src/strict.ts`, and by the last argument of a rule in `src/rules.ts`.

"English" in the popup switches between American, British, Australian, Canadian and Indian spelling. Until you choose one, virgül uses the first of these in your browser's language list, or American if there is none. Everyday words that Harper does not know, such as "webpage", "falafel" and the Canadian "toonie", are listed in `src/english.ts`.

The starting list is `DEFAULT_SITES` in `src/sites.ts`, and each entry also needs a line under `host_permissions` in `static/manifest.json`.

Suggestions come from three places. Where two flag the same words, the first in this list wins:

1. **Rules** (`src/rules.ts`): common mistakes that follow a pattern. Each rule carries its own examples, and the tests run them.
2. **Grammar model** (`src/gector.ts`): mistakes that depend on the whole sentence.
3. **Harper**: spelling and basic grammar. Unknown capitalized words in the middle of a sentence are treated as names and not flagged. At the start of a sentence that only happens when no known word comes close.

In rich text, nothing is suggested inside code or across an image, a mention, a line break or the edge of a link, because the fix would remove it.

Paragraphs that look Turkish, Dutch or French are skipped (`src/language.ts`). Google Sheets, Slides and Drawings, code editors, and password, card and one-time-code fields are not checked. A field that was ever seen as a password stays unchecked, even after "show password" turns it into plain text. Only the first 50,000 characters of a field are checked, up to the last full sentence. Unbroken runs of 65 characters or more, such as long links and keys, are hidden from Harper because they can crash it.

It only checks English. The grammar model takes about 630 MB of memory while you type, and about 200 MB is used without it.

## Google Docs

Google Docs draws its text as an image, so virgül cannot read it like a normal page. Docs has an undocumented feature for extensions that returns the text, the selection and an invisible box for each piece of text on screen. It works in three parts:

- `src/docs-page.ts` runs inside the page, only on `docs.google.com/document`. It switches the feature on, reads the text and applies a fix by selecting the words and pasting the new ones. It has no access to the extension.
- `src/docs.ts` runs in the extension's own isolated world and talks to it over a private channel that is set up before any script of the page runs.
- `src/docs-text.ts` matches the boxes to the text, so underlines land under the right words.

A fix is only applied if the document still has the exact text that was checked, and it is never tried twice. View-only documents, links, text that someone suggested deleting, and anything across an image or a chip are left alone. So is a suggestion that touches code-font text, or text that is not on screen, because its font is unknown. Docs is read every 0.4 seconds, but underlines are only redrawn when something changed. In a document longer than 30,000 characters, the part around your cursor is checked. Google can change or remove this feature at any time. If underlines stop appearing in Docs, that is the first thing to check.

## Grammar model

The model is an 8-bit copy of [Proofbird gector-bert-en](https://huggingface.co/proofbird/gector-bert-en). It runs in the background worker next to Harper (`src/model.ts`) and loads when you start typing more than a few words, or when a field already has text. Chrome stops the worker after about 30 seconds without use, which frees the memory of both. While you type, it runs at punctuation, every 30 characters or so, and after a 0.4 second pause. Only sentences it has not seen are checked, five at a time and at most 40 per run, starting near your last edit. Suggestions appear after each five. "Deeper grammar check" in the popup turns it off on every site. That switch is inactive while virgül is off for the site you are on.

`build.ts` refuses a model file whose checksum does not match. To rebuild the files from the original, install `scripts/requirements.txt` in a Python environment and run `bun run model:prepare`. The output is identical byte for byte with those versions. After a change, publish the new files as a new release and update the name and checksums in `build.ts`.

## Security

- Extension pages and the worker have a content security policy that blocks requests to any other origin.
- All code ships in the package. The bundled libraries contain a few calls that could load more code at runtime. virgül does not use them, and `build.ts` replaces them with an error. The build stops if a library update changes them or adds another.
- Permissions are `storage`, `activeTab` and `scripting`, plus access to Gmail, Google Docs and Notion. Access to any other site is optional and asked for when you switch it on. Removing a site gives its access back.
- Nothing is loaded into a page whose site is not switched on. A frame from another site inside a chosen page can get the script while Chrome still allows all sites, but no text is read there unless that site is switched on too. Chrome keeps the access from "Check all websites" after you switch it off, because giving it back would also take away the access to your chosen sites. virgül does not use it, and you can take it away under "Site access" on the extension's details page.
- Only dictionary words, the website lists, which sites are strict, the switches and the kind of English are stored. Text is held in memory.
- When you switch a site off, tabs that are already open stop reading text at once. Until they are reloaded, focusing a field only asks the worker whether the site is on.
- The interface lives in a closed shadow root, renders text only, and ignores clicks forged by the page.
- Dependencies are pinned in `bun.lock`, and `trustedDependencies` is empty so no package can run install scripts.

## Checks

bun is the only tool: it installs, bundles, formats, lints, type checks and tests.

`bun run verify` runs all of it plus `bun audit`. The browser tests need `bunx playwright-core install chromium` once. On macOS they run a background-only copy of it from the temporary folder (`test/browser.ts`), because the original flashes in the Dock on every launch. To fix formatting and lint findings, run `bun fmt && bun lint --fix`.

## Contributing

This project does not accept code contributions for now, so only collaborators can open pull requests. You can report a problem as an issue, and you are welcome to fork it.

## License

MIT, see `LICENSE`. Harper, ONNX Runtime and the grammar model keep their own licenses, listed in `static/THIRD_PARTY.md`.
