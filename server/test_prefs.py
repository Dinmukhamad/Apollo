"""Настройки аккаунта без базы: какие значения принимаются и как PUT сливает их в базе.

Полная проверка на настоящем PostgreSQL — в server/test_api.py (test_prefs_*).
"""
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

import server.main as m


def test_known_settings_pass_as_they_are():
    prefs = {"theme": "dark", "sound": False, "map": "list", "install": True, "fab": {"side": "left", "y": 0.42},
             "read": {"fs": 19, "ff": "serif"}}
    assert m.clean_prefs(prefs) == prefs
    assert m.clean_prefs({}) == {}


def test_the_focus_circle_place_is_kept_to_three_digits():
    assert m.clean_prefs({"fab": {"side": "right", "y": 0.123456}}) == {"fab": {"side": "right", "y": 0.123}}
    assert m.clean_prefs({"fab": {"side": "left", "y": 1}}) == {"fab": {"side": "left", "y": 1.0}}
    assert m.clean_prefs({"fab": {"side": "left", "y": 0}}) == {"fab": {"side": "left", "y": 0.0}}


@pytest.mark.parametrize("bad", [
    {"theme": "blue"}, {"sound": "yes"}, {"install": 1}, {"font": "big"}, {"map": ["list"]},
    {"fab": "left"}, {"fab": None}, {"fab": {"side": "top", "y": 0.5}}, {"fab": {"side": "left"}},
    {"fab": {"side": "left", "y": 1.5}}, {"fab": {"side": "left", "y": -0.1}}, {"fab": {"side": "left", "y": True}},
    {"fab": {"side": "left", "y": "0.5"}}, {"fab": {"side": "left", "y": float("nan")}},
    {"fab": {"side": "left", "y": 0.5, "x": 1}},
    {"read": {"fs": 13, "ff": "serif"}}, {"read": {"fs": 31, "ff": "sans"}}, {"read": {"fs": 18.5, "ff": "sans"}},
    {"read": {"fs": 18, "ff": "mono"}}, {"read": {"fs": 18}}, {"read": {"fs": True, "ff": "sans"}}, {"read": "big"},
])
def test_unknown_settings_and_values_are_refused(bad):
    with pytest.raises(HTTPException) as e:
        m.clean_prefs(bad)
    assert e.value.status_code == 422


class FakeConn:
    """Запоминает запросы; на любой запрос отвечает строкой row."""

    def __init__(self, row):
        self.row, self.calls = row, []

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, sql, params=()):
        self.calls.append((sql, params))
        row = self.row

        class Result:
            def fetchone(self):
                return row

        return Result()


@pytest.fixture()
def api(monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    m.app.dependency_overrides[m.require_user] = lambda: {"id": 7, "login": "me", "legacy": True}
    try:
        with TestClient(m.app) as c:
            yield c
    finally:
        m.app.dependency_overrides.clear()


def test_put_merges_only_the_sent_settings(api, monkeypatch):
    conn = FakeConn(({"theme": "dark", "map": "list"},))
    monkeypatch.setattr(m, "db", lambda: conn)
    r = api.put("/api/prefs", json={"prefs": {"theme": "dark"}})
    assert r.status_code == 200 and r.json() == {"prefs": {"theme": "dark", "map": "list"}}
    sql, params = conn.calls[-1]
    assert "on conflict (user_id) do update set data = user_prefs.data || excluded.data" in sql
    assert params[0] == 7 and params[1].obj == {"theme": "dark"}


def test_get_returns_empty_settings_for_a_new_account(api, monkeypatch):
    monkeypatch.setattr(m, "db", lambda: FakeConn(None))
    assert api.get("/api/prefs").json() == {"prefs": {}}


def test_bad_put_does_not_touch_the_database(api, monkeypatch):
    conn = FakeConn(None)
    monkeypatch.setattr(m, "db", lambda: conn)
    assert api.put("/api/prefs", json={"prefs": {"theme": "blue"}}).status_code == 422
    assert conn.calls == []
