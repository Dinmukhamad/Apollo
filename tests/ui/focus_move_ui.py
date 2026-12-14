"""Кружок фокус-блока: перетаскивается, прилипает к левому или правому краю, не заходит на шапку и нижнюю панель,
нажатие после перетаскивания не открывает окно наставника, место переживает перезагрузку и уходит в настройки аккаунта
(/api/prefs: fab); кнопка «Кружок — в правый нижний угол» возвращает его. Перетаскивание — событиями указателя
(dispatch_event): реальные клики WebKit без активного экрана не проходят."""
import json, sys
from pathlib import Path
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[2]
res, puts = [], []
def check(n, c, x=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (f"  [{x}]" if x else ""))
prefs = {}
def fake(route):
    req, path = route.request, route.request.url.split('https://fake.test', 1)[1].split('?')[0]
    if path.startswith('/api/content/english/'):
        return route.fulfill(status=200, content_type='application/json', body=(ROOT / 'protected' / 'english' / path.rsplit('/', 1)[1]).read_text(encoding='utf-8'))
    if path == '/api/prefs' and req.method == 'PUT':
        body = json.loads(req.post_data); puts.append(body); prefs.update(body['prefs'])
    body = {'/api/en/state': {'state': None, 'revision': 0}, '/api/prefs': {'prefs': prefs}, '/api/focus': {'days': {}}, '/api/tutor': {'messages': []}, '/api/en/audio': {'items': [], 'used': 0, 'quota': 1}}.get(path, {})
    return route.fulfill(status=200, content_type='application/json', body=json.dumps(body))
DRAG = """([dx,dy])=>{const b=document.querySelector('.focus-btn'),r=b.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
  const ev=(t,cx,cy)=>b.dispatchEvent(new PointerEvent(t,{pointerId:7,isPrimary:true,button:0,clientX:cx,clientY:cy,bubbles:true,cancelable:true}));
  ev('pointerdown',x,y);for(let k=1;k<=8;k++)ev('pointermove',x+dx*k/8,y+dy*k/8);ev('pointerup',x+dx,y+dy);b.click()}"""
RECT = "(()=>{const r=document.querySelector('.focus-btn').getBoundingClientRect();return [r.left,r.top,r.right,r.bottom,innerWidth,innerHeight]})()"
with sync_playwright() as p:
    for eng in (p.chromium, p.webkit):
        E = eng.name
        prefs.clear(); puts.clear()
        b = eng.launch(); c = b.new_context(viewport={'width': 1280, 'height': 800}, service_workers='block')
        c.add_init_script("window.PBQ_API_URL='https://fake.test';localStorage.setItem('dinmukhamad_python_roadmap_44_v1_auth',JSON.stringify({login:'tester',token:'t'}));")
        c.route('https://fake.test/**', fake)
        for pat in ("**://*.onrender.com/**", "**://fonts.googleapis.com/**", "**://fonts.gstatic.com/**"): c.route(pat, lambda r: r.abort())
        pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto('http://127.0.0.1:8765/english.html'); pg.wait_for_selector('#focusFab:not([hidden])'); pg.wait_for_timeout(300)
        l, t, r, bt, W, H = pg.evaluate(RECT)
        check(f"{E}: по умолчанию — справа внизу", W - r < 40 and H - bt < 40, str([l, t, r, bt]))
        pg.evaluate(DRAG, [-(l - 200), -(t - 300)])  # влево и вверх, к точке (200, 300)
        pg.wait_for_timeout(450)
        l, t, r, bt, W, H = pg.evaluate(RECT)
        cls = pg.get_attribute('#focusFab', 'class')
        check(f"{E}: отпустил — кружок прилип к левому краю на той же высоте", l < 40 and abs((t + bt) / 2 - 300) < 40 and 'left' in cls and 'up' in cls, f"{[round(l), round(t)]} {cls}")
        check(f"{E}: нажатие после перетаскивания не открывает окно и не запускает блок", pg.evaluate("StepFocus.running()") is False and pg.evaluate("StepFocus.isOpen()") is False)
        pg.wait_for_timeout(500)
        check(f"{E}: место ушло в настройки аккаунта (PUT /api/prefs fab)", any(x['prefs'].get('fab', {}).get('side') == 'left' for x in puts), str(puts[-1:]))
        pg.locator('.focus-btn').dispatch_event('click'); pg.wait_for_selector('.focus-panel:not([hidden])')
        check(f"{E}: обычное нажатие открывает окно наставника", pg.evaluate("StepFocus.isOpen()") is True and pg.evaluate("StepFocus.running()") is False)
        pg.locator('.focus-panel [data-focus="start"]').dispatch_event('click')
        check(f"{E}: «Начать» в окне запускает блок, окно остаётся", pg.evaluate("StepFocus.running()") is True and pg.locator('.focus-panel').is_visible())
        pb, bb = pg.evaluate("[document.querySelector('.focus-panel').getBoundingClientRect().top, document.querySelector('.focus-btn').getBoundingClientRect().bottom]")
        check(f"{E}: кружок сверху — панель открывается под ним", pb > bb, f"{pb} {bb}")
        pg.reload(); pg.wait_for_selector('#focusFab:not([hidden])'); pg.wait_for_timeout(400)
        l, t, r, bt, W, H = pg.evaluate(RECT)
        check(f"{E}: после перезагрузки кружок на своём месте", l < 40 and abs((t + bt) / 2 - 300) < 40, str([round(l), round(t)]))
        pg.evaluate(DRAG, [0, -400]); pg.wait_for_timeout(450)
        hud = pg.evaluate("document.querySelector('.hud').getBoundingClientRect().bottom")
        check(f"{E}: на шапку не заходит", pg.evaluate(RECT)[1] >= hud + 5, f"{pg.evaluate(RECT)[1]} / шапка до {hud}")
        pg.locator('.focus-btn').dispatch_event('click'); pg.wait_for_selector('[data-focus="home"]')
        pg.locator('[data-focus="home"]').dispatch_event('click'); pg.wait_for_timeout(300)
        l, t, r, bt, W, H = pg.evaluate(RECT)
        check(f"{E}: «в правый нижний угол» возвращает кружок", W - r < 40 and H - bt < 40, str([round(r), round(bt)]))
        check(f"{E}: нет ошибок JS", not errs, '; '.join(errs)[:300])
        c.close()
        # телефон: нижняя панель разделов — кружок над ней, даже если тянуть вниз
        c = b.new_context(viewport={'width': 390, 'height': 844}, service_workers='block'); c.add_init_script("window.PBQ_API_URL='';")
        for pat in ("**://*.onrender.com/**", "**://fonts.googleapis.com/**", "**://fonts.gstatic.com/**"): c.route(pat, lambda r: r.abort())
        pg = c.new_page(); pg.goto('http://127.0.0.1:8765/english.html'); pg.wait_for_selector('#focusFab:not([hidden])'); pg.wait_for_timeout(300)
        pg.evaluate(DRAG, [-250, 400]); pg.wait_for_timeout(450)
        dock = pg.evaluate("document.querySelector('.dock').getBoundingClientRect().top")
        l, t, r, bt, W, H = pg.evaluate(RECT)
        check(f"{E} 390: на нижнюю панель не заходит и прилип к левому краю", bt <= dock - 5 and l < 40, f"низ {bt} / панель с {dock}, слева {l}")
        c.close(); b.close()
print(f"\n{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
