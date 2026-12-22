import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, call, type Profile } from '../api/client';
import { passwordProblem } from '../lib/rules';
import { setTheme, useTheme, type Theme } from '../lib/theme';
import { useSession } from '../session';
import { Button, Confirm, Field, focusFirst, Status, useTitle } from '../ui/kit';

const ROLES = { student: 'Ученик', teacher: 'Преподаватель', admin: 'Администратор' } as const;
const THEMES: [Theme, string][] = [['system', 'Как в системе'], ['light', 'Светлая'], ['dark', 'Тёмная']];

function zones(current: string) {
  const all = new Set([...Intl.supportedValuesOf('timeZone'), current]);
  return [...all].sort();
}

export function ProfilePage({ user }: { user: Profile }) {
  const { signOut } = useSession();
  const [leaving, setLeaving] = useState(false);
  useTitle('Профиль');
  const since = new Intl.DateTimeFormat('ru', { dateStyle: 'long' }).format(new Date(user.created_at));
  return (
    <div className="page">
      <h1>{user.name || user.login}</h1>
      <dl className="facts">
        <div><dt>Логин</dt><dd translate="no">{user.login}</dd></div>
        <div><dt>Роль</dt><dd>{ROLES[user.role]}</dd></div>
        <div><dt>В Apollo с</dt><dd>{since}</dd></div>
      </dl>
      {user.role !== 'student' && (
        <section className="section"><h2>Преподавание</h2><div>
          <p>Твои курсы: черновики, публикация, число учеников.</p>
          <Link className="btn btn-secondary" to="/teach">Мои курсы</Link>
        </div></section>
      )}
      <AboutForm user={user} />
      <ThemeChoice />
      <PasswordForm login={user.login} />
      <section className="section"><h2>Выход</h2><div>
        <p>На других устройствах вход сохранится.</p>
        <Button busy={leaving} onClick={() => { setLeaving(true); void signOut(); }}>Выйти</Button>
      </div></section>
      <MyData user={user} />
    </div>
  );
}

function AboutForm({ user }: { user: Profile }) {
  const { setUser } = useSession();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const data = new FormData(e.currentTarget);
    setBusy(true);
    setResult(null);
    const r = await call(api.PATCH('/api/v1/me', { body: { name: String(data.get('name')), timezone: String(data.get('timezone')) } }));
    setBusy(false);
    setResult(r.data ? { ok: true, text: 'Сохранено.' } : { ok: false, text: r.error });
    if (r.data) setUser(r.data);
  }
  return (
    <section className="section"><h2>О себе</h2>
      <form noValidate onSubmit={save} onChange={() => setResult(null)}>
        <Field label="Имя" name="name" autoComplete="name" maxLength={60} defaultValue={user.name} hint="Его видят преподаватели твоих курсов." />
        <div className="field">
          <div className="field-top"><label htmlFor="tz">Часовой пояс</label></div>
          <select id="tz" name="timezone" defaultValue={user.timezone} aria-describedby="tz-note">
            {zones(user.timezone).map((z) => <option key={z} value={z}>{z.replaceAll('_', ' ')}</option>)}
          </select>
          <p className="note" id="tz-note">По нему считается, когда начинается новый день.</p>
        </div>
        <Status tone={result?.ok ? 'ok' : 'bad'}>{result?.text}</Status>
        <Button type="submit" busy={busy}>Сохранить</Button>
      </form>
    </section>
  );
}

function ThemeChoice() {
  const theme = useTheme();
  return (
    <section className="section"><h2 id="theme-title">Тема</h2>
      <div className="segments" role="radiogroup" aria-labelledby="theme-title">
        {THEMES.map(([value, label]) => (
          <label key={value}><input type="radio" name="theme" value={value} checked={theme === value} onChange={() => setTheme(value)} /><span>{label}</span></label>
        ))}
      </div>
    </section>
  );
}

