"""Курс английского: записи курса и проверка перевода фразы.

Всё про английский живёт здесь, отдельно от Python-курса: свои таблицы и свой дневной лимит ИИ.
Таблицы создаются при первом обращении к английскому, а не при старте сервера: ошибка здесь
не должна мешать Python-курсу.

GET/PUT /api/en/state   записи курса английского (у каждого аккаунта свои, версии по дням).
POST /api/en/check      перевод фразы, не совпавший с образцом: фраза берётся из protected/english/course.json
                        по уроку и номеру, ответ — верно ли и, если нет, что поправить (образец не называется).
                        Совпавший с образцом перевод страница засчитывает сама, без запроса.
GET /api/en/audio       голосовые прежнего курса в базе и занятое ими место; DELETE /api/en/audio — удалить все.

Подсказки H1–H4 к фразам — общие с Python: /api/ai/hint, place = "english" (server/ai_check.py).

Переменные: AI_EN_DAILY_LIMIT (по умолчанию 200 запросов в сутки UTC), AI_EN_MODEL (по умолчанию AI_MODEL).
"""
import json
import os
import re
import threading
from functools import lru_cache
from pathlib import Path
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from psycopg.types.json import Jsonb

from server import ai_check

COURSE = "english"
DAILY_LIMIT_DEFAULT = 200
WRITE_LOCK_ID = 4403  # pg_advisory_xact_lock(WRITE_LOCK_ID, user_id)
TEACHER = (Path(__file__).resolve().parent / "prompts" / "english.md").read_text(encoding="utf-8")
MATERIALS = Path(__file__).resolve().parents[1] / "protected" / "english" / "course.json"
FALLBACK_NOTE = "Пока не так. Проверь порядок слов и форму глагола по правилу урока."


# ---- запросы и ответы ----
class CheckRequest(BaseModel):
    lesson: str = Field(..., pattern=r"^a[012]\.\d{1,2}$")
    index: int = Field(..., ge=0, le=19)
    answer: str = Field(..., min_length=1, max_length=300)


class Checked(BaseModel):
    correct: bool
    note_ru: str  # что поправить; пусто, если верно


class StateSave(BaseModel):
    state: dict
    base_revision: int = Field(ge=0)


# ---- материалы и сообщение модели ----
WORD = re.compile(r"[A-Za-zА-Яа-яЁё0-9]+(?:['’‘ʼ-][A-Za-zА-Яа-яЁё0-9]+)*")


def count_words(text: str) -> int:
    """Слова ответа, как их считает человек: I'm — одно слово, знаки препинания — не слова."""
    return len(WORD.findall(text))


@lru_cache(maxsize=2)
def _course_file(path: str, mtime: float) -> dict:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return {x["id"]: {**x, "level": level["id"]} for level in data["levels"] for x in level["lessons"]}


def find_lesson(lesson_id: str) -> dict | None:
    """Урок собранного курса (tools/english/build.py) — файл перечитывается, только если изменился."""
    try:
        return _course_file(str(MATERIALS), MATERIALS.stat().st_mtime).get(lesson_id)
    except FileNotFoundError:
        return None


def check_message(lesson: dict, phrase: dict, answer: str) -> str:
    parts = {"level": lesson["level"].upper(), "lesson": "\n".join([lesson["title"], *lesson["rules"]]),
             "russian": phrase["ru"], "reference": "\n".join(phrase["en"]), "answer": answer}
    return "\n".join(f"<{k}>\n{v}\n</{k}>" for k, v in parts.items())


