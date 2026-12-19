"""Новый пароль для аккаунта Apollo прямо в базе — когда забыт и пароль, и код восстановления.

Запускает только владелец базы, на своём компьютере:

    DATABASE_URL='postgresql://…' python3 tools/reset_password.py            # покажет логины в базе
    DATABASE_URL='postgresql://…' python3 tools/reset_password.py ЛОГИН      # новый пароль для ЛОГИНА

DATABASE_URL — та же строка, что в настройках сервиса на Render (Environment → DATABASE_URL)
или в Neon (Connection string). Новый пароль вводится два раза и на экране не виден.
Скрипт ставит пароль, выдаёт новый код восстановления (показывается один раз — сохрани его),
снимает блокировку после неверных попыток и закрывает все прежние входы. Прогресс не трогает.
"""
import getpass
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import psycopg  # noqa: E402

from server.auth import PASSWORD_MIN, PASSWORD_MAX, hash_secret, new_recovery, norm_login  # noqa: E402


def main(argv: list[str]) -> int:
    url = os.environ.get("DATABASE_URL", "").strip()
    if not url:
        print("Нет DATABASE_URL. Скопируй строку подключения из Render (Environment) или Neon и запусти так:\n"
              "  DATABASE_URL='postgresql://…' python3 tools/reset_password.py ЛОГИН")
        return 2
    with psycopg.connect(url) as conn:
        logins = [r[0] for r in conn.execute("select login from users order by id").fetchall()]
        if len(argv) < 2:
            print("Логины в базе: " + (", ".join(logins) if logins else "нет ни одного аккаунта"))
            print("Дальше: python3 tools/reset_password.py ЛОГИН")
            return 0
        login = norm_login(argv[1])
        row = conn.execute("select id from users where login = %s", (login,)).fetchone()
        if not row:
            print(f"Логина «{login}» нет. Логины в базе: " + (", ".join(logins) if logins else "нет ни одного"))
            return 1
        while True:
            pw = getpass.getpass(f"Новый пароль для {login} (не короче {PASSWORD_MIN} символов): ")
            if not PASSWORD_MIN <= len(pw) <= PASSWORD_MAX:
                print(f"Пароль — от {PASSWORD_MIN} до {PASSWORD_MAX} символов. Ещё раз.")
                continue
            if getpass.getpass("Повтори пароль: ") != pw:
                print("Пароли не совпали. Ещё раз.")
                continue
            break
        recovery = new_recovery()
        with conn.transaction():
            conn.execute(
                "update users set password_hash = %s, recovery_hash = %s, failed = 0, locked_until = null where id = %s",
                (hash_secret(pw), hash_secret(recovery), row[0]),
            )
            conn.execute("delete from sessions where user_id = %s", (row[0],))
    print(f"\nГотово: пароль для «{login}» изменён, все прежние входы закрыты.")
    print(f"Новый код восстановления (показывается один раз, сохрани его): {recovery}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
