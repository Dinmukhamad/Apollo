"""Стрелки ← → листают шаги урока, как «Назад» и «Дальше»: в уроках курса (#u…) и в занятиях недели (#w…d…).
После последнего шага → ведёт туда же, куда кнопка (следующий урок, проект или журнал). Стрелки не листают, пока курсор
в поле ответа или в редакторе кода и пока открыто окно; на варианте ответа (радиокнопка) → листает, а выбор не меняется."""
import json, sys
from pathlib import Path
ROOT = Path(__file__).resolve().parents[2]
SITE = 'http://127.0.0.1:8765/'
def steps(lid): return json.load(open(f'{ROOT}/protected/lessons/{lid}.json'))['steps']
from playwright.sync_api import sync_playwright
res = []
def check(n, c, x=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (f"  [{x}]" if x else ""))
HASH = "RL.id+'/'+(RL.step+1)"  # шаг урока курса; у первого шага адрес бывает и без номера (#u9-6)
with sync_playwright() as p:
    for eng in (p.chromium, p.webkit):
        E = eng.name
        b = eng.launch(); c = b.new_context(viewport={'width': 1280, 'height': 900}, service_workers='block'); c.add_init_script("window.PBQ_API_URL='';")
        for pat in ("**://*.onrender.com/**", "**://fonts.googleapis.com/**", "**://fonts.gstatic.com/**"): c.route(pat, lambda r: r.abort())
        pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        def at(h): pg.wait_for_function(f"view==='lessons'&&RL.id+'/'+(RL.step+1)==={json.dumps(h[2:])}&&!!document.querySelector('.ls-nav')", timeout=8000)
        # урок курса 9.6 «Форматирование строк»: 1 — текст, 2–6 — вопросы с вариантами, 7–11 — задачи
        pg.goto(SITE + '#u9-6/1'); at('#u9-6/1')
        pg.keyboard.press('ArrowLeft'); pg.wait_for_timeout(200)
        check(f"{E}: на первом шаге ← ничего не делает", pg.evaluate(HASH) == '9-6/1', pg.evaluate(HASH))
        pg.keyboard.press('ArrowRight'); at('#u9-6/2')
        check(f"{E}: → — шаг 2", pg.evaluate(HASH) == '9-6/2')
        pg.keyboard.press('ArrowLeft'); at('#u9-6/1')
        check(f"{E}: ← — снова шаг 1", pg.evaluate(HASH) == '9-6/1')
        # вариант ответа выбран и в фокусе: → листает дальше, выбор не перескакивает на соседний
        pg.goto(SITE + '#u9-6/2'); at('#u9-6/2')
        pg.locator('.ls-opt input').nth(1).check(); pg.locator('.ls-opt input').nth(1).focus()
        # → на радиокнопке гасит её родное действие (переход к соседнему варианту) — значит, выбор не меняется
        prevented = pg.evaluate("(()=>{const r=document.activeElement,ev=new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true});r.dispatchEvent(ev);return r.matches('.ls-opt input')&&ev.defaultPrevented})()")
        at('#u9-6/3')
        check(f"{E}: фокус на варианте ответа — → открывает шаг 3", pg.evaluate(HASH) == '9-6/3')
        check(f"{E}: …а выбор не перескакивает на соседний вариант", prevented)
        # поле ответа и редактор: стрелки двигают курсор, шаг не меняется
        k = next(i + 1 for i, s in enumerate(steps('9-3')) if s['type'] == 'input')
        pg.goto(SITE + f'#u9-3/{k}'); at(f'#u9-3/{k}')
        pg.fill('#ls-ans', 'abc'); pg.focus('#ls-ans'); pg.keyboard.press('ArrowLeft'); pg.keyboard.press('ArrowRight'); pg.wait_for_timeout(200)
        check(f"{E}: в поле ответа стрелки не листают", pg.evaluate(HASH) == f'9-3/{k}', pg.evaluate(HASH))
        pg.goto(SITE + '#u9-6/7'); at('#u9-6/7'); pg.wait_for_selector('.ls-step textarea')
        pg.focus('.ls-step textarea'); pg.keyboard.press('ArrowRight'); pg.wait_for_timeout(200)
        check(f"{E}: в редакторе кода стрелки не листают", pg.evaluate(HASH) == '9-6/7', pg.evaluate(HASH))
        # окно поверх урока: стрелки не листают
        pg.evaluate("document.activeElement.blur();$('#accountDialog')?.showModal()")
        pg.keyboard.press('ArrowRight'); pg.wait_for_timeout(200)
        check(f"{E}: открыто окно — стрелки не листают", pg.evaluate(HASH) == '9-6/7', pg.evaluate(HASH))
        pg.evaluate("document.querySelector('dialog[open]')?.close()")
        # последний шаг 9.3 — → ведёт в следующий урок 9.4, как кнопка
        n = len(steps('9-3'))
        pg.goto(SITE + f'#u9-3/{n}'); at(f'#u9-3/{n}')
        pg.keyboard.press('ArrowRight')
        pg.wait_for_function("location.hash.startsWith('#u9-4')&&document.querySelector('.ls-lesson .eyebrow')?.textContent.includes('урок 9.4')", timeout=8000)
        check(f"{E}: после последнего шага → открывает урок 9.4", pg.evaluate("RL.id") == '9-4')
        # занятие недели 7 (шаги-квадратики): → и ← с любого места страницы
        pg.goto(SITE + '#w7d1'); pg.wait_for_selector('#lessonPage #lessonSteps .sq'); pg.wait_for_timeout(200)
        pg.evaluate("setStep(1)"); pg.wait_for_timeout(200); s0 = pg.evaluate("lesson.step")
        pg.evaluate("document.activeElement.blur()")
        pg.keyboard.press('ArrowRight'); pg.wait_for_function(f"lesson.step==={s0 + 1}", timeout=5000)
        check(f"{E}: занятие 7.1 — → следующий шаг", pg.evaluate("lesson.step") == s0 + 1)
        pg.keyboard.press('ArrowLeft'); pg.wait_for_function(f"lesson.step==={s0}", timeout=5000)
        check(f"{E}: занятие 7.1 — ← предыдущий шаг", pg.evaluate("lesson.step") == s0)
        # на квадратиках — как раньше: фокус остаётся на текущем квадратике
        pg.focus('#lessonSteps [aria-selected="true"]'); pg.keyboard.press('ArrowRight'); pg.wait_for_function(f"lesson.step==={s0 + 1}", timeout=5000)
        check(f"{E}: на квадратиках → двигает и фокус", pg.evaluate("document.activeElement?.getAttribute('aria-selected')") == 'true')
        # в редакторе задачи занятия стрелки не листают
        code = pg.evaluate("STEPS(7,0).findIndex(x=>x[2]==='code')")
        if code >= 0:
            key = pg.evaluate(f"STEPS(7,0)[{code}][0]")
            pg.evaluate(f"setStep({code})"); pg.wait_for_selector(f'#pane-{key} textarea.editor')
            pg.focus(f'#pane-{key} textarea.editor'); pg.keyboard.press('ArrowRight'); pg.wait_for_timeout(200)
            check(f"{E}: в редакторе занятия стрелки не листают", pg.evaluate("lesson.step") == code)
        # последний шаг занятия — → открывает следующее занятие, как кнопка «Следующий урок»
        last = pg.evaluate("STEPS(7,0).length-1")
        pg.evaluate(f"setStep({last});document.activeElement.blur()"); pg.wait_for_timeout(200)
        pg.keyboard.press('ArrowRight'); pg.wait_for_function("lesson&&lesson.n===7&&lesson.i===1", timeout=8000)
        check(f"{E}: после последнего шага занятия 7.1 → занятие 7.2", pg.evaluate("[lesson.n,lesson.i]") == [7, 1])
        # дни недель 1–6 — одна страница: → ведёт к следующему дню, как кнопка «Следующий урок»
        pg.goto(SITE + '#w1d1'); pg.wait_for_function("lesson&&lesson.one&&lesson.n===1&&lesson.i===0&&!!document.querySelector('#lessonPage')", timeout=8000); pg.wait_for_timeout(200)
        pg.keyboard.press('ArrowRight'); pg.wait_for_function("lesson&&lesson.n===1&&lesson.i===1", timeout=8000)
        check(f"{E}: день 1.1 (одна страница) — → день 1.2", pg.evaluate("[lesson.n,lesson.i]") == [1, 1])
        check(f"{E}: нет ошибок JS", not errs, '; '.join(errs)[:300])
        c.close(); b.close()
print(f"\n{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
