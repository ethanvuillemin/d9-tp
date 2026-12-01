"""dossiers : CRUD des dossiers clients (Postgres) avec cache Redis."""

from __future__ import annotations

import json
import logging
import os
import random
import threading
import time
from typing import Any

import psycopg
import redis
from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import JSONResponse
from opentelemetry import metrics, trace
from pydantic import BaseModel, Field

from common import chaos, db, telemetry

telemetry.setup()
log = logging.getLogger("dossiers")
tracer = trace.get_tracer("notadesk.dossiers")
meter = metrics.get_meter("notadesk.dossiers")
recherches = meter.create_counter("notadesk.recherches", description="Recherches de dossiers effectuées")
cache_requetes = meter.create_counter("notadesk.cache.requetes", description="Lectures du cache Redis (hit/miss)")

CACHE_TTL_S = 60
LATENCY_MIN_S, LATENCY_MAX_S = 0.8, 2.0
SATURATION_LEAK_INTERVAL_S = 1.0

pool = db.make_pool()
cache = redis.Redis(host=os.getenv("REDIS_HOST", "redis"), socket_timeout=0.5, decode_responses=True)

# --- Scénario « saturation » : connexions Postgres ouvertes et jamais rendues ---
_leaked: list[psycopg.Connection] = []
_leak_lock = threading.Lock()
_last_leak = 0.0


def _on_saturation(enabled: bool, _params: dict[str, Any]) -> None:
    if enabled:
        return
    with _leak_lock:
        for conn in _leaked:
            conn.close()
        _leaked.clear()


def leak_connection_if_saturating() -> None:
    """Bug simulé : un chemin de code contourne le pool, ouvre une connexion à
    chaque requête et en oublie une par seconde. Quand Postgres est plein,
    l'ouverture échoue (« too many clients ») et la requête part en 503."""
    global _last_leak
    if not chaos_state.is_on("saturation"):
        return
    conn = psycopg.connect(db.DATABASE_URL, connect_timeout=3)
    with _leak_lock:
        if time.monotonic() - _last_leak >= SATURATION_LEAK_INTERVAL_S:
            _last_leak = time.monotonic()
            _leaked.append(conn)
            return
    conn.close()


app = FastAPI(title="NotaDesk dossiers")
chaos_state = chaos.ChaosState("dossiers", supported={"latency", "saturation"}, hooks={"saturation": _on_saturation})
chaos.install(app, chaos_state)
telemetry.instrument_app(app)


@app.exception_handler(psycopg.OperationalError)
def database_unavailable(_request, exc: psycopg.OperationalError) -> JSONResponse:
    log.error("connexion Postgres impossible", extra={"error": str(exc).strip()})
    return JSONResponse({"detail": "base de données indisponible"}, status_code=503)


SELECT_DOSSIER = """
    SELECT d.id, d.reference, d.type_acte, d.statut, d.notaire, d.montant::float AS montant,
           d.ouvert_le::text AS ouvert_le, c.id AS client_id,
           c.civilite || ' ' || c.prenom || ' ' || c.nom AS client_nom,
           c.email AS client_email, c.telephone AS client_telephone
    FROM dossiers d JOIN clients c ON c.id = d.client_id
"""


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/dossiers")
def list_dossiers(limit: int = Query(20, ge=1, le=100), offset: int = Query(0, ge=0)) -> list[dict[str, Any]]:
    leak_connection_if_saturating()
    with pool.connection() as conn:
        return conn.execute(SELECT_DOSSIER + " ORDER BY d.id DESC LIMIT %s OFFSET %s", (limit, offset)).fetchall()


@app.get("/dossiers/recherche")
def search_dossiers(q: str = Query(..., min_length=2, max_length=100), limit: int = Query(20, ge=1, le=50)) -> list[dict[str, Any]]:
    leak_connection_if_saturating()
    with tracer.start_as_current_span("search") as span:
        span.set_attribute("dossier.query", q)
        if chaos_state.is_on("latency"):
            time.sleep(random.uniform(LATENCY_MIN_S, LATENCY_MAX_S))
        pattern = f"%{q}%"
        with pool.connection() as conn:
            ids = conn.execute(
                "SELECT d.id FROM dossiers d JOIN clients c ON c.id = d.client_id"
                " WHERE d.reference ILIKE %s OR c.nom ILIKE %s ORDER BY d.id LIMIT %s",
                (pattern, pattern, limit),
            ).fetchall()
            # N+1 VOLONTAIRE : une requête par dossier pour le détail, puis une
            # autre pour compter ses rendez-vous (table sans index).
            results = []
            for row in ids:
                dossier = conn.execute(SELECT_DOSSIER + " WHERE d.id = %s", (row["id"],)).fetchone()
                rdv = conn.execute("SELECT count(*) AS n FROM rendez_vous WHERE dossier_id = %s", (row["id"],)).fetchone()
                results.append({**dossier, "nb_rendez_vous": rdv["n"]})
        span.set_attribute("dossier.results", len(results))
        if not results:
            span.add_event("aucun résultat")
    recherches.add(1, {"resultat": "vide" if not results else "non_vide"})
    log.info("recherche de dossiers", extra={"terme": q, "resultats": len(results)})
    return results


