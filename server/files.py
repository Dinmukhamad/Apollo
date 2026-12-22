"""Файлы курсов: картинки, документы, обложки.

Хранилище спрятано за классом Chunks: сейчас это таблица file_chunks в PostgreSQL. Чтобы перейти на S3-совместимое,
достаточно другого класса с теми же четырьмя методами.

Файл приходит частями по CHUNK байт (тело запроса к API — до 3 МБ). Когда пришла последняя, сервер смотрит на содержимое:
тип определяет он сам, а не имя файла и не браузер. SVG и HTML картинками не считаются, документы отдаются только на скачивание.
Тег <img> не умеет присылать вход, поэтому в уроке лежат ссылки с подписью: их получает только тот, кому открыт сам урок.
"""
import hashlib
import hmac
import os
import secrets
import time
from pathlib import PurePosixPath
from typing import Iterator, Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import HTTPException, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field

from server.blocks import Line

CHUNK = 2 * 1024 * 1024
MB = 1024 * 1024
MAX_SIZE = {"image": 5 * MB, "file": 20 * MB}
FILES_LOCK_ID = 4412  # pg_advisory_xact_lock(FILES_LOCK_ID, owner_id): место считается и занимается по одному
DAY = 24 * 3600

OFFICE = "application/vnd.openxmlformats-officedocument."
ZIP = {".zip": "application/zip", ".docx": OFFICE + "wordprocessingml.document", ".xlsx": OFFICE + "spreadsheetml.sheet",
       ".pptx": OFFICE + "presentationml.presentation"}
TEXT = {".txt", ".md", ".csv", ".py", ".sql", ".json", ".ipynb"}
ALLOWED = "PDF, DOCX, XLSX, PPTX, ZIP, TXT, MD, CSV, PY, SQL, JSON, IPYNB"


class FileIn(BaseModel):
    name: Line = Field(min_length=1, max_length=200)
    size: int = Field(gt=0)
    kind: Literal["image", "file"]
    width: int | None = Field(None, ge=1, le=20_000)
    height: int | None = Field(None, ge=1, le=20_000)


class FileOut(BaseModel):
    id: UUID
    name: str
    mime: str
    size: int
    width: int | None
    height: int | None
    url: str  # относительно адреса API


class UploadOut(BaseModel):
    id: UUID
    chunk: int   # байт в одной части
    chunks: int


class ChunkOut(BaseModel):
    file: FileOut | None  # готовый файл — после последней части


def quota() -> int:
    try:
        return max(1, int(os.environ.get("FILES_QUOTA_MB", "100"))) * MB
    except ValueError:
        return 100 * MB


def detect(kind: str, name: str, head: bytes) -> str | None:
    """Тип по первым байтам; None — такой файл не принимаем."""
    if kind == "image":
        if head.startswith(b"\x89PNG\r\n\x1a\n"):
            return "image/png"
        if head.startswith(b"\xff\xd8\xff"):
            return "image/jpeg"
        if head[:6] in (b"GIF87a", b"GIF89a"):
            return "image/gif"
        return "image/webp" if head[:4] == b"RIFF" and head[8:12] == b"WEBP" else None
    ext = PurePosixPath(name).suffix.lower()
    if ext == ".pdf":
        return "application/pdf" if b"%PDF-" in head[:1024] else None
    if ext in ZIP:
        return ZIP[ext] if head[:4] in (b"PK\x03\x04", b"PK\x05\x06") else None
    return "text/plain; charset=utf-8" if ext in TEXT and b"\x00" not in head else None


class Chunks:
    """Байты файлов в PostgreSQL."""

    @staticmethod
    def put(conn, file_id: UUID, n: int, data: bytes) -> None:
        conn.execute("insert into file_chunks (file_id, n, data) values (%s, %s, %s)"
                     " on conflict (file_id, n) do update set data = excluded.data", (file_id, n, data))

    @staticmethod
    def get(conn, file_id: UUID, n: int) -> bytes:
        row = conn.execute("select data from file_chunks where file_id = %s and n = %s", (file_id, n)).fetchone()
        return bytes(row[0]) if row else b""

    @staticmethod
    def count(conn, file_id: UUID) -> int:
        return conn.execute("select count(*) from file_chunks where file_id = %s", (file_id,)).fetchone()[0]

    @staticmethod
    def delete(conn, file_id: UUID) -> None:
        conn.execute("delete from file_chunks where file_id = %s", (file_id,))


