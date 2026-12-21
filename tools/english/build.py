"""Курс английского: месяцы из документа владельца — в материалы сайта, с проверкой.

Месяц пишется в документе (Claude Docs, Word) и приходит файлом .docx или .md. Его текст хранится в репозитории как
english/months/mNN.md (читаемый, его можно править), а сайт берёт собранный protected/english/mNN.json.

python3 tools/english/build.py import <файл.docx|файл.md> [--month N]
        перенести документ месяца в english/months/mNN.md (номер — из заголовка «…месяц N…» или --month) и собрать
python3 tools/english/build.py           собрать protected/english/m*.json из english/months/m*.md и проверить
python3 tools/english/build.py --check   только проверить: файлы сайта не записываются (код выхода 1 при ошибках)

Заодно проверяет, что общие стили в public/english.html совпадают с index.html (tools/english/sync_style.py).

Формат документа (как у месяца 1):
  # Заголовок месяца                         — первая строка; дальше вступление
  ## Как устроен урок, ## Промпт проверки…   — разделы-памятки; в «Промпт проверки» два блока кода: системный
                                               промпт и шаблон сообщения (их берёт сервер, server/english.py)
  ## Неделя N. Тема                          — абзац под заголовком — цель недели
  ### День N. Тема                           — «Грамматика дня: …», таблицы (Фраза | Перевод и другие)
  **W1D1-T1 · recall · 10 XP**               — задание, под ним пункты «- Задание: …», «- Ключ: …», «- Критерии: …»,
                                               «- Сцена: …»; блок кода сразу под заданием — начало разговора с Claude
  **W1D2-B · bonus · 30 XP:** разговор с Claude, тема «my job». Сдать и критерии как в W1D1-B.
                                             — короткая запись: всё из W1D1-B, тема разговора — новая
  **Награда:** …, **Награда месяца:** …      — награда за босса недели и за месяц
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "english" / "months"
OUT = ROOT / "protected" / "english"

TYPES = {"recall", "scene", "speak", "grammar", "bonus", "boss_talk", "roleplay", "test"}
ITEMIZED = {"recall", "grammar", "test"}  # ответы по пунктам 1) 2) 3)… — у них есть ключ
CHAT = {"bonus", "roleplay"}  # задание начинается с разговора с Claude
FIELDS = {"Задание": "task", "Ключ": "key", "Критерии": "criteria", "Сцена": "scene"}
TASK_HEAD = re.compile(r"^\*\*(?P<id>W(?P<w>\d+)D(?P<d>\d+)-(?P<slot>[A-Z]+\d*))\s*·\s*(?P<type>[a-z_]+)\s*·\s*(?P<xp>\d+)\s*XP(?P<colon>:?)\*\*\s*(?P<rest>.*)$")
DAY_HEAD = re.compile(r"^### День (\d+)\.\s*(.+)$")
WEEK_HEAD = re.compile(r"^## Неделя (\d+)\.\s*(.+)$")
BYLINE = re.compile(r"^[A-Z][a-z]{2} \d{1,2}, \d{4}\s*·")


# ---------- документ .docx → markdown ----------
def docx_to_md(path: Path) -> str:
    """Текст .docx как markdown: заголовки 1–3, абзацы с **жирным**, списки, таблицы, блоки кода (стиль Code)."""
    import docx  # python-docx: нужен только для импорта
    from docx.table import Table
    from docx.text.paragraph import Paragraph

    doc = docx.Document(str(path))
    W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    formats = {}  # numId → формат первого уровня: decimal (1. 2. 3.) или bullet
    try:
        numbering = doc.part.numbering_part.element
        abstract = {a.get(W + "abstractNumId"): a for a in numbering.iter(W + "abstractNum")}
        for num in numbering.iter(W + "num"):
            a = abstract.get(num.find(W + "abstractNumId").get(W + "val"))
            lvl = a.find(W + "lvl") if a is not None else None
            fmt = lvl.find(W + "numFmt") if lvl is not None else None
            formats[num.get(W + "numId")] = fmt.get(W + "val") if fmt is not None else "bullet"
    except (AttributeError, KeyError, NotImplementedError):
        pass

    def inline(p) -> str:
        parts: list[list] = []  # [жирный, текст] подряд идущих кусков
        for run in p.runs:
            if run.text:
                if parts and parts[-1][0] == bool(run.bold):
                    parts[-1][1] += run.text
                else:
                    parts.append([bool(run.bold), run.text])
        out = ""
        for bold, text in parts:
            if bold and text.strip():
                lead, core, tail = re.match(r"^(\s*)(.*?)(\s*)$", text, re.S).groups()
                out += f"{lead}**{core}**{tail}"
            else:
                out += text
        return out.replace("\u00a0", " ")

    lines: list[str] = []
    counters: dict[str, int] = {}

    def block(*rows: str) -> None:
        if lines and lines[-1] != "":
            lines.append("")
        lines.extend(rows)

    prev_list = False
    for el in doc.element.body.iterchildren():
        tag = el.tag.split("}")[1]
        if tag == "tbl":
            t = Table(el, doc)
            rows = [[" ".join(c.text.split()).replace("|", "\\|") for c in r.cells] for r in t.rows]
            block(f"| {' | '.join(rows[0])} |", "|" + " --- |" * len(rows[0]), *[f"| {' | '.join(r)} |" for r in rows[1:]])
            prev_list = False
            continue
        if tag != "p":
            continue
        p = Paragraph(el, doc)
        style = p.style.name if p.style is not None else ""
        if style == "Code":
            block("```text", *p.text.replace("\u00a0", " ").split("\n"), "```")
            prev_list = False
            continue
        text = inline(p).strip()
        if not text:
            continue
        if m := re.match(r"Heading (\d)", style):
            block("#" * min(int(m.group(1)), 3) + " " + p.text.strip())
            prev_list = False
            continue
        num = el.find(f".//{W}numPr")
        if num is not None:
            num_id = num.find(W + "numId").get(W + "val") if num.find(W + "numId") is not None else ""
            if formats.get(num_id) == "decimal":
                counters[num_id] = counters.get(num_id, 0) + 1
                item = f"{counters[num_id]}. {text}"
            else:
                item = f"- {text}"
            if prev_list:
                lines.append(item)
            else:
                block(item)
            prev_list = True
            continue
        block(text)
        prev_list = False
    return "\n".join(lines).strip() + "\n"


# ---------- markdown → блоки ----------
def blocks_of(text: str) -> list[dict]:
    """Строки markdown → блоки: h (уровень, текст), p, list (ordered, items), table (head, rows), code."""
    out: list[dict] = []
    lines = text.splitlines()
    i = 0
    while i < len(lines):
        line = lines[i].rstrip()
        if not line.strip():
            i += 1
            continue
        if line.startswith("```"):
            j = i + 1
            while j < len(lines) and not lines[j].startswith("```"):
                j += 1
            out.append({"type": "code", "text": "\n".join(lines[i + 1:j]).strip("\n")})
            i = j + 1
            continue
        if m := re.match(r"^(#{1,3}) (.+)$", line):
            out.append({"type": "h", "level": len(m.group(1)), "text": m.group(2).strip()})
            i += 1
            continue
        if line.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].startswith("|"):
                cells = [c.strip().replace("\\|", "|") for c in re.split(r"(?<!\\)\|", lines[i].strip())[1:-1]]
                if not all(re.fullmatch(r":?-{3,}:?", c) for c in cells):
                    rows.append(cells)
                i += 1
            out.append({"type": "table", "head": rows[0], "rows": rows[1:]})
            continue
        if re.match(r"^(- |\d+\. )", line):
            ordered = not line.startswith("- ")
            items = []
            while i < len(lines) and re.match(r"^(- |\d+\. )", lines[i]) and (not lines[i].startswith("- ")) == ordered:
                items.append(re.sub(r"^(- |\d+\. )", "", lines[i]).strip())
                i += 1
            out.append({"type": "list", "ordered": ordered, "items": items})
            continue
        para = [line.strip()]
        i += 1
        while i < len(lines) and lines[i].strip() and not re.match(r"^(#{1,3} |```|\||- |\d+\. )", lines[i]):
            para.append(lines[i].strip())
            i += 1
        out.append({"type": "p", "text": " ".join(para)})
    return out


def numbered(text: str) -> tuple[str, list[str]] | None:
    """«переведи: 1) … 2) …» → («переведи:», [«…», «…»]): пункты строго по порядку номеров, номер — после пробела."""
    pos, starts = 0, []
    k = 1
    while True:
        m = re.compile(rf"(?:^|(?<=\s)){k}\)\s").search(text, pos)
        if not m:
            break
        starts.append((m.start(), m.end()))
        pos, k = m.end(), k + 1
    if len(starts) < 2:
        return None
    items = [text[a:(starts[n + 1][0] if n + 1 < len(starts) else len(text))].strip() for n, (_, a) in enumerate(starts)]
    return text[:starts[0][0]].strip(), items


def quoted_prompt(text: str) -> str:
    """Начало разговора с Claude из текста задания: то, что в «…» после «Начни так:»."""
    m = re.search(r"Начни так:\s*«", text)
    if not m:
        return ""
    depth, start = 1, m.end()
    for j in range(start, len(text)):
        if text[j] == "«":
            depth += 1
        elif text[j] == "»":
            depth -= 1
            if not depth:
                return text[start:j].strip()
    return ""


# сцены: русское название фильма → английское, чтобы поиск на YouTube находил оригинал, а не дубляж
FILMS = {
    "Гарри Поттер и философский камень": "Harry Potter and the Sorcerer's Stone",
    "Железный человек": "Iron Man",
    "Первый мститель": "Captain America: The First Avenger",
    "Человек-паук: Возвращение домой": "Spider-Man: Homecoming",
}


def scene_query(scene: str) -> str:
    """Запрос для поиска сцены на YouTube: английское название фильма (и год), иначе — английские слова описания."""
    if m := re.search(r"«(.+?)»(?:\s*\((\d{4})\))?", scene):
        if m.group(1) in FILMS:
            return f"{FILMS[m.group(1)]} {m.group(2) or ''} scene".replace("  ", " ")
    words: list[str] = []
    for w in re.findall(r"[A-Za-z][A-Za-z0-9'-]*(?:\s+\d+)?", scene):
        w = " ".join(w.split()).strip("-'")
        if w.lower() != "youtube" and w not in words:
            words.append(w)
    return " ".join(words) or scene


# ---------- markdown месяца → материалы сайта ----------
def parse_month(text: str, n: int) -> dict:
    bl = blocks_of(text)
    if not bl or bl[0]["type"] != "h" or bl[0]["level"] != 1:
        raise SystemExit("первая строка месяца — заголовок «# …»")
    month = {"month": n, "title": bl[0]["text"], "intro": [], "guide": [], "check": {"system": "", "template": ""},
             "weeks": [], "days": [], "reward": ""}
    section = week = day = task = None
    tasks: dict[str, dict] = {}

    def add_task(m: re.Match, where: dict) -> dict:
        t = {"id": m.group("id"), "slot": m.group("slot"), "type": m.group("type"), "xp": int(m.group("xp")),
             "week": int(m.group("w")), "day": int(m.group("d"))}
        rest = m.group("rest").strip()
        if rest:  # короткая запись: «разговор с Claude, тема «…». Сдать и критерии как в W1D1-B.»
            t["note"] = rest
            if ref := re.search(r"как в (W\d+D\d+-[A-Z]+\d*)", rest):
                base = tasks.get(ref.group(1))
                if not base:
                    raise SystemExit(f"{t['id']}: ссылается на {ref.group(1)}, которого выше нет")
                for k in ("task", "criteria", "key", "chat", "lead", "items", "key_items"):
                    if k in base:
                        t[k] = base[k]
            if topic := re.search(r"тема «(.+?)»(?=[.,;]|\s*$)", rest):
                t["topic"] = topic.group(1)
                for k in ("task", "chat"):
                    if k in t:
                        t[k] = re.sub(r"Topic: [^.]+\.", f"Topic: {t['topic']}.", t[k])
        where["tasks"].append(t)
        tasks[t["id"]] = t
        return t

    for b in bl[1:]:
        if b["type"] == "h" and b["level"] == 2:
            day = task = None
            if m := WEEK_HEAD.match("## " + b["text"]):
                week = {"n": int(m.group(1)), "title": m.group(2).strip(), "goal": "", "reward": ""}
                month["weeks"].append(week)
                section = "week"
            else:
                week = None
                section = {"title": b["text"], "blocks": []}
                month["guide"].append(section)
            continue
        if b["type"] == "h" and b["level"] == 3:
            task = None
            m = DAY_HEAD.match("### " + b["text"])
            if not m or week is None:
                raise SystemExit(f"«### {b['text']}»: день — «### День N. Тема» внутри «## Неделя N. Тема»")
            title = m.group(2).strip()
            day = {"id": f"m{n}d{m.group(1)}", "n": int(m.group(1)), "week": week["n"],
                   "kind": "boss" if title.startswith("Босс") else "lesson", "title": title,
                   "grammar": "", "tables": [], "phrases": [], "notes": [], "tasks": []}
            month["days"].append(day)
            continue
        if day is None:  # вступление, памятки, цель недели, награда месяца
            if b["type"] == "p" and (m := re.match(r"^\*\*Награда месяца:\*\*\s*(.+)$", b["text"])):
                month["reward"] = m.group(1)
            elif isinstance(section, dict):
                section["blocks"].append(b)
                if b["type"] == "code":
                    key = "system" if not month["check"]["system"] else "template"
                    month["check"][key] = b["text"]
            elif section == "week" and b["type"] == "p":
                week["goal"] = (week["goal"] + " " + b["text"]).strip()
            elif section is None and b["type"] == "p" and not BYLINE.match(b["text"]):
                month["intro"].append(b["text"])
            continue
        # внутри дня
        if b["type"] == "p":
            if m := TASK_HEAD.match(b["text"]):
                task = add_task(m, day)
                continue
            if m := re.match(r"^\*\*Награда месяца:\*\*\s*(.+)$", b["text"]):
                month["reward"] = m.group(1)
                task = None
                continue
            if m := re.match(r"^\*\*Награда:\*\*\s*(.+)$", b["text"]):
                day["reward"] = week["reward"] = m.group(1)
                task = None
                continue
            if m := re.match(r"^Грамматика дня:\s*(.+)$", b["text"]):
                day["grammar"] = m.group(1)
                continue
            if task is not None:  # абзац под заданием — продолжение задания
                task["task"] = (task.get("task", "") + " " + b["text"]).strip()
            else:
                day["notes"].append(b["text"])
            continue
        if b["type"] == "table":
            if b["head"][:2] == ["Фраза", "Перевод"]:
                day["phrases"] += [{"en": r[0], "ru": r[1]} for r in b["rows"] if len(r) >= 2 and r[0]]
            else:
                day["tables"].append({"head": b["head"], "rows": b["rows"]})
            continue
        if b["type"] == "list" and task is not None:
            for item in b["items"]:
                m = re.match(r"^(Задание|Ключ|Критерии|Сцена):\s*(.*)$", item)
                if m:
                    k = FIELDS[m.group(1)]
                    task[k] = (task.get(k, "") + " " + m.group(2)).strip()
                else:  # «Потом скопируй из чата только свои реплики.»
                    task["task"] = (task.get("task", "") + " " + item).strip()
            continue
        if b["type"] == "code" and task is not None:  # начало разговора с Claude отдельным блоком: «Начни так:» + блок
            task["chat"] = b["text"]
            task["task"] = (task.get("task", "") + " «" + " ".join(b["text"].split()) + "»").strip()
            continue
        raise SystemExit(f"день {day['n']}: непонятный блок {b['type']} — {str(b)[:120]}")

    for t in tasks.values():
        if t["type"] in ITEMIZED and "items" not in t and t.get("task"):
            if got := numbered(t["task"]):
                t["lead"], t["items"] = got
            if t.get("key") and (got := numbered(t["key"])):
                t["key_items"] = got[1]
        if t["type"] in CHAT and not t.get("chat"):
            t["chat"] = quoted_prompt(t.get("task", ""))
        if t.get("scene"):
            t["search"] = scene_query(t["scene"])
    return month


# ---------- проверка ----------
def check_month(m: dict) -> list[str]:
    problems: list[str] = []
    p = problems.append
    if not m["check"]["system"] or "STUDENT_ANSWER" not in m["check"]["template"]:
        p("нет промпта проверки: в разделе «Промпт проверки…» нужны два блока кода — системный промпт и шаблон сообщения")
    if not m["weeks"]:
        p("нет недель (## Неделя N. Тема)")
    nums = [d["n"] for d in m["days"]]
    if nums != list(range(nums[0] if nums else 1, (nums[0] if nums else 1) + len(nums))):
        p(f"дни идут не по порядку: {nums}")
    weeks = [w["n"] for w in m["weeks"]]
    if weeks != list(range(weeks[0] if weeks else 1, (weeks[0] if weeks else 1) + len(weeks))):
        p(f"недели идут не по порядку: {weeks}")
    seen = set()
    for d in m["days"]:
        where = f"день {d['n']}"
        if not d["tasks"]:
            p(f"{where}: нет заданий")
        if d["kind"] == "lesson":
            if not d["grammar"]:
                p(f"{where}: нет «Грамматика дня: …»")
            if len(d["phrases"]) < 3:
                p(f"{where}: в таблице «Фраза | Перевод» меньше 3 фраз")
            if [t["slot"] for t in d["tasks"]][:4] != ["T1", "T2", "T3", "T4"]:
                p(f"{where}: урок — это задания T1–T4 по порядку (и бонус B), а здесь {[t['slot'] for t in d['tasks']]}")
        for t in d["tasks"]:
            tw = f"{t['id']}"
            if t["id"] in seen:
                p(f"{tw}: такой номер задания уже был")
            seen.add(t["id"])
            if t["day"] != d["n"] or t["week"] != d["week"]:
                p(f"{tw}: номер не совпадает с днём {d['n']} недели {d['week']}")
            if t["type"] not in TYPES:
                p(f"{tw}: неизвестный тип «{t['type']}» (бывают: {', '.join(sorted(TYPES))})")
            if not t.get("task"):
                p(f"{tw}: нет «Задание: …»")
            if t["type"] in ITEMIZED:
                if not t.get("key"):
                    p(f"{tw}: у {t['type']} нужен «Ключ: …»")
                if len(t.get("items", [])) < 2:
                    p(f"{tw}: пункты задания не разобраны — нужны «1) … 2) …»")
                elif len(t.get("key_items", [])) != len(t["items"]):
                    p(f"{tw}: пунктов в задании {len(t['items'])}, а в ключе {len(t.get('key_items', []))}")
            elif not t.get("criteria"):
                p(f"{tw}: у {t['type']} нужны «Критерии: …»")
            if t["type"] == "scene" and not t.get("scene"):
                p(f"{tw}: у сцены нужна строка «Сцена: …»")
            if t["type"] in CHAT and t["slot"] != "REVIEW" and not t.get("chat"):
                p(f"{tw}: нет начала разговора с Claude («Начни так: «…»» или блок кода под заданием)")
    return problems


def total_xp(m: dict) -> int:
    return sum(t["xp"] for d in m["days"] for t in d["tasks"])


# ---------- сборка ----------
def month_number(text: str, path: Path) -> int:
    if m := re.search(r"месяц\s+(\d+)", text.splitlines()[0] if text else "", re.I):
        return int(m.group(1))
    raise SystemExit(f"{path.name}: номер месяца не виден в заголовке («…месяц N…») — укажи --month N")


def build(write: bool) -> bool:
    ok = True
    sources = sorted(SRC.glob("m[0-9][0-9].md"))
    if not sources:
        raise SystemExit(f"нет ни одного месяца в {SRC.relative_to(ROOT)}")
    for src in sources:
        n = int(src.stem[1:])
        month = parse_month(src.read_text(encoding="utf-8"), n)
        problems = check_month(month)
        days, tasks = len(month["days"]), sum(len(d["tasks"]) for d in month["days"])
        if problems:
            ok = False
            print(f"{src.name}: ошибок {len(problems)}")
            for x in problems:
                print("  -", x)
            continue
        print(f"{src.name}: недель {len(month['weeks'])}, дней {days}, заданий {tasks}, XP за месяц {total_xp(month)} — проверка пройдена")
        if write:
            out = OUT / f"m{n:02d}.json"
            text = json.dumps(month, ensure_ascii=False, indent=1) + "\n"
            if not out.exists() or out.read_text(encoding="utf-8") != text:
                out.write_text(text, encoding="utf-8")
                print(f"  записано {out.relative_to(ROOT)}")
    # список месяцев для сайта: какие собраны и сколько в них дней
    if write and ok:
        index = {"months": [{"n": int(s.stem[1:]), "file": f"m{int(s.stem[1:]):02d}"} for s in sources]}
        path = OUT / "months.json"
        text = json.dumps(index, ensure_ascii=False) + "\n"
        if not path.exists() or path.read_text(encoding="utf-8") != text:
            path.write_text(text, encoding="utf-8")
    style = subprocess.run([sys.executable, str(ROOT / "tools" / "english" / "sync_style.py"), "--check"], capture_output=True, text=True)
    if style.returncode:
        ok = False
        print(style.stdout.strip() or style.stderr.strip())
    return ok


def main() -> None:
    args = sys.argv[1:]
    if args[:1] == ["import"]:
        if len(args) < 2:
            raise SystemExit("python3 tools/english/build.py import <файл.docx|файл.md> [--month N]")
        path = Path(args[1])
        text = docx_to_md(path) if path.suffix.lower() == ".docx" else path.read_text(encoding="utf-8")
        n = int(args[args.index("--month") + 1]) if "--month" in args else month_number(text, path)
        SRC.mkdir(parents=True, exist_ok=True)
        dest = SRC / f"m{n:02d}.md"
        dest.write_text(text, encoding="utf-8")
        print(f"записано {dest.relative_to(ROOT)}")
        args = [a for a in args if a == "--check"]
    if not build(write="--check" not in args):
        sys.exit(1)


if __name__ == "__main__":
    main()
