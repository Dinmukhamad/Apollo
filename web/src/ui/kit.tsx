import { useEffect, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from 'react';
import { Icon } from './icons';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  kind?: 'primary' | 'secondary';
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
