"""Защита открытых адресов входа и регистрации: счётчик попыток с одного адреса и задача для браузера.

Всё хранится в памяти процесса: сервер один. После перезапуска счётчики пустые, а выданные задачи недействительны —
сайт просто берёт новую. Если серверов станет несколько, счётчики надо перенести в базу.
"""
import hashlib
import hmac
import secrets
import threading
import time
from collections import deque

from fastapi import HTTPException, Request


def client_ip(request: Request) -> str:
    """За прокси Render адрес посетителя — последний в X-Forwarded-For (его дописывает сам прокси)."""
    forwarded = [a.strip() for a in request.headers.get("x-forwarded-for", "").split(",") if a.strip()]
    return forwarded[-1] if forwarded else (request.client.host if request.client else "?")


class Window:
    """Не больше limit событий с одного ключа за seconds секунд."""

    MAX_KEYS = 10_000

    def __init__(self, limit: int, seconds: int, message: str):
        self.limit, self.seconds, self.message = limit, seconds, message
        self._hits: dict[str, deque] = {}
        self._lock = threading.Lock()

    def _fresh(self, key: str) -> deque | None:
        hits, edge = self._hits.get(key), time.monotonic() - self.seconds
        while hits and hits[0] < edge:
            hits.popleft()
        if hits is not None and not hits:
            del self._hits[key]
            return None
        return hits

    def check(self, key: str) -> None:
        with self._lock:
            if len(self._fresh(key) or ()) >= self.limit:
                raise HTTPException(429, self.message)

    def add(self, key: str) -> None:
        with self._lock:
            if len(self._hits) >= self.MAX_KEYS:  # поток разных адресов не должен занять всю память
                for k in list(self._hits):
                    self._fresh(k)
                while len(self._hits) >= self.MAX_KEYS:
                    del self._hits[next(iter(self._hits))]
            self._hits.setdefault(key, deque()).append(time.monotonic())


class Puzzle:
    """Небольшая задача для браузера вместо капчи: подобрать n, при котором у sha256("задача:n") первые bits бит — нули.

    Человек её не замечает (доли секунды), а массовая регистрация становится дорогой. Каждая задача — на один раз.
    """

    TTL = 10 * 60

    def __init__(self, bits: int):
        self.bits = bits
        self._key = secrets.token_bytes(32)
        self._used: dict[str, float] = {}
        self._lock = threading.Lock()

    def _sign(self, body: str) -> str:
        return hmac.new(self._key, body.encode(), hashlib.sha256).hexdigest()[:32]

    def issue(self) -> str:
        body = f"{int(time.time()) + self.TTL}.{secrets.token_hex(8)}"
        return f"{body}.{self._sign(body)}"

    def solved(self, challenge: str, answer: str) -> bool:
        body, _, sign = challenge.rpartition(".")
        if not hmac.compare_digest(sign.encode(), self._sign(body).encode()):
            return False
        expires, now = int(body.split(".")[0]), time.time()  # подпись верна — значит, строку составили мы
        digest = hashlib.sha256(f"{challenge}:{answer}".encode()).digest()
        if expires < now or int.from_bytes(digest, "big") >> (256 - self.bits):
            return False
        with self._lock:
            self._used = {c: e for c, e in self._used.items() if e >= now}
            if challenge in self._used:
                return False
            self._used[challenge] = expires
        return True
