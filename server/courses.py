"""Конструктор курсов: структура, уроки, файлы, публикация. Доступен преподавателю для своих курсов и администратору для любых.

    GET, POST /api/v1/teach/courses                       мои курсы; новый курс
    GET, PATCH, DELETE /api/v1/teach/courses/{id}         курс со структурой; поля; удалить черновик, который не публиковали
    POST   /api/v1/teach/courses/{id}/modules             новый модуль
    PUT    /api/v1/teach/courses/{id}/order               порядок модулей и уроков целиком
    PATCH, DELETE /api/v1/teach/modules/{id}              название; удалить вместе с уроками
    POST   /api/v1/teach/modules/{id}/restore, …/lessons  вернуть; новый урок
    GET, PATCH, DELETE /api/v1/teach/lessons/{id}         урок; автосохранение; удалить
    POST   /api/v1/teach/lessons/{id}/restore, …/duplicate
    GET    /api/v1/teach/courses/{id}/check               что мешает опубликовать
    POST   /api/v1/teach/courses/{id}/publish, /hide, /show
    GET    /api/v1/teach/courses/{id}/versions            опубликованные версии
    GET    /api/v1/teach/courses/{id}/versions/{n}        курс глазами ученика; 0 — нынешний черновик
    GET    /api/v1/teach/courses/{id}/versions/{n}/lessons/{lesson}
    POST   /api/v1/teach/courses/{id}/files               начать загрузку файла
    PUT    /api/v1/teach/files/{id}/chunks/{n}            часть файла
    GET    /api/v1/files/{id}?e=…&s=…                     сам файл, по ссылке с подписью

Ученики читают только опубликованную версию: course_versions хранит поля и структуру, lesson_snapshots — содержимое уроков.
Ни то ни другое после записи не меняется, поэтому правки черновика ученикам не видны до следующей публикации.

Любая правка сначала блокирует строку курса (own): правки одного курса идут по очереди, и публикация не захватит половину правки.
Поле revision защищает от двух вкладок: правка с устаревшим номером получает 409, а не стирает чужой текст.
"""
import hashlib
import json
import re
import secrets
from datetime import datetime
from typing import Annotated, Callable, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from psycopg.types.json import Jsonb
from pydantic import AfterValidator, BaseModel, BeforeValidator, Field, field_validator

from server import access, auth
from server.accounts import audit
from server.blocks import MAX_BLOCKS, SCHEMA_VERSION, Block, Line, PlainText, check_depth, file_ids, problem
from server.files import ChunkOut, FileIn, FileOut, Files, UploadOut, read_chunk

MAX_COURSES, MAX_MODULES, MAX_LESSONS = 100, 100, 500
MAX_LESSON_BYTES = 500_000
SLUG_LOCK_ID = 4413  # pg_advisory_xact_lock: два курса с одним названием не выберут один адрес, даже если их публикуют сразу

Category = Literal["", "programming", "data", "languages", "design", "business", "science", "other"]
Level = Literal["", "beginner", "intermediate", "advanced"]
CourseStatus = Literal["draft", "published", "hidden", "removed"]
Title = Annotated[Line, Field(max_length=150)]
Outcome = Annotated[Line, Field(max_length=200)]
FIELDS = ("title", "summary", "description", "category", "level", "language", "outcomes", "requirements", "hours", "cover_file_id")


def required(value: str) -> str:
    if not value:
        raise ValueError("нужно название")
    return value


Name = Annotated[Title, AfterValidator(required)]


class TitleIn(BaseModel):
    title: Name


class CoursePatch(BaseModel):
    revision: int
    title: Name | None = None
    summary: Annotated[Line, Field(max_length=300)] | None = None
    description: Annotated[PlainText, Field(max_length=5000)] | None = None
    category: Category | None = None
    level: Level | None = None
    language: Literal["ru", "kk", "en"] | None = None
    outcomes: Annotated[list[Outcome], Field(max_length=12)] | None = None
    requirements: Annotated[PlainText, Field(max_length=2000)] | None = None
    hours: Annotated[int, Field(ge=1, le=2000)] | None = None
    cover_file_id: UUID | None = None


