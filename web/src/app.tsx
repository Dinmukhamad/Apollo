import { Component, lazy, Suspense, useEffect, useRef, type ReactNode } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useSearchParams } from 'react-router';
import type { Profile } from './api/client';
import { useOffline } from './api/keep';
import { MyLearningPage } from './learn/mine';
import { safeNext } from './lib/rules';
import { LoginPage, RecoverPage, RecoveryScreen, RegisterPage } from './pages/auth';
import { HomePage, NotFoundPage } from './pages/home';
import { InvitePage } from './pages/invite';
import { ProfilePage } from './pages/profile';
import { useSession } from './session';
import { Icon, Logo } from './ui/icons';
import { Button, Loading, Status, useSlow } from './ui/kit';

const CatalogPage = lazy(() => import('./learn/catalog'));
const PublicCoursePage = lazy(() => import('./learn/course'));
const StudyLayout = lazy(() => import('./learn/study'));
const CourseMap = lazy(() => import('./learn/study').then((m) => ({ default: m.CourseMap })));
const StudyLesson = lazy(() => import('./learn/study').then((m) => ({ default: m.StudyLesson })));
/* Конструктор и экраны администратора грузятся, только когда их открыли. */
const CoursesPage = lazy(() => import('./teach/courses'));
const CourseLayout = lazy(() => import('./teach/course'));
const PublishPage = lazy(() => import('./teach/publish'));
const AboutPage = lazy(() => import('./teach/about'));
const LessonPage = lazy(() => import('./teach/lesson'));
const PreviewPage = lazy(() => import('./teach/preview'));
const InvitesPage = lazy(() => import('./pages/invites'));

