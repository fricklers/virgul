import type { ModelEdit } from './gector.ts';
import { hasCloseFix } from './language.ts';
import { checkRules } from './rules.ts';
import { isStrictChange, withApostrophe } from './strict.ts';
import type { Chunk } from './text.ts';
import type { Issue } from './types.ts';

const SENTENCE_START = /(?:^|[.!?:\n]["'”’)]*\s+)["'“‘(*•-]*\s*$/;

export function fixLabel(original: string, replacement: string): string {
  return replacement === '' ? `Remove “${original.trim()}”` : replacement.trim();
}

export function ruleIssues(text: string): Issue[] {
  return checkRules(text).map(({ start, end, message, strict, fixes }) => {
    const original = text.slice(start, end);
    return {
      start,
      end,
      text: original,
      message,
      spelling: false,
      strict: strict || isStrictChange(original, fixes[0]),
      fixes: fixes.map((value) => ({ label: fixLabel(original, value), text: value })),
    };
  });
}

export function modelIssues(sentence: Chunk, edits: ModelEdit[], misspelled: Issue[]): Issue[] {
  return edits.flatMap(({ start, end, text }) => {
    const original = sentence.text.slice(start, end);
    const from = sentence.start + start;
    const to = sentence.start + end;
    const typo = misspelled.some((issue) => issue.start < to && from < issue.end);
    if (typo && !/['’]/.test(text)) return [];
    const label = fixLabel(original, text);
    const message = text === '' ? 'This word looks unnecessary here.' : `Did you mean "${label}"?`;
    const strict = isStrictChange(original, text);
    return [
      { start: from, end: to, text: original, message, spelling: false, model: true, strict, fixes: [{ label, text }] },
    ];
  });
}

const NAME_PART = new Set('al da das de del della den der di dos du el la las le los van von'.split(' '));
const NAME_LENGTH = 7;

function isName(text: string, issue: Issue): boolean {
  if (!issue.spelling) return false;
  const before = text.slice(0, issue.start);
  if (/^\p{Lu}/u.test(issue.text))
    return !SENTENCE_START.test(before) || (/^[\p{L}'’-]+$/u.test(issue.text) && !hasCloseFix(issue, NAME_LENGTH));
  if (/^l['’]\p{L}{4}/u.test(issue.text)) return true;
  return NAME_PART.has(issue.text) && /^\s+\p{Lu}/u.test(text.slice(issue.end));
}

function isKnownInLowercase(text: string, issue: Issue, words: Set<string>): boolean {
  return (
    words.has(issue.text) &&
    issue.fixes.every((fix) => fix.text.toLowerCase() === issue.text) &&
    !SENTENCE_START.test(text.slice(0, issue.start))
  );
}

function preferContraction(issue: Issue): Issue {
  const known = withApostrophe(issue.text);
  if (known) return { ...issue, strict: true, fixes: [{ label: known, text: known }] };
  if (!issue.spelling) return issue;
  const bare = (value: string): string => value.toLowerCase().replaceAll(/['’]/g, '');
  const contraction = issue.fixes.find((fix) => /['’]/.test(fix.text) && bare(fix.text) === issue.text.toLowerCase());
  if (!contraction) return issue;
  return { ...issue, strict: isStrictChange(issue.text, contraction.text), fixes: [contraction] };
}

export function quiet(text: string, issues: Issue[], words: Set<string>): Issue[] {
  return issues
    .filter((issue) => !isName(text, issue) && !isKnownInLowercase(text, issue, words))
    .map(preferContraction);
}

function firstEndingAfter(sorted: Issue[], position: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if ((sorted[middle]?.end ?? Infinity) > position) high = middle;
    else low = middle + 1;
  }
  return low;
}

export function withoutOverlap(...groups: Issue[][]): Issue[] {
  const kept: Issue[] = [];
  for (const issue of groups.flat()) {
    const index = firstEndingAfter(kept, issue.start);
    const next = kept[index];
    if (!next || next.start >= issue.end) kept.splice(index, 0, issue);
  }
  return kept;
}

export function casualIssues(...groups: Issue[][]): Issue[] {
  const hidden = withoutOverlap(...groups).filter((issue) => issue.strict);
  const isInside = (issue: Issue): boolean =>
    hidden.some((other) => other.start <= issue.start && issue.end <= other.end);
  return withoutOverlap(...groups.map((issues) => issues.filter((issue) => !issue.strict && !isInside(issue))));
}
