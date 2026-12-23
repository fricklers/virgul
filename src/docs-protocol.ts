import type { Span } from './types.ts';

export const HELLO = 'virgul-hello';
export const READY = 'virgul-ready';
export const DOCS_FRAME = 'iframe.docs-texteventtarget-iframe';

export type PageRequest =
  | { id: number; type: 'read'; fresh: boolean }
  | { id: number; type: 'replace'; start: number; end: number; before: string; replacement: string };

export type PageResponse =
  | { id: number; type: 'text'; text: string | null; caret: number; objects: Span[]; links: Span[] }
  | { id: number; type: 'replaced'; done: boolean }
  | { id: number; type: 'unavailable' };
