"""Pairing-token check with a lockout, so the secret cannot be guessed by brute force."""
from __future__ import annotations

import hmac
import time
from typing import Callable


class Gate:
    def __init__(self, token: str, max_fail: int = 5, base_lock: float = 60.0, max_lock: float = 900.0,
                 clock: Callable[[], float] = time.monotonic):
        if len(token) < 32:
            raise ValueError("pairing token is too short")
        self._token = token.encode()
        self._max_fail = max_fail
        self._base = base_lock
        self._max = max_lock
        self._clock = clock
        self._fails = 0
        self._rounds = 0
        self._until = 0.0

    def locked_for(self) -> float:
        """Seconds until another attempt is accepted (0 when open)."""
        return max(0.0, self._until - self._clock())

    def check(self, candidate: object) -> bool:
        # While locked, even the right token is refused: a guesser learns nothing from timing or retries.
        if self.locked_for() > 0:
            return False
        ok = isinstance(candidate, str) and hmac.compare_digest(candidate.encode(), self._token)
        if ok:
            self._fails = 0
            self._rounds = 0
            return True
        self._fails += 1
        if self._fails >= self._max_fail:
            self._fails = 0
            self._until = self._clock() + min(self._max, self._base * (2 ** self._rounds))
            self._rounds += 1
        return False
