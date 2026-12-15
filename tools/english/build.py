"""Курс английского: программа для сайта из english/PLAN.md и проверка материалов недель.

python3 tools/english/build.py           собрать protected/english/program.json и проверить w*.json
python3 tools/english/build.py --links   ещё проверить, что видео и аудио уроков открываются (нужна сеть)
python3 tools/english/build.py --week 3  проверить одну неделю и её слова, ничего не записывая (недели можно собирать параллельно)
python3 tools/english/build.py --only 1-6,8  собрать, считая готовыми только эти недели (остальные файлы — черновики, их ещё пишут)
python3 tools/english/build.py --only 1-12 --dry  то же, но только проверить: program.json и words.json не записываются

Заодно проверяет, что общие стили в public/english.html совпадают с index.html (tools/english/sync_style.py).

Тексты недель правятся в protected/english/wNN.json, программа — только в english/PLAN.md.
Слова игры — protected/english/words.json: общие наборы (и наборы уроков недели 1) правятся там, а наборы
недель 2+ лежат в своей неделе (поле packs) — сборка кладёт их в конец words.json по порядку недель.
Так недели можно собирать по отдельности: каждая трогает только свой файл.
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
PLAN = ROOT / "english" / "PLAN.md"
OUT = ROOT / "protected" / "english"
WEEKS_TOTAL = 32
# виды раундов «Чисел на слух» (numberTask в public/english.js): неделя выбирает свои в numbers.kinds
NUMBER_KINDS = {"teen", "phone", "spell", "apt", "address", "floor", "room", "price", "money", "time", "year", "date", "weekday",
                "percent", "temp", "score", "age", "distance"}


def section(text: str, title: str) -> str:
    """Текст раздела второго уровня «## N. title» до следующего такого раздела."""
    m = re.search(rf"^## \d+\. {re.escape(title)}.*?$(.*?)(?=^## |\Z)", text, re.M | re.S)
    if not m:
        raise SystemExit(f"в PLAN.md нет раздела «{title}»")
    return m.group(1)


def worlds_table(text: str) -> dict[int, dict]:
    out = {}
    for row in section(text, "Миры").splitlines():
        m = re.match(r"\|\s*(\d)\. ([^|]+?)\s*\|\s*([\d–]+)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|", row)
        if m:
            n = int(m.group(1))
            out[n] = {"n": n, "title": m.group(2), "level": m.group(4) if m.group(4) != "—" else "", "can": m.group(5),
                      "weeks": [], "gate": "", "intro": []}
    return out


def build_program(text: str) -> dict:
    worlds = worlds_table(text)
    world = week = None
    for line in section(text, "Программа по неделям").splitlines():
        line = line.rstrip()
        if m := re.match(r"### Мир (\d)\. ", line):
            world, week = worlds[int(m.group(1))], None
        elif m := re.match(r"#### Неделя (\d+) · (.+)$", line):
            if world is None:
                raise SystemExit(f"неделя вне мира: {line}")
            week = {"n": int(m.group(1)), "title": m.group(2), "items": []}
            world["weeks"].append(week)
        elif world is None or not line or line == "---":
            continue
        elif line.startswith("- ") and week is not None:
            m = re.match(r"- \*\*([^*]+?):\*\*\s*(.*)$", line)
            week["items"].append({"k": m.group(1), "v": m.group(2)} if m else {"k": "", "v": line[2:]})
        elif line.startswith("**Ворота:**"):
            world["gate"] = line.removeprefix("**Ворота:**").strip()
        elif week is None:
            world["intro"].append(line)
    numbers = [w["n"] for x in worlds.values() for w in x["weeks"]]
    if numbers != list(range(1, WEEKS_TOTAL + 1)):
        raise SystemExit(f"в программе ожидались недели 1–{WEEKS_TOTAL} по порядку, а есть: {numbers}")
    return {"source": "english/PLAN.md", "worlds": [worlds[n] for n in sorted(worlds) if n > 0]}


