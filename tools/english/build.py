"""Курс английского: тексты уроков english/a0.md, a1.md, a2.md → protected/english/course.json.

План курса — «Практический курс по приложению English Galaxy» Александра Бебриса («Английский язык по плейлистам»):
уровни A0, A1, A2, видео перечислены в english/videos.txt. Правила, слова и фразы написаны для этого сайта по темам
со слайдов каждого ролика.
Пять уроков «extra» в конце A0 — добавка без видео: то, чего нет в начале курса, а по British Council есть на A1.

python3 tools/english/build.py           собрать и проверить
python3 tools/english/build.py --check   только проверить: файл сайта не записывается (код выхода 1 при ошибках)

Заодно проверяет, что общие стили в public/english.html совпадают с index.html (tools/english/sync_style.py).

Формат урока:
  ## 7 | Отрицание: don't и doesn't          — номер и название; « | extra» — добавочный урок без видео
  F: He / She / It + doesn't + глагол.       — правило (одна-три строки)
  W: want — хотеть; say — говорить           — слова урока
  P: Я не спрашиваю. = I don't ask. | …      — фраза: по-русски = по-английски, варианты через « | », первый — образец
"""
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SRC = ROOT / "english"
OUT = ROOT / "protected" / "english" / "course.json"
LEVELS = ("a0", "a1", "a2")
SOURCE = {"name": "Александр Бебрис, «Английский язык по плейлистам» — «Практический курс по приложению English Galaxy»",
          "url": "https://www.youtube.com/playlist?list=PLD6SPjEPomasZzNh-nAGbOK7Jr3h_d-_w"}
# Урок в сборке — «a0.1»: через дефис («a0-1») назывались уроки прежнего видеокурса, их записи остались в базе.
MIN_PHRASES, MAX_PHRASES, MIN_WORDS = 8, 12, 5
HEAD = re.compile(r"^## (\d+) \| (.+?)(?: \| (extra))?$")
VIDEO = re.compile(r"^(a[012])-(\d+) ([\w-]{11}) (\d+)$")
CYRILLIC = re.compile(r"[А-Яа-яЁё]")
LATIN = re.compile(r"[A-Za-z]")


def read_videos(errors: list[str]) -> dict:
    out, seen = {}, {}
    for n, line in enumerate((SRC / "videos.txt").read_text(encoding="utf-8").splitlines(), 1):
        if not line.strip() or line.startswith("#"):
            continue
        m = VIDEO.match(line.strip())
        if not m:
            errors.append(f"videos.txt:{n}: не разобрать строку «{line}»")
            continue
        key, video = f"{m[1]}.{int(m[2])}", m[3]
        if video in seen:
            errors.append(f"videos.txt:{n}: видео {video} уже стоит у урока {seen[video]}")
        seen[video] = key
        out[key] = {"id": video, "min": int(m[4])}
    return out


