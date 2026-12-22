"""Уроки курса Stepik «Поколение Python: курс для начинающих» (58852) для вкладки «Уроки».

Используется из tools/lessons/build_lessons.py. Курс бесплатный; авторы разрешили использовать
материалы на этом сайте, в том числе открытом для всех (сообщил владелец, 22.12.2026). Ссылки на Stepik сохраняем.

Откуда что:
  * условия, теория и примеры — открытое API Stepik, кэш в work/stepik/raw (вне git): python tools/stepik/fetch.py;
  * варианты ответов к вопросам — только через OAuth-приложение владельца: python tools/stepik/fetch.py --datasets
    (ключи в ~/.config/stepik/credentials), кэш там же;
  * эталонные решения, тесты и ответы — tools/stepik/solutions/sol_NN.json и tools/stepik/answers/ans_NN.json (наша работа).
Ожидаемый вывод каждого теста получается запуском эталона; эталон обязан проходить официальные примеры Stepik.
"""
import contextlib
import io
import json
import re
import sys
from html import escape, unescape
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
RAW = ROOT / "work" / "stepik" / "raw"
SITE = "https://stepik.org"

# ---- формулы: Stepik пишет их в LaTeX (\( … \), \[ … \], $ … $, $$ … $$); на сайте MathJax нет, поэтому переводим
# в обычный текст с <sup>/<sub>: «\(1 \le n \le 26\)» → «1 ≤ n ≤ 26», «x_{1}» → x<sub>1</sub>, «\sqrt{x}» → √(x).
MATH_SYM = {
    "le": "≤", "leq": "≤", "leqslant": "≤", "ge": "≥", "geq": "≥", "geqslant": "≥", "ne": "≠", "neq": "≠", "lt": "<", "gt": ">",
    "cdot": "·", "times": "×", "div": "÷", "ldots": "…", "dots": "…", "cdots": "⋯", "pm": "±", "mp": "∓", "infty": "∞",
    "in": "∈", "notin": "∉", "to": "→", "rightarrow": "→", "Rightarrow": "⇒", "leftarrow": "←", "approx": "≈", "equiv": "≡",
    "lfloor": "⌊", "rfloor": "⌋", "lceil": "⌈", "rceil": "⌉", "mod": " mod ", "bmod": " mod ", "pmod": " mod ",
    "circ": "°", "degree": "°", "angle": "∠", "cup": "∪", "cap": "∩", "subset": "⊂", "land": "∧", "lor": "∨", "neg": "¬",
    "wedge": "∧", "vee": "∨", "sum": "Σ", "prod": "Π", "forall": "∀", "exists": "∃", "emptyset": "∅", "varnothing": "∅",
    "pi": "π", "alpha": "α", "beta": "β", "gamma": "γ", "delta": "δ", "Delta": "Δ", "epsilon": "ε", "varepsilon": "ε",
    "theta": "θ", "lambda": "λ", "mu": "μ", "rho": "ρ", "sigma": "σ", "Sigma": "Σ", "tau": "τ", "phi": "φ", "varphi": "φ",
    "omega": "ω", "Omega": "Ω", "quad": " ", "qquad": "  ", "left": "", "right": "", "displaystyle": "", "limits": "",
    "big": "", "Big": "", "bigl": "", "bigr": "", "log": "log", "ln": "ln", "sin": "sin", "cos": "cos", "tg": "tg", "max": "max", "min": "min",
}
MATH_SET = {"N": "ℕ", "Z": "ℤ", "R": "ℝ", "Q": "ℚ"}
INNER = r"\{((?:[^{}]|\{[^{}]*\})*)\}"   # {…} c одним уровнем вложенности


def wrap(x):
    """Скобки вокруг числителя или знаменателя — только если там не одно число или имя."""
    return x if re.fullmatch(r"[\w.]+", x) else f"({x})"


