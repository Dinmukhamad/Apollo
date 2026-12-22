"""Конструктор курсов: права, структура, автосохранение, содержимое уроков, файлы, публикация.

Запуск: TEST_DATABASE_URL=postgresql://... pytest server/test_courses.py
"""
import json
import re
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from pydantic import TypeAdapter, ValidationError

from server import files as files_module
from server.blocks import Block, parse_video
from server.courses import make_slug
from server.files import CHUNK, detect
from server.test_accounts import needs_db, site  # noqa: F401

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 100
check_block = TypeAdapter(Block).validate_python


def text(*nodes, **extra):
    return {"id": str(uuid4()), "type": "text", "doc": {"type": "doc", "content": list(nodes)}, **extra}


def para(value, *marks):
    return {"type": "paragraph", "content": [{"type": "text", "text": value, "marks": list(marks)}]}


def link(href):
    return {"type": "link", "attrs": {"href": href}}


# ---- содержимое уроков ----
def test_rich_text_is_accepted():
    row = {"type": "tableRow", "content": [{"type": "tableHeader", "content": [para("a")]}, {"type": "tableCell", "content": [para("b")]}]}
    check_block(text(
        {"type": "heading", "attrs": {"level": 2}, "content": [{"type": "text", "text": "Глава"}]},
        para("жирный", {"type": "bold"}, link("https://example.com/?a=1#b")), para("почта", link("mailto:a@b.kz")),
        {"type": "bulletList", "content": [{"type": "listItem", "content": [para("1"), {"type": "orderedList", "content": [
            {"type": "listItem", "content": [para("2")]}]}]}]},
        {"type": "codeBlock", "attrs": {"language": "python"}, "content": [{"type": "text", "text": "<script>print(1)</script>"}]},
        {"type": "callout", "attrs": {"kind": "tip"}, "content": [para("совет")]},
        {"type": "table", "content": [row]},
    ))


@pytest.mark.parametrize("href", [
    "javascript:alert(1)", "JaVaScRiPt:alert(1)", " javascript:alert(1)", "java\nscript:alert(1)", "\x01javascript:alert(1)",
    "data:text/html,<script>alert(1)</script>", "vbscript:x", "file:///etc/passwd", "//evil.example", "/profile", "https:", "https://", "http://[",
    "https://a.example\\@b.example", "blob:https://x/1", "mailto:", "",
])
def test_dangerous_links_are_refused(href):
    with pytest.raises(ValidationError):
        check_block(text(para("x", link(href))))


@pytest.mark.parametrize("block", [
    text({"type": "html", "content": "<script>"}),
    text({"type": "iframe", "attrs": {"src": "https://evil.example"}}),
    text({"type": "image", "attrs": {"src": "x", "onerror": "alert(1)"}}),
    text({"type": "paragraph", "attrs": {"style": "position:fixed"}}),
    text({"type": "heading", "attrs": {"level": 1}}),
    text({"type": "heading", "attrs": {"level": 2, "onclick": "alert(1)"}}),
    text({"type": "codeBlock", "attrs": {"language": "\" onload=\"alert(1)"}}),
    text(para("x", {"type": "bold", "attrs": {"class": "x"}})),
    text(para("x", {"type": "link", "attrs": {"href": "https://a.example", "onclick": "alert(1)"}})),
    text(para("x"), html="<b>"),
    {"id": str(uuid4()), "type": "html", "html": "<script>alert(1)</script>"},
    {"id": "1", "type": "video", "url": "", "title": ""},
    {"id": str(uuid4()), "type": "image", "file_id": "../../etc/passwd"},
])
def test_unknown_markup_is_refused(block):
    with pytest.raises(ValidationError):
        check_block(block)


def test_markup_in_text_stays_text():
    saved = check_block(text(para("<img src=x onerror=alert(1)>\x00\ud800"))).model_dump()
    assert saved["doc"]["content"][0]["content"][0]["text"] == "<img src=x onerror=alert(1)>"


