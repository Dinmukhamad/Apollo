"""Аккаунты платформы: открытая регистрация, профиль, приглашения преподавателей, управление аккаунтами.

Вход, выход, смена и восстановление пароля общие с прежним сайтом: /api/auth/* (server/auth.py).

Для всех:
    GET    /api/v1/auth/registration          открыта ли регистрация и задача для браузера (server/limits.py)
    POST   /api/v1/auth/register              новый аккаунт: ученик, а по приглашению — сразу преподаватель
Вошедший:
    GET, PATCH /api/v1/me                     профиль: имя и часовой пояс
    POST   /api/v1/invites/accept             принять приглашение преподавателя
Администратор:
    GET, POST /api/v1/admin/invites           приглашения; код виден один раз — в ответе на создание
    DELETE /api/v1/admin/invites/{id}         отозвать
    GET    /api/v1/admin/users                поиск аккаунтов
    PATCH  /api/v1/admin/users/{id}           роль и блокировка
    POST   /api/v1/admin/users/{id}/recovery  новый код восстановления — если ученик потерял и пароль, и код
    GET    /api/v1/admin/audit                журнал важных действий

Переменные окружения:
    OPEN_REGISTRATION   1 — регистрация открыта всем. По умолчанию закрыта: войти можно только по приглашению.
"""
import os
import secrets
from datetime import datetime
from typing import Callable, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, field_validator

from server import access, auth
from server.limits import Puzzle, Window, client_ip

INVITE_DAYS = 7
PUZZLE_BITS = 16
ACCOUNTS_LOCK_ID = 4411  # pg_advisory_xact_lock: роли и блокировки меняются по одной, чтобы не остаться без администратора
NAME_MAX = 60
DEFAULT_TIMEZONE = "Asia/Qyzylorda"

Role = Literal["student", "teacher", "admin"]
Status = Literal["active", "blocked"]


def registration_open() -> bool:
    return os.environ.get("OPEN_REGISTRATION", "").strip().lower() in ("1", "true", "yes")


def clean_name(value: str) -> str:
    """Имя одной строкой, без управляющих и невидимых символов: они позволяют подделать чужое имя."""
    return " ".join("".join(c for c in value if c.isprintable() or c.isspace()).split())


def audit(conn, actor_id: int | None, action: str, target_type: str = "", target_id="", **details) -> None:
    """Запись в журнал — в той же транзакции, что и само действие. Пароли, коды и ответы сюда не пишем."""
    conn.execute(
        "insert into audit_log (actor_id, action, target_type, target_id, details) values (%s, %s, %s, %s, %s)",
        (actor_id, action, target_type, str(target_id), Jsonb(details)),
    )


class NameMixin(BaseModel):
    @field_validator("name", check_fields=False)
    @classmethod
    def _name(cls, value):
        return clean_name(value) if value is not None else None


class RegisterRequest(NameMixin):
    login: str = Field(max_length=64)
    password: str = Field(max_length=auth.PASSWORD_MAX)
    name: str = Field("", max_length=NAME_MAX)
    timezone: str = Field(DEFAULT_TIMEZONE, max_length=64)
    invite: str = Field("", max_length=200)
    challenge: str = Field("", max_length=200)
    answer: str = Field("", max_length=40)


class ProfilePatch(NameMixin):
    name: str | None = Field(None, max_length=NAME_MAX)
    timezone: str | None = Field(None, max_length=64)


class InviteCreate(BaseModel):
    note: str = Field("", max_length=200)  # кому: видит только администратор


class InviteAccept(BaseModel):
    code: str = Field(min_length=1, max_length=200)


class UserPatch(BaseModel):
    role: Role | None = None
    status: Status | None = None


class RegistrationOut(BaseModel):
    open: bool
    challenge: str
    bits: int


class RegisterOut(auth.RecoverOut):
    role: Role


