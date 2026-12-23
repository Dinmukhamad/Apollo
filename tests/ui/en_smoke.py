"""English page: JS errors and visible «undefined/NaN» on its sections (local mode, no API)."""
import re
from playwright.sync_api import sync_playwright
HASHES=['','#course','#a0.1','#a0.5','#a0.51','#a0.55','#a1.1','#a1.50','#a2.1','#a2.50','#cards','#progress','#nothing','#a0.99','#a0-1','#month','#m1d1']
found=[]
with sync_playwright() as p:
    for eng in (p.chromium,p.webkit):
        for w,h in ((1280,900),(390,844)):
            b=eng.launch();c=b.new_context(viewport={'width':w,'height':h},service_workers='block');c.add_init_script("window.PBQ_API_URL='';")
            for pat in ("**://*.onrender.com/**","**://fonts.googleapis.com/**","**://fonts.gstatic.com/**"):c.route(pat,lambda r:r.abort())
            pg=c.new_page();errs=[];pg.on('pageerror',lambda e:errs.append(str(e)))
            pg.on('console',lambda m:m.type=='error' and not re.search(r'fonts|onrender|net::ERR',m.text) and errs.append('console: '+m.text))
            pg.goto('http://127.0.0.1:8765/english.html');pg.wait_for_timeout(1500)
            for hs in HASHES:
                pg.evaluate(f"location.hash='{hs}'");pg.wait_for_timeout(400)
                t=pg.evaluate("document.body.innerText")
                for m in re.finditer(r'undefined|NaN|\[object Object\]|Invalid Date',t):found.append((eng.name,w,hs,t[max(0,m.start()-40):m.end()+20].replace('\n',' ')))
                if pg.evaluate("document.documentElement.scrollWidth>innerWidth+1"):found.append((eng.name,w,hs,'страница шире экрана'))
            for e in errs:found.append((eng.name,w,'js',e[:200]))
            b.close()
[print('  ',f) for f in found[:30]]
print(('PASS ' if not found else 'FAIL ')+f'страница английского: нет ошибок JS, «undefined/NaN» и вылезания за экран  [{len(found)} находок{": " + "; ".join(map(str, found[:2]))[:300] if found else ""}]')
