const set = (text: string): Set<string> => new Set(text.trim().split(/\s+/));

const STRICT_KINDS = new Set(['Capitalization', 'Enhancement', 'Formatting', 'Readability', 'Redundancy', 'Style']);

const CHAT = set(`
abt afaik aint asap bc brb btw convo coz cuz defo dunno fyi gimme gonna gotcha gotta hahaha hmmm idk iirc ikr ima imho
imma imo kinda lemme lmao lol lotta msg np nvm ok omg outta pls plz ppl probs r rn sorta sry srsly tbh tho thru thx til
tmr tmrw ttyl ty tysm u ur wanna whatcha ya yall
`);

const NO_APOSTROPHE = set(`
aint arent cant couldnt didnt doesnt dont hadnt hasnt havent heres hes hows im isnt itll ive mustnt shes shouldnt thatll thats
theres theyll theyre theyve wasnt werent weve whats wheres whos wont wouldnt youll youre youve
`);

const SUBJECTS = new Map([
  ['me', 'i'],
  ['him', 'he'],
  ['her', 'she'],
  ['us', 'we'],
  ['them', 'they'],
]);
const LOOSE_SWAPS = new Set(['i me', 'less fewer', 'who whom']);

const wordsOf = (text: string): string[] => text.toLowerCase().replaceAll('’', "'").trim().split(/\s+/);

export function withApostrophe(word: string): string | null {
  if (!NO_APOSTROPHE.has(word.toLowerCase())) return null;
  return word.replace(/(?:t|m|s|ve|re|ll)$/i, "'$&").replace(/^i(?='(?:m|ve)$)/i, 'I');
}

function isLooseSwap(from: string, to: string): boolean {
  return (
    from === to ||
    SUBJECTS.get(from) === to ||
    LOOSE_SWAPS.has(`${from} ${to}`) ||
    (NO_APOSTROPHE.has(from) && to.replace("'", '') === from)
  );
}

function isSamePair(before: string[], after: string[]): boolean {
  const people = (words: string[]): string =>
    words
      .map((word) => SUBJECTS.get(word) ?? word)
      .toSorted()
      .join(' ');
  return before.includes('and') && people(before) === people(after);
}

export function isStrictKind(kind: string): boolean {
  return STRICT_KINDS.has(kind);
}

export function isStrictChange(original: string, fix: string | undefined): boolean {
  const before = wordsOf(original);
  if (before.every((word) => CHAT.has(word))) return true;
  if (before.every((word) => NO_APOSTROPHE.has(word)) && !/['’]/.test(fix ?? '')) return true;
  if (fix === undefined) return false;
  const after = wordsOf(fix);
  if (isSamePair(before, after)) return true;
  return before.length === after.length && before.every((word, index) => isLooseSwap(word, after[index] ?? ''));
}
