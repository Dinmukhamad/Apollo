import type { APIRequestContext, Browser, Page } from '@playwright/test';
import { API, PASSWORD, check, confirmCode, cutOff, expect, name, oldAccount, register, signIn, test } from './helpers';
import { Teacher } from './teacher';

const heading = (page: Page, title: string) => expect(page.getByRole('heading', { level: 1, name: title, exact: true })).toBeVisible();
const button = (page: Page, label: string) => page.getByRole('button', { name: label, exact: true });
const step = (page: Page, title: string) => page.locator('.step', { hasText: title });

async function student(page: Page, request: APIRequestContext, ip: string, next: string) {
  const login = name('student');
  await oldAccount(request, login, ip);
  await page.goto(`/login?next=${next}`);
  await signIn(page, login);
  return login;
}
/** Второе устройство того же человека. */
async function device(browser: Browser, ip: string, login: string, path: string) {
  const context = await browser.newContext({ baseURL: 'http://127.0.0.1:4173' });
  const page = await context.newPage();
  await page.route(`${API}/**`, (route) => route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } }));
  await page.goto(`/login?next=${path}`);
  await signIn(page, login, PASSWORD);
  return page;
}

test('гость находит курс, записывается и проходит его до конца', async ({ page, request, ip, browser }) => {
  test.setTimeout(90_000);
  const title = name('Основы Python');
  const t = await Teacher.course(request, ip, title);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Новые курсы' })).toBeVisible();
  await check(page, 'главная-гость');
  await page.getByRole('navigation', { name: 'Разделы' }).getByRole('link', { name: 'Каталог' }).click();
  await heading(page, 'Каталог');
  await page.getByLabel('Поиск').fill(`${title.toUpperCase()} марат`);
  await expect(page).toHaveURL(/q=/);
  await expect(page.getByText('Найдено: 1 курс')).toBeVisible();
  await page.getByLabel('Тема').selectOption('Дизайн');
  await expect(page.getByText('По этому запросу курсов нет.')).toBeVisible();
  await check(page, 'каталог-пусто');
  await page.getByLabel('Тема').selectOption('Программирование');
  await expect(page.getByText('Найдено: 1 курс')).toBeVisible();
  await page.reload(); // фильтры живут в адресе
  await expect(page.getByLabel('Тема')).toHaveValue('programming');
  await expect(page.getByLabel('Поиск')).toHaveValue(`${title.toUpperCase()} марат`);
  await check(page, 'каталог-поиск');
  await page.getByRole('link', { name: title }).click();
  await heading(page, title);
  await expect(page.getByText('Автор: Марат Ахметов')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Переменные' })).toHaveCount(0); // уроки — после записи
  await check(page, 'страница-курса');

  // запись продолжается сама после регистрации
  await page.getByRole('link', { name: 'Записаться' }).click();
  const login = name('student');
  await register(page, login);
  await confirmCode(page);
  await expect(page).toHaveURL(new RegExp(`/learn/${t.slug}$`));
  await heading(page, title);
  await check(page, 'карта-начало');

  await page.getByRole('link', { name: 'Начать урок «Переменные»' }).click();
  await heading(page, 'Переменные');
  await expect(page.getByText('Урок 1 из 3')).toBeVisible();
  await check(page, 'урок');
  await button(page, 'Завершить урок').click();
  await heading(page, 'Условия');
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 из 3');
  await page.getByRole('link', { name: title }).click();
  await expect(step(page, 'Переменные').getByRole('link', { name: 'Переменные (пройден)' })).toBeVisible();
  await check(page, 'карта-середина');

  // другое устройство: прогресс уже там
  const phone = await device(browser, ip, login, '/learn');
  await heading(phone, 'Моё обучение');
  await phone.getByRole('link', { name: 'Продолжить урок «Условия»' }).click();
  await button(phone, 'Завершить урок').click();
  await heading(phone, 'Циклы');
  await phone.context().close();

  await page.goto('/learn');
  await expect(page.getByText('2 из 3 уроков')).toBeVisible();
  await check(page, 'моё-обучение');
  await page.getByRole('link', { name: 'Продолжить урок «Циклы»' }).click();
  await button(page, 'Завершить курс').click();
  await expect(page.getByText('Курс пройден')).toBeVisible();
  await page.waitForTimeout(1500); // солнце доезжает до вершины
  await check(page, 'курс-пройден');
  await page.goto('/learn');
  await expect(page.getByRole('heading', { name: 'Законченные' })).toBeVisible();
  await page.goto('/');
  await heading(page, 'Привет, Дина');
  await check(page, 'главная-ученик');
});

test('новая версия курса не стирает прогресс', async ({ page, request, ip }) => {
  const t = await Teacher.course(request, ip, name('Курс'));
  const [first, second] = t.lessons as [string, string];
  await student(page, request, ip, `/courses/${t.slug}`);
  await button(page, 'Записаться').click();
  await page.getByRole('link', { name: /^Начать/ }).click();
  await button(page, 'Завершить урок').click();
  await heading(page, 'Условия');

  // черновик ученику не виден, пока его не опубликуют
  await t.write(first, { title: 'Переменные и типы' });
  await t.lesson('Функции', 'Функция собирает шаги под одним именем.');
  await page.goto(`/learn/${t.slug}`);
  await expect(step(page, 'Переменные')).toBeVisible();
  await expect(page.locator('.step')).toHaveCount(3);
  await page.goto(`/learn/${t.slug}/${second}`);
  await heading(page, 'Условия');
  await t.api('DELETE', `/teach/lessons/${second}`);
  await t.publish();

  // урок открыт из старой версии: завершить его можно, дальше — новая программа
  await button(page, 'Завершить урок').click();
  await heading(page, 'Циклы');
  await page.locator('.back').click();
  await expect(page.locator('.step')).toHaveCount(3);
  await expect(step(page, 'Функции')).toBeVisible();
  await expect(page.locator('.step-done')).toHaveText('Переменные и типы (пройден)');
  await page.goto(`/learn/${t.slug}/${second}`);
  await heading(page, 'Этого урока в курсе больше нет');
  await check(page, 'урока-нет');
});

test('скрытый курс остаётся у записанных, снятый закрывается', async ({ page, request, ip }) => {
  const t = await Teacher.course(request, ip, name('Курс'));
  await student(page, request, ip, `/courses/${t.slug}`);
  await button(page, 'Записаться').click();
  await expect(page).toHaveURL(/\/learn\//);
  await t.api('POST', `/teach/courses/${t.id}/hide`);
  await page.goto('/catalog?q=' + encodeURIComponent(t.title));
  await expect(page.getByText('Ничего не нашлось')).toBeAttached();
  await page.goto('/learn');
  await page.getByRole('link', { name: 'Начать урок «Переменные»' }).click();
  await heading(page, 'Переменные');
  // чужому человеку скрытый курс не виден ни по одной ссылке
  await page.evaluate(() => localStorage.clear());
  await student(page, request, ip, `/learn/${t.slug}`);
  await expect(page.getByText('Такого курса нет.')).toBeVisible();
  await page.goto(`/courses/${t.slug}`);
  await heading(page, 'Такого курса нет');
});

test('без записи урок ведёт на страницу курса', async ({ page, request, ip }) => {
  const t = await Teacher.course(request, ip, name('Курс'));
  await student(page, request, ip, `/learn/${t.slug}/${t.lessons[0]}`);
  await expect(page).toHaveURL(new RegExp(`/courses/${t.slug}$`));
  await expect(button(page, 'Записаться')).toBeVisible();
});

test('обрыв связи не теряет пройденный урок', async ({ page, request, ip }) => {
  const t = await Teacher.course(request, ip, name('Курс'));
  await student(page, request, ip, `/courses/${t.slug}`);
  await button(page, 'Записаться').click();
  await page.getByRole('link', { name: /^Начать/ }).click();
  await heading(page, 'Переменные');
  const restore = await cutOff(page, '**/complete');
  await button(page, 'Завершить урок').click();
  await heading(page, 'Условия');
  await expect(page.getByText('Прогресс сохранён на этом устройстве.')).toBeVisible();
  await check(page, 'урок-без-связи');
  await page.reload(); // вкладку закрыли до того, как связь вернулась
  await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '1 из 3');
  await restore();
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect(page.getByText('Прогресс сохранён на этом устройстве.')).toHaveCount(0);
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('apollo_done')))).toEqual([]);
  await page.goto('/learn');
  await expect(page.getByText('1 из 3 уроков')).toBeVisible();
});

