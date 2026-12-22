"""Apollo — API: вход, записи каждого аккаунта и закрытые материалы.

У каждого аккаунта свои записи (тот же JSON, что сайт экспортирует в резервную копию) и своя история
последних сохранений: последние 200 версий и последняя версия каждого дня. Всё, кроме входа и регистрации,
требует сессии (Authorization: Bearer …, см. server/auth.py). Материалы курса — уроки Stepik, недели плана,
темы roadmap.sh — лежат в папке protected/ и отдаются только вошедшему на прежний сайт (GET /api/content/…): статический
сайт их больше не публикует.

Раздел notes (код в редакторах, ответы разминки, отметки шагов проекта, черновики занятий)
меняется при наборе текста, поэтому сохранение, в котором изменились только notes,
не добавляет новую версию в историю, а обновляет последнюю. Прежние версии сайта
не знают про notes и присылают записи без этого раздела — тогда notes в базе остаются как были.

Настройки аккаунта — тема, звуки, вид карты, скрытый баннер установки, место кружка фокус-блока, шрифт читалки библиотеки — общие для всех курсов и тоже лежат
в базе (таблица user_prefs, GET/PUT /api/prefs); на устройстве остаётся только их копия.

Фокус-блоки — тоже аккаунта, один блок на оба курса: таблица user_focus, GET/PUT /api/focus (см. server/focus.py).
Чат ИИ-наставника (кружок в углу) — одна переписка аккаунта на оба курса: таблица tutor_messages, GET/POST/DELETE /api/tutor
(см. server/tutor.py).
Библиотека — свои книги и аудиокниги аккаунта, одна на все курсы: таблицы library_*, /api/library (см. server/library.py).

Переменные окружения:
    DATABASE_URL  строка подключения к PostgreSQL.
    INVITE_CODE   код приглашения для регистрации на прежнем сайте; без него она закрыта.
    OPEN_REGISTRATION  1 — открытая регистрация учеников платформы (server/accounts.py); по умолчанию закрыта.
    ИИ-проверка заданий (POST /api/ai/check): ANTHROPIC_API_KEY, AI_CHECK_KEY, AI_DAILY_LIMIT — см. server/ai_check.py.
    FILES_QUOTA_MB  место под картинки и файлы курсов одного преподавателя (по умолчанию 100 МБ) — см. server/files.py.
    LIBRARY_QUOTA_MB  место под библиотеку одного аккаунта (по умолчанию 300 МБ) — см. server/library.py.
"""
import math
import os
import re
from contextlib import asynccontextmanager
from datetime import datetime
from pathlib import Path

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import JSONResponse, Response
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, Field

from server.accounts import make_accounts_router
from server.ai_check import make_router
from server.auth import SCHEMA as AUTH_SCHEMA, make_auth
from server.courses import make_courses_router
from server.english import PgStore, make_english_router
from server.focus import FOCUS_SCHEMA, make_focus_router
from server.learning import make_learning_router
from server.library import LIBRARY_SCHEMA, make_library_router
from server.migrate import migrate
from server.personal import make_personal_router
from server.tutor import TUTOR_SCHEMA, make_tutor_router

MAX_BODY_BYTES = 3 * 1024 * 1024
HISTORY_KEEP = 200  # сколько последних версий хранит история
NOTES_KEY = "notes"
WRITE_LOCK_ID = 4401  # pg_advisory_xact_lock(WRITE_LOCK_ID, user_id): сохранения аккаунта выполняются строго по одному
PROTECTED = Path(__file__).resolve().parents[1] / "protected"
# какие файлы отдаёт /api/content: уроки курса, недели плана, темы roadmap, месяцы курса английского
CONTENT_RE = re.compile(r"^(lessons/(index|\d{1,2}-\d{1,2})\.json|content/w\d\d\.json|roadmap/python(\.full)?\.json"
                        r"|english/(months|m\d\d)\.json)$")

