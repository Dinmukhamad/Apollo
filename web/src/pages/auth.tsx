import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router';
import { api, call } from '../api/client';
import { solvePuzzle } from '../lib/puzzle';
import { loginProblem, passwordProblem } from '../lib/rules';
import { useSession } from '../session';
import { Icon, Logo, Peak } from '../ui/icons';
import { Button, Field, focusFirst, Status, useSlow, useTitle } from '../ui/kit';

const LOGIN = { autoComplete: 'username', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, maxLength: 64 } as const;
type Errors = Record<string, string | null>;

export function AuthLayout({ title, lead, children }: { title: string; lead?: ReactNode; children: ReactNode }) {
  useTitle(title);
  return (
    <div className="auth">
      <aside className="auth-side" aria-label="Об Apollo">
        <Link className="brand" to="/"><Logo /><span translate="no">Apollo</span></Link>
        <p className="pitch">Большие курсы проходят маленькими шагами.</p>
        <Peak />
      </aside>
      <main className="auth-main" id="main">
        <div className="auth-form">
          <h1>{title}</h1>
          {lead && <p className="lead">{lead}</p>}
          {children}
        </div>
      </main>
    </div>
  );
}

/** Общая часть форм: проверка полей, запрос, ошибка, «сервер просыпается». */
function useForm(check: (v: Record<string, string>) => Errors, send: (v: Record<string, string>) => Promise<string | undefined>) {
  const [errors, setErrors] = useState<Errors>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const slow = useSlow(busy);
  const running = useRef(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (running.current) return;
    const form = e.currentTarget;
    const values = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, String(v)]));
    const found = check(values);
    setErrors(found);
    setFailure('');
    const bad = Object.keys(found).filter((k) => found[k]);
    if (bad.length) return focusFirst(form, bad);
    running.current = true;
    setBusy(true);
    const problem = await send(values);
    running.current = false;
    setBusy(false);
    if (problem) setFailure(problem);
  }
  const footer = (label: string) => (
    <>
      <Status tone="bad">{failure}</Status>
      <Button kind="primary" type="submit" busy={busy}>{label}</Button>
      <Status tone="info">{slow}</Status>
    </>
  );
  return { errors, onSubmit, footer };
}

const same = (v: Record<string, string>) => (v.password === v.password2 ? null : 'Пароли не совпадают.');

export function LoginPage() {
  const { state, signIn } = useSession();
  const { search } = useLocation();
  const form = useForm(
    (v) => ({ login: v.login?.trim() ? null : 'Введи логин.', password: v.password ? null : 'Введи пароль.' }),
    async (v) => {
      const r = await call(api.POST('/api/auth/login', { body: { login: v.login!, password: v.password! } }));
      if (!r.data) return r.error;
      await signIn(r.data.token);
      return undefined;
    },
  );
  return (
    <AuthLayout title="Вход" lead={<>Ещё нет аккаунта? <Link to={`/register${search}`}>Создать аккаунт</Link></>}>
      <Status tone="info">{state.status === 'guest' && state.notice}</Status>
      <form noValidate onSubmit={form.onSubmit}>
        <Field label="Логин" name="login" {...LOGIN} error={form.errors.login} />
        <Field label="Пароль" name="password" type="password" autoComplete="current-password" maxLength={200} error={form.errors.password}
          aside={<Link to={`/recover${search}`}>Забыли пароль?</Link>} />
        {form.footer('Войти')}
      </form>
    </AuthLayout>
  );
}

