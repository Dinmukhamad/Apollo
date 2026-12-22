import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';
import { API } from '../playwright.config';

const PASSWORD = 'correct horse battery';
const name = (prefix: string) => `${prefix}-${randomBytes(5).toString('hex')}`;

/* Снимок экрана вставляет в страницу свой стиль, и Safari сообщает, что CSP его запретил. Это не ошибка сайта:
   пропускаем только такое сообщение и только во время снимка. */
const shooting = new WeakSet<Page>();
const FROM_SHOT = /^Refused to apply a stylesheet because its hash/;

/* У каждого теста свой адрес: иначе сработает ограничение регистраций с одного адреса. Ошибки страницы — провал теста. */
const test = base.extend<{ ip: string; errors: string[] }>({
  // eslint-disable-next-line no-empty-pattern
  ip: async ({}, use) => { await use(`10.${[...randomBytes(3)].join('.')}`); },
  errors: [async ({ page, ip }, use) => {
    await page.route(`${API}/**`, (route) => route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } }));
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (shooting.has(page) && FROM_SHOT.test(m.text())) return;
      if (m.type() === 'error' && /Content Security|Warning:|React/i.test(m.text())) errors.push(m.text());
    });
    await use(errors);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

async function check(page: Page, title: string) {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`), title).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${title}: ширина`).toBeLessThanOrEqual(0);
  shooting.add(page);
  await page.screenshot({ path: `e2e/shots/${test.info().project.name}-${title}.png`, fullPage: true });
  await page.evaluate(() => 0); // сообщения снимка уже дошли
  shooting.delete(page);
}

async function register(page: Page, login: string) {
  await page.getByLabel('Имя').fill('Дина');
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Пароль ещё раз', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Создать аккаунт' }).click();
  await expect(page.getByRole('heading', { name: 'Сохрани код восстановления' })).toBeVisible();
  return page.locator('.code output').innerText();
}
async function confirmCode(page: Page) {
  await page.getByLabel('Код сохранён').check();
  await page.getByRole('button', { name: 'Продолжить' }).click();
}
async function signIn(page: Page, login: string, password = PASSWORD) {
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
}
/** Аккаунт прежнего сайта: регистрация по его коду приглашения. */
async function oldAccount(request: APIRequestContext, login: string, ip: string) {
  const r = await request.post(`${API}/api/auth/register`, { data: { login, password: PASSWORD, invite: 'old-site' }, headers: { 'x-forwarded-for': ip } });
  expect(r.ok()).toBe(true);
  return (await r.json() as { token: string }).token;
}
async function invite(request: APIRequestContext, ip: string) {
  const login = name('admin');
  const token = await oldAccount(request, login, ip);
  execFileSync(process.env.PYTHON ?? 'python3', ['../tools/make_admin.py', login], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL } });
  const r = await request.post(`${API}/api/v1/admin/invites`, { data: {}, headers: { Authorization: `Bearer ${token}` } });
  return (await r.json() as { path: string }).path;
}

test('нынешний аккаунт входит и видит ссылку на свои курсы', async ({ page, request, ip }) => {
  const login = name('old');
  await oldAccount(request, login, ip);
  await page.goto('/');
  await check(page, 'главная');
  await page.goto('/login');
  await check(page, 'вход');
  await signIn(page, login, 'wrong password');
  await expect(page.getByRole('alert')).toHaveText('Неверный логин или пароль.');
  await signIn(page, login);
  await expect(page.getByRole('link', { name: 'Открыть курсы' })).toHaveAttribute('href', /python-backend-quest/);
  await check(page, 'главная-вошёл');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Твои курсы' })).toBeVisible();
});

