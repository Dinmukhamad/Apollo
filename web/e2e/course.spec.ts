import { crc32, deflateSync } from 'node:zlib';
import { type APIRequestContext, type Page } from '@playwright/test';
import { API, PASSWORD, admin, check, cutOff, expect, name, signIn, test } from './helpers';

/** Картинка нужного размера одним цветом. */
function png(width: number, height: number) {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]), size = Buffer.alloc(4), sum = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, sum]);
  };
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 2, 0, 0, 0]);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3, Buffer.from([255, 159, 10]))]);
  const rows = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', rows), chunk('IEND', Buffer.alloc(0))]);
}

/** Сам создаёт курсы и видит только их. Администратор может то же, что преподаватель. */
async function teacher(page: Page, request: APIRequestContext, ip: string) {
  const account = await admin(request, ip);
  await page.goto('/login?next=/teach');
  await signIn(page, account.login);
  await expect(page.getByRole('heading', { name: 'Мои курсы' })).toBeVisible();
  return account;
}
async function newCourse(page: Page, title: string) {
  await page.getByLabel('Название курса').fill(title);
  await page.getByRole('button', { name: 'Создать курс' }).click();
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
}
async function newLesson(page: Page, module: string, lesson: string) {
  await page.getByRole('button', { name: 'Модуль', exact: true }).click();
  await page.getByLabel('Название модуля').fill(module);
  await page.getByLabel('Название модуля').press('Enter');
  await page.getByLabel('Название урока').fill(lesson); // поле первого урока открывается само
  await page.getByLabel('Название урока').press('Enter');
  await expect(page).toHaveURL(/\/lessons\//);
  await expect(page.getByLabel('Название урока')).toHaveValue(lesson);
}
const editor = (page: Page) => page.getByRole('textbox', { name: 'Текст урока' });
const saved = (page: Page) => expect(page.getByText('Сохранено', { exact: true })).toBeVisible({ timeout: 10_000 });
/** Содержание курса: на телефоне оно на первой странице курса, на компьютере — всегда слева. */
async function toCourse(page: Page, course: string) {
  await expect(page.locator('.maker')).toBeVisible();
  const back = page.locator('.maker-back');
  if (await back.isVisible()) await back.click();
  else await page.getByRole('link', { name: 'Публикация' }).click();
  await expect(page.getByRole('heading', { level: 1, name: course })).toBeVisible();
}

test('курс создаётся в браузере, а правки не видны ученикам до публикации', async ({ page, request, ip }) => {
  test.setTimeout(90_000);
  await teacher(page, request, ip);
  await check(page, 'курсы-пусто');
  await newCourse(page, 'Основы Python');
  await check(page, 'курс-пустой');
  await newLesson(page, 'Первые шаги', 'Переменные');

  // текст с оформлением
  await editor(page).click();
  await page.keyboard.type('Переменная хранит значение. ');
  await page.getByRole('button', { name: 'Жирный' }).click();
  await page.keyboard.type('Имя');
  await page.getByRole('button', { name: 'Жирный' }).click();
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'Блок кода' }).click();
  await page.keyboard.type('name = "Дина"  # строка');
  await expect(page.locator('.tiptap .hljs-string')).toHaveText('"Дина"');
  await page.keyboard.press('ArrowDown');
  await page.getByRole('button', { name: 'Совет', exact: true }).click();
  await page.keyboard.type('Давай имена по смыслу.');

  // видео, картинка, файл
  await page.locator('#add-block').getByRole('button', { name: 'Видео' }).click();
  await page.getByLabel('Ссылка на видео').fill('https://evil.example/video');
  await expect(page.getByText('Подойдёт ссылка на ролик YouTube или Vimeo.')).toBeVisible();
  await page.getByLabel('Ссылка на видео').fill('https://youtu.be/dQw4w9WgXcQ');
  await page.getByLabel('Название видео').fill('Разбор примера');
  await page.locator('#add-block').getByRole('button', { name: 'Картинка' }).click();
  await page.getByLabel('Выбрать картинку').setInputFiles({ name: 'схема.png', mimeType: 'image/png', buffer: png(640, 280) });
  await expect(page.getByRole('img', { name: 'Загруженная картинка' })).toBeVisible();
  await page.locator('#add-block').getByRole('button', { name: 'Файл' }).click();
  await page.getByLabel('Выбрать файл').setInputFiles({ name: 'пример.py', mimeType: 'text/x-python', buffer: Buffer.from('print(1)') });
  await expect(page.getByText('пример.py, 1 КБ')).toBeVisible();
  await saved(page);
  await check(page, 'урок-редактор');

  // список замечаний ведёт прямо к месту
  await toCourse(page, 'Основы Python');
  await expect(page.getByRole('heading', { name: 'Перед публикацией: 2 замечания' })).toBeVisible();
  await check(page, 'публикация-замечания');
  await page.locator('.problems').getByRole('link', { name: 'Переменные' }).click();
  await expect(page.getByRole('region', { name: 'Блок 3 из 4: Картинка' })).toBeFocused();
  await page.getByLabel('Описание для тех, кто не видит картинку').fill('Стрелка от имени к значению');
  await toCourse(page, 'Основы Python');
  await page.locator('.outline').getByRole('link', { name: 'О курсе' }).click();
  await page.getByLabel('Коротко о курсе').fill('Первые программы за две недели.');
  await page.getByLabel('Чему научит').fill('Писать программы\nНаходить ошибки');
  await page.getByLabel('Сколько часов займёт').fill('12');
  await page.getByLabel('Загрузить обложку').setInputFiles({ name: 'фото.png', mimeType: 'image/png', buffer: png(2600, 1300) });
  await expect(page.getByRole('img', { name: 'Нынешняя обложка' })).toHaveJSProperty('naturalWidth', 2000); // большое фото уменьшается
  await saved(page);
  await check(page, 'о-курсе');

  await toCourse(page, 'Основы Python');
  await page.getByRole('button', { name: 'Опубликовать', exact: true }).click();
  await expect(page.getByText('Опубликована версия 1.')).toBeVisible();
  await check(page, 'опубликован');

  // глазами ученика
  await page.getByRole('link', { name: 'Посмотреть как ученик' }).click();
  await page.getByRole('link', { name: 'Видят ученики' }).click();
  await check(page, 'курс-ученик');
  await page.getByRole('link', { name: 'Переменные' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Переменные' })).toBeVisible();
  await expect(page.getByRole('img', { name: 'Стрелка от имени к значению' })).toHaveJSProperty('naturalWidth', 640);
  await expect(page.locator('.lesson .hljs-string')).toHaveText('"Дина"');
  await check(page, 'урок-ученик');
  // плеер появляется только по нажатию, правила безопасности страницы его пропускают; текст латиницей: Safari не узнаёт кодировку подставного ответа
  const player = page.waitForRequest('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?*');
  await page.route('https://www.youtube-nocookie.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<p>player</p>' }));
  await expect(page.locator('iframe')).toHaveCount(0);
  await page.getByRole('button', { name: /Смотреть на YouTube/ }).click();
  await player;
  await expect(page.frameLocator('iframe[title="Разбор примера"]').getByText('player')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: /пример\.py/ }).click();
  expect((await download).suggestedFilename()).toBe('пример.py');
  const liveUrl = page.url();

  // правка после публикации
  await page.getByRole('link', { name: 'Черновик' }).click();
  await page.getByRole('link', { name: 'В конструктор' }).click();
  await page.getByLabel('Название урока').fill('Переменные и типы');
  await editor(page).locator('p').first().click();
  await page.waitForTimeout(200); // первые мгновения после щелчка движок редактора сам ставит курсор; человек быстрее не нажмёт
  await page.keyboard.press('Home');
  await page.keyboard.type('НОВОЕ ');
  await saved(page);
  await page.goto(liveUrl);
  await expect(page.getByRole('heading', { level: 1, name: 'Переменные', exact: true })).toBeVisible();
  await expect(page.locator('.lesson')).not.toContainText('НОВОЕ');
  await page.getByRole('link', { name: 'Черновик' }).click();
  await expect(page.locator('.lesson')).toContainText('НОВОЕ Переменная хранит');
  await page.getByRole('link', { name: 'В конструктор' }).click();
  await toCourse(page, 'Основы Python');
  await expect(page.getByText('Твои новые правки им не видны')).toBeVisible();
  await page.getByRole('button', { name: 'Опубликовать правки' }).click();
  await expect(page.getByText('Опубликована версия 2.')).toBeVisible();
  await page.goto(liveUrl.replace('/view/1/', '/view/2/'));
  await expect(page.locator('.lesson')).toContainText('НОВОЕ');
  await page.goto(liveUrl);
  await expect(page.locator('.lesson')).not.toContainText('НОВОЕ'); // версия 1 не изменилась
});

