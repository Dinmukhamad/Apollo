"""Обучение: каталог, запись, уроки, прогресс через новые версии, личные данные.

Запуск: TEST_DATABASE_URL=postgresql://... pytest server/test_learning.py
"""
import json
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

from server.learning import next_lesson
from server.test_accounts import PASSWORD, needs_db, site  # noqa: F401
from server.test_courses import PNG, Teacher, para, text, words


def test_where_to_continue():
    lessons = [{"id": c} for c in "abcd"]
    after = lambda done: (next_lesson(lessons, {c: n for n, c in enumerate(done)}) or {}).get("id")  # noqa: E731
    assert after("") == "a" and after("a") == "b"
    assert after("c") == "d"       # начал с середины — продолжает оттуда
    assert after("cd") == "a"      # дошёл до конца — возвращается к пропущенным
    assert after("dcab") is None and after("xa") == "b"  # урок x из курса убрали
    assert next_lesson([], {}) is None


class Student:
    def __init__(self, site, login="student", **extra):  # noqa: F811
        self.site, self.headers = site, site.account(login, **extra)

    def __call__(self, method, path, expect=200, **kw):
        r = self.site.c.request(method, "/api/v1" + path, headers=self.headers, **kw)
        assert r.status_code == expect, (method, path, r.status_code, r.text[:300])
        return r.json()

    def done(self, slug):
        return [lesson["title"] for m in self("GET", f"/learn/{slug}")["modules"] for lesson in m["lessons"] if lesson["done"]]


class Class:
    """Опубликованный курс из трёх уроков в двух модулях."""

    def __init__(self, site, title="Основы Python", login="teacher"):  # noqa: F811
        self.t = Teacher(site, login) if isinstance(login, str) else login
        self.id = self.t.course(title)
        self.modules = [self.t.module(self.id, "Начало"), self.t.module(self.id, "Дальше")]
        self.lessons = [self.t.lesson(self.modules[0], "Первый"), self.t.lesson(self.modules[0], "Второй"), self.t.lesson(self.modules[1], "Третий")]
        for n, lesson in enumerate(self.lessons, 1):
            self.t.write(lesson, text(para(f"текст {n}")))
        self.edit(summary="Коротко")
        self.publish()
        self.slug = self.t("GET", f"/courses/{self.id}")["slug"]

    def edit(self, **fields):
        self.t("PATCH", f"/courses/{self.id}", json={"revision": self.t("GET", f"/courses/{self.id}")["revision"], **fields})

    def publish(self):
        self.t("POST", f"/courses/{self.id}/publish")


@needs_db
def test_catalog_shows_only_published_versions(site):  # noqa: F811
    a = Class(site, "Основы Python")
    site.sql("update users set display_name = 'Марат Ё.' where login = 'teacher'")
    a.edit(category="programming", level="beginner", hours=12, description="Про переменные")
    a.publish()
    cover = a.t.upload(a.id, "a.png", PNG)["id"]
    b = Class(site, "Английский с нуля", a.t)
    b.edit(category="languages", level="beginner", cover_file_id=a.t.upload(b.id, "b.png", PNG)["id"])
    b.publish()
    a.edit(title="Секретное новое имя", cover_file_id=cover)  # черновик наружу не попадает
    a.t.course("Черновик")
    find = lambda **p: [c["title"] for c in site.c.get("/api/v1/catalog", params=p).json()["courses"]]  # noqa: E731
    assert find() == ["Английский с нуля", "Основы Python"] and find(sort="title") == ["Английский с нуля", "Основы Python"]
    assert find(q="python") == ["Основы Python"] and find(q="ПЕРЕМЕННЫЕ основы") == ["Основы Python"] and find(q="марат е") == find()
    assert find(q="секретное") == [] and find(q="%") == [] and find(q="_\x00") == []
    assert find(category="languages") == ["Английский с нуля"] and find(level="advanced") == [] and find(category="programming", level="beginner") == ["Основы Python"]
    Student(site)("POST", f"/courses/{a.id}/enroll")
    assert find(sort="popular") == ["Основы Python", "Английский с нуля"]
    assert site.c.get("/api/v1/catalog?category=x").status_code == 422
    page = site.c.get("/api/v1/catalog?limit=1").json()
    assert page["total"] == 2 and len(page["courses"]) == 1
    card = page["courses"][0]
    assert (card["lessons"], card["author"], card["slug"]) == (3, "Марат Ё.", "angliyskiy-s-nulya")
    assert site.c.get(card["cover"]["url"]).content == PNG

    view = site.c.get(f"/api/v1/catalog/{a.slug}").json()
    assert (view["title"], view["hours"], view["cover"], view["enrolled"], view["open"]) == ("Основы Python", 12, None, False, True)
    assert [m["title"] for m in view["modules"]] == ["Начало", "Дальше"]
    assert "текст 1" not in json.dumps(view, ensure_ascii=False)  # содержимое уроков — только записанным
    assert site.c.get("/api/v1/catalog/nope").status_code == 404
    assert site.c.get(f"/api/v1/catalog/{a.slug}", headers={"Authorization": "Bearer old"}).status_code == 401
    a.t("POST", f"/courses/{a.id}/hide")
    assert find() == ["Английский с нуля"] and site.c.get(f"/api/v1/catalog/{a.slug}").status_code == 404


