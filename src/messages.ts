import { MAX_TEXT, MAX_WORD, type Request } from './types.ts';

const WORD = /^[\p{L}\p{M}\p{N}'’.-]+$/u;

export function isValidWord(word: string): boolean {
  return word.length > 0 && word.length <= MAX_WORD && WORD.test(word);
}

export function parseRequest(value: unknown): Request | null {
  if (typeof value !== 'object' || value === null || !('type' in value)) return null;
  if (value.type === 'site' || value.type === 'prepare' || value.type === 'check' || value.type === 'deep') {
    if (!('host' in value) || typeof value.host !== 'string' || value.host.length > 255) return null;
    if (value.type === 'site' || value.type === 'prepare') return { type: value.type, host: value.host };
    if (!('text' in value) || typeof value.text !== 'string' || value.text.length > MAX_TEXT) return null;
    if (value.type === 'check') return { type: 'check', host: value.host, text: value.text };
    if (!('near' in value) || typeof value.near !== 'number' || !Number.isFinite(value.near)) return null;
    return { type: 'deep', host: value.host, text: value.text, near: value.near };
  }
  if (value.type === 'add-word') {
    if (!('word' in value) || typeof value.word !== 'string' || !isValidWord(value.word)) return null;
    return { type: 'add-word', word: value.word };
  }
  return null;
}
