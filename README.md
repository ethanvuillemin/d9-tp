# d9-tp — Environnement de TP « Observabilité, SRE & IA appliquée aux incidents »

Une application fictive, **NotaDesk** (gestion de dossiers d'une étude notariale imaginaire), instrumentée avec OpenTelemetry. Elle tourne avec une stack d'observabilité légère et un injecteur d'incidents. Tout se lance en local avec Docker Compose. **Toutes les données sont fictives.**

```
loadgen ──► gateway ──► dossiers ──► postgres
                 │            └────► redis
                 └────► documents ──► postgres
        (toutes les apps) ──OTLP──► otel-collector ──► lgtm (Grafana, Prometheus, Loki, Tempo)
                                                └──(surcouche elastic)──► elasticsearch ◄── kibana
chaos (outil) ──HTTP──► /admin/chaos des services
```

## Démarrage rapide

```powershell
docker compose up -d
```

- Grafana : http://localhost:3000 (dossier *NotaDesk*)
- API : http://localhost:8080/api/dossiers/42
- Incidents : `docker compose run --rm chaos --help`

## Documentation

| Pour qui | Document |
|---|---|
| Participants | [docs/README_PARTICIPANT.md](docs/README_PARTICIPANT.md) : installation en 5 étapes, dépannage |
| Formateur | [docs/GUIDE_FORMATEUR.md](docs/GUIDE_FORMATEUR.md) : chaque scénario, ce qu'on voit, la cause racine |
| Tous | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) : choix techniques, versions, budget RAM mesuré |
| Atelier J1 | [docs/ATELIER_OTEL_DIFF.md](docs/ATELIER_OTEL_DIFF.md) : de `start` à `solution`, pas à pas |
| Podman | [docs/PODMAN.md](docs/PODMAN.md) : utiliser Podman au lieu de Docker |
| Claude + MCP | [docs/MCP.md](docs/MCP.md) : accès en lecture seule à Grafana |

## Arborescence

```
docker-compose.yml            stack principale
docker-compose.elastic.yml    surcouche Elasticsearch + Kibana
services/{start,solution}/    code des 3 services (sans / avec OpenTelemetry)
tools/chaos                   injecteur d'incidents (CLI en conteneur)
tools/loadgen                 générateur de charge
tools/mcp                     création du token Grafana et exemple de config Claude
otel/                         configurations du collecteur
grafana/                      dashboards, alertes et solutions (non provisionnées)
db/init.sql                   schéma et données fictives
tests/smoke.py                test de bout en bout de tous les scénarios
```
