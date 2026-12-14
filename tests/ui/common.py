"""Shared parts of the browser tests (see tests/ui/README.md): the fake API, a signed-in page, checks, seeded records."""

import json, re, secrets, sys
from datetime import datetime
from zoneinfo import ZoneInfo
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
PROT = ROOT / 'protected'
sys.path.insert(0, str(ROOT))
from server.focus import clean_days, merge_day  # the same checks and merge as the real /api/focus
KEY = 'dinmukhamad_python_roadmap_44_v1'
res = []
def check(n, c, x=""):
    res.append(bool(c)); print(("PASS " if c else "FAIL ") + n + (f"  [{x}]" if x else ""))

def fake_fab(v):
    """prefs.fab as server/main.py clean_fab takes it: {"side": "left" | "right", "y": 0..1}, y to 3 digits; else None"""
    if not (isinstance(v, dict) and set(v) == {'side', 'y'} and v['side'] in ('left', 'right')): return None
    y = v['y']
    if isinstance(y, bool) or not isinstance(y, (int, float)) or not 0 <= y <= 1: return None
    return {'side': v['side'], 'y': round(float(y), 3)}

class FakeAPI:
    """server/main.py + server/auth.py in memory, with /api/prefs, /api/focus (server/focus.py) and the English records (/api/en/state)"""
    TUTOR = "Смотри: `format` подставляет значения **по порядку**.\n\n```python\nprint('{} и {}'.format(1, 2))\n```\n\n- первый `{}` — первое значение\n- второй — второе"
    def __init__(s): s.sessions = {}; s.states = {}; s.prefs = {}; s.focus = {}; s.en = {}; s.log = []; s.tutor = {}; s.tutor_fail = None; s.tutor_used = 0
    def handle(s, route):
        rq = route.request; path = urlparse(rq.url).path; m = rq.method
        cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'GET,PUT,POST,DELETE,OPTIONS'}
        def out(code, body=None): route.fulfill(status=code, headers={**cors, 'Content-Type': 'application/json'}, body=json.dumps(body) if body is not None else '')
        if m == 'OPTIONS': return route.fulfill(status=204, headers=cors)
        user = s.sessions.get((rq.headers.get('authorization') or '')[7:])
        body = json.loads(rq.post_data) if rq.post_data else {}
        s.log.append((m, path, body))
        if not user: return out(401, {'detail': 'Нужно войти.'})
        if path == '/api/auth/me': return out(200, {'login': user})
        if path == '/api/prefs':
            cur = s.prefs.setdefault(user, {})
            if m == 'PUT':
                p = body['prefs']
                ok = all((k == 'theme' and v in ('system', 'light', 'dark')) or (k == 'map' and v in ('map', 'list')) or (k in ('sound', 'install') and isinstance(v, bool))
                         or (k == 'fab' and fake_fab(v) is not None) for k, v in p.items())
                if not ok: return out(422, {'detail': 'Неверная настройка.'})
                cur.update({k: fake_fab(v) if k == 'fab' else v for k, v in p.items()})
            return out(200, {'prefs': cur})
        if path == '/api/focus':
            cur = s.focus.setdefault(user, {})
            if m == 'GET': return out(200, {'days': cur})
            try: days = clean_days(body.get('days'))
            except ValueError as e: return out(422, {'detail': str(e)})
            for d, l in days.items(): cur[d] = merge_day(cur.get(d, []), l)
            return out(200, {'days': {d: cur[d] for d in days}})
        if path == '/api/en/state':  # the English page, when a test opens it signed in (server/english.py)
            cur = s.en.get(user) or {'state': None, 'revision': 0}
            if m == 'GET': return out(200, cur)
            if body.get('base_revision') != cur['revision']: return out(409, {'detail': {'message': 'conflict', **cur}})
            s.en[user] = {'state': body['state'], 'revision': cur['revision'] + 1}
            return out(200, s.en[user])
        if path == '/api/en/audio': return out(200, {'items': [], 'used': 0, 'quota': 1})
        if path == '/api/tutor':  # the AI mentor's chat (server/tutor.py); the answer is scripted, a failure — tutor_fail = (status, detail)
            cur = s.tutor.setdefault(user, [])
            if m == 'GET': return out(200, {'messages': cur[-120:]})
            if m == 'DELETE': cur.clear(); return out(200, {'ok': True})
            if not (1 <= len(body.get('text', '').strip()) <= 4000) or body.get('course') not in ('py', 'en'): return out(422, {'detail': 'Неверный вопрос.'})
            s.tutor_used += 1
            if s.tutor_fail: return out(s.tutor_fail[0], {'detail': s.tutor_fail[1]})
            q = {'id': len(cur) + 1, 'role': 'user', 'text': body['text'].strip(), 'place': body.get('place', ''), 'at': None}
            a = {'id': len(cur) + 2, 'role': 'assistant', 'text': s.TUTOR, 'place': body.get('place', ''), 'at': None}
            cur += [q, a]
            return out(200, {'messages': [q, a], 'today': {'used': s.tutor_used, 'limit': 150}})
        if path == '/api/state':
            cur = s.states.get(user)
            if m == 'GET': return out(200, cur or {'state': None, 'revision': 0, 'saved_at': None, 'updated_at': None})
            rev = cur['revision'] if cur else 0
            if body['base_revision'] != rev: return out(409, {'detail': {'message': 'conflict', **cur}})
            s.states[user] = {'state': body['state'], 'revision': rev + 1, 'saved_at': body.get('saved_at'), 'updated_at': None}
            return out(200, {'revision': rev + 1, 'updated_at': None})
        if path == '/api/history': return out(200, [])
        if path.startswith('/api/content/'):
            f = PROT / path[len('/api/content/'):]
            return route.fulfill(status=200, headers={**cors, 'Content-Type': 'application/json'}, body=f.read_bytes()) if f.is_file() else out(404, {'detail': 'нет'})
        return out(404, {'detail': 'нет'})

