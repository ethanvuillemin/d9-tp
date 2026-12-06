# d9-tp — Environnement de TP « Observabilité, SRE & IA appliquée aux incidents »

Une application fictive, **NotaDesk** (gestion de dossiers d'une étude notariale imaginaire), instrumentée avec OpenTelemetry. Elle tourne avec une stack d'observabilité légère et un injecteur d'incidents. Tout se lance en local, avec **Docker** ou avec **Podman** : chaque moteur a son dossier. **Toutes les données sont fictives.**

```
loadgen ──► gateway ──► dossiers ──► postgres
                 │            └────► redis
                 └────► documents ──► postgres
        (toutes les apps) ──OTLP──► otel-collector ──► lgtm (Grafana, Prometheus, Loki, Tempo)
                                                └──(surcouche elastic)──► elasticsearch ◄── kibana
chaos (outil) ──HTTP──► /admin/chaos des services
```

## Démarrage rapide (Windows, PowerShell)

Choisissez **un** dossier selon votre moteur, et tapez toutes les commandes depuis ce dossier.

| Docker Desktop | Podman |
|---|---|
| `cd d9-tp\docker` | `cd d9-tp\podman` |
| `Set-Content .env "APP_VARIANT=start"` | `Set-Content .env "APP_VARIANT=start"` |
| `docker compose up -d` | `podman compose up -d` |
| `docker compose run --rm chaos status` | `podman compose run --rm chaos status` |
| Guide complet : [docker/README.md](docker/README.md) | Guide complet : [podman/README.md](podman/README.md) |

- Grafana : http://localhost:3000 (dossier *NotaDesk*)
- API : http://localhost:8080/api/dossiers/42
- Incidents : `docker compose run --rm chaos --help` (ou `podman compose …`)

Le fichier `.env` se place **dans le dossier du moteur** (`docker\.env` ou `podman\.env`), pas à la racine.

## Documentation

| Pour qui | Document |
|---|---|
| Participants Docker | [docker/README.md](docker/README.md) : installation sous Windows, commandes, dépannage |
| Participants Podman | [podman/README.md](podman/README.md) : machine Podman, installation sous Windows, dépannage |
| Formateur | [docs/GUIDE_FORMATEUR.md](docs/GUIDE_FORMATEUR.md) : chaque scénario, ce qu'on voit, la cause racine |
| Tous | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) : choix techniques, versions, budget RAM mesuré |
| Atelier J1 | [docs/ATELIER_OTEL_DIFF.md](docs/ATELIER_OTEL_DIFF.md) : de `start` à `solution`, pas à pas |
| Claude + MCP | [docs/MCP.md](docs/MCP.md) : accès en lecture seule à Grafana |

## Arborescence

```
docker/                       version Docker : compose.yml, compose.elastic.yml,
                              compose.limits.yml (formateur), .env.example, README.md
podman/                       version Podman : mêmes fichiers, adaptés à Podman
services/{start,solution}/    code des 3 services (sans / avec OpenTelemetry)
tools/chaos                   injecteur d'incidents (CLI en conteneur)
tools/loadgen                 générateur de charge
tools/mcp                     création du token Grafana et exemple de config Claude
otel/                         configurations du collecteur
grafana/                      dashboards, alertes et solutions (non provisionnées)
db/init.sql                   schéma et données fictives
tests/smoke.py                test de bout en bout de tous les scénarios
elastic/                      configuration de la surcouche Elastic
Makefile                      raccourcis formateur (ENGINE=docker par défaut, ENGINE=podman)
```

Le code, la configuration et les dashboards sont **communs** aux deux versions : les fichiers `compose.yml` de `docker/` et `podman/` y renvoient par des chemins `../`. Seuls changent les réglages propres au moteur.

Raccourcis `make` (formateur, Linux/WSL) : `make up`, `make status`, `make smoke`… avec Docker ; ajoutez `ENGINE=podman` pour Podman.