class ProfileOut(BaseModel):
    id: int
    login: str
    name: str
    role: Role
    timezone: str
    legacy: bool  # открыты ли прежние курсы на прежнем сайте
    created_at: str


class InviteCreated(BaseModel):
    id: int
    code: str
    path: str
    expires_at: str


class InviteRow(BaseModel):
    id: int
    note: str
    created_at: str
    expires_at: str
    used_at: str | None
    revoked_at: str | None
    used_by: str | None
    status: Literal["active", "used", "revoked", "expired"]


class InvitesOut(BaseModel):
    invites: list[InviteRow]


def iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def known_timezone(conn, name: str) -> bool:
    return conn.execute("select 1 from pg_timezone_names where name = %s", (name,)).fetchone() is not None


def check_timezone(conn, name: str) -> None:
    if not known_timezone(conn, name):
        raise HTTPException(422, "Неизвестный часовой пояс.")


def take_invite(conn, code: str, user_id: int) -> None:
    """Приглашение срабатывает один раз: отметка ставится одним запросом, второй человек её уже не получит."""
    row = conn.execute(
        "update teacher_invites set used_by = %s, used_at = now()"
        " where code_hash = %s and used_at is null and revoked_at is null and expires_at > now() returning id",
        (user_id, auth.token_hash(code.strip())),
    ).fetchone()
    if not row:
        raise HTTPException(410, "Приглашение не действует: истекло, отозвано или уже использовано. Попроси новое.")
    conn.execute("update users set role = 'teacher' where id = %s", (user_id,))
    audit(conn, user_id, "invite.accept", "invite", row[0])


