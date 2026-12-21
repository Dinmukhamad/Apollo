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
    def __init__(s): s.sessions = {}; s.states = {}; s.prefs = {}; s.focus = {}; s.en = {}; s.log = []; s.tutor = {}; s.tutor_fail = None; s.tutor_used = 0; s.lib = FakeLibrary(); s.en_scores = []; s.en_audio = []
    def handle(s, route):
        rq = route.request; path = urlparse(rq.url).path; m = rq.method
        cors = {'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,content-type', 'Access-Control-Allow-Methods': 'GET,PUT,POST,DELETE,OPTIONS'}
        def out(code, body=None): route.fulfill(status=code, headers={**cors, 'Content-Type': 'application/json'}, body=json.dumps(body) if body is not None else '')
        if m == 'OPTIONS': return route.fulfill(status=204, headers=cors)
        user = s.sessions.get((rq.headers.get('authorization') or '')[7:])
        if path.startswith('/api/library'):  # books and audiobooks (server/library.py): parts of files are bytes, not JSON
            s.log.append((m, path, None))
            return s.lib.handle(route, user, cors)
        body = json.loads(rq.post_data) if rq.post_data else {}
        s.log.append((m, path, body))
        if not user: return out(401, {'detail': 'Нужно войти.'})
        if path == '/api/auth/me': return out(200, {'login': user})
        if path == '/api/prefs':
            cur = s.prefs.setdefault(user, {})
            if m == 'PUT':
                p = body['prefs']
                ok = all((k == 'theme' and v in ('system', 'light', 'dark')) or (k == 'map' and v in ('map', 'list')) or (k in ('sound', 'install') and isinstance(v, bool))
                         or (k == 'fab' and fake_fab(v) is not None)
                         or (k == 'read' and isinstance(v, dict) and set(v) == {'fs', 'ff'} and v['ff'] in ('serif', 'sans') and type(v['fs']) is int and 14 <= v['fs'] <= 30)
                         for k, v in p.items())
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
        if path == '/api/en/audio':  # голосовые прежнего курса: список и «удалить все»
            if m == 'DELETE': n = len(s.en_audio); s.en_audio = []; return out(200, {'deleted': n})
            return out(200, {'items': s.en_audio, 'used': sum(x['size'] for x in s.en_audio)})
        if path == '/api/en/check':  # проверка задания месяца (server/english.py): балл — из en_scores по очереди, иначе 8
            task = next((t for d in json.loads((PROT / 'english' / f"m{body['month']:02d}.json").read_text(encoding='utf-8'))['days']
                         for t in d['tasks'] if t['id'] == body['task_id']), None)
            if not task: return out(404, {'detail': 'Такого задания в курсе нет.'})
            score = s.en_scores.pop(0) if s.en_scores else 8
            return out(200, {'task_id': task['id'], 'score': score, 'passed': score >= 7, 'xp': task['xp'] if score >= 7 else 0,
                             'words': len(body['answer'].split()), 'counts': {'фраз дня': 4}, 'criteria': [{'name': 'не меньше 40 слов', 'met': score >= 7}],
                             'mistakes': [{'wrong': 'I am work in sales', 'right': 'I work in sales', 'why_ru': 'После I — глагол без am.'}],
                             'pronunciation': ['fork → work'], 'good_ru': 'Хорошо.', 'tip_ru': 'Повтори to be.', 'model': 'fake'})
        if path == '/api/en/talk':  # реплика собеседника: бонус и ролевая игра
            return out(200, {'reply': 'Correction: «I am work» → «I work». What do you do every day?', 'reply_ru': 'Что ты делаешь каждый день?', 'done': False, 'model': 'fake'})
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

