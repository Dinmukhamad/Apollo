import { Link } from 'react-router';
import { useSession } from '../session';
import { Peak } from '../ui/icons';
import { useTitle } from '../ui/kit';

export function HomePage() {
  const { state } = useSession();
  useTitle('Apollo');
  if (state.status !== 'user') {
    return (
      <section className="hero">
        <div>
          <h1>Большие курсы проходят маленькими шагами.</h1>
          <p className="lead">Короткий урок, задача, понятная проверка. Apollo помнит, где ты остановился, и напоминает о том, что пора повторить.</p>
          <p className="actions"><Link className="btn btn-primary" to="/register">Создать аккаунт</Link><Link className="btn btn-secondary" to="/login">Войти</Link></p>
        </div>
        <Peak />
      </section>
    );
  }
  const { user } = state;
  return (
    <section className="page">
      <h1>{user.name ? `Привет, ${user.name}` : 'Привет'}</h1>
      {user.role !== 'student' && (
        <div className="panel">
          <h2>Преподавание</h2>
          <p>Создавай курсы прямо в браузере: текст, картинки, файлы и видео. Ученики видят только то, что ты опубликовал.</p>
          <p className="actions"><Link className="btn btn-primary" to="/teach">Мои курсы</Link></p>
        </div>
      )}
      {user.legacy ? (
        <div className="panel">
          <h2>Твои курсы</h2>
          <p>Python Backend и English пока открываются на прежнем сайте. Войди там с тем же логином и паролем: прогресс на месте.</p>
          <p className="actions"><a className={user.role === 'student' ? 'btn btn-primary' : 'btn btn-secondary'} href={import.meta.env.VITE_OLD_SITE_URL}>Открыть курсы</a></p>
        </div>
      ) : user.role === 'student' && (
        <div className="panel">
          <h2>Курсов пока нет</h2>
          <p>Аккаунт готов. Когда выйдет первый курс, он появится здесь.</p>
          {!user.name && <p className="actions"><Link className="btn btn-secondary" to="/profile">Добавить имя</Link></p>}
        </div>
      )}
    </section>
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
