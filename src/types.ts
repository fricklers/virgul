export type Fix = { label: string; text: string };

export type Span = { start: number; end: number };

export type Issue = {
  start: number;
  end: number;
  text: string;
  message: string;
  spelling: boolean;
  model?: true;
  strict: boolean;
  fixes: Fix[];
};

export type Request =
  | { type: 'site'; host: string }
  | { type: 'prepare'; host: string }
  | { type: 'check'; host: string; text: string }
  | { type: 'deep'; host: string; text: string; near: number }
  | { type: 'add-word'; word: string };

export type Refresh = { type: 'refresh'; restart: boolean };

export type CheckResponse =
  { status: 'ok'; issues: Issue[]; pending: Span[] } | { status: 'off' } | { status: 'error' };

export const MAX_TEXT = 50_000;
export const MAX_WORD = 64;
export const MAX_WORDS = 5_000;
