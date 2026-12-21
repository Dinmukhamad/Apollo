"""English: распознавание речи во время записи и в приложении на экране «Домой» на iPhone. Раньше там оно было выключено
заранее, и после записи всегда просило продиктовать то же через клавиатуру. Теперь пробуется; если служба распознавания
отказала (service-not-allowed), это запоминается и дальше — диктовка через клавиатуру. Микрофон, запись и распознавание
подменены (локальный режим, без API)."""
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
      const r=[{transcript:'I want to cook dinner'}];r.isFinal=true;this.onresult?.({results:[r],resultIndex:0})},150)}
    stop(){setTimeout(()=>this.onend?.(),30)} abort(){setTimeout(()=>this.onend?.(),10)}}
  window.SpeechRecognition=window.webkitSpeechRecognition=FakeSR;
  MediaDevices.prototype.getUserMedia=async function(){const ac=new (window.AudioContext||window.webkitAudioContext)(),o=ac.createOscillator(),d=ac.createMediaStreamDestination();o.connect(d);o.start();return d.stream};
  window.MediaRecorder=class{constructor(s,o){this.stream=s;this.mimeType='audio/mp4';this.state='inactive'}static isTypeSupported(t){return t==='audio/mp4'}
    start(){this.state='recording'}stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['x'],{type:'audio/mp4'})});setTimeout(()=>this.onstop?.(),0)}}"""
PICK = "Object.keys(voiceTasks).find(k=>voiceTasks[k].kind==='phrase'&&document.querySelector(`[data-act=\"record\"][data-key=\"${k}\"]`))"
with sync_playwright() as p:
    for E, eng, dev, home in (('iphone-app', p.webkit, p.devices['iPhone 13'], 'true'), ('desktop', p.chromium, None, 'false')):
        b = eng.launch()
        c = b.new_context(**(dev or {'viewport': {'width': 1280, 'height': 900}}), service_workers='block')
        c.add_init_script(FAKE % home)
        for pat in ("**://*.onrender.com/**", "**://fonts.googleapis.com/**", "**://fonts.gstatic.com/**"): c.route(pat, lambda r: r.abort())
        pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
        pg.goto(SITE + '#w1d1'); pg.wait_for_selector('[data-act="record"]'); pg.wait_for_timeout(300)
        key = pg.evaluate(PICK)
        btn = f'[data-act="record"][data-key="{key}"]'

        def say_once():
            pg.locator(btn).dispatch_event('click'); pg.wait_for_function(f"document.querySelector('{btn}').classList.contains('rec')")
            pg.wait_for_timeout(500); pg.locator(btn).dispatch_event('click')
            pg.wait_for_function(f"!document.querySelector('{btn}').classList.contains('rec')"); pg.wait_for_timeout(600)

        if E == 'iphone-app':
            check(f"{E}: страница видит iPhone и приложение с экрана «Домой»", pg.evaluate("IOS&&navigator.standalone===true") and pg.evaluate("canListen()"))
        say_once()
        box = pg.locator(f'[id="vo-{key}"]').inner_text()
        check(f"{E}: во время записи распознавание пробуется и даёт текст", 'start' in pg.evaluate("__mic") and pg.evaluate(f"voiceMeta('{key}')?.heard") == 'I want to cook dinner', box[:160])
        check(f"{E}: нет просьбы продиктовать через клавиатуру", 'не распознаёт речь' not in box and 'клавиатур' not in box, box[:160])
        if E == 'iphone-app':
            # служба распознавания отказала: понятное сообщение, отказ запоминается, дальше — сразу клавиатура
            pg.evaluate("__srMode='refuse';__mic.length=0"); say_once()
            box = pg.locator(f'[id="vo-{key}"]').inner_text()
            check(f"{E}: отказ службы — просьба продиктовать через клавиатуру, отказ запомнен", 'Здесь браузер не распознаёт речь' in box and pg.evaluate("localStorage.getItem('apollo_en_no_sr')") == '1', box[:160])
            pg.evaluate("__mic.length=0"); say_once()
            check(f"{E}: после отказа запись идёт без попытки распознавания", pg.evaluate("__mic") == [] and not pg.evaluate("canListen()"))
        check(f"{E}: нет ошибок JS", not errs, errs[:2])
        c.close(); b.close()
print(f"\n{sum(res)}/{len(res)}"); sys.exit(0 if all(res) else 1)
