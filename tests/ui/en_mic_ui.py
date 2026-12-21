"""English: устный ответ (T3 «Скажи») — диктовка в поле ответа. Распознавание пробуется и в приложении на экране «Домой»
на iPhone; надиктованное дописывается в поле, счётчик слов и черновик обновляются. Если служба распознавания отказала
(service-not-allowed), это запоминается: кнопки «Сказать» больше нет, вместо неё — подсказка про микрофон клавиатуры.
Распознавание подменено (локальный режим, без API). Движки — PW_ENGINES (по умолчанию chromium,webkit)."""
import os
import sys
from playwright.sync_api import sync_playwright
res = []
def check(n, c, x=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (f"  [{x}]" if x else ""))
SITE = 'http://127.0.0.1:8765/english.html'
FAKE = """window.PBQ_API_URL='';window.__mic=[];window.__srMode='ok';
  try{Object.defineProperty(navigator,'standalone',{value:%s,configurable:true})}catch(e){}
  class FakeSR{start(){__mic.push('start');setTimeout(()=>{
      if(window.__srMode==='refuse'){this.onerror?.({error:'service-not-allowed'});this.onend?.();return}
      const r=[{transcript:'I work in sales'}];r.isFinal=true;this.onresult?.({results:[r],resultIndex:0})},150)}
    stop(){setTimeout(()=>this.onend?.(),30)} abort(){setTimeout(()=>this.onend?.(),10)}}
  window.SpeechRecognition=window.webkitSpeechRecognition=FakeSR;"""
FIELD, MIC = '[id="ans-m1:W1D1-T3"]', '#t-W1D1-T3 [data-act="mic"]'
engines = os.environ.get('PW_ENGINES', 'chromium,webkit').split(',')
with sync_playwright() as p:
    for E, eng, dev, home in (('iphone-app', 'webkit', 'iPhone 13', 'true'), ('desktop', 'chromium', None, 'false')):
        if eng not in engines:
            continue
        b = getattr(p, eng).launch()
        c = b.new_context(**(p.devices[dev] if dev else {'viewport': {'width': 1280, 'height': 900}}), service_workers='block')
        c.add_init_script(FAKE % home)
        for pat in ("**://*.onrender.com/**", "**://fonts.googleapis.com/**", "**://fonts.gstatic.com/**"): c.route(pat, lambda r: r.abort())
        pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(SITE + '#m1d1'); pg.wait_for_selector(MIC); pg.wait_for_timeout(300)
        if E == 'iphone-app':
            check(f"{E}: страница видит iPhone и приложение с экрана «Домой»", pg.evaluate("IOS&&navigator.standalone===true") and pg.evaluate("canListen()"))
        pg.fill(FIELD, 'My name is Din.')

        def say_once():
            pg.locator(MIC).dispatch_event('click'); pg.wait_for_timeout(450)
            if pg.locator(MIC).count() and 'rec' in (pg.locator(MIC).get_attribute('class') or ''): pg.locator(MIC).dispatch_event('click')
            pg.wait_for_timeout(300)

        say_once()
        check(f"{E}: надиктованное дописано в поле ответа", pg.input_value(FIELD) == 'My name is Din. I work in sales' and 'start' in pg.evaluate("__mic"), pg.input_value(FIELD))
        check(f"{E}: счётчик слов и черновик обновились", pg.locator('[id="wc-m1:W1D1-T3"]').inner_text() == '8 слов'
              and pg.evaluate("rec('m1:W1D1-T3').draft") == 'My name is Din. I work in sales', pg.locator('[id="wc-m1:W1D1-T3"]').inner_text())
        if E == 'iphone-app':
            # служба распознавания отказала: понятное сообщение, отказ запоминается, дальше — микрофон клавиатуры
            pg.evaluate("__srMode='refuse';__mic.length=0"); say_once()
            check(f"{E}: отказ службы — сообщение и отказ запомнен", 'Здесь браузер не распознаёт речь' in pg.locator('#toasts').inner_text()
                  and pg.evaluate("localStorage.getItem('apollo_en_no_sr')") == '1', pg.locator('#toasts').inner_text())
            pg.evaluate("render()"); pg.wait_for_selector(FIELD); pg.wait_for_timeout(200)
            check(f"{E}: после отказа — без кнопки «Сказать», с подсказкой про клавиатуру",
                  pg.locator(MIC).count() == 0 and 'микрофон на клавиатуре' in pg.locator('#t-W1D1-T3').inner_text())
        check(f"{E}: нет ошибок JS", not errs, errs[:2])
        c.close(); b.close()
print(f"\n{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
