"""Библиотека Apollo: свои книги и аудиокниги аккаунта, одна на все курсы.

Всё лежит в базе. Книга или аудиокнига — строка library_items; её файлы — library_files (у книги один файл,
у аудиокниги — главы по порядку); сами байты — library_chunks, частями по CHUNK байт. Частями потому, что тело
одного запроса к API не больше 3 МБ (MAX_BODY_BYTES в main.py), а аудиокнига весит сотни мегабайт: сайт
отправляет файл по частям и может догрузить прерванную загрузку (GET /api/library/files/{id} → missing).
Место аккаунта — LIBRARY_QUOTA_MB (по умолчанию QUOTA_MB_DEFAULT); оно занимается сразу при добавлении книги.

Плеер и читалка берут файл по ссылке с подписью: GET /api/library/files/{id}/link → /api/library/media/{id}?u=…&e=…&s=….
Тег <audio> не умеет присылать заголовок Authorization, поэтому вместо сессии — подпись HMAC на LINK_HOURS часов
(ключ — случайный, лежит в таблице library_secret). Ссылка отдаёт файл по Range — аудио начинает играть сразу
и перематывается, не скачиваясь целиком. Каждая часть читается из базы отдельным коротким запросом:
соединение пула не занято, пока браузер слушает.

Место чтения или прослушивания и закладки — поле state книги (PUT /api/library/{id}/state). В нём время правки at:
правка с другого устройства, сделанная раньше, не затирает более позднюю.

Маршруты (все, кроме media, — только после входа):
    GET    /api/library                         книги, занятое место, квота
    POST   /api/library                         добавить книгу: название, автор, курс и список файлов (без байтов)
    PUT    /api/library/{id}                    поменять название, автора или курс
    PUT    /api/library/{id}/state              место чтения и закладки
    DELETE /api/library/{id}                    удалить книгу со всеми файлами
    GET    /api/library/files/{id}              файл и какие его части ещё не загружены
    PUT    /api/library/files/{id}/chunks/{n}   часть файла: тело запроса — байты
    GET    /api/library/files/{id}/link         ссылка на файл для плеера и читалки
    GET    /api/library/media/{id}              сам файл (с подписью из ссылки), поддерживает Range
"""
import hashlib
import hmac
import json
import math
import os
import re
import secrets
import threading
import time
from typing import Callable
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response, StreamingResponse
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

CHUNK = 2 * 1024 * 1024          # байт в одной части файла (тело запроса к API — до 3 МБ)
QUOTA_MB_DEFAULT = 300            # место под библиотеку одного аккаунта; у бесплатной Neon на всю базу ~0,5 ГБ
MAX_FILE = 2 * 1024 ** 3          # один файл — до 2 ГБ (квота всё равно меньше)
MAX_FILES = 400                   # глав в одной аудиокниге
MAX_STATE = 64 * 1024             # место чтения и закладки одной книги, байт JSON
LINK_HOURS = 12                   # сколько живёт ссылка на файл
STALE_DAYS = 7                    # недогруженная книга удаляется через столько дней
LIBRARY_LOCK_ID = 4405            # pg_advisory_xact_lock(LIBRARY_LOCK_ID, user_id): место считается и занимается по одному
KINDS = ("book", "audio")
COURSES = ("python", "english")
BOOK_TYPES = {
    "application/pdf": "pdf",
    "application/epub+zip": "epub",
    "application/x-fictionbook+xml": "fb2",
    "text/plain": "txt",
}
AUDIO_TYPES = ("audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/opus", "audio/webm", "audio/wav",
               "audio/flac")
RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")

LIBRARY_SCHEMA = [
    """
    create table if not exists library_items (
        id bigserial primary key,
        user_id integer not null references users(id) on delete cascade,
        kind text not null check (kind in ('book', 'audio')),
        title text not null,
        author text not null default '',
        course text,
        state jsonb not null default '{}'::jsonb,
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now()
    )
    """,
    "create index if not exists library_items_user on library_items(user_id)",
    """
    create table if not exists library_files (
        id bigserial primary key,
        item_id bigint not null references library_items(id) on delete cascade,
        user_id integer not null references users(id) on delete cascade,
        pos integer not null,
        name text not null,
        mime text not null,
        size bigint not null check (size > 0),
        seconds real not null default 0,
        chunks integer not null check (chunks > 0),
        received integer not null default 0,
        complete boolean not null default false
    )
    """,
    "create index if not exists library_files_item on library_files(item_id, pos)",
    "create index if not exists library_files_user on library_files(user_id)",
    """
    create table if not exists library_chunks (
        file_id bigint not null references library_files(id) on delete cascade,
        n integer not null,
        data bytea not null,
        primary key (file_id, n)
    )
    """,
    # аудио и книги уже сжаты: не тратить время на попытку сжать их ещё раз, а substring читает только нужный кусок
    "alter table library_chunks alter column data set storage external",
    """
    create table if not exists library_secret (
        id smallint primary key default 1 check (id = 1),
        key bytea not null
    )
    """,
]