def _cache_get(key: str) -> dict[str, Any] | None:
    try:
        raw = cache.get(key)
    except redis.RedisError as exc:
        log.warning("cache Redis indisponible", extra={"error": str(exc)})
        return None
    cache_requetes.add(1, {"resultat": "hit" if raw else "miss"})
    return json.loads(raw) if raw else None


def _cache_set(key: str, value: dict[str, Any]) -> None:
    try:
        cache.set(key, json.dumps(value, default=str), ex=CACHE_TTL_S)
    except redis.RedisError as exc:
        log.warning("écriture cache impossible", extra={"error": str(exc)})


@app.get("/dossiers/{dossier_id}")
def get_dossier(dossier_id: int) -> dict[str, Any]:
    leak_connection_if_saturating()
    key = f"dossier:{dossier_id}"
    dossier = _cache_get(key)
    if dossier is None:
        with pool.connection() as conn:
            dossier = conn.execute(SELECT_DOSSIER + " WHERE d.id = %s", (dossier_id,)).fetchone()
        if dossier is None:
            raise HTTPException(status_code=404, detail="dossier introuvable")
        _cache_set(key, dossier)
    # Ce log contient des données personnelles : c'est le cas d'usage du
    # processor d'anonymisation du collecteur (jour 2).
    log.info(
        f"Dossier {dossier['reference']} consulté (client {dossier['client_nom']}, "
        f"{dossier['client_email']}, {dossier['client_telephone']})",
        extra={"dossier_id": dossier_id, "client_nom": dossier["client_nom"]},
    )
    return dossier


class DossierCreation(BaseModel):
    reference: str = Field(min_length=3, max_length=40)
    type_acte: str = Field(min_length=3, max_length=40)
    client_id: int = Field(gt=0)
    notaire: str = Field(min_length=3, max_length=80)


class StatutMaj(BaseModel):
    statut: str = Field(pattern="^(ouvert|en_instruction|en_attente_pieces|signature_planifiee|clos)$")


@app.post("/dossiers", status_code=201)
def create_dossier(body: DossierCreation) -> dict[str, Any]:
    with pool.connection() as conn:
        row = conn.execute(
            "INSERT INTO dossiers (reference, type_acte, statut, client_id, notaire, ouvert_le)"
            " VALUES (%s, %s, 'ouvert', %s, %s, current_date) RETURNING id",
            (body.reference, body.type_acte, body.client_id, body.notaire),
        ).fetchone()
    log.info("dossier créé", extra={"dossier_id": row["id"], "reference": body.reference})
    return {"id": row["id"]}


@app.patch("/dossiers/{dossier_id}")
def update_statut(dossier_id: int, body: StatutMaj) -> dict[str, Any]:
    with pool.connection() as conn:
        updated = conn.execute(
            "UPDATE dossiers SET statut = %s, maj_le = now() WHERE id = %s", (body.statut, dossier_id)
        ).rowcount
    if not updated:
        raise HTTPException(status_code=404, detail="dossier introuvable")
    _cache_delete(f"dossier:{dossier_id}")
    return {"id": dossier_id, "statut": body.statut}


@app.delete("/dossiers/{dossier_id}", status_code=204)
def delete_dossier(dossier_id: int) -> None:
    with pool.connection() as conn:
        deleted = conn.execute("DELETE FROM dossiers WHERE id = %s", (dossier_id,)).rowcount
    if not deleted:
        raise HTTPException(status_code=404, detail="dossier introuvable")
    _cache_delete(f"dossier:{dossier_id}")


def _cache_delete(key: str) -> None:
    try:
        cache.delete(key)
    except redis.RedisError as exc:
        log.warning("invalidation cache impossible", extra={"error": str(exc)})