def parse_level(level: str, text: str, videos: dict, errors: list[str]) -> dict:
    title, about, lessons, lesson = "", [], [], None
    for n, line in enumerate(text.splitlines(), 1):
        line = line.rstrip()
        where = f"{level}.md:{n}"
        if not line:
            continue
        if line.startswith("# "):
            title = line[2:].strip()
        elif line.startswith("> "):
            about.append(line[2:].strip())
        elif line.startswith("## "):
            m = HEAD.match(line)
            if not m:
                errors.append(f"{where}: заголовок урока — «## номер | название», а не «{line}»")
                continue
            num, key = int(m[1]), f"{level}.{int(m[1])}"
            if num != len(lessons) + 1:
                errors.append(f"{where}: урок {num} стоит на месте урока {len(lessons) + 1}")
            lesson = {"id": key, "n": num, "title": m[2].strip(), "extra": bool(m[3]),
                      "video": None if m[3] else videos.get(key), "rules": [], "words": [], "phrases": []}
            if not m[3] and not lesson["video"]:
                errors.append(f"{where}: у урока {key} нет видео в videos.txt")
            lessons.append(lesson)
        elif lesson is None:
            errors.append(f"{where}: строка до первого урока: «{line}»")
        elif line.startswith("F: "):
            lesson["rules"].append(line[3:].strip())
        elif line.startswith("W: "):
            for pair in line[3:].split(";"):
                en, sep, ru = pair.strip().partition(" — ")
                if not sep or not LATIN.search(en) or CYRILLIC.search(en) or not CYRILLIC.search(ru):
                    errors.append(f"{where}: слово — «english — перевод», а не «{pair.strip()}»")
                    continue
                lesson["words"].append([en.strip(), ru.strip()])
        elif line.startswith("P: "):
            ru, sep, rest = line[3:].partition(" = ")
            answers = [a.strip() for a in rest.split(" | ") if a.strip()]
            if not sep or not CYRILLIC.search(ru) or not answers:
                errors.append(f"{where}: фраза — «по-русски = english», а не «{line[3:]}»")
                continue
            for a in answers:
                if CYRILLIC.search(a) or not LATIN.search(a):
                    errors.append(f"{where}: в английском варианте «{a}» русские буквы или нет слов")
                elif a[0].islower() or a[-1] not in ".?!":
                    errors.append(f"{where}: «{a}» — с большой буквы и со знаком в конце")
            if ru.strip()[-1] not in ".?!…":
                errors.append(f"{where}: «{ru.strip()}» — без знака в конце")
            lesson["phrases"].append({"ru": ru.strip(), "en": answers})
        else:
            errors.append(f"{where}: непонятная строка «{line}»")

    if not title:
        errors.append(f"{level}.md: нет названия уровня («# …»)")
    for x in lessons:
        if not x["rules"]:
            errors.append(f"{x['id']}: нет правила (F:)")
        if len(x["words"]) < MIN_WORDS:
            errors.append(f"{x['id']}: слов {len(x['words'])}, нужно не меньше {MIN_WORDS}")
        if not MIN_PHRASES <= len(x["phrases"]) <= MAX_PHRASES:
            errors.append(f"{x['id']}: фраз {len(x['phrases'])}, нужно {MIN_PHRASES}–{MAX_PHRASES}")
        if len({p["ru"] for p in x["phrases"]}) != len(x["phrases"]):
            errors.append(f"{x['id']}: одна и та же фраза дважды")
    return {"id": level, "title": title, "about": " ".join(about), "lessons": lessons}


def build() -> tuple[dict, list[str]]:
    errors: list[str] = []
    videos = read_videos(errors)
    levels = [parse_level(x, (SRC / f"{x}.md").read_text(encoding="utf-8"), videos, errors) for x in LEVELS]
    used = {x["id"] for lv in levels for x in lv["lessons"] if x["video"]}
    errors += [f"videos.txt: видео урока {key} не нашло урока" for key in videos if key not in used]
    return {"version": 2, "source": SOURCE, "levels": levels}, errors


def dump(course: dict) -> str:
    """Урок — строкой: файл читает сайт, а в истории git видно, какой урок изменился."""
    j = lambda x: json.dumps(x, ensure_ascii=False, separators=(",", ":"))  # noqa: E731
    levels = []
    for lv in course["levels"]:
        head = j({k: v for k, v in lv.items() if k != "lessons"})[:-1]
        levels.append(head + ',"lessons":[\n' + ",\n".join(j(x) for x in lv["lessons"]) + "\n]}")
    return j({"version": course["version"], "source": course["source"]})[:-1] + ',"levels":[\n' + ",\n".join(levels) + "\n]}\n"


def main() -> int:
    check = "--check" in sys.argv[1:]
    course, errors = build()
    if not check and not errors:
        OUT.parent.mkdir(parents=True, exist_ok=True)
        OUT.write_text(dump(course), encoding="utf-8")
    elif check and not errors and (not OUT.exists() or OUT.read_text(encoding="utf-8") != dump(course)):
        errors.append("protected/english/course.json не совпадает с текстами: запусти python3 tools/english/build.py")
    for e in errors:
        print("ОШИБКА:", e)
    lessons = [x for lv in course["levels"] for x in lv["lessons"]]
    print(f"Уроков {len(lessons)} (с видео {sum(1 for x in lessons if x['video'])}), "
          f"фраз {sum(len(x['phrases']) for x in lessons)}, слов {sum(len(x['words']) for x in lessons)}, "
          f"видео {sum(x['video']['min'] for x in lessons if x['video'])} мин. Ошибок: {len(errors)}.")
    style = subprocess.run([sys.executable, str(Path(__file__).with_name("sync_style.py")), "--check"]).returncode
    return 1 if errors or style else 0


if __name__ == "__main__":
    sys.exit(main())
