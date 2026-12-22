import { useCallback, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import type { Result } from '../api/client';
import { Icon } from './icons';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: 'primary' | 'secondary' | 'danger';
  busy?: boolean;
}
/** Пока идёт запрос, кнопка остаётся в фокусе, но второе нажатие ничего не отправляет. */
export function Button({ kind = 'secondary', busy = false, type = 'button', className = '', onClick, children, ...rest }: ButtonProps) {
  return (
    <button {...rest} type={type} className={`btn btn-${kind} ${className}`} aria-disabled={busy || undefined}
      onClick={busy ? (e) => e.preventDefault() : onClick}>
      {busy && <span className="spinner" aria-hidden="true" />}{children}
    </button>
  );
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  name: string;
  hint?: string;
  error?: string | null;
  aside?: ReactNode;
}
export function Field({ label, hint, error, aside, type = 'text', ...input }: FieldProps) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const note = error || hint;
  const secret = type === 'password';
  return (
    <div className="field">
      <div className="field-top"><label htmlFor={id}>{label}</label>{aside}</div>
      <div className="field-box">
        <input {...input} id={id} type={secret && shown ? 'text' : type} aria-invalid={error ? true : undefined}
          aria-describedby={note ? `${id}-note` : undefined} />
        {secret && (
          <button type="button" className="field-eye" aria-label={`Показать: ${label.toLowerCase()}`} aria-pressed={shown} onClick={() => setShown(!shown)}>
            <Icon name={shown ? 'eyeOff' : 'eye'} />
          </button>
        )}
      </div>
      {note && <p id={`${id}-note`} className={error ? 'note note-bad' : 'note'}>{note}</p>}
    </div>
  );
}

interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> { label: string; hint?: string }
export function TextArea({ label, hint, rows = 3, ...rest }: TextAreaProps) {
  const id = useId();
  return (
    <div className="field">
      <div className="field-top"><label htmlFor={id}>{label}</label></div>
      <textarea {...rest} rows={rows} id={id} aria-describedby={hint ? `${id}-note` : undefined} />
      {hint && <p id={`${id}-note`} className="note">{hint}</p>}
    </div>
  );
}

export function Select<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Record<T, string>; onChange: (value: T) => void }) {
  const id = useId();
  return (
    <div className="field">
      <div className="field-top"><label htmlFor={id}>{label}</label></div>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {Object.entries<string>(options).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </div>
  );
}

/** Кнопка-значок. Название обязательно: его читает экранный диктор и показывает подсказка. */
export function IconButton({ icon, label, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: Parameters<typeof Icon>[0]['name']; label: string }) {
  return <button type="button" {...rest} className={`icon-btn ${className}`} aria-label={label} title={label}><Icon name={icon} /></button>;
}

/** Вопрос перед необратимым действием. */
export function Confirm({ title, action, busy, onConfirm, onClose, children }: {
  title: string; action: string; busy?: boolean; onConfirm: () => void; onClose: () => void; children: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => { dialog.current?.showModal(); }, []);
  return (
    <dialog ref={dialog} className="dialog" aria-labelledby={id} onClose={onClose}>
      <h2 id={id}>{title}</h2>
      {children}
      <p className="actions"><Button onClick={() => dialog.current?.close()}>Отмена</Button><Button kind="danger" busy={busy} onClick={onConfirm}>{action}</Button></p>
    </dialog>
  );
}

/** Данные с сервера для страницы. load пересоздаётся, когда меняется адрес: тогда данные берутся заново.
    keep — пока идёт новый ответ, показывать прежний. */
export function useLoad<T>(load: () => Promise<Result<T>>, keep = false) {
  const [result, setResult] = useState<{ load: unknown; value: Result<T> } | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let current = true;
    void load().then((value) => { if (current) setResult({ load, value }); });
    return () => { current = false; };
  }, [load, round]);
  const fresh = result?.load === load;
  const value = fresh || keep ? result?.value : null;
  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { data: value?.data, error: value?.error, status: value && 'status' in value ? value.status : undefined, busy: !fresh, reload };
}

/** Пока данных нет: загрузка или ошибка с повтором. */
export function Loading({ error, retry }: { error?: string; retry?: () => void }) {
  const slow = useSlow(!error);
  if (!error) return <div className="page"><Status tone="info">{slow ?? 'Загружаю…'}</Status></div>;
  return <div className="page"><Status tone="bad">{error}</Status>{retry && <p className="actions"><Button onClick={retry}>Попробовать ещё раз</Button></p>}</div>;
}

/** Сообщение, которое появляется после действия. Контейнер есть всегда: иначе экранный диктор его не прочтёт. */
export function Status({ tone, children }: { tone: 'bad' | 'ok' | 'info'; children?: ReactNode }) {
  return <div role={tone === 'bad' ? 'alert' : 'status'}>{children ? <p className={`message message-${tone}`}>{children}</p> : null}</div>;
}

/** Бесплатный сервер засыпает: если ответа долго нет, человек должен знать почему. */
export function useSlow(busy: boolean) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) return;
    const timer = setTimeout(() => setSlow(true), 1500);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [busy]);
  return slow ? 'Сервер просыпается. Это может занять до минуты…' : undefined;
}

export function useTitle(title: string) {
  useEffect(() => { document.title = title === 'Apollo' ? title : `${title} · Apollo`; }, [title]);
}

/** При ошибке ставит курсор в первое неверное поле. */
export function focusFirst(form: HTMLFormElement, names: string[]) {
  const first = [...form.elements].find((el): el is HTMLInputElement => el instanceof HTMLInputElement && names.includes(el.name));
  first?.focus();
}
