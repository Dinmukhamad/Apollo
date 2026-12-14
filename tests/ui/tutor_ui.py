"""ИИ-наставник в кружке (public/tutor.js + public/focus.js): кружок открывает чат, таймер — полоской сверху окна.
Наставник видит, где ученик (урок курса и шаг, шаг занятия, часть дня английского), текст экрана и его ответ; переписка —
одна на аккаунт, на сервере (/api/tutor — подменный сервер tests/ui/common.py с готовым ответом). Пишет только в ответ."""
from common import *

SITE = 'http://127.0.0.1:8765/'
tap = lambda pg, sel: pg.locator(sel).first.dispatch_event('click')  # WebKit без активного экрана не принимает настоящие клики
sent = lambda api: [b for m, p, b in api.log if p == '/api/tutor' and m == 'POST']
gets = lambda api: sum(1 for m, p, b in api.log if p == '/api/tutor' and m == 'GET')
PANEL = "(()=>{const r=document.querySelector('.focus-panel').getBoundingClientRect(),c=document.querySelector('.focus-btn').getBoundingClientRect(),h=document.querySelector('.hud').getBoundingClientRect();return [r.left,r.top,r.right,r.bottom,c.top,h.bottom,innerWidth,innerHeight]})()"


def ask(pg, text, enter=True):
    pg.fill('.tu-field textarea', text)
    if enter: pg.focus('.tu-field textarea'); pg.keyboard.press('Enter')
    else: tap(pg, '.tu-send')


