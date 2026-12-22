"""Аккаунты платформы: права, регистрация, приглашения, управление, миграции.

Запуск: TEST_DATABASE_URL=postgresql://... pytest server/test_accounts.py
"""
import hashlib
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import psycopg
import pytest
from fastapi import HTTPException

from server import access, limits, migrate

URL = os.environ.get("TEST_DATABASE_URL")
needs_db = pytest.mark.skipif(not URL, reason="TEST_DATABASE_URL не задан")
PASSWORD = "correct horse battery"

GUEST = None
STUDENT = {"id": 1, "role": "student"}
OWNER = {"id": 2, "role": "teacher"}
OTHER = {"id": 3, "role": "teacher"}
ADMIN = {"id": 4, "role": "admin"}


# ---- права: каждая строка таблицы из docs/platform-prompt.md ----
@pytest.mark.parametrize("rule, allowed", [
    (access.can_view_catalog, [True, True, True, True, True]),
    (access.can_enroll, [False, True, True, True, True]),
    (access.can_create_course, [False, False, True, True, True]),
    (lambda u: access.can_manage_course(u, OWNER["id"]), [False, False, True, False, True]),
    (access.can_administrate, [False, False, False, False, True]),
])
def test_rights_table(rule, allowed):
    assert [rule(u) for u in (GUEST, STUDENT, OWNER, OTHER, ADMIN)] == allowed


def test_someone_elses_course_looks_missing():
    errors = []
    for user, owner in ((OTHER, OWNER["id"]), (STUDENT, OWNER["id"]), (OTHER, None), (ADMIN, None)):
        with pytest.raises(HTTPException) as e:
            access.ensure_course_manager(user, owner)
        errors.append((e.value.status_code, e.value.detail))
    assert set(errors) == {(404, "Такого курса нет.")}
    access.ensure_course_manager(OWNER, OWNER["id"])
    access.ensure_course_manager(ADMIN, OWNER["id"])


def test_former_teacher_cannot_manage_own_course():
    assert not access.can_manage_course({"id": 2, "role": "student"}, 2)


# ---- ограничения ----
def solve(challenge: str, bits: int) -> str:
    n = 0
    while int.from_bytes(hashlib.sha256(f"{challenge}:{n}".encode()).digest(), "big") >> (256 - bits):
        n += 1
    return str(n)


def test_puzzle_works_once_and_only_when_solved(monkeypatch):
    p = limits.Puzzle(8)
    c = p.issue()
    good = solve(c, 8)
    bad = next(str(n) for n in range(1000) if hashlib.sha256(f"{c}:{n}".encode()).digest()[0])
    assert not p.solved(c, bad)
    assert not p.solved("9999999999.aa.bb", "1") and not p.solved("", "") and not p.solved("я.я", "1")
    assert p.solved(c, good) and not p.solved(c, good)
    late = p.issue()
    answer, now = solve(late, 8), limits.time.time()
    monkeypatch.setattr(limits.time, "time", lambda: now + limits.Puzzle.TTL + 5)
    assert not p.solved(late, answer)


def test_window_counts_each_key_and_forgets(monkeypatch):
    w, now = limits.Window(2, 60, "стоп"), [1000.0]
    monkeypatch.setattr(limits.time, "monotonic", lambda: now[0])
    w.add("a"); w.add("a"); w.check("b")
    with pytest.raises(HTTPException):
        w.check("a")
    now[0] += 61
    w.check("a")
    assert not w._hits
    monkeypatch.setattr(w, "MAX_KEYS", 3)
    for k in "abcdef":
        w.add(k)
    assert len(w._hits) == 3


# ---- миграции ----
def test_migration_files_are_numbered_without_gaps(tmp_path):
    assert migrate.load()[0][0] == 1
    (tmp_path / "0002_b.sql").write_text("select 1")
    with pytest.raises(RuntimeError):
        migrate.load(tmp_path)


@pytest.fixture()
def old_db():
    """Отдельная схема с базой прежней версии и одним аккаунтом."""
    from server.auth import SCHEMA
    with psycopg.connect(URL, autocommit=True) as conn:
        conn.execute("drop schema if exists mig cascade")
        conn.execute("create schema mig")
        conn.execute("set search_path to mig")
        for statement in SCHEMA:
            conn.execute(statement)
        conn.execute("insert into users (login, password_hash, recovery_hash) values ('owner', 'x', 'y')")
        yield conn
        conn.execute("drop schema mig cascade")


