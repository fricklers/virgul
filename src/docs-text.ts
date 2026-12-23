import type { Span } from './types.ts';

export type Readable = { text: string; breaks: number[] };
export type Group = string[];

const WINDOW = 40_000;
const MARGIN = 5_000;
const OBJECT = '\ufffc';
const FILLER = /[\s\p{Co}\p{Cc}\ufffc]/u;
const MARKER = /^(?:[^\p{L}\p{N}]+|\(?(?:\p{N}+|\p{L}|[ivxlcdm]+)(?:[.)]\p{N}*)*)$/iu;

export function pickWindow(raw: string, caret: number, previous: Span): Span {
  if (raw.length <= WINDOW) return { start: 0, end: raw.length };
  const { start } = previous;
  const kept = Math.min(raw.length, start + WINDOW);
  const near = (start === 0 || caret >= start + MARGIN) && (kept === raw.length || caret <= kept - MARGIN);
  if (near && previous.end > start) return { start, end: kept };
  const from = Math.max(0, Math.min(caret - WINDOW / 2, raw.length - WINDOW));
  const paragraph = from === 0 ? 0 : raw.lastIndexOf('\n', from) + 1;
  return { start: paragraph, end: Math.min(raw.length, paragraph + WINDOW) };
}

export function toReadable(raw: string, objects: Span[]): Readable {
  let hidden = raw;
  for (const { start, end } of objects) {
    if (end > start) hidden = hidden.slice(0, start) + OBJECT.repeat(end - start) + hidden.slice(end);
  }
  const breaks: number[] = [];
  let text = '';
  for (const char of hidden.replaceAll('\u00a0', ' ').replace(/\p{Co}/gu, (found) => OBJECT.repeat(found.length))) {
    if (char === '\u000b') text += '\n';
    else if (char === '\t' || !/\p{Cc}/u.test(char)) text += char;
    else {
      breaks.push(text.length);
      text += '\n\n';
    }
  }
  return { text, breaks };
}

function countWhile(breaks: number[], isBefore: (position: number, index: number) => boolean): number {
  let low = 0;
  let high = breaks.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (isBefore(breaks[middle] ?? Infinity, middle)) low = middle + 1;
    else high = middle;
  }
  return low;
}

export function toRaw(breaks: number[], offset: number): number {
  return offset - countWhile(breaks, (position) => position < offset);
}

export function fromRaw(breaks: number[], offset: number): number {
  return offset + countWhile(breaks, (position, index) => position - index < offset);
}

function skip(text: string, from: number): number {
  let at = from;
  while (at < text.length && FILLER.test(text[at] ?? '')) at++;
  return at;
}

function matchAt(text: string, group: Group, from: number): number[] | null {
  const offsets: number[] = [];
  let at = from;
  for (const label of group) {
    const next = skip(text, at);
    if (text.startsWith(label, next)) {
      offsets.push(next);
      at = next + label.length;
    } else if (MARKER.test(label)) offsets.push(-1);
    else return null;
  }
  return offsets;
}

const endOf = (group: Group, offsets: number[]): number =>
  Math.max(...offsets.map((offset, index) => (offset < 0 ? 0 : offset + (group[index]?.length ?? 0))));

function find(text: string, group: Group, from: number, until: number): number[] | null {
  for (const lead of [0, 1]) {
    const label = group[lead];
    if (!label || (lead === 1 && !MARKER.test(group[0] ?? ''))) continue;
    for (let at = text.indexOf(label, from); at >= 0 && at < until; at = text.indexOf(label, at + 1)) {
      const offsets = matchAt(text, group.slice(lead), at);
      if (offsets) return lead === 1 ? [-1, ...offsets] : offsets;
    }
  }
  return null;
}

const startOf = (offsets: number[]): number => offsets.find((offset) => offset >= 0) ?? 0;

function findLast(text: string, group: Group, limit: number): number[] | null {
  let last: number[] | null = null;
  let from = Math.max(0, limit - group.join(' ').length * 2 - 50);
  for (let found = find(text, group, from, limit); found; found = find(text, group, from, limit)) {
    if (endOf(group, found) <= limit) last = found;
    from = startOf(found) + 1;
  }
  return last;
}

export function placeGroups(text: string, groups: Group[]): (number[] | null)[] {
  const placed = groups.map((group) => {
    const first = find(text, group, 0, text.length);
    return first && !find(text, group, startOf(first) + 1, text.length) ? first : null;
  });
  const anchors = placed.map((offsets) => (offsets ? startOf(offsets) : -1));
  let end = -1;
  for (const [index, group] of groups.entries()) {
    if (!placed[index] && end >= 0) {
      const next = anchors.find((anchor, other) => other > index && anchor >= 0) ?? text.length;
      placed[index] = find(text, group, end, next);
    }
    const offsets = placed[index];
    if (offsets) end = endOf(group, offsets);
  }
  let limit = -1;
  for (const [index, group] of [...groups.entries()].toReversed()) {
    if (!placed[index] && limit >= 0) placed[index] = findLast(text, group, limit);
    const offsets = placed[index];
    if (offsets) limit = startOf(offsets);
  }
  return placed;
}