def make_accounts_router(db: Callable, require_user: Callable) -> APIRouter:
    router = APIRouter(prefix="/api/v1")
    puzzle = Puzzle(PUZZLE_BITS)
    registrations = Window(20, 3600, "С этого адреса слишком много регистраций. Попробуй через час.")

    def require_admin(user: dict = Depends(require_user)) -> dict:
        if not access.can_administrate(user):
            raise HTTPException(403, "Это может только администратор.")
        return user

    # ---- регистрация ----
    @router.get("/auth/registration", response_model=RegistrationOut)
    def registration():
        return {"open": registration_open(), "challenge": puzzle.issue(), "bits": puzzle.bits}

    @router.post("/auth/register", response_model=RegisterOut)
    def register(body: RegisterRequest, request: Request):
        invited = bool(body.invite.strip())
        if not invited and not registration_open():
            raise HTTPException(403, "Регистрация пока закрыта.")
        ip = client_ip(request)
        registrations.check(ip)
        login = auth.check_login(body.login)
        auth.check_password(body.password)
        if not puzzle.solved(body.challenge, body.answer):
            raise HTTPException(400, "Не получилось проверить браузер. Обнови страницу и попробуй ещё раз.")
        registrations.add(ip)
        recovery = auth.new_recovery()
        password_hash, recovery_hash = auth.hash_secret(body.password), auth.hash_secret(recovery)
        with db() as conn, conn.transaction():
            # пояс берёт браузер, а не человек: незнакомый базе не мешает завести аккаунт
            timezone = body.timezone if known_timezone(conn, body.timezone) else DEFAULT_TIMEZONE
            row = conn.execute(
                "insert into users (login, password_hash, recovery_hash, display_name, timezone) values (%s, %s, %s, %s, %s)"
                " on conflict (login) do nothing returning id",
                (login, password_hash, recovery_hash, body.name, timezone),
            ).fetchone()
            if not row:
                raise HTTPException(409, "Такой логин уже занят.")
            if invited:  # не сработало — аккаунт тоже не создаётся
                take_invite(conn, body.invite, row[0])
            token = auth.open_session(conn, row[0])
        return {"token": token, "login": login, "recovery": recovery, "role": "teacher" if invited else "student"}

    # ---- профиль ----
    def profile(conn, user_id: int) -> dict:
        r = conn.execute(
            "select id, login, display_name, role, timezone, legacy_access, created_at from users where id = %s", (user_id,)
        ).fetchone()
        return {"id": r[0], "login": r[1], "name": r[2], "role": r[3], "timezone": r[4], "legacy": r[5], "created_at": iso(r[6])}

    @router.get("/me", response_model=ProfileOut)
    def me(user: dict = Depends(require_user)):
        with db() as conn:
            return profile(conn, user["id"])

    @router.patch("/me", response_model=ProfileOut)
    def edit_me(body: ProfilePatch, user: dict = Depends(require_user)):
        with db() as conn, conn.transaction():
            if body.timezone is not None:
                check_timezone(conn, body.timezone)
            conn.execute(
                "update users set display_name = coalesce(%s, display_name), timezone = coalesce(%s, timezone) where id = %s",
                (body.name, body.timezone, user["id"]),
            )
            return profile(conn, user["id"])

    # ---- приглашения преподавателей ----
    @router.post("/invites/accept", response_model=ProfileOut)
    def accept_invite(body: InviteAccept, user: dict = Depends(require_user)):
        with db() as conn, conn.transaction():
            conn.execute("select pg_advisory_xact_lock(%s::int)", (ACCOUNTS_LOCK_ID,))
            role = conn.execute("select role from users where id = %s", (user["id"],)).fetchone()[0]
            if role != "student":  # приглашение остаётся для того, кому оно нужно
                raise HTTPException(409, "Ты уже можешь создавать курсы, приглашение не нужно.")
            take_invite(conn, body.code, user["id"])
            return profile(conn, user["id"])

    @router.post("/admin/invites", response_model=InviteCreated)
    def create_invite(body: InviteCreate, admin: dict = Depends(require_admin)):
        code = secrets.token_urlsafe(24)
        with db() as conn, conn.transaction():
            row = conn.execute(
                "insert into teacher_invites (code_hash, note, created_by, expires_at)"
                " values (%s, %s, %s, now() + make_interval(days => %s::int)) returning id, expires_at",
                (auth.token_hash(code), clean_name(body.note), admin["id"], INVITE_DAYS),
            ).fetchone()
            audit(conn, admin["id"], "invite.create", "invite", row[0])
        return {"id": row[0], "code": code, "path": f"/invite/{code}", "expires_at": iso(row[1])}

    @router.get("/admin/invites", response_model=InvitesOut)
    def list_invites(admin: dict = Depends(require_admin)):
        with db() as conn:
            rows = conn.execute(
                "select i.id, i.note, i.created_at, i.expires_at, i.used_at, i.revoked_at, u.login,"
                " case when i.used_at is not null then 'used' when i.revoked_at is not null then 'revoked'"
                "      when i.expires_at <= now() then 'expired' else 'active' end"
                " from teacher_invites i left join users u on u.id = i.used_by order by i.id desc limit 200"
            ).fetchall()
        return {"invites": [{"id": r[0], "note": r[1], "created_at": iso(r[2]), "expires_at": iso(r[3]), "used_at": iso(r[4]),
                             "revoked_at": iso(r[5]), "used_by": r[6], "status": r[7]} for r in rows]}

    @router.delete("/admin/invites/{invite_id}", response_model=auth.Ok)
    def revoke_invite(invite_id: int, admin: dict = Depends(require_admin)):
        with db() as conn, conn.transaction():
            row = conn.execute(
                "update teacher_invites set revoked_at = now() where id = %s and used_at is null and revoked_at is null returning id",
                (invite_id,),
            ).fetchone()
            if not row:
                raise HTTPException(404, "Такого действующего приглашения нет.")
            audit(conn, admin["id"], "invite.revoke", "invite", invite_id)
        return {"ok": True}

    # ---- аккаунты ----
    user_cols = "id, login, display_name, role, status, legacy_access, created_at"

    def user_row(r) -> dict:
        return {"id": r[0], "login": r[1], "name": r[2], "role": r[3], "status": r[4], "legacy": r[5], "created_at": iso(r[6])}

    @router.get("/admin/users")
    def list_users(q: str = Query("", max_length=64), role: Role | None = None, status: Status | None = None,
                   limit: int = Query(50, ge=1, le=200), offset: int = Query(0, ge=0, le=1_000_000),
                   admin: dict = Depends(require_admin)):
        where = ("(%(q)s = '' or position(lower(%(q)s) in login) > 0 or position(lower(%(q)s) in lower(display_name)) > 0)"
                 " and (%(role)s::text is null or role = %(role)s) and (%(status)s::text is null or status = %(status)s)")
        args = {"q": q.strip(), "role": role, "status": status, "limit": limit, "offset": offset}
        with db() as conn:
            total = conn.execute(f"select count(*) from users where {where}", args).fetchone()[0]
            rows = conn.execute(f"select {user_cols} from users where {where} order by id limit %(limit)s offset %(offset)s",
                                args).fetchall()
        return {"total": total, "users": [user_row(r) for r in rows]}

    @router.patch("/admin/users/{user_id}")
    def edit_user(user_id: int, body: UserPatch, admin: dict = Depends(require_admin)):
        with db() as conn, conn.transaction():
            conn.execute("select pg_advisory_xact_lock(%s::int)", (ACCOUNTS_LOCK_ID,))
            row = conn.execute("select role, status from users where id = %s", (user_id,)).fetchone()
            if not row:
                raise HTTPException(404, "Такого аккаунта нет.")
            role, status = body.role or row[0], body.status or row[1]
            if row == ("admin", "active") and (role, status) != ("admin", "active"):
                others = conn.execute(
                    "select count(*) from users where role = 'admin' and status = 'active' and id <> %s", (user_id,)
                ).fetchone()[0]
                if not others:
                    raise HTTPException(409, "Это последний администратор. Сначала назначь другого.")
            if role != row[0]:
                audit(conn, admin["id"], "user.role", "user", user_id, before=row[0], after=role)
            if status != row[1]:
                audit(conn, admin["id"], "user.status", "user", user_id, before=row[1], after=status)
            if status == "blocked":
                conn.execute("delete from sessions where user_id = %s", (user_id,))
            saved = conn.execute(f"update users set role = %s, status = %s where id = %s returning {user_cols}",
                                 (role, status, user_id)).fetchone()
        return user_row(saved)

    @router.post("/admin/users/{user_id}/recovery")
    def new_recovery(user_id: int, admin: dict = Depends(require_admin)):
        """Прежний код перестаёт действовать; пароль и входы не меняются, пока человек не введёт новый код."""
        code = auth.new_recovery()
        hashed = auth.hash_secret(code)
        with db() as conn, conn.transaction():
            row = conn.execute(
                "update users set recovery_hash = %s, failed = 0, locked_until = null where id = %s returning login", (hashed, user_id)
            ).fetchone()
            if not row:
                raise HTTPException(404, "Такого аккаунта нет.")
            audit(conn, admin["id"], "user.recovery", "user", user_id)
        return {"login": row[0], "recovery": code}

    @router.get("/admin/audit")
    def list_audit(limit: int = Query(50, ge=1, le=200), before: int | None = Query(None, ge=1), admin: dict = Depends(require_admin)):
        with db() as conn:
            rows = conn.execute(
                "select a.id, a.at, u.login, a.action, a.target_type, a.target_id, a.details from audit_log a"
                " left join users u on u.id = a.actor_id where (%s::bigint is null or a.id < %s) order by a.id desc limit %s",
                (before, before, limit),
            ).fetchall()
        return {"entries": [{"id": r[0], "at": iso(r[1]), "actor": r[2], "action": r[3], "target_type": r[4], "target_id": r[5],
                             "details": r[6]} for r in rows]}

    return router
