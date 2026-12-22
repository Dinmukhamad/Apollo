"""Назначить администратора платформы прямо в базе. Нужно один раз — для первого; остальных назначает он сам на сайте.

Запускает только владелец базы, на своём компьютере:

    DATABASE_URL='postgresql://…' python3 tools/make_admin.py            # покажет аккаунты и роли
    DATABASE_URL='postgresql://…' python3 tools/make_admin.py ЛОГИН      # сделает ЛОГИН администратором

DATABASE_URL — та же строка, что в настройках сервиса на Render (Environment → DATABASE_URL).
Пароль и прогресс не меняются, действие записывается в журнал.
"""
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import psycopg  # noqa: E402

from server.accounts import audit  # noqa: E402
from server.auth import norm_login  # noqa: E402


def main(argv: list[str]) -> int:
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        print("Нет DATABASE_URL. Скопируй строку подключения из Render (Environment) или Neon и запусти так:\n"
              "  DATABASE_URL='postgresql://…' python3 tools/make_admin.py ЛОГИН")
        return 2
    with psycopg.connect(url) as conn:
        try:
            users = conn.execute("select login, role, status from users order by id").fetchall()
        except (psycopg.errors.UndefinedColumn, psycopg.errors.UndefinedTable):
            print("В базе ещё нет ролей: сначала запусти новую версию сервера, она применит миграции.")
            return 1
        if len(argv) < 2:
            print("\n".join(f"{login}: {role}{', заблокирован' if status == 'blocked' else ''}" for login, role, status in users)
                  or "Нет ни одного аккаунта.")
            print("Дальше: python3 tools/make_admin.py ЛОГИН")
            return 0
        login = norm_login(argv[1])
        found = next((u for u in users if u[0] == login), None)
        if not found:
            print(f"Логина «{login}» нет. Запусти без логина, чтобы увидеть список.")
            return 1
        if found[2] == "blocked":
            print(f"Аккаунт «{login}» заблокирован, администратором он стать не может.")
            return 1
        if found[1] == "admin":
            print(f"«{login}» уже администратор.")
            return 0
        user_id = conn.execute("update users set role = 'admin' where login = %s returning id", (login,)).fetchone()[0]
        audit(conn, None, "user.role", "user", user_id, before=found[1], after="admin", by="tools/make_admin.py")
    print(f"Готово: «{login}» — администратор.")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
