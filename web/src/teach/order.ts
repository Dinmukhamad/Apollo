import type { Course } from '../api/client';

type Modules = Course['modules'];

/** Модуль на шаг выше (-1) или ниже (1). Двигать некуда — вернётся тот же список. */
export function moveModule(modules: Modules, id: string, step: -1 | 1): Modules {
  const from = modules.findIndex((m) => m.id === id);
  if (from < 0 || !modules[from + step]) return modules;
  return modules.map((m, i) => (i === from ? modules[from + step]! : i === from + step ? modules[from]! : m));
}

/** Урок на шаг выше или ниже. На краю модуля он переходит в соседний модуль. */
export function moveLesson(modules: Modules, id: string, step: -1 | 1): Modules {
  const m = modules.findIndex((x) => x.lessons.some((l) => l.id === id));
  if (m < 0) return modules;
  const lessons = [...modules[m]!.lessons];
  const from = lessons.findIndex((l) => l.id === id);
  const [moved] = lessons.splice(from, 1);
  const next = modules.map((x) => ({ ...x }));
  if (from + step >= 0 && from + step <= lessons.length) {
    lessons.splice(from + step, 0, moved!);
    next[m]!.lessons = lessons;
    return next;
  }
  const other = next[m + step];
  if (!other) return modules;
  next[m]!.lessons = lessons;
  other.lessons = step < 0 ? [...other.lessons, moved!] : [moved!, ...other.lessons];
  return next;
}
