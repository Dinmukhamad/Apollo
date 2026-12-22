import type { CSSProperties } from 'react';

/** Путь по курсу: пройденное — сплошная линия, солнце стоит там, где ученик сейчас. */
export function Way({ done, total, label }: { done: number; total: number; label: string }) {
  const share = total ? done / total : 0;
  return (
    <div className="way" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}
      aria-valuetext={`${done} из ${total}`} style={{ '--share': share } as CSSProperties}><i /></div>
  );
}
