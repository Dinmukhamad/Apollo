"""Фокус-блоки аккаунта: один блок на весь сайт — Python-курс и английский (public/focus.js).

Блоки лежат по дням: таблица user_focus — аккаунт, дата, список блоков. Сайт присылает дни, в которых что-то изменилось;
сервер объединяет их со своими так же, как сайт объединяет две копии (законченный блок остаётся законченным, потом
побеждает более поздняя копия, у чисел — большее), и возвращает получившиеся дни. Так две вкладки или два устройства
не затирают друг друга.

Блок: s — начало (мс, он же номер), m — длина (мин), f — секунды учёбы, a — секунды вне сайта, n — уходы,
r — run | stop | broken | done, t — до какого момента учёба посчитана (мс), w — с какого момента никого нет на сайте,
ok — до какого момента отлучка по ссылке считается учёбой, c — секунды учёбы по курсам, k — минуты, уже начисленные курсам.

GET /api/focus — дни за последние KEEP_DAYS суток; PUT /api/focus {"days": {"YYYY-MM-DD": [блоки]}} — объединить и вернуть.
Проверка и объединение не зависят от FastAPI и базы: их же берёт подменный сервер браузерных тестов (tests/ui/common.py).
"""
import math
import re
from datetime import date

FOCUS_SCHEMA = [
    """
    create table if not exists user_focus (
        user_id integer not null references users(id) on delete cascade,
        day date not null,
        blocks jsonb not null,
        updated_at timestamptz not null default now(),
        primary key (user_id, day)
    )
    """,
]
FOCUS_LOCK_ID = 4402  # pg_advisory_xact_lock(FOCUS_LOCK_ID, user_id): сохранения блоков аккаунта — строго по одному
KEEP_DAYS = 400       # сколько суток отдаёт GET (история серии на сайте короче)
MAX_DAYS = 62         # дней в одном сохранении
MAX_BLOCKS = 60       # блоков в одном дне
RESULTS = ("run", "stop", "broken", "done")
END = {"stop": 1, "broken": 2, "done": 3}  # законченный блок не возвращается в run
COURSE = re.compile(r"^[a-z]{2}$")
MS_TOP = 10 ** 14     # миллисекунды: до 5138 года


def _num(v, top: float) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v) and 0 <= v <= top


def clean_block(raw) -> dict:
    """Блок, как его пишет focus.js; если что-то не так — ValueError с объяснением."""
    if not isinstance(raw, dict):
        raise ValueError("блок — не объект")
    s, m, r = raw.get("s"), raw.get("m"), raw.get("r")
    if not (isinstance(s, int) and not isinstance(s, bool) and 0 < s < MS_TOP):
        raise ValueError("нет начала блока")
    if not (isinstance(m, int) and not isinstance(m, bool) and 1 <= m <= 180):
        raise ValueError("неверная длина блока")
    if r not in RESULTS:
        raise ValueError("неверный итог блока")
    out = {"s": s, "m": m}
    # f сайт держит не больше m·60; запас в секунду — на дробную арифметику браузера
    for key, top in (("f", m * 60 + 1), ("a", 2 * 86400), ("n", 100000), ("t", MS_TOP), ("w", MS_TOP), ("ok", MS_TOP)):
        v = raw.get(key, 0)
        if not _num(v, top):
            raise ValueError(f"неверное поле {key}")
        out[key] = v
    out["f"] = min(out["f"], m * 60)
    out["n"] = int(out["n"])
    out["r"] = r
    out["t"] = out["t"] or s
    for key in ("c", "k"):
        if key not in raw:
            continue
        v = raw[key]
        if not isinstance(v, dict) or len(v) > 8 or not all(isinstance(c, str) and COURSE.match(c) and _num(x, 2 * 86400) for c, x in v.items()):
            raise ValueError(f"неверное поле {key}")
        out[key] = dict(v)
    return out