def quota() -> int:
    """Место под библиотеку одного аккаунта в байтах."""
    try:
        mb = int(os.environ.get("LIBRARY_QUOTA_MB", QUOTA_MB_DEFAULT))
    except ValueError:
        mb = QUOTA_MB_DEFAULT
    return max(0, mb) * 1024 * 1024


def chunk_count(size: int) -> int:
    return max(1, math.ceil(size / CHUNK))


def chunk_length(size: int, n: int) -> int:
    """Сколько байт должно быть в части n файла размером size."""
    return CHUNK if n < chunk_count(size) - 1 else size - CHUNK * (chunk_count(size) - 1)


def parse_range(header: str | None, size: int) -> tuple[int, int] | None | bool:
    """Range: bytes=a-b → (начало, конец включительно). None — отдать файл целиком, False — диапазон вне файла."""
    if not header:
        return None
    m = RANGE_RE.match(header.strip().replace(" ", ""))
    if not m or (not m.group(1) and not m.group(2)):
        return None  # несколько диапазонов или непонятная запись — целиком, как разрешает RFC 9110
    first, last = m.group(1), m.group(2)
    if not first:  # bytes=-500 — последние 500 байт
        tail = int(last)
        if tail == 0:
            return False
        return max(0, size - tail), size - 1
    start = int(first)
    end = min(int(last), size - 1) if last else size - 1
    if start >= size or end < start:
        return False
    return start, end


# ---- запросы ----
class FileIn(BaseModel):
    name: str = Field(min_length=1, max_length=255)
    mime: str = Field(min_length=1, max_length=80)
    size: int = Field(gt=0, le=MAX_FILE)
    seconds: float = Field(default=0, ge=0, le=200 * 3600)


class ItemIn(BaseModel):
    kind: str
    title: str = Field(min_length=1, max_length=200)
    author: str = Field(default="", max_length=200)
    course: str | None = None
    files: list[FileIn] = Field(min_length=1, max_length=MAX_FILES)