test('человек забирает свои данные и удаляет аккаунт', async ({ page, request, ip }) => {
  const t = await Teacher.course(request, ip, name('Курс'));
  const login = await student(page, request, ip, `/courses/${t.slug}`);
  await button(page, 'Записаться').click();
  await page.getByRole('link', { name: /^Начать/ }).click();
  await button(page, 'Завершить урок').click();
  await heading(page, 'Условия');
  await page.goto('/profile');
  const waiting = page.waitForEvent('download');
  await button(page, 'Скачать данные').click();
  const file = await waiting;
  expect(file.suggestedFilename()).toBe(`apollo-${login}.json`);
  const { readFileSync } = await import('node:fs');
  const data = JSON.parse(readFileSync(await file.path(), 'utf8')) as { learning: { lessons: { lesson: string }[] }[] };
  expect(data.learning[0]!.lessons.map((l) => l.lesson)).toEqual(['Переменные']);

  await button(page, 'Удалить аккаунт').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Твой пароль', { exact: true }).fill('не тот пароль');
  await dialog.getByRole('button', { name: 'Удалить навсегда' }).click();
  await expect(dialog.getByText('Пароль неверный.')).toBeVisible();
  await check(page, 'удаление-аккаунта');
  await dialog.getByLabel('Твой пароль', { exact: true }).fill(PASSWORD);
  await dialog.getByRole('button', { name: 'Удалить навсегда' }).click();
  await expect(page.getByText('Аккаунт удалён.')).toBeVisible();
  await signIn(page, login);
  await expect(page.getByText('Неверный логин или пароль.')).toBeVisible();
});
