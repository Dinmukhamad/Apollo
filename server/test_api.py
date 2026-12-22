"""Тесты API на настоящем PostgreSQL.

Запуск: TEST_DATABASE_URL=postgresql://... pytest server
База должна быть пустой учебной: таблицы очищаются перед каждым тестом.
"""
import os

import psycopg
import pytest
from psycopg.types.json import Jsonb

URL = os.environ.get("TEST_DATABASE_URL")
pytestmark = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL не задан")
INVITE = "join-me-2026"
PASSWORD = "correct horse battery"


def state(active_week=1, days=None):
    return {"version": 1, "start": "2026-10-26", "activeWeek": active_week, "theme": "light", "pauses": [],
            "days": days or {}, "reviews": {}, "scores": {}, "gates": {}, "passed": {}}


@pytest.fixture()
def anon(monkeypatch):
    """Клиент без входа, база пустая."""
    monkeypatch.setenv("DATABASE_URL", URL)
    monkeypatch.setenv("INVITE_CODE", INVITE)
    from fastapi.testclient import TestClient
    from server.main import app
    with TestClient(app) as c:
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute("truncate roadmap_state, roadmap_history, users, sessions, user_state, user_history restart identity cascade")
        yield c


def register(c, login="mee", password=PASSWORD, invite=INVITE):
    return c.post("/api/auth/register", json={"login": login, "password": password, "invite": invite})


@pytest.fixture()
def client(anon):
    """Клиент вошедшего аккаунта «mee»."""
    r = register(anon)
    assert r.status_code == 200, r.text
    anon.headers["Authorization"] = "Bearer " + r.json()["token"]
    return anon


# ---- вход и регистрация ----
def test_everything_but_login_needs_a_session(anon):
    for method, path in (("get", "/api/state"), ("get", "/api/history"), ("get", "/api/history/1"),
                         ("get", "/api/content/lessons/index.json"), ("get", "/api/auth/me"), ("post", "/api/auth/logout")):
        assert getattr(anon, method)(path).status_code == 401, path
    assert anon.put("/api/state", json={"state": state(), "base_revision": 0}).status_code == 401
    assert anon.get("/api/state", headers={"Authorization": "Bearer pbq_nope"}).status_code == 401
    assert anon.get("/health").json() == {"ok": True}
    assert anon.head("/health").status_code == 200 and anon.head("/").status_code == 200
    assert anon.get("/health/db").json() == {"ok": True, "db": True}


def test_register_needs_the_invite_code(anon, monkeypatch):
    assert register(anon, invite="wrong").status_code == 403
    monkeypatch.setenv("INVITE_CODE", "")
    r = register(anon)
    assert r.status_code == 403 and "закрыта" in r.json()["detail"]


def test_register_checks_login_and_password(anon):
    assert register(anon, login="a").status_code == 422
    assert register(anon, login="имя").status_code == 422
    assert register(anon, password="short").status_code == 422
    r = register(anon, login="  Me.Dev ")
    assert r.status_code == 200
    body = r.json()
    assert body["login"] == "me.dev" and body["token"].startswith("pbq_")
    assert len(body["recovery"]) == 23 and body["recovery"].count("-") == 3
    assert register(anon, login="me.dev").status_code == 409


def test_password_and_recovery_are_stored_as_hashes(anon):
    code = register(anon).json()["recovery"]
    with psycopg.connect(URL) as conn:
        pw, rc = conn.execute("select password_hash, recovery_hash from users").fetchone()
        tokens = [t for (t,) in conn.execute("select token_hash from sessions")]
    assert pw.startswith("scrypt$") and rc.startswith("scrypt$")
    assert PASSWORD not in pw and code not in rc
    assert all(len(t) == 64 for t in tokens)


def test_login_logout_and_me(anon):
    register(anon)
    assert anon.post("/api/auth/login", json={"login": "mee", "password": "wrong password"}).status_code == 401
    assert anon.post("/api/auth/login", json={"login": "nobody", "password": PASSWORD}).status_code == 401
    r = anon.post("/api/auth/login", json={"login": "MEE", "password": PASSWORD})
    assert r.status_code == 200
    auth = {"Authorization": "Bearer " + r.json()["token"]}
    me = anon.get("/api/auth/me", headers=auth).json()
    assert me["login"] == "mee" and me["created_at"][:4].isdigit()  # дата регистрации для карточки аккаунта
    assert anon.post("/api/auth/logout", headers=auth).status_code == 200
    assert anon.get("/api/auth/me", headers=auth).status_code == 401