with sync_playwright() as p:
    for eng in (p.chromium, p.webkit):
        E = eng.name; api = FakeAPI(); b = eng.launch()
        c, pg, errs = page(b, api, 'me')
        pg.goto(SITE + '#u9-6/2'); pg.wait_for_selector('#focusFab:not([hidden])'); pg.wait_for_selector('.ls-opt'); pg.wait_for_timeout(300)
        cls = pg.get_attribute('#focusFab', 'class')
        check(f"{E}: кружок без блока — значок наставника", 'chat' in cls and 'idle' in cls and pg.locator('.focus-btn .focus-spark').is_visible() and 'ИИ-наставник' in pg.get_attribute('.focus-btn', 'aria-label'), cls)
        check(f"{E}: сам наставник не пишет и окно не открывает", pg.locator('.focus-panel').is_hidden() and gets(api) == 0 and 'unread' not in cls)
        # открыть: голова, «Видит: …», приветствие с местом и быстрыми вопросами; полоска таймера
        tap(pg, '.focus-btn'); pg.wait_for_selector('.focus-panel:not([hidden]) .tu-hello .tu-chips')
        where = pg.locator('[data-fp-where]').inner_text()
        check(f"{E}: нажал на кружок — окно наставника, видит урок 9.6 и шаг", where == 'Видит: Урок 9.6 «Форматирование строк» · шаг 2 из 12' and gets(api) == 1, where)
        check(f"{E}: пустой чат — приветствие с местом и 3 быстрых вопроса", 'шаг 2 из 12' in pg.locator('.tu-hello').inner_text() and pg.locator('.tu-chips button').count() == 3)
        check(f"{E}: сверху — фокус-блок «Начать», блок не идёт", 'Фокус-блок · 25 мин' in pg.locator('.fp-timer').inner_text() and pg.locator('.fp-timer [data-focus="start"]').count() == 1 and not pg.evaluate("StepFocus.running()"))
        # вопрос: место, текст экрана и выбранный вариант уходят вместе с ним
        pg.locator('.ls-opt input').nth(2).check()
        ask(pg, 'почему тут две пары {}?'); pg.wait_for_selector('.tu-msg.ai .tu-bub pre')
        body = sent(api)[-1]
        check(f"{E}: Enter отправляет вопрос с местом, курсом и текстом экрана", body['text'] == 'почему тут две пары {}?' and body['course'] == 'py' and body['lang'] == 'ru'
              and body['place'] == 'Урок 9.6 «Форматирование строк» · шаг 2 из 12' and "planet = 'Arrakis'" in body['page'] and 'раздел «Строковый тип данных»' in body['page'], body['place'])
        check(f"{E}: …и выбранный вариант ответа", body['work'] == 'Выбрано: The desert planet Arrakis, rich in valuable spice, is exploited by cruel Harkonnens.', body['work'])
        ai = pg.locator('.tu-msg.ai .tu-bub').last
        check(f"{E}: ответ с оформлением: код блоком, `код`, **главное**, список", ai.locator('pre code').inner_text() == "print('{} и {}'.format(1, 2))"
              and ai.locator('b').inner_text() == 'по порядку' and ai.locator('li').count() == 2 and ai.locator('p code').first.inner_text() == 'format', ai.inner_html()[:200])
        check(f"{E}: свой вопрос — справа, над ним — где он задан", pg.locator('.tu-msg.me .tu-bub').last.inner_text() == 'почему тут две пары {}?' and 'шаг 2 из 12' in pg.locator('.tu-place').last.inner_text())
        check(f"{E}: поле пустое, корзина появилась", pg.input_value('.tu-field textarea') == '' and pg.locator('[data-tu="clear"]').count() == 1)
        # стрелки в поле двигают курсор, а не шаги урока; Shift+Enter — новая строка
        pg.fill('.tu-field textarea', 'abc'); pg.focus('.tu-field textarea')
        for k in ('ArrowLeft', 'ArrowRight', 'ArrowLeft'): pg.keyboard.press(k)
        pg.keyboard.press('Shift+Enter'); pg.wait_for_timeout(150)
        check(f"{E}: ← → в поле не листают урок, Shift+Enter — новая строка", pg.evaluate("RL.step") == 1 and pg.input_value('.tu-field textarea') == 'ab\nc' and len(sent(api)) == 1, pg.input_value('.tu-field textarea'))
        pg.fill('.tu-field textarea', '')
        # таймер из окна: окно остаётся, кружок показывает время, набранный текст не пропадает
        pg.fill('.tu-field textarea', 'черновик вопроса')
        tap(pg, '.fp-timer [data-focus="start"]'); pg.wait_for_selector('#focusFab.run'); pg.wait_for_timeout(2200)
        strip = pg.locator('.fp-timer').inner_text()
        check(f"{E}: «Начать» в окне — блок идёт, окно открыто, в полоске остаток", pg.locator('.focus-panel').is_visible() and ('24:5' in strip or '25:00' in strip) and 'фокус' in strip
              and pg.locator('.focus-num').inner_text() in ('24:58', '24:57', '24:59'), strip)
        check(f"{E}: пока идёт блок, чат и набранный текст на месте", pg.input_value('.tu-field textarea') == 'черновик вопроса' and pg.locator('.tu-msg.ai').count() == 1)
        tap(pg, '.fp-timer [data-focus="stop"]'); pg.wait_for_selector('.fp-timer [data-focus="stop-yes"]')
        check(f"{E}: «Остановить» спрашивает в полоске, первая — «Продолжить»", pg.locator('.fp-timer button').first.inner_text() == 'Продолжить' and 'Остановить блок?' in pg.locator('.fp-timer').inner_text())
        tap(pg, '.fp-timer [data-focus="stop-yes"]'); pg.wait_for_timeout(200)
        check(f"{E}: блок остановлен, окно наставника открыто", not pg.evaluate("StepFocus.running()") and pg.locator('.focus-panel').is_visible() and 'idle' in pg.get_attribute('#focusFab', 'class'))
        pg.fill('.tu-field textarea', '')
        # сбой: вопрос остаётся с «Повторить», после — уходит
        api.tutor_fail = (502, 'Нет связи с Anthropic. Попробуй позже.')
        ask(pg, 'а если три?', enter=False); pg.wait_for_selector('.tu-fail')
        check(f"{E}: ответа нет — понятная причина и «Повторить»", 'Не получилось спросить: Нет связи с Anthropic' in pg.locator('.tu-fail').inner_text() and pg.locator('[data-tu="retry"]').count() == 1, pg.locator('.tu-fail').inner_text())
        api.tutor_fail = None
        tap(pg, '[data-tu="retry"]'); pg.wait_for_function("document.querySelectorAll('.tu-msg.ai').length===2")
        check(f"{E}: «Повторить» — тот же вопрос ушёл, ответ пришёл", sent(api)[-1]['text'] == 'а если три?' and pg.locator('.tu-fail').count() == 0)
        # переписка — с сервера: после перезагрузки она на месте
        pg.reload(); pg.wait_for_selector('#focusFab:not([hidden])'); tap(pg, '.focus-btn'); pg.wait_for_function("document.querySelectorAll('.tu-msg.ai').length===2")
        check(f"{E}: после перезагрузки переписка на месте (с сервера)", [x.strip() for x in pg.locator('.tu-msg.me').all_inner_texts()] == ['почему тут две пары {}?', 'а если три?'])
        check(f"{E}: Esc в окне закрывает его", (pg.focus('.tu-field textarea') or pg.keyboard.press('Escape') or True) and pg.locator('.focus-panel').is_hidden())
        # очистить: спрашивает, потом — пустой чат и на сервере пусто
        tap(pg, '.focus-btn'); pg.wait_for_selector('[data-tu="clear"]'); tap(pg, '[data-tu="clear"]'); pg.wait_for_selector('[data-tu="clear-yes"]')
        check(f"{E}: корзина сначала спрашивает", 'Очистить всю переписку' in pg.locator('.tu-bar').inner_text())
        tap(pg, '[data-tu="clear-yes"]'); pg.wait_for_selector('.tu-hello .tu-chips')
        check(f"{E}: переписка очищена и на сервере", api.tutor['me'] == [] and pg.locator('.tu-msg').count() == 0)
        # ответ пришёл, когда окно уже закрыто, — точка на кружке; открыл — точки нет
        pg.evaluate("document.querySelector('[data-tu-ask]').click();document.querySelector('.focus-panel .focus-x').click()")
        pg.wait_for_function("document.querySelector('#focusFab').classList.contains('unread')")
        check(f"{E}: быстрый вопрос ушёл; ответ при закрытом окне — точка на кружке", sent(api)[-1]['text'] == 'Объясни, о чём этот шаг и что здесь нужно понять.' and 'новый ответ' in pg.get_attribute('.focus-btn', 'aria-label'))
        tap(pg, '.focus-btn'); pg.wait_for_selector('.focus-panel:not([hidden])')
        check(f"{E}: открыл — точка пропала", 'unread' not in pg.get_attribute('#focusFab', 'class'))
        check(f"{E}: в окне нет слов про базу и устройство", not FORBIDDEN.search(pg.locator('.focus-panel').inner_text()), FORBIDDEN.search(pg.locator('.focus-panel').inner_text()))
        # шаг занятия недели: место — занятие и шаг, с ним уходит код из редактора
        pg.goto(SITE + '#w7d1'); pg.wait_for_selector('#lessonPage #lessonSteps .sq')
        code = pg.evaluate("STEPS(7,0).findIndex(x=>x[2]==='code')"); key = pg.evaluate(f"STEPS(7,0)[{code}][0]")
        pg.evaluate(f"setStep({code})"); pg.wait_for_selector(f'#pane-{key} textarea.editor')
        pg.fill(f'#pane-{key} textarea.editor', 'n = int(input())\nprint(n * 2)')
        if pg.locator('.focus-panel').is_hidden(): tap(pg, '.focus-btn')
        pg.wait_for_selector('.focus-panel:not([hidden])')
        pg.wait_for_function("document.querySelector('[data-fp-where]').textContent.startsWith('Видит: Занятие 7.1')", timeout=5000)  # окно сверяется с экраном раз в секунду
        title = pg.evaluate(f"STEPS(7,0)[{code}][1]")
        check(f"{E}: занятие 7.1 — видит занятие и шаг", pg.locator('[data-fp-where]').inner_text().startswith('Видит: Занятие 7.1 «') and title in pg.locator('[data-fp-where]').inner_text(), pg.locator('[data-fp-where]').inner_text())
        ask(pg, 'что не так?'); pg.wait_for_function(f"document.querySelectorAll('.tu-msg.ai').length===2")
        body = sent(api)[-1]
        check(f"{E}: …и вместе с вопросом — код из редактора", body['place'].startswith('Занятие 7.1') and 'Мой код:\nn = int(input())\nprint(n * 2)' in body['work'], body['work'][:80])
        # английский: тот же чат; место — неделя, день и часть урока; в неделе «только английский» — по-английски
        pg.goto(SITE + 'english.html#w1d1'); pg.wait_for_selector('#focusFab:not([hidden])'); pg.wait_for_selector('section.step')
        tap(pg, '.focus-btn'); pg.wait_for_function("document.querySelectorAll('.tu-msg.ai').length===2")
        check(f"{E}: английский — та же переписка", pg.locator('.tu-msg.me').count() == 2)
        w = pg.locator('[data-fp-where]').inner_text()
        check(f"{E}: английский — видит неделю, день и часть", w.startswith('Видит: Неделя 1 · день 1 «') and w.count('·') >= 2, w)
        ask(pg, 'what is to be?'); pg.wait_for_function("document.querySelectorAll('.tu-msg.ai').length===3")
        body = sent(api)[-1]
        check(f"{E}: …вопрос уходит с курсом en и текстом части", body['course'] == 'en' and body['lang'] == 'ru' and body['place'].startswith('Неделя 1 · день 1') and 'Курс английского, неделя 1' in body['page'], body['place'])
        pg.goto(SITE + 'english.html#w21d1'); pg.wait_for_selector('section.step'); pg.wait_for_timeout(300)
        if pg.locator('.focus-panel').is_hidden(): tap(pg, '.focus-btn')
        pg.wait_for_function("document.querySelector('.tu-field textarea').placeholder==='Ask your tutor…'", timeout=5000)
        check(f"{E}: неделя «только английский» — поле по-английски", pg.get_attribute('.tu-field textarea', 'placeholder') == 'Ask your tutor…')
        ask(pg, 'Why "have been"?'); pg.wait_for_function("document.querySelectorAll('.tu-msg.ai').length===4")
        check(f"{E}: …и вопрос уходит с lang=en", sent(api)[-1]['lang'] == 'en')
        check(f"{E}: нет ошибок JS", not errs, errs[:2])
        c.close()
        # телефон: окно целиком на экране, между шапкой и кружком
        c, pg, errs = page(b, api, 'phone')
        pg.set_viewport_size({'width': 390, 'height': 844})
        pg.goto(SITE + '#u9-6/7'); pg.wait_for_selector('#focusFab:not([hidden])'); pg.wait_for_timeout(300)
        tap(pg, '.focus-btn'); pg.wait_for_selector('.focus-panel:not([hidden]) .tu-hello'); pg.wait_for_timeout(300)
        l, t, r, bt, ct, hb, W, H = pg.evaluate(PANEL)
        check(f"{E} 390: окно на экране — между шапкой и кружком", l >= 4 and r <= W - 4 and t >= hb and bt <= ct - 6 and bt - t >= 400, [round(x) for x in (l, t, r, bt, ct, hb)])
        pg.screenshot(path=f'shots/tutor_phone_{E}.png')
        check(f"{E} 390: нет ошибок JS", not errs, errs[:2])
        c.close(); b.close()
print(f"\n{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
