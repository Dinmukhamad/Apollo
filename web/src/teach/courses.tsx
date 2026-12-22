import { useCallback, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, call } from '../api/client';
import { plural, when } from '../lesson/labels';
import { useSession } from '../session';
import { Button, Field, Loading, Status, useLoad, useTitle } from '../ui/kit';

const STATUS = { draft: 'Черновик', published: 'Опубликован', hidden: 'Скрыт', removed: 'Снят администратором' } as const;

export default function CoursesPage() {
  const { state } = useSession();
  const { data, error, reload } = useLoad(useCallback(() => call(api.GET('/api/v1/teach/courses')), []));
  useTitle('Мои курсы');
  if (!data) return <Loading error={error} retry={reload} />;
  return (
    <div className="page">
      <h1>Мои курсы</h1>
      {data.courses.length > 0 && (
        <ul className="cards">
          {data.courses.map((c) => (
            <li key={c.id}><Link className="card" to={`/teach/${c.id}`}>
              <b>{c.title}</b>
              <span>{STATUS[c.status]}{c.changed && ', есть неопубликованные правки'}</span>
              <small>{plural(c.lessons, 'урок', 'урока', 'уроков')}{c.published_at && `, ${plural(c.students, 'ученик', 'ученика', 'учеников')}`}, изменён {when(c.changed_at)}</small>
            </Link></li>
          ))}
        </ul>
      )}
      <NewCourse first={data.courses.length === 0} />
      {state.status === 'user' && state.user.role === 'admin' && (
        <section className="section"><h2>Преподаватели</h2><div>
          <p>Чтобы человек мог создавать курсы, отправь ему ссылку-приглашение.</p>
          <Link className="btn btn-secondary" to="/admin/invites">Приглашения</Link>
        </div></section>
      )}
    </div>
  );
}

function NewCourse({ first }: { first: boolean }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failure, setFailure] = useState('');
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const input = e.currentTarget.elements.namedItem('title') as HTMLInputElement;
    setFailure('');
    if (!input.value.trim()) { setError('Введи название курса.'); return input.focus(); }
    setError('');
    setBusy(true);
    const r = await call(api.POST('/api/v1/teach/courses', { body: { title: input.value } }));
    setBusy(false);
    if (r.data) await navigate(`/teach/${r.data.id}`);
    else setFailure(r.error);
  }
  return (
    <section className="panel"><h2>{first ? 'Создай первый курс' : 'Новый курс'}</h2>
      {first && <p>Курс состоит из модулей, а модуль — из уроков. Пока ты его не опубликуешь, он виден только тебе.</p>}
      <form noValidate onSubmit={create}>
        <Field label="Название курса" name="title" maxLength={150} error={error} hint="Его можно поменять в любой момент." autoComplete="off" />
        <Status tone="bad">{failure}</Status>
        <Button type="submit" kind="primary" busy={busy}>Создать курс</Button>
      </form>
    </section>
  );
}
