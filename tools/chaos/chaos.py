"""Injecteur d'incidents NotaDesk.

Usage : docker compose run --rm chaos <commande> [arguments]

    latency on|off            +0,8 à 2 s sur la recherche de `dossiers`
    errors on|off             30 % de 503 sur `documents`
    cascade on|off            `documents` répond en 5 s : timeouts + retries de `gateway`
    saturation on|off         `dossiers` fuit des connexions Postgres jusqu'à max_connections
    memleak on|off            fuite mémoire dans `documents` jusqu'à l'OOMKill (~5-8 min)
    crash                     `documents` s'arrête et reste tombé
    deploy <svc> <version> [--bad]   annotation de déploiement Grafana (+ régression si --bad)
    mystery                   active un scénario au hasard, sans le dire
    reveal                    affiche le scénario mystère (formateur)
    reset                     désactive tout
    status                    état des services et des scénarios
    mcp-token                 crée un service account Grafana « Viewer » et affiche son token
    smoke                     lance tests/smoke.py
"""

from __future__ import annotations

import argparse
import json
import os
import random
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import httpx

CHAOS_TOKEN = os.getenv("CHAOS_TOKEN", "formation")
GRAFANA_URL = os.getenv("GRAFANA_URL", "http://lgtm:3000")
GRAFANA_AUTH = ("admin", os.getenv("GRAFANA_ADMIN_PASSWORD", "formation"))
STATE_DIR = Path(os.getenv("STATE_DIR", "/state"))
MYSTERY_FILE = STATE_DIR / "mystery.txt"

SERVICES = {
    "gateway": "http://gateway:8080",
    "dossiers": "http://dossiers:8000",
    "documents": "http://documents:8000",
}
# commande -> (service ciblé, scénario côté service)
SCENARIOS = {
    "latency": ("dossiers", "latency"),
    "errors": ("documents", "errors"),
    "cascade": ("documents", "cascade"),
    "saturation": ("dossiers", "saturation"),
    "memleak": ("documents", "memleak"),
    "crash": ("documents", "crash"),
}
MYSTERY_POOL = ("latency", "errors", "cascade", "saturation", "memleak", "regression")
RESTART_HINT = "Pour relancer un service tombé : docker compose up -d documents"


class ChaosError(RuntimeError):
    pass


def _headers() -> dict[str, str]:
    return {"X-Chaos-Token": CHAOS_TOKEN}


def set_scenario(service: str, scenario: str, enabled: bool, params: dict[str, Any] | None = None) -> dict[str, Any]:
    body = {"scenario": scenario, "enabled": enabled, "params": params or {}}
    try:
        r = httpx.post(f"{SERVICES[service]}/admin/chaos", json=body, headers=_headers(), timeout=5)
    except httpx.HTTPError as exc:
        raise ChaosError(f"{service} injoignable ({type(exc).__name__}). {RESTART_HINT}") from exc
    if r.status_code != 200:
        raise ChaosError(f"{service} a refusé la commande : HTTP {r.status_code} {r.text}")
    return r.json()


def get_state(service: str) -> dict[str, Any] | None:
    try:
        r = httpx.get(f"{SERVICES[service]}/admin/chaos", headers=_headers(), timeout=3)
        return r.json() if r.status_code == 200 else None
    except httpx.HTTPError:
        return None


def toggle(command: str, state: str) -> str:
    service, scenario = SCENARIOS[command]
    enabled = state == "on"
    set_scenario(service, scenario, enabled)
    return f"{command} {'activé' if enabled else 'désactivé'} sur {service}"


def crash() -> str:
    set_scenario("documents", "crash", True)
    return f"documents va s'arrêter dans 1 s et restera arrêté. {RESTART_HINT}"


def annotate(service: str, version: str, bad: bool) -> None:
    body = {
        "time": int(time.time() * 1000),
        "tags": ["deploy", service, version],
        "text": f"Déploiement de {service} en version {version}",
    }
    try:
        r = httpx.post(f"{GRAFANA_URL}/api/annotations", json=body, auth=GRAFANA_AUTH, timeout=5)
    except httpx.HTTPError as exc:
        raise ChaosError(f"Grafana injoignable : {exc}") from exc
    if r.status_code != 200:
        raise ChaosError(f"annotation refusée : HTTP {r.status_code} {r.text}")


def deploy(service: str, version: str, bad: bool) -> str:
    if service not in SERVICES:
        raise ChaosError(f"service inconnu : {service} (choix : {', '.join(SERVICES)})")
    annotate(service, version, bad)
    if not bad:
        return f"annotation de déploiement créée : {service} {version}"
    mode = random.choice(["latency", "errors"])
    set_scenario(service, "regression", True, {"mode": mode, "version": version})
    return f"annotation créée : {service} {version} (et une régression silencieuse est active)"


