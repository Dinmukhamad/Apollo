import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { flushAll, forgetDrafts } from './teach/autosave';
import { api, call, getToken, onSessionLost, onTokenChange, setToken, type Profile } from './api/client';

type State =
  | { status: 'loading' }
  | { status: 'guest'; notice?: string }
  | { status: 'offline'; error: string }
  | { status: 'user'; user: Profile };

interface Session {
  state: State;
  /** Код восстановления, который человек ещё не подтвердил: сайт показывает его вместо любой страницы. */
  recovery: { code: string; title: string } | null;
  signIn: (token: string, recovery?: { code: string; title: string }) => Promise<void>;
  confirmRecovery: () => void;
  signOut: () => Promise<void>;
  setUser: (user: Profile) => void;
  reload: () => Promise<void>;
}

const Context = createContext<Session | null>(null);
export const useSession = () => use(Context)!;

export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(() => (getToken() ? { status: 'loading' } : { status: 'guest' }));
  const [recovery, setRecovery] = useState<Session['recovery']>(null);

  const reload = useCallback(async () => {
    const token = getToken();
    if (!token) return setState({ status: 'guest' });
    const r = await call(api.GET('/api/v1/me'));
    if (getToken() !== token) return; // пока ждали ответа, в другой вкладке вошли или вышли
    if (r.data) setState({ status: 'user', user: r.data });
    else if (r.status === 403) { setToken(null); setState({ status: 'guest', notice: r.error }); }
    else if (r.status !== 401) setState({ status: 'offline', error: r.error }); // 401 обрабатывает onSessionLost
  }, []);

  useEffect(() => {
    onSessionLost(() => { setToken(null); setState({ status: 'guest', notice: 'Сессия закончилась. Войди ещё раз.' }); });
    // eslint-disable-next-line react-hooks/set-state-in-effect -- состояние меняется после ответа сервера
    void reload();
    return onTokenChange(() => void reload());
  }, [reload]);

  const value = useMemo<Session>(() => ({
    state,
    recovery,
    reload,
    setUser: (user) => setState({ status: 'user', user }),
    confirmRecovery: () => setRecovery(null),
    async signIn(token, code) {
      setToken(token);
      if (code) setRecovery(code);
      await reload();
    },
    async signOut() {
      await flushAll();
      await call(api.POST('/api/auth/logout'));
      forgetDrafts();
      setToken(null);
      setState({ status: 'guest' });
    },
  }), [state, recovery, reload]);

  return <Context value={value}>{children}</Context>;
}
