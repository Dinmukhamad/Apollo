import type { ReactNode } from 'react';
import { lowlight } from './highlight';

type Tree = ReturnType<typeof lowlight.highlight>;

function paint(nodes: Tree['children'], prefix = ''): ReactNode[] {
  return nodes.map((node, i) => {
    if (node.type === 'text') return node.value;
    if (node.type !== 'element') return null;
    const names = node.properties.className;
    return <span key={prefix + i} className={Array.isArray(names) ? names.join(' ') : undefined}>{paint(node.children as Tree['children'], `${prefix}${i}.`)}</span>;
  });
}

export default function Highlighted({ code, language }: { code: string; language: string }) {
  return paint(lowlight.highlight(language || 'plaintext', code).children);
}