def mystery() -> str:
    choice = random.choice(MYSTERY_POOL)
    if choice == "regression":
        service = random.choice(list(SERVICES))
        mode = random.choice(["latency", "errors"])
        set_scenario(service, "regression", True, {"mode": mode})
        secret = f"régression silencieuse ({mode}) sur {service}, sans annotation de déploiement"
    else:
        service, scenario = SCENARIOS[choice]
        set_scenario(service, scenario, True)
        secret = f"{choice} sur {service}"
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    MYSTERY_FILE.write_text(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {secret}\n", encoding="utf-8")
    return "Un scénario mystère est actif. À vous de trouver lequel ! (formateur : `chaos reveal`)"


def reveal() -> str:
    if not MYSTERY_FILE.exists():
        return "Aucun scénario mystère actif."
    return "Scénario mystère : " + MYSTERY_FILE.read_text(encoding="utf-8").strip()


def reset() -> str:
    lines = []
    for service, url in SERVICES.items():
        try:
            httpx.post(f"{url}/admin/chaos", json={"reset": True}, headers=_headers(), timeout=5).raise_for_status()
            lines.append(f"  {service:<10} réinitialisé")
        except httpx.HTTPError:
            lines.append(f"  {service:<10} INJOIGNABLE ({RESTART_HINT})")
    MYSTERY_FILE.unlink(missing_ok=True)
    return "Reset :\n" + "\n".join(lines)


def status() -> str:
    hidden = MYSTERY_FILE.exists()
    lines = ["Service     État        Scénarios actifs"]
    for service in SERVICES:
        state = get_state(service)
        if state is None:
            lines.append(f"{service:<11} ARRÊTÉ      -   ({RESTART_HINT})")
            continue
        if hidden:
            lines.append(f"{service:<11} en ligne    (masqué : exercice mystère en cours)")
            continue
        active = ", ".join(
            f"{name}({json.dumps(p, ensure_ascii=False)})" if p else name for name, p in state["active"].items()
        )
        lines.append(f"{service:<11} en ligne    {active or 'aucun'}")
    if MYSTERY_FILE.exists():
        lines.append("Un scénario mystère est actif (`chaos reveal` pour le voir).")
    return "\n".join(lines)


def mcp_token() -> str:
    name = "claude-mcp-lecture"
    with httpx.Client(base_url=GRAFANA_URL, auth=GRAFANA_AUTH, timeout=10) as client:
        found = client.get("/api/serviceaccounts/search", params={"query": name}).raise_for_status().json()
        existing = [sa for sa in found.get("serviceAccounts", []) if sa["name"] == name]
        if existing:
            sa_id = existing[0]["id"]
        else:
            sa_id = client.post("/api/serviceaccounts", json={"name": name, "role": "Viewer"}).raise_for_status().json()["id"]
        token = client.post(
            f"/api/serviceaccounts/{sa_id}/tokens", json={"name": f"{name}-{int(time.time())}"}
        ).raise_for_status().json()["key"]
    return (
        f"Service account « {name} » (rôle Viewer) prêt.\n"
        f"Token (à copier dans la config MCP, il ne sera plus affiché) :\n\n{token}\n"
    )


def smoke(extra: list[str]) -> int:
    return subprocess.call([sys.executable, "/tests/smoke.py", *extra])


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="chaos", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("latency", "errors", "cascade", "saturation", "memleak"):
        sub.add_parser(name).add_argument("state", choices=["on", "off"])
    for name in ("crash", "mystery", "reveal", "reset", "status", "mcp-token"):
        sub.add_parser(name)
    dep = sub.add_parser("deploy")
    dep.add_argument("service", choices=list(SERVICES))
    dep.add_argument("version")
    dep.add_argument("--bad", action="store_true", help="active aussi une régression silencieuse")
    sm = sub.add_parser("smoke")
    sm.add_argument("args", nargs=argparse.REMAINDER)
    return parser


def run(args: argparse.Namespace) -> str:
    if args.command in ("latency", "errors", "cascade", "saturation", "memleak"):
        return toggle(args.command, args.state)
    handlers = {
        "crash": crash,
        "mystery": mystery,
        "reveal": reveal,
        "reset": reset,
        "status": status,
        "mcp-token": mcp_token,
    }
    if args.command == "deploy":
        return deploy(args.service, args.version, args.bad)
    return handlers[args.command]()


def main() -> int:
    args = build_parser().parse_args()
    if args.command == "smoke":
        return smoke(args.args)
    try:
        print(run(args))
    except (ChaosError, httpx.HTTPError) as exc:
        print(f"Erreur : {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
