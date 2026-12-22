#!/usr/bin/env python3
"""Сборка данных раздела «Roadmap» (Python с roadmap.sh).

    python tools/roadmap/build_roadmap.py          # protected/roadmap/python.json  — идёт в git; на сайте — только через API после входа
    python tools/roadmap/build_roadmap.py --full   # + protected/roadmap/python.full.json — тексты и ссылки roadmap.sh

Что в каком файле.
  python.json       названия тем, русские пояснения, привязка к неделям курса и ссылка на roadmap.sh.
                    Всё это написано в python_roadmap_ru.py, чужих текстов здесь нет. Сеть не нужна.
  python.full.json  оригинальные описания и ссылки на материалы из репозитория roadmap.sh — их показывает окно темы.
                    Автор roadmap.sh (Kamran Ahmed) разрешил использовать их на этом сайте (сообщил владелец,
                    22.12.2026), поэтому файл лежит в git и на Render. Указание автора и ссылку сохраняем.
                    Скачанные исходники кэшируются в work/roadmap/ (вне git); --offline берёт их оттуда.

Если roadmap.sh добавил или убрал тему, --full остановится и скажет, что поправить в python_roadmap_ru.py.
Перевод описаний и названий ссылок на русский лежит в python_full_ru.json и подставляется при сборке --full
(--full --offline пересобирает без сети, например после правки перевода).
"""
import argparse
import json
import re
import subprocess
import sys
from datetime import date
from pathlib import Path
from urllib.parse import quote

sys.path.insert(0, str(Path(__file__).resolve().parent))
from python_roadmap_ru import GROUPS, NODES  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = ROOT / "protected" / "roadmap"
CACHE = ROOT / "work" / "roadmap"
# перевод описаний и названий ссылок на русский: {slug: {"text": [...], "links": [...]}} — правится вручную
TRANSLATION = Path(__file__).resolve().parent / "python_full_ru.json"

SITE = "https://roadmap.sh/python"
GRAPH_URL = "https://roadmap.sh/python.json"
REPO_API = "https://api.github.com/repos/nilbuild/developer-roadmap/contents/roadmaps/python/content"
REPO_RAW = "https://raw.githubusercontent.com/nilbuild/developer-roadmap/master/roadmaps/python/content/"
SLUG_RE = re.compile(r"^[a-z0-9]+(?:-[a-z0-9]+)*$")
REF_RE = re.compile(r"^(\d{1,2})(?:\.([1-5])(?:-([1-5]))?)?$")
LINK_RE = re.compile(r"^- \[@(\w+)@([^\]]+)\]\((https?://[^)\s]+)\)\s*$")


def parse_refs(text):
    """«7 8.1-3» → [[7, 0], [8, 1], [8, 2], [8, 3]]; день 0 — вся неделя."""
    out = []
    for token in text.split():
        m = REF_RE.match(token)
        if not m:
            raise ValueError(f"неверная привязка к курсу: {token!r}")
        week, first, last = int(m.group(1)), m.group(2), m.group(3)
        if not 1 <= week <= 44:
            raise ValueError(f"в курсе нет недели {week}: {token!r}")
        if first is None:
            out.append([week, 0])
        else:
            lo, hi = int(first), int(last or first)
            if hi < lo:
                raise ValueError(f"дни идут в обратном порядке: {token!r}")
            out.extend([week, d] for d in range(lo, hi + 1))
    return out


def item(slug):
    en, ru, about, refs = NODES[slug]
    return {"id": slug, "en": en, "title": ru, "about": about, "refs": parse_refs(refs)}


def check_structure():
    problems = []
    listed = [slug for topic, kids in GROUPS for slug in [topic, *kids]]
    for slug in sorted({s for s in listed if listed.count(s) > 1}):
        problems.append(f"тема «{slug}» стоит в разделах больше одного раза")
    for slug in sorted(set(listed) - set(NODES)):
        problems.append(f"в GROUPS есть «{slug}», но нет в NODES")
    for slug in sorted(set(NODES) - set(listed)):
        problems.append(f"в NODES есть «{slug}», но она не входит ни в один раздел")
    for slug in NODES:
        if not SLUG_RE.match(slug) or len(slug) > 48:
            problems.append(f"недопустимый идентификатор темы: {slug!r}")
    return problems


def build_public():
    problems = check_structure()
    if problems:
        sys.exit("Структура темы нарушена:\n  " + "\n  ".join(problems))
    groups = []
    for topic, kids in GROUPS:
        g = item(topic)
        g["items"] = [item(k) for k in kids]
        groups.append(g)
    return {
        "version": 1,
        "source": {"name": "roadmap.sh · Python Developer", "url": SITE},
        "groups": groups,
    }


# --- локальная полная версия ----------------------------------------------------------------------

