"""English «Сегодня»: the cards of a row are one height, their buttons (and the streak's week) on one line at the bottom;
on a phone the cards go one under another at their own height. Local mode, no API."""
import sys
from playwright.sync_api import sync_playwright
res = []
def check(n, c, x=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (f"  [{x}]" if x else ""))
ROWS = """()=>[...document.querySelectorAll('main .grid-2')].map(g=>[...g.children].map(t=>{const r=t.getBoundingClientRect(),
  last=t.lastElementChild.getBoundingClientRect();return{top:Math.round(r.top),h:Math.round(r.height),bottom:Math.round(r.bottom),
  last:Math.round(last.bottom),pad:Math.round(r.bottom-last.bottom),cls:t.lastElementChild.className}}))"""
with sync_playwright() as p:
    for eng in (p.chromium, p.webkit):
        E = eng.name
        for w, h, scheme in ((1280, 900, 'dark'), (390, 844, 'light')):
            b = eng.launch(); c = b.new_context(viewport={'width': w, 'height': h}, color_scheme=scheme, service_workers='block'); c.add_init_script("window.PBQ_API_URL='';")
            for pat in ("**://*.onrender.com/**", "**://fonts.googleapis.com/**", "**://fonts.gstatic.com/**"): c.route(pat, lambda r: r.abort())
            pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
            pg.goto('http://127.0.0.1:8765/english.html'); pg.wait_for_selector('main .grid-2 .tile'); pg.wait_for_timeout(300)
            rows = pg.evaluate(ROWS)
            check(f"{E} {w}: на «Сегодня» два ряда карточек по две", len(rows) == 2 and all(len(r) == 2 for r in rows), str(rows))
            if w > 719:
                for k, r in enumerate(rows, 1):
                    check(f"{E} {w}: ряд {k} — карточки одной высоты", abs(r[0]['h'] - r[1]['h']) <= 1, f"{r[0]['h']} и {r[1]['h']}")
                    check(f"{E} {w}: ряд {k} — нижние ряды (кнопки, дни недели) на одной линии у низа", abs(r[0]['last'] - r[1]['last']) <= 1 and max(x['pad'] for x in r) <= 30, str([(x['cls'], x['last'], x['pad']) for x in r]))
            else:
                flat = [x for r in rows for x in r]
                check(f"{E} {w}: на телефоне карточки одна под другой, без пустот внутри", all(a['top'] < b_['top'] for a, b_ in zip(flat, flat[1:])) and all(x['pad'] <= 30 for x in flat), str([(x['top'], x['pad']) for x in flat]))
            pg.screenshot(path=f'shots/en_layout_{E}_{w}.png', full_page=True)
            check(f"{E} {w}: нет ошибок JS", not errs, '; '.join(errs)[:300])
            b.close()
print(f"\n{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
