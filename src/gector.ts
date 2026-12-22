export type ModelData = {
  labels: string[];
  incorrect: number;
  vocab: string[];
  verbs: Record<string, Record<string, string>>;
};
export type Scores = { labels: Float32Array; errors: Float32Array };
export type Run = (tokens: number[]) => Promise<Scores>;
export type ModelEdit = { start: number; end: number; text: string };

type Word = { text: string; start: number; end: number };

const WORD = /[\p{L}\p{M}\p{N}_]+(?:'[\p{L}\p{M}\p{N}_]+)?|[^\p{L}\p{M}\p{N}_\s]/gu;
const PIECE = /[\p{L}\p{M}\p{N}_]+|[^\p{L}\p{M}\p{N}_\s]/gu;
const MIN_PROBABILITY = 0.75;
const MAX_PASSES = 5;
const MAX_TOKENS = 200;
const MAX_PIECE = 100;
const START = '$START';
const MERGE = '$MERGE_';

function wordsOf(text: string): Word[] {
  return [...text.matchAll(WORD)].map((match) => ({
    text: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
}

function changeSuffix(word: string, rule: string): string {
  const split = rule.indexOf('_');
  const before = rule.slice(0, split);
  return word.endsWith(before) ? word.slice(0, word.length - before.length) + rule.slice(split + 1) : word;
}

function joinWords(words: string[]): string {
  return words.join(' ').replaceAll(/ ([.,;:!?)\]}%])/g, '$1');
}

function changes(before: string[], after: string[]): { from: number; to: number; words: string[] }[] {
  const width = after.length + 1;
  const common = new Uint16Array((before.length + 1) * width);
  const at = (i: number, j: number): number => common[i * width + j] ?? 0;
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      common[i * width + j] = before[i] === after[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
    }
  }
  const result: { from: number; to: number; words: string[] }[] = [];
  let i = 0;
  let j = 0;
  while (i < before.length || j < after.length) {
    if (i < before.length && before[i] === after[j]) {
      i++;
      j++;
      continue;
    }
    const from = i;
    const start = j;
    while ((i < before.length || j < after.length) && (i >= before.length || before[i] !== after[j])) {
      if (j >= after.length || (i < before.length && at(i + 1, j) >= at(i, j + 1))) i++;
      else j++;
    }
    result.push({ from, to: i, words: after.slice(start, j) });
  }
  return result;
}

export class Gector {
  private readonly ids: Map<string, number>;

  constructor(
    private readonly data: ModelData,
    private readonly run: Run,
  ) {
    this.ids = new Map(data.vocab.map((word, index) => [word, index]));
  }

