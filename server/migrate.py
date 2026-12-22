"""Нумерованные миграции базы: файлы server/migrations/NNNN_название.sql.

Сервер применяет новые при запуске, по порядку, каждую в своей транзакции; применённые записаны в schema_migrations.
Два сервера, запущенные одновременно (так Render меняет версию), не мешают друг другу: работает один, второй ждёт.
Применённый файл менять нельзя — сервер это заметит и не запустится. Нужна правка — добавь следующий файл.

До отключения прежнего сайта миграции только добавляют: он работает на той же базе.
"""
import hashlib
import re
from pathlib import Path

MIGRATIONS = Path(__file__).resolve().parent / "migrations"
NAME_RE = re.compile(r"^(\d{4})_[a-z0-9_]+\.sql$")
MIGRATE_LOCK_ID = 4410  # pg_advisory_xact_lock

TABLE = """
create table if not exists schema_migrations (
    version integer primary key,
    name text not null,
    checksum text not null,
    applied_at timestamptz not null default now()
)
"""


def load(folder: Path = MIGRATIONS) -> list[tuple[int, str, str]]:
    """(номер, имя файла, текст) по порядку. Номера идут подряд с 1: пропуск или повтор — ошибка."""
    found = []
    for file in sorted(folder.glob("*.sql")):
        match = NAME_RE.match(file.name)
        if not match:
            raise RuntimeError(f"Миграция {file.name}: имя должно быть вида 0001_name.sql")
        found.append((int(match[1]), file.name, file.read_text(encoding="utf-8")))
    if [v for v, _, _ in found] != list(range(1, len(found) + 1)):
        raise RuntimeError("Миграции должны идти подряд с 0001: " + ", ".join(n for _, n, _ in found))
    return found


def migrate(conn, folder: Path = MIGRATIONS) -> list[str]:
    """Применяет новые миграции и возвращает их имена."""
    applied = []
    for version, name, sql in load(folder):
        checksum = hashlib.sha256(sql.replace("\r\n", "\n").encode()).hexdigest()
        with conn.transaction():
            conn.execute("select pg_advisory_xact_lock(%s::int)", (MIGRATE_LOCK_ID,))
            conn.execute(TABLE)
            row = conn.execute("select checksum from schema_migrations where version = %s", (version,)).fetchone()
            if row:
                if row[0] != checksum:
                    raise RuntimeError(f"Миграция {name} изменилась после применения. Верни файл и добавь новую.")
                continue
            conn.execute(sql)
            conn.execute("insert into schema_migrations (version, name, checksum) values (%s, %s, %s)", (version, name, checksum))
            applied.append(name)
    return applied
