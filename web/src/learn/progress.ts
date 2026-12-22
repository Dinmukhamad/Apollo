import { useSyncExternalStore } from 'react';
import { api, call } from '../api/client';

/* Пройденные уроки. Отметка сначала ложится на устройство, потом уходит на сервер: обрыв связи или закрытая вкладка её не теряют.
   Повторная отправка ничего не меняет, поэтому две вкладки друг другу не мешают. */
interface Item { course: string; slug: string; lesson: string }
const RETRY = 15_000;

let user: number | null = null;
let memory: Item[] = []; // если хранилище закрыто, очередь живёт до закрытия вкладки
/** done — уроки, пройденные здесь; pending — сервер о них ещё не знает; counts — сколько уроков курса он уже насчитал. */
interface State { done: ReadonlySet<string>; pending: readonly Item[]; counts: ReadonlyMap<string, number> }
let state: State = { done: new Set(), pending: [], counts: new Map() };
let running: Promise<boolean> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const key = () => `apollo_done_${user}`;
function read(): Item[] {
  try { return JSON.parse(localStorage.getItem(key()) ?? '[]') as Item[]; } catch { return memory; }
}
function write(items: Item[]) {
  memory = items;
  try {
    if (items.length) localStorage.setItem(key(), JSON.stringify(items));
    else localStorage.removeItem(key());
  } catch { /* остаётся в памяти */ }
}
function update(done: ReadonlySet<string>, counts = state.counts) {
  state = { done, pending: user === null ? [] : read(), counts };
  for (const fn of listeners) fn();
}

/** Чей прогресс: вызывается при входе и выходе. Неотправленное остаётся на устройстве до следующего входа этого же человека. */
export function openProgress(id: number | null) {
  if (id === user) return;
  user = id;
  memory = [];
  clearTimeout(timer);
  update(new Set(id === null ? [] : read().map((i) => i.lesson)), new Map());
  if (id !== null) void flushProgress();
}

export function complete(course: { id: string; slug: string }, lesson: string) {
  if (!read().some((i) => i.lesson === lesson)) write([...read(), { course: course.id, slug: course.slug, lesson }]);
  update(new Set([...state.done, lesson]));
  void flushProgress();
}

/** Отправляет всё, что накопилось. false — сервер недоступен, попробуем позже. */
export function flushProgress(): Promise<boolean> {
  running ??= send().finally(() => { running = null; });
  return running;
}
async function send(): Promise<boolean> {
  clearTimeout(timer);
  const owner = user, sent = new Set<string>();
  for (;;) {
    if (user === null || user !== owner) return true;
    const item = read()[0];
    if (!item) {
      if (sent.size) void refreshCopies([...sent]);
      return true;
    }
    const r = await call(api.POST('/api/v1/learn/lessons/{lesson_id}/complete', { params: { path: { lesson_id: item.lesson } } }));
    if (user !== owner) return true;
    if (!r.data && (r.status === 0 || r.status === 401 || r.status === 429 || r.status >= 500)) {
      timer = setTimeout(() => void flushProgress(), RETRY);
      return false;
    }
    sent.add(item.slug);
    write(read().filter((i) => i.lesson !== item.lesson));
    if (r.data) update(state.done, new Map(state.counts).set(item.course, r.data.done));
    else update(new Set([...state.done].filter((id) => id !== item.lesson))); // курс сняли: отмечать больше нечего
  }
}

/** Копии на устройстве догоняют сервер: без сети «Моё обучение» и карта курса покажут тот же прогресс (api/keep.ts). */
export const refreshCopies = (slugs: string[]) => Promise.all([
  call(api.GET('/api/v1/me/courses')), ...slugs.map((slug) => call(api.GET('/api/v1/learn/{slug}', { params: { path: { slug } } }))),
]);

const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
/** Пройденное на этом устройстве: сервер мог ещё не узнать. */
export const useProgress = () => useSyncExternalStore(subscribe, () => state);
