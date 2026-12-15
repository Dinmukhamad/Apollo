"""English на iPhone: переключатель «Без звука» глушит голос Safari. Пока звучит фраза, страница включает режим
«воспроизведение» (navigator.audioSession.type = 'playback' и тихий звук через <audio>), после фразы и при уходе со
страницы — обычный режим. На компьютере ничего не меняется. Синтезатор речи и audioSession подменены: беззвучный режим
настоящего iPhone тест не проверит — только то, что страница просит у iOS (локальный режим, без API)."""
import sys
from playwright.sync_api import sync_playwright
res = []
def check(n, c, x=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (f"  [{x}]" if x else ""))
SITE = 'http://127.0.0.1:8765/english.html'
SPY = """window.PBQ_API_URL='';window.__log=[];
  const s={t:'auto'};Object.defineProperty(s,'type',{get(){return this.t},set(v){this.t=v;__log.push('type:'+v)}});
  Object.defineProperty(navigator,'audioSession',{value:s,configurable:true});
  const P=HTMLMediaElement.prototype,play=P.play,pause=P.pause,hush=x=>(x.src||'').startsWith('data:audio/wav');
  P.play=function(){if(hush(this))__log.push('hush:play');try{return Promise.resolve(play.call(this)).catch(()=>{})}catch(e){return Promise.resolve()}};
  P.pause=function(){if(hush(this))__log.push('hush:pause');return pause.call(this)};
  if(window.speechSynthesis){speechSynthesis.speak=u=>{__log.push('speak:'+u.text);setTimeout(()=>u.dispatchEvent(new Event('end')),300)};speechSynthesis.cancel=()=>{}}"""
log = lambda pg: pg.evaluate("__log.slice()")
kind = lambda pg: pg.evaluate("navigator.audioSession.type")
with sync_playwright() as p:
    for E, eng, dev in (('iphone', p.webkit, p.devices['iPhone 13']), ('desktop', p.chromium, None)):
        b = eng.launch()
        c = b.new_context(**(dev or {'viewport': {'width': 1280, 'height': 900}}), service_workers='block')
        c.add_init_script(SPY)
        for pat in ("**://*.onrender.com/**", "**://fonts.googleapis.com/**", "**://fonts.gstatic.com/**"): c.route(pat, lambda r: r.abort())
        pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(SITE + '#w1d1'); pg.wait_for_selector('[data-act="say"]'); pg.wait_for_timeout(300)
        check(f"{E}: до первой фразы режим звука не трогается", kind(pg) == 'auto' and not [x for x in log(pg) if not x.startswith('speak:')], log(pg))
        pg.evaluate("__log.length=0")
        pg.locator('[data-act="say"]').first.dispatch_event('click'); pg.wait_for_timeout(100)
        if E == 'iphone':
            check(f"{E}: фраза — режим «воспроизведение» и тихий звук, потом голос", log(pg)[:3] == ['type:playback', 'hush:play', log(pg)[2]] and log(pg)[2].startswith('speak:') and kind(pg) == 'playback', log(pg))
            pg.wait_for_timeout(700)
            check(f"{E}: сразу после фразы режим держится (пауза между фразами диалога)", kind(pg) == 'playback')
            pg.wait_for_timeout(1500)
            check(f"{E}: через 1,5 с после фразы — снова обычный режим, тихий звук остановлен", kind(pg) == 'auto' and 'hush:pause' in log(pg), log(pg))
            # фраза, прерванная новой, режим не выключает: вторая звучит дольше, чем живёт таймер первой
            pg.evaluate("__log.length=0")
            pg.locator('[data-act="say"]').first.dispatch_event('click'); pg.wait_for_timeout(200)
            pg.evaluate("()=>{speechSynthesis.speak=u=>{__log.push('speak:'+u.text);setTimeout(()=>u.dispatchEvent(new Event('end')),2500)}}")
            pg.locator('[data-act="say"]').nth(1 if pg.locator('[data-act="say"]').count() > 1 else 0).dispatch_event('click')
            pg.wait_for_timeout(1900)
            check(f"{E}: конец прерванной фразы не выключает режим посреди новой", kind(pg) == 'playback', log(pg))
            # уход со страницы занятия — сразу обычный режим
            pg.evaluate("location.hash='today'"); pg.wait_for_timeout(300)
            check(f"{E}: ушёл с занятия — обычный режим сразу", kind(pg) == 'auto' and log(pg)[-1] in ('hush:pause', 'type:auto'), log(pg))
        else:
            check(f"{E}: на компьютере голос звучит как раньше, режим не меняется", kind(pg) == 'auto' and log(pg) and all(x.startswith('speak:') for x in log(pg)), log(pg))
        check(f"{E}: нет ошибок JS", not errs, errs[:2])
        c.close(); b.close()
print(f"\n{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
