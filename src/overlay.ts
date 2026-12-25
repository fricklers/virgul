import { canvasOf, isTextControl, toRange, type Field, type Snapshot } from './field.ts';
import type { Fix, Issue } from './types.ts';

const MAX_LINES = 400;
const CARD_GAP = 5;
const CARD_INSET = 15;
const COPIED = [
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-style',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'font-stretch',
  'font-kerning',
  'font-feature-settings',
  'letter-spacing',
  'word-spacing',
  'line-height',
  'text-align',
  'text-indent',
  'text-transform',
  'tab-size',
  'direction',
  'word-break',
  'overflow-wrap',
];

const CSS = `
:host { all: initial !important; position: fixed !important; inset: 0 !important; display: block !important;
  width: 0 !important; height: 0 !important; overflow: visible !important; pointer-events: none !important; }
.line { position: fixed; height: 3px; border-radius: 1.5px; background: #2f6fed; }
.line.spelling { background: #e5383b; }
.mirror { position: fixed; visibility: hidden; overflow: hidden; box-sizing: border-box; border-color: transparent; }
.card { position: fixed; box-sizing: border-box; width: max-content; max-width: min(340px, calc(100vw - 16px));
  padding: 6px; border-radius: 10px; pointer-events: auto; font: 13px/18px system-ui, sans-serif; color: #1c1c1e;
  background: #fff; border: 1px solid #e3e3e8; box-shadow: 0 4px 16px rgb(0 0 0 / .12); }
.row { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.more { display: flex; }
.more :last-child { margin-left: auto; }
.row + .more { margin-top: 6px; }
button { all: unset; box-sizing: border-box; cursor: pointer; padding: 4px 8px; border-radius: 6px; overflow-wrap: anywhere; }
button:focus-visible { outline: 2px solid #2f6fed; outline-offset: 1px; }
.fix { background: #eef3fe; color: #1f4fb8; font-weight: 500; }
.fix:hover { background: #dce7fd; }
.quiet { color: #6a6a73; font-size: 12px; }
.quiet:hover { background: #f2f2f5; color: #1c1c1e; }
@media (prefers-color-scheme: dark) {
  .card { color: #f2f2f4; background: #242428; border-color: #3c3c42; }
  .quiet { color: #a9a9b2; }
  .fix { background: #2c3850; color: #b5cdff; }
  .fix:hover { background: #374766; }
  .quiet:hover { background: #333339; color: #f2f2f4; }
}`;

export type Hit = { issue: Issue; rect: DOMRect };
export type CardActions = { fix: (fix: Fix) => void; ignore: () => void; addWord: () => void };

function intersect(a: DOMRect, b: DOMRect): DOMRect | null {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.right, b.right);
  const bottom = Math.min(a.bottom, b.bottom);
  return right > left && bottom > top ? new DOMRect(left, top, right - left, bottom - top) : null;
}

export function sameIssue(a: Issue, b: Issue | null): boolean {
  return a.start === b?.start && a.end === b.end && a.message === b.message;
}

function visibleArea(field: Field): DOMRect | null {
  let area = intersect(field.getBoundingClientRect(), new DOMRect(0, 0, innerWidth, innerHeight));
  for (let el = field.parentElement; el && area; el = el.parentElement) {
    if (el === document.body || el === document.documentElement) break;
    if (getComputedStyle(el).overflow !== 'visible') area = intersect(area, el.getBoundingClientRect());
  }
  return area;
}

export class Overlay {
  private readonly host = document.createElement('div');
  private readonly root = this.host.attachShadow({ mode: 'closed' });
  private readonly lines = document.createElement('div');
  private readonly mirror = document.createElement('div');
  private readonly mirrorText = document.createTextNode('');
  private card: HTMLElement | null = null;
  cardIssue: Issue | null = null;
  private hits: Hit[] = [];

  constructor() {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    this.root.adoptedStyleSheets = [sheet];
    this.mirror.className = 'mirror';
    this.mirror.append(this.mirrorText);
    this.root.append(this.mirror, this.lines);
    this.host.popover = 'manual';
  }

  get cardOpen(): boolean {
    return this.card !== null;
  }

  owns(target: EventTarget | null): boolean {
    return target === this.host;
  }

  render(field: Field, current: Snapshot, issues: Issue[]): void {
    this.hits = issues.length === 0 ? [] : this.measure(field, current, issues);
    const lines = document.createDocumentFragment();
    for (const { issue, rect } of this.hits) {
      const line = document.createElement('div');
      line.className = issue.spelling ? 'line spelling' : 'line';
      line.style.left = `${rect.left}px`;
      line.style.top = `${rect.bottom - 2}px`;
      line.style.width = `${rect.width}px`;
      lines.append(line);
    }
    this.lines.replaceChildren(lines);
  }

