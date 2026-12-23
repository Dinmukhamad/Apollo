"""Тесты курса английского без базы и без запросов в Anthropic: модель и база подменяются заглушками.

Запуск: pytest server/test_english.py
"""
from contextlib import contextmanager
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
from fastapi import FastAPI, Header, HTTPException
from fastapi.testclient import TestClient

from server import ai_check, english


class FakeMessages:
    """Модель: отвечает тем, что задано в correct и note."""

    def __init__(self):
        self.calls, self.correct, self.note = [], False, " После he глагол получает -s. "

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        out = english.Checked(correct=self.correct, note_ru=self.note)
        usage = SimpleNamespace(input_tokens=100, cache_read_input_tokens=0, cache_creation_input_tokens=0, output_tokens=20)
        return SimpleNamespace(stop_reason="end_turn", parsed_output=out, usage=usage, model=kwargs["model"])


class MemoryStore:
    def __init__(self):
        self.states, self.used, self.audio = {}, 0, {1: [{"key": "w1d1:say:0", "mime": "audio/webm", "size": 900,
                                                          "seconds": 3.0, "saved_at": "2026-12-08T00:00:00"}]}

    def load(self, user_id):
        data, rev = self.states.get(user_id, (None, 0))
        return {"state": data, "revision": rev, "updated_at": None}

    def save(self, user_id, data, base_revision):
        _, rev = self.states.get(user_id, (None, 0))
        if base_revision != rev:
            return False, self.load(user_id)
        self.states[user_id] = (data, rev + 1)
        return True, {"revision": rev + 1}

    def reserve(self, limit):
        self.used += 1
        if self.used > limit:
            raise HTTPException(429, "лимит")
        return self.used

    def list_audio(self, user_id):
        return list(self.audio.get(user_id, []))

    def delete_audio(self, user_id):
        return len(self.audio.pop(user_id, []))