FORBIDDEN = re.compile(r'(?<!со)хранится|(?<!со)хранятся|в базе|в базу|базой|из базы|с базой|синхрониз|на этом устройстве|в этом браузере|с этого устройства|другого устройства|не отправлен', re.I)

def page(b, api, login, ui=None):
    tok = 'pbq_' + secrets.token_hex(6); api.sessions[tok] = login
    c = b.new_context(viewport={'width': 1280, 'height': 900}, service_workers='block')
    init = f"window.PBQ_API_URL='https://api.test';if(!sessionStorage.getItem('seeded')){{sessionStorage.setItem('seeded','1');localStorage.setItem('{KEY}_auth',JSON.stringify({{token:'{tok}',login:'{login}'}}))"
    if ui is not None: init += f";localStorage.setItem('{KEY}_ui',{json.dumps(json.dumps(ui))})"
    c.add_init_script(init + "}")
    for pat in ("**://*.onrender.com/**", "**://fonts.googleapis.com/**", "**://fonts.gstatic.com/**", "**://cdn.jsdelivr.net/**"): c.route(pat, lambda r: r.abort())
    c.route("https://api.test/**", api.handle)
    pg = c.new_page(); errs = []; pg.on('pageerror', lambda e: errs.append(str(e)))
    return c, pg, errs

# records for screens with progress: weeks 1–3 done (Stepik), plan, time on the site, solved course steps, a Pulse Lite step
SEED = """()=>{(()=>{const t=today(),rec=(date,docs)=>({date,minutes:'240',independence:'4',hint:'H0',outcome:'Пройдены уроки курса: теория, задачи и вопросы.',evidence:'Решения приняты на Stepik',tests:'Все задачи приняты автопроверкой',error:'',commit:'',docs,decision:'двигаться дальше',completed:true});
  for(let n=1;n<=3;n++)for(let i=0;i<5;i++)state.days[dkey(n,i)]=rec('2026-12-01','Stepik');
  for(let n=1;n<=3;n++)state.scores[n]={date:'2026-12-01',reviewer:'ИИ-наставник · экзамен недели',theory:'16',practice:'21',independent:'20',debug:'12',explain:'12',evidence:'Итоговые работы курса пройдены, задачи приняты автопроверкой.',decision:'двигаться дальше',next:'Дальше по плану.'};
  state.activeWeek=4;state.plan[t]=5;state.notes.tday[t]=140;
  for(let k=1;k<=3;k++)state.notes.st['9-1:t'+k]={ok:true,n:1,h:0,d:t};
  for(let k=1;k<=6;k++)state.notes.st['8-2:t'+k]={ok:true,n:1,h:0,d:add(t,-1)};
  state.tasks['w4d1tp']={passed:true,attempts:2,hint:'H0',code:'first = input()\\nlast = input()\\nprint(last[:6] + "." + first[0])',date:t,sd:t};
  persist()})();render();document.querySelectorAll('dialog[open]').forEach(d=>d.close());const ts=document.querySelector('#toasts');if(ts)ts.innerHTML=''}"""