  shows(issue: Issue): boolean {
    return this.hits.some((hit) => sameIssue(hit.issue, issue));
  }

  hitTest(x: number, y: number): Hit | null {
    return (
      this.hits.find(({ rect }) => x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom + 4) ?? null
    );
  }

  openCard({ issue, rect }: Hit, actions: CardActions): void {
    this.closeCard();
    const card = document.createElement('div');
    card.className = 'card';
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-label', 'Writing suggestion');
    const fixes = document.createElement('div');
    fixes.className = 'row';
    fixes.append(...issue.fixes.map((fix) => this.button(fix.label, 'fix', () => actions.fix(fix))));
    const more = document.createElement('div');
    more.className = 'more';
    if (issue.spelling) more.append(this.button('Add to dictionary', 'quiet', actions.addWord));
    more.append(this.button('Ignore', 'quiet', actions.ignore));
    if (issue.fixes.length === 0) card.append(more);
    else card.append(fixes, more);
    card.addEventListener('mousedown', (event) => event.preventDefault());
    this.root.append(card);
    const size = card.getBoundingClientRect();
    const below = rect.bottom + CARD_GAP;
    const top = below + size.height > innerHeight ? Math.max(8, rect.top - size.height - CARD_GAP) : below;
    card.style.top = `${top}px`;
    card.style.left = `${Math.max(8, Math.min(rect.left - CARD_INSET, innerWidth - size.width - 8))}px`;
    this.card = card;
    this.cardIssue = issue;
  }

  closeCard(): void {
    this.card?.remove();
    this.card = null;
    this.cardIssue = null;
  }

  clear(): void {
    this.closeCard();
    this.lines.replaceChildren();
    this.hits = [];
    this.mirrorText.data = '';
    this.host.remove();
  }

  private button(label: string, className: string, action: () => void): HTMLButtonElement {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = className;
    button.textContent = label;
    button.addEventListener('click', (event) => {
      if (event.isTrusted) action();
    });
    return button;
  }

  private measure(field: Field, current: Snapshot, issues: Issue[]): Hit[] {
    const area = visibleArea(field);
    if (!area) return [];
    this.attach(field);
    if (isTextControl(field)) this.syncMirror(field);
    const hits: Hit[] = [];
    for (const issue of issues) {
      for (const box of this.boxes(field, current, issue)) {
        const rect = intersect(box, area);
        if (rect) hits.push({ issue, rect });
        if (hits.length >= MAX_LINES) return hits;
      }
    }
    return hits;
  }

  private boxes(field: Field, current: Snapshot, issue: Issue): Iterable<DOMRect> {
    const canvas = canvasOf(field);
    if (canvas) return canvas.boxes(issue.start, issue.end);
    const range = isTextControl(field) ? this.mirrorRange(issue) : toRange(current.segments, issue.start, issue.end);
    return range?.getClientRects() ?? [];
  }

  private attach(field: Field): void {
    const parent = field.closest('dialog') ?? document.documentElement;
    if (this.host.parentElement !== parent) parent.append(this.host);
    if (!this.host.matches(':popover-open')) this.host.showPopover();
  }

  private syncMirror(field: HTMLTextAreaElement | HTMLInputElement): void {
    const style = getComputedStyle(field);
    const rect = field.getBoundingClientRect();
    const borders = parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth);
    const scrollbar = Math.max(0, field.offsetWidth - field.clientWidth - borders);
    const copied = COPIED.map((property) => [property, style.getPropertyValue(property)] as const);
    const single = field instanceof HTMLInputElement;
    const inner = field.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const { scrollTop, scrollLeft } = field;
    for (const [property, value] of copied) this.mirror.style.setProperty(property, value);
    this.mirror.style.left = `${rect.left}px`;
    this.mirror.style.top = `${rect.top}px`;
    this.mirror.style.width = `${rect.width - scrollbar}px`;
    this.mirror.style.height = `${rect.height}px`;
    if (single) this.mirror.style.lineHeight = `${inner}px`;
    this.mirror.style.whiteSpace = single || field.wrap === 'off' ? 'pre' : 'pre-wrap';
    const text = `${field.value}\n`;
    if (this.mirrorText.data !== text) this.mirrorText.data = text;
    this.mirror.scrollTop = scrollTop;
    this.mirror.scrollLeft = scrollLeft;
  }

  private mirrorRange(issue: Issue): Range | null {
    if (issue.end > this.mirrorText.length) return null;
    const range = document.createRange();
    range.setStart(this.mirrorText, issue.start);
    range.setEnd(this.mirrorText, issue.end);
    return range;
  }
}