test('регистрация, код восстановления и новый пароль', async ({ page }) => {
  const login = name('dina');
  await page.goto('/register');
  await check(page, 'регистрация');
  await page.getByRole('button', { name: 'Создать аккаунт' }).click();
  await expect(page.getByLabel('Логин')).toBeFocused();
  await expect(page.getByText('Введи логин.')).toBeVisible();
  await check(page, 'регистрация-ошибки');
  const code = await register(page, login);
  await check(page, 'код');
  await page.getByRole('button', { name: 'Продолжить' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Сначала сохрани код' })).toBeVisible();
  await confirmCode(page);
  await expect(page.getByRole('heading', { name: 'Привет, Дина' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Курсов пока нет' })).toBeVisible();

  await page.getByRole('link', { name: 'Профиль' }).click();
  await page.getByRole('button', { name: 'Выйти' }).click();
  await page.getByRole('link', { name: 'Забыли пароль?' }).click();
  await check(page, 'восстановление');
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Код восстановления').fill(code.toLowerCase().replaceAll('-', ' '));
  await page.getByLabel('Новый пароль', { exact: true }).fill('another long password');
  await page.getByLabel('Новый пароль ещё раз', { exact: true }).fill('another long password');
  await page.getByRole('button', { name: 'Сменить пароль и войти' }).click();
  await expect(page.locator('.code output')).not.toHaveText(code);
  await confirmCode(page);
  await expect(page.getByRole('heading', { name: 'Дина' })).toBeVisible(); // вернулся туда, откуда вышел: в профиль
});

test('профиль: имя, пояс, тема и пароль', async ({ page, request, ip }) => {
  const login = name('prof');
  await oldAccount(request, login, ip);
  await page.goto('/profile');
  await expect(page).toHaveURL(/\/login\?next=%2Fprofile/);
  await signIn(page, login);
  await expect(page).toHaveURL(/\/profile$/);
  await check(page, 'профиль');
  await page.getByLabel('Имя').fill('Марат');
  await page.getByLabel('Часовой пояс').selectOption('Asia/Almaty');
  await page.getByRole('button', { name: 'Сохранить' }).click();
  await expect(page.getByText('Сохранено.')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Марат' })).toBeVisible();

  const theme = () => page.evaluate(() => document.documentElement.dataset.theme);
  await page.getByText('Тёмная').click();
  expect(await theme()).toBe('dark');
  await page.getByText('Светлая').click();
  await page.reload();
  expect(await theme()).toBe('light');
  await expect(page.getByLabel('Часовой пояс')).toHaveValue('Asia/Almaty');

  const change = async (old: string) => {
    await page.getByLabel('Текущий пароль', { exact: true }).fill(old);
    await page.getByLabel('Новый пароль', { exact: true }).fill('another long password');
    await page.getByLabel('Новый пароль ещё раз', { exact: true }).fill('another long password');
    await page.getByRole('button', { name: 'Сменить пароль' }).click();
  };
  await change('wrong password');
  await expect(page.getByText('Текущий пароль неверный.')).toBeVisible(); // и вход при этом цел
  await change(PASSWORD);
  await expect(page.getByText('Пароль изменён.')).toBeVisible();
});

test('по приглашению регистрируется преподаватель', async ({ page, request, ip }) => {
  const path = await invite(request, ip);
  await page.goto(path);
  await check(page, 'приглашение');
  await page.getByRole('link', { name: 'Создать аккаунт' }).click();
  await register(page, name('teach'));
  await confirmCode(page);
  await page.getByRole('link', { name: 'Профиль' }).click();
  await expect(page.getByText('Преподаватель', { exact: true })).toBeVisible();
});

test('ученик принимает приглашение после входа', async ({ page, request, ip }) => {
  const login = name('pupil');
  await oldAccount(request, login, ip);
  await page.goto(await invite(request, ip));
  await page.getByRole('link', { name: 'У меня есть аккаунт' }).click();
  await signIn(page, login);
  await page.getByRole('button', { name: 'Принять приглашение' }).click();
  await expect(page).toHaveURL(/\/profile$/);
  await expect(page.getByText('Преподаватель', { exact: true })).toBeVisible();
});

test('нет сети: вход не теряется', async ({ page, request, ip }) => {
  const token = await oldAccount(request, name('net'), ip);
  await page.goto('/');
  await page.evaluate((t) => localStorage.setItem('apollo_token', t), token);
  await page.route(`${API}/api/v1/me`, (r) => r.abort());
  await page.reload();
  await expect(page.getByRole('alert')).toContainText('Нет связи с сервером');
  await page.unroute(`${API}/api/v1/me`);
  await page.getByRole('button', { name: 'Попробовать ещё раз' }).click();
  await expect(page.getByRole('heading', { name: 'Твои курсы' })).toBeVisible();
});

test('закрытая сессия, чужой адрес возврата и неизвестная страница', async ({ page, request, ip }) => {
  const login = name('sess');
  await page.goto('/');
  await page.evaluate(() => localStorage.setItem('apollo_token', 'pbq_old'));
  await page.goto('/profile');
  await expect(page.getByText('Сессия закончилась. Войди ещё раз.')).toBeVisible();
  await oldAccount(request, login, ip);
  await page.goto('/login?next=//evil.example');
  await signIn(page, login);
  await expect(page.getByRole('heading', { name: 'Твои курсы' })).toBeVisible();
  await page.goto('/нет-такой');
  await check(page, 'нет-страницы');
});

test('регистрация закрыта, а сервер просыпается долго', async ({ page }) => {
  await page.route(`${API}/api/v1/auth/registration`, async (route) => {
    await new Promise((r) => setTimeout(r, 2500));
    await route.fulfill({ json: { open: false, challenge: 'x', bits: 1 }, headers: { 'access-control-allow-origin': '*' } });
  });
  await page.goto('/register');
  await expect(page.getByText('Сервер просыпается.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Регистрация закрыта' })).toBeVisible();
});