@needs_db
def test_migration_keeps_old_accounts_and_runs_once(old_db):
    assert migrate.migrate(old_db) == [name for _, name, _ in migrate.load()]
    assert migrate.migrate(old_db) == []
    assert old_db.execute("select login, password_hash, role, status, legacy_access from users").fetchall() == [
        ("owner", "x", "student", "active", True)]
    old_db.execute("insert into users (login, password_hash, recovery_hash) values ('new', 'x', 'y')")
    assert old_db.execute("select legacy_access from users where login = 'new'").fetchone() == (False,)


@needs_db
def test_changed_or_broken_migration_is_refused(old_db, tmp_path):
    (tmp_path / "0001_a.sql").write_text("create table a (id int); insert into a values (1);")
    assert migrate.migrate(old_db, tmp_path) == ["0001_a.sql"]
    (tmp_path / "0002_b.sql").write_text("insert into a values (2); select no_such_column from a;")
    with pytest.raises(psycopg.Error):
        migrate.migrate(old_db, tmp_path)
    assert old_db.execute("select count(*) from a").fetchone() == (1,)  # сломанная миграция откатилась целиком
    (tmp_path / "0002_b.sql").unlink()
    (tmp_path / "0001_a.sql").write_text("create table a (id bigint);")
    with pytest.raises(RuntimeError, match="изменилась"):
        migrate.migrate(old_db, tmp_path)


# ---- адреса ----
@pytest.fixture()
def site(monkeypatch):
    monkeypatch.setenv("DATABASE_URL", URL)
    monkeypatch.setenv("INVITE_CODE", "old-site-code")
    monkeypatch.setenv("OPEN_REGISTRATION", "1")
    from fastapi.testclient import TestClient
    from server.main import app
    with TestClient(app) as c:
        with psycopg.connect(URL, autocommit=True) as conn:
            conn.execute("truncate users, teacher_invites, audit_log, roadmap_state, roadmap_history restart identity cascade")
        yield Site(c)


class Site:
    ips = 0

    def __init__(self, c):
        self.c = c

    def register(self, login, ip=None, **extra):
        if ip is None:
            Site.ips += 1
            ip = f"10.0.{Site.ips // 250}.{Site.ips % 250}"
        info = self.c.get("/api/v1/auth/registration").json()
        body = {"login": login, "password": PASSWORD, "challenge": info["challenge"],
                "answer": solve(info["challenge"], info["bits"]), **extra}
        return self.c.post("/api/v1/auth/register", json=body, headers={"X-Forwarded-For": ip})

    def account(self, login, role="student", **extra):
        r = self.register(login, **extra)
        assert r.status_code == 200, r.text
        self.sql("update users set role = %s where login = %s", role, login)
        return {"Authorization": "Bearer " + r.json()["token"]}

    def sql(self, query, *args):
        with psycopg.connect(URL, autocommit=True) as conn:
            cur = conn.execute(query, args)
            return cur.fetchall() if cur.description else None

    def uid(self, login):
        return self.sql("select id from users where login = %s", login)[0][0]


@needs_db
def test_registration_makes_a_student(site):
    r = site.register("Aigerim", name="  Айгерим \u202e\n Н. ", timezone="Asia/Almaty")
    assert r.status_code == 200 and r.json()["role"] == "student" and len(r.json()["recovery"]) == 23
    me = site.c.get("/api/v1/me", headers={"Authorization": "Bearer " + r.json()["token"]}).json()
    assert (me["login"], me["name"], me["role"], me["timezone"], me["legacy"]) == ("aigerim", "Айгерим Н.", "student", "Asia/Almaty", False)
    assert site.register("aigerim").status_code == 409
    assert site.register("x").status_code == 422
    assert site.register("someone", password="short").status_code == 422
    assert site.register("someone", answer="нет").status_code == 400
    assert site.sql("select count(*) from users") == [(1,)]
    assert site.register("martian", timezone="Mars/Base").status_code == 200  # незнакомый пояс не мешает завести аккаунт
    assert site.sql("select timezone from users where login = 'martian'") == [("Asia/Qyzylorda",)]
    # общий вход прежнего сайта работает и для нового аккаунта
    assert site.c.post("/api/auth/login", json={"login": "aigerim", "password": PASSWORD}).status_code == 200


@needs_db
def test_registration_is_closed_by_default(site, monkeypatch):
    monkeypatch.delenv("OPEN_REGISTRATION")
    assert site.c.get("/api/v1/auth/registration").json()["open"] is False
    assert site.register("someone").status_code == 403


@needs_db
def test_one_address_cannot_register_without_end(site, monkeypatch):
    from server import auth
    monkeypatch.setattr(auth, "hash_secret", lambda s: "x")
    codes = [site.register(f"user{n}", ip="203.0.113.9").status_code for n in range(21)]
    assert codes == [200] * 20 + [429]
    assert site.register("other").status_code == 200


