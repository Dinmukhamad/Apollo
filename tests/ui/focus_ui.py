"""Focus blocks (public/focus.js): the circle in the corner of every screen — 25 minutes of study and 5 of rest (fake clock).
The circle is also the AI mentor (public/tutor.js): a tap opens its window, the block starts from the timer strip there.
Leaving the site for over a minute breaks a block; while a block runs, the page's own minute counter rests and the block's
minutes are the time on the site (no double count); the blocks are the account's (/api/focus), one block for both courses."""
from common import *

# leaving: the window loses focus (as a real switch to another app does); coming back: it gets it again
LEAVE = "document.hasFocus=()=>false;window.dispatchEvent(new Event('blur'))"
BACK = "document.hasFocus=()=>true;window.dispatchEvent(new Event('focus'))"
cur = lambda pg: pg.evaluate("(()=>{const l=StepFocus.day(today()),b=l[l.length-1];return b?{r:b.r,f:Math.round(b.f),a:b.a,n:b.n,c:b.c||{},k:b.k||{}}:null})()")
fab = lambda pg: pg.locator('#focusFab').get_attribute('class') or ''
num = lambda pg: pg.locator('.focus-num').inner_text().strip()
tday = lambda pg: pg.evaluate("state.notes.tday[today()]||0")
toasts = lambda pg: pg.locator('#toasts').inner_text()
tap = lambda pg, sel: pg.locator(sel).dispatch_event('click')  # headless WebKit here does not take real clicks


def start_block(pg):
    """the circle opens the mentor's window, «Начать» in its timer strip starts the block; the window is closed again"""
    if pg.locator('.focus-panel').is_hidden(): tap(pg, '.focus-btn')
    pg.wait_for_selector('.focus-panel:not([hidden]) [data-focus="start"]'); tap(pg, '.focus-panel [data-focus="start"]')
    pg.wait_for_selector('#focusFab.run'); tap(pg, '.focus-panel .focus-x'); pg.wait_for_selector('.focus-panel', state='hidden')


# what can be clicked and lies under the circle (the end of a page scrolled to the bottom)
UNDER = """(()=>{const r=document.querySelector('#focusFab .focus-btn').getBoundingClientRect(),out=[];
  for(const el of document.querySelectorAll('a[href],button,input,textarea,select,summary')){if(el.closest('#focusFab,dialog:not([open])')||(el.tagName!=='SUMMARY'&&el.closest('details:not([open])')))continue; // свёрнутое не нажать
    const q=el.getBoundingClientRect();if(!q.width||!q.height||getComputedStyle(el).visibility==='hidden')continue;
    if(q.right>r.left-4&&q.left<r.right+4&&q.bottom>r.top-4&&q.top<r.bottom+4)out.push((el.innerText||el.getAttribute('aria-label')||el.tagName).trim().slice(0,30))}
  return out})()"""


def minutes(pg, n):
    """n minutes with the student typing on the page: the site's counter would count them too, if it ran."""
    for _ in range(n):
        pg.evaluate("TT.last=Date.now()"); pg.clock.run_for(60_000)


def pushed(pg, api, pred, tries=40):
    for _ in range(tries):
        pg.clock.run_for(1000); pg.wait_for_timeout(120)
        if pred(api.focus.get('me', {})): return True
    return False