export function App() {
  const { state, recovery, confirmRecovery, reload } = useSession();
  const slow = useSlow(state.status === 'loading');
  useRouteFocus(state.status !== 'loading');

  if (recovery) return <RecoveryScreen {...recovery} onDone={confirmRecovery} />;
  if (state.status === 'loading') return <main className="wait" id="main"><Logo /><Status tone="info">{slow ?? 'Загружаю…'}</Status></main>;
  if (state.status === 'offline') {
    return (
      <main className="wait" id="main"><Logo /><Status tone="bad">{state.error}</Status><Button kind="primary" onClick={reload}>Попробовать ещё раз</Button></main>
    );
  }
  return (
    <Routes>
      <Route element={<GuestOnly />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/recover" element={<RecoverPage />} />
      </Route>
      <Route path="/invite/:code" element={<InvitePage />} />
      <Route element={<Shell />}>
        <Route index element={<HomePage />} />
        <Route path="/catalog" element={<CatalogPage />} />
        <Route path="/courses/:slug" element={<PublicCoursePage />} />
        <Route path="/learn" element={<SignedIn>{() => <MyLearningPage />}</SignedIn>} />
        <Route path="/learn/:course" element={<SignedIn>{() => <StudyLayout />}</SignedIn>}>
          <Route index element={<CourseMap />} />
          <Route path=":lesson" element={<StudyLesson />} />
        </Route>
        <Route path="/profile" element={<SignedIn>{(user) => <ProfilePage user={user} />}</SignedIn>} />
        <Route element={<RoleOnly roles={['teacher', 'admin']} />}>
          <Route path="/teach" element={<CoursesPage />} />
          <Route path="/teach/:course" element={<CourseLayout />}>
            <Route index element={<PublishPage />} />
            <Route path="about" element={<AboutPage />} />
            <Route path="lessons/:lesson" element={<LessonPage />} />
          </Route>
          <Route path="/teach/:course/view/:version" element={<PreviewPage />} />
          <Route path="/teach/:course/view/:version/:lesson" element={<PreviewPage />} />
        </Route>
        <Route element={<RoleOnly roles={['admin']} />}><Route path="/admin/invites" element={<InvitesPage />} /></Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}

function GuestOnly() {
  const { state } = useSession();
  const [params] = useSearchParams();
  return state.status === 'user' ? <Navigate to={safeNext(params.get('next'))} replace /> : <Outlet />;
}

function SignedIn({ children }: { children: (user: Profile) => ReactNode }) {
  const { state } = useSession();
  const { pathname, search } = useLocation();
  if (state.status === 'user') return children(state.user);
  return <Navigate to={`/login?next=${encodeURIComponent(pathname + search)}`} replace />;
}

/** Раздел не для этой роли выглядит как несуществующая страница. Данные всё равно защищает сервер. */
function RoleOnly({ roles }: { roles: Profile['role'][] }) {
  return <SignedIn>{(user) => (roles.includes(user.role) ? <Outlet /> : <NotFoundPage />)}</SignedIn>;
}

/* Разделы ученика: в шапке на компьютере, внизу под большим пальцем на телефоне. */
const PLACES = [
  { to: '/learn', label: 'Обучение', icon: 'learn', at: /^\/learn/ },
  { to: '/catalog', label: 'Каталог', icon: 'catalog', at: /^\/(catalog|courses)/ },
  { to: '/profile', label: 'Профиль', icon: 'user', at: /^\/profile/ },
] as const;

function Shell() {
  const { state } = useSession();
  const { pathname } = useLocation();
  const offline = useOffline();
  const user = state.status === 'user' ? state.user : null;
  const here = (at: RegExp) => (at.test(pathname) ? 'page' : undefined);
  const making = /^\/(teach|admin)/.test(pathname); // у конструктора свои сообщения о связи
  return (
    <>
      <a className="skip" href="#main">К содержанию</a>
      <header className="top">
        <Link className="brand" to="/"><Logo /><span translate="no">Apollo</span></Link>
        {user ? (
          <nav className="top-nav" aria-label="Разделы">
            <Link to="/learn" aria-current={here(PLACES[0].at)}>Обучение</Link>
            <Link to="/catalog" aria-current={here(PLACES[1].at)}>Каталог</Link>
            {user.role !== 'student' && <Link to="/teach" aria-current={here(/^\/teach/)}>Преподавание</Link>}
            <Link className="me" to="/profile" aria-label="Профиль" aria-current={here(PLACES[2].at)}><span aria-hidden="true">{[...(user.name || user.login)][0]?.toUpperCase()}</span></Link>
          </nav>
        ) : (
          <nav className="top-guest" aria-label="Разделы">
            <Link to="/catalog" aria-current={here(PLACES[1].at)}>Каталог</Link>
            <Link className="btn btn-secondary btn-small" to="/login">Войти</Link>
          </nav>
        )}
      </header>
      <div className="net" role="status">{offline && !making && <p>Нет связи с сервером. Открытые раньше уроки доступны.</p>}</div>
      <main id="main" tabIndex={-1}><Suspense fallback={<Loading />}><Outlet /></Suspense></main>
      {user && (
        <nav className="tabs" aria-label="Разделы">
          {PLACES.map((p) => <Link key={p.to} to={p.to} aria-current={here(p.at)}><Icon name={p.icon} />{p.label}</Link>)}
        </nav>
      )}
    </>
  );
}

/** Новая страница начинается сверху, а экранный диктор читает её заголовок. */
function useRouteFocus(ready: boolean) {
  const { pathname, hash } = useLocation();
  const previous = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    const moved = previous.current !== null && previous.current !== pathname;
    previous.current = pathname;
    if (!moved || hash) return; // адрес с # ведёт к своему месту на странице
    scrollTo(0, 0);
    const focus = () => {
      const heading = document.querySelector<HTMLElement>('main h1');
      if (!heading) return false;
      heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
      return true;
    };
    if (focus()) return;
    // заголовок появится вместе с данными; если человек уже начал что-то делать, фокус не отбираем
    const waiting = new MutationObserver(() => {
      if (![document.body, document.getElementById('main')].includes(document.activeElement as HTMLElement) || focus()) waiting.disconnect();
    });
    waiting.observe(document.body, { childList: true, subtree: true });
    return () => waiting.disconnect();
  }, [pathname, hash, ready]);
}

export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="wait" id="main"><Logo /><h1>Страница не открылась</h1><p>Обнови её. Если не поможет, напиши администратору, что ты делал перед ошибкой.</p>
        <Button kind="primary" onClick={() => location.reload()}>Обновить</Button></main>
    );
  }
}
