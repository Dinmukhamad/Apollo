import json, secrets
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
ROOT = Path(__file__).resolve().parents[2]  # the repository
PROT=(ROOT / 'protected')
res=[]
def check(n,c,x=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ")+n+(f"  [{x}]" if x else ""))

class FakeAPI:
    """the API of server/main.py + server/auth.py, in memory"""
    def __init__(s): s.users={}; s.sessions={}; s.states={}; s.log=[]
    def handle(s, route):
        rq=route.request; u=urlparse(rq.url); path=u.path; m=rq.method
        cors={'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'authorization,content-type','Access-Control-Allow-Methods':'GET,PUT,POST,OPTIONS'}
        def out(code,body=None,headers=None): route.fulfill(status=code,headers={**cors,'Content-Type':'application/json',**(headers or {})},body=json.dumps(body) if body is not None else '')
        if m=='OPTIONS': return route.fulfill(status=204,headers=cors)
        tok=(rq.headers.get('authorization') or '')[7:]
        user=s.sessions.get(tok)
        s.log.append((m,path,bool(user)))
        body=json.loads(rq.post_data) if rq.post_data else {}
        def session(login):
            t='pbq_'+secrets.token_hex(8); s.sessions[t]=login; return t
        if path=='/api/auth/register':
            if body.get('invite')!='inv': return out(403,{'detail':'Неверный код приглашения.'})
            if body['login'] in s.users: return out(409,{'detail':'Такой логин уже занят.'})
            rec='ABCDE-FGHJK-LMNPQ-RSTUV'; s.users[body['login']]={'pw':body['password'],'rec':rec}
            return out(200,{'token':session(body['login']),'login':body['login'],'recovery':rec,'claimed':len(s.users)==1})
        if path=='/api/auth/login':
            uu=s.users.get(body['login'].lower())
            if not uu or uu['pw']!=body['password']: return out(401,{'detail':'Неверный логин или пароль.'})
            return out(200,{'token':session(body['login'].lower()),'login':body['login'].lower()})
        if path=='/api/auth/recover':
            uu=s.users.get(body['login'])
            if not uu or uu['rec']!=body['recovery'].upper(): return out(401,{'detail':'Неверный логин или код восстановления.'})
            uu['pw']=body['password']; uu['rec']='WXYZ2-34567-89ABC-DEFGH'
            for t in [t for t,l in s.sessions.items() if l==body['login']]: del s.sessions[t]
            return out(200,{'token':session(body['login']),'login':body['login'],'recovery':uu['rec']})
        if not user: return out(401,{'detail':'Нужно войти.'})
        if path=='/api/auth/logout': del s.sessions[tok]; return out(200,{'ok':True})
        if path=='/api/auth/me': return out(200,{'login':user})
        if path=='/api/auth/password':
            if s.users[user]['pw']!=body['old']: return out(401,{'detail':'Текущий пароль неверный.'})
            s.users[user]['pw']=body['new']; return out(200,{'ok':True})
        if path=='/api/state':
            cur=s.states.get(user)
            if m=='GET': return out(200,cur or {'state':None,'revision':0,'saved_at':None,'updated_at':None})
            rev=cur['revision'] if cur else 0
            if body['base_revision']!=rev: return out(409,{'detail':{'message':'conflict',**cur}})
            s.states[user]={'state':body['state'],'revision':rev+1,'saved_at':body.get('saved_at'),'updated_at':None}
            return out(200,{'revision':rev+1,'updated_at':None})
        if path=='/api/history': return out(200,[])
        if path.startswith('/api/content/'):
            f=PROT/path[len('/api/content/'):]
            return route.fulfill(status=200,headers={**cors,'Content-Type':'application/json'},body=f.read_bytes()) if f.is_file() else out(404,{'detail':'нет'})
        return out(404,{'detail':'нет'})

with sync_playwright() as p:
    for eng in (p.webkit,p.chromium):
        E=eng.name; api=FakeAPI()
        b=eng.launch(); c=b.new_context(viewport={'width':1280,'height':900},service_workers='block')
        c.add_init_script("window.PBQ_API_URL='https://api.test';")
        for pat in ("**://*.onrender.com/**","**://fonts.googleapis.com/**","**://fonts.gstatic.com/**"): c.route(pat,lambda r:r.abort())
        c.route("https://api.test/**",api.handle)
        static=[]; c.on('request',lambda r: static.append(r.url) if '/protected/' in r.url else None)
        pg=c.new_page(); errs=[]; pg.on('pageerror',lambda e:errs.append(str(e)))
        pg.goto('http://127.0.0.1:8765/#map'); pg.wait_for_selector('.auth-card')
        check(f"{E}: без входа — только экран входа", pg.locator('#tabs').is_visible()==False and pg.locator('#rtTree').count()==0 and pg.locator('.quest').count()==0)
        check(f"{E}: до входа материалы не запрашиваются", not [x for x in api.log if x[1].startswith('/api/content')] and not static)
        check(f"{E}: страница входа без шапки и подвала сайта, вкладки «Вход» и «Регистрация», «Забыли пароль?» у пароля",
              not pg.locator('.hud').is_visible() and not pg.locator('.foot').is_visible() and pg.locator('.auth-tabs [data-auth-tab]').count() == 2
              and pg.locator('#authForm .field-top [data-auth-tab="recover"]').count() == 1)
        # registration
        pg.locator('[data-auth-tab="register"]').dispatch_event('click'); pg.wait_for_selector('#authForm[data-kind="register"]')
        def fill(**kw):
            for k,v in kw.items(): pg.fill(f'#authForm [name="{k}"]',v)
        fill(login='dina',password='long password 1',password2='long password 2',invite='inv'); pg.locator('#authForm [type=submit]').dispatch_event('click')
        check(f"{E}: пароли не совпадают — ошибка", 'не совпадают' in pg.locator('#authError').inner_text())
        check(f"{E}: поле с ошибкой подсвечено, подсказки под полями по вводу", pg.locator('#af-password2[aria-invalid="true"]').count() == 1
              and 'bad' in pg.locator('[data-hint="password2"]').get_attribute('class') and 'ok' in pg.locator('[data-hint="password"]').get_attribute('class')
              and 'ok' in pg.locator('[data-hint="login"]').get_attribute('class'))
        pg.locator('[data-pw-toggle="af-password"]').dispatch_event('click')
        shown = pg.locator('#af-password').get_attribute('type'); pg.locator('[data-pw-toggle="af-password"]').dispatch_event('click')
        check(f"{E}: пароль показывается и прячется кнопкой", shown == 'text' and pg.locator('#af-password').get_attribute('type') == 'password')
        fill(password2='long password 1',invite='bad'); pg.locator('#authForm [type=submit]').dispatch_event('click'); pg.wait_for_function("document.querySelector('#authError').innerText.includes('приглашения')")
        check(f"{E}: неверный код приглашения — ошибка сервера", 'Неверный код приглашения' in pg.locator('#authError').inner_text())
        fill(invite='inv'); pg.locator('#authForm [type=submit]').dispatch_event('click')
        try: pg.wait_for_selector('.auth-code',timeout=8000)
        except Exception: print('DEBUG', pg.evaluate("document.querySelector('#view').innerText.slice(0,400)"), pg.evaluate('JSON.stringify(auth)'), api.log[-3:], errs); raise
        check(f"{E}: после регистрации показан код восстановления", pg.locator('.auth-code').inner_text()=='ABCDE-FGHJK-LMNPQ-RSTUV' and pg.locator('[data-auth-continue]').is_disabled())
        pg.locator('#recoverySaved').check(force=True) if E=='chromium' else pg.evaluate("document.querySelector('#recoverySaved').click()")
        pg.wait_for_function("!document.querySelector('[data-auth-continue]').disabled")
        pg.locator('[data-auth-continue]').dispatch_event('click'); pg.wait_for_selector('#tabs .tab')
        check(f"{E}: вход выполнен — сайт открыт", pg.locator('#tabs').is_visible() and pg.evaluate("auth.login")=='dina')
        pg.wait_for_function("RL.index&&RM.data!==undefined",timeout=20000); pg.evaluate("go('map')"); pg.wait_for_selector('#rtTree [data-rm-open]',timeout=20000)
        got=[x for x in api.log if x[1].startswith('/api/content')]
        check(f"{E}: материалы идут через API и только с сессией", got and all(x[2] for x in got) and not static, f"{len(got)} запросов, статика {len(static)}")
        pg.evaluate("go('today')"); pg.wait_for_selector('.plan-box'); pg.locator('[data-plan="6"]').dispatch_event('click')
        pg.wait_for_function("ui.srv.rev>0&&!ui.srv.dirty",timeout=20000)
        check(f"{E}: записи сохраняются в базе аккаунта", api.states['dina']['state']['plan'] and list(api.states['dina']['state']['plan'].values())==[6])
        pg.reload(); pg.wait_for_selector('#tabs .tab')
        check(f"{E}: после перезагрузки вход сохраняется", pg.locator('.auth-card').count()==0)
        # logout
        check(f"{E}: в шапке нет кнопки настроек, есть аватар", pg.locator('[data-action="settings"]').count()==0 and pg.locator('.hud [data-action="account"]').count()==1)
        pg.locator('.hud [data-action="account"]').dispatch_event('click'); pg.wait_for_selector('#accountDialog[open]')
        check(f"{E}: по аватару — аккаунт, смена пароля и выход, настроек нет", pg.locator('#accountDialog #passwordForm').count()==1 and pg.locator('#accountDialog [data-action="logout"]').count()==1 and pg.locator('#settingsDialog').count()==0 and 'Настройки' not in pg.locator('#accountDialog').inner_text())
        pg.evaluate("document.querySelector('#pwDetails').open=true")
        for k,v in (('old','long password 1'),('new','long password 9'),('new2','long password 9')): pg.fill(f'#passwordForm [name="{k}"]',v)
        pg.locator('#passwordForm button').dispatch_event('click'); pg.wait_for_function("!document.querySelector('#pwDetails')?.open",timeout=10000)
        check(f"{E}: пароль меняется прямо в окне аккаунта", api.users['dina']['pw']=='long password 9')
        api.users['dina']['pw']='long password 1'
        pg.locator('[data-action="logout"]').dispatch_event('click'); pg.wait_for_selector('#confirmDialog[open]')
        pg.locator('#confirmDialog [data-confirm="ok"], #confirmDialog .btn-primary').first.dispatch_event('click'); pg.wait_for_selector('.auth-card')
        check(f"{E}: после выхода — экран входа, записей на устройстве нет, сессия закрыта", pg.evaluate("localStorage.getItem(KEY)") in (None,'null') and pg.evaluate("Object.keys(state.plan).length")==0 and not api.sessions)
        # login again: records come back from the database
        fill(login='DINA',password='long password 1'); pg.locator('#authForm [type=submit]').dispatch_event('click'); pg.wait_for_selector('#tabs .tab')
        pg.wait_for_function("Object.keys(state.plan).length===1",timeout=20000)
        check(f"{E}: вход снова — записи загружены из базы", pg.evaluate("planOf(today())")==6)
        # session ends on the server
        api.sessions.clear(); pg.evaluate("srvPull()"); pg.wait_for_selector('.auth-card',timeout=20000)
        check(f"{E}: сессия закончилась — снова экран входа с пояснением", 'Сессия закончилась' in pg.locator('#authError').inner_text())
        # recovery
        pg.locator('[data-auth-tab="recover"]').dispatch_event('click'); pg.wait_for_selector('#authForm[data-kind="recover"]')
        fill(login='dina',recovery='abcde-fghjk-lmnpq-rstuv',password='brand new pass',password2='brand new pass'); pg.locator('#authForm [type=submit]').dispatch_event('click'); pg.wait_for_selector('.auth-code')
        check(f"{E}: восстановление — новый пароль и новый код", pg.locator('.auth-code').inner_text()=='WXYZ2-34567-89ABC-DEFGH' and api.users['dina']['pw']=='brand new pass')
        pg.evaluate("document.querySelector('#recoverySaved').click()"); pg.locator('[data-auth-continue]').dispatch_event('click'); pg.wait_for_selector('#tabs .tab')
        # another account on this device does not see the first one's records
        api.users['friend']={'pw':'friend password','rec':'x'}
        pg.evaluate("saveAuth(null);render()"); pg.wait_for_selector('.auth-card')
        fill(login='friend',password='friend password'); pg.locator('#authForm [type=submit]').dispatch_event('click'); pg.wait_for_selector('#tabs .tab'); pg.wait_for_timeout(800)
        check(f"{E}: другой аккаунт начинает с чистых записей", pg.evaluate("Object.keys(state.plan).length")==0 and pg.evaluate("auth.login")=='friend')
        pg.set_viewport_size({'width':390,'height':850}); pg.evaluate("saveAuth(null);render()"); pg.wait_for_selector('.auth-card')
        check(f"{E}: экран входа на телефоне без прокрутки вбок, без нижнего меню", not pg.evaluate("document.documentElement.scrollWidth>innerWidth") and not pg.locator('#dock').is_visible())
        pg.screenshot(path=f'shots/auth_{E}.png')
        check(f"{E}: нет ошибок JS", not errs, errs[:2])
        b.close()
print(f"{sum(res)}/{len(res)}")