@needs_db
def test_old_site_is_closed_for_new_students(site):
    """Каждый прежний закрытый адрес, а не список по памяти: новый адрес без проверки сломает тест."""
    from server.main import app
    student = site.account("student1")
    shared = {"/api/auth/logout", "/api/auth/password", "/api/auth/me", "/api/auth/login", "/api/auth/register", "/api/auth/recover"}
    checked = []
    for path, ops in app.openapi()["paths"].items():
        if not path.startswith("/api/") or path.startswith("/api/v1/") or path in shared:
            continue
        for method in ops:
            url = path.replace("{path}", "content/w07.json").replace("{revision}", "1").replace("{item_id}", "1") \
                      .replace("{file_id}", "1").replace("{n}", "0")
            code = site.c.request(method, url, headers=student).status_code
            if "/media/" in path:  # подписанная ссылка вместо входа: без подписи не отдаёт
                assert code in (403, 404, 422), (method, path, code)
                continue
            assert code == 403, (method, path, code)
            checked.append(path)
    assert {"/api/content/{path}", "/api/state", "/api/library", "/api/tutor", "/api/focus", "/api/ai/check", "/api/en/check"} <= set(checked)


@needs_db
def test_old_registration_still_opens_the_old_site(site):
    r = site.c.post("/api/auth/register", json={"login": "owner", "password": PASSWORD, "invite": "old-site-code"})
    auth = {"Authorization": "Bearer " + r.json()["token"]}
    assert site.c.get("/api/content/content/w07.json", headers=auth).status_code == 200
    assert site.c.get("/api/v1/me", headers=auth).json()["legacy"] is True


@needs_db
def test_only_admin_reaches_admin_addresses(site):
    from server.main import app
    student, teacher, admin = site.account("student1"), site.account("teacher1", "teacher"), site.account("admin1", "admin")
    found = 0
    for path, ops in app.openapi()["paths"].items():
        if path.startswith("/api/v1/admin/"):
            for method in ops:
                url, found = path.replace("{user_id}", "999").replace("{invite_id}", "999"), found + 1
                body = {"json": {}} if method in ("post", "patch") else {}
                assert site.c.request(method, url, **body).status_code == 401, path
                assert site.c.request(method, url, headers=student, **body).status_code == 403, path
                assert site.c.request(method, url, headers=teacher, **body).status_code == 403, path
                assert site.c.request(method, url, headers=admin, **body).status_code in (200, 404), path
    assert found >= 7


@needs_db
def test_teacher_invite_works_once(site, monkeypatch):
    admin = site.account("admin1", "admin")
    code = site.c.post("/api/v1/admin/invites", json={"note": "Для Марата"}, headers=admin).json()["code"]
    assert site.sql("select count(*) from teacher_invites where code_hash = %s", code) == [(0,)]  # в базе только хеш
    monkeypatch.delenv("OPEN_REGISTRATION")  # приглашённый регистрируется и при закрытой регистрации
    r = site.register("marat", invite=code)
    assert r.status_code == 200 and r.json()["role"] == "teacher"
    assert site.register("second", invite=code).status_code == 410
    assert site.sql("select count(*) from users where login = 'second'") == [(0,)]
    invites = site.c.get("/api/v1/admin/invites", headers=admin).json()["invites"]
    assert [(i["note"], i["status"], i["used_by"]) for i in invites] == [("Для Марата", "used", "marat")]
    assert code not in str(invites)


@needs_db
def test_existing_student_accepts_an_invite(site):
    admin, student = site.account("admin1", "admin"), site.account("student1")
    new = lambda: site.c.post("/api/v1/admin/invites", json={}, headers=admin).json()
    accept = lambda who, code: site.c.post("/api/v1/invites/accept", json={"code": code}, headers=who)
    revoked, expired, good = new(), new(), new()
    assert site.c.delete(f"/api/v1/admin/invites/{revoked['id']}", headers=admin).status_code == 200
    assert site.c.delete(f"/api/v1/admin/invites/{revoked['id']}", headers=admin).status_code == 404
    site.sql("update teacher_invites set expires_at = now() where id = %s", expired["id"])
    for code in (revoked["code"], expired["code"], "нет такого"):
        assert accept(student, code).status_code == 410
    assert accept(admin, good["code"]).status_code == 409  # приглашение не сгорело, роль не понизилась
    assert accept(student, good["code"]).json()["role"] == "teacher"
    assert accept(student, good["code"]).status_code == 409


@needs_db
def test_two_people_cannot_use_one_invite_at_once(site):
    admin = site.account("admin1", "admin")
    people = [site.account(f"user{n}") for n in range(4)]
    code = site.c.post("/api/v1/admin/invites", json={}, headers=admin).json()["code"]
    with ThreadPoolExecutor(4) as pool:
        codes = list(pool.map(lambda h: site.c.post("/api/v1/invites/accept", json={"code": code}, headers=h).status_code, people))
    assert sorted(codes) == [200, 410, 410, 410]