def week_outline(data: dict) -> dict:
    """План собранной недели для карты и «Сегодня»: дни, темы и звук — без самих материалов (их сайт грузит по одной неделе)."""
    topics = [t for d in data["days"] for t in (d.get("grammar", {}).get("title"), d.get("ide", {}).get("title")) if t]
    return {"days": [{"id": d["id"], "kind": d["kind"], "title": d["title"]} for d in data["days"]],
            "topics": list(dict.fromkeys(topics)), "sound": data.get("sound", {}).get("title", "")}


STR = r'"(?:[^"\\]|\\.)*"'


def dump_words(data: dict) -> str:
    """words.json в его виде: отступ 2, слово [англ., рус., пример, перевод] — одной строкой, если она не длиннее 120."""
    text = json.dumps(data, ensure_ascii=False, indent=2)

    def one(m: re.Match) -> str:
        line = f'[{", ".join(m.group(k) for k in range(2, 6))}]'
        return m.group(1) + line if len(m.group(1)) + len(line) + 1 <= 120 else m.group(0)
    return re.sub(r"(?m)^( +)\[\n\s+(" + STR + r"),\n\s+(" + STR + r"),\n\s+(" + STR + r"),\n\s+(" + STR + r")\n\s+\]", one, text) + "\n"


def merge_packs(weeks: dict[str, dict], write: bool = True) -> dict:
    """Наборы слов из недель (packs) — в конец words.json по порядку недель; прежние копии этих наборов заменяются."""
    path = OUT / "words.json"
    data = json.loads(path.read_text(encoding="utf-8"))
    from_weeks = [p for stem in sorted(weeks) for p in weeks[stem].get("packs", [])]
    core = OUT / "core.json"
    if core.exists():  # «Основа»: наборы слов формул идут в ту же игру
        from_weeks += json.loads(core.read_text(encoding="utf-8")).get("packs", [])
    ids = {p["id"] for p in from_weeks}
    data["packs"] = [p for p in data["packs"] if p["id"] not in ids] + from_weeks
    text = dump_words(data)
    if write and text != path.read_text(encoding="utf-8"):
        path.write_text(text, encoding="utf-8")
    return data


def least(problems: list, where: str, what: str, items, n: int) -> None:
    """Не беднее недели 1: столько-то вопросов, упражнений, фраз."""
    if len(items or []) < n:
        problems.append(f"{where}: {what} — {len(items or [])}, нужно не меньше {n}")


def norm(s: str) -> str:
    return s.replace("’", "'").lower()


def check_choice(problems: list, where: str, q: dict) -> None:
    if not q.get("q") or len(q.get("opts", [])) < 2 or not 0 <= q.get("a", -1) < len(q.get("opts", [])):
        problems.append(f"{where}: вопрос без вариантов или с неверным номером ответа: {q.get('q')}")


def check_dictation(problems: list, where: str, lines: list, transcript: list) -> None:
    said = [norm(t) for _, t in transcript]
    for d in lines:
        if not any(norm(d) in t for t in said):
            problems.append(f"{where}: фразы диктанта нет в тексте: {d}")


def check_talk(problems: list, where: str, talk: dict) -> None:
    for key in ("title", "goal", "role", "opening", "opening_ru"):
        if not talk.get(key):
            problems.append(f"{where}: у разговора нет поля {key}")
    if not 3 <= talk.get("turns", 0) <= 20:
        problems.append(f"{where}: turns вне 3–20")


def check_grammar(problems: list, where: str, g: dict) -> None:
    if not g.get("title") or not g.get("rule") or not g.get("tasks"):
        problems.append(f"{where}: у грамматики нет названия, правила или упражнений")
        return
    for ex in g.get("examples", []):
        if len(ex) != 2 or not all(ex):
            problems.append(f"{where}: пример грамматики без перевода: {ex}")
    for t in g["tasks"]:
        kind = t.get("type")
        if kind == "choose":
            check_choice(problems, where, t)
        elif kind == "order":
            if len(t.get("words", [])) < 2 or not t.get("ru") or t.get("end", ".") not in (".", "?", "!"):
                problems.append(f"{where}: неполное задание «собери фразу»: {t.get('ru')}")
            if set(t.get("extra", [])) & set(t.get("words", [])):
                problems.append(f"{where}: лишняя плитка совпадает с нужной: {t.get('ru')}")
        elif kind == "type":
            if not t.get("ru") or not t.get("accept"):
                problems.append(f"{where}: у перевода нет ответа: {t.get('ru')}")
        else:
            problems.append(f"{where}: неизвестное упражнение {kind}")


