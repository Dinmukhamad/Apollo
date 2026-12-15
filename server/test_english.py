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

MISTAKE = {"said": "I student", "better": "I'm a student", "why": "Нужен глагол to be.", "kind": "to be"}


class FakeMessages:
    def __init__(self):
        self.calls = []

    def parse(self, **kwargs):
        self.calls.append(kwargs)
        schema = kwargs["output_format"]
        many = [english.Mistake(**MISTAKE)] * 10
        pairs = [english.Pair(en="Nice to meet you.", ru="Приятно познакомиться.")] * 10
        out = {
            english.TalkReply: lambda: english.TalkReply(reply=" Hi! What's your name? ", reply_ru="Привет!", done=False),
            english.Report: lambda: english.Report(summary="Цель выполнена.", mistakes=many, phrases=pairs,
                                                   words=pairs, next_step="Повтори to be."),
            english.Marked: lambda: english.Marked(praise="Понятно.", issues=[
                english.Issue(fragment="I student", kind="to be", hint="Чего не хватает между словами?"),
                english.Issue(fragment="not in the text", kind="другое", hint="выдумано")]),
            english.Finished: lambda: english.Finished(corrected="I'm a student.", natural="I'm a student.",
                                                       mistakes=many, comment="Хорошо."),
            english.BossGrade: lambda: english.BossGrade(
                speaking_task=15, speaking_fluency=-2, speaking_accuracy=7, speaking_phrases=8, writing_task=9,
                writing_accuracy=6, writing_coherence=11, mistakes=many, feedback="Нормально.", next_step="Ещё раз."),
            english.Placement: lambda: english.Placement(level="A2", strengths=["а"] * 5, weaknesses=["б"] * 6,
                                                         mistakes=many, comment="С недели 1."),
            english.PhraseCheck: lambda: english.PhraseCheck(verdict=" Почти всё понятно. ", sounds=[
                english.Sound(word="think", heard="sink", tip="Кончик языка между зубами.")] * 6 + [
                english.Sound(word=" ", heard="", tip="пусто")], focus="Скажи think пять раз."),
            english.FreeCheck: lambda: english.FreeCheck(summary="Задание выполнено.", mistakes=many,
                                                         better="I'm a student.", focus="Повтори to be."),
            english.Translation: lambda: english.Translation(ru=" Расскажи о своём проекте: *What does it do?* "),
        }[schema]()
        usage = SimpleNamespace(input_tokens=100, cache_read_input_tokens=0, cache_creation_input_tokens=0, output_tokens=20)
        return SimpleNamespace(stop_reason="end_turn", parsed_output=out, usage=usage, model=kwargs["model"])


class MemoryStore:
    def __init__(self):
        self.states, self.used = {}, 0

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

    audio = None

    def put_audio(self, user_id, key, mime, data, seconds, quota):
        self.audio = self.audio if self.audio is not None else {}
        used = sum(len(v[1]) for (u, k), v in self.audio.items() if u == user_id and k != key)
        if used + len(data) > quota:
            raise HTTPException(413, "место")
        self.audio[(user_id, key)] = (mime, data, seconds)
        return {"key": key, "mime": mime, "size": len(data), "seconds": seconds, "saved_at": "2026-12-08T00:00:00",
                "used": used + len(data), "quota": quota}

    def get_audio(self, user_id, key):
        found = (self.audio or {}).get((user_id, key))
        return (found[0], found[1]) if found else None

    def list_audio(self, user_id):
        return [{"key": k, "mime": v[0], "size": len(v[1]), "seconds": v[2], "saved_at": "2026-12-08T00:00:00"}
                for (u, k), v in (self.audio or {}).items() if u == user_id]

    def delete_audio(self, user_id, key):
        return (self.audio or {}).pop((user_id, key), None) is not None