class LessonPatch(BaseModel):
    revision: int
    title: Name | None = None
    goal: Annotated[Line, Field(max_length=300)] | None = None
    blocks: Annotated[list[Block] | None, Field(max_length=MAX_BLOCKS), BeforeValidator(check_depth)] = None

    @field_validator("blocks")
    @classmethod
    def _unique(cls, value):
        if value and len({b.id for b in value}) != len(value):
            raise ValueError("у блоков повторяются номера")
        return value


class OrderModule(BaseModel):
    id: UUID
    lessons: Annotated[list[UUID], Field(max_length=MAX_LESSONS)]


class OrderIn(BaseModel):
    modules: Annotated[list[OrderModule], Field(max_length=MAX_MODULES)]


class LessonRow(BaseModel):
    id: UUID
    title: str


class ModuleOut(BaseModel):
    id: UUID
    title: str
    lessons: list[LessonRow]


class CourseFields(BaseModel):
    title: str
    summary: str
    description: str
    category: Category
    level: Level
    language: str
    outcomes: list[str]
    requirements: str
    hours: int | None
    cover: FileOut | None


class CourseCard(BaseModel):
    id: UUID
    title: str
    status: CourseStatus
    lessons: int
    students: int
    changed: bool  # есть правки, которых нет в опубликованной версии
    changed_at: datetime
    published_at: datetime | None


class CoursesOut(BaseModel):
    courses: list[CourseCard]


class CourseOut(CourseFields):
    id: UUID
    slug: str | None  # адрес страницы курса, есть после первой публикации
    status: CourseStatus
    revision: int
    version: int | None  # номер опубликованной версии
    changed: bool
    published_at: datetime | None
    modules: list[ModuleOut]


class LessonOut(BaseModel):
    id: UUID
    title: str
    goal: str
    blocks: list[Block]
    files: dict[str, FileOut]


class LessonDraft(LessonOut):
    course_id: UUID
    revision: int


class SavedOut(BaseModel):
    revision: int


class ProblemOut(BaseModel):
    text: str
    where: str
    lesson_id: UUID | None = None
    block_id: UUID | None = None


class CheckOut(BaseModel):
    problems: list[ProblemOut]


class VersionRow(BaseModel):
    number: int
    created_at: datetime
    lessons: int


class VersionsOut(BaseModel):
    versions: list[VersionRow]


class CourseView(CourseFields):
    """Курс, каким его видит ученик."""
    modules: list[ModuleOut]


LETTERS = dict(zip("абвгдеёжзийклмнопрстуфхцчшщъыьэюяәғқңөұүһі",
                   "a b v g d e e zh z i y k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya a g q n o u u h i".split()))


def make_slug(title: str) -> str:
    latin = "".join(LETTERS.get(c, c).replace("_", "") for c in title.lower())
    return re.sub(r"[^a-z0-9]+", "-", latin).strip("-")[:60].strip("-") or "course"