def check_ide(problems: list, where: str, x: dict) -> None:
    if not x.get("title") or not x.get("intro") or not x.get("items"):
        problems.append(f"{where}: в блоке IDE нет названия, вступления или списка")
    for item in x.get("items", []):
        if len(item) != 3 or not item[0] or not item[1]:
            problems.append(f"{where}: строка IDE должна быть [англ., рус., пояснение]: {item}")
    for q in x.get("tasks", []):
        check_choice(problems, where, q)
    if not all(isinstance(line, str) and line.strip() for line in x.get("say", [])):
        problems.append(f"{where}: пустая фраза для чтения вслух")
    if "action" in x and not (x["action"].get("title") and x["action"].get("steps")):
        problems.append(f"{where}: у практики в IDE нет шагов")


def check_words(data: dict, weeks: dict[str, dict]) -> list[str]:
    """Слова игры: у каждого — перевод и пример, слова не повторяются, у каждого урока свой набор."""
    problems = []
    seen, seen_core, packs = {}, {}, set()
    for pack in data["packs"]:
        if pack["id"] in packs or not pack.get("title") or len(pack.get("words", [])) < 5:
            problems.append(f"words.json: набор {pack['id']}: повтор, нет названия или меньше 5 слов")
        packs.add(pack["id"])
        for w in pack["words"]:
            if len(w) != 4 or not all(isinstance(x, str) and x.strip() for x in w):
                problems.append(f"words.json: {pack['id']}: нужно [слово, перевод, пример, перевод примера]: {w}")
                continue
            key = w[0].lower()
            if pack.get("core"):  # базовые слова встречаются и в «Основе», и в уроках VOA: прогресс слова общий
                if key in seen_core:
                    problems.append(f"words.json: «{w[0]}» повторяется в «Основе»: {seen_core[key]} и {pack['id']}")
                seen_core[key] = pack["id"]
                continue
            if key in seen:
                problems.append(f"words.json: «{w[0]}» и в {seen[key]}, и в {pack['id']}")
            seen[key] = pack["id"]
    lesson_days = {d["id"] for week in weeks.values() for d in week.get("days", []) if d.get("kind") == "lesson"}
    lesson_days |= {d["id"] for d in weeks.get("core", {}).get("lessons", [])}
    with_pack = {p.get("day") for p in data["packs"] if p.get("day")}
    for day in sorted(lesson_days - with_pack):
        problems.append(f"words.json: у урока {day} нет набора слов (pack с day)")
    for day in sorted(with_pack - lesson_days):
        problems.append(f"words.json: набор для дня {day}, которого нет в неделях")
    return problems


