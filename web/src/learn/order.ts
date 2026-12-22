import type { LearnCourse } from '../api/client';

export const lessonsOf = (course: LearnCourse) => course.modules.flatMap((m) => m.lessons);

/** Где продолжить. Начало отсчёта знает сервер (next); если этот урок уже пройден здесь, берём следующий непройденный по кругу. */
export function continueAt(course: LearnCourse, done: ReadonlySet<string>) {
  const all = lessonsOf(course);
  const from = Math.max(0, all.findIndex((l) => l.id === course.next?.id));
  return [...all.slice(from), ...all.slice(0, from)].find((l) => !done.has(l.id)) ?? null;
}