export function RegisterPage() {
  const { signIn } = useSession();
  const { search } = useLocation();
  const [params] = useSearchParams();
  const invite = params.get('invite') ?? '';
  const [open, setOpen] = useState<boolean | null>(null);
  const [failure, setFailure] = useState('');
  const [attempt, setAttempt] = useState(0);
  const slow = useSlow(open === null && !failure);

  useEffect(() => {
    let gone = false;
    void call(api.GET('/api/v1/auth/registration')).then((r) => {
      if (gone) return;
      if (r.data) setOpen(r.data.open);
      else setFailure(r.error);
    });
    return () => { gone = true; };
  }, [attempt]);

  const form = useForm(
    (v) => ({ login: loginProblem(v.login ?? ''), password: passwordProblem(v.password ?? ''), password2: same(v) }),
    async (v) => {
      const info = await call(api.GET('/api/v1/auth/registration'));
      if (!info.data) return info.error;
      const answer = await solvePuzzle(info.data.challenge, info.data.bits);
      const r = await call(api.POST('/api/v1/auth/register', {
        body: {
          login: v.login!, password: v.password!, name: v.name ?? '', invite, challenge: info.data.challenge, answer,
          timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        },
      }));
      if (!r.data) return r.error;
      await signIn(r.data.token, { code: r.data.recovery, title: `Аккаунт ${r.data.login} создан` });
      return undefined;
    },
  );
  const toLogin = <>Уже есть аккаунт? <Link to={`/login${search}`}>Войти</Link></>;

  if (open === null) {
    return (
      <AuthLayout title="Новый аккаунт" lead={toLogin}>
        {failure
          ? <><Status tone="bad">{failure}</Status><Button onClick={() => { setFailure(''); setAttempt(attempt + 1); }}>Попробовать ещё раз</Button></>
          : <Status tone="info">{slow ?? 'Загружаю…'}</Status>}
      </AuthLayout>
    );
  }
  if (!open && !invite) {
    return (
      <AuthLayout title="Регистрация закрыта" lead={toLogin}>
        <p>Пока аккаунт можно создать только по приглашению. Если тебя пригласили преподавать, открой ссылку, которую прислал администратор.</p>
      </AuthLayout>
    );
  }
  return (
    <AuthLayout title={invite ? 'Аккаунт преподавателя' : 'Новый аккаунт'} lead={toLogin}>
      <form noValidate onSubmit={form.onSubmit}>
        <Field label="Имя" name="name" autoComplete="name" maxLength={60} hint="Его увидят преподаватели. Можно заполнить позже." />
        <Field label="Логин" name="login" {...LOGIN} error={form.errors.login} hint="Латинские буквы и цифры, от 3 символов." />
        <Field label="Пароль" name="password" type="password" autoComplete="new-password" maxLength={200} error={form.errors.password} hint="Не короче 10 символов." />
        <Field label="Пароль ещё раз" name="password2" type="password" autoComplete="new-password" maxLength={200} error={form.errors.password2} />
        {form.footer('Создать аккаунт')}
      </form>
    </AuthLayout>
  );
}

export function RecoverPage() {
  const { signIn } = useSession();
  const { search } = useLocation();
  const form = useForm(
    (v) => ({
      login: v.login?.trim() ? null : 'Введи логин.',
      recovery: v.recovery?.trim() ? null : 'Введи код восстановления.',
      password: passwordProblem(v.password ?? ''),
      password2: same(v),
    }),
    async (v) => {
      const r = await call(api.POST('/api/auth/recover', { body: { login: v.login!, recovery: v.recovery!, password: v.password! } }));
      if (!r.data) return r.error;
      await signIn(r.data.token, { code: r.data.recovery, title: 'Пароль изменён' });
      return undefined;
    },
  );
  return (
    <AuthLayout title="Новый пароль" lead="Понадобится код восстановления, который сайт показал при регистрации.">
      <form noValidate onSubmit={form.onSubmit}>
        <Field label="Логин" name="login" {...LOGIN} error={form.errors.login} />
        <Field label="Код восстановления" name="recovery" autoComplete="off" autoCapitalize="characters" autoCorrect="off" spellCheck={false} maxLength={64}
          className="code-input" error={form.errors.recovery} hint="Четыре группы по пять букв и цифр. Если код потерян, новый выдаст администратор." />
        <Field label="Новый пароль" name="password" type="password" autoComplete="new-password" maxLength={200} error={form.errors.password} hint="Не короче 10 символов." />
        <Field label="Новый пароль ещё раз" name="password2" type="password" autoComplete="new-password" maxLength={200} error={form.errors.password2} />
        {form.footer('Сменить пароль и войти')}
      </form>
      <p><Link className="back" to={`/login${search}`}><Icon name="left" />Ко входу</Link></p>
    </AuthLayout>
  );
}

export function RecoveryScreen({ code, title, onDone }: { code: string; title: string; onDone: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState('');
  const [missed, setMissed] = useState(false);
  const heading = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    heading.current?.focus();
    scrollTo(0, 0);
    const warn = (e: BeforeUnloadEvent) => e.preventDefault(); // код показывается один раз
    addEventListener('beforeunload', warn);
    return () => removeEventListener('beforeunload', warn);
  }, []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied('Код скопирован.');
    } catch {
      setCopied('Не получилось скопировать. Выдели код и скопируй вручную.');
    }
  }
  return (
    <AuthLayout title="Сохрани код восстановления">
      <p className="done" ref={heading} tabIndex={-1}><Icon name="check" />{title}</p>
      <p>Apollo не отправляет письма. Если забудешь пароль, войти поможет только этот код. Второй раз он не покажется.</p>
      <div className="code"><output translate="no">{code}</output><Button onClick={copy}><Icon name="copy" />Скопировать</Button></div>
      <Status tone="info">{copied}</Status>
      <label className="check"><input type="checkbox" checked={saved} onChange={(e) => { setSaved(e.target.checked); setMissed(false); }} />Код сохранён</label>
      <Status tone="bad">{missed && 'Сначала сохрани код и отметь это.'}</Status>
      <Button kind="primary" onClick={() => (saved ? onDone() : setMissed(true))}>Продолжить</Button>
    </AuthLayout>
  );
}
