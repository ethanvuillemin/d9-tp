# Architecture de l'environnement de TP

```
loadgen ──► gateway ──► dossiers ──► postgres
                 │            └────► redis
                 └────► documents ──► postgres
        (toutes les apps) ──OTLP/HTTP──► otel-collector ──► lgtm (Grafana, Prometheus, Loki, Tempo)
                     postgres, redis, docker.sock ──►  │
                                                       └──(surcouche elastic)──► elasticsearch ◄── kibana
chaos (outil, profil "tools") ──HTTP──► /admin/chaos des services ; ──API──► Grafana (annotations, token MCP)
```

## Versions épinglées

Chaque tag a été vérifié sur Docker Hub, avec des manifestes **amd64 et arm64**, le 1er décembre 2026.

| Service | Image | Notes |
|---|---|---|
| lgtm | `grafana/otel-lgtm:0.41.2` | Grafana 13.3.1, Prometheus 3.16, Loki 3.7.10, Tempo 3.1.1, Pyroscope 2.4.4 |
| otel-collector | `otel/opentelemetry-collector-contrib:0.166.0` | |
| postgres | `postgres:16.16-alpine` | |
| redis | `redis:7.4.12-alpine` | |
| gateway, dossiers, documents, loadgen, chaos | `python:3.12.16-slim` (base) | construits localement |
| elasticsearch | `elasticsearch:8.19.26` | surcouche |
| kibana | `kibana:8.19.26` | surcouche |
| MCP (hors compose) | `grafana/mcp-grafana:2.4.0` | voir `MCP.md` |

Paquets Python épinglés : FastAPI 0.165.0, Uvicorn 0.55.0, httpx 0.29.0, psycopg 3.3.9, redis-py 8.2.0, OpenTelemetry SDK 1.45.3 et instrumentations 0.66b3.

## Chemins et options vérifiés (et non devinés)

| Élément | Valeur | Source |
|---|---|---|
| Provisioning Grafana dans lgtm | `/otel-lgtm/grafana/conf/provisioning/{dashboards,datasources,alerting}/` | `docker/Dockerfile` et README de docker-otel-lgtm v0.41.2 (section *Add custom dashboards*) |
| UID des datasources lgtm | `prometheus`, `loki`, `tempo`, `pyroscope` | `docker/grafana-datasources.yaml` v0.41.2 |
| Rôle anonyme Grafana | `GF_AUTH_ANONYMOUS_ORG_ROLE`, `Admin` par défaut dans lgtm | `docker/run-grafana.sh` v0.41.2 |
| Healthcheck lgtm | `/otel-lgtm/docker/healthcheck.sh` (présent dans l'image) | Dockerfile v0.41.2 |
| Prometheus de lgtm | promotion de `service.name`, `service.version`, `deployment.environment`, `container.name`… en labels | `docker/prometheus.yaml` v0.41.2 |
| Mapping de l'exporter Elasticsearch | `otel`, recommandé pour ES ≥ 8.16 (ecs/otel exigent ≥ 8.12) | README `exporter/elasticsearchexporter` v0.166.0 |
| Serveur MCP | `-t stdio` obligatoire (SSE par défaut), `--disable-write`, `GRAFANA_URL`, `GRAFANA_SERVICE_ACCOUNT_TOKEN` | README mcp-grafana v2.4.0 |

## Écarts par rapport au squelette initial, et pourquoi

1. **Un seul `Dockerfile` par variante** (`services/<variante>/Dockerfile`, argument `SERVICE`) au lieu d'un par service. Le build part de `services/<variante>/`, ce qui permet de partager `common/` (chaos, accès base, télémétrie) sans le dupliquer trois fois. Le diff `start` → `solution` reste ainsi concentré sur `common/telemetry.py`.
2. **Images applicatives nommées par variante** (`notadesk-gateway:solution` / `:start`). On passe d'une variante à l'autre sans reconstruire inutilement.
3. **Grafana anonyme en `Editor`, et non `Admin`** (défaut de lgtm). Les participants peuvent éditer et importer des dashboards (atelier SLO), mais pas administrer. Le compte `admin` est protégé par `GRAFANA_ADMIN_PASSWORD`. C'est indispensable pour le futur VPS.
4. **Métriques d'infrastructure par le collecteur**, sans exporter supplémentaire : receivers `postgresql`, `redis` et `docker_stats`. Ça fait zéro conteneur de plus, et les métriques arrivent en OTLP comme le reste. `docker_stats` lit `/var/run/docker.sock` en lecture seule, d'où `user: "0"` sur le collecteur. Les métriques runtime Python (process/GC) n'ont pas été ajoutées : le CPU et la mémoire des conteneurs suffisent aux scénarios et sont plus fidèles (ils voient l'OOM).
5. **`memswap_limit: 160m` sur `documents`**. Sans cette ligne, Docker Desktop laisse le conteneur swapper quand il atteint 160 Mo : la mémoire plafonne vers 147 Mo et l'OOMKill n'arrive jamais. Le problème a été observé pendant les tests.
6. **Healthchecks** sur lgtm et les 3 applications. Le collecteur attend que lgtm soit `healthy`, et le loadgen attend la gateway.
7. **Volume `chaos-state`**, qui fait survivre `/state/mystery.txt` aux `docker compose run --rm`.
8. **Socket Docker monté dans `chaos`**, utilisé uniquement par `smoke.py` pour relancer `documents` après le scénario `crash`. Le CLI lui-même ne s'en sert pas.
9. **Gateway limitée à 20 threads de travail** (`GATEWAY_WORKER_THREADS`). La cascade déborde alors réellement sur les routes qui n'appellent pas `documents`.
10. **Endpoints `/admin/chaos` et `/health` asynchrones**. Ils restent joignables quand tous les threads sont bloqués (cascade, crash), sinon `chaos status` et `reset` deviendraient inutilisables pendant l'incident.
11. **Service `kibana-setup`** (surcouche Elastic) : une tâche ponctuelle crée les data views Kibana. Elle réutilise l'image Elasticsearch, sans image supplémentaire.
12. **`OTEL_METRIC_EXPORT_INTERVAL=10000`** (60 s par défaut) et **`OTEL_SEMCONV_STABILITY_OPT_IN=http`** (noms de métriques HTTP stables, en secondes).