@needs_db
def test_lessons_are_open_only_after_enrolling(site):  # noqa: F811
    a, s = Class(site), Student(site)
    draft = a.t.course("Черновик")
    lesson = a.lessons[0]
    learn = [("GET", f"/learn/{a.slug}"), ("GET", f"/learn/{a.slug}/lessons/{lesson}"), ("POST", f"/learn/lessons/{lesson}/complete")]
    for method, path in [*learn, ("POST", f"/courses/{a.id}/enroll"), ("GET", "/me/courses"), ("GET", "/me/export"), ("POST", "/me/delete")]:
        assert site.c.request(method, "/api/v1" + path).status_code == 401, path
    s("GET", learn[0][1], expect=403), s("GET", learn[1][1], expect=403), s("POST", learn[2][1], expect=404)
    for course in (draft, uuid4()):
        s("POST", f"/courses/{course}/enroll", expect=404)
    s("GET", "/learn/nope", expect=404)
    # и преподаватель проходит свой курс только по записи
    assert site.c.get(f"/api/v1/learn/{a.slug}", headers=a.t.headers).status_code == 403

    for _ in range(2):  # повторная запись ничего не меняет
        assert s("POST", f"/courses/{a.id}/enroll") == {"slug": a.slug}
    assert site.sql("select count(*), min(access_basis) from enrollments") == [(1, "free")]
    assert s("GET", f"/catalog/{a.slug}")["enrolled"] is True
    assert words(s("GET", learn[1][1])) == "текст 1"
    a.t.write(lesson, text(para("черновик")))
    extra = a.t.lesson(a.modules[0], "Новый")
    assert words(s("GET", learn[1][1])) == "текст 1"
    s("GET", f"/learn/{a.slug}/lessons/{extra}", expect=404), s("POST", f"/learn/lessons/{extra}/complete", expect=404)
    s("POST", f"/learn/lessons/{uuid4()}/complete", expect=404)
    assert a.t("GET", "/courses")["courses"][0]["students"] == 1 and "students" not in site.c.get("/api/v1/catalog").text


