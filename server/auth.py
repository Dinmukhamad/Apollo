"""Регистрация, вход и сессии.

Регистрация — только с кодом приглашения из переменной окружения INVITE_CODE (без неё регистрация закрыта).
Вход — логин и пароль. Пароль и код восстановления хранятся только в виде хеша scrypt; писем сайт не шлёт,
поэтому забытый пароль меняется кодом восстановления, который показывается один раз при регистрации
(и новый — после каждого восстановления).

Сессия — случайный токен, который сайт хранит у себя и присылает в заголовке Authorization: Bearer …;
в базе лежит только его SHA-256. Сессия живёт SESSION_DAYS дней и продлевается, пока ею пользуются.
После MAX_FAILS неверных попыток подряд вход в аккаунт закрывается на LOCK_MINUTES минут.

Роли, открытая регистрация платформы и управление аккаунтами — в server/accounts.py. Аккаунты, созданные здесь, по коду
приглашения, получают legacy_access: прежние курсы и их материалы открыты только им (require_legacy). Ученикам платформы
эти адреса отвечают 403 — иначе любой вошедший получил бы все курсы вместе с ответами.

Первый зарегистрированный аккаунт забирает записи, которые были в базе до появления входа
(таблицы roadmap_state и roadmap_history): так прежний прогресс не теряется.
"""
import base64
import hashlib
import hmac
import os
import re
import secrets
import threading
from typing import Callable

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from pydantic import BaseModel, Field

from server.limits import Window, client_ip

LOGIN_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]{2,31}$")
PASSWORD_MIN, PASSWORD_MAX = 10, 200
SESSION_DAYS = 180
MAX_FAILS, LOCK_MINUTES = 8, 15
INVITE_TRIES, INVITE_WINDOW = 10, 15 * 60  # неверных кодов приглашения с одного адреса за окно (секунд)
LOGIN_TRIES, LOGIN_WINDOW = 100, 15 * 60  # неверных паролей и кодов с одного адреса за окно: перебор разных логинов
RECOVERY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # без похожих 0/O и 1/I
SCRYPT = {"n": 2**15, "r": 8, "p": 1}
SCRYPT_SLOTS = threading.BoundedSemaphore(3)  # один хеш занимает 32 МБ, а у сервера 512: больше трёх сразу не считаем
AUTH_LOCK_ID = 4402  # pg_advisory_xact_lock: регистрации выполняются по одной

BLOCKED = "Аккаунт заблокирован. Обратись к администратору."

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
    with SCRYPT_SLOTS:
        digest = hashlib.scrypt(secret.encode(), salt=salt, dklen=32, maxmem=64 * 1024 * 1024, **SCRYPT)
    b64 = lambda b: base64.b64encode(b).decode()
    return f"scrypt${SCRYPT['n']}${SCRYPT['r']}${SCRYPT['p']}${b64(salt)}${b64(digest)}"


def verify_secret(secret: str, stored: str) -> bool:
    try:
        kind, n, r, p, salt, digest = stored.split("$")
        if kind != "scrypt":
            return False
        with SCRYPT_SLOTS:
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


# ---- ответы: по ним собираются типы нового сайта (tools/openapi.py) ----
class SessionOut(BaseModel):
    token: str
    login: str


class RecoverOut(SessionOut):
    recovery: str  # новый код: показывается один раз


class Ok(BaseModel):
    ok: bool = True


def check_password(password: str) -> None:
    if len(password) < PASSWORD_MIN:
        raise HTTPException(422, f"Пароль — не короче {PASSWORD_MIN} символов.")


def norm_login(login: str) -> str:
    return login.strip().lower()


def check_login(login: str) -> str:
    login = norm_login(login)
    if not LOGIN_RE.match(login):
        raise HTTPException(422, "Логин — 3–32 символа: латинские буквы, цифры, точка, дефис, подчёркивание; начинается с буквы или цифры.")
    return login


def open_session(conn, user_id: int) -> str:
    token = "pbq_" + secrets.token_urlsafe(32)
    conn.execute(
        "insert into sessions (token_hash, user_id, expires_at) values (%s, %s, now() + make_interval(days => %s::int))",
        (token_hash(token), user_id, SESSION_DAYS),
    )
    return token


def bearer(authorization: str | None) -> str | None:
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization[7:].strip()
        return token or None
    return None


