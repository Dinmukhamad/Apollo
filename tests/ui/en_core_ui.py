"""English, «Основа»: страница формул, занятие (формула, слова, лестница заданий, фразы), порог 80%, ошибки — в карточки.
Локальный режим (без API): материалы берутся из protected/english/core.json."""
import json, re, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[2]
CORE = json.loads((ROOT / 'protected/english/core.json').read_text(encoding='utf-8'))
res = []
def check(n, c, x=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (f"  [{x}]" if x else ""))
SITE = 'http://127.0.0.1:8765/english.html'

def answer(pg, key, i, t, right=True):
    """Одно задание лестницы: верно или заведомо неверно."""
    if t['type'] == 'choose':
        want = t['opts'][t['a']] if right else next(o for k, o in enumerate(t['opts']) if k != t['a'])
        pg.locator(f'[data-act="choose"][data-key="{key}"][data-i="{i}"]', has_text=re.compile('^' + re.escape(want) + '$')).first.click()
    elif t['type'] == 'order':
        words = t['words'] if right else list(reversed(t['words']))
        for w in words:
            pg.locator(f'[data-act="gramTile"][data-key="{key}"][data-i="{i}"]', has_text=re.compile('^' + re.escape(w) + '$')).first.click()
    else:
        pg.fill(f'#g-{key.replace(":", "\\:")}-{i}' if False else f'input[id="g-{key}-{i}"]', t['accept'][0] if right else 'zzz')
        pg.locator(f'[data-act="gramType"][data-key="{key}"][data-i="{i}"]').click()
    pg.wait_for_timeout(40)

