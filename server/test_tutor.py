"""Чат ИИ-наставника без базы и без запросов в Anthropic: база — заглушка в памяти, модель — заглушка.

Запуск: pytest server/test_tutor.py
"""
from contextlib import contextmanager
from datetime import datetime, timezone
from types import SimpleNamespace

import anthropic
import httpx
import pytest
from fastapi import FastAPI, Header, HTTPException
from fastapi.testclient import TestClient

from server import ai_check, tutor

AT = datetime(2026, 12, 14, 10, 0, tzinfo=timezone.utc)


class Db:
    """Таблица tutor_messages в памяти: понимает ровно те запросы, что пишет server/tutor.py."""

    def __init__(self):
        self.rows, self.next = [], 1  # [id, user_id, role, text, place, at]

    def __call__(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    @contextmanager
    def transaction(self):
        yield

    def execute(self, sql, params=()):
        out = []
        if sql.startswith("select id, role, text, place, created_at"):
            uid, limit = params
            mine = sorted((r for r in self.rows if r[1] == uid), key=lambda r: -r[0])[:limit]
            out = [(r[0], r[2], r[3], r[4], r[5]) for r in mine]
        elif sql.startswith("select role, text, place"):
            uid, limit = params
            mine = sorted((r for r in self.rows if r[1] == uid), key=lambda r: -r[0])[:limit]
            out = [(r[2], r[3], r[4]) for r in mine]
        elif sql.startswith("insert into tutor_messages"):
            uid, text, place = params
            role = "user" if "'user'" in sql else "assistant"
            row = [self.next, uid, role, text, place, AT]
            self.rows.append(row); self.next += 1
            out = [(row[0], role, text, place, AT)]
        elif sql.startswith("delete from tutor_messages where user_id = %s and id not in"):
            uid, _, keep = params
            ids = {r[0] for r in sorted((r for r in self.rows if r[1] == uid), key=lambda r: -r[0])[:keep]}
            self.rows = [r for r in self.rows if r[1] != uid or r[0] in ids]
        elif sql.startswith("delete from tutor_messages where user_id = %s"):
            self.rows = [r for r in self.rows if r[1] != params[0]]
        else:
            raise AssertionError(sql)
        return SimpleNamespace(fetchall=lambda: out, fetchone=lambda: out[0] if out else None)


class FakeMessages:
    def __init__(self):
        self.calls, self.reply, self.stop_reason, self.error = [], "Срез `s[a:b]` не включает `b`.", "end_turn", None

    def create(self, **kwargs):
        self.calls.append(kwargs)
        if self.error:
            raise self.error
        usage = SimpleNamespace(input_tokens=500, cache_read_input_tokens=3000, cache_creation_input_tokens=0, output_tokens=120)
        content = [SimpleNamespace(type="text", text=self.reply)] if self.reply else []
        return SimpleNamespace(stop_reason=self.stop_reason, content=content, usage=usage, model=kwargs["model"])


@pytest.fixture()
def setup(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    for k in ("AI_DAILY_LIMIT", "AI_MODEL", "AI_TUTOR_MODEL"):
        monkeypatch.delenv(k, raising=False)
    fake, db, used = FakeMessages(), Db(), []
    monkeypatch.setattr(ai_check, "client", lambda: SimpleNamespace(messages=fake))

    def reserve(limit):
        used.append(limit)
        if len(used) > limit:
            raise HTTPException(429, "лимит")
        return len(used)

    def require_user(authorization: str | None = Header(default=None)):
        who = {"Bearer me": 1, "Bearer other": 2}.get(authorization)
        if not who:
            raise HTTPException(401, "Нужно войти.")
        return {"id": who, "login": f"u{who}", "token": authorization}

    app = FastAPI()
    app.include_router(tutor.make_tutor_router(db, reserve, require_user))
    return TestClient(app), fake, db, used


ME = {"Authorization": "Bearer me"}
ASK = {"text": "почему тут {}?", "course": "py", "place": "Урок 9.6 «Форматирование строк» · шаг 2 из 12",
       "page": "Что покажет приведённый ниже код?\nprint('{}'.format(1))", "work": "Выбрано: 1"}


def test_answer_is_saved_with_the_question_and_returned(setup):
    c, fake, db, used = setup
    r = c.post("/api/tutor", json=ASK, headers=ME)
    assert r.status_code == 200, r.text
    q, a = r.json()["messages"]
    assert (q["role"], q["text"], q["place"]) == ("user", "почему тут {}?", ASK["place"])
    assert (a["role"], a["text"]) == ("assistant", "Срез `s[a:b]` не включает `b`.") and a["at"] == AT.isoformat()
    assert r.json()["today"] == {"used": 1, "limit": 150} and used == [150]
    call = fake.calls[0]
    assert call["model"] == "claude-haiku-5-5" and call["system"][0]["text"] == ai_check.MENTOR
    assert call["system"][0]["cache_control"] == {"type": "ephemeral"}
    msg = call["messages"][-1]["content"]
    assert msg.startswith("<role>tutor</role>\n<course>py</course>") and f"<place>{ASK['place']}</place>" in msg
    assert "<page>\nЧто покажет" in msg and "<work>\nВыбрано: 1\n</work>" in msg and msg.endswith("<question>\nпочему тут {}?\n</question>")
    assert "<lang>" not in msg and len(call["messages"]) == 1
    assert c.get("/api/tutor", headers=ME).json()["messages"] == r.json()["messages"]


def test_the_chat_goes_on_with_the_earlier_messages_and_places(setup):
    c, fake, db, used = setup
    c.post("/api/tutor", json=ASK, headers=ME)
    fake.reply = "Да, `format` подставляет по порядку."
    c.post("/api/tutor", json={**ASK, "text": "а если два {}?", "place": "Урок 9.6 · шаг 3"}, headers=ME)
    msgs = fake.calls[-1]["messages"]
    assert [m["role"] for m in msgs] == ["user", "assistant", "user"]
    assert msgs[0]["content"] == f"[{ASK['place']}] почему тут {{}}?"
    assert msgs[1]["content"] == [{"type": "text", "text": "Срез `s[a:b]` не включает `b`.", "cache_control": {"type": "ephemeral"}}]
    assert "<place>Урок 9.6 · шаг 3</place>" in msgs[2]["content"]
    assert [m["text"] for m in c.get("/api/tutor", headers=ME).json()["messages"]] == [
        "почему тут {}?", "Срез `s[a:b]` не включает `b`.", "а если два {}?", "Да, `format` подставляет по порядку."]


def test_english_only_mode_and_course_reach_the_model(setup):
    c, fake, db, used = setup
    c.post("/api/tutor", json={"text": "What is Present Perfect?", "course": "en", "lang": "en", "place": "Неделя 12 · день 2"}, headers=ME)
    msg = fake.calls[0]["messages"][-1]["content"]
    assert "<course>en</course>\n<lang>en</lang>" in msg and "<page>" not in msg and "<work>" not in msg


def test_failed_answer_saves_nothing_but_counts_toward_the_limit(setup):
    c, fake, db, used = setup
    fake.error = anthropic.APIConnectionError(request=httpx.Request("POST", "https://api.anthropic.com/v1/messages"))
    r = c.post("/api/tutor", json=ASK, headers=ME)
    assert r.status_code == 502 and "Нет связи с Anthropic" in r.json()["detail"]
    assert db.rows == [] and used == [150]
    fake.error, fake.reply = None, ""
    assert c.post("/api/tutor", json=ASK, headers=ME).status_code == 502 and db.rows == []


def test_refusal_and_cut_answers(setup):
    c, fake, db, used = setup
    fake.stop_reason = "refusal"
    assert c.post("/api/tutor", json=ASK, headers=ME).status_code == 422 and db.rows == []
    fake.stop_reason = "max_tokens"
    r = c.post("/api/tutor", json=ASK, headers=ME)
    assert r.status_code == 200 and "ответ оборвался" in r.json()["messages"][1]["text"]


def test_limit_and_login_and_key(setup, monkeypatch):
    c, fake, db, used = setup
    assert c.post("/api/tutor", json=ASK).status_code == 401 and fake.calls == [] and used == []
    monkeypatch.setenv("AI_DAILY_LIMIT", "1")
    assert c.post("/api/tutor", json=ASK, headers=ME).status_code == 200
    assert c.post("/api/tutor", json=ASK, headers=ME).status_code == 429 and len(fake.calls) == 1
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert c.post("/api/tutor", json=ASK, headers=ME).status_code == 503 and len(fake.calls) == 1


@pytest.mark.parametrize("bad", [{**ASK, "text": ""}, {**ASK, "text": "x" * 4001}, {**ASK, "course": "de"}, {**ASK, "page": "x" * 8001}])
def test_bad_requests_are_refused_before_the_model(setup, bad):
    c, fake, db, used = setup
    assert c.post("/api/tutor", json=bad, headers=ME).status_code == 422 and fake.calls == [] and used == []


def test_model_from_the_environment(setup, monkeypatch):
    c, fake, db, used = setup
    monkeypatch.setenv("AI_MODEL", "claude-sonnet-5-5")
    c.post("/api/tutor", json=ASK, headers=ME)
    monkeypatch.setenv("AI_TUTOR_MODEL", "claude-opus-5-5")
    c.post("/api/tutor", json=ASK, headers=ME)
    assert [x["model"] for x in fake.calls] == ["claude-sonnet-5-5", "claude-opus-5-5"]


def test_each_account_has_its_own_chat_and_clearing_it(setup):
    c, fake, db, used = setup
    c.post("/api/tutor", json=ASK, headers=ME)
    c.post("/api/tutor", json={**ASK, "text": "чужой вопрос"}, headers={"Authorization": "Bearer other"})
    assert len(fake.calls[-1]["messages"]) == 1  # чужая переписка модели не видна
    assert [m["text"] for m in c.get("/api/tutor", headers=ME).json()["messages"]][0] == "почему тут {}?"
    assert c.delete("/api/tutor", headers=ME).json() == {"ok": True}
    assert c.get("/api/tutor", headers=ME).json()["messages"] == []
    assert len(c.get("/api/tutor", headers={"Authorization": "Bearer other"}).json()["messages"]) == 2


def test_old_messages_are_trimmed_and_the_model_sees_only_the_last(setup, monkeypatch):
    c, fake, db, used = setup
    monkeypatch.setattr(tutor, "KEEP", 6)
    for k in range(5):
        c.post("/api/tutor", json={**ASK, "text": f"вопрос {k}"}, headers=ME)
    texts = [m["text"] for m in c.get("/api/tutor", headers=ME).json()["messages"]]
    assert len(texts) == 6 and texts[0] == "вопрос 2"
    assert len(fake.calls[-1]["messages"]) == 7  # 3 пары до него и сам вопрос (KEEP — после ответа)


def test_history_always_alternates_and_ends_with_the_mentor():
    rows = [("assistant", "лишний ответ", ""), ("user", "а", "Урок 1"), ("user", "б", ""), ("assistant", "в", ""), ("user", "г", "")]
    out = tutor.history_messages(rows)
    assert [m["role"] for m in out] == ["user", "assistant"]
    assert out[0]["content"] == "[Урок 1] а\n\nб" and out[1]["content"][0]["text"] == "в"
    assert tutor.history_messages([]) == [] and tutor.history_messages([("user", "а", "")]) == []