def make_auth(db: Callable) -> tuple[APIRouter, Callable, Callable, Callable]:
    """Возвращает маршруты /api/auth/*, зависимости require_user (вошедший) и require_legacy (вошедший на прежний сайт)
    и confirm_password — проверку пароля вошедшего перед необратимым действием."""
    router = APIRouter()
    invite_fails = Window(INVITE_TRIES, INVITE_WINDOW, "Слишком много неверных кодов приглашения. Попробуй позже.")
    login_fails = Window(LOGIN_TRIES, LOGIN_WINDOW, "С этого адреса слишком много неверных попыток. Попробуй позже.")

    def require_user(authorization: str | None = Header(default=None)) -> dict:
        token = bearer(authorization)
        if not token:
            raise HTTPException(401, "Нужно войти.")
        with db() as conn:
            row = conn.execute(
                "select u.id, u.login, s.last_seen < now() - interval '1 day', u.role, u.status, u.legacy_access"
                " from sessions s join users u on u.id = s.user_id"
                " where s.token_hash = %s and s.expires_at > now()",
                (token_hash(token),),
            ).fetchone()
            if not row:
                raise HTTPException(401, "Сессия закончилась: войди ещё раз.")
            if row[4] == "blocked":
                raise HTTPException(403, BLOCKED)
            if row[2]:  # продлеваем не чаще раза в день
                conn.execute(
                    "update sessions set last_seen = now(), expires_at = now() + make_interval(days => %s::int)"
                    " where token_hash = %s",
                    (SESSION_DAYS, token_hash(token)),
                )
        return {"id": row[0], "login": row[1], "token": token, "role": row[3], "legacy": row[5]}

    def require_legacy(user: dict = Depends(require_user)) -> dict:
        if not user.get("legacy"):
            raise HTTPException(403, "Этот раздел доступен только аккаунтам прежнего сайта.")
        return user

    def verified(name: str, secret: str, column: str, wrong: str) -> tuple[int, str, str]:
        """Проверяет пароль или код восстановления; возвращает номер аккаунта, проверенный хеш и статус.

        Хеш считается без соединения с базой: иначе несколько входов сразу заняли бы весь пул. Неудача записывается
        отдельной транзакцией: ошибка 401 откатила бы её вместе с остальным, и блокировка не сработала бы."""
        with db() as conn:
            row = conn.execute(
                f"select id, {column}, status, ceil(extract(epoch from locked_until - now()) / 60), locked_until > now()"
                " from users where login = %s", (name,)
            ).fetchone()
        if not row:
            verify_secret(secret, DUMMY_HASH)
            raise HTTPException(401, wrong)
        if row[4]:
            raise HTTPException(429, f"Слишком много неверных попыток. Попробуй через {int(row[3])} мин.")
        if not verify_secret(secret, row[1]):
            with db() as conn, conn.transaction():
                failed(conn, row[0])
            raise HTTPException(401, wrong)
        return row[0], row[1], row[2]

    def verified_from(request: Request, *args) -> tuple[int, str]:
        """verified() для открытых адресов: считает неудачи с одного адреса и не пускает заблокированных."""
        ip = client_ip(request)
        login_fails.check(ip)
        try:
            user_id, stored, status = verified(*args)
        except HTTPException as e:
            if e.status_code == 401:
                login_fails.add(ip)
            raise
        if status == "blocked":  # узнаёт только тот, кто знает пароль
            raise HTTPException(403, BLOCKED)
        return user_id, stored

    def confirm_password(user: dict, password: str) -> None:
        verified(user["login"], password, "password_hash", "Пароль неверный.")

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
        ip = client_ip(request)
        invite_fails.check(ip)
        if not hmac.compare_digest(body.invite.strip().encode(), expected.encode()):
            invite_fails.add(ip)
            raise HTTPException(403, "Неверный код приглашения.")
        login = check_login(body.login)
        check_password(body.password)
        recovery = new_recovery()
        password_hash, recovery_hash = hash_secret(body.password), hash_secret(recovery)
        with db() as conn, conn.transaction():
            conn.execute("select pg_advisory_xact_lock(%s::int)", (AUTH_LOCK_ID,))
            if conn.execute("select 1 from users where login = %s", (login,)).fetchone():
                raise HTTPException(409, "Такой логин уже занят.")
            first = conn.execute("select count(*) from users").fetchone()[0] == 0
            user_id = conn.execute(
                "insert into users (login, password_hash, recovery_hash, legacy_access) values (%s, %s, %s, true) returning id",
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

    # Во всех трёх запросах «and …_hash = %s» — защита от гонки: пока считался хеш, пароль или код мог смениться.
    @router.post("/api/auth/login", response_model=SessionOut)
    def login(body: LoginRequest, request: Request):
        name, wrong = norm_login(body.login), "Неверный логин или пароль."
        user_id, stored = verified_from(request, name, body.password, "password_hash", wrong)
        with db() as conn, conn.transaction():
            if not conn.execute("update users set failed = 0, locked_until = null where id = %s and password_hash = %s returning id",
                                (user_id, stored)).fetchone():
                raise HTTPException(401, wrong)
            token = open_session(conn, user_id)
        return {"token": token, "login": name}

    @router.post("/api/auth/recover", response_model=RecoverOut)
    def recover(body: RecoverRequest, request: Request):
        name, wrong = norm_login(body.login), "Неверный логин или код восстановления."
        check_password(body.password)
        user_id, stored = verified_from(request, name, norm_recovery(body.recovery), "recovery_hash", wrong)
        recovery = new_recovery()
        password_hash, recovery_hash = hash_secret(body.password), hash_secret(recovery)
        with db() as conn, conn.transaction():
            if not conn.execute(
                "update users set password_hash = %s, recovery_hash = %s, failed = 0, locked_until = null"
                " where id = %s and recovery_hash = %s returning id", (password_hash, recovery_hash, user_id, stored)
            ).fetchone():
                raise HTTPException(401, wrong)
            conn.execute("delete from sessions where user_id = %s", (user_id,))  # все прежние входы закрываются
            token = open_session(conn, user_id)
        return {"token": token, "login": name, "recovery": recovery}

    @router.post("/api/auth/password", response_model=Ok)
    def change_password(body: PasswordRequest, user: dict = Depends(require_user)):
        check_password(body.new)
        wrong = "Текущий пароль неверный."
        user_id, stored, _ = verified(user["login"], body.old, "password_hash", wrong)
        password_hash = hash_secret(body.new)
        with db() as conn, conn.transaction():
            if not conn.execute("update users set password_hash = %s, failed = 0 where id = %s and password_hash = %s returning id",
                                (password_hash, user_id, stored)).fetchone():
                raise HTTPException(401, wrong)
            # остальные устройства выходят, это остаётся
            conn.execute("delete from sessions where user_id = %s and token_hash <> %s", (user_id, token_hash(user["token"])))
        return {"ok": True}

    @router.post("/api/auth/logout", response_model=Ok)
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

    return router, require_user, require_legacy, confirm_password
