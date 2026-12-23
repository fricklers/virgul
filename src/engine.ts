import { LocalLinter, SuggestionKind, type BinaryModule, type Lint } from 'harper.js';
import { DIALECTS, inEnglish, LOCAL_WORDS, type English } from './english.ts';
import { hasForeignSpelling, hasForeignWords } from './language.ts';
import type { ModelEdit } from './gector.ts';
import { modelIssues, quiet, ruleIssues, withoutOverlap } from './issues.ts';
import { isStrictChange, isStrictKind } from './strict.ts';
import { maskLongRuns, splitChunks, splitSentences, type Chunk } from './text.ts';
import type { Fix, Issue } from './types.ts';

const OFF_RULES = ['LongSentences', 'UpdatePlaceNames', 'ProgressiveNeedsBe', 'EllipsisLength', 'UseEllipsisCharacter'];
const CACHE_SIZE = 2_000;
const SLICE = 25;
const MAX_FIXES = 3;

type Checked = { foreign: boolean; rules: Issue[]; harper: Issue[]; misspelled: Issue[]; sentences?: Chunk[] };
export type Checks = { issues: Issue[]; unchecked: Chunk[] };
type Lookup = (sentence: string) => ModelEdit[] | undefined;

function toIssue(lint: Lint): Issue {
  const span = lint.span();
  const text = lint.get_problem_text();
  const fixes: Fix[] = lint
    .suggestions()
    .slice(0, MAX_FIXES)
    .map((suggestion) => {
      const replacement = suggestion.get_replacement_text();
      const kind = suggestion.kind();
      if (kind === SuggestionKind.Remove) return { label: `Remove “${text}”`, text: '' };
      if (kind === SuggestionKind.InsertAfter) return { label: `${text}${replacement}`, text: `${text}${replacement}` };
      return { label: replacement, text: replacement };
    });
  const kind = lint.lint_kind();
  const issue = {
    start: span.start,
    end: span.end,
    text,
    message: lint.message().replaceAll('`', '"'),
    spelling: kind === 'Spelling',
    strict: isStrictKind(kind) || isStrictChange(text, fixes[0]?.text),
    fixes,
  };
  span.free();
  lint.free();
  return issue;
}

export class Engine {
  private readonly linter: LocalLinter;
  private readonly configured: Promise<void>;
  private cache = new Map<string, Checked>();
  private words = new Set<string>();

  constructor(
    binary: BinaryModule,
    private readonly english: English,
  ) {
    this.linter = new LocalLinter({ binary, dialect: DIALECTS[english] });
    this.configured = this.configure();
    this.configured.catch(() => undefined);
  }

  private async configure(): Promise<void> {
    const defaults = await this.linter.getDefaultLintConfig();
    await this.linter.setLintConfig({ ...defaults, ...Object.fromEntries(OFF_RULES.map((name) => [name, false])) });
  }

  async setWords(words: string[]): Promise<void> {
    await this.linter.clearWords();
    this.words = new Set([...LOCAL_WORDS[this.english], ...words]);
    await this.linter.importWords([...this.words]);
    this.cache = new Map();
  }

  async check(text: string, strict: boolean, lookup?: Lookup): Promise<Checks> {
    const unchecked: Chunk[] = [];
    const issues = (await this.checkChunks(text)).flatMap(({ chunk, checked }) => {
      if (checked.foreign) return [];
      if (lookup) checked.sentences ??= splitSentences(chunk.text);
      const model = (lookup ? (checked.sentences ?? []) : []).flatMap((sentence) => {
        const edits = lookup?.(sentence.text);
        if (edits) return inEnglish(modelIssues(sentence, edits, checked.misspelled), this.english);
        unchecked.push({ ...sentence, start: sentence.start + chunk.start });
        return [];
      });
      const groups = [checked.rules, model, checked.harper];
      const shown = strict ? groups : groups.map((issues) => issues.filter((issue) => !issue.strict));
      return withoutOverlap(...shown).map((issue) => ({
        ...issue,
        start: issue.start + chunk.start,
        end: issue.end + chunk.start,
      }));
    });
    return { issues, unchecked };
  }

  private async checkChunks(text: string): Promise<{ chunk: Chunk; checked: Checked }[]> {
    await this.configured;
    const cache = this.cache;
    const chunks = splitChunks(text);
    const results: { chunk: Chunk; checked: Checked }[] = [];
    let started = performance.now();
    for (const chunk of chunks) {
      if (performance.now() - started > SLICE) {
        await new Promise((resolve) => setTimeout(resolve));
        started = performance.now();
      }
      results.push({ chunk, checked: await this.checkChunk(chunk.text, cache) });
    }
    const capacity = Math.max(CACHE_SIZE, chunks.length);
    for (const oldest of cache.keys()) {
      if (cache.size <= capacity) break;
      cache.delete(oldest);
    }
    return results;
  }

  private async checkChunk(text: string, cache: Map<string, Checked>): Promise<Checked> {
    const cached = cache.get(text);
    if (cached) {
      cache.delete(text);
      cache.set(text, cached);
      return cached;
    }
    const checked = hasForeignWords(text)
      ? { foreign: true, rules: [], harper: [], misspelled: [] }
      : await this.lintChunk(text);
    cache.set(text, checked);
    return checked;
  }

  private async lintChunk(text: string): Promise<Checked> {
    const { masked, runs } = maskLongRuns(text);
    const found = (await this.linter.lint(masked, { language: 'plaintext' }))
      .map(toIssue)
      .filter((issue) => issue.spelling || issue.fixes.length > 0)
      .filter((issue) => !runs.some((run) => issue.start < run.end && run.start < issue.end));
    const misspelled = found.filter((issue) => issue.spelling);
    return {
      foreign: hasForeignSpelling(text, misspelled),
      rules: inEnglish(ruleIssues(text), this.english),
      harper: quiet(text, found, this.words),
      misspelled,
    };
  }
}
