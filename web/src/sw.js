/* Сайт без сети: сама страница, её скрипты и картинки открытых уроков. Ответы API хранит страница (api/keep.ts).
   Список SHELL подставляет сборка (vite.config.ts). Новая версия ждёт, пока закроются все вкладки со старой:
   иначе открытая страница осталась бы без своих файлов. */
const VERSION = '__VERSION__';
const SHELL = self.__SHELL__;
const CACHE = `apollo-shell-${VERSION}`, FILES = 'apollo-files';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith('apollo-shell-') && name !== CACHE) await caches.delete(name);
    await self.clients.claim(); // первый заход: картинки следующего урока уже пойдут через этот файл
  })());
});

const saved = async (cache, key) => (await caches.open(cache)).match(key);

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin === location.origin) {
    if (request.mode === 'navigate') event.respondWith(fetch(request).catch(async () => await saved(CACHE, '/index.html') ?? Response.error()));
    // имя файла в assets меняется вместе с содержимым, остальное сначала спрашиваем у сети
    else if (url.pathname.startsWith('/assets/')) event.respondWith(saved(CACHE, url.pathname).then((hit) => hit ?? fetch(request)));
    else event.respondWith(fetch(request).catch(async () => await saved(CACHE, url.pathname) ?? Response.error()));
  } else if (request.destination === 'image' && url.pathname.startsWith('/api/v1/files/')) {
    event.respondWith(saved(FILES, url.origin + url.pathname).then((hit) => hit ?? fetch(request)));
  }
});