with sync_playwright() as p:
    for eng in (p.webkit, p.chromium):
        E = eng.name; api = FakeAPI(); b = eng.launch()
        c, pg, errs = page(b, api, 'me')
        pg.clock.install()
        pg.goto('http://127.0.0.1:8765/#today'); pg.wait_for_selector('.quest')
        t = pg.evaluate("today()"); y = pg.evaluate("add(today(),-1)")
        # a block recorded before the circle (in the course records) is taken over by the account's blocks
        pg.evaluate(f"state.plan[today()]=5;state.notes.focus['{y}']=[{{s:Date.now()-864e5,m:25,f:1500,a:0,n:0,r:'done',t:Date.now()-864e5+1500000}}];persist()")
        pg.reload(); pg.wait_for_selector('.quest'); pg.wait_for_selector('#focusFab:not([hidden])')
        check(f"{E}: кружок виден, блок не идёт; на «Сегодня» — подсказка, без кнопки запуска",
              'idle' in fab(pg) and 'кружок наставника в углу → «Начать»' in pg.locator('.focus-row').inner_text() and pg.locator('[data-focus="start"], .focus-pill').count() == 0)
        seen = []
        for v in ('map', 'journal', 'rules', 'courses', 'today'):
            pg.evaluate(f"go('{v}')"); pg.wait_for_timeout(150); seen.append(pg.locator('#focusFab:not([hidden]) .focus-btn').count() == 1)
        check(f"{E}: кружок есть на всех экранах (карта, журнал, правила, мои курсы)", all(seen), seen)
        check(f"{E}: прежний блок вчерашнего дня — среди блоков аккаунта", [x['r'] for x in pg.evaluate(f"StepFocus.day('{y}')")] == ['done'])
        # the block starts from the circle
        t0, k = tday(pg), pg.evaluate("timeDay()"); j0 = pg.evaluate(f"state.notes.time['{k}']||0")
        start_block(pg)
        check(f"{E}: кружок → «Начать» — блок идёт, 25:00", num(pg) == '25:00' and pg.evaluate('StepFocus.running()') and 'Фокус-блок: 25 минут' in toasts(pg))
        minutes(pg, 10); pg.clock.run_for(1100)  # and a second: the tick of the 600th second may fall just before it
        check(f"{E}: через 10 минут осталось 15:00", num(pg) in ('15:00', '14:59'), num(pg))
        check(f"{E}: время на сайте +10 мин — минуты блока, без двойного счёта", tday(pg) - t0 == 10, tday(pg) - t0)
        check(f"{E}: и в журнал занятия +10 мин", pg.evaluate(f"state.notes.time['{k}']||0") - j0 == 10, pg.evaluate(f"state.notes.time['{k}']||0") - j0)
        # a short absence only moves the end
        pg.evaluate(LEAVE); pg.clock.fast_forward('00:40'); pg.evaluate(BACK); pg.clock.run_for(1100)
        r = cur(pg)
        check(f"{E}: уход на 40 с — блок продлён, не сорван", r['r'] == 'run' and r['a'] == 40 and r['n'] == 1 and 'продлён' in toasts(pg), r)
        check(f"{E}: время вне сайта не идёт в учёбу", num(pg) in ('15:00', '14:59', '14:58'), num(pg))
        # Stepik opened from the site: the time there is study
        pg.evaluate("(()=>{document.body.insertAdjacentHTML('beforeend','<a id=\"tl\" href=\"https://stepik.org/lesson/1\" target=\"_blank\">x</a>');const a=document.getElementById('tl');a.addEventListener('click',e=>e.preventDefault());a.click();a.remove()})()")
        pg.evaluate(LEAVE); pg.clock.fast_forward('05:00'); pg.evaluate(BACK); pg.clock.run_for(1100)
        r = cur(pg)
        check(f"{E}: 5 минут на Stepik по ссылке сайта — учёба, блок цел", r['r'] == 'run' and r['n'] == 1 and r['f'] >= 15 * 60 - 3, r)
        # a long absence breaks the block; the minutes studied stay in the time on the site
        pg.evaluate(LEAVE); pg.clock.fast_forward('01:30'); pg.evaluate(BACK); pg.clock.run_for(1100)
        r = cur(pg)
        check(f"{E}: уход на 1,5 минуты — блок сорван, кружок пуст", r['r'] == 'broken' and r['a'] >= 130 and 'сорван' in toasts(pg) and 'idle' in fab(pg), r)
        check(f"{E}: изученные минуты сорванного блока — во времени на сайте", r['k'].get('py') == round(r['f'] / 60) and tday(pg) - t0 == r['k'].get('py'), (r['k'], tday(pg) - t0))
        check(f"{E}: на «Сегодня» — «сорвано 1»", 'сорвано 1' in pg.locator('.focus-row').inner_text(), pg.locator('.focus-row').inner_text())
        # a whole block, then the rest
        start_block(pg)
        pg.clock.run_for('25:01'); pg.wait_for_timeout(200)
        check(f"{E}: 25 минут — блок засчитан, кружок показывает отдых", cur(pg)['r'] == 'done' and 'rest' in fab(pg) and 'засчитан' in toasts(pg), (cur(pg), fab(pg)))
        check(f"{E}: в плане дня — «фокус 25 мин»", 'фокус 25 мин' in pg.locator('.plan-line').inner_text(), pg.locator('.plan-line').inner_text())
        check(f"{E}: на «Сегодня» — «Сегодня 1 блок · 25 мин · сорвано 1»", 'Сегодня 1 блок · 25 мин · сорвано 1' in pg.locator('.focus-row').inner_text(), pg.locator('.focus-row').inner_text())
        tap(pg, '.focus-btn'); pg.wait_for_selector('.focus-panel:not([hidden])')
        check(f"{E}: на отдыхе в окне наставника — полоска «отдых» с «Начать блок»", 'отдых' in pg.locator('.fp-timer').inner_text() and pg.locator('.fp-timer [data-focus="start"]').count() == 1, pg.locator('.fp-timer').inner_text())
        pg.focus('.tu-field textarea'); pg.evaluate("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))"); pg.wait_for_timeout(100)
        check(f"{E}: Esc закрывает окно", pg.locator('.focus-panel').is_hidden())
        pg.clock.run_for('05:01'); pg.wait_for_timeout(200)
        check(f"{E}: отдых окончен — сообщение, кружок снова пуст", 'Отдых окончен' in toasts(pg) and 'idle' in fab(pg))
        # the panel of a running block: the time left and a stop that asks first
        start_block(pg); minutes(pg, 3)
        tap(pg, '.focus-btn'); pg.wait_for_selector('.focus-panel:not([hidden])')
        check(f"{E}: нажал на идущий кружок — в окне остаток блока", pg.locator('[data-focus-left]').inner_text() in ('22:00', '21:59'), pg.locator('.focus-panel').inner_text())
        tap(pg, '[data-focus="stop"]'); pg.wait_for_selector('[data-focus="stop-yes"]')
        first = pg.locator('.fp-timer button').first.inner_text()
        check(f"{E}: «Остановить» сначала спрашивает, первая кнопка — «Продолжить»", first == 'Продолжить' and '3 мин' in pg.locator('.focus-panel').inner_text(), first)
        tap(pg, '[data-focus="stop-yes"]'); pg.wait_for_timeout(150)
        check(f"{E}: блок остановлен, 3 минуты — во времени на сайте", cur(pg)['r'] == 'stop' and 'Изученные 3 мин' in toasts(pg) and 'idle' in fab(pg), toasts(pg))
        ok = pushed(pg, api, lambda f: [x['r'] for x in f.get(t, [])] == ['broken', 'done', 'stop'] and [x['r'] for x in f.get(y, [])] == ['done'])
        check(f"{E}: блоки — в базе аккаунта (/api/focus), и прежний вчерашний тоже", ok, {d: [x['r'] for x in l] for d, l in api.focus.get('me', {}).items()})
        # the streak calendar and the rules
        pg.evaluate(f"STK.sel='{t}';openStreak()"); pg.wait_for_selector('#streakDialog[open]')
        check(f"{E}: в календаре серии — фокус-блоки дня", 'фокус-блоков 1 (25 мин), сорвано 1' in pg.locator('#streakDialog').inner_text())
        pg.evaluate("closeDlg('streakDialog');go('rules')"); pg.wait_for_selector('#view')
        check(f"{E}: в правилах — кружок наставника, фокус-блок и время на сайте", 'Фокус-блоки и ИИ-наставник' in pg.locator('#view').inner_text() and 'без двойного счёта' in pg.locator('#view').inner_text())
        # a reload continues the block; two minutes with the page closed break it
        pg.evaluate("go('today')"); pg.wait_for_selector('.quest'); start_block(pg)
        pg.clock.run_for('00:30'); pg.reload(); pg.wait_for_selector('.quest'); pg.wait_for_selector('#focusFab.run', timeout=8000)
        check(f"{E}: после перезагрузки блок продолжается", cur(pg)['r'] == 'run' and cur(pg)['f'] >= 29, cur(pg))
        pg.evaluate(LEAVE); pg.clock.fast_forward('02:00'); pg.reload(); pg.wait_for_selector('.quest'); pg.wait_for_timeout(800)
        check(f"{E}: вкладка закрыта на 2 минуты — блок сорван", cur(pg)['r'] == 'broken' and 'idle' in fab(pg), cur(pg))
        # one block for both courses: the English page goes on with it and takes the minutes studied there
        pg.evaluate("go('today')"); pg.wait_for_selector('.quest'); start_block(pg)
        py0 = tday(pg); minutes(pg, 2); pg.clock.run_for(1100)
        pg.goto('http://127.0.0.1:8765/english.html'); pg.wait_for_selector('#focusFab.run', timeout=10000)
        en0 = pg.evaluate("state.time[today()]||0")
        for _ in range(3): pg.evaluate("lastInput=Date.now()"); pg.clock.run_for(60_000)
        pg.clock.run_for(1100)
        r = cur(pg); en = pg.evaluate("state.time[today()]||0") - en0
        check(f"{E}: на английском тот же блок идёт дальше, переход — не уход", r['r'] == 'run' and r['a'] <= 5 and r['f'] >= 5 * 60 - 5, r)
        check(f"{E}: минуты блока на английском — английскому, его счётчик стоит", en == 3 and r['k'].get('en') == 3, (en, r['k']))
        # its records reach the server before leaving (a save cut off by the navigation is a console error in WebKit)
        pg.clock.run_for(2000); pg.wait_for_function("!box.dirty", timeout=8000)
        pg.goto('http://127.0.0.1:8765/#today'); pg.wait_for_selector('.quest'); pg.wait_for_selector('#focusFab.run', timeout=8000)
        r = cur(pg)
        check(f"{E}: назад на Python-курс — блок тот же, в Python только его 2 минуты", r['r'] == 'run' and tday(pg) - py0 == 2 and r['k'].get('py') == 2, (r, tday(pg) - py0))
        # the circle never hides the last buttons of a page: the page ends with room for it (phone and desktop)
        covered = []
        for w, h in ((1280, 900), (390, 844)):
            pg.set_viewport_size({'width': w, 'height': h})
            for url, ready in (('http://127.0.0.1:8765/#today', "openDay(4,0)"), ('http://127.0.0.1:8765/english.html#a0-1', None), ('http://127.0.0.1:8765/english.html#course', None)):
                pg.goto(url); pg.wait_for_selector('#focusFab:not([hidden])', timeout=10000)
                if ready: pg.evaluate(ready)
                pg.wait_for_timeout(600)
                for _ in range(2): pg.evaluate("window.scrollTo({top:document.documentElement.scrollHeight,behavior:'instant'})"); pg.wait_for_timeout(300)
                covered += [f"{w} {url.rsplit('/', 1)[1]}: {x}" for x in pg.evaluate(UNDER)]
        pg.set_viewport_size({'width': 1280, 'height': 900})
        check(f"{E}: в конце страниц кружок не закрывает кнопки (день занятия, урок и список уроков английского)", not covered, covered[:3])
        # the same merge on the page and on the server
        cases = [([{'s': 1, 'm': 25, 'f': 900, 'a': 0, 'n': 0, 'r': 'run', 't': 999, 'w': 0, 'ok': 0}], [{'s': 1, 'm': 25, 'f': 600, 'a': 5, 'n': 1, 'r': 'stop', 't': 700, 'w': 0, 'ok': 0, 'c': {'en': 600}}]),
                 ([{'s': 2, 'm': 25, 'f': 10, 'a': 0, 'n': 0, 'r': 'run', 't': 50, 'w': 50, 'ok': 0, 'c': {'py': 10}, 'k': {'py': 0}}], [{'s': 2, 'm': 25, 'f': 12, 'a': 3, 'n': 1, 'r': 'run', 't': 60, 'w': 0, 'ok': 0, 'c': {'py': 12}}, {'s': 1, 'm': 25, 'f': 1500, 'a': 0, 'n': 0, 'r': 'done', 't': 9, 'w': 0, 'ok': 0}])]
        same = all(pg.evaluate("([x,y])=>StepFocus._merge(x,y)", [x, y_]) == merge_day(x, y_) for x, y_ in cases)
        check(f"{E}: страница и сервер объединяют копии блоков одинаково", same)
        check(f"{E}: нет ошибок JS", not errs, errs[:2]); c.close(); b.close()
print(f"\n{sum(res)}/{len(res)}")
