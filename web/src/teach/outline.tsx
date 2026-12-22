import { useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import { NavLink, useMatch, useNavigate } from 'react-router';
import { api, call, type Course, type Result } from '../api/client';
import { Icon } from '../ui/icons';
import { Button, IconButton } from '../ui/kit';
import { track } from './autosave';
import type { Teach } from './context';
import { moveLesson, moveModule } from './order';

const at = (id: string) => ({ params: { path: { course_id: id } } });
const module = (id: string) => ({ params: { path: { module_id: id } } });
const lesson = (id: string) => ({ params: { path: { lesson_id: id } } });

export function Outline({ course, setCourse, notify }: Teach) {
  const navigate = useNavigate();
  const opened = useMatch('/teach/:course/lessons/:lesson')?.params.lesson;
  const [form, setForm] = useState<string | null>(null); // какое поле открыто: 'module', 'lesson:<id>', 'rename:<id>'
  const [menu, setMenu] = useState<string | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve()); // правки структуры уходят по порядку: иначе быстрые нажатия обгонят друг друга

  const reload = async () => {
    const r = await call(api.GET('/api/v1/teach/courses/{course_id}', at(course.id)));
    if (r.data) setCourse(r.data);
  };
  function send(request: () => Promise<Result<unknown>>) {
    const work = queue.current.then(async () => {
      const r = await request();
      if (r.error === undefined) return true;
      notify(r.error);
      await reload();
      return false;
    });
    queue.current = work;
    track(work);
    return work;
  }
  const edit = (modules: Course['modules']) => setCourse((c) => ({ ...c, modules, changed: c.published_at !== null }));
  function reorder(modules: Course['modules']) {
    if (modules === course.modules) return;
    edit(modules);
    void send(() => call(api.PUT('/api/v1/teach/courses/{course_id}/order', {
      ...at(course.id), body: { modules: modules.map((m) => ({ id: m.id, lessons: m.lessons.map((l) => l.id) })) },
    })));
  }

  async function addModule(title: string) {
    const r = await call(api.POST('/api/v1/teach/courses/{course_id}/modules', { ...at(course.id), body: { title } }));
    if (!r.data) return r.error;
    const made = r.data;
    edit([...course.modules, made]);
    setForm(`lesson:${made.id}`);
  }
  async function addLesson(id: string, title: string) {
    const r = await call(api.POST('/api/v1/teach/modules/{module_id}/lessons', { ...module(id), body: { title } }));
    if (!r.data) return r.error;
    const made = r.data;
    edit(course.modules.map((m) => (m.id === id ? { ...m, lessons: [...m.lessons, made] } : m)));
    setForm(null);
    await navigate(`/teach/${course.id}/lessons/${made.id}`);
  }
  async function renameModule(id: string, title: string) {
    const r = await call(api.PATCH('/api/v1/teach/modules/{module_id}', { ...module(id), body: { title } }));
    if (!r.data) return r.error;
    edit(course.modules.map((m) => (m.id === id ? { ...m, title: title.trim() } : m)));
    setForm(null);
  }
  const undo = (request: () => Promise<Result<unknown>>) => () => void send(request).then(reload);
  function removeModule(id: string) {
    const gone = course.modules.find((m) => m.id === id)!;
    edit(course.modules.filter((m) => m.id !== id));
    void send(() => call(api.DELETE('/api/v1/teach/modules/{module_id}', module(id))));
    setMenu(null);
    notify(`Модуль «${gone.title}» удалён.`, undo(() => call(api.POST('/api/v1/teach/modules/{module_id}/restore', module(id)))));
    if (gone.lessons.some((l) => l.id === opened)) void navigate(`/teach/${course.id}`);
  }
  function removeLesson(id: string, title: string) {
    edit(course.modules.map((m) => ({ ...m, lessons: m.lessons.filter((l) => l.id !== id) })));
    void send(() => call(api.DELETE('/api/v1/teach/lessons/{lesson_id}', lesson(id))));
    setMenu(null);
    notify(`Урок «${title}» удалён.`, undo(() => call(api.POST('/api/v1/teach/lessons/{lesson_id}/restore', lesson(id)))));
    if (id === opened) void navigate(`/teach/${course.id}`);
  }
  async function copyLesson(id: string) {
    const r = await call(api.POST('/api/v1/teach/lessons/{lesson_id}/duplicate', lesson(id)));
    if (!r.data) return notify(r.error);
    await reload();
    await navigate(`/teach/${course.id}/lessons/${r.data.id}`);
  }

  const place = (m: number, l?: number) => (l === undefined ? `Модуль ${m + 1}` : `Урок ${m + 1}.${l + 1}`);
  const { modules } = course;
  return (
    <nav className="outline" aria-label="Курс">
      <p className="outline-title">{course.title}</p>
      <ul className="outline-main">
        <li><NavLink end to={`/teach/${course.id}`}>Публикация</NavLink></li>
        <li><NavLink to={`/teach/${course.id}/about`}>О курсе</NavLink></li>
      </ul>
      {modules.map((m, mi) => (
        <section key={m.id} aria-label={`${place(mi)}: ${m.title}`}>
          {form === `rename:${m.id}`
            ? <InlineForm label="Название модуля" action="Сохранить" value={m.title} onSubmit={(t) => renameModule(m.id, t)} onClose={() => setForm(null)} />
            : <Row id={m.id} menu={menu} setMenu={setMenu} name={`${place(mi)}: ${m.title}`} title={<span className="outline-module">{m.title}</span>}>
                <IconButton icon="up" label="Выше" aria-disabled={mi === 0} onClick={() => reorder(moveModule(modules, m.id, -1))} />
                <IconButton icon="down" label="Ниже" aria-disabled={mi === modules.length - 1} onClick={() => reorder(moveModule(modules, m.id, 1))} />
                <IconButton icon="text" label="Переименовать" onClick={() => { setMenu(null); setForm(`rename:${m.id}`); }} />
                <IconButton icon="trash" label="Удалить модуль" onClick={() => removeModule(m.id)} />
              </Row>}
          <ol>
            {m.lessons.map((l, li) => (
              <li key={l.id}>
                <Row id={l.id} menu={menu} setMenu={setMenu} name={`${place(mi, li)}: ${l.title}`} title={<NavLink to={`/teach/${course.id}/lessons/${l.id}`}>{l.title}</NavLink>}>
                  <IconButton icon="up" label="Выше" aria-disabled={mi === 0 && li === 0} onClick={() => reorder(moveLesson(modules, l.id, -1))} />
                  <IconButton icon="down" label="Ниже" aria-disabled={mi === modules.length - 1 && li === m.lessons.length - 1} onClick={() => reorder(moveLesson(modules, l.id, 1))} />
                  <IconButton icon="copy" label="Сделать копию" onClick={() => copyLesson(l.id)} />
                  <IconButton icon="trash" label="Удалить урок" onClick={() => removeLesson(l.id, l.title)} />
                </Row>
              </li>
            ))}
          </ol>
          {form === `lesson:${m.id}`
            ? <InlineForm label="Название урока" action="Добавить" onSubmit={(t) => addLesson(m.id, t)} onClose={() => setForm(null)} />
            : <button type="button" className="outline-add" onClick={() => setForm(`lesson:${m.id}`)}><Icon name="plus" />Урок<span className="sr-only"> в модуль «{m.title}»</span></button>}
        </section>
      ))}
      {!modules.length && <p className="note">Начни с модуля: это раздел курса, внутри которого лежат уроки.</p>}
      {form === 'module'
        ? <InlineForm label="Название модуля" action="Добавить" onSubmit={addModule} onClose={() => setForm(null)} />
        : <button type="button" className="outline-add outline-add-module" onClick={() => setForm('module')}><Icon name="plus" />Модуль</button>}
    </nav>
  );
}

