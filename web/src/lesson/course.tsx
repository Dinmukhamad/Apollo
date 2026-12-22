import type { ReactNode } from 'react';
import { Link } from 'react-router';
import type { CourseView } from '../api/client';
import { Picture } from './blocks';
import { CATEGORIES, COURSE_LANGUAGES, LEVELS, plural } from './labels';

/** Страница курса глазами ученика. */
export function CoursePage({ course, author, action, lessonPath }: {
  course: CourseView; author?: string; action?: ReactNode; lessonPath?: (id: string) => string;
}) {
  const lessons = course.modules.reduce((n, m) => n + m.lessons.length, 0);
  const facts = [
    ['Уроков', String(lessons)], ['Время', course.hours && plural(course.hours, 'час', 'часа', 'часов')], ['Уровень', course.level && LEVELS[course.level]],
    ['Тема', course.category && CATEGORIES[course.category]], ['Язык', COURSE_LANGUAGES[course.language as keyof typeof COURSE_LANGUAGES]],
  ].filter((f): f is [string, string] => Boolean(f[1]));
  return (
    <article className="course">
      {course.cover && <div className="cover"><Picture file={course.cover} alt="" lazy={false} /></div>}
      <header><h1>{course.title}</h1>{course.summary && <p className="lead">{course.summary}</p>}{author && <p>Автор: {author}</p>}{action}</header>
      <dl className="facts">{facts.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {course.outcomes.length > 0 && <section><h2>Чему научишься</h2><ul>{course.outcomes.map((o, i) => <li key={i}>{o}</li>)}</ul></section>}
      {course.description && <section><h2>О курсе</h2><p className="plain">{course.description}</p></section>}
      {course.requirements && <section><h2>Что нужно знать заранее</h2><p className="plain">{course.requirements}</p></section>}
      <section><h2>Программа</h2>
        <ol className="program">
          {course.modules.map((m) => (
            <li key={m.id}><h3>{m.title}</h3><ol>{m.lessons.map((l) => <li key={l.id}>{lessonPath ? <Link to={lessonPath(l.id)}>{l.title}</Link> : l.title}</li>)}</ol></li>
          ))}
        </ol>
        {!course.modules.length && <p className="note">Уроков пока нет.</p>}
      </section>
    </article>
  );
}
