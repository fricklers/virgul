import { Dialect } from 'harper.js';
import type { Issue } from './types.ts';

export type English = 'en-US' | 'en-GB' | 'en-AU' | 'en-CA' | 'en-IN';

export const DIALECTS: Record<English, Dialect> = {
  'en-US': Dialect.American,
  'en-GB': Dialect.British,
  'en-AU': Dialect.Australian,
  'en-CA': Dialect.Canadian,
  'en-IN': Dialect.Indian,
};

export const SHARED_WORDS = `
etc afterwards analyses waiters consortiums sizeable storyline dodgy eco vitro avant garde trilingual neurotypical
compostable bikeable photovoltaics telehealth flexitarian
wifi webpage webpages ebook ebooks ecommerce edtech navbar fullstack moodboard moodboards lookbook lookbooks spellchecker
lorem ipsum ebike ebikes escooter glamping cringey jacuzzi zumba pilates jiu jitsu padel bouldering sudoku kaizen ikigai
kawaii otaku
sashimi mochi bento udon soba izakaya bibimbap bulgogi banh rendang goreng laksa sambal tikka paneer biryani falafel
tahini shawarma halloumi labneh shakshuka souvlaki lasagne carbonara bolognese gelato macchiato parmesan burrata focaccia
panini bruschetta chipotle mezcal churros empanada empanadas ceviche arepa arepas macaron macarons foie charcuterie
sommelier boulangerie stroopwafel stroopwafels hygge fika kombucha acai aioli mañana
favelas
`
  .trim()
  .split(/\s+/);

export const LOCAL_WORDS: Record<English, string[]> = {
  'en-US': [],
  'en-GB': ['uni', 'bloke', 'blokes', 'biro', 'biros'],
  'en-AU': 'uni bloke blokes ambo ambos rego dunny reno renos bikie bikies daggy'.split(' '),
  'en-CA': ['toonie', 'toonies', 'parkade', 'parkades', 'eavestrough', 'eavestroughs', 'dialled', 'dialling', 'gitch'],
  'en-IN': (
    'dosa dosas paneer idli idlis sambar roti rotis dal daal biryani biryanis masala masalas chai lassi pakora pakoras ' +
    'raita thali thalis tiffin tiffins dhaba dhabas kurta kurtas saree sarees lehenga lehengas dupatta dupattas puja ' +
    'pujas mandir panchayat aadhaar bhaiya'
  ).split(' '),
};

const DOUBLED_L =
  /\b((?:back|dis|im|mis|re|sub|un)?(?:barrel|bedevil|bejewel|cancel|carol|channel|chisel|counsel|cudgel|dial|drivel|duel|embowel|enamel|equal|flannel|fuel|funnel|gambol|gravel|grovel|hevel|initial|jewel|kennel|label|level|libel|marshal|marvel|model|panel|parcel|pedal|pencil|pummel|quarrel|ravel|revel|rival|shovel|shrivel|signal|snivel|snorkel|spiral|stencil|swivel|tassel|total|towel|travel|trowel|tunnel))l?(ed|ing)\b/gi;
const NEVER_DOUBLED = /\b(?:(focus|bias)s|(gossip)p|(parallel)l|(ricochet)t)(ed|ing)\b/gi;
const OUR =
  /\b((?:be|dis|mis)?(?:arm|behavi|clam|col|enam|endeav|fav|flav|harb|hon|hum|lab|neighb|od|rum|sav|succ|vap))ou?r(s|ed|ing)?\b/gi;
const ISE =
  /\b(?!(?:a?ris|cris|denis|elis|anis|\w*(?:[aeou]is|vis|wis|pris|(?:sun|moon)ris|(?:pro|pre|de|sur|che)mis|practis|(?:er|ex|in|re|on|or|um)cis|(?:adver|exper|mor|trea|chas)tis|(?:para|merchan)dis|franchis|despis|trellis|valis))(?:e|es|ed|ing)\b)(\w{2,}i)s(e|es|ed|ing)\b/gi;
const YSE = /\b(\w+ly)s(e|ed|ing)\b/gi;

function respell(text: string, english: English): string {
  const american = english === 'en-US';
  const single = text.replaceAll(NEVER_DOUBLED, '$1$2$3$4$5').replaceAll(OUR, american ? '$1or$2' : '$1our$2');
  const spelled = american || english === 'en-CA' ? single.replaceAll(ISE, '$1z$2').replaceAll(YSE, '$1z$2') : single;
  if (american)
    return spelled
      .replaceAll(DOUBLED_L, '$1$2')
      .replaceAll(/\b(worship)p(ed|ing)\b/gi, '$1$2')
      .replaceAll(/\b(practi)s(e|es|ed|ing)\b/gi, '$1c$2');
  const doubled = spelled.replaceAll(DOUBLED_L, '$1l$2');
  return english === 'en-CA' ? doubled : doubled.replaceAll(/\b(g)otten\b/gi, '$1ot');
}

export function inEnglish(issues: Issue[], english: English): Issue[] {
  return issues.flatMap((issue) => {
    const fixes = issue.fixes
      .map((fix) => (fix.text === '' ? fix : { label: respell(fix.label, english), text: respell(fix.text, english) }))
      .filter(({ text }) => text !== issue.text);
    return fixes.length > 0 ? [{ ...issue, fixes }] : [];
  });
}
