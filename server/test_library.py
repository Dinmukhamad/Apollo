"""Тесты библиотеки на настоящем PostgreSQL.

Запуск: TEST_DATABASE_URL=postgresql://... pytest server/test_library.py
База должна быть пустой учебной: таблицы очищаются перед каждым тестом.
Разбор заголовка Range проверяется и без базы.
"""
import os
import time
from urllib.parse import parse_qs, urlparse

import psycopg
import pytest

from server.library import CHUNK, chunk_count, chunk_length, parse_range

URL = os.environ.get("TEST_DATABASE_URL")
needs_db = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL не задан")
INVITE = "join-me-2026"
PASSWORD = "correct horse battery"


# ---- без базы ----
def test_parse_range():
    assert parse_range(None, 100) is None
    assert parse_range("bytes=0-", 100) == (0, 99)
    assert parse_range("bytes=0-1", 100) == (0, 1)
    assert parse_range("bytes=10-500", 100) == (10, 99)
    assert parse_range("bytes=-10", 100) == (90, 99)
    assert parse_range("bytes=-500", 100) == (0, 99)
    assert parse_range("bytes=100-", 100) is False
    assert parse_range("bytes=5-2", 100) is False
    assert parse_range("bytes=-0", 100) is False
    assert parse_range("bytes=0-1,5-6", 100) is None  # несколько диапазонов — файл целиком
    assert parse_range("items=0-1", 100) is None


def test_chunks():
    assert chunk_count(1) == 1 and chunk_count(CHUNK) == 1 and chunk_count(CHUNK + 1) == 2
    assert chunk_length(CHUNK + 5, 0) == CHUNK and chunk_length(CHUNK + 5, 1) == 5
    assert chunk_length(10, 0) == 10