@pytest.mark.parametrize("url, expected", [
    ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10s", ("youtube", "dQw4w9WgXcQ")),
    ("https://youtu.be/dQw4w9WgXcQ?si=abc", ("youtube", "dQw4w9WgXcQ")),
    ("https://m.youtube.com/shorts/dQw4w9WgXcQ", ("youtube", "dQw4w9WgXcQ")),
    ("https://www.youtube.com/live/dQw4w9WgXcQ", ("youtube", "dQw4w9WgXcQ")),
    ("https://vimeo.com/76979871", ("vimeo", "76979871")),
    ("https://vimeo.com/76979871/abcdef1234", ("vimeo", "76979871/abcdef1234")),
    ("https://player.vimeo.com/video/76979871?h=abcdef1234", ("vimeo", "76979871/abcdef1234")),
    ("https://evil.example/watch?v=dQw4w9WgXcQ", None), ("https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ", None),
    ("https://youtube.com@evil.example/watch?v=dQw4w9WgXcQ", None), ("javascript://youtube.com/watch?v=dQw4w9WgXcQ", None),
    ("https://www.youtube.com/watch?v=\"><script>", None), ("https://www.youtube.com/watch", None),
    ("https://www.youtube.com/playlist?list=PL123", None), ("https://vimeo.com/channels/staffpicks", None), ("просто текст", None), ("http://[", None), ("", None),
])
def test_video_only_from_known_services(url, expected):
    assert parse_video(url) == expected


def test_file_type_comes_from_content():
    assert detect("image", "x.html", PNG) == "image/png"
    assert detect("image", "x.jpg", b"\xff\xd8\xff\xe0") == "image/jpeg"
    assert detect("image", "x.webp", b"RIFF0000WEBP") == "image/webp"
    assert detect("image", "x.png", b"<svg xmlns='http://www.w3.org/2000/svg' onload='alert(1)'>") is None
    assert detect("image", "x.png", b"<html><script>") is None
    assert detect("file", "x.pdf", b"%PDF-1.7") == "application/pdf"
    assert detect("file", "x.pdf", b"<html>") is None
    assert detect("file", "x.docx", b"PK\x03\x04").endswith("wordprocessingml.document")
    assert detect("file", "x.py", b"print(1)") == "text/plain; charset=utf-8"
    assert detect("file", "x.py", b"MZ\x00\x01") is None
    assert detect("file", "x.exe", b"MZ") is None and detect("file", "x.html", b"<html>") is None


def test_slug():
    assert make_slug("Основы Python: шаг за шагом!") == "osnovy-python-shag-za-shagom"
    assert make_slug("Қазақ тілі") == "qazaq-tili"
    assert make_slug("日本") == "course"


# ---- API ----
class Teacher:
    def __init__(self, site, login="teacher", role="teacher"):  # noqa: F811
        self.site, self.headers = site, site.account(login, role)

    def __call__(self, method, path, expect=200, **kw):
        body = {"content": kw["content"]} if "content" in kw else {"content": json.dumps(kw["json"])} if "json" in kw else {}
        r = self.site.c.request(method, "/api/v1/teach" + path, headers={**self.headers, "Content-Type": "application/json"}, **body)
        assert r.status_code == expect, (method, path, r.status_code, r.text[:300])
        return r.json()

    def course(self, title="Курс"):
        return self("POST", "/courses", json={"title": title})["id"]

    def module(self, course, title="Модуль"):
        return self("POST", f"/courses/{course}/modules", json={"title": title})["id"]

    def lesson(self, module, title="Урок"):
        return self("POST", f"/modules/{module}/lessons", json={"title": title})["id"]

    def write(self, lesson, *blocks, **fields):
        revision = self("GET", f"/lessons/{lesson}")["revision"]
        return self("PATCH", f"/lessons/{lesson}", json={"revision": revision, "blocks": list(blocks), **fields})

    def ready(self, title="Курс"):
        """Курс, который можно публиковать: один модуль, один урок с текстом."""
        course = self.course(title)
        lesson = self.lesson(self.module(course))
        self.write(lesson, text(para("первая")))
        self("PATCH", f"/courses/{course}", json={"revision": 1, "summary": "Коротко"})
        return course, lesson

    def upload(self, course, name, data, kind="image", expect=200):
        made = self("POST", f"/courses/{course}/files", json={"name": name, "size": len(data), "kind": kind})
        last = None
        for n in range(made["chunks"]):
            part = data[n * made["chunk"]:(n + 1) * made["chunk"]]
            last = self("PUT", f"/files/{made['id']}/chunks/{n}", content=part, expect=expect if n == made["chunks"] - 1 else 200)
        return last.get("file") or last