def math_html(expr, text=False):
    """LaTeX-фрагмент → безопасный HTML (или обычный текст при text=True)."""
    e = escape(unescape(expr), quote=False)
    e = e.replace("\\{", "\x01").replace("\\}", "\x02")                       # литеральные фигурные скобки множества
    for cmd in ("text", "mathrm", "textbf", "mathbf", "textit", "mathit", "operatorname", "textrm", "texttt", "boxed"):
        e = re.sub(r"\\" + cmd + INNER, r"\1", e)
    e = re.sub(r"\\mathbb\{(\w)\}", lambda m: MATH_SET.get(m.group(1), m.group(1)), e)
    for _ in range(4):                                                              # вложенные дроби и корни
        e = re.sub(r"\\[dt]?frac" + INNER + INNER, lambda m: f"{wrap(m.group(1))}/{wrap(m.group(2))}", e)
        e = re.sub(r"\\sqrt\[([^\]]*)\]" + INNER, r"<sup>\1</sup>√(\2)", e)
        e = re.sub(r"\\sqrt" + INNER, r"√(\1)", e)
        e = re.sub(r"\\overset" + INNER + INNER, r"\2<sup>\1</sup>", e)
        e = re.sub(r"\\(?:overline|bar)" + INNER, r"\1", e)
    e = re.sub(r"\\([A-Za-z]+)", lambda m: MATH_SYM.get(m.group(1), m.group(1)), e)
    e = re.sub(r"\\[,;:! ]", " ", e).replace("~", " ")
    e = re.sub(r"\\([%#&_$|])", r"\1", e)
    for _ in range(3):
        e = re.sub(r"\^" + INNER, r"<sup>\1</sup>", e)
        e = re.sub(r"_" + INNER, r"<sub>\1</sub>", e)
    e = re.sub(r"\^([A-Za-z0-9\-+])", r"<sup>\1</sup>", e)
    e = re.sub(r"_([A-Za-z0-9])", r"<sub>\1</sub>", e)
    e = e.replace("{", "").replace("}", "").replace("\\", "")
    e = e.replace("\x01", "{").replace("\x02", "}")
    e = re.sub(r" {2,}", " ", e).strip()
    if text:
        e = unescape(re.sub(r"<sup>(.*?)</sup>", r"^\1", re.sub(r"<sub>(.*?)</sub>", r"\1", e)))
    return e


MATH_RE = re.compile(r"\\\((.+?)\\\)|\\\[(.+?)\\\]|\$\$(.+?)\$\$|(?<![\w$])\$(?!\s)([^$\n]{1,120}?)(?<!\s)\$(?![\w$])", re.S)


def with_math(data, text=False):
    """Текстовый узел: формулы → читаемый вид, остальное экранируется (или остаётся текстом при text=True)."""
    out, last = [], 0
    for m in MATH_RE.finditer(data):
        chunk = data[last:m.start()]
        out.append(chunk if text else escape(chunk, quote=False))
        out.append(math_html(next(g for g in m.groups() if g is not None), text))
        if not text and (m.group(2) or m.group(3)):                                 # формула отдельной строкой
            out.append("<br>")
        last = m.end()
    tail = data[last:]
    out.append(tail if text else escape(tail, quote=False))
    return "".join(out)


# ---- безопасный HTML: только эти теги и атрибуты; остальное снимается (содержимое остаётся) ----
KEEP = {"p", "br", "strong", "b", "em", "i", "u", "s", "strike", "code", "pre", "ul", "ol", "li", "table", "thead", "tbody",
        "tr", "th", "td", "caption", "blockquote", "details", "summary", "figure", "figcaption", "img", "a", "h3", "h4", "sub", "sup", "hr"}
RENAME = {"h1": "h3", "h2": "h3", "h3": "h4", "h4": "h4", "h5": "h4", "h6": "h4"}
DROP_WITH_CONTENT = {"script", "style", "iframe", "object", "embed", "form", "input", "button", "svg", "math", "noscript"}
VOID = {"br", "img", "hr"}


def safe_url(u):
    u = (u or "").strip()
    if u.startswith("//"):
        u = "https:" + u
    if u.startswith("/"):
        u = SITE + u
    return u if re.match(r"^https?://", u) else ""