# roadmap_state и roadmap_history — записи времён до входа: при первой регистрации они копируются
# в user_state/user_history первого аккаунта и дальше не меняются (остаются как резервная копия)
SCHEMA = [
    """
    create table if not exists roadmap_state (
        id smallint primary key default 1 check (id = 1),
        data jsonb not null,
        revision integer not null check (revision > 0),
        client_saved_at timestamptz,
        updated_at timestamptz not null default now()
    )
    """,
    """
    create table if not exists roadmap_history (
        revision integer primary key,
        data jsonb not null,
        client_saved_at timestamptz,
        saved_at timestamptz not null default now()
    )
    """,
    # сколько ИИ-проверок сделано за сутки (UTC): для лимита AI_DAILY_LIMIT
    """
    create table if not exists ai_usage (
        day date primary key,
        checks integer not null
    )
    """,
]

# настройки аккаунта (после таблиц входа: ссылается на users)
PREFS_SCHEMA = [
    """
    create table if not exists user_prefs (
        user_id integer primary key references users(id) on delete cascade,
        data jsonb not null default '{}'::jsonb,
        updated_at timestamptz not null default now()
    )
    """,
]
PREFS_CHOICES = {"theme": ("system", "light", "dark"), "map": ("map", "list")}
PREFS_FLAGS = ("sound", "install")
FAB_SIDES = ("left", "right")  # fab — место кружка фокус-блока (public/focus.js): край экрана и доля высоты для его центра
READ_FONTS = ("serif", "sans")  # read — шрифт читалки библиотеки (public/library.js): размер fs и вид ff

pool: ConnectionPool | None = None


@asynccontextmanager
async def lifespan(app: FastAPI):
    global pool
    url = os.environ.get("DATABASE_URL", "").strip()
    if url:
        # check: перед выдачей соединение проверяется пустым запросом. Neon засыпает через 5 минут без запросов
        # и рвёт соединения; без проверки первый запрос после сна получал бы мёртвое соединение и отвечал 500.
        # Проверка идёт только при запросе к API, сама по себе базу не будит.
        pool = ConnectionPool(url, min_size=1, max_size=4, open=True, check=ConnectionPool.check_connection)
        with db() as conn:
            for statement in SCHEMA + AUTH_SCHEMA + PREFS_SCHEMA + FOCUS_SCHEMA + TUTOR_SCHEMA + LIBRARY_SCHEMA:
                conn.execute(statement)
            for name in migrate(conn):
                print(f"Применена миграция {name}", flush=True)
    else:
        print("DATABASE_URL не задан: API отвечает 503, пока базу не подключат.", flush=True)
    yield
    if pool:
        pool.close()
        pool = None


def db():
    if pool is None:
        raise HTTPException(503, "Сервер не подключён к базе: в настройках сервиса на Render нет DATABASE_URL.")
    return pool.connection()


class GZipExceptMedia(GZipMiddleware):
    """Сжатие ответов, кроме файлов библиотеки и курсов: аудио, картинки и книги уже сжаты, а сжатый ответ ломает Range и Content-Length."""

    async def __call__(self, scope, receive, send):
        if scope["type"] == "http" and scope["path"].startswith(("/api/library/media/", "/api/v1/files/")):
            await self.app(scope, receive, send)
            return
        await super().__call__(scope, receive, send)


app = FastAPI(title="Apollo API", lifespan=lifespan, separate_input_output_schemas=False)
# Cookie не используются (сессия — токен в заголовке Authorization), поэтому любой origin безопасен:
# без токена закрытые маршруты всё равно отвечают 401.
app.add_middleware(GZipExceptMedia, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["GET", "HEAD", "PUT", "POST", "PATCH", "DELETE", "OPTIONS"],  # DELETE — голосовые английского и книги
    allow_headers=["Authorization", "Content-Type", "X-AI-Key"],
    max_age=86400,
)


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, error: RequestValidationError):
    """Что не так с запросом — без самих присланных данных: среди них бывают пароли, коды и целые уроки."""
    return JSONResponse({"detail": [{"loc": e["loc"], "msg": e["msg"], "type": e["type"]} for e in error.errors()]}, status_code=422)