# ---- с базой ----
@pytest.fixture()
def anon(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", URL)
    monkeypatch.setenv("INVITE_CODE", INVITE)
    monkeypatch.setenv("LIBRARY_QUOTA_MB", "8")
    from fastapi.testclient import TestClient
    from server.main import app
    with TestClient(app) as c:
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute("truncate users, sessions restart identity cascade")
        yield c


def login(c, name):
    r = c.post("/api/auth/register", json={"login": name, "password": PASSWORD, "invite": INVITE})
    assert r.status_code == 200, r.text
    return {"Authorization": "Bearer " + r.json()["token"]}


@pytest.fixture()
def me(anon):
    return login(anon, "reader")


def blob(size, seed=1):
    return bytes((i * 7 + seed) % 256 for i in range(size))


def add(c, h, kind="audio", files=None, **kw):
    body = {"kind": kind, "title": kw.get("title", "Книга"), "author": kw.get("author", ""),
            "course": kw.get("course"),
            "files": files if files is not None else [{"name": "01.mp3", "mime": "audio/mpeg", "size": 10}]}
    return c.post("/api/library", json=body, headers=h)


def upload(c, h, file, data):
    for n in range(file["chunks"]):
        part = data[n * CHUNK:(n + 1) * CHUNK]
        r = c.put(f"/api/library/files/{file['id']}/chunks/{n}", content=part, headers=h)
        assert r.status_code == 200, r.text
    return r.json()


def media(c, h, file_id, **headers):
    link = c.get(f"/api/library/files/{file_id}/link", headers=h)
    assert link.status_code == 200, link.text
    return link.json(), c.get(link.json()["url"], headers=headers)


@needs_db
def test_library_needs_a_session(anon):
    assert anon.get("/api/library").status_code == 401
    assert add(anon, {}).status_code == 401
    assert anon.put("/api/library/files/1/chunks/0", content=b"x").status_code == 401
    assert anon.get("/api/library/files/1/link").status_code == 401


@needs_db
def test_audiobook_upload_by_parts_and_listen_with_range(anon, me):
    one, two = blob(CHUNK * 2 + 123), blob(3000, seed=5)
    r = add(anon, me, title="  Мастер   и Маргарита ", author="Булгаков", course="english", files=[
        {"name": "01.mp3", "mime": "audio/mpeg", "size": len(one), "seconds": 61.5},
        {"name": "02.mp3", "mime": "audio/mpeg", "size": len(two), "seconds": 3},
    ])
    assert r.status_code == 200, r.text
    body = r.json()
    item = body["item"]
    assert item["title"] == "Мастер и Маргарита" and item["course"] == "english" and not item["complete"]
    assert [f["chunks"] for f in item["files"]] == [3, 1] and item["seconds"] == 64.5
    assert body["used"] == len(one) + len(two) and body["quota"] == 8 * 1048576

    f1, f2 = item["files"]
    # ссылка на недогруженный файл не выдаётся, а сервер говорит, каких частей нет
    assert anon.get(f"/api/library/files/{f1['id']}/link", headers=me).status_code == 409
    upload(anon, me, {**f1, "chunks": 1}, one)  # только часть 0
    assert anon.get(f"/api/library/files/{f1['id']}", headers=me).json()["missing"] == [1, 2]
    # часть не того размера — отказ
    assert anon.put(f"/api/library/files/{f1['id']}/chunks/1", content=b"short", headers=me).status_code == 422
    assert anon.put(f"/api/library/files/{f1['id']}/chunks/3", content=b"x", headers=me).status_code == 422
    done = upload(anon, me, f1, one)
    assert done == {"id": f1["id"], "received": 3, "chunks": 3, "complete": True}
    upload(anon, me, f2, two)
    listed = anon.get("/api/library", headers=me).json()
    assert listed["items"][0]["complete"] and listed["used"] == len(one) + len(two)

    link, r = media(anon, me, f1["id"])
    assert r.status_code == 200 and r.content == one and r.headers["accept-ranges"] == "bytes"
    assert r.headers["content-type"] == "audio/mpeg" and "content-encoding" not in r.headers
    assert link["size"] == len(one) and link["url"].startswith(f"/api/library/media/{f1['id']}?")
    # Range — через границу частей, открытый, последние байты, вне файла
    _, r = media(anon, me, f1["id"], Range=f"bytes={CHUNK - 10}-{CHUNK + 9}", **{"Accept-Encoding": "gzip"})
    assert r.status_code == 206 and r.content == one[CHUNK - 10:CHUNK + 10]
    assert r.headers["content-range"] == f"bytes {CHUNK - 10}-{CHUNK + 9}/{len(one)}"
    assert r.headers["content-length"] == "20" and "content-encoding" not in r.headers
    _, r = media(anon, me, f1["id"], Range="bytes=0-1")
    assert r.status_code == 206 and r.content == one[:2]
    _, r = media(anon, me, f1["id"], Range=f"bytes={CHUNK * 2}-")
    assert r.status_code == 206 and r.content == one[CHUNK * 2:]
    _, r = media(anon, me, f1["id"], Range="bytes=-5")
    assert r.content == one[-5:]
    _, r = media(anon, me, f1["id"], Range=f"bytes={len(one)}-")
    assert r.status_code == 416 and r.headers["content-range"] == f"bytes */{len(one)}"
    head = anon.head(link["url"])
    assert head.status_code == 200 and head.headers["content-length"] == str(len(one)) and not head.content
    assert "attachment" in anon.get(link["url"] + "&dl=1").headers["content-disposition"]


@needs_db
def test_media_link_is_signed_and_expires(anon, me):
    item = add(anon, me).json()["item"]
    f = item["files"][0]
    upload(anon, me, f, blob(10))
    link, r = media(anon, me, f["id"])
    assert r.status_code == 200
    q = {k: v[0] for k, v in parse_qs(urlparse(link["url"]).query).items()}
    base = f"/api/library/media/{f['id']}"
    assert anon.get(base, params={**q, "s": "0" * 40}).status_code == 403
    assert anon.get(base, params={**q, "u": str(int(q["u"]) + 1)}).status_code == 403
    assert anon.get(base, params={**q, "e": str(int(q["e"]) + 3600)}).status_code == 403
    assert anon.get(base, params={**q, "e": str(int(time.time()) - 1)}).status_code == 403
    assert anon.get(base).status_code == 403
    # ссылка стабильна в течение часа: браузер берёт уже скачанное из кэша
    assert media(anon, me, f["id"])[0]["url"] == link["url"]


@needs_db
def test_each_account_sees_only_its_books(anon, me):
    item = add(anon, me).json()["item"]
    f = item["files"][0]
    upload(anon, me, f, blob(10))
    other = login(anon, "friend")
    assert anon.get("/api/library", headers=other).json()["items"] == []
    assert anon.get(f"/api/library/files/{f['id']}/link", headers=other).status_code == 404
    assert anon.put(f"/api/library/files/{f['id']}/chunks/0", content=blob(10), headers=other).status_code == 404
    assert anon.put(f"/api/library/{item['id']}", json={"title": "Моё"}, headers=other).status_code == 404
    assert anon.delete(f"/api/library/{item['id']}", headers=other).json()["deleted"] is False
    assert anon.put(f"/api/library/{item['id']}/state", json={"state": {"at": 1}}, headers=other).status_code == 404
    assert len(anon.get("/api/library", headers=me).json()["items"]) == 1


@needs_db
def test_quota_is_taken_when_a_book_is_added_and_freed_when_deleted(anon, me):
    big = {"name": "big.mp3", "mime": "audio/mpeg", "size": 6 * 1048576}
    first = add(anon, me, files=[big])
    assert first.status_code == 200
    r = add(anon, me, files=[big])
    assert r.status_code == 413 and "свободно 2 МБ из 8 МБ" in r.json()["detail"]
    gone = anon.delete(f"/api/library/{first.json()['item']['id']}", headers=me).json()
    assert gone == {"deleted": True, "used": 0, "quota": 8 * 1048576}
    assert add(anon, me, files=[big]).status_code == 200


@needs_db
def test_kinds_and_formats_are_checked(anon, me):
    pdf = {"name": "a.pdf", "mime": "application/pdf", "size": 10}
    assert add(anon, me, kind="book", files=[pdf]).status_code == 200
    for mime in ("application/epub+zip", "application/x-fictionbook+xml", "text/plain"):
        assert add(anon, me, kind="book", files=[{**pdf, "mime": mime}]).status_code == 200, mime
    assert add(anon, me, kind="book", files=[pdf, pdf]).status_code == 422
    assert add(anon, me, kind="book", files=[{**pdf, "mime": "application/zip"}]).status_code == 415
    assert add(anon, me, kind="audio", files=[pdf]).status_code == 415
    assert add(anon, me, kind="video").status_code == 422
    assert add(anon, me, course="rust").status_code == 422
    assert add(anon, me, title="   ").status_code == 422
    assert add(anon, me, files=[]).status_code == 422


@needs_db
def test_edit_title_author_and_course(anon, me):
    item = add(anon, me, course="python").json()["item"]
    r = anon.put(f"/api/library/{item['id']}", json={"title": " Новое ", "author": "Автор"}, headers=me)
    assert r.status_code == 200 and r.json()["title"] == "Новое" and r.json()["course"] == "python"
    r = anon.put(f"/api/library/{item['id']}", json={"course": ""}, headers=me)
    assert r.json()["course"] is None and r.json()["author"] == "Автор"
    assert anon.put(f"/api/library/{item['id']}", json={"course": "go"}, headers=me).status_code == 422
    assert anon.put("/api/library/999999", json={"title": "x"}, headers=me).status_code == 404


@needs_db
def test_reading_place_keeps_the_newest_edit(anon, me):
    item = add(anon, me).json()["item"]
    url = f"/api/library/{item['id']}/state"
    r = anon.put(url, json={"state": {"at": 200, "track": 1, "time": 30.5, "marks": [{"track": 0, "time": 3}]}},
                 headers=me)
    assert r.json() == {"state": {"at": 200, "track": 1, "time": 30.5, "marks": [{"track": 0, "time": 3}]},
                        "saved": True}
    stale = anon.put(url, json={"state": {"at": 100, "track": 0, "time": 1}}, headers=me).json()
    assert stale["saved"] is False and stale["state"]["track"] == 1
    assert anon.put(url, json={"state": {"track": 0}}, headers=me).status_code == 422
    assert anon.put(url, json={"state": {"at": 300, "x": "y" * 70000}}, headers=me).status_code == 413
    assert anon.get("/api/library", headers=me).json()["items"][0]["state"]["time"] == 30.5


@needs_db
def test_abandoned_uploads_are_removed_after_a_week(anon, me):
    done = add(anon, me, title="Готовая").json()["item"]
    upload(anon, me, done["files"][0], blob(10))
    add(anon, me, title="Брошенная")
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute("update library_items set created_at = now() - interval '8 days'")
    listed = anon.get("/api/library", headers=me).json()
    assert [i["title"] for i in listed["items"]] == ["Готовая"] and listed["used"] == 10