def test_too_many_wrong_passwords_lock_the_account(anon):
    register(anon)
    for _ in range(8):
        assert anon.post("/api/auth/login", json={"login": "mee", "password": "wrong password"}).status_code == 401
    locked = anon.post("/api/auth/login", json={"login": "mee", "password": PASSWORD})
    assert locked.status_code == 429 and "мин" in locked.json()["detail"]
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute("update users set locked_until = now() - interval '1 second'")
    assert anon.post("/api/auth/login", json={"login": "mee", "password": PASSWORD}).status_code == 200


def test_expired_session_is_refused(client):
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute("update sessions set expires_at = now() - interval '1 second'")
    assert client.get("/api/state").status_code == 401


def test_recovery_code_resets_the_password(anon):
    first = register(anon).json()
    old_auth = {"Authorization": "Bearer " + first["token"]}
    bad = anon.post("/api/auth/recover", json={"login": "mee", "recovery": "AAAAA-AAAAA-AAAAA-AAAAA", "password": "a new long password"})
    assert bad.status_code == 401
    code = first["recovery"].lower().replace("-", " ")  # регистр и разделители не важны
    r = anon.post("/api/auth/recover", json={"login": "mee", "recovery": code, "password": "a new long password"})
    assert r.status_code == 200
    body = r.json()
    assert body["recovery"] != first["recovery"]
    assert anon.get("/api/auth/me", headers=old_auth).status_code == 401  # прежние входы закрыты
    assert anon.post("/api/auth/login", json={"login": "mee", "password": PASSWORD}).status_code == 401
    assert anon.post("/api/auth/login", json={"login": "mee", "password": "a new long password"}).status_code == 200
    # старый код восстановления больше не работает
    again = anon.post("/api/auth/recover", json={"login": "mee", "recovery": first["recovery"], "password": "x" * 12})
    assert again.status_code == 401


def test_change_password_signs_out_other_devices(client):
    other = client.post("/api/auth/login", json={"login": "mee", "password": PASSWORD}).json()["token"]
    assert client.post("/api/auth/password", json={"old": "wrong one!!", "new": "another long one"}).status_code == 401
    assert client.post("/api/auth/password", json={"old": PASSWORD, "new": "another long one"}).status_code == 200
    assert client.get("/api/auth/me").status_code == 200
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer " + other}).status_code == 401


def test_first_account_takes_the_records_from_before_login(anon):
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute("insert into roadmap_state (id, data, revision) values (1, %s, 79)",
                     (Jsonb(state(3, {"w1d1": {}})),))
        conn.execute("insert into roadmap_history (revision, data) values (78, %s), (79, %s)",
                     (Jsonb(state(2)), Jsonb(state(3, {"w1d1": {}}))))
    first = register(anon).json()
    assert first["claimed"] is True
    auth = {"Authorization": "Bearer " + first["token"]}
    body = anon.get("/api/state", headers=auth).json()
    assert body["revision"] == 79 and body["state"]["activeWeek"] == 3
    assert [h["revision"] for h in anon.get("/api/history", headers=auth).json()] == [79, 78]
    # следующее сохранение продолжает нумерацию
    assert anon.put("/api/state", headers=auth, json={"state": state(4), "base_revision": 79}).json()["revision"] == 80
    # второй аккаунт прежние записи не получает
    second = register(anon, login="friend").json()
    assert second["claimed"] is False
    other = {"Authorization": "Bearer " + second["token"]}
    assert anon.get("/api/state", headers=other).json()["revision"] == 0
    # таблицы времён до входа остаются как резервная копия
    with psycopg.connect(URL) as conn:
        assert conn.execute("select revision from roadmap_state").fetchone()[0] == 79


def test_accounts_do_not_see_each_other(anon):
    a = {"Authorization": "Bearer " + register(anon, login="alice").json()["token"]}
    b = {"Authorization": "Bearer " + register(anon, login="bob").json()["token"]}
    anon.put("/api/state", headers=a, json={"state": state(5), "base_revision": 0})
    assert anon.get("/api/state", headers=b).json()["state"] is None
    assert anon.get("/api/history", headers=b).json() == []
    assert anon.get("/api/history/1", headers=b).status_code == 404
    anon.put("/api/state", headers=b, json={"state": state(9), "base_revision": 0})
    assert anon.get("/api/state", headers=a).json()["state"]["activeWeek"] == 5


