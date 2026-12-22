import { useSyncExternalStore } from 'react';

/* Работа без сети. Ответы, без которых не открыть урок, остаются на устройстве: если сервер недоступен, страница берёт их отсюда.
   Саму страницу и картинки без сети отдаёт sw.js. */
const DATA = 'apollo-data', FILES = 'apollo-files'; // те же имена в sw.js
const KEPT = /^\/api\/v1\/(me|me\/courses|learn\/[^/]+(\/lessons\/[^/]+)?)$/;
const PATIENCE = 8000; // сеть есть, а ответа нет: дольше не ждём, если урок уже лежит на устройстве
const LIMIT = 300;

let offline = false;
const listeners = new Set<() => void>();
function setOffline(value: boolean) {
  if (offline === value) return;
  offline = value;
  for (const fn of listeners) fn();
}
addEventListener('offline', () => setOffline(true));
export const useOffline = () => useSyncExternalStore((fn) => { listeners.add(fn); return () => { listeners.delete(fn); }; }, () => offline);

/** Хранилище есть только на https и может быть закрыто настройками: тогда сайт просто работает без копий. */
async function open(name: string) {
  try { return await caches.open(name); } catch { return null; }
}
async function put(name: string, key: string, response: Response) {
  try {
    const cache = await open(name);
    if (!cache) return;
    await cache.delete(key); // свежая копия встаёт в конец очереди, лишние убираются с начала
    await cache.put(key, response);
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - LIMIT)).map((k) => cache.delete(k)));
  } catch { /* место кончилось: копии не будет */ }
}

/** fetch для запросов к API. token отвечает, чей сейчас вход: ответ прежнего человека на устройство не ложится. */
export const keeping = (token: () => string | null) => async (request: Request): Promise<Response> => {
  const kept = request.method === 'GET' && KEPT.test(new URL(request.url).pathname);
  const copy = async () => (kept ? (await open(DATA))?.match(request.url) : undefined);
  const answer = fetch(request).then((response) => {
    setOffline(false);
    if (kept && response.ok && request.headers.get('Authorization') === `Bearer ${token()}`) void put(DATA, request.url, response.clone());
    return response;
  });
  const late = new Promise<undefined>((resolve) => { if (kept) setTimeout(resolve, PATIENCE); });
  try {
    return await Promise.race([answer, late]) ?? await copy() ?? await answer;
  } catch (error) {
    setOffline(true);
    const saved = await copy();
    if (saved) return saved;
    throw error;
  }
};

/** Картинки открытого урока — целиком, даже если до них не долистали. Подпись ссылки меняется, поэтому ключ — адрес без неё. */
export async function keepImages(urls: string[]) {
  const cache = await open(FILES);
  if (!cache) return;
  for (const url of urls) {
    const key = url.split('?')[0]!;
    if (await cache.match(key)) continue;
    const response = await fetch(url).catch(() => null);
    if (response?.ok) await put(FILES, key, response);
  }
}

/** Другой человек на том же устройстве чужих копий не увидит. */
export function forgetCopies() {
  if ('caches' in globalThis) void Promise.all([DATA, FILES].map((name) => caches.delete(name))).catch(() => {});
}