# ---- база ----
class PgStore:
    """Записи курсов в PostgreSQL: текущая версия и по одной копии на каждый день."""

    SCHEMA = [
        """
        create table if not exists course_state (
            user_id integer not null references users(id) on delete cascade,
            course text not null,
            data jsonb not null,
            revision integer not null check (revision > 0),
            updated_at timestamptz not null default now(),
            primary key (user_id, course)
        )
        """,
        """
        create table if not exists course_history (
            user_id integer not null references users(id) on delete cascade,
            course text not null,
            day date not null,
            data jsonb not null,
            revision integer not null,
            saved_at timestamptz not null default now(),
            primary key (user_id, course, day)
        )
        """,
        """
        create table if not exists ai_usage_course (
            day date not null,
            course text not null,
            checks integer not null,
            primary key (day, course)
        )
        """,
        # голосовые: по одной записи на ключ (фраза, ответ, дневник) — новая запись заменяет старую
        """
        create table if not exists course_audio (
            user_id integer not null references users(id) on delete cascade,
            course text not null,
            key text not null,
            mime text not null,
            data bytea not null,
            size integer not null,
            seconds real not null default 0,
            saved_at timestamptz not null default now(),
            primary key (user_id, course, key)
        )
        """,
    ]

    def __init__(self, db: Callable):
        self.db = db
        self._ready = False
        self._lock = threading.Lock()

    def _ensure(self) -> None:
        if self._ready:
            return
        with self._lock:
            if self._ready:
                return
            with self.db() as conn:
                for statement in self.SCHEMA:
                    conn.execute(statement)
            self._ready = True

    @staticmethod
    def _snapshot(row) -> dict:
        if not row:
            return {"state": None, "revision": 0, "updated_at": None}
        return {"state": row[0], "revision": row[1], "updated_at": row[2].isoformat() if row[2] else None}

    def load(self, user_id: int) -> dict:
        self._ensure()
        with self.db() as conn:
            row = conn.execute(
                "select data, revision, updated_at from course_state where user_id = %s and course = %s",
                (user_id, COURSE),
            ).fetchone()
        return self._snapshot(row)

    def save(self, user_id: int, data: dict, base_revision: int) -> tuple[bool, dict]:
        self._ensure()
        with self.db() as conn, conn.transaction():
            conn.execute("select pg_advisory_xact_lock(%s::int, %s::int)", (WRITE_LOCK_ID, user_id))
            row = conn.execute(
                "select data, revision, updated_at from course_state where user_id = %s and course = %s",
                (user_id, COURSE),
            ).fetchone()
            current = row[1] if row else 0
            if base_revision != current:
                return False, self._snapshot(row)
            revision = current + 1
            conn.execute(
                "insert into course_state (user_id, course, data, revision, updated_at) values (%s, %s, %s, %s, now())"
                " on conflict (user_id, course) do update set data = excluded.data, revision = excluded.revision,"
                " updated_at = now()",
                (user_id, COURSE, Jsonb(data), revision),
            )
            conn.execute(
                "insert into course_history (user_id, course, day, data, revision)"
                " values (%s, %s, (now() at time zone 'utc')::date, %s, %s)"
                " on conflict (user_id, course, day) do update set data = excluded.data, revision = excluded.revision,"
                " saved_at = now()",
                (user_id, COURSE, Jsonb(data), revision),
            )
        return True, {"revision": revision}

    def reserve(self, limit: int) -> int:
        self._ensure()
        with self.db() as conn, conn.transaction():
            used = conn.execute(
                "insert into ai_usage_course (day, course, checks) values ((now() at time zone 'utc')::date, %s, 1)"
                " on conflict (day, course) do update set checks = ai_usage_course.checks + 1 returning checks",
                (COURSE,),
            ).fetchone()[0]
            if used > limit:
                raise HTTPException(429, f"На сегодня лимит ИИ английского исчерпан ({limit}). Обновится в 00:00 UTC.")
        return used

    def list_audio(self, user_id: int) -> list[dict]:
        self._ensure()
        with self.db() as conn:
            rows = conn.execute(
                "select key, mime, size, seconds, saved_at from course_audio where user_id = %s and course = %s"
                " order by saved_at desc",
                (user_id, COURSE),
            ).fetchall()
        return [{"key": r[0], "mime": r[1], "size": r[2], "seconds": r[3], "saved_at": r[4].isoformat()} for r in rows]

    def delete_audio(self, user_id: int) -> int:
        """Все голосовые записи курса: в новом курсе их нет — это записи прежнего, место в базе освобождается."""
        self._ensure()
        with self.db() as conn:
            rows = conn.execute(
                "delete from course_audio where user_id = %s and course = %s returning key",
                (user_id, COURSE),
            ).fetchall()
        return len(rows)


def daily_limit() -> int:
    try:
        return max(0, int(os.environ.get("AI_EN_DAILY_LIMIT", DAILY_LIMIT_DEFAULT)))
    except ValueError:
        return DAILY_LIMIT_DEFAULT


def model() -> str:
    return os.environ.get("AI_EN_MODEL") or os.environ.get("AI_MODEL", ai_check.MODEL_DEFAULT)


def make_english_router(store, require_user: Callable, ask: Callable | None = None) -> APIRouter:
    """store — PgStore или его замена в тестах; ask — запрос к модели (по умолчанию ai_check.ask)."""
    router = APIRouter()

    @router.get("/api/en/state")
    def get_state(user: dict = Depends(require_user)):
        return store.load(user["id"])

    @router.put("/api/en/state")
    def put_state(body: StateSave, user: dict = Depends(require_user)):
        if body.state.get("version") != 1:
            raise HTTPException(422, "Неверный формат записей курса английского.")
        ok, snap = store.save(user["id"], body.state, body.base_revision)
        if not ok:
            raise HTTPException(409, {"message": "В базе уже есть более новая версия.", **snap})
        return snap

    # ---- голосовые прежнего курса: сколько места занимают и удалить все ----
    @router.get("/api/en/audio")
    def list_audio(user: dict = Depends(require_user)):
        items = store.list_audio(user["id"])
        return {"items": items, "used": sum(i["size"] for i in items)}

    @router.delete("/api/en/audio")
    def delete_audio(user: dict = Depends(require_user)):
        return {"deleted": store.delete_audio(user["id"])}

    # ---- перевод фразы, не совпавший с образцом ----
    @router.post("/api/en/check")
    def check(body: CheckRequest, user: dict = Depends(require_user)):
        lesson = find_lesson(body.lesson)
        if not lesson or body.index >= len(lesson["phrases"]):
            raise HTTPException(404, "Такой фразы в курсе нет.")
        answer = body.answer.strip()
        if not count_words(answer):
            raise HTTPException(422, "Ответ пустой. Скажи или напиши по-английски.")
        phrase = lesson["phrases"][body.index]
        ai_check.check_configured()
        store.reserve(daily_limit())  # до запроса: даже упавший запрос не обходит лимит
        # без обдумывания: фраза короткая, ответ нужен сразу
        out, used_model, _ = (ask or ai_check.ask)(TEACHER, check_message(lesson, phrase, answer), Checked, model=model(),
                                                   effort="low", max_tokens=600, thinking={"type": "disabled"})
        note = "" if out.correct else " ".join(out.note_ru.split())[:600]
        if not out.correct and (not note or ai_check.gives_away(note, phrase["en"])):
            note = FALLBACK_NOTE
        return {"correct": out.correct, "note_ru": note, "model": used_model}

    return router