def words(view):
    return view["blocks"][0]["doc"]["content"][0]["content"][0]["text"]


@needs_db
def test_only_owner_and_admin_can_touch_a_course(site):  # noqa: F811
    owner, other, student, admin = Teacher(site), Teacher(site, "other"), Teacher(site, "student", "student"), Teacher(site, "admin", "admin")
    course, lesson = owner.ready()
    module = owner("GET", f"/courses/{course}")["modules"][0]["id"]
    owner("POST", f"/courses/{course}/publish")
    file = owner("POST", f"/courses/{course}/files", json={"name": "a.png", "size": 3, "kind": "image"})["id"]
    title, order = {"title": "Чужой"}, {"modules": [{"id": module, "lessons": [lesson]}]}
    calls = [
        ("GET", f"/courses/{course}", None), ("PATCH", f"/courses/{course}", {"revision": 2, **title}), ("DELETE", f"/courses/{course}", None),
        ("POST", f"/courses/{course}/modules", title), ("PUT", f"/courses/{course}/order", order), ("GET", f"/courses/{course}/check", None),
        ("POST", f"/courses/{course}/publish", None), ("POST", f"/courses/{course}/hide", None), ("POST", f"/courses/{course}/show", None),
        ("GET", f"/courses/{course}/versions", None), ("GET", f"/courses/{course}/versions/0", None), ("GET", f"/courses/{course}/versions/1", None),
        ("GET", f"/courses/{course}/versions/0/lessons/{lesson}", None), ("GET", f"/courses/{course}/versions/1/lessons/{lesson}", None),
        ("POST", f"/courses/{course}/files", {"name": "a.png", "size": 3, "kind": "image"}),
        ("PATCH", f"/modules/{module}", title), ("DELETE", f"/modules/{module}", None), ("POST", f"/modules/{module}/restore", None),
        ("POST", f"/modules/{module}/lessons", title), ("GET", f"/lessons/{lesson}", None), ("PATCH", f"/lessons/{lesson}", {"revision": 2, **title}),
        ("DELETE", f"/lessons/{lesson}", None), ("POST", f"/lessons/{lesson}/restore", None), ("POST", f"/lessons/{lesson}/duplicate", None),
    ]
    before = owner("GET", f"/courses/{course}")
    for method, path, body in calls:
        send = {} if body is None else {"json": body}
        refused = other(method, path, expect=404, **send)
        # по ответу нельзя узнать, что курс есть
        missing = re.sub(r"[0-9a-f]{8}-[0-9a-f-]{27}", str(uuid4()), path)
        assert other(method, missing, expect=404, **send) == refused
        student(method, path, expect=403, **send)
        assert site.c.request(method, "/api/v1/teach" + path, **send).status_code == 401
    other("PUT", f"/files/{file}/chunks/0", expect=404, content=b"abc")
    student("GET", "/courses", expect=403)
    student("POST", "/courses", expect=403, json=title)
    assert owner("GET", f"/courses/{course}") == before and other("GET", "/courses")["courses"] == []
    # каждый адрес конструктора есть в списке выше
    from server.main import app
    paths = app.openapi()["paths"]
    known = {(m.upper(), re.sub(r"\{\w+\}", "*", p)) for p in paths if p.startswith("/api/v1/teach") for m in paths[p]}
    used = {(m, re.sub(r"/versions/\d", "/versions/*", re.sub(r"[0-9a-f]{8}-[0-9a-f-]{27}", "*", "/api/v1/teach" + p))) for m, p, _ in calls}
    assert known - used == {("GET", "/api/v1/teach/courses"), ("POST", "/api/v1/teach/courses"), ("PUT", "/api/v1/teach/files/*/chunks/*")}
    assert admin("GET", f"/courses/{course}")["title"] == "Курс"
    admin("PATCH", f"/lessons/{lesson}", json={"revision": 2, "title": "Правка администратора"})
    # преподаватель без роли свой курс уже не меняет
    site.sql("update users set role = 'student' where login = 'teacher'")
    owner("GET", f"/courses/{course}", expect=403)


