import {
  findField,
  isActive,
  canvasOf,
  isLocked,
  isTextControl,
  replaceText,
  snapshot,
  type Field,
  type Snapshot,
} from './field.ts';
import { watchDocs } from './docs.ts';
import { isDocsEditor } from './sites.ts';
import { Overlay, sameIssue, type Hit } from './overlay.ts';
import { clip, editPosition, shiftIssues, shiftSpans } from './text.ts';
import { MAX_TEXT, type CheckResponse, type Issue, type Refresh, type Request, type Span } from './types.ts';

const WORD_PAUSE = 400;
const SPACE_PAUSE = 100;
const MODEL_STRIDE = 30;
const WORD_END = /[\p{L}\p{M}\p{N}'’]$/u;
const SENTENCE_END = /[.!?]["'”’)\]]*\s*$/;
const PHRASE_END = /(?:^|[.!?,;:\n]["'”’)\]]*)\s*\S*$/;
const PREPARE_LENGTH = 15;
const PREPARE_AFTER = 25_000;
const HOVER_OPEN = 120;
const HOVER_CLOSE = 250;
const MODEL_BATCHES = 8;
const POLL = 500;
const MIN_WIDTH = 60;
const MIN_HEIGHT = 14;
const ELIGIBILITY = ['type', 'name', 'id', 'placeholder', 'aria-label', 'autocomplete', 'readonly', 'disabled'];

const overlay = new Overlay();
const stop = new AbortController();
const ignored = new Set<string>();
const observer = new MutationObserver(() => changed());
const resizer = new ResizeObserver(() => {
  draw();
  if (tooSmall) void check();
});

let focused: Field | null = null;
let field: Field | null = null;
let current: Snapshot = { text: '', segments: [] };
let issues: Issue[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let wordTimer: ReturnType<typeof setTimeout> | undefined;
let poll: ReturnType<typeof setInterval> | undefined;
let tooSmall = false;
let near = 0;
let caret = 0;
let modelCaret = 0;
let settled = true;
let used = -Infinity;
let hoverTimer: ReturnType<typeof setTimeout> | undefined;
let hovered: Issue | null = null;
let pinned = false;
let latest = 0;
let frame = 0;
let position = '';

const topHost = ((): string => {
  const origin = [...location.ancestorOrigins].at(-1);
  if (!origin || !URL.canParse(origin)) return location.hostname;
  return new URL(origin).hostname;
})();

const keyOf = (issue: Issue): string => `${issue.text}\n${issue.message}`;

function shutdown(): void {
  release();
  stop.abort();
}

async function send(request: Request): Promise<CheckResponse> {
  if (!chrome.runtime?.id) {
    shutdown();
    return { status: 'off' };
  }
  try {
    const response: CheckResponse | undefined = await chrome.runtime.sendMessage(request);
    return response ?? { status: 'error' };
  } catch {
    if (!chrome.runtime?.id) shutdown();
    return { status: 'error' };
  }
}

function draw(): void {
  cancelAnimationFrame(frame);
  frame = requestAnimationFrame(() => {
    if (!field) return;
    const { left, top, width, height } = field.getBoundingClientRect();
    position = [left, top, width, height].join();
    const visible = issues.filter((issue) => !isLocked(current, issue.start, issue.end));
    if (overlay.cardIssue && !visible.some((issue) => sameIssue(issue, overlay.cardIssue))) closeCard();
    overlay.render(field, current, visible);
  });
}

function eligibleField(): Field | null {
  if (field && findField(field) !== field) release();
  return field;
}

function written(): string {
  return current.text.slice(Math.max(0, caret - 200), caret);
}

function modelIsDue(): boolean {
  return settled || PHRASE_END.test(written()) || Math.abs(caret - modelCaret) >= MODEL_STRIDE;
}

function isUnfinished(issue: Issue): boolean {
  if (settled) return false;
  const before = written();
  if (issue.start >= caret || SENTENCE_END.test(before)) return false;
  const lastWord = caret - (/\S*\s*$/.exec(before)?.[0].length ?? 0);
  return issue.end > lastWord && !(issue.spelling && !WORD_END.test(before));
}

function merge(found: Issue[], pending: Span[]): Issue[] {
  const fresh = found.filter((issue) => !ignored.has(keyOf(issue)) && !isUnfinished(issue));
  const overlaps =
    (issue: Issue) =>
    (other: Span): boolean =>
      other.start < issue.end && issue.start < other.end;
  const kept = issues.filter((issue) => issue.model && pending.some(overlaps(issue)) && !fresh.some(overlaps(issue)));
  return [...fresh, ...kept];
}

function prepare(text: string): void {
  if (text.length < PREPARE_LENGTH || performance.now() - used < PREPARE_AFTER) return;
  used = performance.now();
  void send({ type: 'prepare', host: topHost });
}

async function check(batch = 0): Promise<void> {
  const target = eligibleField();
  if (!target) return;
  const box = target.getBoundingClientRect();
  tooSmall = box.width < MIN_WIDTH || box.height < MIN_HEIGHT;
  if (tooSmall) return;
  const text = current.text;
  if (text.trim() === '') {
    issues = [];
    draw();
    return;
  }
  const request = { host: topHost, text: clip(text, MAX_TEXT) };
  const run = ++latest;
  used = performance.now();
  const response = await send(batch === 0 ? { type: 'check', ...request } : { type: 'deep', ...request, near });
  if (run !== latest || field !== target) return;
  if (response.status === 'off') {
    halt();
    return;
  }
  if (batch > 0 && response.status === 'error') return;
  if (batch > 0) modelCaret = caret;
  issues =
    response.status === 'ok'
      ? merge(shiftIssues(response.issues, text, current.text), shiftSpans(response.pending, text, current.text))
      : [];
  draw();
  if (response.status !== 'ok' || response.pending.length === 0 || batch >= MODEL_BATCHES) return;
  if (batch > 0 || modelIsDue()) void check(batch + 1);
}

function changed(): void {
  const target = eligibleField();
  if (!target) return;
  const next = snapshot(target);
  if (next.text !== current.text) {
    near = editPosition(current.text, next.text);
    caret = near + Math.max(0, next.text.length - current.text.length);
    issues = shiftIssues(issues, current.text, next.text);
    closeCard();
    clearTimeout(timer);
    settled = false;
    timer = setTimeout(() => {
      settled = true;
      void check();
    }, WORD_PAUSE);
    if (!WORD_END.test(next.text.slice(Math.max(0, caret - 1), caret))) {
      wordTimer ??= setTimeout(() => {
        wordTimer = undefined;
        void check();
      }, SPACE_PAUSE);
    }
    prepare(next.text);
  }
  current = next;
  draw();
}

function halt(): void {
  clearTimeout(timer);
  clearTimeout(wordTimer);
  wordTimer = undefined;
  settled = true;
  clearInterval(poll);
  observer.disconnect();
  resizer.disconnect();
  closeCard();
  overlay.clear();
  tooSmall = false;
  near = 0;
  caret = 0;
  modelCaret = 0;
  field = null;
  issues = [];
  current = { text: '', segments: [] };
}

function release(): void {
  halt();
  focused = null;
}

function watch(): void {
  if (!field?.isConnected) {
    release();
    return;
  }
  const target = eligibleField();
  if (!target) return;
  if (isTextControl(target) && target.value !== current.text) changed();
  const { left, top, width, height } = target.getBoundingClientRect();
  if ([left, top, width, height].join() !== position) draw();
}

function adopt(target: EventTarget | null): void {
  const next = findField(target);
  if (next === focused) return;
  release();
  if (next) void start(next);
}

async function start(target: Field): Promise<void> {
  halt();
  focused = target;
  const run = ++latest;
  const { status } = await send({ type: 'site', host: topHost });
  if (run !== latest || focused !== target) return;
  const eligible = findField(target) === target;
  if (status === 'error' || !eligible) focused = null;
  if (status !== 'ok' || !eligible) return;
  field = target;
  current = snapshot(target);
  near = current.caret ?? 0;
  caret = near;
  resizer.observe(target);
  if (!canvasOf(target)) {
    observer.observe(
      target,
      isTextControl(target)
        ? { attributeFilter: ELIGIBILITY }
        : { childList: true, characterData: true, subtree: true, attributeFilter: ['contenteditable'] },
    );
  }
  poll = setInterval(watch, POLL);
  void check();
}

async function applyFix(issue: Issue, replacement: string): Promise<void> {
  closeCard();
  if (!field) return;
  await replaceText(field, issue.start, issue.end, issue.text, replacement);
  changed();
}

function hide(match: (issue: Issue) => boolean): void {
  closeCard();
  issues = issues.filter((issue) => !match(issue));
  draw();
}

function closeCard(): void {
  clearTimeout(hoverTimer);
  hovered = null;
  pinned = false;
  overlay.closeCard();
}

function hitAt(event: MouseEvent): Hit | null {
  if (!field || !event.composedPath().includes(field)) return null;
  return overlay.hitTest(event.clientX, event.clientY);
}

function onMove(event: MouseEvent): void {
  if (!event.isTrusted || !field || pinned || event.buttons !== 0) return;
  const inside = overlay.cardOpen && overlay.owns(event.target);
  const hit = inside ? null : hitAt(event);
  const target = inside ? overlay.cardIssue : (hit?.issue ?? null);
  if (target ? sameIssue(target, hovered) : !hovered) return;
  hovered = target;
  clearTimeout(hoverTimer);
  if (target ? sameIssue(target, overlay.cardIssue) : !overlay.cardOpen) return;
  hoverTimer = setTimeout(
    () => {
      if (hit && issues.some((issue) => sameIssue(issue, hit.issue))) openCard(hit);
      else overlay.closeCard();
    },
    overlay.cardOpen ? HOVER_CLOSE : HOVER_OPEN,
  );
}

function onClick(event: MouseEvent): void {
  if (!event.isTrusted || overlay.owns(event.target)) return;
  closeCard();
  const hit = hitAt(event);
  if (!hit) return;
  openCard(hit);
  hovered = hit.issue;
  pinned = true;
}

function openCard(hit: Hit): void {
  const { issue } = hit;
  overlay.openCard(hit, {
    fix: (fix) => void applyFix(issue, fix.text),
    ignore: () => {
      ignored.add(keyOf(issue));
      hide((other) => keyOf(other) === keyOf(issue));
    },
    addWord: () => {
      void send({ type: 'add-word', word: issue.text }).then(({ status }) => {
        if (status === 'ok') hide((other) => other.spelling && other.text === issue.text);
      });
    },
  });
}

function onKey(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !overlay.cardOpen) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  closeCard();
}

function listen(): void {
  const options = { capture: true, passive: true, signal: stop.signal };
  document.addEventListener('focusin', (event) => adopt(event.composedPath()[0] ?? null), options);
  document.addEventListener(
    'focusout',
    (event) => {
      if (!overlay.owns(event.relatedTarget)) release();
    },
    options,
  );
  document.addEventListener(
    'input',
    (event) => {
      if (field) {
        if (isTextControl(field)) changed();
        return;
      }
      const next = findField(event.composedPath()[0] ?? null);
      if (next && isActive(next)) adopt(next);
    },
    options,
  );
  document.addEventListener('click', onClick, options);
  document.addEventListener('mousemove', onMove, options);
  document.addEventListener(
    'scroll',
    () => {
      closeCard();
      draw();
    },
    options,
  );
  window.addEventListener('resize', () => draw(), options);
  document.addEventListener('keydown', onKey, { capture: true, signal: stop.signal });

  chrome.runtime.onMessage.addListener((message: Refresh, sender) => {
    if (sender.id !== chrome.runtime.id || message.type !== 'refresh') return;
    if (!message.restart) void check();
    else if (focused) void start(focused);
  });

  adopt(document.activeElement);
  if (isDocsEditor(location))
    watchDocs(
      {
        focus: adopt,
        blur: () => {
          if (field && canvasOf(field)) release();
        },
        change: (editor) => {
          adopt(editor);
          changed();
        },
        key: onKey,
      },
      stop.signal,
    );
}

if (!Object.hasOwn(globalThis, 'virgul')) {
  Object.defineProperty(globalThis, 'virgul', { value: true });
  listen();
}
