import createClient, { type Middleware } from 'openapi-fetch';
import { forgetCopies, keeping } from './keep';
import type { components, paths } from './schema';

type Schemas = components['schemas'];
export type Profile = Schemas['ProfileOut'];
export type Course = Schemas['CourseOut'];
export type CoursePatch = Schemas['CoursePatch'];
export type CourseView = Schemas['CourseView'];
export type Lesson = Schemas['LessonOut'];
export type LessonDraft = Schemas['LessonDraft'];
export type Block = Lesson['blocks'][number];
export type Doc = Schemas['Doc'];
export type FileInfo = Schemas['FileOut'];
export type CatalogCard = Schemas['CatalogCard'];
export type MyCourse = Schemas['MyCourse'];
export type LearnCourse = Schemas['LearnCourse'];

export const fileUrl = (file: FileInfo) => import.meta.env.VITE_API_URL + file.url;

const KEY = 'apollo_token';
let memory: string | null = null; // если хранилище закрыто, вход живёт до закрытия вкладки

export function getToken(): string | null {
  try { return localStorage.getItem(KEY) ?? memory; } catch { return memory; }
}
export function setToken(token: string | null) {
  if (token !== getToken()) forgetCopies();
  memory = token;
  try {
    if (token) localStorage.setItem(KEY, token);
    else localStorage.removeItem(KEY);
  } catch { /* остаётся в памяти */ }
}
/** Вход или выход в другой вкладке. */
export function onTokenChange(fn: () => void) {
  const listener = (e: StorageEvent) => { if (e.key === KEY || e.key === null) { memory = null; fn(); } };
  addEventListener('storage', listener);
  return () => removeEventListener('storage', listener);
}

/* здесь 401 значит «неверный пароль», сессия при этом цела */
const ASKS_PASSWORD = ['/api/auth/password', '/api/v1/me/delete'];
let sessionLost = () => {};
export const onSessionLost = (fn: () => void) => { sessionLost = fn; };

const session: Middleware = {
  onRequest({ request }) {
    const token = getToken();
    if (token) request.headers.set('Authorization', `Bearer ${token}`);
    return request;
  },
  onResponse({ request, response, schemaPath }) {
    const sent = request.headers.get('Authorization');
    if (response.status === 401 && sent && sent === `Bearer ${getToken()}` && !ASKS_PASSWORD.includes(schemaPath)) sessionLost();
  },
};

export const api = createClient<paths>({ baseUrl: import.meta.env.VITE_API_URL, credentials: 'omit', fetch: keeping(getToken) });
api.use(session);

export type Result<T> = { data: T; error?: undefined } | { data?: undefined; error: string; status: number };

/** Ответ API: данные или понятная ошибка. status 0 — сервер не ответил. */
export async function call<T>(request: Promise<{ data?: T; error?: unknown; response: Response }>): Promise<Result<T>> {
  try {
    const { data, error, response } = await request;
    if (response.ok && data !== undefined) return { data };
    const detail = (error as { detail?: unknown } | undefined)?.detail;
    const text = typeof detail === 'string' ? detail
      : response.status === 422 ? 'Проверь поля: что-то заполнено неверно.'
      : `Сервер ответил ошибкой ${response.status}. Попробуй ещё раз через минуту.`;
    return { error: text, status: response.status };
  } catch {
    return { error: 'Нет связи с сервером. Проверь интернет и попробуй ещё раз.', status: 0 };
  }
}