class Clean(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.stack, self.skip, self.pre, self.code = [], [], 0, 0, 0

    def handle_starttag(self, tag, attrs):
        tag = tag.lower()
        if self.skip or tag in DROP_WITH_CONTENT:
            if tag not in VOID:
                self.skip += 1
            if tag == "iframe":
                src = safe_url(dict(attrs).get("src"))
                if src and self.skip == 1:
                    self.out.append(f'<p><a href="{escape(src)}" target="_blank" rel="noopener noreferrer">Открыть видео или пример</a></p>')
            return
        tag = RENAME.get(tag, tag)
        if tag not in KEEP:
            return
        a = dict(attrs)
        extra = ""
        if tag == "a":
            href = safe_url(a.get("href"))
            if not href:
                self.stack.append(None)
                return
            extra = f' href="{escape(href)}" target="_blank" rel="noopener noreferrer"'
        elif tag == "img":
            src = safe_url(a.get("src"))
            if not src:
                return
            extra = f' src="{escape(src)}" alt="{escape(a.get("alt") or "")}" loading="lazy"'
        elif tag in ("td", "th") and a.get("colspan", "").isdigit():
            extra = f' colspan="{a["colspan"]}"'
        if tag == "pre":
            self.pre += 1
        if tag == "code":
            self.code += 1
        self.out.append(f"<{tag}{extra}>")
        if tag not in VOID:
            self.stack.append(tag)

    def handle_endtag(self, tag):
        tag = tag.lower()
        if self.skip:
            if tag in DROP_WITH_CONTENT or tag not in VOID:
                self.skip -= 1
            return
        tag = RENAME.get(tag, tag)
        if tag not in KEEP or tag in VOID:
            if tag == "a" and self.stack and self.stack[-1] is None:
                self.stack.pop()
            return
        if tag in self.stack:
            while self.stack:
                t = self.stack.pop()
                if t is None:
                    continue
                if t == "pre":
                    self.pre -= 1
                if t == "code":
                    self.code -= 1
                self.out.append(f"</{t}>")
                if t == tag:
                    break

    def handle_data(self, data):
        if self.skip:
            return
        # формулы — только в обычном тексте; код (pre, code) остаётся как есть
        self.out.append(escape(data, quote=False) if self.pre or self.code else with_math(data))

    def html(self):
        while self.stack:
            t = self.stack.pop()
            if t:
                self.out.append(f"</{t}>")
        s = "".join(self.out)
        s = re.sub(r"<p>(\s|&nbsp;|\xa0)*</p>", "", s)
        return re.sub(r"\n{3,}", "\n\n", s).strip()


def clean(html):
    c = Clean()
    c.feed(html or "")
    c.close()
    return c.html()


CODE_RE = re.compile(r"<(pre|code)\b[^>]*>.*?</\1\s*>", re.S | re.I)


def plain(html):
    """Текст без тегов: HTML-сущности (&nbsp;, &lt;) расшифрованы, формулы переведены в читаемый вид.
    Код (pre, code) остаётся как есть: в «s = '$12$#'» знаки $ — часть строки, а не формула."""
    html, parts, last = html or "", [], 0
    text = lambda h: unescape(re.sub(r"<[^>]+>", " ", h))
    for m in CODE_RE.finditer(html):
        parts += [with_math(text(html[last:m.start()]), text=True), text(m.group(0))]
        last = m.end()
    parts.append(with_math(text(html[last:]), text=True))
    return re.sub(r"\s+", " ", "".join(parts)).replace("\xa0", " ").strip()


def title_of(html, fallback):
    for m in re.finditer(r"<(h[1-6]|strong|b|p)[^>]*>(.*?)</\1>", html or "", re.S):
        t = plain(m.group(2))
        if 2 <= len(t) <= 90:
            return t.rstrip(":. ")
    t = plain(html)
    return (t[:60].rsplit(" ", 1)[0] + "…") if len(t) > 60 else (t or fallback)


# ---- запуск эталона ----
def run(code, stdin):
    buf, old_in = io.StringIO(), sys.stdin
    sys.stdin = io.StringIO(stdin)
    try:
        with contextlib.redirect_stdout(buf):
            exec(compile(code, "<эталон>", "exec"), {"__name__": "__main__"})
    finally:
        sys.stdin = old_in
    return buf.getvalue()


def norm(s):
    return "\n".join(l.rstrip() for l in str(s).replace("\r", "").strip("\n").split("\n")).strip()


def floaty(s):
    return bool(re.search(r"(?<![\w.])-?\d+\.\d+(e[-+]?\d+)?(?![\w.])|\d(e[-+]?\d+)", s, re.I))


def same(got, exp, num):
    g, e = norm(got), norm(exp)
    if g == e:
        return True
    if not num:
        return False
    gl, el = g.split("\n"), e.split("\n")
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
            if abs(fx - fy) > 1e-6 * max(1.0, abs(fx), abs(fy)):
                return False
    return True


# ---- вопросы с вариантами: варианты от Stepik, ответы — наши (tools/stepik/answers) ----
def is_perm(xs, n):
    return isinstance(xs, list) and sorted(xs) == list(range(n))


def quiz_step(kind, ds, an, where, problems):
    """Шаг вопроса или None, если ответ не согласован с вариантами (тогда причина — в problems)."""
    def bad(why):
        problems.append(f"{where}: {why}")
        return None
    if kind == "choice":
        opts = [clean(o) for o in ds.get("options", [])]
        if an.get("survey"):
            return {"type": "survey", "options": opts, "multiple": bool(ds.get("is_multiple_choice"))}
        right = an.get("right")
        if not right or not all(isinstance(i, int) and 0 <= i < len(opts) for i in right):
            return bad("ответ choice вне вариантов")
        if not ds.get("is_multiple_choice") and len(right) != 1:
            return bad("в вопросе с одним ответом отмечено несколько")
        return {"options": opts, "right": sorted(set(right)), "multiple": bool(ds.get("is_multiple_choice"))}
    if kind == "sorting":
        items = [clean(o) for o in ds.get("options", [])]
        return {"items": items, "order": an.get("order")} if is_perm(an.get("order"), len(items)) else bad("порядок sorting неполный")
    if kind == "matching":
        pairs = ds.get("pairs", [])
        first, second = [clean(x["first"]) for x in pairs], [clean(x["second"]) for x in pairs]
        if not is_perm(an.get("match"), len(pairs)):
            return bad("соответствие matching неполное")
        return {"first": first, "second": second, "second_text": [plain(x) for x in second], "match": an["match"]}
    if kind == "fill-blanks":
        parts, n = [], 0
        for c in ds.get("components", []):
            if c["type"] in ("input", "select"):  # select — пропуск со списком вариантов
                parts.append({"t": "input", "options": [plain(o) for o in c.get("options") or []]})
                n += 1
            else:
                parts.append({"t": "text", "html": clean(c.get("text"))})
        blanks = [b if isinstance(b, list) else [b] for b in (an.get("blanks") or [])]
        if len(blanks) != n or not all(blanks):
            return bad(f"в fill-blanks {n} пропусков, а ответов {len(blanks)}")
        return {"parts": parts, "blanks": [[str(x) for x in b] for b in blanks]}
    if kind == "table":
        rows, cols = [clean(r) for r in ds.get("rows", [])], [clean(c) for c in ds.get("columns", [])]
        cells = an.get("cells")
        if not isinstance(cells, list) or len(cells) != len(rows) or not all(all(0 <= j < len(cols) for j in r) for r in cells):
            return bad("ответ table не совпадает с таблицей")
        if not ds.get("is_checkbox") and not all(len(r) == 1 for r in cells):
            return bad("в таблице с одним выбором в строке отмечено несколько")
        return {"rows": rows, "cols": cols, "checkbox": bool(ds.get("is_checkbox")), "cells": [sorted(set(r)) for r in cells],
                "desc": plain(ds.get("description", ""))}
    return bad(f"неизвестный вид вопроса {kind}")


# ---- сборка ----
def load(kind, n):
    f = HERE / kind / f"{kind[:3]}_{n:02d}.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}


def lesson_steps(n, k, lesson, sols, answers, datasets, problems):
    steps, counters = [], {}

    def add(step, letter):
        counters[letter] = counters.get(letter, 0) + 1
        step["id"] = f"{letter}{counters[letter]}"
        steps.append(step)

    for pos, st in enumerate(lesson["steps"], 1):
        b, sid = st["block"], str(st["id"])
        where = f"{n}.{k} шаг {pos} ({sid})"
        link = f"{SITE}/lesson/{lesson['id']}/step/{pos}"
        html = clean(b.get("text"))
        kind = b["name"]
        if kind == "text":
            title = title_of(b.get("text"), "Теория")
            m = re.match(r"\s*<h[34]>(.*?)</h[34]>", html, re.S)
            if m and plain(m.group(1)).rstrip(":. ") == title:
                html = html[m.end():].lstrip()  # заголовок шага уже показан над текстом
            add({"type": "html", "title": title, "html": html}, "r")
        elif kind == "video":
            add({"type": "html", "title": "Видео", "html": f'<p><a href="{link}" target="_blank" rel="noopener noreferrer">Смотреть видео урока на Stepik</a></p>'}, "r")
        elif kind == "code":
            sol = sols.get(sid)
            o = b.get("options") or {}
            samples = [(a, e) for a, e in (o.get("samples") or [])]
            title = title_of(b.get("text"), "")
            if not title or len(title) > 45 or title[0].islower():
                title = f"Задача {sum(1 for x in steps if x['type'] == 'task') + 1}"
            if not sol or "skip" in sol:
                add({"type": "html", "title": title, "html": html + f'<p class="note">Эту задачу проверяет только Stepik: <a href="{link}" target="_blank" rel="noopener noreferrer">решить на Stepik</a>.</p>'}, "r")
                if not sol:
                    problems.append(f"{where}: нет эталона")
                continue
            code = sol["solution"]
            inputs = list(dict.fromkeys([a for a, _ in samples] + list(sol.get("tests") or [])))
            num = any(floaty(e) for _, e in samples)
            tests = []
            for i, inp in enumerate(inputs):
                try:
                    try:
                        out = run(code, inp)
                    except EOFError:
                        if inp.endswith("\n"):
                            raise
                        inp += "\n"  # пустая строка как ввод: для input() нужен перевод строки
                        out = run(code, inp)
                except BaseException as e:
                    problems.append(f"{where}: эталон падает на тесте {i + 1}: {type(e).__name__}: {e}")
                    continue
                num = num or floaty(out)
                tests.append({"in": inp, "out": norm(out), "shown": i < len(samples)})
            for a, e in samples:
                got = next((t["out"] for t in tests if t["in"] == a), None)
                if got is None or not same(got, e, True):
                    problems.append(f"{where}: эталон не совпадает с официальным примером")
            if not tests:
                continue
            tests[0]["shown"] = True
            add({"type": "task", "title": title, "html": html, "tests": tests[:16], "num": num,
                 "starter": (o.get("code_templates") or {}).get("python3", ""), "solution": code, "hints": [], "link": link}, "t")
        elif kind in ("string", "number"):
            ans = (sols.get(sid) or {}).get("answer")
            if ans is None:
                add({"type": "html", "title": title_of(b.get("text"), "Вопрос"), "html": html + f'<p class="note"><a href="{link}" target="_blank" rel="noopener noreferrer">Ответить на Stepik</a></p>'}, "r")
                problems.append(f"{where}: нет ответа")
                continue
            add({"type": "input", "title": title_of(b.get("text"), "Вопрос"), "html": html, "answer": str(ans), "numeric": kind == "number"}, "q")
        else:
            ds, an = (datasets.get(sid) or {}).get("dataset"), answers.get(sid)
            step = {"type": kind, "title": title_of(b.get("text"), "Вопрос"), "html": html, "link": link}
            quiz = quiz_step(kind, ds, an, where, problems) if ds is not None and an is not None and "skip" not in an else None
            if quiz:
                step.update(quiz)
                add(step, "r" if step["type"] == "survey" else "q")
            else:
                if ds is not None and an is None:
                    problems.append(f"{where}: нет ответа на вопрос {kind}")
                step["type"] = "html"
                step["html"] = html + f'<p class="note">Вопрос с вариантами ответа: <a href="{link}" target="_blank" rel="noopener noreferrer">ответить на Stepik</a>.</p>'
                add(step, "r")
    return steps


def build(outline):
    """{"9.2": lesson} для всех уроков курса, которые есть в кэше. Возвращает (уроки, проблемы)."""
    tree_f = RAW / "tree.json"
    if not tree_f.exists():
        return {}, [f"нет кэша {tree_f.relative_to(ROOT)}: запусти python tools/stepik/fetch.py"]
    tree = json.loads(tree_f.read_text(encoding="utf-8"))
    ds_f = RAW / "datasets.json"
    datasets = json.loads(ds_f.read_text(encoding="utf-8")) if ds_f.exists() else {}
    titles = {num: (t, sec_title) for n, sec_title, _, ls in outline for num, t, _ in ls}
    lessons, problems = {}, []
    for sec in tree:
        n = sec["position"]
        if not 2 <= n <= 16:
            continue
        sols, answers = load("solutions", n), load("answers", n)
        for k, l in enumerate(sec["lessons"], 1):
            num = f"{n}.{k}"
            if num not in titles:
                problems.append(f"урока {num} «{l['title']}» нет в оглавлении")
                continue
            steps = lesson_steps(n, k, l, sols, answers, datasets, problems)
            if not steps:
                continue
            lessons[num] = {"id": f"{n}-{k}", "num": num, "title": titles[num][0], "section": titles[num][1],
                            "goal": f"Урок {num} курса «Поколение Python». Задачи проверяются прямо здесь: эталоны и тесты написаны для этого сайта.",
                            "source": f"{SITE}/lesson/{l['id']}/step/1", "steps": steps}
    return lessons, problems