def checksum(content: dict) -> str:
    return hashlib.sha256(json.dumps(content, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


# ---- чтение ----
def draft_outline(conn, course_id: UUID) -> list[dict]:
    """Модули и уроки черновика по порядку."""
    modules = [{"id": r[0], "title": r[1], "lessons": []} for r in conn.execute(
        "select id, title from modules where course_id = %s and deleted_at is null order by position, created_at, id", (course_id,))]
    by_id = {m["id"]: m for m in modules}
    for lesson_id, module_id, title in conn.execute(
            "select id, module_id, title from lessons where course_id = %s and deleted_at is null order by position, created_at, id", (course_id,)):
        if module_id in by_id:
            by_id[module_id]["lessons"].append({"id": lesson_id, "title": title})
    return modules


def draft_fields(conn, course_id: UUID) -> dict:
    row = conn.execute(f"select {', '.join(FIELDS)} from courses where id = %s", (course_id,)).fetchone()
    return dict(zip(FIELDS, row))


def version_outline(conn, course_id: UUID, number: int) -> dict:
    row = conn.execute("select outline from course_versions where course_id = %s and number = %s", (course_id, number)).fetchone()
    if not row:
        raise HTTPException(404, "Такой версии нет.")
    return row[0]


def version_lesson(conn, course_id: UUID, number: int, lesson_id: UUID) -> dict:
    """Урок из опубликованной версии. Содержимое — только из снимка, черновик не читается."""
    for module in version_outline(conn, course_id, number)["modules"]:
        for lesson in module["lessons"]:
            if lesson["id"] == str(lesson_id):
                return conn.execute("select content from lesson_snapshots where id = %s", (lesson["snapshot"],)).fetchone()[0]
    raise HTTPException(404, "Такого урока в этой версии нет.")


def find_problems(conn, files: Files, course_id: UUID) -> list[dict]:
    fields, found = draft_fields(conn, course_id), []
    if not fields["summary"]:
        found.append({"where": "О курсе", "text": "Нет короткого описания: его видно в каталоге."})
    if fields["cover_file_id"] and not files.ready(conn, course_id, [fields["cover_file_id"]]):
        found.append({"where": "О курсе", "text": "Обложка не загружена."})
    outline = draft_outline(conn, course_id)
    if not outline:
        found.append({"where": "Уроки", "text": "В курсе нет ни одного урока."})
    content = dict(conn.execute("select id, blocks from lessons where course_id = %s and deleted_at is null", (course_id,)).fetchall())
    ready = set(files.ready(conn, course_id, [i for blocks in content.values() for i in file_ids(blocks)]))
    for module in outline:
        if not module["lessons"]:
            found.append({"where": module["title"], "text": "В модуле нет уроков: добавь урок или удали модуль."})
        for lesson in module["lessons"]:
            place = {"where": lesson["title"], "lesson_id": lesson["id"]}
            if not content[lesson["id"]]:
                found.append({**place, "text": "Урок пустой."})
            for block in content[lesson["id"]]:
                if text := problem(block, ready):
                    found.append({**place, "block_id": block["id"], "text": text})
    return found


def write_version(conn, course_id: UUID, user_id: int) -> int:
    fields, outline = draft_fields(conn, course_id), draft_outline(conn, course_id)
    fields["cover_file_id"] = str(fields["cover_file_id"]) if fields["cover_file_id"] else None
    for module in outline:
        module["id"] = str(module["id"])
        for lesson in module["lessons"]:
            title, goal, blocks, schema = conn.execute("select title, goal, blocks, schema_version from lessons where id = %s", (lesson["id"],)).fetchone()
            content = {"title": title, "goal": goal, "blocks": blocks}
            args = (lesson["id"], checksum(content))
            conn.execute("insert into lesson_snapshots (lesson_id, checksum, schema_version, content) values (%s, %s, %s, %s)"
                         " on conflict do nothing", (*args, schema, Jsonb(content)))
            lesson["snapshot"] = conn.execute("select id from lesson_snapshots where lesson_id = %s and checksum = %s", args).fetchone()[0]
            lesson["id"] = str(lesson["id"])
    version_id, number = conn.execute(
        "insert into course_versions (course_id, number, outline, published_by)"
        " values (%s, (select coalesce(max(number), 0) + 1 from course_versions where course_id = %s), %s, %s) returning id, number",
        (course_id, course_id, Jsonb({**fields, "modules": outline}), user_id)).fetchone()
    conn.execute("select pg_advisory_xact_lock(%s::int)", (SLUG_LOCK_ID,))
    slug = base = make_slug(fields["title"])
    while conn.execute("select 1 from courses where slug = %s and id <> %s", (slug, course_id)).fetchone():
        slug = f"{base}-{secrets.token_hex(2)}"
    conn.execute("update courses set status = 'published', published_version_id = %s, published_at = clock_timestamp(),"
                 " slug = coalesce(slug, %s) where id = %s", (version_id, slug, course_id))
    return number


def mark_finished(conn, course_id: UUID, user_id: int | None = None) -> None:
    """Отмечает окончание курса всем, у кого пройдены все уроки нынешней версии. Зовётся после урока и после публикации:
    преподаватель мог убрать последний непройденный урок."""
    conn.execute(
        """
        update enrollments e set completed_at = now() from courses c join course_versions v on v.id = c.published_version_id
        where c.id = %(course)s and e.course_id = c.id and e.completed_at is null and (%(user)s::int is null or e.user_id = %(user)s)
          and not exists (select 1 from jsonb_path_query(v.outline, '$.modules[*].lessons[*].id') l where not exists
                          (select 1 from lesson_progress p where p.user_id = e.user_id and p.lesson_id = (l #>> '{}')::uuid))
        """, {"course": course_id, "user": user_id})


def make_courses_router(db: Callable, require_user: Callable) -> APIRouter:
    router = APIRouter(prefix="/api/v1")
    files = Files(db)

    def require_teacher(user: dict = Depends(require_user)) -> dict:
        if not access.can_create_course(user):
            raise HTTPException(403, "Курсы создают преподаватели. Приглашение даёт администратор.")
        return user

    def own(conn, user: dict, course_id: UUID, edit: bool = False) -> UUID:
        """Проверяет права. edit — ещё и блокирует курс до конца транзакции."""
        row = conn.execute("select owner_id from courses where id = %s and deleted_at is null" + (" for update" if edit else ""),
                           (course_id,)).fetchone()
        access.ensure_course_manager(user, row[0] if row else None)
        return course_id

    def own_part(conn, user: dict, table: Literal["modules", "lessons"], part_id: UUID, edit: bool = False, deleted: bool = False) -> UUID:
        """Курс модуля или урока, если он свой. Чужое и несуществующее отвечают одинаково."""
        missing = HTTPException(404, "Такого модуля нет." if table == "modules" else "Такого урока нет.")
        row = conn.execute(f"select course_id from {table} where id = %s", (part_id,)).fetchone()
        if not row:
            raise missing
        try:
            own(conn, user, row[0], edit)
        except HTTPException:
            raise missing from None
        # после блокировки: пока ждали, в другой вкладке могли удалить
        if conn.execute(f"select deleted_at is not null from {table} where id = %s", (part_id,)).fetchone()[0] != deleted:
            raise missing
        return row[0]

    def touch(conn, course_id: UUID) -> None:
        conn.execute("update courses set changed_at = clock_timestamp() where id = %s", (course_id,))

    def with_cover(conn, course_id: UUID, fields: dict) -> dict:
        cover = fields.get("cover_file_id")
        return {**fields, "cover": files.ready(conn, course_id, [cover]).get(str(cover)) if cover else None}

    def course_out(conn, course_id: UUID) -> dict:
        row = conn.execute("select c.status, c.revision, v.number, c.published_at is not null and c.changed_at > c.published_at, c.published_at, c.slug"
                           " from courses c left join course_versions v on v.id = c.published_version_id where c.id = %s", (course_id,)).fetchone()
        return {"id": course_id, "status": row[0], "revision": row[1], "version": row[2], "changed": row[3], "published_at": row[4], "slug": row[5],
                **with_cover(conn, course_id, draft_fields(conn, course_id)), "modules": draft_outline(conn, course_id)}

    # ---- курсы ----
    @router.get("/teach/courses", response_model=CoursesOut)
    def my_courses(user: dict = Depends(require_teacher)):
        with db() as conn:
            rows = conn.execute(
                "select c.id, c.title, c.status, c.published_at is not null and c.changed_at > c.published_at, c.changed_at, c.published_at,"
                " (select count(*) from lessons l join modules m on m.id = l.module_id"
                "  where l.course_id = c.id and l.deleted_at is null and m.deleted_at is null),"
                " (select count(*) from enrollments e where e.course_id = c.id and e.user_id <> c.owner_id)"
                " from courses c where c.owner_id = %s and c.deleted_at is null order by c.changed_at desc", (user["id"],)).fetchall()
        return {"courses": [{"id": r[0], "title": r[1], "status": r[2], "changed": r[3], "changed_at": r[4], "published_at": r[5], "lessons": r[6],
                             "students": r[7]}
                            for r in rows]}

    @router.post("/teach/courses", response_model=CourseOut)
    def create_course(body: TitleIn, user: dict = Depends(require_teacher)):
        with db() as conn, conn.transaction():
            if conn.execute("select count(*) from courses where owner_id = %s and deleted_at is null", (user["id"],)).fetchone()[0] >= MAX_COURSES:
                raise HTTPException(409, f"Больше {MAX_COURSES} курсов создать нельзя.")
            course_id = conn.execute("insert into courses (owner_id, title) values (%s, %s) returning id", (user["id"], body.title)).fetchone()[0]
            audit(conn, user["id"], "course.create", "course", course_id)
            return course_out(conn, course_id)

    @router.get("/teach/courses/{course_id}", response_model=CourseOut)
    def get_course(course_id: UUID, user: dict = Depends(require_teacher)):
        with db() as conn:
            return course_out(conn, own(conn, user, course_id))

    @router.patch("/teach/courses/{course_id}", response_model=SavedOut)
    def edit_course(course_id: UUID, body: CoursePatch, user: dict = Depends(require_teacher)):
        changes = {k: v for k, v in body.model_dump(exclude_unset=True).items() if k in FIELDS}
        empty = [k for k, v in changes.items() if v is None and k not in ("hours", "cover_file_id")]
        if empty:
            raise HTTPException(422, "Пустое значение: " + ", ".join(empty) + ".")
        if "outcomes" in changes:
            changes["outcomes"] = Jsonb([o for o in changes["outcomes"] if o])
        with db() as conn, conn.transaction():
            own(conn, user, course_id, edit=True)
            revision = conn.execute("select revision from courses where id = %s", (course_id,)).fetchone()[0]
            if revision != body.revision:
                raise HTTPException(409, "Курс изменили в другой вкладке или на другом устройстве.")
            if changes.get("cover_file_id") and not conn.execute(
                    "select 1 from files where id = %s and course_id = %s and kind = 'image' and status = 'ready'",
                    (changes["cover_file_id"], course_id)).fetchone():
                raise HTTPException(422, "Обложка не загружена.")
            if changes:
                columns = "".join(f"{name} = %s, " for name in changes)  # имена — только из FIELDS
                revision = conn.execute(f"update courses set {columns} revision = revision + 1, changed_at = clock_timestamp()"
                                        " where id = %s returning revision", (*changes.values(), course_id)).fetchone()[0]
        return {"revision": revision}

    @router.delete("/teach/courses/{course_id}", response_model=auth.Ok)
    def delete_course(course_id: UUID, user: dict = Depends(require_teacher)):
        with db() as conn, conn.transaction():
            own(conn, user, course_id, edit=True)
            if not conn.execute("update courses set deleted_at = now() where id = %s and published_version_id is null returning id", (course_id,)).fetchone():
                raise HTTPException(409, "Опубликованный курс удалить нельзя: на нём могут учиться. Его можно скрыть.")
            audit(conn, user["id"], "course.delete", "course", course_id)
        return {"ok": True}

    # ---- структура ----
    @router.post("/teach/courses/{course_id}/modules", response_model=ModuleOut)
    def create_module(course_id: UUID, body: TitleIn, user: dict = Depends(require_teacher)):
        with db() as conn, conn.transaction():
            own(conn, user, course_id, edit=True)
            count, last = conn.execute("select count(*) filter (where deleted_at is null), coalesce(max(position), 0) from modules where course_id = %s",
                                       (course_id,)).fetchone()
            if count >= MAX_MODULES:
                raise HTTPException(409, f"В курсе не больше {MAX_MODULES} модулей.")
            module_id = conn.execute("insert into modules (course_id, title, position) values (%s, %s, %s) returning id",
                                     (course_id, body.title, last + 1)).fetchone()[0]
            touch(conn, course_id)
        return {"id": module_id, "title": body.title, "lessons": []}

    @router.patch("/teach/modules/{module_id}", response_model=auth.Ok)
    def rename_module(module_id: UUID, body: TitleIn, user: dict = Depends(require_teacher)):
        with db() as conn, conn.transaction():
            course_id = own_part(conn, user, "modules", module_id, edit=True)
            conn.execute("update modules set title = %s where id = %s", (body.title, module_id))
            touch(conn, course_id)
        return {"ok": True}

    def set_deleted(table: Literal["modules", "lessons"], part_id: UUID, user: dict, deleted: bool) -> dict:
        with db() as conn, conn.transaction():
            course_id = own_part(conn, user, table, part_id, edit=True, deleted=not deleted)
            if table == "lessons" and not deleted and conn.execute(
                    "select m.deleted_at from lessons l join modules m on m.id = l.module_id where l.id = %s", (part_id,)).fetchone()[0]:
                raise HTTPException(409, "Модуль этого урока удалён.")
            conn.execute(f"update {table} set deleted_at = case when %s then now() end where id = %s", (deleted, part_id))
            touch(conn, course_id)
        return {"ok": True}

    @router.delete("/teach/modules/{module_id}", response_model=auth.Ok)
    def delete_module(module_id: UUID, user: dict = Depends(require_teacher)):
        return set_deleted("modules", module_id, user, True)

    @router.post("/teach/modules/{module_id}/restore", response_model=auth.Ok)
    def restore_module(module_id: UUID, user: dict = Depends(require_teacher)):
        return set_deleted("modules", module_id, user, False)

    @router.put("/teach/courses/{course_id}/order", response_model=auth.Ok)
    def reorder(course_id: UUID, body: OrderIn, user: dict = Depends(require_teacher)):
        with db() as conn, conn.transaction():
            own(conn, user, course_id, edit=True)
            now = draft_outline(conn, course_id)
            sent = [lesson for m in body.modules for lesson in m.lessons]
            # списки совпадают целиком: иначе урок, добавленный в другой вкладке, потерял бы место
            if (sorted(m["id"] for m in now) != sorted(m.id for m in body.modules)
                    or sorted(lesson["id"] for m in now for lesson in m["lessons"]) != sorted(sent)):
                raise HTTPException(409, "Список уроков изменился в другой вкладке. Обнови страницу.")
            with conn.cursor() as cur:
                cur.executemany("update modules set position = %s where id = %s", [(n, m.id) for n, m in enumerate(body.modules, 1)])
                cur.executemany("update lessons set position = %s, module_id = %s where id = %s",
                                [(n, m.id, lesson) for m in body.modules for n, lesson in enumerate(m.lessons, 1)])
            touch(conn, course_id)
        return {"ok": True}

    # ---- уроки ----
    def add_lesson(conn, course_id: UUID, module_id: UUID, title: str, goal: str = "", blocks: list | None = None) -> UUID:
        if conn.execute("select count(*) from lessons where course_id = %s and deleted_at is null", (course_id,)).fetchone()[0] >= MAX_LESSONS:
            raise HTTPException(409, f"В курсе не больше {MAX_LESSONS} уроков.")
        lesson_id = conn.execute(
            "insert into lessons (course_id, module_id, title, goal, blocks, schema_version, position)"
            " values (%s, %s, %s, %s, %s, %s, (select coalesce(max(position), 0) + 1 from lessons where module_id = %s)) returning id",
            (course_id, module_id, title, goal, Jsonb(blocks or []), SCHEMA_VERSION, module_id)).fetchone()[0]
        touch(conn, course_id)
        return lesson_id

    @router.post("/teach/modules/{module_id}/lessons", response_model=LessonRow)
    def create_lesson(module_id: UUID, body: TitleIn, user: dict = Depends(require_teacher)):
        with db() as conn, conn.transaction():
            course_id = own_part(conn, user, "modules", module_id, edit=True)
            return {"id": add_lesson(conn, course_id, module_id, body.title), "title": body.title}

    def lesson_view(conn, course_id: UUID, lesson_id: UUID, content: dict) -> dict:
        return {"id": lesson_id, **content, "files": files.ready(conn, course_id, file_ids(content["blocks"]))}

    @router.get("/teach/lessons/{lesson_id}", response_model=LessonDraft)
    def get_lesson(lesson_id: UUID, user: dict = Depends(require_teacher)):
        with db() as conn:
            course_id = own_part(conn, user, "lessons", lesson_id)
            title, goal, blocks, revision = conn.execute("select title, goal, blocks, revision from lessons where id = %s", (lesson_id,)).fetchone()
            return {**lesson_view(conn, course_id, lesson_id, {"title": title, "goal": goal, "blocks": blocks}),
                    "course_id": course_id, "revision": revision}

    @router.patch("/teach/lessons/{lesson_id}", response_model=SavedOut)
    def edit_lesson(lesson_id: UUID, body: LessonPatch, user: dict = Depends(require_teacher)):
        blocks = [b.model_dump(mode="json") for b in body.blocks] if body.blocks is not None else None
        if blocks and len(json.dumps(blocks, ensure_ascii=False).encode()) > MAX_LESSON_BYTES:
            raise HTTPException(413, "Урок слишком большой. Раздели его на два.")
        with db() as conn, conn.transaction():
            course_id = own_part(conn, user, "lessons", lesson_id, edit=True)
            saved = conn.execute(
                "update lessons set title = coalesce(%s, title), goal = coalesce(%s, goal), blocks = coalesce(%s, blocks),"
                " schema_version = case when %s then %s else schema_version end, revision = revision + 1, changed_at = now()"
                " where id = %s and revision = %s returning revision",
                (body.title, body.goal, Jsonb(blocks) if blocks is not None else None, blocks is not None, SCHEMA_VERSION,
                 lesson_id, body.revision)).fetchone()
            if not saved:
                raise HTTPException(409, "Урок изменили в другой вкладке или на другом устройстве.")
            touch(conn, course_id)
        return {"revision": saved[0]}

    @router.delete("/teach/lessons/{lesson_id}", response_model=auth.Ok)
    def delete_lesson(lesson_id: UUID, user: dict = Depends(require_teacher)):
        return set_deleted("lessons", lesson_id, user, True)

    @router.post("/teach/lessons/{lesson_id}/restore", response_model=auth.Ok)
    def restore_lesson(lesson_id: UUID, user: dict = Depends(require_teacher)):
        return set_deleted("lessons", lesson_id, user, False)

    @router.post("/teach/lessons/{lesson_id}/duplicate", response_model=LessonRow)
    def duplicate_lesson(lesson_id: UUID, user: dict = Depends(require_teacher)):
        with db() as conn, conn.transaction():
            course_id = own_part(conn, user, "lessons", lesson_id, edit=True)
            module_id, title, goal, blocks = conn.execute("select module_id, title, goal, blocks from lessons where id = %s", (lesson_id,)).fetchone()
            title = f"{title[:140]} (копия)"
            # у копии свои номера блоков: к ним потом привяжется прогресс
            return {"id": add_lesson(conn, course_id, module_id, title, goal, [{**b, "id": str(uuid4())} for b in blocks]), "title": title}

    # ---- публикация ----
    @router.get("/teach/courses/{course_id}/check", response_model=CheckOut)
    def check_course(course_id: UUID, user: dict = Depends(require_teacher)):
        with db() as conn:
            return {"problems": find_problems(conn, files, own(conn, user, course_id))}

    @router.post("/teach/courses/{course_id}/publish", response_model=CourseOut)
    def publish(course_id: UUID, user: dict = Depends(require_teacher)):
        with db() as conn, conn.transaction():
            own(conn, user, course_id, edit=True)
            status = conn.execute("select status from courses where id = %s", (course_id,)).fetchone()[0]
            if status == "removed":
                raise HTTPException(409, "Курс снят администратором.")
            if find_problems(conn, files, course_id):
                raise HTTPException(409, "Курс ещё не готов: проверь список замечаний.")
            number = write_version(conn, course_id, user["id"])
            mark_finished(conn, course_id)
            audit(conn, user["id"], "course.publish", "course", course_id, version=number)
            return course_out(conn, course_id)

    def set_status(course_id: UUID, user: dict, before: CourseStatus, after: CourseStatus) -> dict:
        with db() as conn, conn.transaction():
            own(conn, user, course_id, edit=True)
            if not conn.execute("update courses set status = %s where id = %s and status = %s returning id", (after, course_id, before)).fetchone():
                raise HTTPException(409, "Статус курса уже другой. Обнови страницу.")
            audit(conn, user["id"], "course.status", "course", course_id, before=before, after=after)
            return course_out(conn, course_id)

    @router.post("/teach/courses/{course_id}/hide", response_model=CourseOut)
    def hide(course_id: UUID, user: dict = Depends(require_teacher)):
        return set_status(course_id, user, "published", "hidden")

    @router.post("/teach/courses/{course_id}/show", response_model=CourseOut)
    def show(course_id: UUID, user: dict = Depends(require_teacher)):
        return set_status(course_id, user, "hidden", "published")

    @router.get("/teach/courses/{course_id}/versions", response_model=VersionsOut)
    def versions(course_id: UUID, user: dict = Depends(require_teacher)):
        with db() as conn:
            own(conn, user, course_id)
            rows = conn.execute("select number, created_at, outline->'modules' from course_versions where course_id = %s order by number desc limit 100",
                                (course_id,)).fetchall()
        return {"versions": [{"number": r[0], "created_at": r[1], "lessons": sum(len(m["lessons"]) for m in r[2])} for r in rows]}

    @router.get("/teach/courses/{course_id}/versions/{number}", response_model=CourseView)
    def view_course(course_id: UUID, number: int, user: dict = Depends(require_teacher)):
        with db() as conn:
            own(conn, user, course_id)
            view = version_outline(conn, course_id, number) if number else {**draft_fields(conn, course_id), "modules": draft_outline(conn, course_id)}
            return with_cover(conn, course_id, view)

    @router.get("/teach/courses/{course_id}/versions/{number}/lessons/{lesson_id}", response_model=LessonOut)
    def view_lesson(course_id: UUID, number: int, lesson_id: UUID, user: dict = Depends(require_teacher)):
        with db() as conn:
            own(conn, user, course_id)
            if number:
                content = version_lesson(conn, course_id, number, lesson_id)
            else:
                if own_part(conn, user, "lessons", lesson_id) != course_id:
                    raise HTTPException(404, "Такого урока нет.")
                row = conn.execute("select title, goal, blocks from lessons where id = %s", (lesson_id,)).fetchone()
                content = dict(zip(("title", "goal", "blocks"), row))
            return lesson_view(conn, course_id, lesson_id, content)

    # ---- файлы ----
    @router.post("/teach/courses/{course_id}/files", response_model=UploadOut)
    def create_file(course_id: UUID, body: FileIn, user: dict = Depends(require_teacher)):
        with db() as conn, conn.transaction():
            own(conn, user, course_id)
            owner = conn.execute("select owner_id from courses where id = %s", (course_id,)).fetchone()[0]
            return files.create(conn, owner, course_id, body)

    def save_chunk(file_id: UUID, n: int, data: bytes, user: dict) -> ChunkOut:
        with db() as conn, conn.transaction():
            row = conn.execute("select course_id from files where id = %s", (file_id,)).fetchone()
            try:
                own(conn, user, row[0] if row else uuid4())
            except HTTPException:
                raise HTTPException(404, "Такого файла нет.") from None
            saved = files.put_chunk(conn, file_id, n, data)
        if not saved:  # после транзакции: иначе ошибка откатила бы удаление файла
            raise HTTPException(415, "Содержимое файла не подходит. Картинки: PNG, JPEG, WebP, GIF. Документ должен совпадать со своим расширением.")
        return saved

    @router.put("/teach/files/{file_id}/chunks/{n}", response_model=ChunkOut)
    async def put_chunk(file_id: UUID, n: int, request: Request, user: dict = Depends(require_teacher)):
        return await run_in_threadpool(save_chunk, file_id, n, await read_chunk(request), user)

    @router.api_route("/files/{file_id}", methods=["GET", "HEAD"], include_in_schema=False)
    def get_file(file_id: UUID, request: Request, e: int = 0, s: str = ""):
        return files.response(file_id, e, s, request.method)

    return router
