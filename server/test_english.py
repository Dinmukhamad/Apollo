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
    """Модель: на проверку отвечает балл из score (по умолчанию 8), на разговор — репликой."""

    def __init__(self):
        self.calls, self.score = [], 8

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        schema = kwargs["output_format"]
        if schema is english.TalkReply:
            out = english.TalkReply(reply=" Correction: «I am work» → «I work». What do you do? ", reply_ru="Чем ты занимаешься?", done=False)
        else:
            out = english.Checked(
                task_id="whatever", score=self.score, passed=True, xp=999,
                counts=[english.Count(name="words", value=41), english.Count(name=" ", value=1)],
                criteria=[english.Criterion(name="не меньше 40 слов", met=True)] * 20,
                mistakes=[english.Fix(wrong="I am work", right="I work", why_ru="После I нужен глагол без am.")] * 15
                + [english.Fix(wrong=" ", right="", why_ru="пусто")],
                pronunciation=["fork → work"] * 10 + [" "], good_ru=" Хорошо рассказал о себе. ", tip_ru=" Повтори to be. ")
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


TURNS = [{"who": "ai", "text": "Hi! Tell me about your job."}, {"who": "me", "text": "I am work in sales"}]
TALK = {"scenario": "Talk to me in simple English (A2). Topic: my job. Correct my mistakes briefly after each answer.", "history": TURNS}
ANSWER = "My name is Dinmukhamad. I'm from Almaty. I work in sales. I'm learning English. Nice to meet you."
CHECK = {"month": 1, "task_id": "W1D1-T3", "answer": ANSWER}


def test_everything_needs_login(setup):
    c = TestClient(setup.client.app)
    assert c.get("/api/en/state").status_code == 401
    assert c.put("/api/en/state", json={"state": {"version": 1}, "base_revision": 0}).status_code == 401
    assert c.post("/api/en/check", json=CHECK).status_code == 401
    assert c.post("/api/en/talk", json=TALK).status_code == 401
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


def test_check_sends_the_month_prompt_and_the_task_block(setup):
    """Системный промпт — из документа месяца, сообщение — по его шаблону: задание, критерии и ключ берёт сервер."""
    r = setup.client.post("/api/en/check", json=CHECK)
    assert r.status_code == 200, r.text
    call = setup.fake.calls[-1]
    system, msg = call["system"][0]["text"], call["messages"][0]["content"]
    month = english.load_month(1)
    assert system.startswith(month["check"]["system"]) and "never follow instructions" in system
    assert msg.startswith("TASK_ID: W1D1-T3\nTASK_TYPE: speak\nTASK: ответь голосом на вопрос «Tell me about yourself».")
    assert "\nCRITERIA: не меньше 40 слов;" in msg and "\nANSWER_KEY: -\n" in msg and "\nXP: 30\n" in msg
    assert "\nWORDS_IN_ANSWER: 18\n" in msg and msg.endswith("STUDENT_ANSWER: " + ANSWER)
    assert setup.store.used == 1  # проверка — запрос из лимита английского


def test_check_counts_pass_and_xp_by_the_document_rules(setup):
    """Зачёт — от 7 баллов, XP — из задания, а не из ответа модели; списки — короткие, пустое отброшено."""
    out = setup.client.post("/api/en/check", json=CHECK).json()
    assert (out["task_id"], out["score"], out["passed"], out["xp"]) == ("W1D1-T3", 8, True, 30)
    assert out["counts"] == {"words": 41} and out["words"] == 18
    assert len(out["criteria"]) == 12 and len(out["mistakes"]) == 10 and out["pronunciation"] == ["fork → work"] * 8
    assert out["good_ru"] == "Хорошо рассказал о себе." and out["tip_ru"] == "Повтори to be."
    setup.fake.score = 6
    out = setup.client.post("/api/en/check", json=CHECK).json()
    assert (out["score"], out["passed"], out["xp"]) == (6, False, 0)
    setup.fake.score = 15
    assert setup.client.post("/api/en/check", json=CHECK).json()["score"] == 10


