"""Endpoint d'injection d'incidents, partagé par les trois services.

Ce module est IDENTIQUE dans les variantes `start` et `solution` : il ne fait
pas partie de l'atelier d'instrumentation. Il expose :

    GET  /admin/chaos   -> état courant (scénarios actifs et leurs paramètres)
    POST /admin/chaos   -> {"scenario": "latency", "enabled": true, "params": {...}}
                           ou {"reset": true}

Les deux routes exigent l'en-tête `X-Chaos-Token`. L'état vit en mémoire : un
redémarrage du conteneur le remet à zéro.
"""

from __future__ import annotations

import asyncio
import os
import random
import threading
from collections.abc import Callable
from types import MappingProxyType
from typing import Any

from fastapi import APIRouter, FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

CHAOS_TOKEN = os.getenv("CHAOS_TOKEN", "formation")

# Régression silencieuse activée par `chaos deploy ... --bad`.
REGRESSION_LATENCY_S = 0.3
REGRESSION_ERROR_RATE = 0.05
UNTOUCHED_PATHS = ("/health", "/admin/")

Hook = Callable[[bool, dict[str, Any]], None]


class ChaosRequest(BaseModel):
    scenario: str | None = None
    enabled: bool = True
    params: dict[str, Any] = Field(default_factory=dict)
    reset: bool = False


class ChaosState:
    """État des scénarios d'un service. Chaque modification remplace le dict
    (pas de mutation en place), ce qui rend les lectures concurrentes sûres."""

    def __init__(self, service: str, supported: set[str], hooks: dict[str, Hook] | None = None):
        self.service = service
        self.supported = frozenset(supported | {"regression"})
        self._hooks = dict(hooks or {})
        self._active: MappingProxyType[str, dict[str, Any]] = MappingProxyType({})
        self._lock = threading.Lock()

    def is_on(self, scenario: str) -> bool:
        return scenario in self._active

    def params(self, scenario: str) -> dict[str, Any]:
        return dict(self._active.get(scenario, {}))

    def snapshot(self) -> dict[str, Any]:
        return {
            "service": self.service,
            "supported": sorted(self.supported),
            "active": {name: dict(p) for name, p in self._active.items()},
        }

    def set(self, scenario: str, enabled: bool, params: dict[str, Any] | None = None) -> None:
        if scenario not in self.supported:
            raise ValueError(f"scénario inconnu pour {self.service}: {scenario}")
        with self._lock:
            current = dict(self._active)
            if enabled:
                current[scenario] = dict(params or {})
            else:
                current.pop(scenario, None)
            self._active = MappingProxyType(current)
        hook = self._hooks.get(scenario)
        if hook is not None:
            hook(enabled, dict(params or {}))

    def reset(self) -> None:
        for scenario in list(self._active):
            self.set(scenario, False)


def _check_token(token: str | None) -> None:
    if token != CHAOS_TOKEN:
        raise HTTPException(status_code=401, detail="X-Chaos-Token invalide")


def build_router(state: ChaosState) -> APIRouter:
    router = APIRouter()

    # async : ces routes ne doivent pas attendre un thread libre (service saturé).
    @router.get("/admin/chaos")
    async def get_chaos(x_chaos_token: str | None = Header(default=None)) -> dict[str, Any]:
        _check_token(x_chaos_token)
        return state.snapshot()

    @router.post("/admin/chaos")
    async def post_chaos(body: ChaosRequest, x_chaos_token: str | None = Header(default=None)) -> dict[str, Any]:
        _check_token(x_chaos_token)
        if body.reset:
            state.reset()
        elif body.scenario:
            try:
                state.set(body.scenario, body.enabled, body.params)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=str(exc)) from exc
        else:
            raise HTTPException(status_code=400, detail="préciser 'scenario' ou 'reset'")
        return state.snapshot()

    return router


def install(app: FastAPI, state: ChaosState) -> None:
    """Ajoute les routes /admin/chaos et la régression `deploy --bad`."""
    app.include_router(build_router(state))

    @app.middleware("http")
    async def regression_middleware(request: Request, call_next):
        if state.is_on("regression") and not request.url.path.startswith(UNTOUCHED_PATHS):
            mode = state.params("regression").get("mode", "latency")
            if mode == "latency":
                await asyncio.sleep(REGRESSION_LATENCY_S)
            elif random.random() < REGRESSION_ERROR_RATE:
                return JSONResponse({"detail": "erreur interne"}, status_code=500)
        return await call_next(request)
