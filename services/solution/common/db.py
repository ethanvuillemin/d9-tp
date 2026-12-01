"""Accès Postgres partagé (identique dans les deux variantes)."""

from __future__ import annotations

import os

from psycopg.rows import dict_row
from psycopg_pool import ConnectionPool

DATABASE_URL = os.getenv("DATABASE_URL", "postgresql://postgres:tp@postgres:5432/notadesk")
POOL_MIN_SIZE = 2
# max_connections=30 côté Postgres : 5 + 5 pour les deux services laisse de la
# marge... jusqu'à ce que le scénario « saturation » la consomme.
POOL_MAX_SIZE = int(os.getenv("DB_POOL_MAX_SIZE", "5"))
POOL_TIMEOUT_S = 3.0


def make_pool() -> ConnectionPool:
    return ConnectionPool(
        DATABASE_URL,
        min_size=POOL_MIN_SIZE,
        max_size=POOL_MAX_SIZE,
        timeout=POOL_TIMEOUT_S,
        kwargs={"row_factory": dict_row, "autocommit": True},
        open=True,
    )