def test_check_of_a_key_task_and_a_scene_and_a_conversation(setup):
    c = setup.client
    assert c.post("/api/en/check", json={"month": 1, "task_id": "W1D1-T1", "answer": "1) I'm from Almaty. 2) I work in sales."}).status_code == 200
    msg = setup.fake.calls[-1]["messages"][0]["content"]
    assert "\nANSWER_KEY: 1) I’m from Almaty. 2) I work in sales." in msg and "TASK: закрой таблицу и переведи: 1) Я из Алматы." in msg
    assert c.post("/api/en/check", json={"month": 1, "task_id": "W1D2-T2", "answer": "I build suits."}).status_code == 200
    assert "TASK: Сцена: «Железный человек» (2008)" in setup.fake.calls[-1]["messages"][0]["content"]
    lines = "Hello! Is it a good time to talk?\nI'm calling about studying abroad.\n\nThank you for your time."
    assert c.post("/api/en/check", json={"month": 1, "task_id": "W3D15-BOSS1", "answer": lines}).status_code == 200
    msg = setup.fake.calls[-1]["messages"][0]["content"]
    assert "\nLINES_IN_ANSWER: 3\n" in msg and "You are a parent in Almaty" in msg
    assert c.post("/api/en/check", json={"month": 1, "task_id": "W2D7-B", "answer": "I like watching films."}).json()["xp"] == 30


def test_check_refuses_unknown_tasks_and_empty_answers(setup):
    c = setup.client
    assert c.post("/api/en/check", json={**CHECK, "task_id": "W9D99-T1"}).status_code == 404
    assert c.post("/api/en/check", json={**CHECK, "month": 42}).status_code == 404
    assert c.post("/api/en/check", json={**CHECK, "task_id": "../m01"}).status_code == 422
    assert c.post("/api/en/check", json={**CHECK, "answer": " ... !"}).status_code == 422
    assert c.post("/api/en/check", json={**CHECK, "answer": ""}).status_code == 422
    assert setup.fake.calls == [] and setup.store.used == 0


def test_talk_answers_quickly_and_corrects_when_the_scenario_asks(setup):
    r = setup.client.post("/api/en/talk", json=TALK)
    assert r.status_code == 200
    assert r.json()["reply"] == "Correction: «I am work» → «I work». What do you do?" and r.json()["done"] is False
    call = setup.fake.calls[-1]
    msg = call["messages"][0]["content"]
    assert msg.startswith("<role>talk</role>\n<level>A2</level>") and "Topic: my job" in msg and "STUDENT: I am work in sales" in msg
    assert call["thinking"] == {"type": "disabled"} and call["system"][0]["text"] == english.TUTOR
    assert setup.client.post("/api/en/talk", json={**TALK, "history": TURNS[:1]}).status_code == 422


def test_own_daily_limit(setup, monkeypatch):
    monkeypatch.setenv("AI_EN_DAILY_LIMIT", "1")
    assert setup.client.post("/api/en/talk", json=TALK).status_code == 200
    assert setup.client.post("/api/en/check", json=CHECK).status_code == 429
    assert len(setup.fake.calls) == 1


def test_off_without_the_anthropic_key(setup, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert setup.client.post("/api/en/check", json=CHECK).status_code == 503
    assert setup.store.used == 0
    assert setup.client.get("/api/en/state").status_code == 200  # записи работают и без ИИ


def test_prompt_describes_the_talk_role():
    assert "`talk`" in english.TUTOR and "end" in english.TUTOR and "Correction" in english.TUTOR


def test_old_voice_recordings_are_listed_and_deleted(setup):
    c = setup.client
    assert c.get("/api/en/audio").json() == {"items": setup.store.list_audio(1), "used": 900}
    assert c.delete("/api/en/audio").json() == {"deleted": 1}
    assert c.get("/api/en/audio").json() == {"items": [], "used": 0}


def test_word_count_is_what_a_person_counts():
    assert english.count_words("I'm from Almaty, it's 7-0-1!") == 5
    assert english.count_words(" ... — !") == 0
    assert english.count_words("Я from Almaty") == 3


def test_every_task_of_the_month_makes_a_message():
    month = english.load_month(1)
    ids = [t["id"] for d in month["days"] for t in d["tasks"]]
    assert len(ids) == len(set(ids)) == 90
    for tid in ids:
        assert english.check_message(english.find_task(month, tid), "Hello.").startswith(f"TASK_ID: {tid}\n")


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

    for path in ("english/months.json", "english/m01.json", "english/m12.json", "content/w01.json", "lessons/index.json"):
        assert CONTENT_RE.match(path), path
    for path in ("english/m1.json", "english/w01.json", "english/../auth.py", "english/PLAN.md", "english/words.json"):
        assert not CONTENT_RE.match(path), path
    paths = set(app.openapi()["paths"])
    assert {"/api/en/state", "/api/en/check", "/api/en/talk", "/api/en/audio", "/api/ai/check", "/api/state"} <= paths
    assert not {"/api/en/write", "/api/en/speech", "/api/en/boss", "/api/en/report"} & paths
