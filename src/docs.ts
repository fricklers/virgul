import { DOCS_FRAME, HELLO, READY, type PageRequest, type PageResponse } from './docs-protocol.ts';
import { FILLER, fromRaw, pickWindow, placeGroups, toRaw, toReadable } from './docs-text.ts';
import { registerCanvas, type Canvas, type Snapshot } from './field.ts';
import type { Span } from './types.ts';

export type DocsEvents = {
  focus: (field: HTMLElement) => void;
  blur: () => void;
  change: () => void;
  key: (event: KeyboardEvent) => void;
};

type Query = { type: 'read'; fresh: boolean } | Omit<Extract<PageRequest, { type: 'replace' }>, 'id'>;
type Run = { box: Element; start: number; label: string; font: string };

const EDITOR = '.kix-appview-editor';
const MODE = '#docs-toolbar-mode-switcher';
const TILE_CONTENT = '.kix-canvas-tile-content';
const TILE = `${TILE_CONTENT} svg`;
const DRAWN = ['aria-label', 'data-font-css', 'x', 'y', 'width', 'height', 'transform'];
const POLL = 400;
const TIMEOUT = 4_000;
const CODE_FONT = /mono|courier|consolas|menlo|source code/i;

const EMPTY: Snapshot = { text: '', segments: [] };
const isTile = (node: Node): boolean =>
  node instanceof Element && (node.closest(TILE_CONTENT) ?? node.querySelector(TILE_CONTENT)) !== null;
const touchesTile = ({ target, addedNodes, removedNodes }: MutationRecord): boolean =>
  (target instanceof Element && target.closest(TILE_CONTENT) !== null) || [...addedNodes, ...removedNodes].some(isTile);
const plain = (text: string): string => text.replaceAll('\u00a0', ' ');

class DocsCanvas implements Canvas {
  private readonly waiting = new Map<number, (response: PageResponse) => void>();
  private readonly pen = document.createElement('canvas').getContext('2d');
  private readonly tiles = new MutationObserver((changes) => {
    if (changes.some(touchesTile)) this.redraw();
  });
  private port: MessagePort | null = null;
  private field: HTMLElement | null = null;
  private frameDocument: Document | null = null;
  private focused = false;
  private opened = false;
  private reading = false;
  private again = false;
  private lastId = 0;
  private raw = '';
  private window: Span = { start: 0, end: 0 };
  private breaks: number[] = [];
  private state = '';
  private current = EMPTY;
  private runs: Run[] | null = null;
  private stale = true;
  private view = '';

  constructor(
    private readonly events: DocsEvents,
    private readonly signal: AbortSignal,
  ) {}

  start(): void {
    document.addEventListener(READY, () => this.connect(), { signal: this.signal });
    this.connect();
    const timer = setInterval(() => this.tick(), POLL);
    document.fonts.addEventListener('loadingdone', () => this.redraw(), { signal: this.signal });
    window.addEventListener('blur', () => setTimeout(() => this.tick()), { signal: this.signal });
    this.signal.addEventListener('abort', () => {
      clearInterval(timer);
      this.tiles.disconnect();
      this.port?.close();
    });
  }

  usable(): boolean {
    const mode = document.querySelector(MODE);
    return mode !== null && !/\bview/.test(mode.className) && this.field?.isConnected === true;
  }

  open(): void {
    this.opened = true;
    void this.read();
  }

  close(): void {
    this.opened = false;
    this.raw = '';
    this.state = '';
    this.window = { start: 0, end: 0 };
    this.breaks = [];
    this.current = EMPTY;
    this.runs = null;
    this.stale = true;
    this.view = '';
  }

  snapshot(): Snapshot {
    return this.current;
  }

  boxes(start: number, end: number): DOMRect[] {
    const from = toRaw(this.breaks, start);
    const to = toRaw(this.breaks, end);
    const found = new Map<string, DOMRect>();
    for (const run of this.editableRuns(from, to)) {
      const first = Math.max(from, run.start);
      const last = Math.min(to, run.start + run.label.length);
      const box = run.box.getBoundingClientRect();
      const left = box.width * this.share(run, first - run.start);
      const right = box.width * this.share(run, last - run.start);
      const key = `${Math.round(box.left + left)} ${Math.round(box.top)}`;
      found.set(key, new DOMRect(box.left + left, box.top, right - left, box.height));
    }
    return [...found.values()];
  }

  async replace(start: number, end: number, replacement: string): Promise<boolean> {
    let from = this.window.start + toRaw(this.breaks, start);
    const to = this.window.start + toRaw(this.breaks, end);
    let text = replacement;
    if (text === '') {
      const before = this.raw[from - 1];
      if (!before || !/[\p{L}\p{N}\p{P} ]/u.test(before)) return false;
      from -= 1;
      text = before;
    }
    this.runs = null;
    if (this.editableRuns(from - this.window.start, to - this.window.start).length === 0) return false;
    const response = await this.ask({ type: 'replace', start: from, end: to, before: this.raw, replacement: text });
    await this.read();
    return response.type === 'replaced' && response.done;
  }

  private editableRuns(from: number, to: number): Run[] {
    this.runs ??= this.layout();
    const runs = this.runs.filter(
      ({ box, start, label }) => box.isConnected && start < to && from < start + label.length,
    );
    if (runs.some(({ font }) => CODE_FONT.test(font))) return [];
    for (let at = from; at < to; at++) {
      const known = runs.some(({ start, label }) => start <= at && at < start + label.length);
      if (!known && !FILLER.test(this.raw[this.window.start + at] ?? '')) return [];
    }
    return runs;
  }