class ItemEdit(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    author: str | None = Field(default=None, max_length=200)
    course: str | None = None  # "" — убрать привязку к курсу


class StateIn(BaseModel):
    state: dict


def clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def check_item(body: ItemIn) -> None:
    if body.kind not in KINDS:
        raise HTTPException(422, "Неизвестный вид: книга (book) или аудиокнига (audio).")
    if body.course is not None and body.course not in COURSES:
        raise HTTPException(422, "Неизвестный курс.")
    if not clean_text(body.title):
        raise HTTPException(422, "Нужно название.")
    if body.kind == "book":
        if len(body.files) != 1:
            raise HTTPException(422, "У книги один файл.")
        if body.files[0].mime not in BOOK_TYPES:
            raise HTTPException(415, "Книга — файл PDF, EPUB, FB2 или TXT.")
    else:
        for f in body.files:
            if f.mime not in AUDIO_TYPES:
                raise HTTPException(415, f"«{f.name}» — не аудио: нужны MP3, M4A/M4B, AAC, OGG, OPUS, WAV или FLAC.")


# ---- база ----
class LibraryStore:
    def __init__(self, db: Callable):
        self.db = db
        self._key: bytes | None = None
        self._lock = threading.Lock()

    # подпись ссылок
    def key(self) -> bytes:
        if self._key is None:
            with self._lock:
                if self._key is None:
                    with self.db() as conn:
                        conn.execute("insert into library_secret (id, key) values (1, %s) on conflict (id) do nothing",
                                     (secrets.token_bytes(32),))
                        self._key = bytes(conn.execute("select key from library_secret where id = 1").fetchone()[0])
        return self._key

    def sign(self, file_id: int, user_id: int, expires: int) -> str:
        mac = hmac.new(self.key(), f"{file_id}.{user_id}.{expires}".encode(), hashlib.sha256).digest()
        return mac[:20].hex()

    # книги
    def _files(self, conn, item_ids: list[int]) -> dict[int, list[dict]]:
        if not item_ids:
            return {}
        rows = conn.execute(
            "select item_id, id, name, mime, size, seconds, chunks, received, complete from library_files"
            " where item_id = any(%s) order by item_id, pos",
            (item_ids,),
        ).fetchall()
        out: dict[int, list[dict]] = {}
        for r in rows:
            out.setdefault(r[0], []).append({"id": r[1], "name": r[2], "mime": r[3], "size": r[4], "seconds": r[5],
                                             "chunks": r[6], "received": r[7], "complete": r[8]})
        return out

    @staticmethod
    def _item(row, files: list[dict]) -> dict:
        return {"id": row[0], "kind": row[1], "title": row[2], "author": row[3], "course": row[4], "state": row[5],
                "created_at": row[6].isoformat(), "updated_at": row[7].isoformat(), "files": files,
                "size": sum(f["size"] for f in files), "seconds": sum(f["seconds"] for f in files),
                "complete": all(f["complete"] for f in files)}

    ITEM_COLS = "id, kind, title, author, course, state, created_at, updated_at"

    def one(self, conn, user_id: int, item_id: int) -> dict:
        row = conn.execute(f"select {self.ITEM_COLS} from library_items where id = %s and user_id = %s",
                           (item_id, user_id)).fetchone()
        if not row:
            raise HTTPException(404, "Такой книги нет в библиотеке.")
        return self._item(row, self._files(conn, [item_id]).get(item_id, []))

    def used(self, conn, user_id: int) -> int:
        return conn.execute("select coalesce(sum(size), 0) from library_files where user_id = %s",
                            (user_id,)).fetchone()[0]

    def list(self, user_id: int) -> dict:
        with self.db() as conn:
            # недогруженное дольше STALE_DAYS дней — брошенная загрузка: место возвращается
            conn.execute(
                "delete from library_items i where i.user_id = %s and i.created_at < now() - make_interval(days => %s)"
                " and exists (select 1 from library_files f where f.item_id = i.id and not f.complete)",
                (user_id, STALE_DAYS),
            )
            rows = conn.execute(f"select {self.ITEM_COLS} from library_items where user_id = %s order by created_at desc",
                                (user_id,)).fetchall()
            files = self._files(conn, [r[0] for r in rows])
            used = self.used(conn, user_id)
        return {"items": [self._item(r, files.get(r[0], [])) for r in rows], "used": used, "quota": quota(),
                "chunk": CHUNK}

    def create(self, user_id: int, body: ItemIn) -> dict:
        check_item(body)
        total = sum(f.size for f in body.files)
        limit = quota()
        with self.db() as conn, conn.transaction():
            conn.execute("select pg_advisory_xact_lock(%s::int, %s::int)", (LIBRARY_LOCK_ID, user_id))
            used = self.used(conn, user_id)
            if used + total > limit:
                free = max(0, limit - used)
                raise HTTPException(413, f"Не хватает места в библиотеке: нужно {mb(total)}, свободно {mb(free)} "
                                         f"из {mb(limit)}. Удали ненужные книги.")
            item_id = conn.execute(
                "insert into library_items (user_id, kind, title, author, course) values (%s, %s, %s, %s, %s)"
                " returning id",
                (user_id, body.kind, clean_text(body.title), clean_text(body.author), body.course),
            ).fetchone()[0]
            for pos, f in enumerate(body.files):
                conn.execute(
                    "insert into library_files (item_id, user_id, pos, name, mime, size, seconds, chunks)"
                    " values (%s, %s, %s, %s, %s, %s, %s, %s)",
                    (item_id, user_id, pos, f.name.strip(), f.mime, f.size, f.seconds, chunk_count(f.size)),
                )
            item = self.one(conn, user_id, item_id)
            used += total
        return {"item": item, "used": used, "quota": limit, "chunk": CHUNK}

    def edit(self, user_id: int, item_id: int, body: ItemEdit) -> dict:
        sets, args = [], []
        if body.title is not None:
            if not clean_text(body.title):
                raise HTTPException(422, "Нужно название.")
            sets.append("title = %s")
            args.append(clean_text(body.title))
        if body.author is not None:
            sets.append("author = %s")
            args.append(clean_text(body.author))
        if body.course is not None:
            if body.course and body.course not in COURSES:
                raise HTTPException(422, "Неизвестный курс.")
            sets.append("course = %s")
            args.append(body.course or None)
        with self.db() as conn, conn.transaction():
            if sets:
                conn.execute(f"update library_items set {', '.join(sets)}, updated_at = now()"
                             " where id = %s and user_id = %s", (*args, item_id, user_id))
            return self.one(conn, user_id, item_id)

    def save_state(self, user_id: int, item_id: int, state: dict) -> dict:
        at = state.get("at")
        if not isinstance(at, (int, float)) or isinstance(at, bool) or not math.isfinite(at) or at <= 0:
            raise HTTPException(422, "В месте чтения нет времени правки (at).")
        if len(json.dumps(state, ensure_ascii=False).encode()) > MAX_STATE:
            raise HTTPException(413, "Слишком много закладок.")
        with self.db() as conn:
            row = conn.execute(
                "update library_items set state = %s where id = %s and user_id = %s"
                " and coalesce((state->>'at')::double precision, 0) <= %s returning state",
                (Jsonb(state), item_id, user_id, float(at)),
            ).fetchone()
            if row:
                return {"state": row[0], "saved": True}
            row = conn.execute("select state from library_items where id = %s and user_id = %s",
                               (item_id, user_id)).fetchone()
        if not row:
            raise HTTPException(404, "Такой книги нет в библиотеке.")
        return {"state": row[0], "saved": False}  # на другом устройстве место новее — сайт возьмёт его

    def delete(self, user_id: int, item_id: int) -> dict:
        with self.db() as conn:
            row = conn.execute("delete from library_items where id = %s and user_id = %s returning id",
                               (item_id, user_id)).fetchone()
            used = self.used(conn, user_id)
        return {"deleted": row is not None, "used": used, "quota": quota()}

    # файлы
    def file(self, conn, user_id: int, file_id: int, lock: bool = False):
        # lock: части одного файла пишутся по одной, иначе две параллельные не увидели бы друг друга при подсчёте
        row = conn.execute("select id, size, chunks, complete, mime, name from library_files"
                           " where id = %s and user_id = %s" + (" for update" if lock else ""),
                           (file_id, user_id)).fetchone()
        if not row:
            raise HTTPException(404, "Такого файла нет в библиотеке.")
        return row

    def missing(self, user_id: int, file_id: int) -> dict:
        with self.db() as conn:
            _, size, chunks, complete, mime, name = self.file(conn, user_id, file_id)
            have = {r[0] for r in conn.execute("select n from library_chunks where file_id = %s", (file_id,))}
        return {"id": file_id, "name": name, "mime": mime, "size": size, "chunks": chunks, "complete": complete,
                "missing": [n for n in range(chunks) if n not in have]}

    def put_chunk(self, user_id: int, file_id: int, n: int, data: bytes) -> dict:
        with self.db() as conn, conn.transaction():
            _, size, chunks, complete, _, _ = self.file(conn, user_id, file_id, lock=True)
            if not 0 <= n < chunks:
                raise HTTPException(422, f"У файла {chunks} частей, части {n} нет.")
            want = chunk_length(size, n)
            if len(data) != want:
                raise HTTPException(422, f"В части {n} должно быть {want} байт, пришло {len(data)}.")
            conn.execute("insert into library_chunks (file_id, n, data) values (%s, %s, %s)"
                         " on conflict (file_id, n) do update set data = excluded.data", (file_id, n, data))
            received = conn.execute("select count(*) from library_chunks where file_id = %s", (file_id,)).fetchone()[0]
            done = received >= chunks
            conn.execute("update library_files set received = %s, complete = %s where id = %s",
                         (received, done, file_id))
        return {"id": file_id, "received": received, "chunks": chunks, "complete": done}

    def link(self, user_id: int, file_id: int) -> dict:
        with self.db() as conn:
            _, size, _, complete, mime, name = self.file(conn, user_id, file_id)
        if not complete:
            raise HTTPException(409, "Файл ещё не загружен до конца.")
        # срок — по границе часа: в течение часа ссылка та же, и браузер берёт уже скачанное из своего кэша
        expires = (int(time.time()) // 3600 + 1 + LINK_HOURS) * 3600
        sig = self.sign(file_id, user_id, expires)
        return {"url": f"/api/library/media/{file_id}?u={user_id}&e={expires}&s={sig}", "expires": expires,
                "size": size, "mime": mime, "name": name}

    def media_head(self, file_id: int, user_id: int):
        with self.db() as conn:
            return conn.execute("select size, mime, name, chunks from library_files"
                                " where id = %s and user_id = %s and complete", (file_id, user_id)).fetchone()

    def read(self, file_id: int, start: int, end: int):
        """Байты start..end (включительно) по частям: каждая часть — отдельный короткий запрос к базе."""
        n = start // CHUNK
        while start <= end:
            offset = start - n * CHUNK
            length = min(CHUNK - offset, end - start + 1)
            with self.db() as conn:
                row = conn.execute("select substring(data from %s for %s) from library_chunks where file_id = %s"
                                   " and n = %s", (offset + 1, length, file_id, n)).fetchone()
            if not row:
                return
            data = bytes(row[0])
            if not data:
                return
            yield data
            start += len(data)
            n += 1


def mb(size: int) -> str:
    value = size / 1048576
    return f"{value:.0f} МБ" if value >= 10 or value == int(value) else f"{value:.1f} МБ".replace(".", ",")


def make_library_router(db: Callable, require_user: Callable) -> APIRouter:
    store = LibraryStore(db)
    router = APIRouter()

    @router.get("/api/library")
    def list_items(user: dict = Depends(require_user)):
        return store.list(user["id"])

    @router.post("/api/library")
    def create(body: ItemIn, user: dict = Depends(require_user)):
        return store.create(user["id"], body)

    @router.put("/api/library/{item_id}")
    def edit(item_id: int, body: ItemEdit, user: dict = Depends(require_user)):
        return store.edit(user["id"], item_id, body)

    @router.put("/api/library/{item_id}/state")
    def state(item_id: int, body: StateIn, user: dict = Depends(require_user)):
        return store.save_state(user["id"], item_id, body.state)

    @router.delete("/api/library/{item_id}")
    def delete(item_id: int, user: dict = Depends(require_user)):
        return store.delete(user["id"], item_id)

    @router.get("/api/library/files/{file_id}")
    def missing(file_id: int, user: dict = Depends(require_user)):
        return store.missing(user["id"], file_id)

    @router.put("/api/library/files/{file_id}/chunks/{n}")
    async def put_chunk(file_id: int, n: int, request: Request, user: dict = Depends(require_user)):
        data = await request.body()
        if len(data) > CHUNK:
            raise HTTPException(413, "Часть файла больше 2 МБ.")
        return await run_in_threadpool(store.put_chunk, user["id"], file_id, n, data)

    @router.get("/api/library/files/{file_id}/link")
    def link(file_id: int, user: dict = Depends(require_user)):
        return store.link(user["id"], file_id)

    @router.api_route("/api/library/media/{file_id}", methods=["GET", "HEAD"])
    def media(file_id: int, request: Request, u: int = 0, e: int = 0, s: str = "", dl: int = 0):
        if e < time.time():
            raise HTTPException(403, "Ссылка устарела: открой книгу ещё раз.")
        if not hmac.compare_digest(s, store.sign(file_id, u, e)):
            raise HTTPException(403, "Неверная ссылка.")
        row = store.media_head(file_id, u)
        if not row:
            raise HTTPException(404, "Такого файла нет в библиотеке.")
        size, mime, name, _ = row
        headers = {
            "Accept-Ranges": "bytes",
            "Cache-Control": f"private, max-age={max(0, e - int(time.time()))}",
            "Content-Disposition": f"{'attachment' if dl else 'inline'}; filename*=UTF-8''{quote(name)}",
            "X-Content-Type-Options": "nosniff",
        }
        span = parse_range(request.headers.get("range"), size)
        if span is False:
            return Response(status_code=416, headers={**headers, "Content-Range": f"bytes */{size}"})
        start, end = span if span else (0, size - 1)
        headers["Content-Length"] = str(end - start + 1)
        status = 206 if span else 200
        if span:
            headers["Content-Range"] = f"bytes {start}-{end}/{size}"
        if request.method == "HEAD":
            return Response(status_code=status, headers=headers, media_type=mime)
        return StreamingResponse(store.read(file_id, start, end), status_code=status, headers=headers, media_type=mime)

    return router
