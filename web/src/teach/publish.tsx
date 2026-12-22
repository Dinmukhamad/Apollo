import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, call } from '../api/client';
import { plural, when } from '../lesson/labels';
import { useSession } from '../session';
import { Button, Confirm, Loading, Status, useLoad, useTitle } from '../ui/kit';
import { flushAll } from './autosave';
import { useTeach } from './context';

export default function PublishPage() {
  const { course, setCourse, notify } = useTeach();
  const { state: session } = useSession();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const [deleting, setDeleting] = useState(false);
  const { id } = course;
  useTitle(course.title);

  const current = useRef(course);
  useEffect(() => { current.current = course; });
  const { data, error, reload } = useLoad(useCallback(async () => {
    const path = { params: { path: { course_id: id } } };
    await flushAll();
    const before = current.current;
    const [fresh, check, versions] = await Promise.all([
      call(api.GET('/api/v1/teach/courses/{course_id}', path)), call(api.GET('/api/v1/teach/courses/{course_id}/check', path)),
      call(api.GET('/api/v1/teach/courses/{course_id}/versions', path)),
    ]);
    if (!fresh.data) return fresh;
    if (!check.data) return check;
    if (!versions.data) return versions;
    setCourse((c) => (c === before ? fresh.data : c)); // пока шёл ответ, структуру могли поменять: старая её не затрёт
    return { data: { problems: check.data.problems, versions: versions.data.versions } };
  }, [id, setCourse]));

  async function act(action: 'publish' | 'hide' | 'show', done: string) {
    setBusy(true);
    setFailure('');
    const saved = await flushAll();
    const r = saved
      ? await call(api.POST(`/api/v1/teach/courses/{course_id}/${action}`, { params: { path: { course_id: id } } }))
      : { data: undefined, error: 'Последние правки ещё не сохранены. Проверь интернет и попробуй снова.' };
    setBusy(false);
    if (!r.data) { setFailure(r.error); return reload(); }
    setCourse(r.data);
    notify(done);
    reload();
  }
  async function remove() {
    setBusy(true);
    const r = await call(api.DELETE('/api/v1/teach/courses/{course_id}', { params: { path: { course_id: id } } }));
    setBusy(false);
    setDeleting(false);
    if (r.data) await navigate('/teach', { replace: true });
    else setFailure(r.error);
  }

  const { status, version, changed } = course;
  const state = status === 'removed' ? 'Курс снят администратором. Ученикам он закрыт, их прогресс сохранён.'
    : status === 'hidden' ? 'Курс скрыт: новых записей нет, а записанные ученики продолжают учиться.'
    : status === 'draft' ? 'Это черновик. Его видишь только ты.'
    : changed ? `Ученики видят версию ${version}. Твои новые правки им не видны, пока ты их не опубликуешь.`
    : `Опубликована версия ${version}. Ученики видят всё, что есть в курсе.`;
  const canPublish = status !== 'removed' && (status !== 'published' || changed);
  return (
    <div className="maker-page">
      <h1>{course.title}</h1>
      <p className="lead">{state}</p>
      <Status tone="bad">{failure}</Status>
      {!data ? <Loading error={error} retry={reload} /> : (
        <>
          {canPublish && (data.problems.length > 0 ? (
            <section className="panel"><h2>Перед публикацией: {plural(data.problems.length, 'замечание', 'замечания', 'замечаний')}</h2>
              <ul className="problems">
                {data.problems.map((p, i) => (
                  <li key={i}><Link to={p.lesson_id ? `/teach/${id}/lessons/${p.lesson_id}${p.block_id ? `#block-${p.block_id}` : ''}` : p.where === 'О курсе' ? `/teach/${id}/about` : `/teach/${id}`}>{p.where}</Link>
                    <span>{p.text}</span></li>
                ))}
              </ul>
            </section>
          ) : (
            <section className="panel"><h2>Можно публиковать</h2>
              <p>Проверь курс глазами ученика. После публикации эта версия больше не изменится, а новые правки ты опубликуешь отдельно.</p>
            </section>
          ))}
          <p className="actions">
            {canPublish && data.problems.length === 0 && (
              <Button kind="primary" busy={busy} onClick={() => act('publish', 'Курс опубликован.')}>{status === 'published' ? 'Опубликовать правки' : 'Опубликовать'}</Button>
            )}
            <Link className="btn btn-secondary" to={`/teach/${id}/view/draft`}>Посмотреть как ученик</Link>
            {status === 'published' && <Link className="btn btn-secondary" to={`/courses/${course.slug}`}>Страница в каталоге</Link>}
          </p>
          {session.status === 'user' && !session.user.name && <p className="note">Ученики видят имя автора, а у тебя его пока нет. <Link to="/profile">Добавить имя</Link></p>}
          {data.versions.length > 0 && (
            <section className="section"><h2>Версии</h2>
              <ul className="versions">
                {data.versions.map((v) => (
                  <li key={v.number}><Link to={`/teach/${id}/view/${v.number}`}>Версия {v.number}</Link>
                    <span>{when(v.created_at)}, {plural(v.lessons, 'урок', 'урока', 'уроков')}{v.number === version && '. Её видят ученики'}</span></li>
                ))}
              </ul>
            </section>
          )}
          {status === 'published' && (
            <section className="section"><h2>Скрыть курс</h2><div><p>Новые ученики его не увидят. Записанные продолжат учиться, прогресс сохранится.</p>
              <Button busy={busy} onClick={() => act('hide', 'Курс скрыт.')}>Скрыть</Button></div></section>
          )}
          {status === 'hidden' && (
            <section className="section"><h2>Показать курс</h2><div><p>Снова появится версия {version}. Неопубликованные правки останутся в черновике.</p>
              <Button busy={busy} onClick={() => act('show', 'Курс снова виден.')}>Показать</Button></div></section>
          )}
          {version === null && (
            <section className="section"><h2>Удалить курс</h2><div><p>Пока курс не опубликован, его можно удалить вместе со всеми уроками.</p>
              <Button onClick={() => setDeleting(true)}>Удалить курс</Button></div></section>
          )}
        </>
      )}
      {deleting && (
        <Confirm title={`Удалить «${course.title}»?`} action="Удалить курс" busy={busy} onConfirm={remove} onClose={() => setDeleting(false)}>
          <p>Курс, все его уроки и файлы исчезнут. Вернуть их нельзя.</p>
        </Confirm>
      )}
    </div>
  );
}
