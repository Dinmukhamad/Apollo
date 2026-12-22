"""Обучение: каталог, запись на курс, уроки и прогресс.

Для всех:
    GET  /api/v1/catalog                               опубликованные курсы: поиск, тема, уровень, порядок
    GET  /api/v1/catalog/{slug}                        страница курса
Вошедший:
    POST /api/v1/courses/{id}/enroll                   записаться
    GET  /api/v1/me/courses                            моё обучение
Записанный на курс:
    GET  /api/v1/learn/{slug}                          программа с прогрессом
    GET  /api/v1/learn/{slug}/lessons/{lesson}         урок
    POST /api/v1/learn/lessons/{lesson}/complete       урок пройден; повтор ничего не меняет

Всё берётся из опубликованной версии, черновик сюда не попадает. Пройденный урок записан за человеком и уроком, а не за версией:
новая публикация прогресс не стирает, а урок, который преподаватель убрал, перестаёт считаться в проценте.
"""
from datetime import datetime
from typing import Annotated, Callable, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, HTTPException, Query
from pydantic import BaseModel

from server import access
from server.blocks import file_ids
from server.courses import Category, CourseView, LessonOut, LessonRow, Level, mark_finished
from server.files import FileOut, Files

LESSON_COUNT = "(select count(*) from jsonb_path_query(v.outline, '$.modules[*].lessons[*]'))"
ORDER = {
    "new": "(select min(created_at) from course_versions f where f.course_id = c.id) desc",
    "popular": "(select count(*) from enrollments e where e.course_id = c.id) desc",
    "title": "lower(v.outline->>'title')",
}


class CatalogCard(BaseModel):
    id: UUID
    slug: str
    title: str
    summary: str
    category: Category
    level: Level
    hours: int | None
    lessons: int
    author: str
    cover: FileOut | None


class CatalogOut(BaseModel):
    total: int
    courses: list[CatalogCard]


class CatalogCourse(CourseView):
    id: UUID
    slug: str
    author: str
    enrolled: bool
    open: bool  # можно записаться


class MyCourse(BaseModel):
    id: UUID
    slug: str
    title: str
    cover: FileOut | None
    available: bool  # нет — курс снят с публикации
    lessons: int
    done: int
    next: LessonRow | None
    completed_at: datetime | None


class MyCoursesOut(BaseModel):
    courses: list[MyCourse]


class LearnLesson(LessonRow):
    done: bool


class LearnModule(BaseModel):
    id: UUID
    title: str
    lessons: list[LearnLesson]


class LearnCourse(BaseModel):
    id: UUID
    slug: str
    title: str
    modules: list[LearnModule]
    next: LessonRow | None
    completed_at: datetime | None


class ProgressOut(BaseModel):
    lessons: int
    done: int
    completed_at: datetime | None


class Enrolled(BaseModel):
    slug: str


def lessons_of(outline: dict) -> list[dict]:
    return [lesson for module in outline["modules"] for lesson in module["lessons"]]


def next_lesson(lessons: list[dict], done: dict[str, datetime]) -> dict | None:
    """Где продолжить: первый непройденный урок после того, что закончен последним, а за ними — пропущенные раньше."""
    last = max((n for n, lesson in enumerate(lessons) if lesson["id"] in done), key=lambda n: (done[lessons[n]["id"]], n), default=-1)
    return next((lesson for lesson in lessons[last + 1:] + lessons[:last + 1] if lesson["id"] not in done), None)