@needs_db
def test_blocking_signs_out_at_once(site):
    admin, student = site.account("admin1", "admin"), site.account("student1")
    url = f"/api/v1/admin/users/{site.uid('student1')}"
    assert site.c.patch(url, json={"status": "blocked"}, headers=admin).json()["status"] == "blocked"
    assert site.c.get("/api/v1/me", headers=student).status_code == 401
    login = lambda password: site.c.post("/api/auth/login", json={"login": "student1", "password": password}).status_code
    assert login(PASSWORD) == 403 and login("wrong password") == 401
    site.c.patch(url, json={"status": "active"}, headers=admin)
    assert login(PASSWORD) == 200


@needs_db
def test_role_change_is_immediate_and_last_admin_stays(site):
    admin, teacher = site.account("admin1", "admin"), site.account("teacher1", "teacher")
    patch = lambda login, body, who=admin: site.c.patch(f"/api/v1/admin/users/{site.uid(login)}", json=body, headers=who)
    assert patch("admin1", {"role": "student"}).status_code == 409
    assert patch("admin1", {"status": "blocked"}).status_code == 409
    assert patch("teacher1", {"role": "king"}).status_code == 422
    assert patch("teacher1", {"role": "admin"}).status_code == 200
    assert patch("admin1", {"role": "student"}, teacher).status_code == 200
    assert site.c.get("/api/v1/admin/users", headers=admin).status_code == 403


@needs_db
def test_admin_gives_a_new_recovery_code(site):
    admin = site.account("admin1", "admin")
    old = site.register("student1").json()["recovery"]
    code = site.c.post(f"/api/v1/admin/users/{site.uid('student1')}/recovery", headers=admin).json()["recovery"]
    recover = lambda c: site.c.post("/api/auth/recover", json={"login": "student1", "recovery": c, "password": "a new long password"})
    assert recover(old).status_code == 401 and recover(code).status_code == 200
    assert code not in str(site.sql("select * from audit_log"))


@needs_db
def test_admin_finds_users_and_reads_the_log(site):
    admin = site.account("admin1", "admin")
    site.account("dana", name="Дана")
    site.account("percent")
    find = lambda **p: [u["login"] for u in site.c.get("/api/v1/admin/users", params=p, headers=admin).json()["users"]]
    assert find(q="дан") == ["dana"] and find(q="%") == [] and find(role="admin") == ["admin1"] and find(limit=1, offset=1) == ["dana"]
    assert "password" not in site.c.get("/api/v1/admin/users", headers=admin).text
    site.c.patch(f"/api/v1/admin/users/{site.uid('dana')}", json={"role": "teacher"}, headers=admin)
    log = site.c.get("/api/v1/admin/audit", headers=admin).json()["entries"]
    assert (log[0]["actor"], log[0]["action"], log[0]["details"]) == ("admin1", "user.role", {"before": "student", "after": "teacher"})


@needs_db
def test_profile_edit(site):
    student = site.account("student1", name="Аня")
    r = site.c.patch("/api/v1/me", json={"timezone": "Europe/Berlin", "role": "admin"}, headers=student).json()
    assert (r["name"], r["timezone"], r["role"]) == ("Аня", "Europe/Berlin", "student")
    assert site.c.patch("/api/v1/me", json={"timezone": "nope"}, headers=student).status_code == 422
    preflight = site.c.options("/api/v1/me", headers={"Origin": "https://x.example", "Access-Control-Request-Method": "PATCH"})
    assert "PATCH" in preflight.headers["access-control-allow-methods"]


@needs_db
def test_password_guessing_across_logins_is_limited(site, monkeypatch):
    from server import auth
    monkeypatch.setattr(auth, "verify_secret", lambda *a: False)
    ip = {"X-Forwarded-For": "198.51.100.7"}
    codes = [site.c.post("/api/auth/login", json={"login": f"nobody{n}", "password": "x"}, headers=ip).status_code for n in range(101)]
    assert codes == [401] * 100 + [429]


@needs_db
def test_make_admin_script(site, monkeypatch, capsys):
    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
    import make_admin
    site.account("owner1")
    monkeypatch.setenv("DATABASE_URL", URL)
    assert make_admin.main(["x", "nobody"]) == 1
    assert make_admin.main(["x", " Owner1 "]) == 0
    assert site.sql("select role from users") == [("admin",)]
    assert make_admin.main(["x"]) == 0 and "owner1: admin" in capsys.readouterr().out
    assert site.sql("select action, details->>'by' from audit_log") == [("user.role", "tools/make_admin.py")]
