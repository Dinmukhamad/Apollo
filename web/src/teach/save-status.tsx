import { useEffect, useState, useSyncExternalStore } from 'react';
import { Icon } from '../ui/icons';
import { Button } from '../ui/kit';
import type { Autosave } from './autosave';

/** Следит, чтобы правки ушли на сервер, когда вкладку прячут, закрывают или уходят на другую страницу. */
export function useSaver<T extends object>(saver: Autosave<T>) {
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === 'hidden') void saver.flush(); };
    const leaving = (e: BeforeUnloadEvent) => { if (saver.dirty) e.preventDefault(); };
    const online = () => { if (saver.getState().status === 'offline') void saver.flush(); };
    saver.start();
    document.addEventListener('visibilitychange', hidden);
    addEventListener('beforeunload', leaving);
    addEventListener('online', online);
    return () => {
      document.removeEventListener('visibilitychange', hidden);
      removeEventListener('beforeunload', leaving);
      removeEventListener('online', online);
      saver.close();
    };
  }, [saver]);
  return useSyncExternalStore(saver.subscribe, saver.getState);
}

export function SaveStatus<T extends object>({ saver, onReload }: { saver: Autosave<T>; onReload: () => void }) {
  const state = useSyncExternalStore(saver.subscribe, saver.getState);
  const [busy, setBusy] = useState(false);
  if (state.status === 'conflict') {
    return (
      <div className="message message-bad save-conflict" role="alert">
        <p><b>Это место изменили в другой вкладке или на другом устройстве.</b> Твои последние правки пока не сохранены.</p>
        <p className="actions">
          <Button className="btn-small" onClick={() => { saver.discard(); onReload(); }}>Открыть новую версию</Button>
          <Button className="btn-small" busy={busy} onClick={async () => { setBusy(true); await saver.keepMine(); setBusy(false); }}>Оставить мою</Button>
        </p>
      </div>
    );
  }
  const bad = state.status === 'offline' || state.status === 'rejected';
  return (
    <div role={bad ? 'alert' : 'status'} className={bad ? 'message message-bad' : 'save-state'}>
      {state.status === 'saved' && <><Icon name="check" />Сохранено</>}
      {state.status === 'saving' && 'Сохраняю…'}
      {state.status === 'offline' && `Не сохранено. ${state.error} Попробую снова сам.`}
      {state.status === 'rejected' && `Не сохранено. ${state.error}`}
    </div>
  );
}