def check_week(path: Path, program: dict) -> list[str]:
    data, problems = json.loads(path.read_text(encoding="utf-8")), []
    n = int(path.stem[1:])
    if data.get("week") != n:
        problems.append(f"{path.name}: week = {data.get('week')}")
    if n == 0:
        words = [v["w"] for v in data["vocab"]]
        if len(words) != len(set(words)):
            problems.append(f"{path.name}: слова повторяются")
        for v in data["vocab"]:
            check_choice(problems, path.name, {"q": v["w"], "opts": v["opts"], "a": v["a"]})
            if not 0 <= v["b"] < len(data["vocab_bands"]):
                problems.append(f"{path.name}: неизвестная частотная группа у {v['w']}")
        return problems
    title = next((w["title"] for x in program["worlds"] for w in x["weeks"] if w["n"] == n), None)
    if title != data.get("title"):
        problems.append(f"{path.name}: название «{data.get('title')}», а в плане «{title}»")
    ids = [d["id"] for d in data["days"]]
    if ids != [f"w{n}d{i}" for i in range(1, len(ids) + 1)]:
        problems.append(f"{path.name}: дни должны идти по порядку: {ids}")
    for day in data["days"]:
        where = day["id"]
        kind = day.get("kind")
        if kind == "lesson":
            # урок VOA — со ссылками; свой диалог (мир 6) — без них, его озвучивает сайт; media — живое видео по ссылке
            for key in ("page", "video") if "voa" in day else ():  # audio — если есть (у урока 2-08 mp3 нет)
                if not str(day["voa"].get(key, "")).startswith("https://"):
                    problems.append(f"{where}: нет ссылки voa.{key}")
            if "voa" in day and "audio" in day["voa"] and not str(day["voa"]["audio"]).startswith("https://"):
                problems.append(f"{where}: ссылка voa.audio не https")
            if "media" in day and not str(day["media"].get("url", "")).startswith("https://"):
                problems.append(f"{where}: у media нет ссылки")
            for q in [day["gist"], *day["questions"]]:
                check_choice(problems, where, q)
            check_dictation(problems, where, day["dictation"], day["transcript"])
            if not all(p.get("en") and p.get("ru") for p in day["phrases"]):
                problems.append(f"{where}: фраза без перевода")
            for key in ("grammar", "ide"):
                if key not in day:
                    problems.append(f"{where}: у урока нет блока {key}")
            if not isinstance(day.get("final"), str) or not day["final"].strip():
                problems.append(f"{where}: нет задания для итога голосом")
            least(problems, where, "реплик в тексте урока", day["transcript"], 6)
            least(problems, where, "вопросов по видео", day["questions"], 3)
            least(problems, where, "фраз урока", day["phrases"], 5)
            least(problems, where, "упражнений грамматики", day.get("grammar", {}).get("tasks"), 12)
            least(problems, where, "строк в таблице IDE", day.get("ide", {}).get("items"), 6)
            least(problems, where, "вопросов по IDE", day.get("ide", {}).get("tasks"), 4)
            if len(day["dictation"]) != 5:
                problems.append(f"{where}: в диктанте нужно 5 фраз, а не {len(day['dictation'])}")
        elif kind == "review":
            for q in day["questions"]:
                check_choice(problems, where, q)
            lessons = {x for d in data["days"] if d.get("kind") == "lesson" for x in (d["id"], d.get("voa", {}).get("n")) if x}
            if not set(day["replay"]) <= lessons:
                problems.append(f"{where}: replay ссылается на уроки, которых нет в неделе")
            nums = day.get("numbers", {})
            if not 5 <= nums.get("rounds", 0) <= 20 or not all(re.fullmatch(r"[A-Z]{2,8}", n) for n in nums.get("names", [""])):
                problems.append(f"{where}: у «цифр на слух» нужно 5–20 раундов и имена заглавными латинскими буквами")
            if not set(nums.get("kinds", [])) <= NUMBER_KINDS:
                problems.append(f"{where}: неизвестные виды раундов {sorted(set(nums['kinds']) - NUMBER_KINDS)}")
            least(problems, where, "вопросов по неделе", day["questions"], 4)
            least(problems, where, "упражнений грамматики", day.get("grammar", {}).get("tasks"), 12)
        elif kind == "boss":
            for q in day["listening"]["questions"]:
                check_choice(problems, where, q)
            check_dictation(problems, where, day["listening"]["dictation"], day["listening"]["lines"])
            least(problems, where, "реплик в диалоге босса", day["listening"]["lines"], 8)
            least(problems, where, "вопросов по диалогу босса", day["listening"]["questions"], 4)
            least(problems, where, "фраз диктанта босса", day["listening"]["dictation"], 4)
        elif kind == "light":
            if not day.get("game", {}).get("xp", 0) > 0:
                problems.append(f"{where}: в лёгком дне нет цели игры в слова (game.xp)")
        else:
            problems.append(f"{where}: неизвестный вид дня {kind}")
        if "grammar" in day:
            check_grammar(problems, where, day["grammar"])
        if "ide" in day:
            check_ide(problems, where, day["ide"])
        if "talk" in day:
            check_talk(problems, where, day["talk"])
        if "writing" in day and not (day["writing"].get("task") and day["writing"].get("min_words", 0) > 0):
            problems.append(f"{where}: у письма нет задания или объёма")
    return problems