@needs_db
def test_structure(site):  # noqa: F811
    t = Teacher(site)
    course = t.course("  Мой \n курс ")
    a, b = t.module(course, "A"), t.module(course, "B")
    a1, a2, b1 = t.lesson(a, "a1"), t.lesson(a, "a2"), t.lesson(b, "b1")

    def shape():
        return [(m["title"], [x["title"] for x in m["lessons"]]) for m in t("GET", f"/courses/{course}")["modules"]]

    assert t("GET", f"/courses/{course}")["title"] == "Мой курс"
    t("PUT", f"/courses/{course}/order", json={"modules": [{"id": b, "lessons": [a2, b1]}, {"id": a, "lessons": [a1]}]})
    assert shape() == [("B", ["a2", "b1"]), ("A", ["a1"])]
    # неполный, повторный или чужой список не принимается
    for modules in ([{"id": b, "lessons": [a2, b1]}], [{"id": b, "lessons": [a2]}, {"id": a, "lessons": [a1]}],
                    [{"id": b, "lessons": [a2, b1, b1]}, {"id": a, "lessons": [a1]}], [{"id": b, "lessons": [a2, b1]}, {"id": a, "lessons": [str(uuid4())]}]):
        t("PUT", f"/courses/{course}/order", expect=409, json={"modules": modules})
    t("DELETE", f"/lessons/{a2}")
    t("GET", f"/lessons/{a2}", expect=404)
    assert shape() == [("B", ["b1"]), ("A", ["a1"])]
    t("POST", f"/lessons/{a2}/restore")
    assert shape() == [("B", ["a2", "b1"]), ("A", ["a1"])]
    t("DELETE", f"/lessons/{a2}")
    t("DELETE", f"/modules/{b}")
    t("POST", f"/lessons/{a2}/restore", expect=409)
    assert shape() == [("A", ["a1"])]
    assert t("GET", "/courses")["courses"][0]["lessons"] == 1
    t("POST", f"/modules/{b}/restore")
    t("PATCH", f"/modules/{a}", json={"title": "Новое"})
    assert shape() == [("B", ["b1"]), ("Новое", ["a1"])]
    t.write(a1, text(para("x")))
    copy = t("POST", f"/lessons/{a1}/duplicate")
    first, second = t("GET", f"/lessons/{a1}")["blocks"][0], t("GET", f"/lessons/{copy['id']}")["blocks"][0]
    assert first["doc"] == second["doc"] and first["id"] != second["id"]
    for bad in ("", "   ", "x" * 151):
        t("POST", "/courses", expect=422, json={"title": bad})


@needs_db
def test_second_tab_does_not_overwrite(site):  # noqa: F811
    t = Teacher(site)
    course, lesson = t.ready()
    revision = t("GET", f"/lessons/{lesson}")["revision"]
    save = lambda n: site.c.patch(f"/api/v1/teach/lessons/{lesson}", headers=t.headers, json={"revision": revision, "title": f"Вкладка {n}"}).status_code  # noqa: E731
    with ThreadPoolExecutor(6) as pool:
        assert sorted(pool.map(save, range(6))) == [200] + [409] * 5
    assert words(t("GET", f"/lessons/{lesson}")) == "первая"  # правка названия не трогает текст
    now = t("GET", f"/courses/{course}")["revision"]
    t("PATCH", f"/courses/{course}", json={"revision": now, "hours": 12, "outcomes": ["Писать код", " "]})
    t("PATCH", f"/courses/{course}", expect=409, json={"revision": now, "hours": 1})
    t("PATCH", f"/courses/{course}", json={"revision": now + 1, "hours": None})
    saved = t("GET", f"/courses/{course}")
    assert saved["hours"] is None and saved["outcomes"] == ["Писать код"]
    t("PATCH", f"/courses/{course}", expect=422, json={"revision": now + 2, "title": None})