with sync_playwright() as p:
    for eng in (p.chromium, p.webkit):
        for name, w, h in (('desktop', 1280, 900), ('phone', 390, 844)):
            E = f'{eng.name}/{name}'
            b = eng.launch(); c = b.new_context(viewport={'width': w, 'height': h}, service_workers='block')
            c.add_init_script("window.PBQ_API_URL='';")
            for pat in ("**://*.onrender.com/**", "**://fonts.googleapis.com/**", "**://fonts.gstatic.com/**"): c.route(pat, lambda r: r.abort())
            pg = c.new_page(); errs = []
            pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.on('console', lambda m: m.type == 'error' and not re.search(r'fonts|onrender|net::ERR', m.text) and errs.append('console: ' + m.text))
            pg.goto(SITE + '#core'); pg.wait_for_selector('.core-row'); pg.wait_for_timeout(300)
            check(f'{E}: вкладка «Основа» и {len(CORE["lessons"])} формул на странице', pg.locator('.core-row').count() == len(CORE['lessons']) and pg.locator('#tabs .tab', has_text='Основа').count() == 1)
            check(f'{E}: вторая формула закрыта, пока не пройдена первая', 'locked' in (pg.locator('.core-row').nth(1).get_attribute('class') or ''))
            pg.goto(SITE + '#today'); pg.wait_for_selector('.core-tile'); pg.wait_for_timeout(200)
            check(f'{E}: «Сегодня» ведёт на первую формулу', pg.locator('.core-tile a.btn-main').get_attribute('href') == '#c1' and 'Я есть' in pg.locator('.core-tile h2').inner_text())

            pg.goto(SITE + '#c1'); pg.wait_for_selector('.formula'); pg.wait_for_timeout(400)
            les = CORE['lessons'][0]
            check(f'{E}: формула — слоты со словами и неизменные части', pg.locator('.formula .slot').count() == 1 and pg.locator('.formula .fix').count() == 1, pg.locator('.formula').inner_text())
            check(f'{E}: семь шагов занятия', pg.locator('section.step').count() == 7)
            check(f'{E}: у формулы есть примеры, ловушка и таблица слотов', pg.locator('#body-formula .line').count() >= 5 and pg.locator('.trap').count() == 1 and pg.locator('.slot-row').count() == 3)
            check(f'{E}: лестница — 16 заданий, 4 ступени', pg.locator('#body-ladder .q').count() == 16 and pg.locator('h3.rung').count() == 4, pg.locator('h3.rung').count())
            check(f'{E}: подсказка есть и ответа не выдаёт', pg.locator('#body-ladder details.hint').count() == 16 and not any(t.get('a') is not None and les['ladder']['tasks'][0]['opts'][0] in pg.locator('details.hint p').first.inner_text() for t in les['ladder']['tasks'][:1]))
            pg.locator('#body-ladder details.hint summary').first.click()
            check(f'{E}: подсказка открывается', pg.locator('#body-ladder details.hint[open] p').count() == 1)
            check(f'{E}: страница не шире экрана', not pg.evaluate('document.documentElement.scrollWidth>innerWidth+1'))
            pg.screenshot(path=str(ROOT / f'tests/ui/shots/en_core_{eng.name}_{name}.png'), full_page=True)

            # ниже 80%: три верных на ступени 1 + остальные неверно
            key = 'c1:ladder'
            tasks = les['ladder']['tasks']
            for i, t in enumerate(tasks): answer(pg, key, i, t, right=(i % 2 == 0 and i < 8))
            note = pg.locator('#lad-sum-' + key.replace(':', '\\:') + ' .note').inner_text() if False else pg.locator('[id="lad-sum-c1:ladder"] .note').inner_text()
            check(f'{E}: 50% — формула не засчитана, предложено переделать ошибки', 'Нужно хотя бы 80%' in note and pg.locator('[data-act="ladderRetry"]').count() == 1, note[:80])
            check(f'{E}: шаг «Тренажёр» не отмечен', pg.evaluate("document.querySelector('#st-ladder').classList.contains('done')") is False)
            errs_n = pg.evaluate("Object.keys(JSON.parse(localStorage.getItem(Object.keys(localStorage).find(k=>k.startsWith('apollo_en_v1:')))).state.errors||{}).length")
            check(f'{E}: ошибки лестницы ушли в банк ошибок и карточки', errs_n >= 6, errs_n)
            pg.locator('[data-act="ladderRetry"]').click(); pg.wait_for_timeout(100)
            left = pg.locator('#body-ladder .q').count()
            check(f'{E}: «Переделать ошибки» оставляет верные ответы', pg.locator('[id="lad-sum-c1:ladder"] .note').count() == 0 and pg.locator('#body-ladder .q .opt.right, #body-ladder .q .ok').count() >= 4)
            for i, t in enumerate(tasks):
                if pg.locator(f'[data-key="{key}"][data-i="{i}"]:not([disabled])').count(): answer(pg, key, i, t, right=True)
            pg.wait_for_timeout(100)
            check(f'{E}: после исправления — формула засчитана', 'Формула усвоена' in pg.locator('[id="lad-sum-c1:ladder"] .note').inner_text() or 'Верно' in pg.locator('[id="lad-sum-c1:ladder"] .note').inner_text())
            check(f'{E}: шаг «Тренажёр» отмечен', pg.evaluate("document.querySelector('#st-ladder').classList.contains('done')") is True)

            pg.goto(SITE + '#c2'); pg.wait_for_selector('.formula'); pg.wait_for_timeout(300)
            check(f'{E}: формула 2 предупреждает, что нужно закончить первую', pg.locator('.note.warn', has_text='Сначала закончи').count() == 1)
            for n in range(1, len(CORE['lessons']) + 1):
                pg.goto(SITE + f'#c{n}'); pg.wait_for_selector('.formula'); pg.wait_for_timeout(250)
                check(f'{E}: формула {n} открывается целиком', pg.locator('section.step').count() == 7 and pg.locator('#body-sayit .phrase').count() == 6 and pg.locator('#body-talk .chat').count() == 1 and pg.locator('#body-write textarea').count() == 1)
                if pg.evaluate('document.documentElement.scrollWidth>innerWidth+1'): check(f'{E}: формула {n} не шире экрана', False)
            check(f'{E}: нет ошибок JS', not errs, errs[:2])
            b.close()
print(f"\n{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
