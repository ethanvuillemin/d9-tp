"""documents : métadonnées des pièces jointes et génération (simulée) de PDF."""

from __future__ import annotations

import asyncio
import hashlib
import logging
import os
import random
import threading
import time
from typing import Any

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse
from opentelemetry import metrics, trace

from common import chaos, db, telemetry

telemetry.setup()
log = logging.getLogger("documents")
tracer = trace.get_tracer("notadesk.documents")
meter = metrics.get_meter("notadesk.documents")
pdf_generes = meter.create_counter("notadesk.pdf.generes", description="PDF générés")

ERROR_RATE = 0.30
CASCADE_DELAY_S = 5.0
MEMLEAK_CHUNK_BYTES = int(os.getenv("MEMLEAK_CHUNK_BYTES", str(256 * 1024)))
MEMLEAK_INTERVAL_S = 1.0
PDF_ROUNDS_PER_PAGE = 2500
KO_PER_PAGE = 60

pool = db.make_pool()

# --- Scénario « memleak » : un cache qui ne se vide jamais ---------------------
_leak: list[bytes] = []
_leak_stop = threading.Event()


def _leak_forever() -> None:
    while not _leak_stop.wait(MEMLEAK_INTERVAL_S):
        _leak.append(os.urandom(MEMLEAK_CHUNK_BYTES))


def _on_memleak(enabled: bool, _params: dict[str, Any]) -> None:
    if enabled:
        _leak_stop.clear()
        threading.Thread(target=_leak_forever, name="memleak", daemon=True).start()
    else:
        _leak_stop.set()
        _leak.clear()


def _on_crash(enabled: bool, _params: dict[str, Any]) -> None:
    if enabled:
        log.critical("arrêt brutal du processus (scénario crash)")
        # Laisse partir la réponse HTTP et les logs, puis meurt sans prévenir.
        threading.Timer(1.0, os._exit, args=(1,)).start()


app = FastAPI(title="NotaDesk documents")
chaos_state = chaos.ChaosState(
    "documents",
    supported={"errors", "cascade", "memleak", "crash"},
    hooks={"memleak": _on_memleak, "crash": _on_crash},
)
chaos.install(app, chaos_state)


@app.middleware("http")
async def chaos_middleware(request: Request, call_next):
    if request.url.path.startswith("/documents"):
        if chaos_state.is_on("cascade"):
            await asyncio.sleep(CASCADE_DELAY_S)
        if chaos_state.is_on("errors") and random.random() < ERROR_RATE:
            log.error("service temporairement indisponible", extra={"path": request.url.path})
            return JSONResponse({"detail": "service temporairement indisponible"}, status_code=503)
    return await call_next(request)


telemetry.instrument_app(app)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/documents")
def list_documents(dossier_id: int = Query(..., gt=0)) -> list[dict[str, Any]]:
    with pool.connection() as conn:
        return conn.execute(
            "SELECT id, dossier_id, nom_fichier, type_piece, taille_ko, depose_le::text AS depose_le"
            " FROM documents WHERE dossier_id = %s ORDER BY depose_le",
            (dossier_id,),
        ).fetchall()


@app.get("/documents/count")
def count_documents(dossier_id: int = Query(..., gt=0)) -> dict[str, int]:
    with pool.connection() as conn:
        row = conn.execute("SELECT count(*) AS n FROM documents WHERE dossier_id = %s", (dossier_id,)).fetchone()
    return {"dossier_id": dossier_id, "count": row["n"]}


def _render_pdf(document: dict[str, Any]) -> tuple[int, str]:
    """Simulation CPU d'un rendu PDF : hachages successifs, proportionnels à la taille."""
    pages = max(1, document["taille_ko"] // KO_PER_PAGE)
    digest = document["nom_fichier"].encode()
    for _ in range(pages * PDF_ROUNDS_PER_PAGE):
        digest = hashlib.sha256(digest).digest()
    return pages, digest.hex()[:16]


@app.get("/documents/{document_id}/pdf")
def render_pdf(document_id: int) -> dict[str, Any]:
    with pool.connection() as conn:
        document = conn.execute(
            "SELECT id, nom_fichier, taille_ko FROM documents WHERE id = %s", (document_id,)
        ).fetchone()
    if document is None:
        raise HTTPException(status_code=404, detail="document introuvable")
    with tracer.start_as_current_span("generation_pdf") as span:
        started = time.perf_counter()
        pages, empreinte = _render_pdf(document)
        span.set_attribute("notadesk.pdf.pages", pages)
    pdf_generes.add(1)
    log.info("PDF généré", extra={"document_id": document_id, "pages": pages,
                                  "duration_ms": round((time.perf_counter() - started) * 1000)})
    return {"document_id": document_id, "pages": pages, "empreinte": empreinte}
