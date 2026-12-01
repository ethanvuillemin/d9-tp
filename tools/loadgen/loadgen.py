"""Générateur de charge NotaDesk : asyncio + httpx, sans Locust.

Trafic pondéré (70 % lectures, 20 % recherches, 10 % documents), arrivées
aléatoires (loi de Poisson) et motif « diurne » accéléré : une journée dure
DAY_PERIOD_S secondes (30 min par défaut), le débit oscille autour de RPS.
"""

from __future__ import annotations

import asyncio
import logging
import math
import os
import random
import time
from collections import Counter

import httpx

TARGET = os.getenv("TARGET", "http://gateway:8080")
RPS = float(os.getenv("RPS", "8"))
DAY_PERIOD_S = float(os.getenv("DAY_PERIOD_S", "1800"))
DIURNAL_AMPLITUDE = 0.5          # débit entre 0.4x et 1.4x de RPS
MAX_IN_FLIGHT = 60               # on n'empile pas des milliers de requêtes en cas d'incident
REPORT_EVERY_S = 30
REQUEST_TIMEOUT_S = 15.0
NB_DOSSIERS, NB_DOCUMENTS = 2000, 6000
SEARCH_TERMS = ("Vasselot", "Trémaud", "Quillebeuf", "Fréneau", "Castagnol", "Ploquin", "Rivelaine",
                "ND-2024-001", "ND-2025-0", "Gerbaudel", "Sauvignac", "zzz-introuvable")

logging.basicConfig(level=logging.INFO, format="%(asctime)s loadgen %(message)s")
log = logging.getLogger("loadgen")
logging.getLogger("httpx").setLevel(logging.WARNING)


def pick_request() -> tuple[str, str]:
    """Renvoie (catégorie, chemin) selon la pondération du trafic."""
    roll = random.random()
    if roll < 0.60:
        # Distribution « longue traîne » : certains dossiers sont très consultés (cache chaud).
        dossier = min(NB_DOSSIERS, int(random.paretovariate(1.2)) * 7)
        return "lecture", f"/api/dossiers/{max(1, dossier)}"
    if roll < 0.70:
        return "liste", f"/api/dossiers?limit=20&offset={random.randrange(0, 200, 20)}"
    if roll < 0.90:
        return "recherche", f"/api/dossiers?q={random.choice(SEARCH_TERMS)}"
    if roll < 0.97:
        return "documents", f"/api/dossiers/{random.randint(1, NB_DOSSIERS)}/documents"
    return "pdf", f"/api/documents/{random.randint(1, NB_DOCUMENTS)}/pdf"


def current_rate(started: float) -> float:
    phase = 2 * math.pi * (time.monotonic() - started) / DAY_PERIOD_S
    return max(0.1, RPS * (0.9 + DIURNAL_AMPLITUDE * math.sin(phase)))


async def fire(client: httpx.AsyncClient, sem: asyncio.Semaphore, stats: Counter) -> None:
    category, path = pick_request()
    try:
        response = await client.get(path)
        stats[f"{category}:{response.status_code // 100}xx"] += 1
    except httpx.HTTPError as exc:
        stats[f"{category}:{type(exc).__name__}"] += 1
    finally:
        sem.release()


async def report(stats: Counter, started: float) -> None:
    while True:
        await asyncio.sleep(REPORT_EVERY_S)
        snapshot = dict(stats)
        stats.clear()
        log.info("débit cible %.1f req/s | %s", current_rate(started), snapshot)


async def main() -> None:
    log.info("cible %s, %.1f req/s en moyenne, journée de %.0f s", TARGET, RPS, DAY_PERIOD_S)
    started = time.monotonic()
    stats: Counter = Counter()
    sem = asyncio.Semaphore(MAX_IN_FLIGHT)
    tasks: set[asyncio.Task] = set()
    limits = httpx.Limits(max_connections=MAX_IN_FLIGHT)
    async with httpx.AsyncClient(base_url=TARGET, timeout=REQUEST_TIMEOUT_S, limits=limits) as client:
        asyncio.create_task(report(stats, started))
        while True:
            await asyncio.sleep(random.expovariate(current_rate(started)))
            if sem.locked():
                stats["abandon:file_pleine"] += 1
                continue
            await sem.acquire()
            task = asyncio.create_task(fire(client, sem, stats))
            tasks.add(task)
            task.add_done_callback(tasks.discard)


if __name__ == "__main__":
    asyncio.run(main())