def make_learning_router(db: Callable, require_user: Callable) -> APIRouter:
    router = APIRouter(prefix="/api/v1")
    files = Files(db)

    def maybe_user(authorization: str | None = Header(default=None)) -> dict | None:
        """Гость или вошедший. Устаревший вход — ошибка, а не гость: иначе записанный увидел бы курс так, будто не записан."""
        return require_user(authorization) if authorization else None

    def is_enrolled(conn, user: dict | None, course_id: UUID) -> bool:
        return user is not None and conn.execute(
            "select 1 from enrollments where user_id = %s and course_id = %s", (user["id"], course_id)).fetchone() is not None

    def find(conn, slug: str):
        """Номер, статус, опубликованная версия и автор."""
        return conn.execute("select c.id, c.status, v.outline, u.display_name from courses c"
                            " join course_versions v on v.id = c.published_version_id join users u on u.id = c.owner_id"
                            " where c.slug = %s and c.deleted_at is null", (slug,)).fetchone()

    def opened(conn, user: dict, slug: str) -> tuple[UUID, dict]:
        """Курс, уроки которого человеку открыты."""
        row = find(conn, slug)
        if row and access.can_learn(conn, user["id"], row[0]):
            return row[0], row[2]
        if row and row[1] == "published":
            raise HTTPException(403, "Сначала запишись на курс.")
        if row and is_enrolled(conn, user, row[0]):
            raise HTTPException(404, "Курс снят с публикации.")
        raise HTTPException(404, "Такого курса нет.")

    def done_lessons(conn, user_id: int, course_id: UUID | None = None) -> dict[str, datetime]:
        return {str(r[0]): r[1] for r in conn.execute(
            "select lesson_id, completed_at from lesson_progress where user_id = %s and (%s::uuid is null or course_id = %s)",
            (user_id, course_id, course_id))}

    # ---- для всех ----
    @router.get("/catalog", response_model=CatalogOut)
    def catalog(q: str = Query("", max_length=100), category: Category = "", level: Level = "",
                sort: Literal["new", "popular", "title"] = "new", limit: Annotated[int, Query(ge=1, le=500)] = 24):
        where = ("c.status = 'published' and c.deleted_at is null"
                 " and (%(category)s = '' or v.outline->>'category' = %(category)s) and (%(level)s = '' or v.outline->>'level' = %(level)s)"
                 " and not exists (select 1 from unnest(%(words)s::text[]) w where position(w in replace(lower(concat_ws(' ',"
                 " v.outline->>'title', v.outline->>'summary', v.outline->>'description', u.display_name)), 'ё', 'е')) = 0)")
        source = "from courses c join course_versions v on v.id = c.published_version_id join users u on u.id = c.owner_id where " + where
        args = {"category": category, "level": level, "words": q.replace("\x00", "").lower().replace("ё", "е").split(), "limit": limit}
        with db() as conn:
            total = conn.execute(f"select count(*) {source}", args).fetchone()[0]
            rows = conn.execute(f"select c.id, c.slug, v.outline - 'modules', {LESSON_COUNT}, u.display_name {source}"
                                f" order by {ORDER[sort]}, c.id limit %(limit)s", args).fetchall()
            cover = files.covers(conn, {r[0]: r[2]["cover_file_id"] for r in rows})
        return {"total": total, "courses": [{**r[2], "id": r[0], "slug": r[1], "lessons": r[3], "author": r[4], "cover": cover.get(r[0])} for r in rows]}

    @router.get("/catalog/{slug}", response_model=CatalogCourse)
    def course_page(slug: str, user: dict | None = Depends(maybe_user)):
        with db() as conn:
            row = find(conn, slug)
            enrolled = row is not None and is_enrolled(conn, user, row[0])
            if not row or not (row[1] == "published" or row[1] == "hidden" and enrolled):
                raise HTTPException(404, "Такого курса нет.")
            course_id, status, outline, author = row
            return {**outline, "id": course_id, "slug": slug, "author": author, "enrolled": enrolled, "open": status == "published",
                    "cover": files.covers(conn, {course_id: outline["cover_file_id"]}).get(course_id)}

    # ---- запись ----
    @router.post("/courses/{course_id}/enroll", response_model=Enrolled)
    def enroll(course_id: UUID, user: dict = Depends(require_user)):
        if not access.can_enroll(user):
            raise HTTPException(403, "Записаться на курс нельзя.")
        with db() as conn, conn.transaction():
            row = conn.execute("select slug, status from courses where id = %s and deleted_at is null and published_version_id is not null",
                               (course_id,)).fetchone()
            if not row or not (row[1] == "published" or access.can_learn(conn, user["id"], course_id)):
                raise HTTPException(404, "Такого курса нет.")
            conn.execute("insert into enrollments (user_id, course_id) values (%s, %s) on conflict do nothing", (user["id"], course_id))
        return {"slug": row[0]}

    @router.get("/me/courses", response_model=MyCoursesOut)
    def my_learning(user: dict = Depends(require_user)):
        with db() as conn:
            rows = conn.execute(
                "select c.id, c.slug, v.outline, c.status in ('published', 'hidden') and c.deleted_at is null, e.completed_at,"
                " greatest(e.created_at, (select max(completed_at) from lesson_progress p where p.user_id = e.user_id and p.course_id = e.course_id)) as last"
                " from enrollments e join courses c on c.id = e.course_id join course_versions v on v.id = c.published_version_id"
                " where e.user_id = %s order by last desc", (user["id"],)).fetchall()
            cover = files.covers(conn, {r[0]: r[2]["cover_file_id"] for r in rows})
            done, found = done_lessons(conn, user["id"]), []
            for course_id, slug, outline, available, completed_at, _ in rows:
                lessons = lessons_of(outline)
                found.append({"id": course_id, "slug": slug, "title": outline["title"], "cover": cover.get(course_id), "available": available,
                              "lessons": len(lessons), "done": sum(lesson["id"] in done for lesson in lessons),
                              "next": next_lesson(lessons, done), "completed_at": completed_at})
        return {"courses": found}

    # ---- уроки ----
    @router.get("/learn/{slug}", response_model=LearnCourse)
    def course_map(slug: str, user: dict = Depends(require_user)):
        with db() as conn:
            course_id, outline = opened(conn, user, slug)
            done = done_lessons(conn, user["id"], course_id)
            completed_at = conn.execute("select completed_at from enrollments where user_id = %s and course_id = %s", (user["id"], course_id)).fetchone()[0]
        modules = [{**m, "lessons": [{**lesson, "done": lesson["id"] in done} for lesson in m["lessons"]]} for m in outline["modules"]]
        return {"id": course_id, "slug": slug, "title": outline["title"], "modules": modules, "next": next_lesson(lessons_of(outline), done),
                "completed_at": completed_at}

    @router.get("/learn/{slug}/lessons/{lesson_id}", response_model=LessonOut)
    def lesson_page(slug: str, lesson_id: UUID, user: dict = Depends(require_user)):
        with db() as conn:
            course_id, outline = opened(conn, user, slug)
            snapshot = next((lesson["snapshot"] for lesson in lessons_of(outline) if lesson["id"] == str(lesson_id)), None)
            if snapshot is None:
                raise HTTPException(404, "Такого урока в курсе нет.")
            content = conn.execute("select content from lesson_snapshots where id = %s", (snapshot,)).fetchone()[0]
            return {"id": lesson_id, **content, "files": files.ready(conn, course_id, file_ids(content["blocks"]))}

    @router.post("/learn/lessons/{lesson_id}/complete", response_model=ProgressOut)
    def complete(lesson_id: UUID, user: dict = Depends(require_user)):
        """Принимает и урок, которого в новой версии уже нет: человек мог пройти его без сети до публикации."""
        with db() as conn, conn.transaction():
            # курс блокируется от публикации, а запись — от второго такого же запроса: иначе окончание курса могли бы не заметить оба
            row = conn.execute("select c.id, c.published_version_id from lessons l join courses c on c.id = l.course_id where l.id = %s"
                               " and exists (select 1 from lesson_snapshots s where s.lesson_id = l.id) for share of c", (lesson_id,)).fetchone()
            if not row or not access.can_learn(conn, user["id"], row[0]):
                raise HTTPException(404, "Такого урока нет.")
            key = (user["id"], row[0])
            conn.execute("select 1 from enrollments where user_id = %s and course_id = %s for update", key)
            conn.execute("insert into lesson_progress (user_id, course_id, lesson_id) values (%s, %s, %s) on conflict do nothing", (*key, lesson_id))
            mark_finished(conn, row[0], user["id"])
            outline = conn.execute("select outline from course_versions where id = %s", (row[1],)).fetchone()[0]
            done = done_lessons(conn, *key)
            completed_at = conn.execute("select completed_at from enrollments where user_id = %s and course_id = %s", key).fetchone()[0]
        lessons = lessons_of(outline)
        return {"lessons": len(lessons), "done": sum(lesson["id"] in done for lesson in lessons), "completed_at": completed_at}

    return router
