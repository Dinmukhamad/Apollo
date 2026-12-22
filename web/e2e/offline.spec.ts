import type { Page } from '@playwright/test';
import { expect, name, oldAccount, signIn, test } from './helpers';
import { Teacher, png } from './teacher';

/* Настоящий sw.js: остальные тесты работают без него. */
test.use({ serviceWorkers: 'allow' });

const heading = (page: Page, title: string) => expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
const kept = (page: Page, address: string) => expect.poll(() => page.evaluate(async (end) =>
  (await (await caches.open('apollo-data')).keys()).some((k) => k.url.endsWith(end)), address)).toBe(true);

test('открытые уроки читаются без сети, прогресс уходит после её появления', async ({ page, context, request, ip }) => {
  test.setTimeout(60_000);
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

  await context.setOffline(true);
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

  await context.setOffline(false);
  await expect(page.locator('.net')).toBeEmpty({ timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('apollo_done'))), { timeout: 20_000 }).toEqual([]);
  await expect(page.getByText('1 из 4 уроков')).toBeVisible();
  // отправленное тоже видно без сети: копии догнали сервер
  await expect.poll(() => page.evaluate(async () => {
    const cache = await caches.open('apollo-data');
    const mine = (await cache.keys()).find((k) => k.url.endsWith('/me/courses'));
    const answer = mine && await cache.match(mine);
    return answer && (await answer.json() as { courses: { done: number }[] }).courses[0]?.done;
  })).toBe(1);
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByText('1 из 4 уроков')).toBeVisible();
  await context.setOffline(false);
  await page.reload();

  // после выхода на устройстве не остаётся ни уроков, ни прогресса
  await page.goto('/profile');
  await page.getByRole('button', { name: 'Выйти' }).click();
  await heading(page, 'Вход');
  await expect.poll(() => page.evaluate(async () => (await caches.keys()).filter((k) => !k.startsWith('apollo-shell')))).toEqual([]);
});