  private redraw(): void {
    this.stale = true;
    void this.read();
  }

  private viewOf(): string {
    return [...(this.field?.querySelectorAll(TILE) ?? [])]
      .map((tile) => {
        const { left, top, width, height } = tile.getBoundingClientRect();
        return [left, top, width, height].join();
      })
      .join(' ');
  }

  private connect(): void {
    const { port1, port2 } = new MessageChannel();
    this.port?.close();
    this.port = port1;
    port1.onmessage = ({ data }: MessageEvent<PageResponse>) => this.waiting.get(data.id)?.(data);
    document.dispatchEvent(new MessageEvent(HELLO, { ports: [port2] }));
  }

  private ask(query: Query): Promise<PageResponse> {
    const id = ++this.lastId;
    return new Promise((resolve) => {
      const finish = (response: PageResponse): void => {
        clearTimeout(timer);
        this.waiting.delete(id);
        resolve(response);
      };
      const timer = setTimeout(() => finish({ id, type: 'unavailable' }), TIMEOUT);
      this.waiting.set(id, finish);
      this.port?.postMessage({ ...query, id } satisfies PageRequest);
    });
  }

  private tick(): void {
    const frame = document.activeElement;
    const active = frame instanceof HTMLIFrameElement && frame.matches(DOCS_FRAME);
    if (active) this.attach(frame);
    if (active && this.field && this.usable()) {
      this.focused = true;
      this.events.focus(this.field);
      void this.read();
    } else if (this.focused) {
      this.focused = false;
      this.events.blur();
    }
  }

  private attach(frame: HTMLIFrameElement): void {
    const field = document.querySelector<HTMLElement>(EDITOR);
    if (field && field !== this.field) {
      this.field = field;
      registerCanvas(field, this);
      this.tiles.disconnect();
      this.tiles.observe(field, { childList: true, subtree: true, attributeFilter: DRAWN });
    }
    const inner = frame.contentDocument;
    if (!inner || inner === this.frameDocument) return;
    this.frameDocument = inner;
    const options = { capture: true, signal: this.signal };
    inner.addEventListener('keydown', (event) => this.events.key(event), options);
    for (const name of ['keyup', 'input', 'compositionend'])
      inner.addEventListener(name, () => void this.read(), { ...options, passive: true });
  }

  private async read(): Promise<void> {
    if (!this.opened) return;
    if (this.reading) {
      this.again = true;
      return;
    }
    this.reading = true;
    try {
      do {
        this.again = false;
        this.accept(await this.ask({ type: 'read', fresh: this.raw === '' }));
      } while (this.again && this.opened);
    } finally {
      this.reading = false;
    }
  }

  private accept(response: PageResponse): void {
    if (response.type !== 'text' || !this.opened) return;
    const raw = response.text ?? this.raw;
    const window = pickWindow(raw, response.caret, this.window);
    const state = JSON.stringify([window, response.objects, response.links]);
    const view = this.viewOf();
    const changed = raw !== this.raw || state !== this.state;
    if (!changed && !this.stale && view === this.view) return;
    if (changed || this.stale) this.runs = null;
    this.stale = false;
    this.view = view;
    if (changed) {
      this.raw = raw;
      this.state = state;
      this.window = window;
      const inside = (spans: Span[]): Span[] =>
        spans
          .filter(({ start, end }) => start < window.end && end > window.start)
          .map(({ start, end }) => ({
            start: Math.max(start, window.start) - window.start,
            end: Math.min(end, window.end) - window.start,
          }));
      const { text, breaks } = toReadable(raw.slice(window.start, window.end), inside(response.objects));
      this.breaks = breaks;
      this.current = {
        text,
        segments: [],
        locked: this.toLocked(text, inside(response.links)),
        caret: Math.min(text.length, fromRaw(breaks, Math.max(0, response.caret - window.start))),
      };
    }
    this.events.change();
  }

  private toLocked(text: string, links: Span[]): Span[] {
    const locked = [...text.matchAll(/[\n\ufffc]+/g)].map(({ index, 0: found }) => ({
      start: index,
      end: index + found.length,
    }));
    return [
      ...locked,
      ...links.map(({ start, end }) => ({ start: fromRaw(this.breaks, start), end: fromRaw(this.breaks, end) })),
    ];
  }

  private layout(): Run[] {
    const text = plain(this.raw.slice(this.window.start, this.window.end));
    const runs: Run[] = [];
    for (const tile of this.field?.querySelectorAll(TILE) ?? []) {
      const groups = [...tile.querySelectorAll('g[role="paragraph"]')].map((group) => [
        ...group.querySelectorAll('rect[aria-label]'),
      ]);
      const labels = groups.map((boxes) => boxes.map((box) => plain(box.getAttribute('aria-label') ?? '')));
      for (const [index, offsets] of placeGroups(text, labels).entries()) {
        for (const [place, start] of (offsets ?? []).entries()) {
          const box = groups[index]?.[place];
          const label = labels[index]?.[place];
          if (start >= 0 && box && label)
            runs.push({ box, start, label, font: box.getAttribute('data-font-css') ?? '' });
        }
      }
    }
    return runs;
  }

  private share({ label, font }: Run, length: number): number {
    if (length === 0 || length === label.length || !this.pen) return length === 0 ? 0 : 1;
    this.pen.font = font;
    return this.pen.measureText(label.slice(0, length)).width / this.pen.measureText(label).width;
  }
}

export function watchDocs(events: DocsEvents, signal: AbortSignal): void {
  new DocsCanvas(events, signal).start();
}
