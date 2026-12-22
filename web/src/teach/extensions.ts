import { Node } from '@tiptap/core';
import { CodeBlockLowlight } from '@tiptap/extension-code-block-lowlight';
import { Table, TableCell, TableHeader, TableRow } from '@tiptap/extension-table';
import { ListItem } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import StarterKit from '@tiptap/starter-kit';
import { lowlight } from '../lesson/highlight';
import { goodLink } from './document';

/* Редактор умеет ровно то, что принимает сервер (server/blocks.py). Из вставленного текста остаётся только это. */
const FLOW = '(paragraph | bulletList | orderedList | codeBlock)+';

const Callout = Node.create({
  name: 'callout',
  group: 'block',
  content: FLOW,
  defining: true,
  addAttributes: () => ({ kind: { default: 'tip', parseHTML: (el) => el.getAttribute('data-callout'), renderHTML: (a) => ({ 'data-callout': a.kind as string }) } }),
  parseHTML: () => [{ tag: 'aside[data-callout]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['aside', { ...HTMLAttributes, class: `callout callout-${node.attrs.kind as string}` }, 0],
});

/* Объединённых ячеек и ширины столбцов в уроке нет. */
const plainCell = () => ({
  colspan: { default: 1, parseHTML: () => 1, renderHTML: () => ({}) },
  rowspan: { default: 1, parseHTML: () => 1, renderHTML: () => ({}) },
  colwidth: { default: null, parseHTML: () => null, renderHTML: () => ({}) },
});

export const extensions = [
  StarterKit.configure({
    blockquote: false, horizontalRule: false, strike: false, underline: false, codeBlock: false, listItem: false, heading: { levels: [2, 3] },
    link: { openOnClick: false, defaultProtocol: 'https', isAllowedUri: (url) => goodLink(url), HTMLAttributes: { rel: null, target: null } },
  }),
  ListItem.extend({ content: 'paragraph (paragraph | bulletList | orderedList | codeBlock)*' }),
  CodeBlockLowlight.configure({ lowlight, defaultLanguage: 'plaintext' }),
  Callout,
  // стиль ширины таблицы, который добавляет сам редактор, запрещён правилами безопасности страницы (CSP) и не нужен
  Table.extend({ addNodeView: () => null, renderHTML: () => ['table', ['tbody', 0]] }),
  TableRow,
  TableCell.extend({ content: FLOW, addAttributes: plainCell }),
  TableHeader.extend({ content: FLOW, addAttributes: plainCell }),
  Placeholder.configure({ placeholder: 'Пиши здесь' }),
];
