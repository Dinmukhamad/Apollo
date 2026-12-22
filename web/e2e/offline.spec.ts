import { createServer, request as send } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import type { Page } from '@playwright/test';
import { breaksConnection, expect, name, oldAccount, signIn, test as base } from './helpers';
import { Teacher, png } from './teacher';

/* Браузер ходит через этот прокси. Пока он закрыт, связи нет ни у страницы, ни у sw.js, как в метро.
   context.setOffline не подходит: в Safari он обрывает и те страницы, которые sw.js отдаёт с устройства. */
const test = base.extend<{ net: { url: string; seen: number; cut: () => void; restore: () => void } }>({
  net: async ({ ip }, use) => {
    let open = true;
    const server = createServer((req, res) => {
      if (!open) { req.socket.destroy(); return; }
      net.seen += 1;
      const out = send(req.url!, { method: req.method, headers: { ...req.headers, 'x-forwarded-for': ip } }, (r) => { res.writeHead(r.statusCode!, r.headers); r.pipe(res); });
      out.on('error', () => res.destroy());
      req.pipe(out);
    });
    // так через прокси ходит request самого теста: страница обращается к http-адресам без CONNECT
    server.on('connect', (req, socket) => {
      const { hostname, port } = new URL(`http://${req.url}`);
      const out = connect(Number(port), hostname, () => { socket.write('HTTP/1.1 200 OK\r\n\r\n'); out.pipe(socket).pipe(out); });
      out.on('error', () => socket.destroy());
      socket.on('error', () => out.destroy());
    });
    await new Promise<void>((ready) => { server.listen(0, '127.0.0.1', ready); });
    const net = {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen: 0,
      cut: () => { open = false; server.closeAllConnections(); },
      restore: () => { open = true; },
    };
    await use(net);
    server.closeAllConnections();
    server.close();
  },
  proxy: async ({ net }, use) => { await use({ server: net.url }); },
  serviceWorkers: 'allow', // настоящий sw.js: остальные тесты работают без него
});

const heading = (page: Page, title: string) => expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
const kept = (page: Page, address: string) => expect.poll(() => page.evaluate(async (end) =>
  (await (await caches.open('apollo-data')).keys()).some((k) => k.url.endsWith(end)), address)).toBe(true);

test('открытые уроки читаются без сети, прогресс уходит после её появления', async ({ page, net, request, ip }) => {
  test.setTimeout(90_000);
  const t = await Teacher.course(request, ip, name('Курс'));
  const picture = await t.image(png(640, 280));
  const last = await t.lesson('Схема памяти', 'Имя указывает на значение.', picture);
  await t.publish();
  const login = name('student');
  await oldAccount(request, login, ip);
  await page.goto(`/login?next=/courses/${t.slug}`);
  await signIn(page, login);
  await page.getByRole('button', { name: 'Записаться' }).click();
  await heading(page, t.title);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
  await kept(page, '/me/courses');

  // открыли два урока с сетью
  const [first] = t.lessons as [string];
  await page.goto(`/learn/${t.slug}/${last}`);
  await expect(page.getByRole('img', { name: 'Схема' })).toBeVisible();
  await kept(page, last);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('apollo-files')).keys()).length)).toBe(1);
  await page.goto(`/learn/${t.slug}/${first}`);
  await heading(page, 'Переменные');
  await kept(page, first);

  expect(net.seen).toBeGreaterThan(10); // связь действительно идёт через прокси
  breaksConnection(page);
  net.cut();
  await page.reload();
  await heading(page, 'Переменные');
  await expect(page.getByText('Переменная хранит значение.')).toBeVisible();
  await expect(page.locator('.net')).toHaveText('Нет связи с сервером. Открытые раньше уроки доступны.');
  await page.getByRole('button', { name: 'Завершить урок' }).click();
  // этот урок с сетью не открывали: говорим прямо и даём вернуться
  await expect(page.getByText('Нет связи с сервером. Проверь интернет')).toBeVisible();
  await page.locator('.back').click();
  await heading(page, t.title);
  await expect(page.locator('.step-done')).toHaveText('Переменные (пройден)');
  await page.getByRole('link', { name: 'Схема памяти' }).click();
  const image = page.getByRole('img', { name: 'Схема' });
  await expect(image).toBeVisible();
  await expect.poll(() => image.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  await page.goto('/learn');
  await expect(page.getByText('1 из 4 уроков')).toBeVisible();

  net.restore();
  await page.evaluate(() => dispatchEvent(new Event('online'))); // это событие телефон присылает сам
  await expect(page.locator('.net')).toBeEmpty();
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('apollo_done')))).toEqual([]);
  await expect(page.getByText('1 из 4 уроков')).toBeVisible();
  // отправленное тоже видно без сети: копии догнали сервер
  await expect.poll(() => page.evaluate(async () => {
    const cache = await caches.open('apollo-data');
    const mine = (await cache.keys()).find((k) => k.url.endsWith('/me/courses'));
    const answer = mine && await cache.match(mine);
    return answer && (await answer.json() as { courses: { done: number }[] }).courses[0]?.done;
  })).toBe(1);
  net.cut();
  await page.reload();
  await expect(page.getByText('1 из 4 уроков')).toBeVisible();
  net.restore();
  await page.reload();

  // после выхода на устройстве не остаётся ни уроков, ни прогресса
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Выйти' }).click();
  await heading(page, 'Вход');
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).filter((k) => !k.startsWith('apollo-shell')))).toEqual([]);
});