@needs_db
def test_progress_survives_devices_and_new_versions(site):  # noqa: F811
    a, s = Class(site), Student(site)
    first, second, third = a.lessons
    s("POST", f"/courses/{a.id}/enroll")
    course = lambda who=s: who("GET", "/me/courses")["courses"][0]  # noqa: E731
    assert (course()["done"], course()["lessons"], course()["next"]["title"]) == (0, 3, "Первый")
    for _ in range(2):
        assert s("POST", f"/learn/lessons/{first}/complete") == {"lessons": 3, "done": 1, "completed_at": None}
    # другое устройство — другой вход того же человека
    token = site.c.post("/api/auth/login", json={"login": "student", "password": PASSWORD}).json()["token"]
    other = site.c.get(f"/api/v1/learn/{a.slug}", headers={"Authorization": f"Bearer {token}"}).json()
    assert [lesson["done"] for m in other["modules"] for lesson in m["lessons"]] == [True, False, False] and other["next"]["title"] == "Второй"

    # новая версия: первый урок переписан и переименован, второй убран, добавлен четвёртый
    a.t.write(first, text(para("новый текст")), title="Первый заново")
    a.t("DELETE", f"/lessons/{second}")
    fourth = a.t.lesson(a.modules[1], "Четвёртый")
    a.t.write(fourth, text(para("текст 4")))
    a.publish()
    assert s.done(a.slug) == ["Первый заново"] and (course()["done"], course()["lessons"]) == (1, 3)
    assert words(s("GET", f"/learn/{a.slug}/lessons/{first}")) == "новый текст"
    s("GET", f"/learn/{a.slug}/lessons/{second}", expect=404)
    # второй урок прошли без сети ещё в старой версии: принимаем, но в процент он не входит
    assert s("POST", f"/learn/lessons/{second}/complete")["done"] == 1
    assert s("POST", f"/learn/lessons/{third}/complete")["done"] == 2
    finished = s("POST", f"/learn/lessons/{fourth}/complete")
    assert (finished["done"], finished["lessons"]) == (3, 3) and finished["completed_at"] and course()["next"] is None
    # урок вернули — он уже пройден; добавили новый — курс остаётся законченным, но есть что учить
    a.t("POST", f"/lessons/{second}/restore")
    a.t.write(a.t.lesson(a.modules[1], "Пятый"), text(para("текст 5")))
    a.publish()
    assert (course()["done"], course()["lessons"], course()["next"]["title"]) == (4, 5, "Пятый")
    assert course()["completed_at"] == finished["completed_at"]


@needs_db
def test_finishing_a_course(site):  # noqa: F811
    a = Class(site)
    people = [Student(site, f"student{n}") for n in range(3)]
    for s in people:
        s("POST", f"/courses/{a.id}/enroll")
        s("POST", f"/learn/lessons/{a.lessons[0]}/complete")
    fast, slow, late = people
    with ThreadPoolExecutor(2) as pool:  # два последних урока одновременно, например из очереди после обрыва связи
        list(pool.map(lambda lesson: fast("POST", f"/learn/lessons/{lesson}/complete"), a.lessons[1:]))
    slow("POST", f"/learn/lessons/{a.lessons[1]}/complete")
    ended = lambda: [s("GET", "/me/courses")["courses"][0]["completed_at"] is not None for s in people]  # noqa: E731
    assert ended() == [True, False, False]
    a.t("DELETE", f"/modules/{a.modules[1]}")  # последний непройденный урок убрали: курс закончен и без нового запроса ученика
    a.publish()
    assert ended() == [True, True, False]


@needs_db
def test_hidden_and_removed_courses(site):  # noqa: F811
    a, s, newcomer = Class(site), Student(site), Student(site, "newcomer")
    s("POST", f"/courses/{a.id}/enroll")
    a.t("POST", f"/courses/{a.id}/hide")
    newcomer("POST", f"/courses/{a.id}/enroll", expect=404), newcomer("GET", f"/catalog/{a.slug}", expect=404), newcomer("GET", f"/learn/{a.slug}", expect=404)
    s("POST", f"/courses/{a.id}/enroll")
    assert (s("GET", f"/catalog/{a.slug}")["open"], s("POST", f"/learn/lessons/{a.lessons[0]}/complete")["done"]) == (False, 1)
    site.sql("update courses set status = 'removed'")
    assert s("GET", f"/learn/{a.slug}", expect=404)["detail"] == "Курс снят с публикации."
    s("GET", f"/learn/{a.slug}/lessons/{a.lessons[0]}", expect=404), s("POST", f"/learn/lessons/{a.lessons[1]}/complete", expect=404)
    s("GET", f"/catalog/{a.slug}", expect=404)
    course = s("GET", "/me/courses")["courses"][0]
    assert (course["available"], course["done"]) == (False, 1)  # прогресс остаётся


@needs_db
def test_everyone_sees_only_own_progress(site):  # noqa: F811
    a = Class(site)
    b = Class(site, "Второй курс", a.t)
    s, other = Student(site), Student(site, "other")
    for who in (s, other):
        who("POST", f"/courses/{a.id}/enroll")
    s("POST", f"/courses/{b.id}/enroll")
    s("POST", f"/learn/lessons/{a.lessons[0]}/complete")
    other("POST", f"/learn/lessons/{b.lessons[0]}/complete", expect=404)
    assert s.done(a.slug) == ["Первый"] and other.done(a.slug) == [] and s.done(b.slug) == []
    assert [c["title"] for c in s("GET", "/me/courses")["courses"]] == ["Основы Python", "Второй курс"]  # сверху — где занимался последним


