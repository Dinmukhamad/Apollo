import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Outlet, useMatch, useParams } from 'react-router';
import { api, call, type Course } from '../api/client';
import { Icon } from '../ui/icons';
import { IconButton, Loading, useLoad } from '../ui/kit';
import { flushAll, working } from './autosave';
import type { Teach } from './context';
import { Outline } from './outline';

export default function CourseLayout() {
  const { course: id = '' } = useParams();
  const { data, error, reload } = useLoad(useCallback(async () => {
    await flushAll();
    return call(api.GET('/api/v1/teach/courses/{course_id}', { params: { path: { course_id: id } } }));
  }, [id]));
  return data ? <Constructor key={id} loaded={data} /> : <Loading error={error} retry={reload} />;
}

function Constructor({ loaded }: { loaded: Course }) {
  const [course, setCourse] = useState(loaded);
  const [toast, setToast] = useState<{ text: string; undo?: () => void } | null>(null);
  const notify = useCallback((text: string, undo?: () => void) => setToast({ text, undo }), []);
  const teach = useMemo<Teach>(() => ({ course, setCourse, notify }), [course, notify]);
  const overview = useMatch('/teach/:course') !== null; // на телефоне содержание курса — на его первой странице
  useEffect(() => {
    const leaving = (e: BeforeUnloadEvent) => { if (working()) e.preventDefault(); };
    addEventListener('beforeunload', leaving);
    return () => removeEventListener('beforeunload', leaving);
  }, []);
  return (
    <div className={overview ? 'maker maker-overview' : 'maker'}>
      <div className="maker-side">
        <Link className="back" to="/teach"><Icon name="left" />Мои курсы</Link>
        <Outline {...teach} />
      </div>
      <div className="maker-main">
        {!overview && <Link className="back maker-back" to={`/teach/${course.id}`}><Icon name="left" />{course.title}</Link>}
        <Outlet context={teach} />
      </div>
      <div className="toast" role="status">
        {toast && (
          <div key={toast.text}><span>{toast.text}</span>
            {toast.undo && <button type="button" className="toast-undo" onClick={() => { toast.undo?.(); setToast(null); }}>Вернуть</button>}
            <IconButton icon="close" label="Закрыть сообщение" onClick={() => setToast(null)} />
          </div>
        )}
      </div>
    </div>
  );
}
