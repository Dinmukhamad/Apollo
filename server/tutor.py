"""Чат ИИ-наставника — кружок в углу каждой страницы Apollo (public/focus.js — кружок и таймер, public/tutor.js — чат).

Переписка одна на аккаунт и общая для обоих курсов (таблица tutor_messages). Сайт присылает вопрос и то, где ученик
сейчас: курс, место (урок, шаг, раздел), текст экрана и то, что он ввёл (код, ответ, выбранный вариант). Сервер
добавляет последние сообщения переписки и спрашивает модель в роли `tutor` промта наставника (server/prompts/mentor.md):
она объясняет, а готового решения задачи на экране не даёт. Вопрос и ответ сохраняются вместе и только когда ответ
получен — поэтому в переписке реплики всегда чередуются, а упавший запрос не оставляет вопроса без ответа.

GET    /api/tutor   последние SHOW сообщений: {messages: [{id, role, text, place, at}]}
POST   /api/tutor   {text, course, place, page, work, lang} → {messages: [вопрос, ответ], today: {used, limit}}
DELETE /api/tutor   очистить переписку
Ответ тратит общий дневной лимит ИИ (AI_DAILY_LIMIT). Модель — AI_TUTOR_MODEL, иначе AI_MODEL.
"""
import os
from typing import Callable, Literal

from pydantic import BaseModel, Field

from server import ai_check

TUTOR_SCHEMA = [
    """
    create table if not exists tutor_messages (
        id bigserial primary key,
        user_id integer not null references users(id) on delete cascade,
        role text not null check (role in ('user', 'assistant')),
        text text not null,
        place text not null default '',
        created_at timestamptz not null default now()
    )
    """,
    "create index if not exists tutor_messages_user on tutor_messages(user_id, id)",
]
KEEP = 400        # сообщений аккаунта в базе: старше — удаляются
SHOW = 120        # сколько сообщений отдаёт GET
CONTEXT = 16      # сколько последних сообщений видит модель
MAX_TOKENS = 3000


class TutorRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=4000)
    course: Literal["py", "en"] = "py"
    place: str = Field("", max_length=400)
    page: str = Field("", max_length=8000)
    work: str = Field("", max_length=8000)
    lang: Literal["ru", "en"] = "ru"


def tutor_model() -> str:
    return os.environ.get("AI_TUTOR_MODEL") or os.environ.get("AI_MODEL", ai_check.MODEL_DEFAULT)


def history_messages(rows) -> list[dict]:
    """Переписка для модели: rows — (role, text, place) от старых к новым. Модели нужно чередование ролей и первым — ученик,
    а новый вопрос идёт следом, поэтому последним здесь должен быть ответ наставника. Вопросы — с местом, где их задали."""
    out: list[dict] = []
    for role, text, place in rows:
        content = f"[{place}] {text}" if role == "user" and place else text
        if out and out[-1]["role"] == role:  # так не сохраняется (только парой), но склеить надёжнее, чем упасть
            out[-1]["content"] += "\n\n" + content
        else:
            out.append({"role": role, "content": content})
    while out and out[0]["role"] != "user":
        out.pop(0)
    if out and out[-1]["role"] == "user":
        out.pop()
    if out:  # переписка от запроса к запросу растёт с конца: её начало читается из кэша
        last = out[-1]
        last["content"] = [{"type": "text", "text": last["content"], "cache_control": {"type": "ephemeral"}}]
    return out


def build_question(req: TutorRequest) -> str:
    parts = ["<role>tutor</role>", f"<course>{req.course}</course>"]
    if req.lang == "en":
        parts.append("<lang>en</lang>")
    if req.place.strip():
        parts.append(f"<place>{req.place.strip()}</place>")
    if req.page.strip():
        parts.append(f"<page>\n{req.page.strip()}\n</page>")
    if req.work.strip():
        parts.append(f"<work>\n{req.work.strip()}\n</work>")
    parts.append(f"<question>\n{req.text.strip()}\n</question>")
    return "\n".join(parts)


def message(row) -> dict:
    id_, role, text, place, at = row
    return {"id": id_, "role": role, "text": text, "place": place, "at": at.isoformat() if at else None}


def make_tutor_router(db: Callable, reserve: Callable[[int], int], require_user: Callable):
    """db() — соединение с базой, reserve(limit) — засчитать запрос к ИИ за сегодня, require_user — зависимость входа."""
    from fastapi import APIRouter, Depends

    router = APIRouter()
    cols = "id, role, text, place, created_at"

    @router.get("/api/tutor")
    def get_chat(user: dict = Depends(require_user)):
        with db() as conn:
            rows = conn.execute(f"select {cols} from tutor_messages where user_id = %s order by id desc limit %s",
                                (user["id"], SHOW)).fetchall()
        return {"messages": [message(r) for r in reversed(rows)]}

    @router.post("/api/tutor")
    def ask_tutor(body: TutorRequest, user: dict = Depends(require_user)):
        ai_check.check_configured()
        with db() as conn:
            rows = conn.execute("select role, text, place from tutor_messages where user_id = %s order by id desc limit %s",
                                (user["id"], CONTEXT)).fetchall()
        used = reserve(ai_check.daily_limit())  # засчитывается до запроса: даже упавший не обходит лимит
        text, model, usage = ai_check.talk(
            ai_check.MENTOR, history_messages(list(reversed(rows))) + [{"role": "user", "content": build_question(body)}],
            model=tutor_model(), max_tokens=MAX_TOKENS)
        uid, place = user["id"], body.place.strip()
        with db() as conn, conn.transaction():
            q = conn.execute(f"insert into tutor_messages (user_id, role, text, place) values (%s, 'user', %s, %s) returning {cols}",
                             (uid, body.text.strip(), place)).fetchone()
            a = conn.execute(f"insert into tutor_messages (user_id, role, text, place) values (%s, 'assistant', %s, %s) returning {cols}",
                             (uid, text, place)).fetchone()
            conn.execute("delete from tutor_messages where user_id = %s and id not in"
                         " (select id from tutor_messages where user_id = %s order by id desc limit %s)", (uid, uid, KEEP))
        return {"messages": [message(q), message(a)], "today": {"used": used, "limit": ai_check.daily_limit()},
                "model": model, "usage": usage}

    @router.delete("/api/tutor")
    def clear_chat(user: dict = Depends(require_user)):
        with db() as conn:
            conn.execute("delete from tutor_messages where user_id = %s", (user["id"],))
        return {"ok": True}

    return router
