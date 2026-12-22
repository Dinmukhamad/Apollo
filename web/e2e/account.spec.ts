import { API, PASSWORD, check, confirmCode, expect, invite, name, oldAccount, register, signIn, test } from './helpers';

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
  await expect(page.getByRole('link', { name: 'Открыть прежний сайт' })).toHaveAttribute('href', /python-backend-quest/);
  await check(page, 'главная-вошёл');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Python Backend и English' })).toBeVisible();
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
  await expect(page.getByText('Ты пока не записан ни на один курс.')).toBeVisible();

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
  await expect(page.getByRole('heading', { name: 'Python Backend и English' })).toBeVisible();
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
  await expect(page.getByRole('heading', { name: 'Python Backend и English' })).toBeVisible();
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