def merge_block(a: dict, b: dict) -> dict:
    """Две копии одного блока: законченная — над идущей, потом более поздняя (t), у чисел — большее. Как mergeBlock в focus.js."""
    ea, eb = END.get(a["r"], 0), END.get(b["r"], 0)
    if bool(ea) != bool(eb):
        a_wins = ea > eb
    elif a["t"] != b["t"]:
        a_wins = a["t"] > b["t"]
    else:
        a_wins = ea >= eb
    out = dict(a if a_wins else b)
    for key in ("f", "a", "n", "t"):
        out[key] = max(a[key], b[key])
    for key in ("c", "k"):
        if key in a or key in b:
            per = dict(a.get(key) or {})
            for course, v in (b.get(key) or {}).items():
                per[course] = max(per.get(course, 0), v)
            out[key] = per
    return out


def merge_day(x: list, y: list) -> list:
    """Блоки двух копий одного дня: по номеру (s), одинаковые — объединены, по порядку начала."""
    by: dict[int, dict] = {}
    for blk in [*x, *y]:
        by[blk["s"]] = merge_block(by[blk["s"]], blk) if blk["s"] in by else blk
    return sorted(by.values(), key=lambda blk: blk["s"])


def clean_days(raw) -> dict[str, list]:
    """Присланные дни: дата → проверенные блоки. Неверный день или блок — ValueError (сервер отвечает 422 и базу не трогает)."""
    if not isinstance(raw, dict) or len(raw) > MAX_DAYS:
        raise ValueError(f"Дни фокус-блоков — объект, не больше {MAX_DAYS} дней за раз.")
    out = {}
    for day, blocks in raw.items():
        try:
            ok = isinstance(day, str) and len(day) == 10 and date.fromisoformat(day).isoformat() == day
        except ValueError:
            ok = False
        if not ok or not isinstance(blocks, list) or len(blocks) > MAX_BLOCKS:
            raise ValueError(f"Неверный день фокус-блоков: {day}.")
        try:
            out[day] = merge_day([], [clean_block(b) for b in blocks])
        except ValueError as e:
            raise ValueError(f"Неверный фокус-блок за {day}: {e}.") from None
    return out


def make_focus_router(db, require_user):
    """db() — соединение с базой (как в server/main.py), require_user — зависимость входа."""
    from fastapi import APIRouter, Depends, HTTPException
    from psycopg.types.json import Jsonb
    from pydantic import BaseModel

    class FocusRequest(BaseModel):
        days: dict

    router = APIRouter()

    @router.get("/api/focus")
    def get_focus(user: dict = Depends(require_user)):
        with db() as conn:
            rows = conn.execute(
                f"select day, blocks from user_focus where user_id = %s and day >= current_date - {KEEP_DAYS} order by day",
                (user["id"],),
            ).fetchall()
        return {"days": {d.isoformat(): blocks for d, blocks in rows}}

    @router.put("/api/focus")
    def put_focus(body: FocusRequest, user: dict = Depends(require_user)):
        """Объединяет присланные дни с теми, что в базе, и возвращает их (только присланные)."""
        try:
            days = clean_days(body.days)
        except ValueError as e:
            raise HTTPException(422, str(e))
        if not days:
            return {"days": {}}
        out = {}
        with db() as conn, conn.transaction():
            conn.execute("select pg_advisory_xact_lock(%s, %s)", (FOCUS_LOCK_ID, user["id"]))
            rows = conn.execute(
                "select day, blocks from user_focus where user_id = %s and day = any(%s)",
                (user["id"], [date.fromisoformat(d) for d in days]),
            ).fetchall()
            have = {d.isoformat(): blocks for d, blocks in rows}
            for day, blocks in days.items():
                merged = merge_day(have.get(day, []), blocks)
                conn.execute(
                    "insert into user_focus (user_id, day, blocks) values (%s, %s, %s)"
                    " on conflict (user_id, day) do update set blocks = excluded.blocks, updated_at = now()",
                    (user["id"], date.fromisoformat(day), Jsonb(merged)),
                )
                out[day] = merged
        return {"days": out}

    return router
