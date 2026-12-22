import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, call } from '../api/client';
import { CoursePage } from '../lesson/course';
import { useSession } from '../session';
import { Button, Loading, Status, useLoad, useTitle } from '../ui/kit';
import { refreshCopies } from './progress';

/* Гость нажал «Записаться», завёл аккаунт и вернулся: запись продолжается сама. Метка живёт только в этой вкладке. */
const WISH = 'apollo_enroll';
const wish = {
  set(slug: string) { try { sessionStorage.setItem(WISH, slug); } catch { /* нажмёт ещё раз */ } },
  take(slug: string) {
    try {
      const found = sessionStorage.getItem(WISH) === slug;
      if (found) sessionStorage.removeItem(WISH);
      return found;
    } catch { return false; }
  },
};

/** Страница курса: её видят все, в том числе без входа. */
export default function PublicCoursePage() {
  const { slug = '' } = useParams();
  const { state } = useSession();
  const navigate = useNavigate();
  const { data, error, status, reload } = useLoad(useCallback(() => call(api.GET('/api/v1/catalog/{slug}', { params: { path: { slug } } })), [slug]));
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  useTitle(data?.title ?? 'Курс');
  const user = state.status === 'user';

  const enroll = useCallback(async (id: string) => {
    setBusy(true);
    setFailure('');
    const r = await call(api.POST('/api/v1/courses/{course_id}/enroll', { params: { path: { course_id: id } } }));
    if (r.data) {
      void refreshCopies([]);
      return navigate(`/learn/${r.data.slug}`);
    }
    setBusy(false);
    setFailure(r.error);
  }, [navigate]);

  const resumed = useRef(false);
  useEffect(() => {
    if (!data || !user || resumed.current || !wish.take(slug)) return;
    resumed.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- продолжение нажатия, сделанного до входа
    if (!data.enrolled) void enroll(data.id);
  }, [data, user, slug, enroll]);

  if (!data) {
    return status === 404 ? (
      <section className="page"><h1>Такого курса нет</h1><p className="lead">Возможно, преподаватель его скрыл.</p>
        <p className="actions"><Link className="btn btn-primary" to="/catalog">Открыть каталог</Link></p></section>
    ) : <Loading error={error} retry={reload} />;
  }
  const action = data.enrolled ? <Link className="btn btn-primary" to={`/learn/${slug}`}>Продолжить</Link>
    : user ? <Button kind="primary" busy={busy} onClick={() => void enroll(data.id)}>Записаться</Button>
    : <Link className="btn btn-primary" to={`/register?next=${encodeURIComponent(`/courses/${slug}`)}`} onClick={() => wish.set(slug)}>Записаться</Link>;
  return (
    <div className="page">
      <CoursePage course={data} author={data.author} lessonPath={data.enrolled ? (id) => `/learn/${slug}/${id}` : undefined}
        action={<><div className="actions">{action}</div>{!user && <p className="note">Бесплатно. Нужен аккаунт, чтобы сохранять прогресс.</p>}<Status tone="bad">{failure}</Status></>} />
    </div>
  );
}