@needs_db
def test_lesson_content_is_checked_by_the_server(site):  # noqa: F811
    t = Teacher(site)
    _, lesson = t.ready()
    revision, twin = t("GET", f"/lessons/{lesson}")["revision"], text(para("x"))
    deep = para("дно")
    for n in range(400):
        if n == 10:
            t("PATCH", f"/lessons/{lesson}", json={"revision": revision, "blocks": [text(deep)]})
            t("GET", f"/lessons/{lesson}")
            revision += 1
        deep = {"type": "bulletList", "content": [{"type": "listItem", "content": [deep]}]}
    for blocks in ([text(para("x", link("javascript:alert(1)")))], [{"id": str(uuid4()), "type": "html", "html": "<script>"}], [twin, twin],
                   [text() for _ in range(101)], [text(deep)]):
        t("PATCH", f"/lessons/{lesson}", expect=422, json={"revision": revision, "blocks": blocks})
    refused = t("PATCH", f"/lessons/{lesson}", expect=422, json={"revision": revision, "title": "секрет" * 50})
    assert "секрет" not in str(refused)  # присланное не возвращается в тексте ошибки
    t("PATCH", f"/lessons/{lesson}", expect=413, json={"revision": revision, "blocks": [text(para("я" * 90_000)) for _ in range(3)]})
    t("PATCH", f"/lessons/{lesson}", json={"revision": revision, "title": "\ud800Урок\x00", "blocks": [text(para("a\x00\ud800"))]})
    assert words(t("GET", f"/lessons/{lesson}")) == "a"


@needs_db
def test_students_see_only_what_is_published(site):  # noqa: F811
    t = Teacher(site)
    course, lesson = t.ready("Основы")
    draft, live = f"/courses/{course}/versions/0", f"/courses/{course}/versions/1"
    t("GET", live, expect=404)
    done = t("POST", f"/courses/{course}/publish")
    assert (done["status"], done["version"], done["changed"]) == ("published", 1, False)
    published = t("GET", live), t("GET", f"{live}/lessons/{lesson}")

    t.write(lesson, text(para("вторая")), title="Другое имя")
    module = t("GET", f"/courses/{course}")["modules"][0]["id"]
    extra = t.lesson(module, "Новый урок")
    t("PATCH", f"/courses/{course}", json={"revision": 2, "title": "Переименован"})
    assert t("GET", f"/courses/{course}")["changed"] is True
    assert (t("GET", live), t("GET", f"{live}/lessons/{lesson}")) == published
    t("GET", f"{live}/lessons/{extra}", expect=404)
    assert t("GET", draft)["title"] == "Переименован" and words(t("GET", f"{draft}/lessons/{lesson}")) == "вторая"

    # недописанный урок не даёт опубликовать, прежняя версия остаётся
    problems = t("GET", f"/courses/{course}/check")["problems"]
    assert [(p["lesson_id"], p["text"]) for p in problems] == [(extra, "Урок пустой.")]
    t("POST", f"/courses/{course}/publish", expect=409)
    assert t("GET", f"/courses/{course}")["version"] == 1
    t("DELETE", f"/lessons/{lesson}")
    t.write(extra, text(para("третья")))
    assert t("POST", f"/courses/{course}/publish")["version"] == 2
    t("GET", f"/courses/{course}/versions/2/lessons/{lesson}", expect=404)
    assert (t("GET", live), t("GET", f"{live}/lessons/{lesson}")) == published  # старая версия не изменилась и после удаления урока
    assert [v["number"] for v in t("GET", f"/courses/{course}/versions")["versions"]] == [2, 1]
    # адрес курса — по первому названию и больше не меняется
    assert site.sql("select slug from courses") == [("osnovy",)]
    # неизменившийся урок второй раз не хранится
    t("POST", f"/courses/{course}/publish")
    assert site.sql("select count(*) from lesson_snapshots") == [(2,)]