test('структура: порядок, копия, удаление с возвратом', async ({ page, request, ip }) => {
  await teacher(page, request, ip);
  await newCourse(page, 'Структура');
  await newLesson(page, 'А', 'Один');
  await editor(page).fill('Текст');
  await saved(page);
  await toCourse(page, 'Структура');
  const outline = page.getByRole('navigation', { name: 'Курс' });
  const order = () => outline.locator('.outline-module, ol a').allInnerTexts();
  await outline.getByRole('button', { name: 'Урок в модуль «А»' }).click();
  await outline.getByLabel('Название урока').fill('Два');
  await outline.getByRole('button', { name: 'Добавить' }).click();
  await expect(page).toHaveURL(/\/lessons\//);
  await expect(page.getByLabel('Название урока')).toHaveValue('Два');
  await toCourse(page, 'Структура');
  await outline.getByRole('button', { name: 'Модуль', exact: true }).click();
  await outline.getByLabel('Название модуля').fill('Б');
  await outline.getByRole('button', { name: 'Добавить' }).click();
  await outline.getByLabel('Название урока').press('Escape');
  await expect.poll(order).toEqual(['А', 'Один', 'Два', 'Б']);

  await outline.getByRole('button', { name: 'Действия: Урок 1.1: Один' }).click();
  await check(page, 'структура');
  const down = outline.getByRole('button', { name: 'Ниже' });
  await down.focus();
  await page.keyboard.press('Enter');
  await expect.poll(order).toEqual(['А', 'Два', 'Один', 'Б']);
  await expect(down).toBeFocused(); // дальше можно нажимать, не ища кнопку заново
  const stored = page.waitForResponse((r) => r.url().endsWith('/order') && r.request().method() === 'PUT'
    && (r.request().postDataJSON() as { modules: { lessons: string[] }[] }).modules[1]?.lessons.length === 1);
  await page.keyboard.press('Enter');
  await expect.poll(order).toEqual(['А', 'Два', 'Б', 'Один']);
  await (await stored).finished();
  await page.reload();
  await expect.poll(order).toEqual(['А', 'Два', 'Б', 'Один']);

  await outline.getByRole('button', { name: /Действия: .*Один/ }).click();
  await outline.getByRole('button', { name: 'Удалить урок' }).click();
  await expect.poll(order).toEqual(['А', 'Два', 'Б']);
  await page.getByRole('button', { name: 'Вернуть' }).click();
  await expect.poll(order).toEqual(['А', 'Два', 'Б', 'Один']);
  await outline.getByRole('button', { name: /Действия: .*Один/ }).click();
  await outline.getByRole('button', { name: 'Сделать копию' }).click();
  await expect(page.getByLabel('Название урока')).toHaveValue('Один (копия)');
  await expect(editor(page)).toHaveText('Текст');

  await toCourse(page, 'Структура');
  await page.getByRole('button', { name: 'Удалить курс' }).click();
  await check(page, 'удаление');
  await page.getByRole('dialog').getByRole('button', { name: 'Удалить курс' }).click();
  await expect(page.getByRole('heading', { name: 'Создай первый курс' })).toBeVisible();
});

test('публикация ждёт правок структуры, даже если сервер отвечает медленно', async ({ page, request, ip }) => {
  await teacher(page, request, ip);
  await newCourse(page, 'Порядок');
  await newLesson(page, 'А', 'Один');
  await editor(page).fill('Текст');
  await saved(page);
  await toCourse(page, 'Порядок');
  const outline = page.getByRole('navigation', { name: 'Курс' });
  await outline.getByRole('button', { name: 'Урок в модуль «А»' }).click();
  await outline.getByLabel('Название урока').fill('Два');
  await outline.getByRole('button', { name: 'Добавить' }).click();
  await expect(page.getByLabel('Название урока')).toHaveValue('Два');
  await editor(page).fill('Текст');
  await saved(page);
  await toCourse(page, 'Порядок');
  await outline.getByRole('link', { name: 'О курсе' }).click();
  await page.getByLabel('Коротко о курсе').fill('Два урока.');
  await saved(page);
  await toCourse(page, 'Порядок');
  const publish = page.getByRole('button', { name: 'Опубликовать', exact: true });
  await expect(publish).toBeVisible();

  await page.route(`${API}/api/v1/teach/courses/*/order`, async (route) => {
    await new Promise((done) => setTimeout(done, 1500));
    await route.fallback();
  });
  await outline.getByRole('button', { name: 'Действия: Урок 1.1: Один' }).click();
  await outline.getByRole('button', { name: 'Ниже' }).click();
  await publish.click();
  await expect(page.getByText('Опубликована версия 1.')).toBeVisible();
  await page.getByRole('link', { name: 'Версия 1' }).click();
  await expect(page.getByRole('heading', { name: 'Программа' })).toBeVisible();
  await expect(page.locator('main').getByRole('link', { name: /^(Один|Два)$/ })).toHaveText(['Два', 'Один']);
});

test('обрыв связи и вторая вкладка не теряют текст', async ({ page, request, ip, context }) => {
  test.setTimeout(60_000);
  await teacher(page, request, ip);
  await newCourse(page, 'Связь');
  await newLesson(page, 'М', 'Урок');
  await editor(page).fill('Первый текст');
  await saved(page);

  const restore = await cutOff(page, `${API}/api/v1/teach/lessons/**`);
  await editor(page).fill('Набрано без сети');
  await expect(page.getByRole('alert').filter({ hasText: 'Нет связи с сервером' })).toBeVisible();
  // вкладку закрыли, не дождавшись связи: текст остался в браузере и дослался потом
  page.on('dialog', (d) => d.accept());
  const url = page.url();
  await page.goto('about:blank');
  await restore();
  await page.goto(url);
  await expect(editor(page)).toHaveText('Набрано без сети');
  await saved(page);

  const second = await context.newPage();
  await second.goto(url);
  await expect(editor(second)).toHaveText('Набрано без сети');
  await editor(second).fill('Из второй вкладки');
  await saved(second);
  await editor(page).fill('Из первой вкладки');
  await expect(page.getByText('Это место изменили в другой вкладке')).toBeVisible();
  await check(page, 'конфликт');
  await page.getByRole('button', { name: 'Оставить мою' }).click();
  await saved(page);
  await editor(second).fill('Ещё из второй');
  await second.getByRole('button', { name: 'Открыть новую версию' }).click();
  await expect(editor(second)).toHaveText('Из первой вкладки');
});

test('вставленная разметка очищается, и сервер её принимает', async ({ page, request, ip }) => {
  await teacher(page, request, ip);
  await newCourse(page, 'Вставка');
  await newLesson(page, 'М', 'Урок');
  await editor(page).click();
  await editor(page).evaluate((el) => {
    const data = new DataTransfer();
    data.setData('text/html', `<h1 style="color:red" onclick="alert(1)">Глава</h1><p>Текст <a href="javascript:alert(1)">плохая</a> <a href="https://example.com" onclick="x()">хорошая</a>
      <img src=x onerror="document.title='взлом'"><script>document.title='взлом'</script></p><iframe src="https://evil.example"></iframe><blockquote>Цитата</blockquote>
      <table><tr><th colspan="2" style="width:900px">Шапка</th></tr><tr><td>1</td><td><h2>2</h2></td></tr></table><ul><li><h2>Пункт</h2></li></ul>`);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(editor(page)).toContainText('Шапка');
  await saved(page);
  await page.getByRole('link', { name: 'Как видит ученик' }).click();
  const lesson = page.locator('.lesson');
  await expect(lesson).toContainText('Пункт');
  await expect(lesson.getByRole('heading', { level: 2, name: 'Глава' })).toBeVisible();
  await expect(lesson.getByRole('link')).toHaveText(['хорошая']);
  await expect(lesson.locator('img, script, iframe, [style], [onclick]')).toHaveCount(0);
  await expect(page).toHaveTitle(/^Урок/);
  await check(page, 'вставка');
});

test('приглашение преподавателя: создать и отозвать', async ({ page, request, ip }) => {
  const account = await admin(request, ip);
  await page.goto('/login?next=/admin/invites');
  await signIn(page, account.login, PASSWORD);
  const note = name('Для Айгерим');
  await page.getByLabel('Для кого').fill(note);
  await page.getByRole('button', { name: 'Создать ссылку' }).click();
  await expect(page.locator('.invite-link output')).toHaveText(/\/invite\/.{20,}/);
  await check(page, 'приглашения');
  const row = page.getByRole('listitem').filter({ hasText: note });
  await expect(row).toContainText('Действует');
  await row.getByRole('button').click();
  await expect(row).toContainText('Отозвано');
});

test('ученик не видит конструктор', async ({ page, request, ip }) => {
  const login = name('student');
  const r = await request.post(`${API}/api/auth/register`, { data: { login, password: PASSWORD, invite: 'old-site' }, headers: { 'x-forwarded-for': ip } });
  expect(r.ok()).toBe(true);
  await page.goto('/login?next=/teach');
  await signIn(page, login);
  await expect(page.getByRole('heading', { name: 'Такой страницы нет' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Мои курсы' })).toHaveCount(0);
});