@pytest.fixture()
def setup(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    for name in ("AI_EN_DAILY_LIMIT", "AI_EN_MODEL", "AI_MODEL"):
        monkeypatch.delenv(name, raising=False)
    fake = FakeMessages()
    monkeypatch.setattr(ai_check, "client", lambda: SimpleNamespace(messages=fake))

    def require_user(authorization: str | None = Header(default=None)):
        if authorization != "Bearer good":
            raise HTTPException(401, "Нужно войти.")
        return {"id": 1, "login": "tester"}

    store = MemoryStore()
    app = FastAPI()
    app.include_router(english.make_english_router(store, require_user))
    client = TestClient(app)
    client.headers["Authorization"] = "Bearer good"
    return SimpleNamespace(client=client, fake=fake, store=store)


CHECK = {"lesson": "a0.2", "index": 0, "answer": "She work in this city"}


def test_everything_needs_login(setup):
    c = TestClient(setup.client.app)
    assert c.get("/api/en/state").status_code == 401
    assert c.put("/api/en/state", json={"state": {"version": 1}, "base_revision": 0}).status_code == 401
    assert c.post("/api/en/check", json=CHECK).status_code == 401
    assert c.get("/api/en/audio").status_code == 401
    assert c.delete("/api/en/audio").status_code == 401
    assert setup.fake.calls == []


def test_state_is_saved_with_revisions_and_conflicts_are_reported(setup):
    c = setup.client
    assert c.get("/api/en/state").json() == {"state": None, "revision": 0, "updated_at": None}
    assert c.put("/api/en/state", json={"state": {"version": 1, "a": 1}, "base_revision": 0}).json() == {"revision": 1}
    stale = c.put("/api/en/state", json={"state": {"version": 1, "a": 2}, "base_revision": 0})
    assert stale.status_code == 409 and stale.json()["detail"]["state"] == {"version": 1, "a": 1}
    assert c.put("/api/en/state", json={"state": {"version": 2}, "base_revision": 1}).status_code == 422


def test_check_sends_the_phrase_of_the_course_to_a_quick_teacher(setup):
    """Фразу, образцы и правило урока берёт сервер: страница присылает только номер и ответ."""
    r = setup.client.post("/api/en/check", json=CHECK)
    assert r.status_code == 200, r.text
    assert r.json() == {"correct": False, "note_ru": "После he глагол получает -s.", "model": ai_check.MODEL_DEFAULT}
    call = setup.fake.calls[-1]
    msg = call["messages"][0]["content"]
    assert call["system"][0]["text"] == english.TEACHER and call["thinking"] == {"type": "disabled"}
    assert msg.startswith("<level>\nA0\n</level>\n<lesson>\nОн и она: глагол + s\n")
    assert "<russian>\nОна работает в этом городе.\n</russian>\n<reference>\nShe works in this city.\nShe works in this town.\n</reference>" in msg
    assert msg.endswith("<answer>\nShe work in this city\n</answer>")
    assert setup.store.used == 1  # запрос из лимита английского


def test_check_accepts_another_correct_wording(setup):
    setup.fake.correct = True
    assert setup.client.post("/api/en/check", json=CHECK).json() == {"correct": True, "note_ru": "", "model": ai_check.MODEL_DEFAULT}


def test_a_note_that_gives_the_translation_away_is_replaced(setup):
    for note in ("Правильно так: She works in this city.", "Скажи «she WORKS in this city» — с буквой s.", "   "):
        setup.fake.note = note
        assert setup.client.post("/api/en/check", json=CHECK).json()["note_ru"] == english.FALLBACK_NOTE, note
    setup.fake.note = "Глагол `live` после he получает -s."
    assert setup.client.post("/api/en/check", json=CHECK).json()["note_ru"] == "Глагол `live` после he получает -s."


def test_check_refuses_unknown_phrases_and_empty_answers(setup):
    c = setup.client
    assert c.post("/api/en/check", json={**CHECK, "lesson": "a0.99"}).status_code == 404
    assert c.post("/api/en/check", json={**CHECK, "index": 19}).status_code == 404
    assert c.post("/api/en/check", json={**CHECK, "lesson": "a0-2"}).status_code == 422  # урок прежнего видеокурса
    assert c.post("/api/en/check", json={**CHECK, "lesson": "../course"}).status_code == 422
    assert c.post("/api/en/check", json={**CHECK, "index": -1}).status_code == 422
    assert c.post("/api/en/check", json={**CHECK, "answer": " ... !"}).status_code == 422
    assert c.post("/api/en/check", json={**CHECK, "answer": ""}).status_code == 422
    assert setup.fake.calls == [] and setup.store.used == 0


def test_own_daily_limit(setup, monkeypatch):
    monkeypatch.setenv("AI_EN_DAILY_LIMIT", "1")
    assert setup.client.post("/api/en/check", json=CHECK).status_code == 200
    assert setup.client.post("/api/en/check", json=CHECK).status_code == 429
    assert len(setup.fake.calls) == 1


def test_off_without_the_anthropic_key(setup, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert setup.client.post("/api/en/check", json=CHECK).status_code == 503
    assert setup.store.used == 0
    assert setup.client.get("/api/en/state").status_code == 200  # записи работают и без ИИ


def test_old_voice_recordings_are_listed_and_deleted(setup):
    c = setup.client
    assert c.get("/api/en/audio").json() == {"items": setup.store.list_audio(1), "used": 900}
    assert c.delete("/api/en/audio").json() == {"deleted": 1}
    assert c.get("/api/en/audio").json() == {"items": [], "used": 0}


def test_word_count_is_what_a_person_counts():
    assert english.count_words("I'm from Almaty, it's 7-0-1!") == 5
    assert english.count_words(" ... — !") == 0
    assert english.count_words("Я from Almaty") == 3


def test_every_lesson_of_the_course_is_whole():
    """Собранный курс: 155 уроков, 150 с видео, в каждом правило, слова и фразы с образцом."""
    lessons = [english.find_lesson(f"{level}.{n}") for level, last in (("a0", 55), ("a1", 50), ("a2", 50)) for n in range(1, last + 1)]
    assert all(lessons) and english.find_lesson("a1.51") is None
    assert len({x["video"]["id"] for x in lessons if x["video"]}) == 150
    for x in lessons:
        assert x["rules"] and len(x["words"]) >= 5 and len(x["phrases"]) >= 8, x["id"]
        assert all(p["ru"] and p["en"] for p in x["phrases"]), x["id"]
        assert bool(x["video"]) != x["extra"], x["id"]


class FakeConn:
    """Повторяет только то, что PgStore спрашивает у базы: проверяется порядок действий, а не SQL."""

    def __init__(self):
        self.log, self.row, self.checks = [], None, 0

    def execute(self, sql, params=()):
        text = " ".join(sql.split())
        self.log.append(text)
        result, rows = None, []
        if text.startswith("select data, revision"):
            result = self.row
        elif text.startswith("insert into course_state"):
            self.row = (params[2].obj, params[3], datetime.now(timezone.utc))
        elif text.startswith("insert into ai_usage_course"):
            self.checks += 1
            result = (self.checks,)
        elif text.startswith("delete from course_audio"):
            rows = [("w1d1:say:0",), ("w0:q1",)]
        return SimpleNamespace(fetchone=lambda: result, fetchall=lambda: rows)

    @contextmanager
    def transaction(self):
        yield


def test_pg_store_creates_tables_once_and_checks_revisions():
    conn = FakeConn()

    @contextmanager
    def db():
        yield conn

    store = english.PgStore(db)
    assert store.load(1)["revision"] == 0
    assert store.save(1, {"version": 1}, 0) == (True, {"revision": 1})
    ok, snap = store.save(1, {"version": 1}, 0)
    assert ok is False and snap["revision"] == 1 and snap["state"] == {"version": 1}
    assert store.reserve(1) == 1
    with pytest.raises(HTTPException):
        store.reserve(1)
    assert store.delete_audio(1) == 2
    assert sum(s.startswith("create table") for s in conn.log) == len(english.PgStore.SCHEMA)


def test_site_api_serves_the_course_and_its_routes():
    from server.main import CONTENT_RE, app

    for path in ("english/course.json", "content/w01.json", "lessons/index.json"):
        assert CONTENT_RE.match(path), path
    for path in ("english/months.json", "english/m01.json", "english/../auth.py", "english/PLAN.md", "english/course.json.bak"):
        assert not CONTENT_RE.match(path), path
    paths = set(app.openapi()["paths"])
    assert {"/api/en/state", "/api/en/check", "/api/en/audio", "/api/ai/check", "/api/ai/hint", "/api/state"} <= paths
    assert not {"/api/en/talk", "/api/en/write", "/api/en/speech", "/api/en/boss", "/api/en/report"} & paths
