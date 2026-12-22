import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { parseVideo } from '../lesson/video';
import { Autosave, flushAll, forgetDrafts, same, track, working, type SaveResult } from './autosave';
import { goodLink, toDoc, toLink } from './document';
import { moveLesson, moveModule } from './order';

interface Value { title: string; goal: string }
let server: { revision: number; value: Value };
let answer: ((patch: Partial<Value> & { revision: number }) => SaveResult | null) | null;
const sent: unknown[] = [];

function saver(revision = server.revision) {
  return new Autosave<Value>({
    key: 'x', revision,
    async save(patch) {
      sent.push(patch);
      const special = answer?.(patch);
      if (special) return special;
      const { revision: base, ...fields } = patch;
      if (base !== server.revision) return { error: 'другая версия', status: 409 };
      server = { revision: base + 1, value: { ...server.value, ...fields } };
      return { revision: server.revision };
    },
    load: async () => server,
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', new Proxy({}, {
    get: (_, key) => ({ getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) })[key as 'getItem'],
    ownKeys: () => [...store.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }),
  }));
  server = { revision: 1, value: { title: 'а', goal: '' } };
  answer = null;
  sent.length = 0;
  forgetDrafts();
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

test('набор текста отправляется одним запросом после паузы', async () => {
  const s = saver();
  s.change({ title: 'аб' }); s.change({ title: 'абв' }); s.change({ goal: 'цель' });
  expect(s.getState().status).toBe('saving');
  await vi.advanceTimersByTimeAsync(1000);
  expect(sent).toEqual([{ title: 'абв', goal: 'цель', revision: 1 }]);
  expect(s.getState().status).toBe('saved');
  expect(s.dirty).toBe(false);
});

test('правка во время отправки уходит следом с новым номером', async () => {
  const s = saver();
  s.change({ title: 'б' });
  const first = s.flush();
  s.change({ title: 'в' });
  await first; await flushAll();
  expect(sent).toEqual([{ title: 'б', revision: 1 }, { title: 'в', revision: 2 }]);
  expect(server.value.title).toBe('в');
});

test('публикация и выход дожидаются правок структуры и узнают о неудаче', async () => {
  let finish: (ok: boolean) => void = () => {};
  const start = () => track(new Promise<boolean>((resolve) => { finish = resolve; }));
  start();
  let done: boolean | null = null;
  void flushAll().then((ok) => { done = ok; });
  await vi.advanceTimersByTimeAsync(1000);
  expect([done, working()]).toEqual([null, true]);
  finish(true);
  await vi.advanceTimersByTimeAsync(0);
  expect([done, working()]).toEqual([true, false]);
  start();
  const failed = flushAll();
  finish(false);
  expect(await failed).toBe(false);
});

test('нет связи: текст остаётся в браузере и уходит позже', async () => {
  answer = () => ({ error: 'нет связи', status: 0 });
  const s = saver();
  s.change({ title: 'б' });
  expect(await s.flush()).toBe(false);
  expect(s.getState().status).toBe('offline');
  expect(await flushAll()).toBe(false);
  s.close();
  await vi.advanceTimersByTimeAsync(0);
  const next = saver();
  expect(next.restore(server.value)).toEqual({ title: 'б' });
  answer = null;
  next.start();
  await vi.advanceTimersByTimeAsync(1000);
  expect(server.value.title).toBe('б');
  expect(saver().restore(server.value)).toBeNull();
});

test('ответ потерялся, а правка дошла: это не конфликт', async () => {
  const s = saver();
  answer = (patch) => { server = { revision: 2, value: { ...server.value, title: patch.title! } }; answer = null; return { error: 'нет связи', status: 0 }; };
  s.change({ title: 'б' });
  await s.flush();
  await vi.advanceTimersByTimeAsync(6000);
  expect(s.getState().status).toBe('saved');
  s.change({ title: 'в' });
  await s.flush();
  expect(server).toEqual({ revision: 3, value: { title: 'в', goal: '' } });
});