class Files:
    def __init__(self, db, chunks=Chunks):
        self.db, self.chunks, self._key = db, chunks, None

    # ---- ссылки ----
    def key(self, conn) -> bytes:
        if self._key is None:
            conn.execute("insert into app_secrets (name, value) values ('files', %s) on conflict do nothing", (secrets.token_bytes(32),))
            self._key = bytes(conn.execute("select value from app_secrets where name = 'files'").fetchone()[0])
        return self._key

    def sign(self, conn, file_id: UUID, expires: int) -> str:
        return hmac.new(self.key(conn), f"{file_id}:{expires}".encode(), hashlib.sha256).hexdigest()[:40]

    def out(self, conn, row) -> FileOut:
        # срок один на все сутки: ссылка не меняется при каждом открытии урока, и браузер берёт картинку из кэша
        expires = (int(time.time()) // DAY + 2) * DAY
        return FileOut(id=row[0], name=row[1], mime=row[2], size=row[3], width=row[4], height=row[5],
                       url=f"/api/v1/files/{row[0]}?e={expires}&s={self.sign(conn, row[0], expires)}")

    def ready(self, conn, course_id: UUID, ids) -> dict[str, FileOut]:
        """Готовые файлы этого курса из списка. Чужой файл не попадёт, даже если его номер вписали в урок."""
        ids = list({str(i) for i in ids if i})
        if not ids:
            return {}
        rows = conn.execute("select id, name, mime, size, width, height from files"
                            " where course_id = %s and status = 'ready' and id = any(%s::uuid[])", (course_id, ids)).fetchall()
        return {str(r[0]): self.out(conn, r) for r in rows}

    def covers(self, conn, wanted: dict[UUID, str | None]) -> dict[UUID, FileOut]:
        """Обложки нескольких курсов одним запросом: курс → файл. Чужой файл обложкой не станет."""
        pairs = [(course_id, cover) for course_id, cover in wanted.items() if cover]
        if not pairs:
            return {}
        rows = conn.execute("select f.course_id, f.id, f.name, f.mime, f.size, f.width, f.height from files f"
                            " join unnest(%s::uuid[], %s::uuid[]) as w (course_id, file_id) on w.course_id = f.course_id and w.file_id = f.id"
                            " where f.status = 'ready'", tuple(map(list, zip(*pairs)))).fetchall()
        return {r[0]: self.out(conn, r[1:]) for r in rows}

    # ---- загрузка ----
    def _free_unused(self, conn, owner_id: int) -> None:
        """Файлы старше суток, которых нет ни в черновиках, ни в опубликованных версиях."""
        rows = conn.execute(
            """
            select f.id from files f where f.owner_id = %s and f.created_at < now() - interval '1 day'
              and not exists (select 1 from courses c where c.cover_file_id = f.id and (c.deleted_at is null or c.deleted_at > now() - interval '1 day'))
              and not exists (select 1 from lessons l join courses c on c.id = l.course_id where l.course_id = f.course_id
                              and (c.deleted_at is null or c.deleted_at > now() - interval '1 day')
                              and (l.deleted_at is null or l.deleted_at > now() - interval '1 day')
                              and position(f.id::text in l.blocks::text) > 0)
              and not exists (select 1 from lesson_snapshots s join lessons l on l.id = s.lesson_id where l.course_id = f.course_id
                              and position(f.id::text in s.content::text) > 0)
              and not exists (select 1 from course_versions v where v.course_id = f.course_id
                              and v.outline->>'cover_file_id' = f.id::text)
            """, (owner_id,)).fetchall()
        for (file_id,) in rows:
            self._drop(conn, file_id)

    def create(self, conn, owner_id: int, course_id: UUID, body: FileIn) -> UploadOut:
        if body.size > MAX_SIZE[body.kind]:
            raise HTTPException(413, f"{'Картинка' if body.kind == 'image' else 'Файл'} больше {MAX_SIZE[body.kind] // MB} МБ.")
        name = body.name.replace("\\", "/").rsplit("/", 1)[-1] or "файл"
        if body.kind == "file" and PurePosixPath(name).suffix.lower() not in {".pdf", *ZIP, *TEXT}:
            raise HTTPException(415, f"Такой файл добавить нельзя. Подойдут: {ALLOWED}.")
        conn.execute("select pg_advisory_xact_lock(%s::int, %s::int)", (FILES_LOCK_ID, owner_id))
        used = lambda: conn.execute("select coalesce(sum(size), 0) from files where owner_id = %s", (owner_id,)).fetchone()[0]
        if used() + body.size > quota():
            self._free_unused(conn, owner_id)
            if used() + body.size > quota():
                raise HTTPException(413, f"Место для файлов закончилось: на все курсы — {quota() // MB} МБ. Уменьши файл или дай ссылку на него.")
        file_id = conn.execute(
            "insert into files (owner_id, course_id, name, kind, size, width, height) values (%s, %s, %s, %s, %s, %s, %s) returning id",
            (owner_id, course_id, name, body.kind, body.size, body.width, body.height)).fetchone()[0]
        return UploadOut(id=file_id, chunk=CHUNK, chunks=-(-body.size // CHUNK))

    def put_chunk(self, conn, file_id: UUID, n: int, data: bytes) -> ChunkOut | None:
        """Часть файла. Права на курс уже проверены. None — содержимое не подошло, файл удалён."""
        row = conn.execute("select size, kind, name, status from files where id = %s for update", (file_id,)).fetchone()
        if not row or row[3] != "uploading":
            raise HTTPException(409, "Файл уже загружен.")
        size, kind, name, _ = row
        total = -(-size // CHUNK)
        if not 0 <= n < total or len(data) != min(CHUNK, size - n * CHUNK):
            raise HTTPException(422, "Часть файла не того размера.")
        self.chunks.put(conn, file_id, n, data)
        if self.chunks.count(conn, file_id) < total:
            return ChunkOut(file=None)
        mime = detect(kind, name, self.chunks.get(conn, file_id, 0))
        if not mime:
            self._drop(conn, file_id)
            return None
        saved = conn.execute("update files set status = 'ready', mime = %s where id = %s returning id, name, mime, size, width, height",
                             (mime, file_id)).fetchone()
        return ChunkOut(file=self.out(conn, saved))

    def _drop(self, conn, file_id: UUID) -> None:
        self.chunks.delete(conn, file_id)
        conn.execute("delete from files where id = %s", (file_id,))

    # ---- отдача ----
    def response(self, file_id: UUID, expires: int, signature: str, method: str) -> Response:
        with self.db() as conn:
            good = hmac.compare_digest(signature.encode(), self.sign(conn, file_id, expires).encode())
            row = conn.execute("select name, mime, size, kind from files where id = %s and status = 'ready'", (file_id,)).fetchone() if good else None
        if expires < time.time() or not row:
            raise HTTPException(404, "Ссылка на файл не действует. Обнови страницу.")
        name, mime, size, kind = row
        if kind != "image":
            mime = "application/octet-stream"  # текст Safari открыл бы вместо урока, несмотря на attachment
        headers = {
            "Content-Length": str(size),
            "Cache-Control": f"private, max-age={expires - int(time.time())}, immutable",
            "Content-Disposition": f"{'inline' if kind == 'image' else 'attachment'}; filename*=UTF-8''{quote(name)}",
            "Content-Security-Policy": "default-src 'none'; sandbox",
            "Cross-Origin-Resource-Policy": "cross-origin",
            "X-Content-Type-Options": "nosniff",
        }
        if method == "HEAD":
            return Response(headers=headers, media_type=mime)
        return StreamingResponse(self._read(file_id, -(-size // CHUNK)), headers=headers, media_type=mime)

    def _read(self, file_id: UUID, total: int) -> Iterator[bytes]:
        for n in range(total):  # каждая часть — отдельный короткий запрос: медленный телефон не держит соединение с базой
            with self.db() as conn:
                data = self.chunks.get(conn, file_id, n)
            yield data


async def read_chunk(request: Request) -> bytes:
    """Тело запроса не больше CHUNK, даже если браузер не сообщил размер заранее."""
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > CHUNK:
            raise HTTPException(413, "Часть файла больше 2 МБ.")
    return bytes(data)
