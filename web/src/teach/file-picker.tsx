import { useId } from 'react';
import { ACCEPT } from './upload';

/** Кнопка выбора файла. Настоящее поле остаётся доступным с клавиатуры, хотя его и не видно. */
export function FilePicker({ kind, label, progress, onPick }: { kind: 'image' | 'file'; label: string; progress: number | null; onPick: (file: File) => void }) {
  const id = useId();
  if (progress !== null) {
    return <span className="uploading"><progress value={progress} aria-label="Загрузка файла" /><span aria-hidden="true">{Math.round(progress * 100)}%</span></span>;
  }
  return (
    <span className="file-picker">
      <input id={id} type="file" accept={ACCEPT[kind]} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) onPick(file); }} />
      <label className="btn btn-secondary" htmlFor={id}>{label}</label>
    </span>
  );
}
