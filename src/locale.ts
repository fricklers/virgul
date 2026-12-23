import type { English } from './english.ts';

export const ENGLISH: English[] = ['en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IN'];

export function isEnglish(value: unknown): value is English {
  return ENGLISH.some((english) => english === value);
}

export function browserEnglish(languages: readonly string[]): English {
  return languages.find(isEnglish) ?? 'en-US';
}