# ---- личные данные ----
@needs_db
def test_export_has_everything_but_secrets(site):  # noqa: F811
    a, s = Class(site), Student(site, name="Айгерим")
    s("POST", f"/courses/{a.id}/enroll")
    s("POST", f"/learn/lessons/{a.lessons[0]}/complete")
    a.t("PATCH", f"/lessons/{a.lessons[0]}", json={"revision": 2, "title": "Ещё не опубликовано"})
    site.sql("update users set legacy_access = true where login = 'student'")
    site.sql("insert into user_state (user_id, data, revision) values (%s, '{\"done\": [1]}', 1)", site.uid("student"))
    data = s("GET", "/me/export")
    assert data["profile"]["login"] == "student" and data["profile"]["name"] == "Айгерим"
    assert [(c["course"], [x["lesson"] for x in c["lessons"]]) for c in data["learning"]] == [("Основы Python", ["Первый"])]
    assert data["old_site"]["user_state"][0]["data"] == {"done": [1]} and data["my_courses"] == []
    raw = json.dumps(data, ensure_ascii=False)
    assert not any(secret in raw for secret in ("password", "recovery", "token", "scrypt", "teacher"))
    mine = site.c.get("/api/v1/me/export", headers=a.t.headers).json()
    assert mine["my_courses"][0]["modules"][0]["lessons"][0]["title"] == "Ещё не опубликовано" and "old_site" not in mine


@needs_db
def test_deleting_an_account(site):  # noqa: F811
    admin, a, s, stays = site.account("admin1", "admin"), Class(site), Student(site), Student(site, "stays")
    for who in (s, stays):
        who("POST", f"/courses/{a.id}/enroll")
        who("POST", f"/learn/lessons/{a.lessons[0]}/complete")
    uid = site.uid("student")
    site.sql("update users set legacy_access = true where id = %s", uid)
    site.sql("insert into user_state (user_id, data, revision) values (%s, '{}', 1)", uid)
    delete = lambda headers, password=PASSWORD: site.c.post("/api/v1/me/delete", json={"password": password}, headers=headers)  # noqa: E731
    assert delete(s.headers, "wrong password").status_code == 401
    s("GET", "/me")
    assert delete(s.headers).status_code == 200
    s("GET", "/me", expect=401)
    assert site.c.post("/api/auth/login", json={"login": "student", "password": PASSWORD}).status_code == 401
    # ни в одной таблице не осталось строк этого человека
    for table, column in site.sql("select table_name, column_name from information_schema.columns where table_schema = 'public'"
                                  " and column_name in ('user_id', 'owner_id', 'actor_id', 'used_by')"):
        assert site.sql(f"select count(*) from {table} where {column} = %s", uid) == [(0,)], table
    assert stays.done(a.slug) == ["Первый"]
    assert site.sql("select action, actor_id, details from audit_log where target_type = 'user' order by id desc limit 1") == [("user.delete", None, {})]

    # опубликованный курс и единственного администратора так не потерять
    assert delete(a.t.headers).status_code == 409 and delete(admin).status_code == 409
    drafts = Teacher(site, "drafts")
    course, _ = drafts.ready("Черновик")
    drafts.upload(course, "a.png", PNG)
    assert delete(drafts.headers).status_code == 200
    assert site.sql("select count(*) from courses where title = 'Черновик'") == [(0,)] and site.sql("select count(*) from files") == [(0,)]
    site.account("admin2", "admin")
    assert delete(admin).status_code == 200


@needs_db
def test_every_table_lets_an_account_go(site):  # noqa: F811
    """Новая таблица без on delete не даст удалить аккаунт. Курсы и файлы преподавателя удаляются отдельно."""
    stuck = site.sql("select conrelid::regclass::text from pg_constraint where contype = 'f' and confrelid = 'users'::regclass and confdeltype not in ('c', 'n')")
    assert sorted(t for t, in stuck) == ["courses", "files"]