@pytest.fixture()
def setup(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    for name in ("AI_EN_DAILY_LIMIT", "AI_EN_MODEL", "AI_MODEL", "AUDIO_EN_QUOTA_MB"):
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


TURNS = [{"who": "ai", "text": "Hi! Are you the new neighbor?"}, {"who": "me", "text": "yes I student"}]
TALK = {"level": "A1", "scenario": "You are Pete.", "goal": "Познакомиться", "history": TURNS}


def test_everything_needs_login(setup):
    c = TestClient(setup.client.app)
    assert c.get("/api/en/state").status_code == 401
    assert c.put("/api/en/state", json={"state": {"version": 1}, "base_revision": 0}).status_code == 401
    for path in ("talk", "report", "write", "boss", "placement", "speech"):
        assert c.post(f"/api/en/{path}", json={}).status_code in (401, 422)
    assert c.get("/api/en/audio").status_code == 401
    assert c.get("/api/en/audio/w1d1:say:0").status_code == 401
    assert c.put("/api/en/audio/w1d1:say:0", content=b"x" * 500, headers={"Content-Type": "audio/webm"}).status_code == 401
    assert c.delete("/api/en/audio/w1d1:say:0").status_code == 401
    assert c.post("/api/en/talk", json=TALK).status_code == 401
    assert setup.fake.calls == []


def test_state_is_saved_with_revisions_and_conflicts_are_reported(setup):
    c = setup.client
    assert c.get("/api/en/state").json() == {"state": None, "revision": 0, "updated_at": None}
    assert c.put("/api/en/state", json={"state": {"version": 1, "a": 1}, "base_revision": 0}).json() == {"revision": 1}
    stale = c.put("/api/en/state", json={"state": {"version": 1, "a": 2}, "base_revision": 0})
    assert stale.status_code == 409 and stale.json()["detail"]["state"] == {"version": 1, "a": 1}
    assert stale.json()["detail"]["revision"] == 1
    assert c.put("/api/en/state", json={"state": {"version": 2}, "base_revision": 1}).status_code == 422


def test_talk_answers_quickly_and_counts_the_request(setup):
    r = setup.client.post("/api/en/talk", json=TALK)
    assert r.status_code == 200
    assert r.json()["reply"] == "Hi! What's your name?" and r.json()["done"] is False
    call = setup.fake.calls[-1]
    assert call["thinking"] == {"type": "disabled"} and call["output_config"] == {"effort": "low"}
    assert call["model"] == ai_check.MODEL_DEFAULT
    sent = call["messages"][0]["content"]
    assert sent.startswith("<role>talk</role>") and "STUDENT: yes I student" in sent
    assert call["system"][0]["text"] == english.TUTOR
    assert setup.store.used == 1


def test_talk_needs_the_students_turn_last(setup):
    bad = {**TALK, "history": TURNS[:1]}
    assert setup.client.post("/api/en/talk", json=bad).status_code == 422
    assert setup.fake.calls == []


def test_report_keeps_lists_short(setup):
    r = setup.client.post("/api/en/report", json={"level": "A1", "history": TURNS}).json()
    assert len(r["mistakes"]) == 4 and len(r["phrases"]) == 3 and len(r["words"]) == 5
    assert "thinking" not in setup.fake.calls[-1]


def test_writing_marks_only_what_is_in_the_text(setup):
    body = {"stage": "mark", "task": "О себе", "text": "I student from Almaty."}
    r = setup.client.post("/api/en/write", json=body).json()
    assert [i["fragment"] for i in r["issues"]] == ["I student"]
    done = setup.client.post("/api/en/write", json={**body, "stage": "final", "first": body["text"]}).json()
    assert done["corrected"] == "I'm a student." and len(done["mistakes"]) == 8
    assert "<first>" in setup.fake.calls[-1]["messages"][0]["content"]


def test_fragment_is_found_despite_quotes_case_and_spaces():
    text = "I  don't know. My name Din."
    assert english.locate("don’t", text) == "don't"
    assert english.locate("i don't", text) == "I  don't"
    assert english.locate("«My name Din»", text) == "My name Din"
    assert english.locate("I am student", text) is None
    assert english.locate("  ", text) is None


def test_placement_does_not_suggest_a_level(setup):
    setup.client.post("/api/en/placement", json={"text": "My name is Din."})
    sent = setup.fake.calls[-1]["messages"][0]["content"]
    assert "<level>" not in sent and "<efset>" not in sent
    setup.client.post("/api/en/talk", json=TALK)
    assert "<level>A1</level>" in setup.fake.calls[-1]["messages"][0]["content"]


def test_boss_scores_stay_between_0_and_10(setup):
    r = setup.client.post("/api/en/boss", json={"goal": "Знакомство", "history": TURNS, "task": "О себе"}).json()
    assert r["speaking_task"] == 10 and r["speaking_fluency"] == 0 and r["writing_coherence"] == 10
    assert setup.fake.calls[-1]["output_config"] == {"effort": "medium"}


def test_placement_sends_the_efset_score(setup):
    r = setup.client.post("/api/en/placement", json={"text": "My name is Din.", "efset": 34}).json()
    assert r["level"] == "A2" and len(r["strengths"]) == 3 and len(r["weaknesses"]) == 4
    assert "<efset>\n34\n</efset>" in setup.fake.calls[-1]["messages"][0]["content"]


def test_own_daily_limit(setup, monkeypatch):
    monkeypatch.setenv("AI_EN_DAILY_LIMIT", "1")
    assert setup.client.post("/api/en/talk", json=TALK).status_code == 200
    assert setup.client.post("/api/en/talk", json=TALK).status_code == 429
    assert len(setup.fake.calls) == 1


def test_off_without_the_anthropic_key(setup, monkeypatch):
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    assert setup.client.post("/api/en/talk", json=TALK).status_code == 503
    assert setup.store.used == 0
    assert setup.client.get("/api/en/state").status_code == 200  # записи работают и без ИИ


def test_prompt_describes_every_role():
    for role in ("talk", "report", "write_mark", "write_final", "boss", "placement", "speech_phrase", "speech_free", "translate"):
        assert f"`{role}`" in english.TUTOR
    assert "<lang>en</lang>" in english.TUTOR  # режим без русского описан в общих правилах


def test_english_only_mode_is_sent_to_the_model_only_when_asked(setup):
    """Миры 4–6: с lang = en модель получает <lang>en</lang> и пишет объяснения простым английским; по умолчанию — по-русски."""
    c = setup.client
    assert c.post("/api/en/talk", json=TALK).status_code == 200
    assert "<lang>" not in setup.fake.calls[-1]["messages"][0]["content"]
    assert c.post("/api/en/talk", json={**TALK, "lang": "en"}).status_code == 200
    assert "<lang>en</lang>" in setup.fake.calls[-1]["messages"][0]["content"]
    write = {"stage": "mark", "level": "B1", "task": "Write about your weekend.", "text": "I student.", "lang": "en"}
    assert c.post("/api/en/write", json=write).status_code == 200
    assert "<lang>en</lang>" in setup.fake.calls[-1]["messages"][0]["content"]
    free = {"kind": "free", "task": "Tell me about yourself.", "heard": "I am student", "seconds": 20, "lang": "en"}
    assert c.post("/api/en/speech", json=free).status_code == 200
    assert "<lang>en</lang>" in setup.fake.calls[-1]["messages"][0]["content"]
    said_right = {"kind": "phrase", "target": "Nice to meet you.", "heard": "nice to meet you", "lang": "en"}
    assert c.post("/api/en/speech", json=said_right).json()["verdict"].startswith("The speech recognizer")
    assert c.post("/api/en/talk", json={**TALK, "lang": "de"}).status_code == 422


def test_translate_on_click(setup):
    r = setup.client.post("/api/en/translate", json={"text": "Tell me about your project: *What does it do?*"})
    assert r.status_code == 200 and r.json()["ru"] == "Расскажи о своём проекте: *What does it do?*"
    call = setup.fake.calls[-1]
    assert call["messages"][0]["content"].startswith("<role>translate</role>") and "<level>" not in call["messages"][0]["content"]
    assert call["thinking"] == {"type": "disabled"} and setup.store.used == 1  # перевод — тоже запрос из лимита английского
    assert setup.client.post("/api/en/translate", json={"text": ""}).status_code == 422


def test_voice_is_stored_listed_replaced_and_deleted(setup):
    c, sound = setup.client, b"\x1aE\xdf\xa3" + b"o" * 600
    r = c.put("/api/en/audio/w1d1:say:0?seconds=3.46", content=sound, headers={"Content-Type": "audio/webm;codecs=opus"})
    assert r.status_code == 200 and r.json()["size"] == len(sound) and r.json()["mime"] == "audio/webm"
    assert r.json()["seconds"] == 3.5
    got = c.get("/api/en/audio/w1d1:say:0")
    assert got.status_code == 200 and got.content == sound and got.headers["content-type"] == "audio/webm"
    assert got.headers["cache-control"] == "private, no-store"
    c.put("/api/en/audio/w1d1:say:0", content=sound[:300], headers={"Content-Type": "audio/mp4"})  # та же фраза заново
    listed = c.get("/api/en/audio").json()
    assert [i["key"] for i in listed["items"]] == ["w1d1:say:0"] and listed["used"] == 300
    assert listed["quota"] == english.AUDIO_QUOTA_MB_DEFAULT * 1024 * 1024
    assert c.delete("/api/en/audio/w1d1:say:0").json() == {"deleted": True}
    assert c.get("/api/en/audio/w1d1:say:0").status_code == 404
    assert c.delete("/api/en/audio/w1d1:say:0").json() == {"deleted": False}
    assert setup.fake.calls == []


def test_voice_upload_checks_name_type_size_and_space(setup, monkeypatch):
    c, sound = setup.client, b"o" * 500
    assert c.put("/api/en/audio/W1D1", content=sound, headers={"Content-Type": "audio/webm"}).status_code == 422
    assert c.put("/api/en/audio/w1d1:say:0", content=sound, headers={"Content-Type": "text/html"}).status_code == 415
    assert c.put("/api/en/audio/w1d1:say:0", content=b"o" * 50, headers={"Content-Type": "audio/webm"}).status_code == 422
    big = b"o" * (english.MAX_AUDIO_BYTES + 1)
    assert c.put("/api/en/audio/w1d1:say:0", content=big, headers={"Content-Type": "audio/webm"}).status_code == 413
    monkeypatch.setenv("AUDIO_EN_QUOTA_MB", "0")
    assert c.put("/api/en/audio/w1d1:say:0", content=sound, headers={"Content-Type": "audio/webm"}).status_code == 413


def test_compare_tolerates_how_recognition_writes_things():
    ok = english.compare("I'm Anna. Is that A-N-N-A? Call 555-8986!", "i am anna is that anna call 5558986")
    assert ok["score"] == 100 and ok["pairs"] == []
    assert [m["w"] for m in ok["marks"]] == ["I'm", "Anna", "Is", "that", "A-N-N-A", "Call", "555", "8986"]
    bad = english.compare("Thank you. I think so.", "sank you I sink so")
    assert [m["w"] for m in bad["marks"] if not m["ok"]] == ["Thank", "think"]
    assert bad["score"] == 60 and {"want": "think", "heard": "sink"} in bad["pairs"]
    assert english.compare("Am I a student?", "am I a student")["score"] == 100  # «I a» — не имя по буквам
    assert english.compare("Hello", "")["score"] == 0


def test_phrase_said_right_needs_no_model(setup):
    r = setup.client.post("/api/en/speech", json={"kind": "phrase", "target": "Nice to meet you.", "heard": "nice to meet you"})
    assert r.status_code == 200 and r.json()["score"] == 100 and r.json()["sounds"] == []
    assert setup.fake.calls == [] and setup.store.used == 0


def test_phrase_with_misheard_words_is_explained(setup):
    r = setup.client.post("/api/en/speech", json={"kind": "phrase", "target": "I think so.", "heard": "I sink so", "level": "A1"})
    data = r.json()
    assert r.status_code == 200 and data["score"] == 67 and data["verdict"] == "Почти всё понятно."
    assert len(data["sounds"]) == 4 and all(s["word"].strip() for s in data["sounds"])
    sent = setup.fake.calls[-1]["messages"][0]["content"]
    assert sent.startswith("<role>speech_phrase</role>") and '- "think" → распознано "sink"' in sent
    assert setup.store.used == 1


def test_free_answer_gets_mistakes_and_speed(setup):
    body = {"kind": "free", "task": "Tell me about yourself.", "heard": "my name is din I student " * 5, "seconds": 30}
    data = setup.client.post("/api/en/speech", json=body).json()
    assert data["words"] == 30 and data["wpm"] == 60 and len(data["mistakes"]) == 4 and data["better"] == "I'm a student."
    sent = setup.fake.calls[-1]["messages"][0]["content"]
    assert sent.startswith("<role>speech_free</role>") and "<seconds>\n30\n</seconds>" in sent
    assert setup.client.post("/api/en/speech", json={**body, "seconds": 2}).json()["wpm"] is None


def test_speech_needs_recognised_words_and_a_target(setup):
    c = setup.client
    assert c.post("/api/en/speech", json={"kind": "phrase", "target": "Hi!", "heard": " ... "}).status_code == 422
    assert c.post("/api/en/speech", json={"kind": "phrase", "target": "", "heard": "hi"}).status_code == 422
    assert c.post("/api/en/speech", json={"kind": "free", "task": " ", "heard": "hi"}).status_code == 422
    assert setup.fake.calls == []


class FakeConn:
    """Повторяет только то, что PgStore спрашивает у базы: проверяется порядок действий, а не SQL."""

    def __init__(self):
        self.log, self.row, self.checks, self.audio = [], None, 0, {}

    def execute(self, sql, params=()):
        text = " ".join(sql.split())
        self.log.append(text)
        result = None
        if text.startswith("select data, revision"):
            result = self.row
        elif text.startswith("insert into course_state"):
            self.row = (params[2].obj, params[3], datetime.now(timezone.utc))
        elif text.startswith("insert into ai_usage_course"):
            self.checks += 1
            result = (self.checks,)
        elif text.startswith("select coalesce(sum(size)"):
            result = (sum(len(v[1]) for k, v in self.audio.items() if k != params[2]),)
        elif text.startswith("insert into course_audio"):
            self.audio[params[2]] = (params[3], params[4])
            result = (datetime.now(timezone.utc),)
        elif text.startswith("select mime, data"):
            result = self.audio.get(params[2])
        elif text.startswith("delete from course_audio"):
            result = (params[2],) if self.audio.pop(params[2], None) else None
        return SimpleNamespace(fetchone=lambda: result, fetchall=lambda: [])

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
    assert sum(s.startswith("create table") for s in conn.log) == len(english.PgStore.SCHEMA)


def test_pg_store_keeps_voice_within_the_space():
    conn = FakeConn()

    @contextmanager
    def db():
        yield conn

    store = english.PgStore(db)
    assert store.put_audio(1, "w1d1:say:0", "audio/webm", b"a" * 600, 3.0, 1000)["used"] == 600
    assert store.put_audio(1, "w1d1:say:0", "audio/webm", b"b" * 900, 3.0, 1000)["used"] == 900  # замена, не прибавка
    with pytest.raises(HTTPException) as full:
        store.put_audio(1, "w1d1:say:1", "audio/webm", b"c" * 200, 1.0, 1000)
    assert full.value.status_code == 413
    assert store.get_audio(1, "w1d1:say:0") == ("audio/webm", b"b" * 900)
    assert store.delete_audio(1, "w1d1:say:0") is True and store.get_audio(1, "w1d1:say:0") is None
    assert any("pg_advisory_xact_lock" in s for s in conn.log)


def test_site_api_serves_the_course_and_its_routes():
    from server.main import CONTENT_RE, app

    for path in ("english/program.json", "english/core.json", "english/w00.json", "english/w01.json", "content/w01.json", "lessons/index.json"):
        assert CONTENT_RE.match(path), path
    for path in ("english/w1.json", "english/../auth.py", "english/PLAN.md"):
        assert not CONTENT_RE.match(path), path
    paths = set(app.openapi()["paths"])
    assert {"/api/en/state", "/api/en/talk", "/api/en/write", "/api/en/speech", "/api/en/audio", "/api/en/audio/{key}",
            "/api/ai/check", "/api/state"} <= paths
    assert CONTENT_RE.match("english/words.json")