@needs_db
def test_status_and_delete(site):  # noqa: F811
    t = Teacher(site)
    course, _ = t.ready("Основы")
    t("POST", f"/courses/{course}/hide", expect=409)
    t("POST", f"/courses/{course}/publish")
    t("DELETE", f"/courses/{course}", expect=409)
    assert t("POST", f"/courses/{course}/hide")["status"] == "hidden"
    assert t("POST", f"/courses/{course}/show")["status"] == "published"
    site.sql("update courses set status = 'removed'")
    for action in ("publish", "show", "hide"):
        t("POST", f"/courses/{course}/{action}", expect=409)
    second, _ = t.ready("Основы")
    t("POST", f"/courses/{second}/publish")
    assert len({s for s, in site.sql("select slug from courses")}) == 2
    third = t.course()
    t("DELETE", f"/courses/{third}")
    t("GET", f"/courses/{third}", expect=404)
    assert [r[0] for r in site.sql("select action from audit_log where target_id = %s order by id", course)] == [
        "course.create", "course.publish", "course.status", "course.status"]


@needs_db
def test_same_titles_published_at_once_get_different_addresses(site):  # noqa: F811
    t = Teacher(site)
    courses = [t.ready("Основы")[0] for _ in range(4)]
    with ThreadPoolExecutor(4) as pool:
        slugs = list(pool.map(lambda c: t("POST", f"/courses/{c}/publish")["slug"], courses))
    assert len(set(slugs)) == 4 and "osnovy" in slugs


@needs_db
def test_problems_before_publication(site):  # noqa: F811
    t = Teacher(site)
    course = t.course()
    texts = lambda: [p["text"] for p in t("GET", f"/courses/{course}/check")["problems"]]  # noqa: E731
    assert texts() == ["Нет короткого описания: его видно в каталоге.", "В курсе нет ни одного урока."]
    t("PATCH", f"/courses/{course}", json={"revision": 1, "summary": "Коротко"})
    module = t.module(course)
    assert texts() == ["В модуле нет уроков: добавь урок или удали модуль."]
    lesson, elsewhere = t.lesson(module), t.course("Другой")
    foreign = t.upload(elsewhere, "a.png", PNG)["id"]
    own = t.upload(course, "a.png", PNG)["id"]
    block = lambda kind, **f: {"id": str(uuid4()), "type": kind, **f}  # noqa: E731
    t.write(lesson, text(para("  ")), block("image"), block("image", file_id=foreign, alt="x"), block("image", file_id=own), block("file"),
            block("video"), block("video", url="https://evil.example/1", title="x"), block("video", url="https://youtu.be/dQw4w9WgXcQ"))
    assert texts() == [
        "Пустой текст: напиши что-нибудь или удали блок.", "Картинка не загружена.", "Картинка не загружена.", "У картинки нет описания для тех, кто её не видит.",
        "Файл не загружен.", "Нет ссылки на видео.", "Ссылка на видео не подходит. Нужен ролик с YouTube или Vimeo.", "У видео нет названия."]
    assert list(t("GET", f"/lessons/{lesson}")["files"]) == [own]  # ссылку на файл чужого курса сервер не выдаёт
    t("PATCH", f"/courses/{course}", expect=422, json={"revision": 2, "cover_file_id": foreign})
    t("PATCH", f"/courses/{course}", json={"revision": 2, "cover_file_id": own})
    assert t("GET", f"/courses/{course}")["cover"]["id"] == own


