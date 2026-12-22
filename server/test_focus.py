"""Фокус-блоки без базы: какие блоки принимаются и как объединяются две копии (так же, как в public/focus.js).

Проверка на настоящем PostgreSQL — в server/test_api.py (test_focus_*).
"""
from contextlib import contextmanager
from datetime import date

import pytest
from fastapi.testclient import TestClient

import server.focus as f
import server.main as m

S = 1_765_500_000_000  # начало блока, мс


def blk(**kw):
    b = {"s": S, "m": 25, "f": 0, "a": 0, "n": 0, "r": "run", "t": S, "w": 0, "ok": 0}
    b.update(kw)
    return b


# ---- проверка блока ----
def test_a_block_from_the_site_passes_with_its_fractions():
    raw = blk(f=612.37, a=41, n=1, t=S + 653_000, c={"py": 512.37, "en": 100}, k={"py": 8, "en": 1})
    assert f.clean_block(raw) == raw


def test_missing_fields_get_defaults_and_studied_time_never_exceeds_the_block():
    assert f.clean_block({"s": S, "m": 25, "r": "done", "f": 1500.0000001}) == blk(r="done", f=1500)


@pytest.mark.parametrize("bad", [
    None, [], {"m": 25, "r": "run"}, blk(s=True), blk(s=-1), blk(m=0), blk(m=181), blk(m=2.5), blk(r="paused"),
    blk(f=-1), blk(f=1502), blk(a="10"), blk(n=float("nan")), blk(t=float("inf")), blk(c={"python": 3}),
    blk(c={"py": -1}), blk(k=[1]), blk(ok=True),
])
def test_bad_blocks_are_refused(bad):
    with pytest.raises(ValueError):
        f.clean_block(bad)


def test_bad_days_are_refused_whole():
    for raw in ([], {"2026-13-01": []}, {"12.12.2026": []}, {"2026-12-12": {}}, {"2026-12-12": [blk(r="x")]},
                {"2026-12-12": [blk(s=S + i) for i in range(f.MAX_BLOCKS + 1)]},
                {f"2026-{1 + i // 28:02d}-{1 + i % 28:02d}": [] for i in range(f.MAX_DAYS + 1)}):
        with pytest.raises(ValueError):
            f.clean_days(raw)


# ---- объединение двух копий ----
def test_a_finished_block_stays_finished():
    run = blk(f=900, t=S + 999_000)          # копия, где блок ещё идёт, но с более поздним временем
    stop = blk(f=600, r="stop", t=S + 700_000)
    for a, b in ((run, stop), (stop, run)):
        out = f.merge_block(a, b)
        assert out["r"] == "stop" and out["f"] == 900 and out["t"] == S + 999_000


def test_of_two_running_copies_the_later_one_wins_and_numbers_take_the_larger():
    left = blk(f=300, a=40, n=1, t=S + 400_000, w=S + 400_000, c={"py": 300}, k={"py": 5})
    came = blk(f=290, a=10, n=0, t=S + 420_000, w=0, ok=0, c={"py": 250, "en": 40}, k={"en": 0})
    out = f.merge_block(left, came)
    assert out["w"] == 0 and out["t"] == S + 420_000
    assert (out["f"], out["a"], out["n"]) == (300, 40, 1)
    assert out["c"] == {"py": 300, "en": 40} and out["k"] == {"py": 5, "en": 0}


def test_two_finished_copies_prefer_the_later_then_done():
    done, broken = blk(r="done", f=1500, t=S + 2_000_000), blk(r="broken", f=700, t=S + 1_000_000)
    assert f.merge_block(broken, done)["r"] == "done"
    assert f.merge_block(blk(r="broken", t=S), blk(r="done", t=S))["r"] == "done"


def test_days_join_blocks_by_start_and_keep_them_in_order():
    a, b, c = blk(s=S + 3), blk(s=S + 1, r="done", f=1500), blk(s=S + 2, r="broken")
    out = f.merge_day([a, b], [c, blk(s=S + 3, f=60, t=S + 70_000)])
    assert [x["s"] for x in out] == [S + 1, S + 2, S + 3] and out[2]["f"] == 60
    assert f.merge_day(out, out) == out  # объединение с собой ничего не меняет


# ---- запросы (база подменена) ----
class FakeConn:
    """Запоминает запросы; select блоков отвечает строками rows."""

    def __init__(self, rows):
        self.rows, self.calls = rows, []

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    @contextmanager
    def transaction(self):
        yield

    def execute(self, sql, params=()):
        self.calls.append((sql, params))
        rows = self.rows if sql.startswith("select day, blocks") else []

        class Result:
            def fetchall(self):
                return rows

            def fetchone(self):
                return rows[0] if rows else None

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


def test_put_merges_with_the_stored_day_under_the_account_lock(api, monkeypatch):
    stored = [blk(r="done", f=1500, t=S + 1_600_000, c={"en": 1500}, k={"en": 25})]
    later = blk(s=S + 2_000_000, f=120, t=S + 2_120_000, c={"py": 120}, k={"py": 2})
    conn = FakeConn([(date(2026, 12, 12), stored)])
    monkeypatch.setattr(m, "db", lambda: conn)
    r = api.put("/api/focus", json={"days": {"2026-12-12": [later, blk(f=900, t=S + 900_000)]}})
    assert r.status_code == 200, r.text
    day = r.json()["days"]["2026-12-12"]
    assert [x["r"] for x in day] == ["done", "run"] and day[0]["f"] == 1500 and day[0]["k"] == {"en": 25}
    sqls = [c[0] for c in conn.calls]
    assert sqls[0] == "select pg_advisory_xact_lock(%s, %s)" and conn.calls[0][1] == (f.FOCUS_LOCK_ID, 7)
    insert = conn.calls[-1]
    assert insert[0].startswith("insert into user_focus") and insert[1][:2] == (7, date(2026, 12, 12))
    assert insert[1][2].obj == day


def test_get_returns_the_days_of_the_account(api, monkeypatch):
    conn = FakeConn([(date(2026, 12, 11), [blk(r="done", f=1500)])])
    monkeypatch.setattr(m, "db", lambda: conn)
    assert api.get("/api/focus").json() == {"days": {"2026-12-11": [blk(r="done", f=1500)]}}
    assert conn.calls[0][1] == (7,)


def test_bad_put_does_not_touch_the_database(api, monkeypatch):
    conn = FakeConn([])
    monkeypatch.setattr(m, "db", lambda: conn)
    assert api.put("/api/focus", json={"days": {"2026-12-12": [blk(m=999)]}}).status_code == 422
    assert api.put("/api/focus", json={"days": {}}).json() == {"days": {}}
    assert conn.calls == []
