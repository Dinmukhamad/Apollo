"""Личные данные: человек может забрать их и удалить аккаунт.

    GET  /api/v1/me/export    всё, что хранится за аккаунтом, одним файлом JSON
    POST /api/v1/me/delete    удалить аккаунт; нужен пароль
"""
from datetime import datetime, timezone
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from server import auth
from server.accounts import ACCOUNTS_LOCK_ID, audit
from server.courses import draft_fields, draft_outline

# записи прежнего сайта: только нынешние, без истории версий и без байтов книг и голосовых
OLD_SITE = {
    "user_state": "data, updated_at", "course_state": "course, data, updated_at", "user_prefs": "data", "user_focus": "day, blocks",
    "tutor_messages": "role, text, created_at", "library_items": "kind, title, author, state, created_at",
}


class DeleteIn(BaseModel):
    password: str = Field(max_length=auth.PASSWORD_MAX)


def make_personal_router(db: Callable, require_user: Callable, confirm_password: Callable) -> APIRouter:
    router = APIRouter(prefix="/api/v1/me")

    def rows(conn, query: str, *args) -> list[dict]:
        cur = conn.execute(query, args)
        names = [c.name for c in cur.description]
        return [dict(zip(names, r)) for r in cur.fetchall()]

    def learning(conn, user_id: int) -> list[dict]:
        found = rows(conn, "select c.id, v.outline->>'title' as course, e.created_at as enrolled_at, e.completed_at from enrollments e"
                           " join courses c on c.id = e.course_id join course_versions v on v.id = c.published_version_id"
                           " where e.user_id = %s order by e.created_at", user_id)
        for course in found:  # название урока — из последней опубликованной версии, черновик ученику не показываем
            course["lessons"] = rows(
                conn, "select (select content->>'title' from lesson_snapshots s where s.lesson_id = p.lesson_id order by id desc limit 1) as lesson,"
                      " p.completed_at from lesson_progress p where p.user_id = %s and p.course_id = %s order by p.completed_at", user_id, course.pop("id"))
        return found

    def teaching(conn, user_id: int) -> list[dict]:
        found = []
        for (course_id, status) in conn.execute("select id, status from courses where owner_id = %s and deleted_at is null order by created_at", (user_id,)).fetchall():
            modules = draft_outline(conn, course_id)
            content = {r["id"]: r for r in rows(conn, "select id, title, goal, blocks from lessons where course_id = %s and deleted_at is null", course_id)}
            found.append({**draft_fields(conn, course_id), "status": status,
                          "modules": [{"title": m["title"], "lessons": [content[lesson["id"]] for lesson in m["lessons"]]} for m in modules]})
        return found

    @router.get("/export")
    def export(user: dict = Depends(require_user)):
        with db() as conn:
            data = {
                "exported_at": datetime.now(timezone.utc),
                "profile": rows(conn, "select login, display_name as name, role, timezone, created_at from users where id = %s", user["id"])[0],
                "learning": learning(conn, user["id"]),
                "my_courses": teaching(conn, user["id"]),
            }
            if user["legacy"]:
                data["old_site"] = {table: rows(conn, f"select {columns} from {table} where user_id = %s", user["id"])
                                    for table, columns in OLD_SITE.items() if conn.execute("select to_regclass(%s)", (table,)).fetchone()[0]}
        return JSONResponse(jsonable_encoder(data), headers={"Content-Disposition": "attachment; filename=apollo.json", "Cache-Control": "no-store"})

    @router.post("/delete", response_model=auth.Ok)
    def delete(body: DeleteIn, user: dict = Depends(require_user)):
        confirm_password(user, body.password)
        with db() as conn, conn.transaction():
            conn.execute("select pg_advisory_xact_lock(%s::int)", (ACCOUNTS_LOCK_ID,))
            if user["role"] == "admin" and not conn.execute(
                    "select 1 from users where role = 'admin' and status = 'active' and id <> %s", (user["id"],)).fetchone():
                raise HTTPException(409, "Ты единственный администратор. Сначала назначь другого.")
            if conn.execute("select 1 from courses where owner_id = %s and published_version_id is not null", (user["id"],)).fetchone():
                raise HTTPException(409, "У тебя есть опубликованный курс, на нём могут учиться. Напиши администратору: он решит, что делать с курсом.")
            conn.execute("update teacher_invites set note = '' where used_by = %s", (user["id"],))  # там могло быть имя
            conn.execute("delete from courses where owner_id = %s", (user["id"],))  # остались только неопубликованные
            conn.execute("delete from users where id = %s", (user["id"],))  # записи, прогресс, входы и библиотека удаляются вместе с аккаунтом
            audit(conn, None, "user.delete", "user", user["id"])
        return {"ok": True}

    return router
