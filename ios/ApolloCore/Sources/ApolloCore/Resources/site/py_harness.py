
import sys, io, json, copy, traceback, os, shutil, tempfile

def _line(e):
    line = None
    for fr in traceback.extract_tb(e.__traceback__):
        if fr.filename == 'solution.py':
            line = fr.lineno
    return line

def _err(e):
    if isinstance(e, SyntaxError):
        return f"Строка {e.lineno}: SyntaxError: {e.msg}"
    line = _line(e)
    return (f"Строка {line}: " if line else "") + f"{type(e).__name__}: {e}"

def _exec(code, stdin):
    feed = io.StringIO(stdin)
    def _input(prompt=''):
        s = feed.readline()
        if s == '':
            raise EOFError('входные данные закончились: input() вызван больше раз, чем строк во вводе')
        return s[:-1] if s.endswith('\n') else s
    g = {'__name__': '__main__', 'input': _input}
    out = io.StringIO()
    old = sys.stdout
    sys.stdout = out
    err = None
    try:
        exec(compile(code, 'solution.py', 'exec'), g)
    except SystemExit:
        pass
    except BaseException as e:
        err = _err(e)
    finally:
        sys.stdout = old
    return g, out.getvalue(), err

def _plain(x):
    if isinstance(x, (set, frozenset)):
        return {'$set': sorted((_plain(v) for v in x), key=repr)}
    if isinstance(x, (list, tuple)):
        return [_plain(v) for v in x]
    if isinstance(x, dict):
        return {str(k): _plain(v) for k, v in x.items()}
    return x

def _decode(x, dirs):
    """Test arguments keep their Python types; {"$fn"} is a function, {"$dir"} a fresh folder with files."""
    if isinstance(x, list):
        return [_decode(v, dirs) for v in x]
    if isinstance(x, dict):
        if '$fn' in x:
            ns = {'__name__': 'impl'}
            exec(compile(x['$fn'], 'impl.py', 'exec'), ns)
            return ns[x['$name']]
        if '$dict' in x:
            return {_decode(k, dirs): _decode(v, dirs) for k, v in x['$dict']}
        if '$tuple' in x:
            return tuple(_decode(v, dirs) for v in x['$tuple'])
        if '$set' in x:
            return set(_decode(v, dirs) for v in x['$set'])
        if '$dir' in x:
            root = tempfile.mkdtemp()
            for rel, content in x['$dir'].items():
                path = os.path.join(root, *rel.split('/'))
                os.makedirs(os.path.dirname(path), exist_ok=True)
                data = bytes(content['$bytes']) if isinstance(content, dict) else content.encode('utf-8')
                with open(path, 'wb') as fh:
                    fh.write(data)
            dirs.append(root)
            return root
        return {k: _decode(v, dirs) for k, v in x.items()}
    return x


def _snapshot(root):
    files = {}
    for base, _, names in os.walk(root):
        for name in names:
            path = os.path.join(base, name)
            rel = os.path.relpath(path, root).replace(os.sep, '/')
            with open(path, 'rb') as fh:
                data = fh.read()
            try:
                files[rel] = data.decode('utf-8')
            except UnicodeDecodeError:
                files[rel] = {'$bytes': list(data)}
    return dict(sorted(files.items()))


def _same(a, b):
    a, b = _plain(a), _plain(b)
    if isinstance(a, bool) or isinstance(b, bool):
        return a is b if isinstance(a, bool) and isinstance(b, bool) else False
    if isinstance(a, float) or isinstance(b, float):
        return isinstance(a, (int, float)) and isinstance(b, (int, float)) and abs(a - b) <= 1e-6
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_same(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_same(a[k], b[k]) for k in a)
    return type(a) == type(b) and a == b

def _norm(s):
    return '\n'.join(l.rstrip() for l in str(s).replace('\r', '').strip('\n').split('\n')).strip()

def _floaty(t):
    t = t.lower()
    return '.' in t or 'e' in t or 'inf' in t or 'nan' in t

def _out_same(got, exp, num):
    g, e = _norm(got), _norm(exp)
    if g == e:
        return True
    if not num:
        return False
    gl, el = g.split('\n'), e.split('\n')
    if len(gl) != len(el):
        return False
    for a, b in zip(gl, el):
        ta, tb = a.split(), b.split()
        if len(ta) != len(tb):
            return False
        for x, y in zip(ta, tb):
            if x == y:
                continue
            try:
                fx, fy = float(x), float(y)
            except ValueError:
                return False
            if _floaty(x) != _floaty(y) or abs(fx - fy) > 1e-6 * max(1.0, abs(fx), abs(fy)):
                return False
    return True

def _sql_probe(con, sql):
    import sqlite3
    try:
        cur = con.execute(sql)
    except sqlite3.Error:
        return 'ошибка'
    if cur.description:
        row = cur.fetchone()
        return 'NULL' if row is None or row[0] is None else str(row[0])
    return 'ok'