  async correct(input: string): Promise<ModelEdit[]> {
    const text = input.replaceAll('’', "'");
    const original = wordsOf(text);
    let words = original.map((word) => word.text);
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      const tags = await this.tag(words);
      if (!tags) return [];
      const next = this.applyTags(words, tags);
      if (next.join(' ') === words.join(' ')) break;
      words = next;
    }
    return this.toEdits(input, original, words);
  }

  private id(token: string): number {
    const id = this.ids.get(token);
    if (id === undefined) throw new Error(`Vocabulary is missing ${token}`);
    return id;
  }

  private encode(word: string): number[] {
    return (word.match(PIECE) ?? []).flatMap((piece) => {
      if (piece.length > MAX_PIECE) return [this.id('[UNK]')];
      const ids: number[] = [];
      let start = 0;
      while (start < piece.length) {
        let end = piece.length;
        let id: number | undefined;
        while (end > start) {
          id = this.ids.get((start > 0 ? '##' : '') + piece.slice(start, end));
          if (id !== undefined) break;
          end--;
        }
        if (id === undefined) return [this.id('[UNK]')];
        ids.push(id);
        start = end;
      }
      return ids;
    });
  }

  private async tag(words: string[]): Promise<string[] | null> {
    const tokens = [this.id('[CLS]')];
    const firsts = [0];
    for (const word of words) {
      firsts.push(tokens.length);
      tokens.push(...this.encode(word));
      if (tokens.length >= MAX_TOKENS) return null;
    }
    tokens.push(this.id('[SEP]'));
    const { labels, errors } = await this.run(tokens);
    const size = this.data.labels.length;
    const wrong = Math.max(
      ...firsts.map((token) => {
        const incorrect = errors[token * 2 + this.data.incorrect] ?? 0;
        const correct = errors[token * 2 + 1 - this.data.incorrect] ?? 0;
        return 1 / (1 + Math.exp(correct - incorrect));
      }),
    );
    if (wrong < MIN_PROBABILITY) return firsts.map(() => '$KEEP');
    return firsts.map((token) => {
      const row = labels.subarray(token * size, (token + 1) * size);
      const top = row.reduce((best, value) => Math.max(best, value), -Infinity);
      const total = row.reduce((sum, value) => sum + Math.exp(value - top), 0);
      return 1 / total >= MIN_PROBABILITY ? (this.data.labels[row.indexOf(top)] ?? '$KEEP') : '$KEEP';
    });
  }

  private applyTags(words: string[], tags: string[]): string[] {
    const edited = [START, ...words].map((word, index) => this.edit(word, tags[index] ?? '$KEEP'));
    const joined = edited
      .filter((word) => word !== '')
      .join(' ')
      .replaceAll(` ${MERGE}HYPHEN `, '-')
      .replaceAll(` ${MERGE}SPACE `, '')
      .replace(START, '');
    return wordsOf(joined).map((word) => word.text);
  }

  private edit(word: string, tag: string): string {
    if (tag.startsWith('$APPEND_')) return `${word} ${tag.slice('$APPEND_'.length)}`;
    if (word === START || tag === '$KEEP') return word;
    if (tag === '$DELETE') return '';
    if (tag.startsWith('$REPLACE_')) return tag.slice('$REPLACE_'.length);
    if (tag.startsWith('$TRANSFORM_SUF_')) return changeSuffix(word, tag.slice('$TRANSFORM_SUF_'.length));
    if (tag.startsWith('$TRANSFORM_VERB_')) {
      const forms = this.data.verbs[tag.slice('$TRANSFORM_VERB_'.length)] ?? {};
      return Object.hasOwn(forms, word) ? (forms[word] ?? word) : word;
    }
    if (tag === '$TRANSFORM_CASE_CAPITAL') return word.slice(0, 1).toUpperCase() + word.slice(1).toLowerCase();
    if (tag === '$TRANSFORM_CASE_LOWER') return word.toLowerCase();
    if (tag === '$TRANSFORM_CASE_UPPER') return word.toUpperCase();
    if (tag === '$TRANSFORM_AGREEMENT_PLURAL') return `${word}s`;
    if (tag === '$TRANSFORM_AGREEMENT_SINGULAR') return word.slice(0, -1);
    if (tag === '$TRANSFORM_SPLIT_HYPHEN') return word.replaceAll('-', ' ');
    return tag.startsWith(MERGE) ? `${word} ${tag}` : word;
  }

  private toEdits(input: string, original: Word[], corrected: string[]): ModelEdit[] {
    const before = original.map((word) => word.text);
    return changes(before, corrected).flatMap(({ from, to, words }) => {
      const first = original[from];
      const last = original[to - 1];
      if (!first || !last || from === to) return [];
      const removed = before.slice(from, to);
      if (words.join(' ').toLowerCase() === removed.join(' ').toLowerCase()) return [];
      if (words.length > 0) {
        const joined = joinWords(words);
        if (!/\p{L}/u.test(joined)) return [];
        return [
          { start: first.start, end: last.end, text: input.includes('’') ? joined.replaceAll("'", '’') : joined },
        ];
      }
      const word = first.text.toLowerCase();
      const repeated = [before[from - 1], before[to]].some((other) => other?.toLowerCase() === word);
      const doubled = word === 'more' || word === 'most';
      if (removed.length > 1 || !(repeated || doubled) || before[to] === '-' || before[to + 1] === '-') return [];
      const space = /^\s/.test(input.slice(last.end)) ? 1 : 0;
      return [{ start: first.start, end: last.end + space, text: '' }];
    });
  }
}
