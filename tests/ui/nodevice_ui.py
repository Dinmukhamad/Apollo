"""Everything in the database, nothing about devices or syncing in the interface.

- account settings (theme, map view, sounds) come from /api/prefs and every change goes there
- the settings of a device become the account's when the account has none yet
- the day's review in progress is part of the records (notes.rv) and reaches the database; ui.rv of older versions moves there
- no page or dialog says «stored on this device / in this browser», «saved in the database», «synced» and the like
"""
from common import *

with sync_playwright() as p:
    for eng in (p.webkit, p.chromium):
        E = eng.name; api = FakeAPI(); b = eng.launch()
        # 1) the account's settings are applied on any device
        api.prefs['me'] = {'theme': 'dark', 'map': 'list'}
        c, pg, errs = page(b, api, 'me')
        pg.goto('http://127.0.0.1:8765/#map'); pg.wait_for_selector('#tabs .tab')
        pg.wait_for_function("document.documentElement.getAttribute('data-theme')==='dark'&&ui.mapMode==='list'", timeout=20000)
        check(f"{E}: тема и вид карты берутся из настроек аккаунта", pg.evaluate("ui.theme") == 'dark')
        # 2) every change goes to the account
        pg.locator('.hud [data-action="theme"]').first.dispatch_event('click')  # dark → light
        pg.evaluate("setPref('sound',true)")
        pg.wait_for_function("!Object.keys(ui.prefsDirty||{}).length", timeout=20000)
        check(f"{E}: смена темы и звуков уходит в аккаунт", api.prefs['me'].get('theme') == 'light' and api.prefs['me'].get('sound') is True, api.prefs['me'])
        pg.evaluate("go('map')"); pg.wait_for_selector('[data-mode="map"]'); pg.locator('[data-mode="map"]').first.dispatch_event('click')
        pg.wait_for_function("!Object.keys(ui.prefsDirty||{}).length&&ui.mapMode==='map'", timeout=20000)
        check(f"{E}: вид карты тоже в аккаунте", api.prefs['me'].get('map') == 'map', api.prefs['me'])
        # 3) the day's review in progress is part of the records
        pg.evaluate("(()=>{const st=rvState();st.ans['w1d1@2026-12-01+1#2']='Срез не меняет строку';st.tries['w1d1@2026-12-01+1#1']=2;persistSoon()})()")
        pg.wait_for_function("ui.srv.rev>0&&!ui.srv.dirty", timeout=20000)
        t = pg.evaluate("today()"); rv = api.states['me']['state']['notes'].get('rv', {})
        check(f"{E}: «Повторение дня» в процессе — в записях базы", rv.get(t, {}).get('ans', {}).get('w1d1@2026-12-01+1#2') == 'Срез не меняет строку' and rv[t]['tries'].get('w1d1@2026-12-01+1#1') == 2, json.dumps(rv)[:200])
        check(f"{E}: в настройках устройства ответов повторения нет", 'rv' not in json.loads(pg.evaluate(f"localStorage.getItem('{KEY}_ui')")))
        # 4) no word about devices or syncing anywhere
        bad = []
        for js, sel in (("go('today')", '.quest'), ("go('map')", '#rtTree'), ("go('log')", '#view'), ("go('projects')", '.pl-stage'), ("go('rules')", '#view'),
                        ("go('library')", '#view'), ("location.hash='#courses'", '.course-card'), ("location.hash='#books'", '#lbPage'), ("location.hash='#w4d1'", '#view'),
                        ("go('today');openAccount();document.querySelector('#pwDetails').open=true", '#accountDialog[open]'),
                        ("closeDlg('accountDialog');installApp()", '#confirmDialog[open]')):
            pg.evaluate(js); pg.wait_for_selector(sel, timeout=20000); pg.wait_for_timeout(500)
            txt = pg.evaluate("document.body.innerText+' '+[...document.querySelectorAll('dialog[open]')].map(d=>d.innerText).join(' ')")
            bad += [f"{js}: …{txt[max(0, m.start() - 40):m.end() + 30]}…" for m in FORBIDDEN.finditer(txt)]
        pg.evaluate("closeDlg('confirmDialog')")
        check(f"{E}: ни на одной странице и в окнах нет слов про устройство, браузер и синхронизацию", not bad, ' | '.join(bad)[:600])
        check(f"{E}: в подвале нет состояния синхронизации", pg.locator('#syncState').count() == 0)
        check(f"{E}: окна «Твой режим» и кнопки настроек нет", pg.locator('#settingsDialog').count() == 0 and pg.locator('[data-action="settings"]').count() == 0 and pg.evaluate("typeof openSettings") == 'undefined')
        check(f"{E}: нет ошибок JS", not errs, errs[:2]); c.close()
        # 5) a device's settings become the account's when it has none; ui.rv of an older version moves into the records
        TODAY = datetime.now(ZoneInfo('Asia/Qyzylorda')).date().isoformat()
        c, pg, errs = page(b, api, 'you', ui={'theme': 'dark', 'sound': True, 'srv': {'url': 'https://api.test', 'rev': 0, 'dirty': False},
                                             'rv': {'date': TODAY, 'n': 3, 'res': {'k#0': {'ok': True}}, 'code': {}, 'ans': {'k#2': 'мой ответ'}, 'tries': {}}})
        pg.goto('http://127.0.0.1:8765/#today'); pg.wait_for_selector('#tabs .tab')
        pg.wait_for_function("!Object.keys(ui.prefsDirty||{}).length", timeout=20000); pg.wait_for_timeout(1500)
        check(f"{E}: у нового аккаунта настройки берутся с этого устройства", api.prefs.get('you', {}).get('theme') == 'dark' and api.prefs['you'].get('sound') is True, api.prefs.get('you'))
        t = pg.evaluate("today()")
        check(f"{E}: ответы повторения прежней версии перенесены в записи", pg.evaluate(f"state.notes.rv['{t}']?.ans['k#2']") == 'мой ответ' and pg.evaluate("ui.rv===undefined"))
        pg.evaluate("persist()"); pg.wait_for_function("ui.srv.rev>0&&!ui.srv.dirty", timeout=20000)
        check(f"{E}: и сохранены в базе", api.states['you']['state']['notes']['rv'][t]['ans']['k#2'] == 'мой ответ')
        check(f"{E}: нет ошибок JS (перенос)", not errs, errs[:2]); c.close()
        b.close()
print(f"\n{sum(res)}/{len(res)}")