function PasswordForm({ login }: { login: string }) {
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string | null>>({});
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const v = Object.fromEntries(new FormData(form)) as Record<string, string>;
    const found: Record<string, string | null> = {
      old: v.old ? null : 'Введи текущий пароль.',
      new: passwordProblem(v.new ?? ''),
      new2: v.new === v.new2 ? null : 'Пароли не совпадают.',
    };
    setErrors(found);
    setResult(null);
    const bad = Object.keys(found).filter((k) => found[k]);
    if (bad.length) return focusFirst(form, bad);
    setBusy(true);
    const r = await call(api.POST('/api/auth/password', { body: { old: v.old!, new: v.new! } }));
    setBusy(false);
    setResult(r.data ? { ok: true, text: 'Пароль изменён. На других устройствах нужно войти заново.' } : { ok: false, text: r.error });
    if (r.data) form.reset();
  }
  return (
    <section className="section"><h2>Пароль</h2>
      <form noValidate onSubmit={save}>
        <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
        <Field label="Текущий пароль" name="old" type="password" autoComplete="current-password" maxLength={200} error={errors.old} />
        <Field label="Новый пароль" name="new" type="password" autoComplete="new-password" maxLength={200} error={errors.new} hint="Не короче 10 символов." />
        <Field label="Новый пароль ещё раз" name="new2" type="password" autoComplete="new-password" maxLength={200} error={errors.new2} />
        <Status tone={result?.ok ? 'ok' : 'bad'}>{result?.text}</Status>
        <Button type="submit" busy={busy}>Сменить пароль</Button>
      </form>
    </section>
  );
}

function MyData({ user }: { user: Profile }) {
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [deleting, setDeleting] = useState(false);
  async function download() {
    setBusy(true);
    setFailure('');
    const r = await call(api.GET('/api/v1/me/export', { parseAs: 'blob' }));
    setBusy(false);
    if (!r.data) return setFailure(r.error);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(r.data as Blob);
    link.download = `apollo-${user.login}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
  return (
    <>
      <section className="section"><h2>Мои данные</h2><div>
        <p>Один файл: профиль, курсы и пройденные уроки{user.role !== 'student' && ', тексты твоих курсов'}{user.legacy && ', записи прежнего сайта, кроме самих книг и голосовых'}.</p>
        <Button busy={busy} onClick={() => void download()}>Скачать данные</Button>
        <Status tone="bad">{failure}</Status>
      </div></section>
      <section className="section"><h2>Удаление аккаунта</h2><div>
        <p>Аккаунт и весь прогресс исчезнут навсегда.</p>
        <Button onClick={() => setDeleting(true)}>Удалить аккаунт</Button>
      </div></section>
      {deleting && <DeleteAccount user={user} onClose={() => setDeleting(false)} />}
    </>
  );
}

function DeleteAccount({ user, onClose }: { user: Profile; onClose: () => void }) {
  const { accountDeleted } = useSession();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');
  async function remove() {
    if (busy) return;
    setFailure('');
    if (!password) return setError('Введи пароль.');
    setError('');
    setBusy(true);
    const r = await call(api.POST('/api/v1/me/delete', { body: { password } }));
    setBusy(false);
    if (r.data) accountDeleted();
    else if (r.status === 401) setError(r.error);
    else setFailure(r.error);
  }
  return (
    <Confirm title="Удалить аккаунт?" action="Удалить навсегда" busy={busy} onConfirm={() => void remove()} onClose={onClose}>
      <p>Вернуть его нельзя. Исчезнут имя, логин, записи на курсы и прогресс{user.role !== 'student' && ', неопубликованные курсы'}{user.legacy && ', а также записи и библиотека прежнего сайта'}.</p>
      <form noValidate onSubmit={(e) => { e.preventDefault(); void remove(); }}>
        <input type="text" name="username" autoComplete="username" value={user.login} readOnly hidden />
        <Field label="Твой пароль" name="password" type="password" autoComplete="current-password" maxLength={200} value={password} onChange={(e) => setPassword(e.target.value)} error={error} />
      </form>
      <Status tone="bad">{failure}</Status>
    </Confirm>
  );
}
