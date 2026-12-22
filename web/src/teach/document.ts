import type { Block, Doc } from '../api/client';
import { LANGUAGES } from '../lesson/labels';

/** То, что отдаёт редактор: узлы TipTap со всеми их служебными полями. */
export interface Raw { type?: string; text?: string; attrs?: Record<string, unknown>; content?: Raw[]; marks?: { type: string; attrs?: Record<string, unknown> }[] }

/** Те же правила, что у сервера (server/blocks.py, _href). */
export function goodLink(href: string): boolean {
  if (/[\s\\]/.test(href) || href.length > 2000) return false;
  try {
    const url = new URL(href);
    return /^https?:\/\/[^/]/i.test(href) ? url.hostname !== '' : url.protocol === 'mailto:' && url.pathname.includes('@');
  } catch { return false; }
}
/** example.com → https://example.com, почта → mailto:. Не похоже на ссылку — null. */
export function toLink(text: string): string | null {
  const value = text.trim();
  const href = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : /^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(value) ? `mailto:${value}` : `https://${value}`;
  return goodLink(href) && (href.startsWith('mailto:') || new URL(href).hostname.includes('.')) ? href : null;
}

const FLOW = ['paragraph', 'bulletList', 'orderedList', 'codeBlock'];
const INSIDE: Record<string, string[]> = {
  doc: [...FLOW, 'heading', 'callout', 'table'], bulletList: ['listItem'], orderedList: ['listItem'], listItem: FLOW, callout: FLOW,
  table: ['tableRow'], tableRow: ['tableCell', 'tableHeader'], tableCell: FLOW, tableHeader: FLOW,
};

function clean(node: Raw): unknown {
  const type = node.type!;
  if (type === 'hardBreak') return { type };
  if (type === 'text') {
    const marks = (node.marks ?? []).flatMap((m) => (['bold', 'italic', 'code'].includes(m.type) ? [{ type: m.type }]
      : m.type === 'link' && goodLink(String(m.attrs?.href)) ? [{ type: 'link', attrs: { href: String(m.attrs?.href) } }] : []));
    return { type, text: node.text, marks };
  }
  const inside = INSIDE[type] ?? (type === 'codeBlock' ? ['text'] : ['text', 'hardBreak']);
  const content = (node.content ?? []).filter((n) => inside.includes(n.type!) && (n.type !== 'text' || n.text)).map(clean);
  if (type === 'heading') return { type, attrs: { level: node.attrs?.level === 3 ? 3 : 2 }, content };
  if (type === 'callout') return { type, attrs: { kind: node.attrs?.kind === 'important' ? 'important' : 'tip' }, content };
  if (type === 'codeBlock') {
    const language = String(node.attrs?.language ?? '');
    return { type, attrs: { language: language in LANGUAGES ? language : '' }, content };
  }
  return { type, content };
}

/** Содержимое редактора → то, что принимает сервер. Пустые строки в конце не сохраняем: их добавляет сам редактор. */
export function toDoc(raw: Raw): Doc {
  const doc = clean({ type: 'doc', content: raw.content ?? [] }) as { type: 'doc'; content: Raw[] };
  while (doc.content.length && doc.content.at(-1)!.type === 'paragraph' && !doc.content.at(-1)!.content?.length) doc.content.pop();
  return doc as Doc;
}

export const KINDS = { text: 'Текст', image: 'Картинка', file: 'Файл', video: 'Видео' } as const;
export type Kind = keyof typeof KINDS;

export function newBlock(type: Kind): Block {
  const id = crypto.randomUUID();
  if (type === 'text') return { id, type, doc: { type: 'doc', content: [] } };
  if (type === 'image') return { id, type, file_id: null, alt: '', caption: '' };
  if (type === 'file') return { id, type, file_id: null, title: '' };
  return { id, type, url: '', title: '' };
}
export const emptyText = (block: Block) => block.type === 'text' && !block.doc.content?.length;