def reserve_ai_check(limit: int) -> int:
    """Засчитывает ИИ-проверку за сегодня (UTC). Если лимит исчерпан — 429, и счётчик не растёт."""
    with db() as conn, conn.transaction():
        used = conn.execute(
            "insert into ai_usage (day, checks) values ((now() at time zone 'utc')::date, 1)"
            " on conflict (day) do update set checks = ai_usage.checks + 1 returning checks"
        ).fetchone()[0]
        if used > limit:
            raise HTTPException(429, f"На сегодня лимит ИИ-проверок исчерпан ({limit}). Он обновится в 00:00 UTC.")
    return used


auth_router, require_user, require_legacy, confirm_password = make_auth(db)
app.include_router(auth_router)
app.include_router(make_accounts_router(lambda: db(), require_user))  # платформа: регистрация, роли, приглашения
app.include_router(make_courses_router(lambda: db(), require_user))  # платформа: конструктор курсов
app.include_router(make_learning_router(lambda: db(), require_user))  # платформа: каталог, запись, уроки, прогресс
app.include_router(make_personal_router(lambda: db(), require_user, confirm_password))  # платформа: скачать данные, удалить аккаунт
# Всё ниже — прежний сайт: только аккаунтам с legacy_access, ученикам платформы отвечает 403.
app.include_router(make_router(reserve_ai_check, require_legacy))
app.include_router(make_english_router(PgStore(db), require_legacy))  # свои таблицы — при первом обращении
app.include_router(make_focus_router(lambda: db(), require_legacy))  # db — через имя модуля: тесты подменяют server.main.db
app.include_router(make_tutor_router(lambda: db(), lambda limit: reserve_ai_check(limit), require_legacy))  # чат наставника
app.include_router(make_library_router(lambda: db(), require_legacy))  # книги и аудиокниги


@app.middleware("http")
async def limit_body(request: Request, call_next):
    size = request.headers.get("content-length")
    if size and size.isdigit() and int(size) > MAX_BODY_BYTES:
        return JSONResponse({"detail": "Слишком большой объём записей."}, status_code=413)
    return await call_next(request)


class SaveRequest(BaseModel):
    state: dict
    base_revision: int = Field(ge=0)
    saved_at: datetime | None = None


def check_state(state: dict) -> None:
    """Проверка формы, а не содержания: полную проверку записей делает сайт при загрузке."""
    problems = []
    if state.get("version") != 1:
        problems.append("version должен быть 1")
    if not isinstance(state.get("start"), str):
        problems.append("нет даты старта")
    for key in ("days", "reviews", "scores", "gates", "passed"):
        if not isinstance(state.get(key), dict):
            problems.append(f"{key} должен быть объектом")
    if not isinstance(state.get("pauses"), list):
        problems.append("pauses должен быть списком")
    if NOTES_KEY in state and not isinstance(state[NOTES_KEY], dict):
        problems.append("notes должен быть объектом")
    if problems:
        raise HTTPException(422, "Неверный формат записей: " + "; ".join(problems) + ".")


def iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def snapshot(row) -> dict:
    data, revision, client_saved_at, updated_at = row
    return {"state": data, "revision": revision, "saved_at": iso(client_saved_at), "updated_at": iso(updated_at)}


# HEAD тоже разрешён: так проверяют адрес мониторинги вроде UptimeRobot.
@app.api_route("/", methods=["GET", "HEAD"])
def root():
    return {"service": "python-backend-quest-api", "docs": "/docs"}


# /health — для внешнего пинга, который не даёт бесплатному сервису на Render уснуть.
# В базу он не ходит: иначе пинг раз в 5 минут будит Neon круглые сутки и съедает бесплатный лимит
# (100 часов работы базы в месяц). База просыпается сама, когда приходит настоящий запрос.
@app.api_route("/health", methods=["GET", "HEAD"])
def health():
    return {"ok": True}


