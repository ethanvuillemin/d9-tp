"""Test de bout en bout de l'environnement de TP.

Lancement (depuis la racine du dépôt) :
    docker compose run --rm chaos smoke              # tout
    docker compose run --rm chaos smoke latency crash  # une sélection

Pour chaque scénario : activation, attente du signal attendu dans
Prometheus / Loki / Tempo (via l'API de Grafana, sans contrôle visuel),
90 s maximum, puis `reset`. Code de sortie 0 si tout passe.
"""

from __future__ import annotations

import sys
import time
from collections.abc import Callable
from typing import Any

import httpx

sys.path.insert(0, "/app")
import chaos  # noqa: E402  (le CLI chaos, présent dans l'image)

TIMEOUT_S = 90
POLL_S = 5
DS = f"{chaos.GRAFANA_URL}/api/datasources/proxy/uid"
DOCKER = "/var/run/docker.sock"
DOCUMENTS_CONTAINER = "d9-tp-documents-1"

grafana = httpx.Client(auth=chaos.GRAFANA_AUTH, timeout=20)


# --------------------------------------------------------------------------
# Accès aux backends
# --------------------------------------------------------------------------
def prom(query: str) -> float:
    """Valeur scalaire d'une requête PromQL instantanée (somme des séries, 0 si vide)."""
    r = grafana.get(f"{DS}/prometheus/api/v1/query", params={"query": query}).raise_for_status()
    return sum(float(s["value"][1]) for s in r.json()["data"]["result"])


def loki_count(selector: str, since: float) -> int:
    params = {"query": selector, "start": int(since * 1e9), "end": int(time.time() * 1e9), "limit": 50}
    r = grafana.get(f"{DS}/loki/loki/api/v1/query_range", params=params).raise_for_status()
    return sum(len(stream["values"]) for stream in r.json()["data"]["result"])


def tempo_count(traceql: str, since: float) -> int:
    params = {"q": traceql, "start": int(since), "end": int(time.time()) + 1, "limit": 20}
    r = grafana.get(f"{DS}/tempo/api/search", params=params).raise_for_status()
    return len(r.json().get("traces", []))


def window(since: float) -> str:
    """Fenêtre PromQL couvrant uniquement la période depuis l'activation."""
    return f"{int(time.time() - since) + 1}s"


def http_count(service: str, code: str, since: float) -> float:
    return prom(
        f'sum(increase(http_server_request_duration_seconds_count{{service_name="{service}",'
        f'http_response_status_code="{code}"}}[{window(since)}]))'
    )


# --------------------------------------------------------------------------
# Docker (relance de `documents` après le crash), via le socket monté
# --------------------------------------------------------------------------
def docker(method: str, path: str) -> httpx.Response:
    with httpx.Client(transport=httpx.HTTPTransport(uds=DOCKER), base_url="http://docker", timeout=30) as c:
        return c.request(method, path)


def restart_documents() -> None:
    docker("POST", f"/containers/{DOCUMENTS_CONTAINER}/start")
    deadline = time.time() + 60
    while time.time() < deadline:
        if chaos.get_state("documents") is not None:
            return
        time.sleep(2)
    raise AssertionError("documents ne redémarre pas")


# --------------------------------------------------------------------------
# Moteur de test
# --------------------------------------------------------------------------
def wait_for(description: str, check: Callable[[], bool]) -> float:
    started = time.time()
    while time.time() - started < TIMEOUT_S:
        try:
            if check():
                return time.time() - started
        except httpx.HTTPError as exc:
            print(f"      (requête en échec, on réessaie : {exc})")
        time.sleep(POLL_S)
    raise AssertionError(f"signal absent après {TIMEOUT_S} s : {description}")


def scenario(name: str, activate: Callable[[], Any], signal: str, check: Callable[[float], bool],
             cleanup: Callable[[], Any] = chaos.reset) -> bool:
    print(f"\n▶ {name}")
    since = time.time()
    try:
        print(f"   {activate()}".replace("\n", "\n   "))
        elapsed = wait_for(signal, lambda: check(since))
        print(f"   ✔ {signal} (en {elapsed:.0f} s)")
        return True
    except (AssertionError, chaos.ChaosError, httpx.HTTPError) as exc:
        print(f"   ✘ {exc}")
        return False
    finally:
        cleanup()
        time.sleep(5)


