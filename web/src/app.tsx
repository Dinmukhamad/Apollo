import { Component, useEffect, useRef, type ReactNode } from 'react';
import { Link, Navigate, Outlet, Route, Routes, useLocation, useSearchParams } from 'react-router';
import type { Profile } from './api/client';
import { safeNext } from './lib/rules';
import { LoginPage, RecoverPage, RecoveryScreen, RegisterPage } from './pages/auth';
import { HomePage, NotFoundPage } from './pages/home';
import { InvitePage } from './pages/invite';
import { ProfilePage } from './pages/profile';
import { useSession } from './session';
import { Logo } from './ui/icons';
import { Button, Status, useSlow } from './ui/kit';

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
        <Route path="/profile" element={<SignedIn>{(user) => <ProfilePage user={user} />}</SignedIn>} />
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

function Shell() {
  const { state } = useSession();
  const user = state.status === 'user' ? state.user : null;
  return (
    <>
      <a className="skip" href="#main">К содержанию</a>
      <header className="top">
        <Link className="brand" to="/"><Logo /><span translate="no">Apollo</span></Link>
        {user
          ? <Link className="me" to="/profile" aria-label="Профиль"><span aria-hidden="true">{[...(user.name || user.login)][0]?.toUpperCase()}</span></Link>
          : <Link className="btn btn-secondary btn-small" to="/login">Войти</Link>}
      </header>
      <main id="main" tabIndex={-1}><Outlet /></main>
    </>
  );
}

/** Новая страница начинается сверху, а экранный диктор читает её заголовок. */
function useRouteFocus(ready: boolean) {
  const { pathname } = useLocation();
  const previous = useRef<string | null>(null);
  useEffect(() => {
    if (!ready) return;
    const moved = previous.current !== null && previous.current !== pathname;
    previous.current = pathname;
    if (!moved) return;
    scrollTo(0, 0);
    const heading = document.querySelector<HTMLElement>('main h1');
    if (heading) { heading.tabIndex = -1; heading.focus({ preventScroll: true }); }
  }, [pathname, ready]);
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