/** Строка содержания: название и раскрывающийся ряд действий. Работает и мышью, и пальцем, и с клавиатуры. */
function Row({ id, name, title, menu, setMenu, children }: {
  id: string; name: string; title: ReactNode; menu: string | null; setMenu: (id: string | null) => void; children: ReactNode;
}) {
  const open = menu === id;

  /* После перемещения строка оказывается в другом месте страницы, и браузер теряет фокус: возвращаем его на ту же кнопку. */
  const refocus = (e: MouseEvent) => {
    const label = (e.target as Element).closest('button')?.getAttribute('aria-label');
    setTimeout(() => {
      if (document.activeElement === document.body) document.getElementById(`tools-${id}`)?.querySelector<HTMLElement>(`[aria-label="${label}"]`)?.focus();
    });
  };
  return (
    <div className="outline-item">
      <div className="outline-row">{title}<IconButton icon="dots" label={`Действия: ${name}`} aria-expanded={open} onClick={() => setMenu(open ? null : id)} /></div>
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions, jsx-a11y/click-events-have-key-events -- кнопки внутри; здесь только возврат фокуса */}
      {open && <div id={`tools-${id}`} className="outline-tools" role="group" aria-label={name} onClick={refocus}>{children}</div>}
    </div>
  );
}

function InlineForm({ label, action, value = '', onSubmit, onClose }: {
  label: string; action: string; value?: string; onSubmit: (title: string) => Promise<string | undefined>; onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = e.currentTarget;
    const title = String(new FormData(form).get('title')).trim();
    if (!title) { setError('Введи название.'); return form.querySelector('input')?.focus(); }
    setBusy(true);
    const problem = await onSubmit(title);
    setBusy(false);
    if (problem) setError(problem);
  }
  return (
    <form className="inline-form" noValidate onSubmit={submit}>
      <label className="field"><span className="note">{label}</span>
        <input name="title" defaultValue={value} maxLength={150} autoComplete="off" aria-invalid={error ? true : undefined}
          ref={(el) => { if (el && !el.dataset.seen) { el.dataset.seen = '1'; el.focus(); } }} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }} />
      </label>
      {error && <p className="note note-bad" role="alert">{error}</p>}
      <p className="actions"><Button type="submit" kind="primary" className="btn-small" busy={busy}>{action}</Button><Button className="btn-small" onClick={onClose}>Отмена</Button></p>
    </form>
  );
}