# --------------------------------------------------------------------------
# Vérifications de base
# --------------------------------------------------------------------------
def baseline() -> bool:
    print("▶ socle")
    since = time.time() - 300
    checks = {
        "Grafana répond": lambda: grafana.get(f"{chaos.GRAFANA_URL}/api/health").status_code == 200,
        "les 3 services sont en ligne": lambda: all(chaos.get_state(s) for s in chaos.SERVICES),
        "trace complète gateway → dossiers → postgres dans Tempo": lambda: tempo_count(
            '{resource.service.name="gateway"} >> {resource.service.name="dossiers"} >> {span.db.system="postgresql"}', since) > 0,
        "trace gateway → documents dans Tempo": lambda: tempo_count(
            '{resource.service.name="gateway"} >> {resource.service.name="documents"}', since) > 0,
        "logs Loki porteurs d'un trace_id (corrélation log → trace)": lambda: loki_count(
            '{service_name="dossiers"} | trace_id != ""', since) > 0,
        "métriques RED des 3 services dans Prometheus": lambda: prom(
            "count(count by (service_name) (http_server_request_duration_seconds_count))") >= 3,
        "métriques Postgres, Redis et conteneurs": lambda: prom("postgresql_backends") > 0
        and prom("redis_memory_used_bytes") > 0 and prom("count(container_memory_usage_total_bytes)") > 0,
        "dashboards NotaDesk provisionnés": lambda: len(
            grafana.get(f"{chaos.GRAFANA_URL}/api/search", params={"tag": "notadesk"}).json()) >= 3,
        "règles d'alerte provisionnées": lambda: len(
            grafana.get(f"{chaos.GRAFANA_URL}/api/v1/provisioning/alert-rules").json()) >= 2,
    }
    ok = True
    for label, check in checks.items():
        try:
            elapsed = wait_for(label, check)
            print(f"   ✔ {label}" + (f" (en {elapsed:.0f} s)" if elapsed > 1 else ""))
        except AssertionError as exc:
            print(f"   ✘ {exc}")
            ok = False
    return ok


# --------------------------------------------------------------------------
# Scénarios
# --------------------------------------------------------------------------
def deploy_check(since: float) -> bool:
    annotations = grafana.get(f"{chaos.GRAFANA_URL}/api/annotations",
                              params={"tags": "deploy", "from": int(since * 1000)}).json()
    if not annotations:
        return False
    state = chaos.get_state("gateway") or {"active": {}}
    mode = state["active"].get("regression", {}).get("mode")
    if mode == "latency":
        return tempo_count('{resource.service.name="gateway" && kind=server && duration > 300ms}', since) > 0
    return http_count("gateway", "500", since) > 0


def mystery_check(_since: float) -> bool:
    secret = chaos.reveal()
    masked = "masqué" in chaos.status()
    return secret.startswith("Scénario mystère :") and masked


SCENARIOS: dict[str, tuple[Callable[[], Any], str, Callable[[float], bool], Callable[[], Any]]] = {
    "latency": (lambda: chaos.toggle("latency", "on"),
                "spans `recherche_dossiers` > 800 ms dans Tempo",
                lambda s: tempo_count('{name="recherche_dossiers" && duration > 800ms}', s) > 0, chaos.reset),
    "errors": (lambda: chaos.toggle("errors", "on"),
               "réponses 503 de documents dans Prometheus",
               lambda s: http_count("documents", "503", s) > 0, chaos.reset),
    "cascade": (lambda: chaos.toggle("cascade", "on"),
                "504 de la gateway dans Prometheus + logs de timeout dans Loki",
                lambda s: http_count("gateway", "504", s) > 0
                and loki_count('{service_name="gateway"} | error="timeout"', s) > 0, chaos.reset),
    "saturation": (lambda: chaos.toggle("saturation", "on"),
                   "logs « connexion Postgres impossible » dans Loki",
                   lambda s: loki_count('{service_name="dossiers"} |= "connexion Postgres impossible"', s) > 0, chaos.reset),
    "memleak": (lambda: chaos.toggle("memleak", "on"),
                "mémoire de documents en hausse continue (Prometheus)",
                lambda s: prom(f'deriv(container_memory_usage_total_bytes{{container_name="{DOCUMENTS_CONTAINER}"}}[1m])') > 100_000,
                chaos.reset),
    "crash": (chaos.crash,
              "erreurs 502 de la gateway vers documents (Prometheus) + logs d'appel en échec (Loki)",
              lambda s: http_count("gateway", "502", s) > 0
              and loki_count('{service_name="gateway"} | upstream="http://documents:8000"', s) > 0,
              lambda: (restart_documents(), chaos.reset())),
    "deploy": (lambda: chaos.deploy("gateway", "9.9.9-smoke", bad=True),
               "annotation de déploiement dans Grafana + régression visible",
               deploy_check, chaos.reset),
    "mystery": (chaos.mystery, "scénario caché, visible seulement avec `reveal`", mystery_check, chaos.reset),
}


def main(selected: list[str]) -> int:
    names = selected or list(SCENARIOS)
    unknown = set(names) - set(SCENARIOS)
    if unknown:
        print(f"scénarios inconnus : {', '.join(sorted(unknown))}")
        return 2
    chaos.reset()
    results = {"socle": baseline()}
    for name in names:
        activate, signal, check, cleanup = SCENARIOS[name]
        results[name] = scenario(name, activate, signal, check, cleanup)
    print("\n" + "=" * 50)
    for name, ok in results.items():
        print(f"{'OK   ' if ok else 'ÉCHEC'} {name}")
    return 0 if all(results.values()) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
