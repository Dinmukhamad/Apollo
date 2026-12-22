import { useCallback, useEffect, useMemo } from 'react';
import { Link, Navigate, Outlet, useNavigate, useOutletContext, useParams } from 'react-router';
import { api, call, fileUrl, type LearnCourse } from '../api/client';
import { keepImages } from '../api/keep';
import { LessonView } from '../lesson/blocks';
import { plural } from '../lesson/labels';
import { Icon, Peak } from '../ui/icons';
import { Button, Loading, Status, useLoad, useTitle } from '../ui/kit';
import { continueAt, lessonsOf } from './order';
import { complete, useProgress } from './progress';
import { Way } from './way';

interface Study { course: LearnCourse; done: ReadonlySet<string> }
const useStudy = () => useOutletContext<Study>();

/** Курс записанного ученика: карта и уроки берут программу и прогресс отсюда. */
export default function StudyLayout() {
  const { course: slug = '' } = useParams();
  return <Loaded key={slug} slug={slug} />;
}

function Loaded({ slug }: { slug: string }) {
  const onMap = !useParams().lesson;
  // onMap: на карте программа и прогресс всегда свежие, а между уроками лишних запросов нет
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { data, error, status, reload } = useLoad(useCallback(() => call(api.GET('/api/v1/learn/{slug}', { params: { path: { slug } } })), [slug, onMap]), true);
  const { done: here, pending } = useProgress();
  const study = useMemo<Study | null>(() => data && {
    course: data, done: new Set(lessonsOf(data).filter((l) => l.done || here.has(l.id)).map((l) => l.id)),
  } || null, [data, here]);
  if (status === 403) return <Navigate to={`/courses/${slug}`} replace />;
  if (!study) return <Loading error={error} retry={reload} />;
  return (
    <>
      <Outlet context={study} />
      <Unsent count={pending.length} />
    </>
  );
}

/** Прогресс уже на устройстве, но сервер о нём пока не знает. Пока отправка идёт как обычно, об этом не говорим. */
function Unsent({ count }: { count: number }) {
  return <div className="unsent"><Status tone="info">{count > 0 && 'Прогресс сохранён на этом устройстве. Отправлю, когда сервер ответит.'}</Status></div>;
}

export function CourseMap() {
  const { course, done } = useStudy();
  const next = continueAt(course, done);
  const total = lessonsOf(course).length;
  useTitle(course.title);
  return (
    <div className="page map">
      <header className="map-head">
        <h1>{course.title}</h1>
        {next ? (
          <>
            <div className="stack">
              <Way done={done.size} total={total} label="Прогресс курса" />
              <p className="note">{done.size ? `Пройдено ${done.size} из ${plural(total, 'урока', 'уроков', 'уроков')}` : plural(total, 'урок', 'урока', 'уроков')}</p>
            </div>
            <p className="actions">
              <Link className="btn btn-primary" to={`/learn/${course.slug}/${next.id}`}>{done.size ? 'Продолжить' : 'Начать'} <span className="sr-only">урок «{next.title}»</span></Link>
              <Link className="btn btn-secondary" to={`/courses/${course.slug}`}>О курсе</Link>
            </p>
          </>
        ) : <Finished course={course} />}
      </header>
      <ol className="trail">
        {course.modules.map((m) => (
          <li key={m.id}><h2>{m.title}</h2>
            <ol>
              {m.lessons.map((l) => {
                const state = done.has(l.id) ? 'done' : l.id === next?.id ? 'now' : 'ahead';
                return (
                  <li key={l.id} className={`step step-${state}`}>
                    <Link to={`/learn/${course.slug}/${l.id}`} aria-current={state === 'now' ? 'step' : undefined}>
                      <span className="step-mark" aria-hidden="true">{state === 'done' && <Icon name="check" />}</span>{l.title}
                      {state === 'done' && <> <span className="sr-only">(пройден)</span></>}
                    </Link>
                  </li>
                );
              })}
            </ol>
          </li>
        ))}
      </ol>
    </div>
  );
}

function Finished({ course }: { course: LearnCourse }) {
  const at = new Intl.DateTimeFormat('ru', { dateStyle: 'long' }).format(course.completed_at ? new Date(course.completed_at) : new Date());
  return (
    <div className="finish">
      <Peak />
      <div><p className="finish-title">Курс пройден</p><p>Завершён {at} К любому уроку можно вернуться.</p>
        <p className="actions"><Link className="btn btn-primary" to="/catalog">Выбрать следующий курс</Link><Link className="btn btn-secondary" to={`/courses/${course.slug}`}>О курсе</Link></p></div>
    </div>
  );
}

export function StudyLesson() {
  const { course, done } = useStudy();
  const { lesson: id = '' } = useParams();
  const navigate = useNavigate();
  const { slug } = course;
  const { data, error, status, reload } = useLoad(useCallback(
    () => call(api.GET('/api/v1/learn/{slug}/lessons/{lesson_id}', { params: { path: { slug, lesson_id: id } } })), [slug, id]));
  useTitle(data?.title ?? course.title);
  useEffect(() => {
    if (data) void keepImages(Object.values(data.files).filter((f) => f.mime.startsWith('image/')).map(fileUrl));
  }, [data]);

  const all = lessonsOf(course);
  const at = all.findIndex((l) => l.id === id);
  const previous = all[at - 1], following = at >= 0 ? all[at + 1] : undefined;
  const passed = done.has(id), last = !passed && done.size === all.length - 1;
  const path = (l?: { id: string }) => `/learn/${slug}${l ? `/${l.id}` : ''}`;

  if (at < 0 || status === 404 || status === 422) {
    return (
      <section className="page"><h1>Этого урока в курсе больше нет</h1><p className="lead">Преподаватель обновил программу. Твой прогресс на месте.</p>
        <p className="actions"><Link className="btn btn-primary" to={path()}>К урокам курса</Link></p></section>
    );
  }
  return (
    <div className="page">
      <div className="lesson-top">
        <Link className="back" to={path()}><Icon name="left" />{course.title}</Link>
        <Way done={done.size} total={all.length} label="Прогресс курса" />
        <p className="note">Урок {at + 1} из {all.length}</p>
      </div>
      {!data ? <Loading error={error} retry={reload} /> : (
        <>
          <LessonView lesson={data} />
          <footer className="lesson-end">
            {passed ? <p className="done"><Icon name="check" />Урок пройден</p>
              : <Button kind="primary" onClick={() => { complete(course, id); void navigate(path(following)); }}>{last ? 'Завершить курс' : 'Завершить урок'}</Button>}
            <nav aria-label="Соседние уроки">
              {previous && <Link className="turn" to={path(previous)}><Icon name="left" /><span><small>Назад</small>{previous.title}</span></Link>}
              {following ? <Link className="turn turn-next" to={path(following)}><span><small>Дальше</small>{following.title}</span><Icon name="right" /></Link>
                : passed && <Link className="turn turn-next" to={path()}><span><small>Дальше</small>К урокам курса</span><Icon name="right" /></Link>}
            </nav>
          </footer>
        </>
      )}
    </div>
  );
}