@needs_db
def test_files(site, monkeypatch):  # noqa: F811
    t = Teacher(site)
    course, lesson = t.ready()
    big = PNG + bytes(CHUNK + 5)
    image = t.upload(course, "C:\\фото\\кот.png", big)
    assert (image["name"], image["mime"], image["size"]) == ("кот.png", "image/png", len(big))
    got = site.c.get(image["url"])
    assert got.content == big and got.headers["content-type"] == "image/png" and "content-encoding" not in got.headers
    assert got.headers["x-content-type-options"] == "nosniff" and "sandbox" in got.headers["content-security-policy"]
    assert site.c.head(image["url"]).headers["content-length"] == str(len(big))
    # документ — только на скачивание
    page = t.upload(course, "заметка.txt", b"<script>alert(1)</script>", kind="file")
    got = site.c.get(page["url"])
    assert got.headers["content-disposition"].startswith("attachment") and got.headers["content-type"] == "application/octet-stream"
    # подпись: чужая, просроченная, никакая
    base, _, sign = image["url"].rpartition("&s=")
    for url in (base, base + "&s=" + "0" * 40, base + "&s=я", re.sub(r"e=\d+", "e=1", image["url"]), image["url"].replace(image["id"], page["id"])):
        assert site.c.get(url).status_code == 404
    now = files_module.time.time()
    monkeypatch.setattr(files_module.time, "time", lambda: now + 3 * 24 * 3600)
    assert site.c.get(image["url"]).status_code == 404
    monkeypatch.undo()
    # содержимое не то, что обещали: файл удаляется целиком
    count = site.sql("select count(*) from files")
    for name, data, kind in (("a.png", b"<svg onload=alert(1)>", "image"), ("a.pdf", b"<html>", "file"), ("a.zip", b"MZ", "file")):
        t.upload(course, name, data, kind=kind, expect=415)
    assert site.sql("select count(*) from files") == count
    assert site.sql("select count(*) from file_chunks c left join files f on f.id = c.file_id where f.id is null") == [(0,)]
    start = lambda expect, **f: t("POST", f"/courses/{course}/files", expect=expect, json={"name": "a.png", "size": 10, "kind": "image", **f})  # noqa: E731
    start(413, size=5 * 1024 * 1024 + 1)
    start(413, size=20 * 1024 * 1024 + 1, kind="file", name="a.pdf")
    for name in ("a.exe", "a.html", "a.svg", "a"):
        start(415, name=name, kind="file")
    made = start(200)["id"]
    for n, data, code in ((0, b"short", 422), (1, b"0" * 10, 422), (-1, b"0" * 10, 422), (0, b"0" * (CHUNK + 1), 413)):
        t("PUT", f"/files/{made}/chunks/{n}", expect=code, content=data)
    t("PUT", f"/files/{image['id']}/chunks/0", expect=409, content=big[:CHUNK])  # готовый файл не подменить


@needs_db
def test_quota_frees_forgotten_files_only(site, monkeypatch):  # noqa: F811
    monkeypatch.setenv("FILES_QUOTA_MB", "1")
    t = Teacher(site)
    course, lesson = t.ready()
    data = PNG + bytes(240_000)
    in_draft, in_version, cover, forgotten = (t.upload(course, f"{n}.png", data)["id"] for n in range(4))
    image = lambda i: {"id": str(uuid4()), "type": "image", "file_id": i, "alt": "x"}  # noqa: E731
    t.write(lesson, image(in_version))
    t("PATCH", f"/courses/{course}", json={"revision": 2, "cover_file_id": cover})
    t("POST", f"/courses/{course}/publish")
    t.write(lesson, image(in_draft))
    more = {"name": "5.png", "size": len(data), "kind": "image"}
    t("POST", f"/courses/{course}/files", expect=413, json=more)  # забытый файл слишком свежий: его могли ещё не вставить
    site.sql("update files set created_at = now() - interval '2 days'")
    t("POST", f"/courses/{course}/files", json=more)
    left = {str(i) for i, in site.sql("select id from files where status = 'ready'")}
    assert left == {in_draft, in_version, cover} and forgotten not in left
