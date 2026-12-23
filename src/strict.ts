const set = (text: string): Set<string> => new Set(text.trim().split(/\s+/));

const STRICT_KINDS = new Set(['Capitalization', 'Enhancement', 'Formatting', 'Readability', 'Redundancy', 'Style']);

const CHAT = set(`
abt afaik aint asap bc brb btw convo coz cuz defo dunno fyi gimme gonna gotcha gotta hahaha hmmm idk iirc ikr im ima imho
imma imo kinda lemme lmao lol lotta msg np nvm ok omg outta pls plz ppl probs r rn sorta sry srsly tbh tho thru thx til
tmr tmrw ttyl ty tysm u ur wanna whatcha ya yall
`);

const CONTRACTION =
  /^(?:\p{L}+n't|i'm|(?:i|you|we|they)'ve|(?:you|we|they)'re|\p{L}+'ll|(?:he|she|that|what|here|there|where|how|who)'s)$/u;
const OTHER_WORDS = set('hell ill its lets shell well were');

const LOOSE_SWAPS = new Set(['me i', 'him he', 'her she', 'us we', 'them they', 'i me', 'less fewer', 'who whom']);

const wordsOf = (text: string): string[] => text.toLowerCase().replaceAll('’', "'").trim().split(/\s+/);

function isLooseSwap(from: string, to: string): boolean {
  if (from === to || LOOSE_SWAPS.has(`${from} ${to}`)) return true;
  return CONTRACTION.test(to) && to.replace("'", '') === from && !OTHER_WORDS.has(from);
}

export function isStrictKind(kind: string): boolean {
  return STRICT_KINDS.has(kind);
}

export function isStrictChange(original: string, fix: string | undefined): boolean {
  const before = wordsOf(original);
  if (before.every((word) => CHAT.has(word))) return true;
  if (fix === undefined) return false;
  const after = wordsOf(fix);
  return before.length === after.length && before.every((word, index) => isLooseSwap(word, after[index] ?? ''));
}
