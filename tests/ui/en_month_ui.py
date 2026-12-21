"""English, новый курс: месяц из документа владельца. «Сегодня», урок (фразы дня, задания T1–T4 и бонус), проверка Claude
(подменённый /api/en/check), повтор на следующий день за половину XP, бонус-разговор, босс и награда, ролевая игра,
карточки, таблица XP и карточка курса на «Моих курсах». API подменён (FakeAPI в common.py).

Движки — PW_ENGINES (по умолчанию chromium,webkit)."""
import os
import sys

from playwright.sync_api import sync_playwright

from common import FakeAPI, check, page, res

SITE = 'http://127.0.0.1:8765/'
T1 = ["I'm from Almaty.", 'I work in sales.', "I'm learning English.", 'Nice to meet you.', 'I study Information Systems.']
sent = lambda api, path: [b for m, p_, b in api.log if p_ == path and m == 'POST']


def submit(pg, tid, ok=True):
    pg.click(f'#t-{tid} [data-act="submit"]')
    pg.wait_for_selector(f'#t-{tid} .verdict.{"ok" if ok else "bad"}')


with sync_playwright() as p:
    for eng in [getattr(p, n) for n in os.environ.get('PW_ENGINES', 'chromium,webkit').split(',')]:
        E = eng.name
        b = eng.launch()
        api = FakeAPI()
        c, pg, errs = page(b, api, 'me')
        pg.goto(SITE + 'english.html'); pg.wait_for_selector('main .steps-bar')
        tabs = [t.strip() for t in pg.locator('#tabs .tab').all_inner_texts()]
        check(f"{E}: вкладки — Сегодня, Месяц, Карточки, Прогресс", tabs == ['Сегодня', 'Месяц', 'Карточки', 'Прогресс'], tabs)
        main = pg.locator('main').inner_text()
        check(f"{E}: «Сегодня» — день 1 из 20 «About me», звание «Стажёр»", 'день 1 из 20' in main and 'About me' in main and 'Стажёр' in main, main[:200])

        # урок: фразы дня и задания
        pg.click('main a.btn-main[href="#m1d1"]'); pg.wait_for_selector('#t-W1D1-T1')
        check(f"{E}: урок — 6 фраз дня с озвучкой, задания T1–T4 и бонус",
              pg.locator('details.phrases tbody tr').count() == 6 and pg.locator('details.phrases [data-act="say"]').count() == 6
              and pg.locator('section.task').count() == 5 and pg.locator('#bar a').count() == 5)
        check(f"{E}: T1 — пять полей, по пункту на перевод", pg.locator('#t-W1D1-T1 input[data-input="item"]').count() == 5)

        # T1: ответ по пунктам → проверка → зачёт
        for i, x in enumerate(T1):
            pg.fill(f'[id="it-m1:W1D1-T1-{i}"]', x)
        submit(pg, 'W1D1-T1')
        body = sent(api, '/api/en/check')[-1]
        check(f"{E}: T1 уходит на проверку — месяц, номер задания и ответ по пунктам",
              body == {'month': 1, 'task_id': 'W1D1-T1', 'answer': '\n'.join(f'{i + 1}) {x}' for i, x in enumerate(T1))}, body)
        v = pg.locator('#t-W1D1-T1 .verdict').inner_text()
        check(f"{E}: разбор — 8/10, «Зачёт · +10 XP», критерии, ошибка и произношение",
              '8' in v and 'Зачёт · +10 XP' in v and 'I work in sales' in v and 'fork → work' in v and 'не меньше 40 слов' in v, v[:240])
        check(f"{E}: XP — 10, поля закрыты, виден ключ",
              pg.evaluate("xpTotal()") == 10 and pg.get_attribute('[id="it-m1:W1D1-T1-0"]', 'readonly') is not None
              and pg.locator('#t-W1D1-T1 summary', has_text='Ключ').count() == 1)
        check(f"{E}: ошибка из проверки — в банке ошибок и в карточках",
              pg.evaluate("Object.values(state.errors).some(e=>e.better==='I work in sales')&&Object.values(state.cards).some(c=>c.ru==='Исправь: I am work in sales')"))
        hud = pg.locator('#hudStats').inner_text()
        check(f"{E}: шапка — «Стажёр», 10/700 XP", 'Стажёр' in hud and '10/700' in hud, hud)

        # T2: сцена — поиск на YouTube по английскому названию, счётчик слов
        href = pg.get_attribute('#t-W1D1-T2 .scene a', 'href') or ''
        check(f"{E}: сцена — ссылка на поиск YouTube по английскому названию", href.startswith('https://www.youtube.com/results?search_query=') and 'Harry%20Potter' in href, href)
        pg.fill('[id="ans-m1:W1D1-T2"]', "Hello, I'm Ron. Harry is a wizard. Ron is his friend. They are on the train.")
        check(f"{E}: счётчик слов под ответом", pg.locator('[id="wc-m1:W1D1-T2"]').inner_text() == '16 слов', pg.locator('[id="wc-m1:W1D1-T2"]').inner_text())
        submit(pg, 'W1D1-T2')

        # T3: не сдано → повтор только завтра
        api.en_scores = [5]
        pg.fill('[id="ans-m1:W1D1-T3"]', 'My name is Dinmukhamad. I am work in sales.')
        submit(pg, 'W1D1-T3', ok=False)
        t3 = pg.locator('#t-W1D1-T3').inner_text()
        check(f"{E}: T3 не сдан — «Не сдано», повтор завтра за половину XP, кнопки нет",
              'Не сдано' in t3 and 'Повтор — завтра' in t3 and '+15' in t3 and pg.locator('#t-W1D1-T3 [data-act="submit"]').count() == 0, t3[-300:])
        check(f"{E}: за несданное XP нет", pg.evaluate("xpTotal()") == 30)

        # T4 — и урок сделан: фразы дня в карточках, огонёк дня
        for i, x in enumerate(['am', 'is', 'are', 'I work in sales.', 'Are you from Almaty?']):
            pg.fill(f'[id="it-m1:W1D1-T4-{i}"]', x)
        submit(pg, 'W1D1-T4')
        check(f"{E}: все задания сданы на проверку — урок сделан, фразы дня в карточках, огонёк",
              pg.evaluate("rec('m1d1:complete').done===true&&Object.values(state.cards).some(c=>c.en==='Nice to meet you.')&&!!state.days[today()]"))

        # бонус: разговор с Claude на сайте — начало разговора из документа
        pg.fill('[id="say-m1:W1D1-B"]', 'Hi! I am work in sales.')
        pg.click('#t-W1D1-B [data-act="send"]')
        pg.wait_for_function("[...document.querySelectorAll('#t-W1D1-B .bubble:not(.me)')].some(b=>b.textContent.includes('Correction'))")
        talk = sent(api, '/api/en/talk')[-1]
        check(f"{E}: бонус — Claude получает начало разговора урока и реплику",
              talk['scenario'].startswith('Talk to me in simple English (A2). Topic: meeting a new colleague.') and talk['level'] == 'A2'
              and talk['history'] == [{'who': 'me', 'text': 'Hi! I am work in sales.'}], talk)
        check(f"{E}: разговор сохраняется в записях", pg.evaluate("rec('m1:W1D1-B').log.length") == 2)

        # «Сегодня»: урок дня сделан, повтор — завтра
        pg.evaluate("location.hash='today'"); pg.wait_for_selector('#streak-tile')
        main = pg.locator('main').inner_text()
        check(f"{E}: «Сегодня» — урок дня сделан, завтра день 2, повтор T3 завтра",
              'Урок дня сделан' in main and 'день 2' in main and 'Повтор завтра: W1D1-T3' in main, main[:400])

        # на следующий день: сначала повтор, зачёт — половина XP
        pg.evaluate("""()=>{const back=x=>({...x,at:addDays(today(),-1)});const r=rec('m1:W1D1-T3');setRec('m1:W1D1-T3',{tries:r.tries.map(back)});
          for(const [k,v] of Object.entries(state.steps))if(k.endsWith(':complete'))state.steps[k]=back(v);state.days={};render()}""")
        pg.wait_for_selector('.debts')
        debts = pg.locator('.debts').inner_text()
        check(f"{E}: назавтра — «Сначала — повтор»: W1D1-T3, было 5/10, +15 XP", 'W1D1-T3' in debts and '5/10' in debts and '+15 XP' in debts, debts)
        pg.click('.debts a.day-row'); pg.wait_for_selector('#t-W1D1-T3 [data-act="submit"]')
        check(f"{E}: в задании — предупреждение о половине XP", 'половина XP (+15)' in pg.locator('#t-W1D1-T3').inner_text())
        pg.fill('[id="ans-m1:W1D1-T3"]', 'My name is Dinmukhamad. I work in sales.')
        submit(pg, 'W1D1-T3')
        check(f"{E}: зачёт с повтора — +15 XP, две попытки", pg.evaluate("xpTotal()") == 55 and pg.evaluate("rec('m1:W1D1-T3').tries.length") == 2
              and 'Зачёт · +15 XP' in pg.locator('#t-W1D1-T3 .verdict').inner_text())

        # прогресс: таблица XP — каждая сдача
        pg.evaluate("location.hash='progress'"); pg.wait_for_selector('.xp-table')
        rows = pg.locator('.xp-table tbody tr').all_inner_texts()
        check(f"{E}: таблица XP — 5 сдач, несданная с 5/10 и нулём", len(rows) == 5 and any('W1D1-T3' in r and '5/10' in r for r in rows), rows)
        check(f"{E}: прогресс — звание и лестница званий", pg.locator('.ranks li').count() == 7 and pg.locator('.ranks li.now').inner_text().startswith('Стажёр'))

        # босс недели: монолог и тест сданы — награда
        pg.evaluate("location.hash='m1d5'"); pg.wait_for_selector('#t-W1D5-BOSS1')
        pg.fill('[id="ans-m1:W1D5-BOSS1"]', 'My name is Dinmukhamad. ' * 20)
        submit(pg, 'W1D5-BOSS1')
        for i in range(10):
            pg.fill(f'[id="it-m1:W1D5-TEST-{i}"]', 'Answer.')
        submit(pg, 'W1D5-TEST')
        reward = pg.locator('section.reward').inner_text() if pg.locator('section.reward').count() else ''
        check(f"{E}: босс сдан — награда «заслужена», +100 и +20 XP", 'заслужена' in reward and 'Гарри Поттера' in reward and pg.evaluate("xpTotal()") == 175, reward)

        # ролевая игра (день 15): разговор → «Взять мои реплики» → проверка реплик
        pg.evaluate("location.hash='m1d15'"); pg.wait_for_selector('#t-W3D15-BOSS1')
        for line in ('Hello! Is it a good time to talk?', "I'm calling about studying abroad."):
            pg.fill('[id="say-m1:W3D15-BOSS1"]', line); pg.click('#t-W3D15-BOSS1 [data-act="send"]')
            pg.wait_for_function(f"(rec('m1:W3D15-BOSS1').log||[]).length==={2 if line.startswith('Hello') else 4}")
        check(f"{E}: ролевая игра — Claude играет родителя из начала разговора", 'You are a parent in Almaty' in sent(api, '/api/en/talk')[-1]['scenario'])
        pg.click('#t-W3D15-BOSS1 [data-act="takeLines"]')
        lines = pg.input_value('[id="ans-m1:W3D15-BOSS1"]')
        submit(pg, 'W3D15-BOSS1')
        check(f"{E}: на проверку уходят только мои реплики, по строке", lines == "Hello! Is it a good time to talk?\nI'm calling about studying abroad."
              and sent(api, '/api/en/check')[-1]['answer'] == lines, lines)

        # месяц: недели, дни, награды
        pg.evaluate("location.hash='month'"); pg.wait_for_selector('.day-row')
        check(f"{E}: «Месяц» — 4 недели, 20 дней, памятка и промпт проверки",
              pg.locator('a.day-row').count() == 20 and pg.locator('details.guide').count() == 2 and 'Награда месяца' in pg.locator('main').inner_text())

        # карточка курса на «Моих курсах»
        pg.wait_for_function("!box.dirty", timeout=8000)
        pg.goto(SITE + '#courses'); pg.wait_for_selector('#course-english')
        card = pg.locator('article', has=pg.locator('#course-english')).inner_text()
        check(f"{E}: «Мои курсы» — день 2 «My job», пройдено 2 из 20 уроков, звание и XP",
              'День 2 · My job' in card and 'Пройдено 2 из 20 уроков' in card and 'Стажёр' in card and '275 XP' in card, card[:400])
        check(f"{E}: нет ошибок JS", not errs, errs[:2])
        c.close(); b.close()
print(f"\n{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