# ---- материалы курса ----
def test_content_only_for_signed_in_and_only_known_files(client):
    r = client.get("/api/content/lessons/index.json")
    assert r.status_code == 200 and "sections" in r.json()
    assert r.headers["cache-control"] == "private, no-cache"
    again = client.get("/api/content/lessons/index.json", headers={"If-None-Match": r.headers["etag"]})
    assert again.status_code == 304
    assert client.get("/api/content/content/w07.json").status_code == 200
    assert client.get("/api/content/roadmap/python.full.json").status_code == 200
    for bad in ("../server/main.py", "lessons/../../server/main.py", "lessons/x.py", "content/w7.json", "lessons/99-99.json"):
        assert client.get("/api/content/" + bad).status_code == 404, bad


def test_large_content_is_compressed(client):
    r = client.get("/api/content/roadmap/python.full.json", headers={"Accept-Encoding": "gzip"})
    assert r.status_code == 200 and r.headers.get("content-encoding") == "gzip"


# ---- записи (как раньше, теперь у каждого аккаунта свои) ----
def test_empty_account_returns_revision_zero(client):
    assert client.get("/api/state").json() == {"state": None, "revision": 0, "saved_at": None, "updated_at": None}


def test_save_and_read_back(client):
    saved = client.put("/api/state", json={"state": state(3), "base_revision": 0, "saved_at": "2026-10-27T10:00:00Z"})
    assert saved.status_code == 200 and saved.json()["revision"] == 1
    body = client.get("/api/state").json()
    assert body["revision"] == 1 and body["state"]["activeWeek"] == 3
    assert body["saved_at"].startswith("2026-10-27T10:00:00")


def test_stale_revision_is_a_conflict_with_the_current_version(client):
    client.put("/api/state", json={"state": state(2), "base_revision": 0})
    client.put("/api/state", json={"state": state(3), "base_revision": 1})
    stale = client.put("/api/state", json={"state": state(9), "base_revision": 1})
    assert stale.status_code == 409
    detail = stale.json()["detail"]
    assert detail["revision"] == 2 and detail["state"]["activeWeek"] == 3
    assert client.get("/api/state").json()["state"]["activeWeek"] == 3


def test_rejects_malformed_state(client):
    bad = state()
    del bad["days"]
    bad["version"] = 2
    res = client.put("/api/state", json={"state": bad, "base_revision": 0})
    assert res.status_code == 422
    assert "version" in res.json()["detail"] and "days" in res.json()["detail"]


def test_history_keeps_every_saved_version(client):
    for rev in range(3):
        client.put("/api/state", json={"state": state(rev + 1, {f"w1d{rev + 1}": {}}), "base_revision": rev})
    history = client.get("/api/history").json()
    assert [h["revision"] for h in history] == [3, 2, 1]
    assert [h["days"] for h in history] == [1, 1, 1]
    assert client.get("/api/history/1").json()["state"]["activeWeek"] == 1
    assert client.get("/api/history/99").status_code == 404


def test_cors_allows_the_site_to_call_the_api(anon):
    res = anon.options("/api/state", headers={"Origin": "https://python-backend-quest-zycn.onrender.com",
                                               "Access-Control-Request-Method": "PUT",
                                               "Access-Control-Request-Headers": "authorization,content-type"})
    assert res.status_code == 200
    assert res.headers["access-control-allow-origin"] == "*"


def test_too_large_body_is_rejected(client):
    huge = state(days={"w1d1": {"outcome": "x" * (3 * 1024 * 1024)}})
    assert client.put("/api/state", json={"state": huge, "base_revision": 0}).status_code == 413


