"""English: курс по видеоурокам (A0–A2). «Сегодня», урок (видео, правило, слова, фразы), проверка перевода, подсказки H1–H4,
XP и карточки, список курса, прогресс и карточка на «Моих курсах». API и плеер YouTube подменены (FakeAPI в common.py).

Движки — PW_ENGINES (по умолчанию chromium,webkit)."""
import json
import os
import sys

from playwright.sync_api import sync_playwright

from common import PROT, FakeAPI, check, page, res

SITE = 'http://127.0.0.1:8765/'
YT = 'https://www.youtube-nocookie.com/'
COURSE = json.loads((PROT / 'english' / 'course.json').read_text(encoding='utf-8'))
L1 = COURSE['levels'][0]['lessons'][0]
P = L1['phrases']
NW = len(L1['words'])
posted = lambda api, path: [b for m, p_, b in api.log if p_ == path and m == 'POST']
# записи прежних курсов в базе. Давний курс («m1:…») не считается совсем; от прежнего видеокурса («a0-1») остаются XP и карточки,
# а его пройденные уроки новым («a0.1») не засчитываются
OLD = {'version': 1, 'start': '2026-12-01', 'steps': {'m1:W1D1-T1': {'xp': 10, 'passed': True, 'upd': 1}, 'a0-1#v': {'done': True, 't': 0, 'xp': 10, 'at': '2026-12-01', 'upd': 1},
                                                          'a0-1:complete': {'done': True, 'at': '2026-12-01', 'upd': 1}, 'm1d1:complete': {'done': True, 'at': '2026-12-01', 'upd': 1}},
       'cards': {'cold': {'en': 'Is it a good time to talk?', 'ru': 'Удобно говорить?', 'from': 'W1D1', 'step': 0, 'due': '2026-12-02', 'upd': 1},
                 'comp': {'en': 'airline', 'ru': 'авиакомпания', 'from': 'a0-1', 'step': 0, 'due': '2026-12-02', 'upd': 1}},
       'summary': {'at': '2026-12-01', 'xp': 10, 'rank': 'Новичок', 'level': 1, 'done': 1, 'total': 155, 'next': {'id': 'a0-2', 'level': 'A0', 'n': 2, 'title': 'Урок прежнего курса'}},
       'errors': {}, 'time': {}, 'days': {}, 'settings': {'rate': 0.9, 'goal': 30, 'upd': 0}}


def say(pg, i, text, wait=None):
    pg.fill(f'#ph-{i}', text)
    pg.click(f'#p-{i} [data-act="check"]')
    pg.wait_for_selector(wait or f'#p-{i}.done')


def player(pg, t, state):
    """Плеер присылает странице время и состояние, как настоящий."""
    frame = next(f for f in pg.frames if f.url.startswith(YT))
    frame.evaluate("([t,s])=>parent.postMessage(JSON.stringify({event:'infoDelivery',info:{currentTime:t,duration:3120,playerState:s}}),'*')", [t, state])
    pg.wait_for_timeout(250)


