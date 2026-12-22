import type { Issue, Span } from './types.ts';

export type Chunk = { start: number; text: string };

const MAX_CHUNK = 1_000;
const SENTENCE_END = /(?<!(?:^|[\s.("“])(?:\p{L}|Dr|Mr|Mrs|Ms|St|Prof|No|vs))[.!?]["'”’)\]]*(?=\s+[^\s\p{Ll}])/gu;
const CUTS = [SENTENCE_END, /(?=\n)/g, /(?=\s)/g];

function lastCut(text: string, limit: number): number | null {
  const head = text.slice(0, limit);
  for (const cut of CUTS) {
    cut.lastIndex = limit >> 1;
    const last = [...head.matchAll(cut)].at(-1);
    if (last) return last.index + last[0].length;
  }
  return null;
}

export function clip(text: string, limit: number): string {
  return text.length <= limit ? text : text.slice(0, lastCut(text, limit) ?? limit);
}

function splitLong({ start, text }: Chunk): Chunk[] {
  const pieces: Chunk[] = [];
  let from = 0;
  while (text.length - from > MAX_CHUNK) {
    const rest = text.slice(from);
    const space = rest.slice(MAX_CHUNK).search(/\s/);
    const cut = lastCut(rest, MAX_CHUNK) ?? (space < 0 ? rest.length : MAX_CHUNK + space);
    pieces.push({ start: start + from, text: rest.slice(0, cut) });
    from = text.length - rest.slice(cut).trimStart().length;
  }
  pieces.push({ start: start + from, text: text.slice(from) });
  return pieces;
}

export function splitChunks(text: string): Chunk[] {
  const chunks: Chunk[] = [];
  let start = 0;
  for (const gap of text.matchAll(/\n[ \t]*\n\s*/g)) {
    chunks.push({ start, text: text.slice(start, gap.index) });
    start = gap.index + gap[0].length;
  }
  chunks.push({ start, text: text.slice(start) });
  return chunks.flatMap(splitLong).filter((chunk) => chunk.text.trim() !== '');
}

const LONG_RUN = /\S{65,}/g;

export function maskLongRuns(text: string): { masked: string; runs: { start: number; end: number }[] } {
  const runs = [...text.matchAll(LONG_RUN)].map((run) => ({ start: run.index, end: run.index + run[0].length }));
  return { masked: text.replaceAll(LONG_RUN, (run) => '0'.repeat(run.length)), runs };
}

const SENTENCES = new Intl.Segmenter('en', { granularity: 'sentence' });

export function splitSentences(text: string): Chunk[] {
  return [...SENTENCES.segment(text)].flatMap(({ segment, index }) => {
    const trimmed = segment.trim();
    if ((trimmed.match(/\p{L}+/gu) ?? []).length < 3) return [];
    return [{ start: index + segment.indexOf(trimmed), text: trimmed }];
  });
}

export function editPosition(before: string, after: string): number {
  const limit = Math.min(before.length, after.length);
  let index = 0;
  while (index < limit && before[index] === after[index]) index++;
  return index;
}

export function shiftSpans(spans: Span[], before: string, after: string): Span[] {
  if (before === after) return spans;
  const edit = editPosition(before, after);
  const delta = after.length - before.length;
  return spans.map(({ start, end }) => ({
    start: start <= edit ? start : Math.max(edit, start + delta),
    end: end < edit ? end : Math.max(edit, end + delta),
  }));
}

export function shiftIssues(issues: Issue[], before: string, after: string): Issue[] {
  if (before === after) return issues;
  const limit = Math.min(before.length, after.length);
  const prefix = editPosition(before, after);
  let suffix = 0;
  while (suffix < limit - prefix && before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
  const editEnd = before.length - suffix;
  const delta = after.length - before.length;
  return issues.flatMap((issue) => {
    if (issue.end < prefix) return [issue];
    if (issue.start > editEnd && issue.model && !/[.!?\n]/.test(before.slice(editEnd, issue.start))) return [];
    if (issue.start > editEnd) return [{ ...issue, start: issue.start + delta, end: issue.end + delta }];
    return [];
  });
}
