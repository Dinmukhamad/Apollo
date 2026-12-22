"""Кто что может: одно место для всех прав платформы.

Роли накапливаются: администратор может всё, что преподаватель, преподаватель — всё, что ученик.
Гость — это user = None. Роль берётся из базы при каждом запросе, поэтому её отзыв действует сразу.
"""
from uuid import UUID

from fastapi import HTTPException

RANK = {"student": 1, "teacher": 2, "admin": 3}


def has_role(user: dict | None, role: str) -> bool:
    return user is not None and RANK.get(user.get("role"), 0) >= RANK[role]


def can_view_catalog(user: dict | None) -> bool:
    return True


def can_enroll(user: dict | None) -> bool:
    return has_role(user, "student")


def can_create_course(user: dict | None) -> bool:
    return has_role(user, "teacher")


def can_manage_course(user: dict | None, owner_id: int) -> bool:
    """Менять курс, видеть его учеников и работы. Преподаватель, у которого отобрали роль, свои курсы менять не может."""
    return has_role(user, "admin") or (has_role(user, "teacher") and user["id"] == owner_id)


def can_administrate(user: dict | None) -> bool:
    """Приглашать преподавателей, менять роли, блокировать аккаунты, снимать курсы с публикации."""
    return has_role(user, "admin")


def ensure_course_manager(user: dict | None, owner_id: int | None) -> None:
    """Чужой курс отвечает так же, как несуществующий (owner_id = None): по ответу нельзя узнать, что он есть."""
    if owner_id is None or not can_manage_course(user, owner_id):
        raise HTTPException(404, "Такого курса нет.")


def can_learn(conn, user_id: int, course_id: UUID) -> bool:
    """Открыты ли человеку уроки курса. Решается только здесь: основания доступа (enrollments.access_basis) добавятся сюда же.

    Скрытый курс записанным открыт, снятый администратором закрыт всем."""
    return conn.execute(
        "select 1 from enrollments e join courses c on c.id = e.course_id"
        " where e.user_id = %s and e.course_id = %s and c.status in ('published', 'hidden') and c.deleted_at is null",
        (user_id, course_id)).fetchone() is not None
