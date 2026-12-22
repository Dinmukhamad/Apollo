import { beforeEach, expect, test, vi } from 'vitest';
import type { LearnCourse } from '../api/client';
import { continueAt } from './order';

const lesson = (id: string, done = false) => ({ id, title: id, goal: '', done });
const course = (next: string | null) => ({
  id: 'c', slug: 'c', title: 'Курс', completed_at: null, next: next && lesson(next),
  modules: [{ id: 'm1', title: '1', lessons: [lesson('a'), lesson('b')] }, { id: 'm2', title: '2', lessons: [lesson('c'), lesson('d')] }],
}) as unknown as LearnCourse;

test('продолжаем с урока, который назвал сервер', () => {
  expect(continueAt(course('c'), new Set(['b']))?.id).toBe('c');
});
test('если он уже пройден здесь — со следующего, а после конца — с пропущенного', () => {
  expect(continueAt(course('c'), new Set(['b', 'c']))?.id).toBe('d');
  expect(continueAt(course('c'), new Set(['b', 'c', 'd']))?.id).toBe('a');
  expect(continueAt(course(null), new Set())?.id).toBe('a');
  expect(continueAt(course('a'), new Set(['a', 'b', 'c', 'd']))).toBeNull();
});

/* Очередь пройденных уроков: сервер отвечает тем, что лежит в answers, дальше — успехом. */
const store = new Map<string, string>();
const sent: string[] = [], read: string[] = [];
let answers: number[] = [];
async function open(user = 1) {
  vi.resetModules();
  const progress = await import('./progress');
  progress.openProgress(user);
  return progress;
}
beforeEach(() => {
  vi.useFakeTimers();
  store.clear(); sent.length = 0; read.length = 0; answers = [];
  vi.stubEnv('VITE_API_URL', 'http://api.test');
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); },
  });
  vi.stubGlobal('fetch', (r: Request) => {
    if (r.method === 'GET') { read.push(new URL(r.url).pathname); return Promise.resolve(Response.json({})); }
    const status = answers.shift() ?? 200;
    if (!status) return Promise.reject(new TypeError('нет сети'));
    sent.push(r.url.split('/').at(-2)!);
    return Promise.resolve(new Response(JSON.stringify(status === 200 ? { lessons: 2, done: 1, completed_at: null } : { detail: 'нет' }), { status, headers: { 'Content-Type': 'application/json' } }));
  });
  return () => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); };
});

test('пройденный урок уходит на сервер, очередь пустеет, копии на устройстве обновляются', async () => {
  const p = await open();
  p.complete({ id: 'c', slug: 'c' }, 'a');
  expect(await p.flushProgress()).toBe(true);
  expect(sent).toEqual(['a']);
  await vi.advanceTimersByTimeAsync(0);
  expect(read).toEqual(['/api/v1/me/courses', '/api/v1/learn/c']);
  expect(store.size).toBe(0);
});
test('без сети отметка ждёт на устройстве и уходит сама', async () => {
  answers = [0, 503];
  const p = await open();
  p.complete({ id: 'c', slug: 'c' }, 'a');
  expect(await p.flushProgress()).toBe(false);
  p.complete({ id: 'c', slug: 'c' }, 'b');
  expect(await p.flushProgress()).toBe(false);
  expect(JSON.parse(store.get('apollo_done_1')!)).toHaveLength(2);
  await vi.advanceTimersByTimeAsync(16_000);
  expect(sent.slice(-2)).toEqual(['a', 'b']);
  expect(store.size).toBe(0);
});
test('после перезагрузки очередь на месте, а чужая не отправляется', async () => {
  answers = [0];
  const p = await open(1);
  p.complete({ id: 'c', slug: 'c' }, 'a');
  await p.flushProgress();
  const other = await open(2);
  expect(await other.flushProgress()).toBe(true);
  expect(sent).toEqual([]);
  const again = await open(1);
  expect(await again.flushProgress()).toBe(true);
  expect(sent).toEqual(['a']);
});
test('курс закрыли: отметка снимается и не зацикливается', async () => {
  answers = [403];
  const p = await open();
  p.complete({ id: 'c', slug: 'c' }, 'a');
  p.complete({ id: 'c', slug: 'c' }, 'b');
  expect(await p.flushProgress()).toBe(true);
  expect(sent).toEqual(['a', 'b']);
  expect(store.size).toBe(0);
});