def check_core(core: dict) -> list[str]:
    """«Основа»: формула, лестница из 16 заданий по четырём ступеням, фразы вслух, разговор, письмо и слова."""
    problems, where = [], "core.json"
    ids = [d["id"] for d in core["lessons"]]
    if ids != [f"c{i}" for i in range(1, len(ids) + 1)]:
        problems.append(f"{where}: формулы должны идти c1, c2, … по порядку: {ids}")
    pack_days = {p.get("day") for p in core["packs"]}
    for d in core["lessons"]:
        at = d["id"]
        f = d.get("formula", {})
        if not f.get("line") or len(f.get("rule", [])) < 3 or len(f.get("examples", [])) < 5 or not f.get("trap") or not f.get("slots"):
            problems.append(f"{at}: у формулы нет строки, правила (3+ абзаца), 5+ примеров, ловушки или слотов")
        for ex in f.get("examples", []):
            if len(ex) != 2 or not all(ex):
                problems.append(f"{at}: пример без перевода: {ex}")
        tasks = d.get("ladder", {}).get("tasks", [])
        hints = d.get("ladder", {}).get("hints", {})
        lv = [t.get("lvl") for t in tasks]
        if lv != sorted(lv) or set(lv) != {1, 2, 3, 4}:
            problems.append(f"{at}: задания лестницы должны идти по ступеням 1–4: {lv}")
        if set(hints) != {"1", "2", "3", "4"}:
            problems.append(f"{at}: нужна подсказка к каждой ступени (hints 1–4)")
        least(problems, at, "заданий лестницы", tasks, 16)
        check_grammar(problems, at, {"title": "лестница", "rule": ["-"], "tasks": tasks})
        for t in tasks:
            kind = {"choose": 1, "order": 3, "type": 4}[t["type"]]
            if t["type"] == "choose" and t["lvl"] not in (1, 2) or t["type"] != "choose" and t["lvl"] != kind:
                problems.append(f"{at}: задание «{t.get('q') or t.get('ru')}» стоит не на своей ступени")
            if t["type"] == "choose" and not t.get("why"):
                problems.append(f"{at}: у задания «{t['q']}» нет пояснения (why)")
        least(problems, at, "фраз вслух", d.get("phrases"), 6)
        if not all(p.get("en") and p.get("ru") for p in d.get("phrases", [])):
            problems.append(f"{at}: фраза без перевода")
        check_talk(problems, at, d.get("talk", {}))
        if not (d.get("writing", {}).get("task") and d["writing"].get("min_words", 0) > 0):
            problems.append(f"{at}: у письма нет задания или объёма")
        if at not in pack_days:
            problems.append(f"{at}: нет набора слов (pack с day)")
    return problems


def media_urls(data: dict) -> list[str]:
    return [url for day in data.get("days", []) for key, url in day.get("voa", {}).items() if key not in ("n", "page")]


def check_link(url: str) -> bool:
    """Первые 100 байт файла через curl (у Python на macOS с этими серверами бывают таймауты TLS)."""
    for _ in range(3):  # серверы VOA иногда отвечают не с первого раза
        out = subprocess.run(["curl", "-sSL", "-m", "40", "-r", "0-99", "-o", "/dev/null", "-w", "%{http_code}", url],
                             capture_output=True, text=True)
        if out.returncode == 0 and out.stdout.strip() in ("200", "206"):
            return True
    return False


