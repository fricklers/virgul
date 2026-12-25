import type { Issue } from './types.ts';

const FOREIGN = new Set(
  (
    've bir bu için ama çok değil mi ne nasıl var yok ben sen biz siz evet hayır tamam merhaba teşekkürler yarın bugün ' +
    'naber selam kolay gelsin günaydın sonra ' +
    'ik je jij het een de niet en van dat zijn wij ook maar voor met naar wat hoe dank wel morgen goed ' +
    'lekker fijne goede avond straks leuk zeker weten ' +
    'le la les un une des est et je tu nous vous pas que qui dans pour avec sur merci bonjour suis très oui ' +
    'bon bonne bien tres salut facture'
  ).split(' '),
);

const LONG_WORD = 8;

const ENGLISH = new Set(
  (
    'the a an is are was were be been to of and in that it for on with as at by this have has had do does did not ' +
    'but or if from they we you he she i my your his her their our its what how will would can could should there ' +
    'me so just please thanks go going like'
  ).split(' '),
);

function editDistance(from: string, to: string): number {
  let beforePrevious: number[] = [];
  let previous = Array.from({ length: to.length + 1 }, (_, index) => index);
  for (let i = 1; i <= from.length; i++) {
    const row = [i];
    for (let j = 1; j <= to.length; j++) {
      const swap = i > 1 && j > 1 && from[i - 1] === to[j - 2] && from[i - 2] === to[j - 1];
      row.push(
        Math.min(
          (previous[j] ?? Infinity) + 1,
          (row[j - 1] ?? Infinity) + 1,
          (previous[j - 1] ?? Infinity) + (from[i - 1] === to[j - 1] ? 0 : 1),
          swap ? (beforePrevious[j - 2] ?? Infinity) + 1 : Infinity,
        ),
      );
    }
    beforePrevious = previous;
    previous = row;
  }
  return previous[to.length] ?? Infinity;
}

export function hasCloseFix({ text, fixes }: Issue, longWord = LONG_WORD): boolean {
  const allowed = text.length >= longWord ? 2 : 1;
  return fixes.some((fix) => editDistance(text.toLowerCase(), fix.text.toLowerCase()) <= allowed);
}

function isEnglishTypo(issue: Issue): boolean {
  return /^[a-z'’]+$/i.test(issue.text) && hasCloseFix(issue);
}

function countWords(text: string): { total: number; foreign: number; english: number } {
  const words = text.toLowerCase().match(/[\p{L}\p{M}]+/gu) ?? [];
  return {
    total: words.length,
    foreign: words.filter((word) => FOREIGN.has(word)).length,
    english: words.filter((word) => ENGLISH.has(word)).length,
  };
}

export function hasForeignWords(text: string): boolean {
  const { total, foreign, english } = countWords(text);
  return total > 1 && foreign > english;
}

export function hasForeignSpelling(text: string, misspelled: Issue[]): boolean {
  const { total, english } = countWords(text);
  if (total < 2) return /[şğıçöü]/i.test(text) && misspelled.length > 0;
  return english === 0 && misspelled.length / total >= 0.5 && !misspelled.every(isEnglishTypo);
}
