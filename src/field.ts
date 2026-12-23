import type { Span } from './types.ts';

export type Segment = { node: Text; start: number; end: number; code: boolean; link: Element | null };
export type Snapshot = { text: string; segments: Segment[]; locked?: Span[]; caret?: number };
export type Canvas = {
  usable: () => boolean;
  open: () => void;
  close: () => void;
  snapshot: () => Snapshot;
  boxes: (start: number, end: number) => DOMRect[];
  replace: (start: number, end: number, replacement: string) => Promise<boolean>;
};
export type Field = HTMLTextAreaElement | HTMLInputElement | HTMLElement;

const BLOCKS = new Set('P DIV LI UL OL H1 H2 H3 H4 H5 H6 BLOCKQUOTE PRE TR TD TH TABLE SECTION ARTICLE HR'.split(' '));
const EMBEDDED = new Set(
  'IMG PICTURE VIDEO AUDIO CANVAS IFRAME EMBED OBJECT INPUT SELECT TEXTAREA METER PROGRESS'.split(' '),
);
const OBJECT = '\ufffc';
const SENSITIVE = /pass(word|code|wd)?\b|pwd|otp|cvv|cvc|ssn|secret|token|card-?_?num|iban|api-?_?key/i;
const SENSITIVE_AUTOCOMPLETE = /(^|\s)(cc-|one-time-code|current-password|new-password)/i;
const passwords = new WeakSet<HTMLInputElement>();
const canvases = new WeakMap<Element, Canvas>();
const CODE_EDITORS = '.monaco-editor, .cm-editor, .CodeMirror, .ace_editor';

export function registerCanvas(field: HTMLElement, canvas: Canvas): void {
  canvases.set(field, canvas);
}

export function canvasOf(field: Element): Canvas | undefined {
  return canvases.get(field);
}

export function isTextControl(el: Element): el is HTMLTextAreaElement | HTMLInputElement {
  return el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement;
}

export function findField(target: EventTarget | null): Field | null {
  if (!(target instanceof HTMLElement) || target.closest(CODE_EDITORS)) return null;
  const canvas = canvases.get(target);
  if (canvas) return canvas.usable() ? target : null;
  if (isTextControl(target)) {
    if (target instanceof HTMLInputElement) {
      if (target.type === 'password') passwords.add(target);
      if (passwords.has(target) || (target.type !== 'text' && target.type !== 'search')) return null;
    }
    if (target.readOnly || target.disabled) return null;
    const label = [target.name, target.id, target.placeholder, target.getAttribute('aria-label')].join(' ');
    if (SENSITIVE.test(label) || SENSITIVE_AUTOCOMPLETE.test(target.autocomplete)) return null;
    return target;
  }
  if (!target.isContentEditable) return null;
  let root = target;
  while (root.parentElement?.isContentEditable) root = root.parentElement;
  return root;
}

export function isActive(field: Field): boolean {
  const root = field.getRootNode();
  if (!(root instanceof Document || root instanceof ShadowRoot)) return false;
  const active = root.activeElement;
  return active === field || (active === document.body && field.contains(active));
}

export function snapshot(field: Field): Snapshot {
  const canvas = canvases.get(field);
  if (canvas) return canvas.snapshot();
  if (isTextControl(field)) return { text: field.value, segments: [] };
  const segments: Segment[] = [];
  let text = '';
  const gap = (): void => {
    if (text !== '' && !text.endsWith('\n\n')) text += '\n\n';
  };
  const visit = (node: Node, code: boolean, link: Element | null): void => {
    if (node instanceof Text) {
      const value = node.data.replaceAll('\u00a0', ' ');
      segments.push({ node, start: text.length, end: text.length + value.length, code, link });
      text += value;
      return;
    }
    if (!(node instanceof Element)) return;
    if (node.tagName === 'BR') {
      text += '\n';
      return;
    }
    if (!(node instanceof HTMLElement) || EMBEDDED.has(node.tagName)) {
      text += OBJECT;
      return;
    }
    const block = BLOCKS.has(node.tagName);
    if (block) gap();
    const locked = node.contentEditable === 'false';
    const skipped = code || node.tagName === 'CODE' || node.tagName === 'PRE' || locked;
    const before = text.length;
    for (const child of node.childNodes) visit(child, skipped, node.tagName === 'A' ? node : link);
    const empty = text.length === before;
    if (empty && (locked || node.tagName === 'BUTTON' || node.tagName.includes('-'))) text += OBJECT;
    if (block) gap();
  };
  for (const child of field.childNodes) visit(child, false, null);
  return { text, segments };
}

function firstEndingAfter(segments: Segment[], offset: number): number {
  let low = 0;
  let high = segments.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if ((segments[middle]?.end ?? Infinity) > offset) high = middle;
    else low = middle + 1;
  }
  return low;
}

export function isProtected(segments: Segment[], start: number, end: number): boolean {
  const index = firstEndingAfter(segments, start);
  const first = segments[index];
  if (!first) return segments.length > 0;
  const { link } = first;
  if (link && !segments.some((other) => other.link === link && other.start < start)) return true;
  let covered = start;
  for (let next = index; covered < end; next++) {
    const segment = segments[next];
    if (!segment || segment.start > covered || segment.code || segment.link !== link) return true;
    covered = segment.end;
  }
  return false;
}

export function isLocked({ segments, locked }: Snapshot, start: number, end: number): boolean {
  if (locked) return locked.some((span) => span.start < end && start < span.end);
  return isProtected(segments, start, end);
}

export function toRange(segments: Segment[], start: number, end: number): Range | null {
  const first = segments[firstEndingAfter(segments, start)];
  const last = segments[firstEndingAfter(segments, end - 1)];
  if (!first || !last || start < first.start || end <= last.start) return null;
  if (!first.node.isConnected || !last.node.isConnected) return null;
  if (start - first.start > first.node.length || end - last.start > last.node.length) return null;
  const range = document.createRange();
  range.setStart(first.node, start - first.start);
  range.setEnd(last.node, end - last.start);
  return range;
}

function selects(selection: Selection, field: Field, intended: Range): boolean {
  const root = field.getRootNode();
  const [selected] = selection.getComposedRanges({ shadowRoots: root instanceof ShadowRoot ? [root] : [] });
  return (
    selected?.startContainer === intended.startContainer &&
    selected.startOffset === intended.startOffset &&
    selected.endContainer === intended.endContainer &&
    selected.endOffset === intended.endOffset
  );
}

export async function replaceText(
  field: Field,
  start: number,
  end: number,
  expected: string,
  replacement: string,
): Promise<boolean> {
  const current = snapshot(field);
  if (current.text.slice(start, end) !== expected || isLocked(current, start, end)) return false;
  const canvas = canvases.get(field);
  if (canvas) return canvas.replace(start, end, replacement);
  field.focus();
  if (isTextControl(field)) {
    field.setSelectionRange(start, end);
  } else {
    const range = toRange(current.segments, start, end);
    const selection = document.getSelection();
    if (!range || !selection) return false;
    selection.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const latest = snapshot(field);
    const intended = toRange(latest.segments, start, end);
    if (latest.text !== current.text || isProtected(latest.segments, start, end)) return false;
    if (!intended || !selects(selection, field, intended)) return false;
  }
  if (findField(field) !== field || !isActive(field)) return false;
  return replacement === '' ? document.execCommand('delete') : document.execCommand('insertText', false, replacement);
}
