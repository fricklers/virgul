import { DOCS_FRAME, HELLO, READY, type PageRequest, type PageResponse } from './docs-protocol.ts';
import type { Span } from './types.ts';

type Annotated = {
  getText: () => string;
  getSelection: () => Span[];
  setSelection: (start: number, end: number) => void;
  getAnnotations: () => Partial<Record<string, { range: Span }[]>>;
};
type DocsWindow = {
  _docs_annotate_canvas_by_ext?: string;
  _docs_annotate_getAnnotatedText?: (key: string) => Promise<Annotated>;
};

const docs = window as unknown as DocsWindow;
const CONFIRM_WITHIN = 1_500;
const CONFIRM_EVERY = 30;

let sent: string | null = null;

docs._docs_annotate_canvas_by_ext ??= 'virgul';

async function annotated(): Promise<Annotated | null> {
  return (await docs._docs_annotate_getAnnotatedText?.('')) ?? null;
}

function typingTarget(): HTMLElement | null {
  const frame = document.querySelector<HTMLIFrameElement>(DOCS_FRAME);
  return frame?.contentDocument?.querySelector<HTMLElement>('[contenteditable="true"]') ?? null;
}

async function paste(start: number, end: number, before: string, replacement: string): Promise<boolean> {
  const doc = await annotated();
  if (!doc || doc.getText() !== before) return false;
  doc.setSelection(start, end);
  const latest = await annotated();
  const [selected, ...others] = latest?.getSelection() ?? [];
  if (latest?.getText() !== before || others.length > 0) return false;
  if (selected?.start !== start || selected.end !== end) return false;
  const target = typingTarget();
  const view = target?.ownerDocument.defaultView;
  if (!target || !view) return false;
  target.focus();
  const clipboardData = new view.DataTransfer();
  clipboardData.setData('text/plain', replacement.replace(/^ | $/g, '\u00a0'));
  target.dispatchEvent(new view.ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  const expected = before.slice(0, start) + replacement + before.slice(end);
  const deadline = performance.now() + CONFIRM_WITHIN;
  while (performance.now() < deadline) {
    if ((await annotated())?.getText() === expected) return true;
    await new Promise((resolve) => setTimeout(resolve, CONFIRM_EVERY));
  }
  return false;
}

async function answer(request: PageRequest): Promise<PageResponse> {
  if (request.type === 'replace') {
    const { id, start, end, before, replacement } = request;
    return { id, type: 'replaced', done: await paste(start, end, before, replacement) };
  }
  const doc = await annotated();
  if (!doc) return { id: request.id, type: 'unavailable' };
  const text = doc.getText();
  const changed = request.fresh || text !== sent;
  sent = text;
  const annotations = doc.getAnnotations();
  const ranges = (name: string): Span[] => (annotations[name] ?? []).map(({ range }) => range);
  return {
    id: request.id,
    type: 'text',
    text: changed ? text : null,
    caret: doc.getSelection()[0]?.end ?? 0,
    objects: [...ranges('inlineObject'), ...ranges('suggestedDeletion')],
    links: ranges('link'),
  };
}

function connect(event: Event): void {
  if (!(event instanceof MessageEvent)) return;
  const [port] = event.ports;
  if (!port) return;
  document.removeEventListener(HELLO, connect);
  port.onmessage = ({ data }: MessageEvent<PageRequest>) => {
    void answer(data).then(
      (response) => port.postMessage(response),
      () => port.postMessage({ id: data.id, type: 'unavailable' } satisfies PageResponse),
    );
  };
}

document.addEventListener(HELLO, connect);
document.dispatchEvent(new Event(READY));
