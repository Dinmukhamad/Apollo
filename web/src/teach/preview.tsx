import { useCallback } from 'react';
import { Link, useParams } from 'react-router';
import { api, call } from '../api/client';
import { LessonView } from '../lesson/blocks';
import { CoursePage } from '../lesson/course';
import { Icon } from '../ui/icons';
import { Loading, useLoad, useTitle } from '../ui/kit';
import { flushAll } from './autosave';

/** Курс и урок глазами ученика: черновик (draft) или любая опубликованная версия. */
export default function PreviewPage() {
  const { course: id = '', version = 'draft', lesson } = useParams();
  const number = version === 'draft' ? 0 : Number(version) || -1;
  const { data, error, reload } = useLoad(useCallback(async () => {
    await flushAll();
    const path = { course_id: id, number };
    const [draft, view, content] = await Promise.all([
      call(api.GET('/api/v1/teach/courses/{course_id}', { params: { path: { course_id: id } } })),
      call(api.GET('/api/v1/teach/courses/{course_id}/versions/{number}', { params: { path } })),
      lesson ? call(api.GET('/api/v1/teach/courses/{course_id}/versions/{number}/lessons/{lesson_id}', { params: { path: { ...path, lesson_id: lesson } } })) : null,
    ]);
    if (!draft.data) return draft;
    if (!view.data) return view;
    if (content && !content.data) return content;
    return { data: { version: draft.data.version, view: view.data, lesson: content?.data ?? null } };
  }, [id, number, lesson]));
  useTitle(data ? data.lesson?.title ?? data.view.title : 'Предпросмотр');

  const root = `/teach/${id}/view`;
  const path = (l?: string) => `${root}/${version}${l ? `/${l}` : ''}`;
  const all = data?.view.modules.flatMap((m) => m.lessons) ?? [];
  const at = all.findIndex((l) => l.id === lesson);
  const previous = all[at - 1], next = at >= 0 ? all[at + 1] : undefined;
  const live = data?.version ?? null;
  return (
    <>
      <div className="preview-bar">
        <Link className="back" to={lesson && number === 0 ? `/teach/${id}/lessons/${lesson}` : `/teach/${id}`}><Icon name="left" />В конструктор</Link>
        <nav className="preview-tabs" aria-label="Что показать">
          <Link to={`${root}/draft${lesson ? `/${lesson}` : ''}`} aria-current={number === 0 ? 'page' : undefined}>Черновик</Link>
          {live !== null && <Link to={`${root}/${live}${lesson ? `/${lesson}` : ''}`} aria-current={number === live ? 'page' : undefined}>Видят ученики</Link>}
          {number > 0 && live !== null && number !== live && <Link to={path(lesson)} aria-current="page">Версия {number}</Link>}
        </nav>
      </div>
      {!data ? <Loading error={error} retry={reload} /> : data.lesson ? (
        <div className="page">
          <Link className="back" to={path()}><Icon name="left" />{data.view.title}</Link>
          <LessonView lesson={data.lesson} />
          {(previous || next) && <nav className="lesson-nav" aria-label="Уроки">
            {previous && <Link className="btn btn-secondary" to={path(previous.id)}>Назад<span className="sr-only">: {previous.title}</span></Link>}
            {next && <Link className="btn btn-primary" to={path(next.id)}>Дальше<span className="sr-only">: {next.title}</span></Link>}
          </nav>}
        </div>
      ) : <div className="page"><CoursePage course={data.view} lessonPath={path} /></div>}
    </>
  );
}
