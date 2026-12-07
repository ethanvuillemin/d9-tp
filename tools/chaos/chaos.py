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
    deploy-mystery [--ecart N]   deux déploiements (annotations à N min d'écart, 3 par défaut),
                              dont un fautif, sans dire lequel
    reveal                    affiche le scénario mystère et arrête le chronomètre (formateur)
    reset                     désactive tout, remet le chronomètre à zéro et supprime
                              les annotations de deploy-mystery
    status                    état des services, des scénarios et du chronomètre

Chronomètre : il démarre au premier incident lancé (`<scénario> on`, `crash`,
`mystery`, `deploy-mystery`, `deploy --bad`) et s'arrête au `reveal`, qui affiche le temps écoulé.
Faites `reveal` AVANT `reset` : `reset` efface le chronomètre.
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
TIMER_FILE = STATE_DIR / "chrono.json"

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
REGRESSION_MODES = {
    "latency": "+300 ms sur toutes les routes",
    "errors": "5 % d'erreurs 500",
}
ENGINE = os.getenv("CHAOS_ENGINE", "docker")   # docker ou podman, fixé par le compose.yml du dossier
# Sous Podman, --no-deps évite de recréer lgtm et postgres (perte des données Grafana).
RESTART_HINT = f"Pour relancer un service tombé : {ENGINE} compose up -d{' --no-deps' if ENGINE == 'podman' else ''} documents"
DEPLOY_MYSTERY_TAG = "deploy-mystery"   # annotations supprimées par `reset`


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


# --------------------------------------------------------------------------
# Chronomètre : chaque commande chaos est un conteneur éphémère, l'heure de
# début est donc stockée dans le volume partagé `chaos-state`, comme le mystère.
# --------------------------------------------------------------------------
def _read_timer() -> dict[str, Any] | None:
    try:
        return json.loads(TIMER_FILE.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


def format_duration(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    h, rest = divmod(total, 3600)
    m, s = divmod(rest, 60)
    if h:
        return f"{h} h {m:02d} min {s:02d} s"
    if m:
        return f"{m} min {s:02d} s"
    return f"{s} s"


def _clock(ts: float) -> str:
    return time.strftime("%H:%M:%S %Z", time.localtime(ts))


def start_timer(label: str) -> str:
    """Démarre le chronomètre s'il ne tourne pas déjà. Renvoie une ligne à afficher."""
    timer = _read_timer()
    if timer and "stop" not in timer:
        elapsed = format_duration(time.time() - timer["start"])
        return f"Chronomètre déjà en cours depuis {elapsed} (incident : {timer['label']})."
    now = time.time()
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    TIMER_FILE.write_text(json.dumps({"start": now, "label": label}, ensure_ascii=False), encoding="utf-8")
    return f"Chronomètre démarré à {_clock(now)}. Il s'arrêtera au `chaos reveal`."


def stop_timer() -> str | None:
    """Arrête le chronomètre (une seule fois) et renvoie le temps écoulé, ou None."""
    timer = _read_timer()
    if not timer:
        return None
    if "stop" not in timer:
        timer["stop"] = time.time()
        TIMER_FILE.write_text(json.dumps(timer, ensure_ascii=False), encoding="utf-8")
    elapsed = format_duration(timer["stop"] - timer["start"])
    return (f"Temps écoulé : {elapsed} "
            f"(de {_clock(timer['start'])} à {_clock(timer['stop'])}, incident : {timer['label']})")


def timer_status() -> str | None:
    timer = _read_timer()
    if not timer:
        return None
    if "stop" in timer:
        return f"Chronomètre arrêté : {format_duration(timer['stop'] - timer['start'])}."
    return f"Chronomètre en cours : {format_duration(time.time() - timer['start'])}."


def toggle(command: str, state: str) -> str:
    service, scenario = SCENARIOS[command]
    enabled = state == "on"
    set_scenario(service, scenario, enabled)
    msg = f"{command} {'activé' if enabled else 'désactivé'} sur {service}"
    if enabled:
        msg += "\n" + start_timer(f"{command} on")
    return msg


def crash() -> str:
    set_scenario("documents", "crash", True)
    return f"documents va s'arrêter dans 1 s et restera arrêté. {RESTART_HINT}\n" + start_timer("crash")


def annotate(service: str, version: str, bad: bool, at: float | None = None, extra_tags: tuple[str, ...] = ()) -> None:
    body = {
        "time": int((time.time() if at is None else at) * 1000),
        "tags": ["deploy", service, version, *extra_tags],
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
    return (f"annotation créée : {service} {version} (et une régression silencieuse est active)\n"
            + start_timer(f"deploy {service} {version} --bad"))


def _random_version() -> str:
    return f"{random.randint(1, 3)}.{random.randint(0, 9)}.{random.choice([0, 0, 1, 2])}"


def deploy_mystery(ecart_min: float = 3.0) -> str:
    """Deux déploiements sur deux services distincts : un sain, un fautif, ordre au hasard.

    Rien n'attend : la régression démarre maintenant. Si le fautif est le second,
    l'annotation saine est antidatée de `ecart_min` ; s'il est le premier,
    l'annotation saine est posée `ecart_min` dans le futur (elle apparaît sur les
    dashboards quand l'heure est atteinte).
    """
    sain, fautif = random.sample(list(SERVICES), 2)
    v_sain, v_fautif = _random_version(), _random_version()
    while v_fautif == v_sain:
        v_fautif = _random_version()
    mode = random.choice(list(REGRESSION_MODES))
    now = time.time()
    fautif_en_premier = random.random() < 0.5
    t_sain = now + ecart_min * 60 if fautif_en_premier else now - ecart_min * 60
    # Le chronomètre et la régression démarrent au déploiement fautif (maintenant).
    # La régression d'abord : si le service est injoignable, aucune annotation n'est créée.
    set_scenario(fautif, "regression", True, {"mode": mode, "version": v_fautif})
    annotate(sain, v_sain, False, at=t_sain, extra_tags=(DEPLOY_MYSTERY_TAG,))
    annotate(fautif, v_fautif, True, at=now, extra_tags=(DEPLOY_MYSTERY_TAG,))
    hm = lambda ts: time.strftime("%H:%M", time.localtime(ts))  # noqa: E731
    secret = (f"deploy-mystery : déploiement fautif = {fautif} {v_fautif} à {hm(now)} "
              f"(régression {mode} : {REGRESSION_MODES[mode]}) ; "
              f"déploiement sain = {sain} {v_sain} à {hm(t_sain)} "
              f"({'après' if fautif_en_premier else 'avant'} le fautif)")
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    MYSTERY_FILE.write_text(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {secret}\n", encoding="utf-8")
    ecart_txt = f"{ecart_min:g}"
    return ("Deux déploiements ont eu lieu (annotations Grafana « deploy »). "
            "À vous de trouver lequel pose problème ! (formateur : `chaos reveal`)\n"
            f"Attendez {ecart_txt} minutes avant d'ouvrir Grafana : les deux annotations seront alors visibles.\n"
            + start_timer("deploy-mystery"))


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
    return ("Un scénario mystère est actif. À vous de trouver lequel ! (formateur : `chaos reveal`)\n"
            + start_timer("mystery"))


def reveal() -> str:
    if MYSTERY_FILE.exists():
        text = "Scénario mystère : " + MYSTERY_FILE.read_text(encoding="utf-8").strip()
    else:
        text = "Aucun scénario mystère actif."
    elapsed = stop_timer()
    if elapsed:
        text += "\n" + elapsed
    return text


def reset() -> str:
    lines = []
    for service, url in SERVICES.items():
        try:
            httpx.post(f"{url}/admin/chaos", json={"reset": True}, headers=_headers(), timeout=5).raise_for_status()
            lines.append(f"  {service:<10} réinitialisé")
        except httpx.HTTPError:
            lines.append(f"  {service:<10} INJOIGNABLE ({RESTART_HINT})")
    MYSTERY_FILE.unlink(missing_ok=True)
    TIMER_FILE.unlink(missing_ok=True)
    lines.append("  chronomètre remis à zéro")
    lines.append("  " + delete_mystery_annotations())
    return "Reset :\n" + "\n".join(lines)


def delete_mystery_annotations() -> str:
    """Supprime les annotations posées par `deploy-mystery` (y compris celle placée dans le futur)."""
    try:
        with httpx.Client(base_url=GRAFANA_URL, auth=GRAFANA_AUTH, timeout=5) as client:
            found = client.get("/api/annotations", params={"tags": DEPLOY_MYSTERY_TAG, "limit": 1000}).raise_for_status().json()
            for a in found:
                client.delete(f"/api/annotations/{a['id']}").raise_for_status()
    except httpx.HTTPError as exc:
        return f"annotations deploy-mystery : non supprimées (Grafana injoignable : {type(exc).__name__})"
    return f"annotations deploy-mystery supprimées : {len(found)}"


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
    chrono = timer_status()
    if chrono:
        lines.append(chrono)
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
    dm = sub.add_parser("deploy-mystery")
    dm.add_argument("--ecart", type=float, default=3.0, help="minutes entre les deux annotations (3 par défaut)")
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
    if args.command == "deploy-mystery":
        return deploy_mystery(args.ecart)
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