# /health/db — проверка базы вручную. Каждый вызов будит Neon, поэтому мониторинг сюда не направлять.
@app.api_route("/health/db", methods=["GET", "HEAD"])
def health_db():
    with db() as conn:
        conn.execute("select 1")
    return {"ok": True, "db": True}


@app.get("/api/state")
def get_state(user: dict = Depends(require_legacy)):
    with db() as conn:
        row = conn.execute(
            "select data, revision, client_saved_at, updated_at from user_state where user_id = %s", (user["id"],)
        ).fetchone()
    if not row:
        return {"state": None, "revision": 0, "saved_at": None, "updated_at": None}
    return snapshot(row)


@app.put("/api/state")
def put_state(body: SaveRequest, user: dict = Depends(require_legacy)):
    check_state(body.state)
    uid = user["id"]
    with db() as conn, conn.transaction():
        conn.execute("select pg_advisory_xact_lock(%s::int, %s::int)", (WRITE_LOCK_ID, uid))
        row = conn.execute(
            "select data, revision, client_saved_at, updated_at from user_state where user_id = %s", (uid,)
        ).fetchone()
        current = row[1] if row else 0
        if body.base_revision != current:
            # Другое устройство успело сохранить раньше: отдаём его версию, сайт решит, какая новее.
            conflict = snapshot(row) if row else {"state": None, "revision": 0, "saved_at": None, "updated_at": None}
            raise HTTPException(409, {"message": "В базе уже есть более новая версия.", **conflict})
        revision = current + 1
        data = body.state
        if NOTES_KEY not in data and row and isinstance(row[0].get(NOTES_KEY), dict):
            # прежняя версия сайта не знает про notes: в базе они остаются как были
            data = {**data, NOTES_KEY: row[0][NOTES_KEY]}
        saved = conn.execute(
            """
            insert into user_state (user_id, data, revision, client_saved_at, updated_at)
            values (%s, %s, %s, %s, now())
            on conflict (user_id) do update
                set data = excluded.data, revision = excluded.revision,
                    client_saved_at = excluded.client_saved_at, updated_at = now()
            returning updated_at
            """,
            (uid, Jsonb(data), revision, body.saved_at),
        ).fetchone()
        # изменились только notes (набор текста): последняя версия истории обновляется, новая не добавляется
        last = conn.execute(
            "select revision, (data - %s) = (%s::jsonb - %s) from user_history where user_id = %s"
            " order by revision desc limit 1",
            (NOTES_KEY, Jsonb(data), NOTES_KEY, uid),
        ).fetchone()
        if last and last[1]:
            conn.execute(
                "update user_history set revision = %s, data = %s, client_saved_at = %s, saved_at = now()"
                " where user_id = %s and revision = %s",
                (revision, Jsonb(data), body.saved_at, uid, last[0]),
            )
        else:
            conn.execute(
                "insert into user_history (user_id, revision, data, client_saved_at) values (%s, %s, %s, %s)",
                (uid, revision, Jsonb(data), body.saved_at),
            )
            # остаются последние HISTORY_KEEP версий и последняя версия каждого дня:
            # поток сохранений не вытеснит из истории прошлые дни
            conn.execute(
                "delete from user_history where user_id = %s and revision not in"
                " (select revision from user_history where user_id = %s order by revision desc limit %s)"
                " and revision not in (select max(revision) from user_history where user_id = %s group by saved_at::date)",
                (uid, uid, HISTORY_KEEP, uid),
            )
    return {"revision": revision, "updated_at": iso(saved[0])}


@app.get("/api/history")
def list_history(limit: int = 20, daily: int = 30, user: dict = Depends(require_legacy)):
    """Последние версии и последняя версия каждого из прошлых дней (не больше daily дней)."""
    limit = max(1, min(limit, HISTORY_KEEP))
    daily = max(0, min(daily, 366))
    with db() as conn:
        rows = conn.execute(
            """
            select revision, client_saved_at, saved_at,
                   (select count(*) from jsonb_object_keys(data -> 'days')) as days
            from user_history
            where user_id = %s
              and (revision in (select revision from user_history where user_id = %s order by revision desc limit %s)
                   or revision in (select max(revision) from user_history where user_id = %s group by saved_at::date
                                   order by 1 desc limit %s))
            order by revision desc
            """,
            (user["id"], user["id"], limit, user["id"], daily),
        ).fetchall()
    return [
        {"revision": r[0], "saved_at": iso(r[1]), "stored_at": iso(r[2]), "days": r[3]}
        for r in rows
    ]


