import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { expect, test as base, type APIRequestContext, type Page } from '@playwright/test';
import { API } from '../playwright.config';

export { API, expect };

export const PASSWORD = 'correct horse battery';
export const name = (prefix: string) => `${prefix}-${randomBytes(5).toString('hex')}`;

/* Снимок экрана вставляет в страницу свой стиль, и Safari сообщает, что CSP его запретил. Это не ошибка сайта:
   пропускаем только такое сообщение и только во время снимка. */
const shooting = new WeakSet<Page>();
const FROM_SHOT = /^Refused to apply a stylesheet because its hash/;

/** Обрыв связи: запросы к адресу не доходят, пока не вызвать возвращённую функцию.
    Safari пишет об оборванном запросе как об ошибке страницы: пропускаем только это сообщение и только на время обрыва. */
const cut = new WeakSet<Page>();
const FROM_CUT = /due to access control checks\.$/;
/** Связь в этом тесте рвётся не через cutOff: с этого места сообщения Safari об оборванных запросах — не ошибка. */
export const breaksConnection = (page: Page) => { cut.add(page); };
export async function cutOff(page: Page, url: string) {
  cut.add(page);
  await page.route(url, (route) => route.abort());
  return async () => { await page.unroute(url); cut.delete(page); };
}

/* У каждого теста свой адрес: иначе сработает ограничение регистраций с одного адреса. Ошибки страницы — провал теста. */
export const test = base.extend<{ ip: string; errors: string[] }>({
  // eslint-disable-next-line no-empty-pattern
  ip: async ({}, use) => { await use(`10.${[...randomBytes(3)].join('.')}`); },
  errors: [async ({ page, ip }, use) => {
    await page.route(`${API}/**`, (route) => route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': ip } }));
    const errors: string[] = [];
    let leaving = false; // переход обрывает незаконченные запросы прежней страницы, Safari и это записывает в ошибки
    page.on('request', (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) leaving = true; });
    page.on('domcontentloaded', () => { leaving = false; });
    page.on('pageerror', (e) => { if (!((cut.has(page) || leaving) && FROM_CUT.test(e.message))) errors.push(e.message); });
    page.on('console', (m) => {
      if (shooting.has(page) && FROM_SHOT.test(m.text())) return;
      if (m.type() === 'error' && /Content Security|Warning:|React/i.test(m.text())) errors.push(m.text());
    });
    await use(errors);
    expect(errors).toEqual([]);
  }, { auto: true }],
});

export async function check(page: Page, title: string) {
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(', ')}`), title).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${title}: ширина`).toBeLessThanOrEqual(0);
  await page.evaluate(() => scrollTo(0, 0)); // иначе закреплённые панели попадут в середину снимка
  shooting.add(page);
  await page.screenshot({ path: `e2e/shots/${test.info().project.name}-${title}.png`, fullPage: true });
  await page.evaluate(() => 0); // сообщения снимка уже дошли
  shooting.delete(page);
}

export async function register(page: Page, login: string) {
  await page.getByLabel('Имя').fill('Дина');
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Пароль ещё раз', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: 'Создать аккаунт' }).click();
  // задача против ботов решается случайное время: обычно секунду-две, изредка дольше пяти
  await expect(page.getByRole('heading', { name: 'Сохрани код восстановления' })).toBeVisible({ timeout: 20_000 });
  return page.locator('.code output').innerText();
}
export async function confirmCode(page: Page) {
  await page.getByLabel('Код сохранён').check();
  await page.getByRole('button', { name: 'Продолжить' }).click();
}
export async function signIn(page: Page, login: string, password = PASSWORD) {
  await page.getByLabel('Логин').fill(login);
  await page.getByLabel('Пароль', { exact: true }).fill(password);
  await page.getByRole('button', { name: 'Войти' }).click();
}
/** Аккаунт прежнего сайта: регистрация по его коду приглашения. */
export async function oldAccount(request: APIRequestContext, login: string, ip: string) {
  const r = await request.post(`${API}/api/auth/register`, { data: { login, password: PASSWORD, invite: 'old-site' }, headers: { 'x-forwarded-for': ip } });
  expect(r.ok()).toBe(true);
  return (await r.json() as { token: string }).token;
}
/** Администратор: его назначает команда на сервере, как и в жизни. */
export async function admin(request: APIRequestContext, ip: string) {
  const login = name('admin');
  const token = await oldAccount(request, login, ip);
  execFileSync(process.env.PYTHON ?? 'python3', ['../tools/make_admin.py', login], { env: { ...process.env, DATABASE_URL: process.env.TEST_DATABASE_URL } });
  return { login, token };
}
export async function invite(request: APIRequestContext, ip: string) {
  const { token } = await admin(request, ip);
  const r = await request.post(`${API}/api/v1/admin/invites`, { data: {}, headers: { Authorization: `Bearer ${token}` } });
  return (await r.json() as { path: string }).path;
}
