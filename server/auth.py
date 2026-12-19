"""Регистрация, вход и сессии.

Регистрация — только с кодом приглашения из переменной окружения INVITE_CODE (без неё регистрация закрыта).
Вход — логин и пароль. Пароль и код восстановления хранятся только в виде хеша scrypt; писем сайт не шлёт,
поэтому забытый пароль меняется кодом восстановления, который показывается один раз при регистрации
(и новый — после каждого восстановления).

Сессия — случайный токен, который сайт хранит у себя и присылает в заголовке Authorization: Bearer …;
в базе лежит только его SHA-256. Сессия живёт SESSION_DAYS дней и продлевается, пока ею пользуются.
После MAX_FAILS неверных попыток подряд вход в аккаунт закрывается на LOCK_MINUTES минут.

Первый зарегистрированный аккаунт забирает записи, которые были в базе до появления входа
(таблицы roadmap_state и roadmap_history): так прежний прогресс не теряется.
"""
import base64
import hashlib
import hmac
import os
import re
import secrets
import time
from collections import defaultdict, deque
from typing import Callable

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field

LOGIN_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,31}$")
PASSWORD_MIN, PASSWORD_MAX = 10, 200
SESSION_DAYS = 180
MAX_FAILS, LOCK_MINUTES = 8, 15
INVITE_TRIES, INVITE_WINDOW = 10, 15 * 60  # неверных кодов приглашения с одного адреса за окно (секунд)
RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # без похожих 0/O и 1/I
SCRYPT = {"n": 2**15, "r": 8, "p": 1}
AUTH_LOCK_ID = 4402  # pg_advisory_xact_lock: регистрации выполняются по одной

SCHEMA = [
    """
    create table if not exists users (
        id serial primary key,
        login text not null unique,
        password_hash text not null,
        recovery_hash text not null,
        failed integer not null default 0,
        locked_until timestamptz,
        created_at timestamptz not null default now()
    )
    """,
    """
    create table if not exists sessions (
        token_hash text primary key,
        user_id integer not null references users(id) on delete cascade,
        created_at timestamptz not null default now(),
        last_seen timestamptz not null default now(),
        expires_at timestamptz not null
    )
    """,
    "create index if not exists sessions_user on sessions(user_id)",
    """
    create table if not exists user_state (
        user_id integer primary key references users(id) on delete cascade,
        data jsonb not null,
        revision integer not null check (revision > 0),
        client_saved_at timestamptz,
        updated_at timestamptz not null default now()
    )
    """,
    """
    create table if not exists user_history (
        user_id integer not null references users(id) on delete cascade,
        revision integer not null,
        data jsonb not null,
        client_saved_at timestamptz,
        saved_at timestamptz not null default now(),
        primary key (user_id, revision)
    )
    """,
]


# ---- хеши ----
def hash_secret(secret: str) -> str:
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(secret.encode(), salt=salt, dklen=32, maxmem=64 * 1024 * 1024, **SCRYPT)
    b64 = lambda b: base64.b64encode(b).decode()
    return f"scrypt${SCRYPT['n']}${SCRYPT['r']}${SCRYPT['p']}${b64(salt)}${b64(digest)}"


def verify_secret(secret: str, stored: str) -> bool:
    try:
        kind, n, r, p, salt, digest = stored.split("$")
        if kind != "scrypt":
            return False
        got = hashlib.scrypt(secret.encode(), salt=base64.b64decode(salt), dklen=32, maxmem=64 * 1024 * 1024,
                             n=int(n), r=int(r), p=int(p))
        return hmac.compare_digest(got, base64.b64decode(digest))
    except (ValueError, TypeError):
        return False


DUMMY_HASH = hash_secret("timing-equaliser")  # проверка несуществующего логина занимает столько же времени


def new_recovery() -> str:
    return "-".join("".join(secrets.choice(RECOVERY_ALPHABET) for _ in range(5)) for _ in range(4))


def norm_recovery(code: str) -> str:
    raw = re.sub(r"[^A-Z0-9]", "", code.upper())
    return "-".join(raw[i:i + 5] for i in range(0, len(raw), 5))


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


# ---- запросы ----
class RegisterRequest(BaseModel):
    login: str = Field(max_length=64)
    password: str = Field(max_length=PASSWORD_MAX)
    invite: str = Field(max_length=200)


class LoginRequest(BaseModel):
    login: str = Field(max_length=64)
    password: str = Field(max_length=PASSWORD_MAX)