def test_without_database_the_api_explains_what_is_missing(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    from fastapi.testclient import TestClient
    from server.main import app
    with TestClient(app) as c:
        res = c.post("/api/auth/login", json={"login": "mee", "password": PASSWORD})
        assert res.status_code == 503 and "DATABASE_URL" in res.json()["detail"]
        assert c.get("/health/db").status_code == 503
        assert c.get("/health").json() == {"ok": True}  # пинг сервиса в базу не ходит


def test_notes_only_saves_update_the_newest_version(client):
    base = state(1, {"w1d1": {}})
    base["notes"] = {"recall": {}, "steps": {}, "code": {}, "journal": {}}
    client.put("/api/state", json={"state": base, "base_revision": 0})
    for rev in range(1, 4):
        base["notes"]["code"]["w1d1t01"] = "print(%d)" % rev
        saved = client.put("/api/state", json={"state": base, "base_revision": rev})
        assert saved.status_code == 200 and saved.json()["revision"] == rev + 1
    assert [h["revision"] for h in client.get("/api/history").json()] == [4]
    assert client.get("/api/history/4").json()["state"]["notes"]["code"]["w1d1t01"] == "print(3)"
    base["days"]["w1d2"] = {}
    base["notes"]["code"]["w1d1t01"] = "print(4)"
    client.put("/api/state", json={"state": base, "base_revision": 4})
    assert [h["revision"] for h in client.get("/api/history").json()] == [5, 4]
    assert client.get("/api/history/4").json()["state"]["notes"]["code"]["w1d1t01"] == "print(3)"


def test_a_save_without_notes_keeps_the_stored_notes(client):
    with_notes = state(1, {"w1d1": {}})
    with_notes["notes"] = {"recall": {"w1d1": "ответ"}, "steps": {}, "code": {"w1d1t01": "x = 1"}, "journal": {}}
    client.put("/api/state", json={"state": with_notes, "base_revision": 0})
    assert client.put("/api/state", json={"state": state(1, {"w1d1": {}, "w1d2": {}}), "base_revision": 1}).status_code == 200
    current = client.get("/api/state").json()["state"]
    assert set(current["days"]) == {"w1d1", "w1d2"} and current["notes"] == with_notes["notes"]


def test_history_keeps_the_last_versions_by_count(client, monkeypatch):
    import server.main
    monkeypatch.setattr(server.main, "HISTORY_KEEP", 3)
    for rev in range(5):
        client.put("/api/state", json={"state": state(rev + 1), "base_revision": rev})
    assert [h["revision"] for h in client.get("/api/history").json()] == [5, 4, 3]


def test_history_keeps_the_last_version_of_each_day(client, monkeypatch):
    import server.main
    for rev in range(3):
        client.put("/api/state", json={"state": state(rev + 1), "base_revision": rev})
    with psycopg.connect(URL, autocommit=True) as conn:
        for rev, days_ago in ((1, 3), (2, 2), (3, 1)):
            conn.execute("update user_history set saved_at = now() - make_interval(days => %s) where revision = %s",
                         (days_ago, rev))
    monkeypatch.setattr(server.main, "HISTORY_KEEP", 2)
    for rev in range(3, 8):
        client.put("/api/state", json={"state": state(rev + 1), "base_revision": rev})
    assert [h["revision"] for h in client.get("/api/history?limit=2").json()] == [8, 7, 3, 2, 1]
    assert [h["revision"] for h in client.get("/api/history?limit=1&daily=2").json()] == [8, 3]


def test_rejects_notes_that_are_not_an_object(client):
    bad = state()
    bad["notes"] = ["x"]
    res = client.put("/api/state", json={"state": bad, "base_revision": 0})
    assert res.status_code == 422 and "notes" in res.json()["detail"]


# ---- настройки аккаунта ----
def test_prefs_start_empty_and_merge(client):
    assert client.get("/api/prefs").json() == {"prefs": {}}
    r = client.put("/api/prefs", json={"prefs": {"theme": "dark", "sound": True}})
    assert r.status_code == 200 and r.json()["prefs"] == {"theme": "dark", "sound": True}
    r = client.put("/api/prefs", json={"prefs": {"map": "list", "theme": "light"}})
    assert r.json()["prefs"] == {"theme": "light", "sound": True, "map": "list"}
    assert client.get("/api/prefs").json()["prefs"] == {"theme": "light", "sound": True, "map": "list"}


def test_prefs_keep_the_focus_circle_place(client):
    r = client.put("/api/prefs", json={"prefs": {"fab": {"side": "left", "y": 0.33333}}})
    assert r.status_code == 200 and r.json()["prefs"] == {"fab": {"side": "left", "y": 0.333}}
    r = client.put("/api/prefs", json={"prefs": {"theme": "dark"}})
    assert r.json()["prefs"] == {"fab": {"side": "left", "y": 0.333}, "theme": "dark"}
    assert client.put("/api/prefs", json={"prefs": {"fab": {"side": "up", "y": 0.5}}}).status_code == 422
    assert client.get("/api/prefs").json()["prefs"]["fab"] == {"side": "left", "y": 0.333}


def test_prefs_reject_unknown_keys_and_values(client):
    for bad in ({"theme": "blue"}, {"sound": "yes"}, {"install": 1}, {"font": "big"}, {"map": ["list"]}):
        assert client.put("/api/prefs", json={"prefs": bad}).status_code == 422, bad
    assert client.get("/api/prefs").json() == {"prefs": {}}


def test_prefs_need_a_session_and_belong_to_the_account(anon):
    assert anon.get("/api/prefs").status_code == 401
    assert anon.put("/api/prefs", json={"prefs": {"theme": "dark"}}).status_code == 401
    first = {"Authorization": "Bearer " + register(anon, login="first").json()["token"]}
    second = {"Authorization": "Bearer " + register(anon, login="second").json()["token"]}
    assert anon.put("/api/prefs", json={"prefs": {"theme": "dark"}}, headers=first).status_code == 200
    assert anon.get("/api/prefs", headers=second).json() == {"prefs": {}}
    assert anon.get("/api/prefs", headers=first).json() == {"prefs": {"theme": "dark"}}


# ---- фокус-блоки (server/focus.py) ----
def focus_block(s, **kw):
    b = {"s": s, "m": 25, "f": 0, "a": 0, "n": 0, "r": "run", "t": s, "w": 0, "ok": 0}
    b.update(kw)
    return b


def test_focus_starts_empty_and_merges_two_copies_of_a_block(client):
    from datetime import date
    assert client.get("/api/focus").json() == {"days": {}}
    day, s = date.today().isoformat(), 1_765_500_000_000
    r = client.put("/api/focus", json={"days": {day: [focus_block(s, f=300, t=s + 300_000, c={"py": 300}, k={"py": 5})]}})
    assert r.status_code == 200 and r.json()["days"][day][0]["f"] == 300
    # другая вкладка остановила блок, посчитав меньше: блок остановлен, секунды — большие, курсы — оба
    r = client.put("/api/focus", json={"days": {day: [focus_block(s, f=200, r="stop", t=s + 200_000, c={"en": 200})]}})
    got = r.json()["days"][day][0]
    assert got["r"] == "stop" and got["f"] == 300 and got["c"] == {"py": 300, "en": 200} and got["k"] == {"py": 5}
    assert client.get("/api/focus").json() == {"days": {day: [got]}}


def test_focus_needs_a_session_refuses_bad_blocks_and_belongs_to_the_account(anon):
    from datetime import date
    assert anon.get("/api/focus").status_code == 401
    first = {"Authorization": "Bearer " + register(anon, login="first").json()["token"]}
    second = {"Authorization": "Bearer " + register(anon, login="second").json()["token"]}
    day = date.today().isoformat()
    assert anon.put("/api/focus", json={"days": {day: [{"s": 1}]}}, headers=first).status_code == 422
    assert anon.put("/api/focus", json={"days": {day: [focus_block(1_765_500_000_000)]}}, headers=first).status_code == 200
    assert anon.get("/api/focus", headers=second).json() == {"days": {}}
    assert len(anon.get("/api/focus", headers=first).json()["days"][day]) == 1


# ---- чат ИИ-наставника (модель — заглушка, база — настоящая) ----
def test_tutor_chat_is_kept_in_order_trimmed_and_cleared(client, monkeypatch):
    from types import SimpleNamespace
    import server.ai_check as ai_check
    import server.tutor as tutor
    calls = []

    def create(**kw):
        calls.append(kw)
        usage = SimpleNamespace(input_tokens=1, cache_read_input_tokens=0, cache_creation_input_tokens=0, output_tokens=1)
        return SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text=f"ответ {len(calls)}")], usage=usage, model=kw["model"])

    monkeypatch.setattr(ai_check, "client", lambda: SimpleNamespace(messages=SimpleNamespace(create=create)))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-test")
    monkeypatch.setenv("AI_DAILY_LIMIT", "100000")
    monkeypatch.setattr(tutor, "KEEP", 4)
    assert client.get("/api/tutor").json() == {"messages": []}
    for k in range(3):
        r = client.post("/api/tutor", json={"text": f"вопрос {k}", "place": "Урок 9.6"})
        assert r.status_code == 200, r.text
    msgs = client.get("/api/tutor").json()["messages"]
    assert [m["text"] for m in msgs] == ["вопрос 1", "ответ 2", "вопрос 2", "ответ 3"]
    assert msgs[0]["place"] == "Урок 9.6" and msgs[0]["at"] and msgs[0]["id"] < msgs[-1]["id"]
    assert [m["role"] for m in calls[-1]["messages"]] == ["user", "assistant", "user", "assistant", "user"]
    assert client.delete("/api/tutor").json() == {"ok": True}
    assert client.get("/api/tutor").json() == {"messages": []}