def curl(url, dest, offline):
    if offline:
        if not dest.exists():
            sys.exit(f"Нет кэша {dest.relative_to(ROOT)}: запусти без --offline")
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(dest.suffix + ".part")
    r = subprocess.run(["curl", "-fsSL", "--max-time", "60", "-o", str(tmp), url], capture_output=True, text=True)
    if r.returncode != 0:
        tmp.unlink(missing_ok=True)
        sys.exit(f"Не удалось скачать {url}: {r.stderr.strip() or 'код ' + str(r.returncode)}")
    tmp.replace(dest)


def unescape(text):
    return re.sub(r"\\([\\`*_{}\[\]()#+\-.!|<>])", r"\1", text)


def parse_topic(path):
    lines = path.read_text(encoding="utf-8").splitlines()
    title = lines[0].lstrip("# ").strip() if lines and lines[0].startswith("#") else ""
    body, links, in_links = [], [], False
    for line in lines[1:]:
        m = LINK_RE.match(line)
        if m:
            in_links = True
            links.append({"kind": m.group(1), "title": unescape(m.group(2)).strip(), "url": m.group(3)})
        elif not in_links:
            body.append(line)
    text = "\n".join(body)
    text = re.sub(r"\n*Visit the following resources to learn more:?\s*$", "", text.strip())
    # в исходнике `__doc__` превратился в жирное «doc» (разметка съела подчёркивания): возвращаем как было задумано
    text = re.sub(r"\*\*(\w+)\*\*", r"`__\1__`", text)
    paragraphs = [unescape(p.strip()) for p in re.split(r"\n\s*\n", text) if p.strip()]
    return {"title": title, "text": paragraphs, "links": links}


def build_full(offline):
    src = CACHE / "content"
    graph_path = CACHE / "python.graph.json"
    listing_path = CACHE / "listing.json"
    curl(GRAPH_URL, graph_path, offline)
    curl(REPO_API, listing_path, offline)
    listing = [x["name"] for x in json.loads(listing_path.read_text(encoding="utf-8")) if x["name"].endswith(".md")]
    graph = json.loads(graph_path.read_text(encoding="utf-8"))
    graph_ids = {n["id"] for n in graph["nodes"] if n["type"] in ("topic", "subtopic")}

    by_slug, file_ids = {}, set()
    for name in listing:
        base, _, node_id = name[:-3].rpartition("@")
        file_ids.add(node_id)
        slug = re.sub(r"-+", "-", base) or "matmul"
        by_slug[slug] = name
        curl(REPO_RAW + quote(name), src / name, offline)

    problems = []
    for slug in sorted(set(by_slug) - set(NODES)):
        problems.append(f"на roadmap.sh появилась тема «{slug}»: добавь её в NODES и GROUPS")
    for slug in sorted(set(NODES) - set(by_slug)):
        problems.append(f"темы «{slug}» больше нет на roadmap.sh: убери её из NODES и GROUPS")
    for node_id in sorted(graph_ids - file_ids):
        problems.append(f"у узла схемы {node_id} нет файла с описанием")
    if problems:
        sys.exit("Roadmap изменился:\n  " + "\n  ".join(problems))

    items = {slug: parse_topic(src / by_slug[slug]) for slug in NODES}
    stale = add_translation(items)
    if stale:
        print("Перевод не совпадает с оригиналом (там показывается английский текст), обнови python_full_ru.json:\n  "
              + "\n  ".join(stale))
    return {
        "version": 1,
        "generated": date.today().isoformat(),
        "roadmapUpdated": graph.get("updatedAt", ""),
        "source": "https://github.com/nilbuild/developer-roadmap",
        "notice": "Содержимое roadmap.sh защищено авторским правом (Kamran Ahmed); используется с разрешения автора.",
        "items": items,
    }


def add_translation(items):
    """text_ru и title_ru из python_full_ru.json. Если на roadmap.sh поменялось число абзацев или ссылок,
    перевод темы не подставляется (сайт покажет оригинал), а тема попадает в список устаревших."""
    tr = json.loads(TRANSLATION.read_text(encoding="utf-8")) if TRANSLATION.exists() else {}
    stale = []
    for slug, item in items.items():
        t = tr.get(slug)
        if not t or len(t.get("text", [])) != len(item["text"]) or len(t.get("links", [])) != len(item["links"]):
            stale.append(slug)
            continue
        item["text_ru"] = t["text"]
        for link, title in zip(item["links"], t["links"]):
            link["title_ru"] = title
    return stale


def write_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{path.relative_to(ROOT)}: {path.stat().st_size / 1024:.1f} КБ")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--full", action="store_true", help="скачать оригинальные описания и ссылки в локальный файл")
    ap.add_argument("--offline", action="store_true", help="с --full: брать исходники из work/roadmap/, не из сети")
    args = ap.parse_args()
    public = build_public()
    write_json(OUT_DIR / "python.json", public)
    count = sum(1 + len(g["items"]) for g in public["groups"])
    print(f"тем: {count}, разделов: {len(public['groups'])}")
    if args.full:
        full = build_full(args.offline)
        write_json(OUT_DIR / "python.full.json", full)
        print(f"ссылок на материалы: {sum(len(v['links']) for v in full['items'].values())}")


if __name__ == "__main__":
    main()