@app.get("/api/history/{revision}")
def get_history(revision: int, user: dict = Depends(require_legacy)):
    with db() as conn:
        row = conn.execute(
            "select data, revision, client_saved_at, saved_at from user_history where user_id = %s and revision = %s",
            (user["id"], revision),
        ).fetchone()
    if not row:
        raise HTTPException(404, "Такой версии нет в истории.")
    return snapshot(row)


class PrefsRequest(BaseModel):
    prefs: dict


def clean_fab(value) -> dict | None:
    """{"side": "left" | "right", "y": 0..1} — y округляется до 3 знаков; другого вида — None."""
    if not (isinstance(value, dict) and set(value) == {"side", "y"} and value["side"] in FAB_SIDES):
        return None
    y = value["y"]
    if isinstance(y, bool) or not isinstance(y, (int, float)) or not math.isfinite(y) or not 0 <= y <= 1:
        return None
    return {"side": value["side"], "y": round(float(y), 3)}


def clean_read(value) -> dict | None:
    """{"fs": 14..30, "ff": "serif" | "sans"}; другого вида — None."""
    if not (isinstance(value, dict) and set(value) == {"fs", "ff"} and value["ff"] in READ_FONTS):
        return None
    fs = value["fs"]
    if isinstance(fs, bool) or not isinstance(fs, int) or not 14 <= fs <= 30:
        return None
    return {"fs": fs, "ff": value["ff"]}


def clean_prefs(raw: dict) -> dict:
    """Только известные настройки с допустимыми значениями; остальное — ошибка 422."""
    out = {}
    for key, value in raw.items():
        if key in PREFS_CHOICES and isinstance(value, str) and value in PREFS_CHOICES[key]:
            out[key] = value
        elif key in PREFS_FLAGS and isinstance(value, bool):
            out[key] = value
        elif key == "fab" and (fab := clean_fab(value)) is not None:
            out[key] = fab
        elif key == "read" and (read := clean_read(value)) is not None:
            out[key] = read
        else:
            raise HTTPException(422, f"Неверная настройка: {key}.")
    return out


@app.get("/api/prefs")
def get_prefs(user: dict = Depends(require_legacy)):
    with db() as conn:
        row = conn.execute("select data from user_prefs where user_id = %s", (user["id"],)).fetchone()
    return {"prefs": row[0] if row else {}}


@app.put("/api/prefs")
def put_prefs(body: PrefsRequest, user: dict = Depends(require_legacy)):
    """Меняет только присланные настройки (остальные остаются как были) и возвращает все."""
    patch = clean_prefs(body.prefs)
    with db() as conn:
        row = conn.execute(
            "insert into user_prefs (user_id, data) values (%s, %s)"
            " on conflict (user_id) do update set data = user_prefs.data || excluded.data, updated_at = now()"
            " returning data",
            (user["id"], Jsonb(patch)),
        ).fetchone()
    return {"prefs": row[0]}


@app.get("/api/content/{path:path}")
def get_content(path: str, request: Request, user: dict = Depends(require_legacy)):
    """Материалы курса — только вошедшему. ETag по времени изменения и размеру: повторная загрузка — 304."""
    if not CONTENT_RE.match(path):
        raise HTTPException(404, "Нет такого материала.")
    file = PROTECTED / path
    if not file.is_file():
        raise HTTPException(404, "Нет такого материала.")
    st = file.stat()
    etag = f'"{st.st_mtime_ns:x}-{st.st_size:x}"'
    headers = {"ETag": etag, "Cache-Control": "private, no-cache"}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(file.read_bytes(), media_type="application/json", headers=headers)
