import { useCallback } from 'react';
import { Link } from 'react-router';
import { api, call, type MyCourse } from '../api/client';
import { plural } from '../lesson/labels';
import { Loading, useLoad, useTitle } from '../ui/kit';
import { Cover } from './cards';
import { useProgress } from './progress';
import { Way } from './way';

/** Мои курсы с учётом того, что пройдено на этом устройстве и ещё не дошло до сервера. */
export function useMyCourses() {
  const { pending, counts } = useProgress();
  const settled = pending.length === 0;
  // settled: отложенное дошло до сервера, и он знает следующий урок
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { data, error, reload } = useLoad(useCallback(() => call(api.GET('/api/v1/me/courses')), [settled]), true);
  const courses = data?.courses.map((c) => {
    const waiting = pending.filter((p) => p.course === c.id);
    return { ...c, done: Math.min(c.lessons, Math.max(c.done, counts.get(c.id) ?? 0) + waiting.length), next: waiting.some((p) => p.lesson === c.next?.id) ? null : c.next };
  });
  return { courses, error, reload };
}

export const resumePath = (c: MyCourse) => `/learn/${c.slug}${c.next ? `/${c.next.id}` : ''}`;

export function MyCourseRow({ course: c, level = 'h2' }: { course: MyCourse; level?: 'h2' | 'h3' }) {
  const Title = level, finished = c.done === c.lessons;
  return (
    <li className="mine">
      <Cover file={c.cover} />
      <div>
        <Title>{c.available ? <Link to={`/learn/${c.slug}`}>{c.title}</Link> : c.title}</Title>
        {!finished && <Way done={c.done} total={c.lessons} label={`Прогресс: ${c.title}`} />}
        <p className="note">{!c.available ? 'Курс снят с публикации. Пройденное сохранилось.'
          : finished ? `Пройдено: ${plural(c.lessons, 'урок', 'урока', 'уроков')}`
          : c.completed_at ? `Появились новые уроки: ${c.lessons - c.done}` : `${c.done} из ${plural(c.lessons, 'урока', 'уроков', 'уроков')}`}</p>
      </div>
      {c.available && !finished && (
        <Link className="btn btn-primary" to={resumePath(c)}>{c.done ? 'Продолжить' : 'Начать'} <span className="sr-only">{c.next ? `урок «${c.next.title}»` : `курс «${c.title}»`}</span></Link>
      )}
    </li>
  );
}

export function MyLearningPage() {
  const { courses, error, reload } = useMyCourses();
  useTitle('Моё обучение');
  if (!courses) return <Loading error={error} retry={reload} />;
  const finished = courses.filter((c) => c.done === c.lessons), current = courses.filter((c) => c.done !== c.lessons);
  return (
    <div className="page">
      <h1>Моё обучение</h1>
      {!courses.length && (
        <div className="empty"><p>Здесь появятся курсы, на которые ты запишешься.</p><Link className="btn btn-primary" to="/catalog">Выбрать курс</Link></div>
      )}
      {current.length > 0 && <ul className="mines">{current.map((c) => <MyCourseRow key={c.id} course={c} />)}</ul>}
      {courses.length > 0 && !current.length && <p className="lead">Все курсы пройдены. <Link to="/catalog">Выбрать следующий</Link></p>}
      {finished.length > 0 && <section className="stack"><h2>Законченные</h2><ul className="mines">{finished.map((c) => <MyCourseRow key={c.id} course={c} level="h3" />)}</ul></section>}
    </div>
  );
}