## Choix de conception des scénarios

| Scénario | Mécanisme | Pourquoi ce choix |
|---|---|---|
| latency | `time.sleep(0.8–2 s)` dans la recherche, à l'intérieur du span métier | la cause est visible dans la trace (temps hors SQL) |
| errors | middleware de `documents` : 30 % de 503 | permet de montrer les retries qui masquent l'erreur |
| cascade | `documents` répond en 5 s ; gateway : timeout de 2 s × 3 tentatives, 20 threads | vraie propagation : même la recherche, qui n'appelle pas documents, tombe |
| saturation | `dossiers` ouvre une connexion **hors pool** par requête et en garde une par seconde | montée progressive (environ 25 s) jusqu'à `too many clients` |
| memleak | thread qui alloue 256 Ko/s, limite de 160 Mo sans swap | OOMKill en 5 à 8 min (mesuré : voir plus bas) |
| crash | `os._exit(1)` différé d'1 s, `restart: "no"` | le service reste tombé jusqu'à `docker compose up -d documents` |
| deploy --bad | annotation Grafana + middleware de régression (+300 ms ou 5 % de 500) | corrélation déploiement / dégradation (jour 3) |

## Budget mémoire

`mem_limit` est fixé sur chaque service. Le tableau ci-dessous compare ces limites à la consommation réelle, mesurée avec `docker stats --no-stream` sous charge normale (8 req/s), sur Windows 10, Docker Desktop 28.5.1 et WSL 2 :

<!-- MESURES_RAM -->

## Ports

Tous les ports sont publiés sur `${BIND_ADDR:-127.0.0.1}` :

| Port | Service |
|---|---|
| 3000 | Grafana (lgtm) |
| 8080 | API gateway |
| 5601 | Kibana (surcouche Elastic) |

Prometheus, Loki, Tempo, Postgres, Redis et le collecteur ne sont **pas** exposés : on y accède via Grafana. `smoke.py` interroge Prometheus, Loki et Tempo par le proxy de datasources de Grafana (`/api/datasources/proxy/uid/<uid>/…`).

## Vers un VPS (plus tard)

Rien dans le compose n'est lié à un poste local, mais il faudra :

- `BIND_ADDR=0.0.0.0`, de préférence derrière un reverse proxy TLS ;
- changer `CHAOS_TOKEN` et `GRAFANA_ADMIN_PASSWORD` ;
- éventuellement passer l'accès anonyme Grafana en `Viewer`, ou le désactiver (`GF_AUTH_ANONYMOUS_ENABLED=false`) ;
- garder en tête que `chaos` et le collecteur montent `/var/run/docker.sock`.
