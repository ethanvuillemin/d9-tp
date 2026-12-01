"""gateway : API publique de NotaDesk. Appelle `dossiers` et `documents` en HTTP."""

from __future__ import annotations

import logging
import os
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any

import anyio
import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from common import chaos, telemetry

telemetry.setup()
log = logging.getLogger("gateway")

DOSSIERS_URL = os.getenv("DOSSIERS_URL", "http://dossiers:8000")
DOCUMENTS_URL = os.getenv("DOCUMENTS_URL", "http://documents:8000")
UPSTREAM_TIMEOUT_S = float(os.getenv("UPSTREAM_TIMEOUT_S", "2.0"))
# Retries NAÏFS, volontairement : 3 tentatives immédiates, sans backoff, sans
# budget de retry ni circuit breaker. C'est ce qui amplifie la cascade.
MAX_ATTEMPTS = 3
# Petit serveur : 20 threads de traitement. Quand l'amont est lent, ils se
# retrouvent tous bloqués en attente et TOUTES les routes ralentissent.
WORKER_THREADS = int(os.getenv("GATEWAY_WORKER_THREADS", "20"))


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    anyio.to_thread.current_default_thread_limiter().total_tokens = WORKER_THREADS
    yield


app = FastAPI(title="NotaDesk gateway", lifespan=lifespan)
chaos_state = chaos.ChaosState("gateway", supported=set())
chaos.install(app, chaos_state)
telemetry.instrument_app(app)


@app.middleware("http")
async def access_log(request: Request, call_next):
    """Une ligne de log par requête API, émise DANS le span serveur : elle porte
    donc le trace_id, et le bouton « Related logs » d'une trace la retrouve."""
    started = time.perf_counter()
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        log.info(
            "requête API traitée",
            extra={"method": request.method, "path": request.url.path, "status": response.status_code,
                   "duration_ms": round((time.perf_counter() - started) * 1000)},
        )
    return response

client = httpx.Client(timeout=UPSTREAM_TIMEOUT_S)


def call_upstream(base_url: str, path: str, params: dict[str, Any] | None = None) -> httpx.Response:
    """GET vers un service interne, avec retries naïfs sur 5xx, timeout et erreur réseau."""
    last_error = "inconnue"
    for attempt in range(1, MAX_ATTEMPTS + 1):
        try:
            response = client.get(f"{base_url}{path}", params=params)
        except httpx.TimeoutException:
            last_error = "timeout"
        except httpx.TransportError as exc:
            last_error = type(exc).__name__
        else:
            if response.status_code < 500:
                return response
            last_error = f"HTTP {response.status_code}"
        log.warning(
            "appel amont en échec",
            extra={"upstream": base_url, "path": path, "attempt": attempt, "error": last_error},
        )
    log.error("service amont indisponible", extra={"upstream": base_url, "path": path, "error": last_error})
    status = 504 if last_error == "timeout" else 502
    raise HTTPException(status_code=status, detail=f"service amont indisponible ({last_error})")


def relay(response: httpx.Response) -> JSONResponse:
    return JSONResponse(response.json(), status_code=response.status_code)


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/dossiers")
def list_dossiers(
    q: str | None = Query(default=None, max_length=100),
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> JSONResponse:
    if q:
        return relay(call_upstream(DOSSIERS_URL, "/dossiers/recherche", {"q": q, "limit": limit}))
    return relay(call_upstream(DOSSIERS_URL, "/dossiers", {"limit": limit, "offset": offset}))


@app.get("/api/dossiers/{dossier_id}")
def get_dossier(dossier_id: int) -> JSONResponse:
    dossier = call_upstream(DOSSIERS_URL, f"/dossiers/{dossier_id}")
    if dossier.status_code != 200:
        return relay(dossier)
    count = call_upstream(DOCUMENTS_URL, "/documents/count", {"dossier_id": dossier_id})
    return JSONResponse({**dossier.json(), "nb_documents": count.json().get("count", 0)})


@app.get("/api/dossiers/{dossier_id}/documents")
def list_documents(dossier_id: int) -> JSONResponse:
    return relay(call_upstream(DOCUMENTS_URL, "/documents", {"dossier_id": dossier_id}))


@app.get("/api/documents/{document_id}/pdf")
def render_pdf(document_id: int) -> JSONResponse:
    return relay(call_upstream(DOCUMENTS_URL, f"/documents/{document_id}/pdf"))