def _sql_exec(db, code, check, probes=None, tolerate=False):
    import sqlite3
    con = sqlite3.connect(':memory:')
    try:
        try:
            con.executescript(db)
        except Exception as e:
            return None, f'база теста не создалась: {e}'
        try:
            if probes:
                con.execute('PRAGMA foreign_keys = ON')
                con.executescript(code)
                return {'cols': ['проверка', 'результат'], 'rows': [[label, _sql_probe(con, sql)] for label, sql in probes]}, None
            if check:
                if tolerate:
                    try:
                        con.executescript(code)
                    except sqlite3.Error:
                        if con.in_transaction:
                            con.rollback()
                else:
                    con.executescript(code)
                cur = con.execute(check)
            else:
                cur = con.execute(code)
            cols = [d[0] for d in cur.description] if cur.description else []
            return {'cols': cols, 'rows': [list(r) for r in cur.fetchall()]}, None
        except Exception as e:
            msg = str(e)
            if 'one statement at a time' in msg:
                msg = 'здесь нужен ровно один запрос: убери лишние команды'
            return None, f'{type(e).__name__}: {msg}'
    finally:
        con.close()

def _sql_table(res):
    cols, rows = res['cols'], res['rows']
    if not cols:
        return '(запрос не вернул таблицу)'
    cells = [[str(c) for c in cols]] + [['NULL' if v is None else str(v) for v in r] for r in rows[:30]]
    widths = [max(len(row[i]) for row in cells) for i in range(len(cols))]
    lines = [' | '.join(c.ljust(w) for c, w in zip(row, widths)).rstrip() for row in cells]
    lines.insert(1, '-+-'.join('-' * w for w in widths))
    if len(rows) > 30:
        lines.append(f'… ещё строк: {len(rows) - 30}')
    if not rows:
        lines.append('(нет строк)')
    return '\n'.join(lines)

def _sql_key(row):
    return json.dumps([float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else v for v in row], ensure_ascii=False)

def _sql_same(got, exp, ordered, strict):
    if got is None or len(got['cols']) != len(exp['cols']):
        return False
    if strict and [c.lower() for c in got['cols']] != [c.lower() for c in exp['cols']]:
        return False
    a, b = got['rows'], exp['rows']
    if not ordered:
        a, b = sorted(a, key=_sql_key), sorted(b, key=_sql_key)
    return _same(a, b)

def _sql_job(job):
    code = job['code']
    if job['mode'] == 'run':
        res, err = _sql_exec(job['db'], code, job.get('check'), job.get('probes'), job.get('tolerate'))
        return json.dumps({'out': _sql_table(res) if res else '', 'err': err}, ensure_ascii=False)
    results = []
    for t in job['tests']:
        res, err = _sql_exec(t['db'], code, job.get('check'), job.get('probes'), job.get('tolerate'))
        ok = err is None and _sql_same(res, t['out'], job.get('ordered'), job.get('cols'))
        results.append({'ok': ok, 'got': _sql_table(res)[:3000] if res else '', 'err': err})
    return json.dumps({'results': results}, ensure_ascii=False)

def run_job(raw):
    job = json.loads(raw)
    if job.get('kind') == 'sql':
        return _sql_job(job)
    code = job['code']
    if job['mode'] == 'run':
        g, out, err = _exec(code, job.get('stdin', ''))
        return json.dumps({'out': out[:20000], 'err': err})
    results = []
    for t in job['tests']:
        if job['kind'] == 'io':
            g, out, err = _exec(code, t.get('in', ''))
            results.append({'ok': err is None and _out_same(out, t['out'], job.get('num')), 'got': out[:3000], 'err': err})
            continue
        g, out, err = _exec(code, '')
        if err is None:
            f = g.get(job['fn'])
            if not callable(f):
                err = f"Функция {job['fn']} не найдена: проверь имя после def"
            else:
                want, dirs = t.get('raises'), []
                try:
                    args = _decode(copy.deepcopy(t.get('args', [])), dirs)
                    raised = None
                    try:
                        got = f(*args)
                    except Exception as e:
                        if not (want and any(c.__name__ == want for c in type(e).__mro__)):
                            raise
                        got, raised = None, want
                    if want and raised is None:
                        results.append({'ok': False, 'got': repr(got)[:3000], 'err': f'ожидалось исключение {want}, а функция вернула значение'})
                        continue
                    shown = f'исключение {raised}' if raised else repr(got)
                    if t.get('files'):
                        snap = _snapshot(dirs[0]) if dirs else {}
                        got = [got, snap]
                        shown += '\nфайлы после вызова: ' + repr(snap)
                    results.append({'ok': _same(got, t['out']), 'got': shown[:3000], 'err': None})
                    continue
                except BaseException as e:
                    err = _err(e)
                finally:
                    for d in dirs:
                        shutil.rmtree(d, ignore_errors=True)
        results.append({'ok': False, 'got': '', 'err': err})
    return json.dumps({'results': results})
