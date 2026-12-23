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

function respell(text: string, english: English): string {
  const single = text.replaceAll(NEVER_DOUBLED, '$1$2$3$4$5');
  if (english === 'en-US') return single.replaceAll(DOUBLED_L, '$1$2').replaceAll(/\b(worship)p(ed|ing)\b/gi, '$1$2');
  const doubled = single.replaceAll(DOUBLED_L, '$1l$2');
  return english === 'en-CA' ? doubled : doubled.replaceAll(/\b(g)otten\b/gi, '$1ot');
}

export function inEnglish(issues: Issue[], english: English): Issue[] {
  return issues.flatMap((issue) => {
    const fixes = issue.fixes
      .map(({ label, text }) => ({ label: respell(label, english), text: respell(text, english) }))
      .filter(({ text }) => text !== issue.text);
    return fixes.length > 0 ? [{ ...issue, fixes }] : [];
  });
}