class RecoverRequest(BaseModel):
    login: str = Field(max_length=64)
    recovery: str = Field(max_length=64)
    password: str = Field(max_length=PASSWORD_MAX)


class PasswordRequest(BaseModel):
    old: str = Field(max_length=PASSWORD_MAX)
    new: str = Field(max_length=PASSWORD_MAX)


def check_password(password: str) -> None:
    if len(password) < PASSWORD_MIN:
        raise HTTPException(422, f"Пароль — не короче {PASSWORD_MIN} символов.")


def norm_login(login: str) -> str:
    return login.strip().lower()


def bearer(authorization: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
        return token or None
    return None


def make_auth(db: Callable) -> tuple[APIRouter, Callable]:
    """Возвращает маршруты /api/auth/* и зависимость require_user для закрытых маршрутов."""
    router = APIRouter()
    invite_fails: dict[str, deque] = defaultdict(deque)

    def require_user(authorization: str | None = Header(default=None)) -> dict:
        token = bearer(authorization)
        if not token:
            raise HTTPException(401, "Нужно войти.")
        with db() as conn:
            row = conn.execute(
                "select u.id, u.login, s.last_seen < now() - interval '1 day' from sessions s join users u on u.id = s.user_id"
                " where s.token_hash = %s and s.expires_at > now()",
                (token_hash(token),),
            ).fetchone()
            if not row:
                raise HTTPException(401, "Сессия закончилась: войди ещё раз.")
            if row[2]:  # продлеваем не чаще раза в день
                conn.execute(
                    "update sessions set last_seen = now(), expires_at = now() + make_interval(days => %s::int)"
                    " where token_hash = %s",
                    (SESSION_DAYS, token_hash(token)),
                )
        return {"id": row[0], "login": row[1], "token": token}

    def open_session(conn, user_id: int) -> str:
        token = "pbq_" + secrets.token_urlsafe(32)
        conn.execute(
            "insert into sessions (token_hash, user_id, expires_at) values (%s, %s, now() + make_interval(days => %s::int))",
            (token_hash(token), user_id, SESSION_DAYS),
        )
        return token

    def locked(conn, user_id: int) -> None:
        row = conn.execute(
            "select ceil(extract(epoch from locked_until - now()) / 60) from users where id = %s and locked_until > now()",
            (user_id,),
        ).fetchone()
        if row:
            raise HTTPException(429, f"Слишком много неверных попыток. Попробуй через {int(row[0])} мин.")

    def failed(conn, user_id: int) -> None:
        # после MAX_FAILS неверных попыток подряд аккаунт закрывается на LOCK_MINUTES, счётчик начинается заново
        conn.execute(
            "update users set"
            " locked_until = case when failed + 1 >= %s then now() + make_interval(mins => %s::int) else locked_until end,"
            " failed = case when failed + 1 >= %s then 0 else failed + 1 end"
            " where id = %s",
            (MAX_FAILS, LOCK_MINUTES, MAX_FAILS, user_id),
        )

    @router.post("/api/auth/register")
    def register(body: RegisterRequest, request: Request):
        expected = os.environ.get("INVITE_CODE", "").strip()
        if not expected:
            raise HTTPException(403, "Регистрация закрыта: на сервере не задан код приглашения (INVITE_CODE).")
        # за прокси Render адрес посетителя — последний в X-Forwarded-For (его дописывает сам прокси)
        forwarded = [a.strip() for a in request.headers.get("x-forwarded-for", "").split(",") if a.strip()]
        ip = forwarded[-1] if forwarded else (request.client.host if request.client else "?")
        tries = invite_fails[ip]
        while tries and tries[0] < time.monotonic() - INVITE_WINDOW:
            tries.popleft()
        if len(tries) >= INVITE_TRIES:
            raise HTTPException(429, "Слишком много неверных кодов приглашения. Попробуй позже.")
        if not hmac.compare_digest(body.invite.strip().encode(), expected.encode()):
            tries.append(time.monotonic())
            raise HTTPException(403, "Неверный код приглашения.")
        login = norm_login(body.login)
        if not LOGIN_RE.match(login):
            raise HTTPException(422, "Логин — 3–32 символа: латинские буквы, цифры, точка, дефис, подчёркивание; начинается с буквы или цифры.")
        check_password(body.password)
        recovery = new_recovery()
        password_hash, recovery_hash = hash_secret(body.password), hash_secret(recovery)
        with db() as conn, conn.transaction():
            conn.execute("select pg_advisory_xact_lock(%s::int)", (AUTH_LOCK_ID,))
            if conn.execute("select 1 from users where login = %s", (login,)).fetchone():
                raise HTTPException(409, "Такой логин уже занят.")
            first = conn.execute("select count(*) from users").fetchone()[0] == 0
            user_id = conn.execute(
                "insert into users (login, password_hash, recovery_hash) values (%s, %s, %s) returning id",
                (login, password_hash, recovery_hash),
            ).fetchone()[0]
            claimed = False
            if first and conn.execute("select to_regclass('roadmap_state')").fetchone()[0]:
                # прежние записи (до появления входа) становятся записями первого аккаунта
                moved = conn.execute(
                    "insert into user_state (user_id, data, revision, client_saved_at, updated_at)"
                    " select %s, data, revision, client_saved_at, updated_at from roadmap_state where id = 1 returning 1",
                    (user_id,),
                ).fetchone()
                if moved:
                    conn.execute(
                        "insert into user_history (user_id, revision, data, client_saved_at, saved_at)"
                        " select %s, revision, data, client_saved_at, saved_at from roadmap_history",
                        (user_id,),
                    )
                    claimed = True
            token = open_session(conn, user_id)
        return {"token": token, "login": login, "recovery": recovery, "claimed": claimed}

    @router.post("/api/auth/login")
    def login(body: LoginRequest):
        name = norm_login(body.login)
        with db() as conn, conn.transaction():
            row = conn.execute("select id, password_hash from users where login = %s", (name,)).fetchone()
            if not row:
                verify_secret(body.password, DUMMY_HASH)
                raise HTTPException(401, "Неверный логин или пароль.")
            locked(conn, row[0])
            if not verify_secret(body.password, row[1]):
                failed(conn, row[0])
                raise HTTPException(401, "Неверный логин или пароль.")
            conn.execute("update users set failed = 0, locked_until = null where id = %s", (row[0],))
            token = open_session(conn, row[0])
        return {"token": token, "login": name}

    @router.post("/api/auth/recover")
    def recover(body: RecoverRequest):
        name = norm_login(body.login)
        check_password(body.password)
        with db() as conn, conn.transaction():
            row = conn.execute("select id, recovery_hash from users where login = %s", (name,)).fetchone()
            if not row:
                verify_secret(body.recovery, DUMMY_HASH)
                raise HTTPException(401, "Неверный логин или код восстановления.")
            locked(conn, row[0])
            if not verify_secret(norm_recovery(body.recovery), row[1]):
                failed(conn, row[0])
                raise HTTPException(401, "Неверный логин или код восстановления.")
            recovery = new_recovery()
            conn.execute(
                "update users set password_hash = %s, recovery_hash = %s, failed = 0, locked_until = null where id = %s",
                (hash_secret(body.password), hash_secret(recovery), row[0]),
            )
            conn.execute("delete from sessions where user_id = %s", (row[0],))  # все прежние входы закрываются
            token = open_session(conn, row[0])
        return {"token": token, "login": name, "recovery": recovery}

    @router.post("/api/auth/password")
    def change_password(body: PasswordRequest, user: dict = Depends(require_user)):
        check_password(body.new)
        with db() as conn, conn.transaction():
            locked(conn, user["id"])
            stored = conn.execute("select password_hash from users where id = %s", (user["id"],)).fetchone()[0]
            if not verify_secret(body.old, stored):
                failed(conn, user["id"])
                raise HTTPException(401, "Текущий пароль неверный.")
            conn.execute("update users set password_hash = %s, failed = 0 where id = %s", (hash_secret(body.new), user["id"]))
            # остальные устройства выходят, это остаётся
            conn.execute("delete from sessions where user_id = %s and token_hash <> %s", (user["id"], token_hash(user["token"])))
        return {"ok": True}

    @router.post("/api/auth/logout")
    def logout(user: dict = Depends(require_user)):
        with db() as conn:
            conn.execute("delete from sessions where token_hash = %s", (token_hash(user["token"]),))
        return {"ok": True}

    @router.get("/api/auth/me")
    def me(user: dict = Depends(require_user)):
        # дата регистрации — для карточки аккаунта («В Apollo с …»)
        with db() as conn:
            row = conn.execute("select created_at from users where id = %s", (user["id"],)).fetchone()
        return {"login": user["login"], "created_at": row[0].isoformat() if row and row[0] else None}

    return router, require_user