class FakeLibrary:
    """server/library.py in memory: books, parts of files, the quota, reading places, signed links and Range"""
    CHUNK = 2 * 1024 * 1024
    BOOK = ('application/pdf', 'application/epub+zip', 'application/x-fictionbook+xml', 'text/plain')
    def __init__(s): s.items = {}; s.files = {}; s.parts = {}; s.next = 1; s.quota = 50 * 1024 * 1024; s.links = 0
    def used(s, user): return sum(f['size'] for f in s.files.values() if f['user'] == user)
    def view(s, it):
        fs = [{k: f[k] for k in ('id', 'name', 'mime', 'size', 'seconds', 'chunks', 'received', 'complete')} for f in sorted((s.files[i] for i in it['files']), key=lambda f: f['pos'])]
        return {**{k: it[k] for k in ('id', 'kind', 'title', 'author', 'course', 'state', 'created_at', 'updated_at')}, 'files': fs,
                'size': sum(f['size'] for f in fs), 'seconds': sum(f['seconds'] for f in fs), 'complete': all(f['complete'] for f in fs)}
    def data(s, fid): f = s.files[fid]; return b''.join(s.parts[(fid, n)] for n in range(f['chunks']))
    def handle(s, route, user, cors):
        rq = route.request; u = urlparse(rq.url); path, m = u.path, rq.method
        def out(code, body=None): route.fulfill(status=code, headers={**cors, 'Content-Type': 'application/json'}, body=json.dumps(body) if body is not None else '')
        mm = re.match(r'^/api/library/media/(\d+)$', path)
        if mm:  # no session: the signature in the address
            from urllib.parse import parse_qs
            q = {k: v[0] for k, v in parse_qs(u.query).items()}; f = s.files.get(int(mm.group(1)))
            if not f or q.get('s') != f'sig{f["id"]}' or not f['complete']: return out(403, {'detail': 'Неверная ссылка.'})
            data = s.data(f['id']); size = len(data); rng = rq.headers.get('range'); hd = {**cors, 'Content-Type': f['mime'], 'Accept-Ranges': 'bytes'}
            r = re.match(r'^bytes=(\d*)-(\d*)$', rng or '')
            if r and (r.group(1) or r.group(2)):
                a = int(r.group(1)) if r.group(1) else size - int(r.group(2)); b = min(int(r.group(2)), size - 1) if r.group(1) and r.group(2) else size - 1
                if a >= size: return route.fulfill(status=416, headers={**hd, 'Content-Range': f'bytes */{size}'}, body=b'')
                return route.fulfill(status=206, headers={**hd, 'Content-Range': f'bytes {a}-{b}/{size}', 'Content-Length': str(b - a + 1)}, body=data[a:b + 1])
            return route.fulfill(status=200, headers={**hd, 'Content-Length': str(size)}, body=data)
        if not user: return out(401, {'detail': 'Нужно войти.'})
        mine = {i: it for i, it in s.items.items() if it['user'] == user}
        if path == '/api/library' and m == 'GET':
            return out(200, {'items': [s.view(it) for it in sorted(mine.values(), key=lambda x: -x['id'])], 'used': s.used(user), 'quota': s.quota, 'chunk': s.CHUNK})
        if path == '/api/library' and m == 'POST':
            b = json.loads(rq.post_data); total = sum(f['size'] for f in b['files'])
            if b['kind'] not in ('book', 'audio') or not b['title'].strip() or not b['files']: return out(422, {'detail': 'Неверная книга.'})
            if b['kind'] == 'book' and (len(b['files']) != 1 or b['files'][0]['mime'] not in s.BOOK): return out(415, {'detail': 'Книга — файл PDF, EPUB, FB2 или TXT.'})
            if s.used(user) + total > s.quota: return out(413, {'detail': 'Не хватает места в библиотеке.'})
            iid = s.next; s.next += 1
            s.items[iid] = {'id': iid, 'user': user, 'kind': b['kind'], 'title': ' '.join(b['title'].split()), 'author': b.get('author', ''), 'course': b.get('course'), 'state': {},
                            'created_at': datetime.now().isoformat(), 'updated_at': datetime.now().isoformat(), 'files': []}
            for pos, f in enumerate(b['files']):
                fid = s.next; s.next += 1
                s.files[fid] = {'id': fid, 'item': iid, 'user': user, 'pos': pos, 'name': f['name'], 'mime': f['mime'], 'size': f['size'], 'seconds': f.get('seconds', 0),
                                'chunks': max(1, -(-f['size'] // s.CHUNK)), 'received': 0, 'complete': False}
                s.items[iid]['files'].append(fid)
            return out(200, {'item': s.view(s.items[iid]), 'used': s.used(user), 'quota': s.quota, 'chunk': s.CHUNK})
        mi = re.match(r'^/api/library/(\d+)(/state)?$', path)
        if mi:
            it = mine.get(int(mi.group(1)))
            if m == 'DELETE':
                if it:
                    for fid in it['files']:
                        for n in range(s.files[fid]['chunks']): s.parts.pop((fid, n), None)
                        del s.files[fid]
                    del s.items[it['id']]
                return out(200, {'deleted': bool(it), 'used': s.used(user), 'quota': s.quota})
            if not it: return out(404, {'detail': 'Такой книги нет в библиотеке.'})
            b = json.loads(rq.post_data)
            if mi.group(2):
                st = b['state']
                if not isinstance(st.get('at'), (int, float)): return out(422, {'detail': 'нет at'})
                if st['at'] >= it['state'].get('at', 0): it['state'] = st; return out(200, {'state': st, 'saved': True})
                return out(200, {'state': it['state'], 'saved': False})
            for k in ('title', 'author'):
                if b.get(k) is not None: it[k] = ' '.join(b[k].split())
            if b.get('course') is not None: it['course'] = b['course'] or None
            return out(200, s.view(it))
        mf = re.match(r'^/api/library/files/(\d+)(?:/chunks/(\d+)|/(link))?$', path)
        if mf:
            f = s.files.get(int(mf.group(1)))
            if not f or f['user'] != user: return out(404, {'detail': 'Такого файла нет в библиотеке.'})
            if mf.group(3):
                if not f['complete']: return out(409, {'detail': 'Файл ещё не загружен до конца.'})
                s.links += 1
                return out(200, {'url': f'/api/library/media/{f["id"]}?u=1&e=9999999999&s=sig{f["id"]}', 'expires': 9999999999, 'size': f['size'], 'mime': f['mime'], 'name': f['name']})
            if mf.group(2) is not None:
                n = int(mf.group(2)); data = rq.post_data_buffer or b''
                want = s.CHUNK if n < f['chunks'] - 1 else f['size'] - s.CHUNK * (f['chunks'] - 1)
                if not 0 <= n < f['chunks'] or len(data) != want: return out(422, {'detail': f'В части {n} должно быть {want} байт, пришло {len(data)}.'})
                s.parts[(f['id'], n)] = data
                f['received'] = sum(1 for k in range(f['chunks']) if (f['id'], k) in s.parts); f['complete'] = f['received'] == f['chunks']
                return out(200, {'id': f['id'], 'received': f['received'], 'chunks': f['chunks'], 'complete': f['complete']})
            return out(200, {'id': f['id'], 'name': f['name'], 'mime': f['mime'], 'size': f['size'], 'chunks': f['chunks'], 'complete': f['complete'],
                             'missing': [k for k in range(f['chunks']) if (f['id'], k) not in s.parts]})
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