with sync_playwright() as p:
    for eng in [getattr(p, n) for n in os.environ.get('PW_ENGINES', 'chromium,webkit').split(',')]:
        E = eng.name
        b = eng.launch()
        api = FakeAPI()
        api.en['me'] = {'state': OLD, 'revision': 1}
        c, pg, errs = page(b, api, 'me')
        c.route(YT + '**', lambda r: r.fulfill(status=200, content_type='text/html', body='<!doctype html><title>player</title>'))
        c.route('https://i.ytimg.com/**', lambda r: r.abort())
        pg.goto(SITE + '#courses'); pg.wait_for_selector('#course-english'); pg.wait_for_function("document.querySelector('.course-stats')&&/10 XP/.test(document.body.innerText)")
        card = pg.locator('article', has=pg.locator('#course-english')).inner_text()
        check(f"{E}: после прежнего видеокурса — урок 1 нового, пройдено 0, XP остались", 'Урок 1 · ' + L1['title'] in card and 'Пройдено 0 из 155 уроков' in card and '10 XP' in card and 'прежнего' not in card, card[:400])
        pg.goto(SITE + 'english.html'); pg.wait_for_selector('main .next-lesson')
        tabs = [t.strip() for t in pg.locator('#tabs .tab').all_inner_texts()]
        check(f"{E}: вкладки — Сегодня, Курс, Карточки, Прогресс", tabs == ['Сегодня', 'Курс', 'Карточки', 'Прогресс'], tabs)
        main = pg.locator('main').inner_text()
        check(f"{E}: «Сегодня» — урок 1 из 55 уровня A0, звание «Новичок»", 'урок 1 из 55' in main and L1['title'] in main and 'Новичок' in main, main[:300])
        check(f"{E}: от прежнего видеокурса — XP и карточка, от давнего курса — ничего", pg.evaluate("xpTotal()") == 10 and pg.evaluate("dueCards().map(x=>x[1].en)") == ['airline'])

        # урок: видео, правило, слова, фразы
        pg.click('.next-lesson a.btn-main'); pg.wait_for_selector('#p-0')
        check(f"{E}: урок — видео, правило, слова и 8 фраз", pg.locator('#step-video').count() == 1 and pg.locator('.rule').count() == len(L1['rules'])
              and pg.locator('.words li').count() == NW and pg.locator('li.phrase').count() == 8 and pg.locator('#bar a').count() == 9)
        check(f"{E}: плеера нет, пока не нажали", pg.locator('#video iframe').count() == 0)
        pg.click('#video .video-play'); pg.wait_for_selector('#video iframe')
        src = pg.get_attribute('#video iframe', 'src')
        check(f"{E}: плеер — видео урока, без лишних cookie, с начала", src.startswith(f"{YT}embed/{L1['video']['id']}?") and 'start=0' in src and 'enablejsapi=1' in src, src)
        check(f"{E}: плеер помечен как учёба для фокус-блока и называет свой сайт", pg.get_attribute('#video iframe', 'data-study') == '1'
              and pg.get_attribute('#video iframe', 'referrerpolicy') == 'strict-origin-when-cross-origin')
        pg.wait_for_timeout(500)
        player(pg, 400, 1)
        check(f"{E}: идёт видео — место запоминается, минуты считаются", pg.evaluate("rec('a0.1#v').t") == 400 and pg.evaluate("videoPlaying()") is True)
        player(pg, 410, 2)
        check(f"{E}: пауза — место сохранено", pg.evaluate("rec('a0.1#v').t") == 410 and pg.evaluate("videoPlaying()") is False)
        pg.evaluate("location.hash='today'"); pg.wait_for_selector('.next-lesson')
        pg.click('.next-lesson a.btn-main'); pg.wait_for_selector('#video .video-play')
        check(f"{E}: назад в урок — «Остановился на 6:50»", 'Остановился на 6:50' in pg.locator('#step-video').inner_text(), pg.locator('#step-video').inner_text())
        pg.click('#video .video-play'); pg.wait_for_selector('#video iframe'); pg.wait_for_timeout(500)
        check(f"{E}: продолжает с этого места (на 3 секунды раньше)", 'start=407' in pg.get_attribute('#video iframe', 'src'))
        frame = next(f for f in pg.frames if f.url.startswith(YT))
        frame.evaluate("parent.postMessage(JSON.stringify({event:'infoDelivery',info:{currentTime:29,duration:30,playerState:1}}),'*')")
        pg.wait_for_timeout(250)
        check(f"{E}: реклама перед видео не сбивает место и не засчитывает урок", pg.evaluate("rec('a0.1#v').t") == 410 and pg.evaluate("!rec('a0.1#v').done"))
        player(pg, 2900, 1)
        check(f"{E}: 90 % видео — засчитано, +10 XP, плеер не перерисован", pg.evaluate("rec('a0.1#v').done===true") and pg.evaluate("xpTotal()") == 20
              and pg.locator('#video iframe').count() == 1 and pg.locator('#watched').count() == 0)

        # фразы: совпала с образцом — без запроса к ИИ
        say(pg, 0, P[0]['en'][0].rstrip('.').lower())
        check(f"{E}: совпавшая фраза засчитана без ИИ, +3 XP", pg.evaluate("rec('a0.1#0').xp") == 3 and not posted(api, '/api/en/check') and pg.locator('#phrase-count').inner_text() == '1 из 8')
        check(f"{E}: показан образец с озвучкой, поля больше нет", P[0]['en'][0] in pg.locator('#p-0').inner_text() and pg.locator('#ph-0').count() == 0
              and pg.locator('#p-0 [data-act="say"]').count() == 1)
        same = [("I don't know what to say", 'I do not know what to say.'), ("it's cheap", 'It is cheap.'), ("He's had it", 'He has had it.'),
                ('She has always wanted to go', "She's always wanted to go."), ('It is made in Italy', "It's made in Italy."),
                ('I would like to say', "I'd like to say."), ('he had seen it', "He'd seen it."), ('it costs 300 dollars', 'It costs three hundred dollars.'),
                ('in the US', 'In the U.S.'), ('a well paid job', 'A well-paid job.')]
        other = [('its ok', "It's OK."), ('he has a doctor', "He's a doctor."), ('he has my brother', "He's my brother."),
                 ('she has tired', "She's tired."), ('I have dream', 'I have a dream.'), ('he live here', 'He lives here.')]
        wrong = [x for x in same if not pg.evaluate("([a,b])=>!!sameAs(a,[b])", list(x))] + [x for x in other if pg.evaluate("([a,b])=>!!sameAs(a,[b])", list(x))]
        check(f"{E}: регистр, сокращения и числа не важны, а ошибка — не совпадение", not wrong, wrong)
        refs = [a for lv in COURSE['levels'] for x in lv['lessons'] for ph in x['phrases'] for a in ph['en']]
        check(f"{E}: каждый образец курса совпадает сам с собой", pg.evaluate("list=>list.filter(a=>sameAs(a,[a])!==a)", refs) == [])

        # ошибка → замечание ИИ; две ошибки → можно открыть ответ
        pg.fill('#ph-1', 'We lives here')
        pg.click('#p-1 [data-act="check"]'); pg.wait_for_selector('#p-1 .note.warn')
        check(f"{E}: на проверку уходят урок, номер фразы и ответ", posted(api, '/api/en/check')[-1] == {'lesson': 'a0.1', 'index': 1, 'answer': 'We lives here'}, posted(api, '/api/en/check')[-1])
        check(f"{E}: замечание показано, ответ не открыт, кнопки «Показать ответ» ещё нет", 'После he' in pg.locator('#p-1').inner_text()
              and P[1]['en'][0] not in pg.locator('#p-1').inner_text() and pg.locator('#p-1 [data-act="reveal"]').count() == 0)
        pg.click('#p-1 [data-act="check"]'); pg.wait_for_selector('#p-1 [data-act="reveal"]')
        say(pg, 1, P[1]['en'][0])
        check(f"{E}: верно после ошибок — 2 XP", pg.evaluate("rec('a0.1#1').xp") == 2 and pg.evaluate("rec('a0.1#1').tries") == 2)

        # другой верный вариант признаёт ИИ
        api.en_checks = [(True, '')]
        say(pg, 2, 'They go there a lot.')
        check(f"{E}: другой верный вариант — засчитан, образец и «твой вариант тоже верный»", pg.evaluate("rec('a0.1#2').ok===true")
              and 'тоже верный' in pg.locator('#p-2').inner_text())

        # подсказки H1–H4: сначала вопрос наставника, потом ступень
        api.en_hints = [(['Непонятно слово «каждый» или порядок слов?'], '')]
        pg.fill('#ph-3', 'I English learn')
        pg.click('#p-3 [data-act="hintOpen"]'); pg.fill('#ha-3', 'не знаю')
        pg.click('#p-3 [data-act="hint"]'); pg.wait_for_selector('#hr-3')
        body = posted(api, '/api/ai/hint')[-1]
        check(f"{E}: подсказка — место english, ответ ученика, образец и ступень H1", body['place'] == 'english' and body['level'] == 1 and body['code'] == 'I English learn'
              and body['reference'] == '\n'.join(P[3]['en']) and body['ask'] == 'не знаю' and P[3]['ru'].rstrip('.') in body['task'], body)
        check(f"{E}: сначала уточняющий вопрос, ступень не потрачена", 'порядок слов' in pg.locator('#p-3').inner_text() and pg.evaluate("(rec('a0.1#3').hints||[]).length") == 0)
        pg.fill('#hr-3', 'порядок'); pg.click('#p-3 [data-act="hintReply"]'); pg.wait_for_selector('#p-3 .ai-hint')
        check(f"{E}: ответ наставнику уходит в переписке, подсказка H1 сохранена", posted(api, '/api/ai/hint')[-1]['dialog'][-1] == {'who': 'me', 'text': 'порядок'}
              and pg.evaluate("rec('a0.1#3').hints.length") == 1 and 'Подсказка H2' in pg.locator('#p-3').inner_text())
        for n in (2, 3, 4):
            pg.click('#p-3 [data-act="hintOpen"]'); pg.click('#p-3 [data-act="hint"]')
            pg.wait_for_function(f"(rec('a0.1#3').hints||[]).length==={n}")
        check(f"{E}: после H4 — «Показать ответ», ступеней больше нет", pg.locator('#p-3 [data-act="reveal"]').count() == 1 and pg.locator('#p-3 [data-act="hintOpen"]').count() == 0)
        check(f"{E}: прежние подсказки уходят по порядку", len(posted(api, '/api/ai/hint')[-1]['previous']) == 3)
        pg.click('#p-3 [data-act="reveal"]'); pg.wait_for_selector('#p-3 .phrase-en')
        check(f"{E}: ответ открыт — поле остаётся, чтобы написать самому", P[3]['en'][0] in pg.locator('#p-3').inner_text() and pg.locator('#ph-3').count() == 1)
        say(pg, 3, P[3]['en'][0])
        check(f"{E}: после открытого ответа — 1 XP", pg.evaluate("rec('a0.1#3').xp") == 1)

        # урок целиком
        for i, ph in enumerate(L1['phrases'][4:], 4):
            say(pg, i, ph['en'][0])
        pg.wait_for_selector('#lesson-done .reward')
        check(f"{E}: урок пройден — огонёк дня и запись", pg.evaluate("rec('a0.1:complete').done===true&&!!state.days[today()]"))
        check(f"{E}: в карточки ушли все слова и 2 трудные фразы", pg.evaluate("Object.values(state.cards).filter(c=>c.from==='a0.1').length") == NW + 2
              and pg.evaluate("([w,p])=>[w,p].every(x=>Object.values(state.cards).some(c=>c.en===x))", [L1['words'][0][0], P[1]['en'][0]]))
        xp = pg.evaluate("xpTotal()")
        check(f"{E}: XP — прежние 10, видео 10 и фразы 3+2+3+1+3×4", xp == 10 + 10 + 3 + 2 + 3 + 1 + 12, xp)

        pg.evaluate("location.hash='today'"); pg.wait_for_selector('#streak-tile')
        main = pg.locator('main').inner_text()
        check(f"{E}: «Сегодня» — урок дня сделан, завтра урок 2", 'Урок дня сделан' in main and COURSE['levels'][0]['lessons'][1]['title'] in main, main[:300])

        pg.evaluate("location.hash='course'"); pg.wait_for_selector('.level')
        check(f"{E}: «Курс» — три уровня, 155 уроков, открыт A0", pg.locator('details.level').count() == 3 and pg.locator('a.day-row').count() == 155
              and pg.locator('details.level[open]').count() == 1 and pg.locator('a.day-row.done').count() == 1)
        pg.evaluate("location.hash='a0.51'"); pg.wait_for_selector('#p-0')
        check(f"{E}: добавочный урок — без видео, восемь фраз", pg.locator('#step-video').count() == 0 and pg.locator('li.phrase').count() == 8 and pg.locator('#bar a').count() == 8)

        pg.evaluate("location.hash='cards'"); pg.wait_for_selector('#own-en')
        main = pg.locator('main').inner_text()
        check(f"{E}: карточки — видеокурсов, без давнего", L1['words'][0][0] in main and 'airline' in main and 'Is it a good time to talk?' not in main and f'Все карточки · {NW + 3}' in main, main[:200])
        pg.evaluate("location.hash='progress'"); pg.wait_for_selector('.ranks')
        main = pg.locator('main').inner_text()
        check(f"{E}: прогресс — звания, уровни и «где было трудно»", pg.locator('.ranks li').count() == 7 and '1 из 55' in main and P[1]['en'][0] in main)

        pg.wait_for_function("!box.dirty", timeout=8000)
        pg.goto(SITE + '#courses'); pg.wait_for_selector('#course-english')
        card = pg.locator('article', has=pg.locator('#course-english')).inner_text()
        check(f"{E}: «Мои курсы» — уровень A0, урок 2, пройдено 1 из 155", 'уровень A0' in card and 'Урок 2 ·' in card and 'Пройдено 1 из 155 уроков' in card and f'{xp} XP' in card, card[:400])
        check(f"{E}: нет ошибок JS", not errs, errs[:2])
        c.close()

        # телефон: урок не шире экрана
        c, pg, errs = page(b, api, 'me')
        c.route('https://i.ytimg.com/**', lambda r: r.abort())
        pg.set_viewport_size({'width': 390, 'height': 844})
        for route in ('today', 'a0.2', 'course', 'progress'):
            pg.goto(SITE + 'english.html#' + route); pg.wait_for_selector('main .tile'); pg.wait_for_timeout(400)
            check(f"{E} 390: {route} не шире экрана", not pg.evaluate("document.documentElement.scrollWidth>innerWidth+1"))
            pg.screenshot(path=f'shots/en_{route}_{E}.png')
        check(f"{E} 390: нет ошибок JS", not errs, errs[:2])
        c.close(); b.close()
print(f"\n{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