test('чужая правка не стирается без спроса', async () => {
  const s = saver();
  server = { revision: 5, value: { title: 'чужое', goal: '' } };
  s.change({ title: 'моё' });
  expect(await s.flush()).toBe(false);
  expect(s.getState().status).toBe('conflict');
  s.change({ title: 'моё!' });
  await vi.advanceTimersByTimeAsync(10_000);
  expect(server.value.title).toBe('чужое');
  expect(await s.keepMine()).toBe(true);
  expect(server.value.title).toBe('моё!');
});

test('отказ сервера ждёт следующей правки', async () => {
  answer = () => ({ error: 'слишком большой', status: 413 });
  const s = saver();
  s.change({ title: 'б' });
  await s.flush();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(sent).toHaveLength(1);
  expect(s.getState()).toEqual({ status: 'rejected', error: 'слишком большой' });
});

test('порядок уроков', () => {
  const l = (id: string) => ({ id, title: id });
  const start = [{ id: 'A', title: '', lessons: [l('1'), l('2')] }, { id: 'B', title: '', lessons: [l('3')] }];
  const shape = (m: typeof start) => m.map((x) => x.id + x.lessons.map((y) => y.id).join('')).join(' ');
  expect(shape(moveLesson(start, '1', 1))).toBe('A21 B3');
  expect(shape(moveLesson(start, '2', 1))).toBe('A1 B23');
  expect(shape(moveLesson(start, '3', -1))).toBe('A123 B');
  expect(moveLesson(start, '1', -1)).toBe(start);
  expect(moveLesson(start, '3', 1)).toBe(start);
  expect(shape(moveModule(start, 'B', -1))).toBe('B3 A12');
  expect(moveModule(start, 'A', -1)).toBe(start);
  expect(shape(start)).toBe('A12 B3');
});

test('ссылки', () => {
  expect(toLink('example.com/a')).toBe('https://example.com/a');
  expect(toLink('a@b.kz')).toBe('mailto:a@b.kz');
  expect(toLink('http://x.kz')).toBe('http://x.kz');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', 'слово', '', 'a b.kz', '//x.kz', 'https:']) expect(toLink(bad), bad).toBeNull();
  for (const bad of ['https:', 'https://', 'https:x.kz', 'https:///x.kz', 'tel:1', '/a']) expect(goodLink(bad), bad).toBe(false);
});

test('видео — те же ответы, что у сервера', () => {
  expect(parseVideo('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1')?.embed).toContain('/embed/dQw4w9WgXcQ?');
  expect(parseVideo('https://vimeo.com/76979871/abcdef1234')?.embed).toContain('/video/76979871?autoplay=1&dnt=1&h=abcdef1234');
  for (const bad of ['https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ', 'https://youtube.com@evil.example/watch?v=dQw4w9WgXcQ',
    'javascript://youtube.com/watch?v=dQw4w9WgXcQ', 'https://www.youtube.com/watch?v="><script>', 'https://vimeo.com/channels/x', 'x']) expect(parseVideo(bad), bad).toBeNull();
});

test('из редактора уходит только разрешённое', () => {
  const doc = toDoc({ type: 'doc', content: [
    { type: 'paragraph', attrs: { textAlign: 'left' }, content: [{ type: 'text', text: 'a', marks: [{ type: 'strike' }, { type: 'link', attrs: { href: 'javascript:x', target: '_blank' } }, { type: 'bold' }] }] },
    { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [{ type: 'paragraph' }, { type: 'image' }] }] },
    { type: 'codeBlock', attrs: { language: 'cobol' } }, { type: 'horizontalRule' }, { type: 'paragraph' }, { type: 'paragraph' }] });
  expect(doc).toEqual({ type: 'doc', content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'a', marks: [{ type: 'bold' }] }] },
    { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [] }] }] },
    { type: 'codeBlock', attrs: { language: '' }, content: [] }] });
});

test('сравнение не зависит от порядка полей', () => {
  expect(same({ a: 1, b: [1, { c: null }] }, { b: [1, { c: null }], a: 1 })).toBe(true);
  expect(same({ a: undefined }, { b: undefined })).toBe(false);
  expect(same([1], { 0: 1 })).toBe(false);
});