def check_one(n: int) -> None:
    """Одна неделя без записи program.json и words.json: материалы, её наборы слов и повторы слов с остальными наборами."""
    program, path = build_program(PLAN.read_text(encoding="utf-8")), OUT / f"w{n:02d}.json"
    problems, mine = check_week(path, program), json.loads(path.read_text(encoding="utf-8"))
    own = {p["id"] for p in mine.get("packs", [])}
    taken: dict[str, str] = {}  # слово → набор из words.json и других недель
    sources = [json.loads((OUT / "words.json").read_text(encoding="utf-8"))["packs"]]
    for f in sorted(OUT.glob("w[0-9][0-9].json")):
        if f != path and f.stem != "w00":
            try:
                sources.append(json.loads(f.read_text(encoding="utf-8")).get("packs", []))
            except ValueError:
                problems.append(f"{f.name}: не читается как JSON (если её сейчас пишут — проверь позже)")
    for pack in (p for packs in sources for p in packs if p["id"] not in own):
        for w in pack["words"]:
            taken.setdefault(w[0].lower(), pack["id"])
    seen: dict[str, str] = {}
    for pack in mine.get("packs", []):
        if not pack.get("title") or not 5 <= len(pack.get("words", [])) <= 20:
            problems.append(f"{path.name}: набор {pack['id']}: нет названия или слов не 5–20")
        for w in pack.get("words", []):
            if len(w) != 4 or not all(isinstance(x, str) and x.strip() for x in w):
                problems.append(f"{path.name}: {pack['id']}: нужно [слово, перевод, пример, перевод примера]: {w}")
                continue
            key = w[0].lower()
            if key in taken or key in seen:
                problems.append(f"{path.name}: «{w[0]}» уже есть в наборе {taken.get(key) or seen.get(key)}")
            seen[key] = pack["id"]
    lesson_days = {d["id"] for d in mine["days"] if d.get("kind") == "lesson"}
    with_pack = {p.get("day") for p in mine.get("packs", []) if p.get("day")}
    in_base = {p.get("day") for p in sources[0] if p.get("day") in lesson_days}  # неделя 1: её наборы — в words.json
    problems += [f"{path.name}: у урока {d} нет набора слов (pack с day)" for d in sorted(lesson_days - with_pack - in_base)]
    problems += [f"{path.name}: набор для дня {d}, которого нет в неделе" for d in sorted(with_pack - lesson_days)]
    words = sum(len(p.get("words", [])) for p in mine.get("packs", []))
    print(f"{path.name}: дней {len(mine['days'])}, наборов {len(own)}, слов {words}")
    if problems:
        print("\n".join(problems))
        raise SystemExit(1)
    print("проверка недели пройдена")


def main() -> None:
    if "--week" in sys.argv:
        check_one(int(sys.argv[sys.argv.index("--week") + 1]))
        return
    program = build_program(PLAN.read_text(encoding="utf-8"))
    OUT.mkdir(parents=True, exist_ok=True)
    only = None  # --only 1-4: остальные файлы недель — черновики, на сайт они не попадают
    if "--only" in sys.argv:  # «1-6,8-18,21» — диапазоны и номера через запятую
        only = {0}
        for part in sys.argv[sys.argv.index("--only") + 1].split(","):
            a, _, z = part.partition("-")
            only |= set(range(int(a), int(z or a) + 1))
    weeks = sorted(p for p in OUT.glob("w[0-9][0-9].json") if only is None or int(p.stem[1:]) in only)
    data = {p.stem: json.loads(p.read_text(encoding="utf-8")) for p in weeks}
    for week in (w for world in program["worlds"] for w in world["weeks"]):
        got = data.get(f"w{week['n']:02d}")
        week["ready"] = got is not None  # сайт открывает только недели с материалами
        if got and isinstance(got.get("days"), list):
            week.update(week_outline(got))
    dry = "--dry" in sys.argv  # только проверить: общие файлы сайта не трогать
    if not dry:
        (OUT / "program.json").write_text(json.dumps(program, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    words = merge_packs({k: v for k, v in data.items() if k != "w00"}, write=not dry)
    problems = []
    core_file = OUT / "core.json"
    if core_file.exists():
        data["core"] = json.loads(core_file.read_text(encoding="utf-8"))
        problems += check_core(data["core"])
    for path in weeks:
        problems += check_week(path, program)
        if "--links" in sys.argv:
            problems += [f"{path.name}: не открывается {u}" for u in media_urls(data[path.stem]) if not check_link(u)]
    problems += check_words(words, data)
    # оформление общее с Python-курсом: стили из index.html в english.html не должны расходиться
    style = subprocess.run([sys.executable, str(ROOT / "tools" / "english" / "sync_style.py"), "--check"], capture_output=True, text=True)
    if style.returncode:
        problems.append(style.stdout.strip() or style.stderr.strip())
    total = sum(len(p["words"]) for p in words["packs"])
    print(f"программа: миров {len(program['worlds'])}, недель {sum(len(w['weeks']) for w in program['worlds'])}")
    print(f"материалы: {', '.join(p.name for p in weeks)}; слов для игры: {total}{' (проверка без записи)' if dry else ''}")
    if problems:
        print("\n".join(problems))
        raise SystemExit(1)
    print("проверка пройдена")


if __name__ == "__main__":
    main()
