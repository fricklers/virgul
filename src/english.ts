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

const DOUBLED_L =
  /\b((?:re|un|mis)?(?:cancel|channel|counsel|dial|enamel|equal|fuel|initial|jewel|label|level|marvel|model|panel|parcel|pedal|pencil|quarrel|ravel|rival|shovel|signal|spiral|total|travel|tunnel))l?(ed|ing)\b/gi;

function respell(text: string, english: English): string {
  if (english === 'en-US') return text.replaceAll(DOUBLED_L, '$1$2');
  const doubled = text.replaceAll(DOUBLED_L, '$1l$2');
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
