import { useCallback } from 'react';
import { Link } from 'react-router';
import { api, call, type Profile } from '../api/client';
import { CourseCards } from '../learn/cards';
import { MyCourseRow, useMyCourses } from '../learn/mine';
import { useSession } from '../session';
import { Peak } from '../ui/icons';
import { useLoad, useTitle } from '../ui/kit';

export function HomePage() {
  const { state } = useSession();
  useTitle('Apollo');
  if (state.status === 'user') return <Mine user={state.user} />;
  return (
    <>
      <section className="hero">
        <div>
          <h1>Большие курсы проходят маленькими шагами.</h1>
          <p className="lead">Выбери курс и занимайся по одному уроку. Apollo помнит, где ты остановился, на любом устройстве.</p>
          <p className="actions"><Link className="btn btn-primary" to="/catalog">Выбрать курс</Link><Link className="btn btn-secondary" to="/register">Создать аккаунт</Link></p>
        </div>
        <Peak />
      </section>
      <div className="page wide after-hero"><Fresh /></div>
    </>
  );
}

/** Три новых курса. Каталог недоступен — главная обходится без него. */
function Fresh({ skip = [] }: { skip?: string[] }) {
  const { data } = useLoad(useCallback(() => call(api.GET('/api/v1/catalog', { params: { query: { limit: 12 } } })), []));
  const courses = data?.courses.filter((c) => !skip.includes(c.id)).slice(0, 3);
  if (!courses?.length) return null;
  return (
    <section className="stack"><div className="shelf-head"><h2>Новые курсы</h2><Link to="/catalog">Весь каталог</Link></div><CourseCards courses={courses} level="h3" /></section>
  );
}

function Mine({ user }: { user: Profile }) {
  const { courses, error } = useMyCourses();
  const current = courses?.find((c) => c.available && c.done < c.lessons);
  return (
    <div className="page wide">
      <h1>{user.name ? `Привет, ${user.name}` : 'Привет'}</h1>
      {current && (
        <section className="stack"><div className="shelf-head"><h2>Продолжить</h2>{courses!.length > 1 && <Link to="/learn">Все мои курсы</Link>}</div><ul className="mines"><MyCourseRow course={current} level="h3" /></ul></section>
      )}
      {error && <p className="note">Не получилось загрузить твои курсы. {error}</p>}
      {courses && !current && (
        <div className="empty"><p>{courses.length ? 'Все курсы пройдены.' : 'Ты пока не записан ни на один курс.'}</p><Link className="btn btn-primary" to="/catalog">Выбрать курс</Link></div>
      )}
      {courses && <Fresh skip={courses.map((c) => c.id)} />}
      {user.legacy && (
        <section className="section"><h2>Python Backend и English</h2><div>
          <p>Эти курсы пока открываются на прежнем сайте. Войди там с тем же логином и паролем: прогресс на месте.</p>
          <a className="btn btn-secondary" href={import.meta.env.VITE_OLD_SITE_URL}>Открыть прежний сайт</a>
        </div></section>
      )}
    </div>
  );
}

export function NotFoundPage() {
  useTitle('Страница не найдена');
  return (
    <section className="page">
      <h1>Такой страницы нет</h1>
      <p className="lead">Проверь адрес или начни с главной.</p>
      <p className="actions"><Link className="btn btn-primary" to="/">На главную</Link></p>
    </section>
  );
}
