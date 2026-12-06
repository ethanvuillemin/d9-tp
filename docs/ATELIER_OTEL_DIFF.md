# Atelier J1 — Instrumenter NotaDesk avec OpenTelemetry

Les participants partent de `services/start/`, où l'application fonctionne mais n'émet aucune télémétrie. L'objectif est d'arriver à `services/solution/`. Ce document parcourt **le diff entre les deux**, dans l'ordre où un participant le ferait.

```powershell
# Voir le diff complet (depuis la racine du dépôt)
git diff --no-index services/start services/solution
# ou depuis docker\ ou podman\
git diff --no-index ..\services\start ..\services\solution
```

Le diff contient **un fichier nouveau** (`common/telemetry.py`, 110 lignes) et **quelques lignes par service**. Il n'y a ni agent, ni `opentelemetry-instrument`, ni magie cachée. Les fichiers `common/chaos.py`, `common/db.py` et `Dockerfile` sont identiques dans les deux variantes.

Pour basculer d'une variante à l'autre :

```powershell
# dans docker\.env (ou podman\.env) : APP_VARIANT=start (ou solution), puis, depuis ce dossier :
docker compose up -d --build      # ou podman compose up -d --build
```

---

## Étape 0 — Constater le problème (variante `start`)

- `docker compose logs gateway` : des `print()` en texte libre, sans horodatage fiable, sans niveau et sans identifiant de requête.
- Grafana > Explore > Tempo : aucune trace. Loki : aucun log applicatif. Prometheus : aucune métrique `http_*`.
- Lancez `docker compose run --rm chaos cascade on` et essayez de répondre à la question « pourquoi `/api/dossiers?q=...` est lent alors qu'il n'appelle pas `documents` ? ». Sans traces, c'est très difficile.

> Les métriques de conteneurs, de Postgres et de Redis restent visibles, car elles viennent du collecteur, pas de l'application. C'est l'occasion de comparer l'observabilité de l'infrastructure et celle de l'application.

## Étape 1 — Dépendances (`requirements.txt`)

```diff
+opentelemetry-sdk==1.45.3
+opentelemetry-exporter-otlp-proto-http==1.45.3
+opentelemetry-instrumentation-fastapi==0.66b3
+opentelemetry-instrumentation-httpx==0.66b3
+opentelemetry-instrumentation-psycopg==0.66b3
+opentelemetry-instrumentation-redis==0.66b3
```

- **API / SDK** : l'API sert à instrumenter, le SDK à collecter et exporter.
- **Exporter OTLP/HTTP** : il envoie vers le collecteur (`http://otel-collector:4318`).
- **Instrumentations** : une par bibliothèque utilisée (serveur web, client HTTP, Postgres, Redis).

## Étape 2 — L'identité du service : la *Resource*

La configuration passe par les **variables d'environnement standard** OTel, déjà présentes dans `docker/compose.yml` et `podman/compose.yml` (ancre `x-otel-env`) :

| Variable | Rôle |
|---|---|
| `OTEL_SERVICE_NAME` | nom du service, qui devient `service_name` dans Loki et Prometheus |
| `OTEL_RESOURCE_ATTRIBUTES` | `deployment.environment=tp` |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | adresse du collecteur |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/protobuf` |
| `OTEL_METRIC_EXPORT_INTERVAL` | 10 s (60 s par défaut, trop lent pour un TP) |

Dans `telemetry.py`, on ajoute `service.version` (lu dans `SERVICE_VERSION`) :

```python
Resource.create({"service.version": os.getenv("SERVICE_VERSION", "0.0.0")})
```

> **Pourquoi la version ?** Le jour 3, pour corréler une régression avec un déploiement, il faut pouvoir découper les métriques par version.

## Étape 3 — Les traces

1. **Provider + exporter** (`_setup_traces`) : `TracerProvider` → `BatchSpanProcessor` → `OTLPSpanExporter`.
2. **Spans serveur** (`instrument_app`) : `FastAPIInstrumentor.instrument_app(app, excluded_urls="/health,/admin/chaos")`.
   On exclut le healthcheck et l'endpoint de chaos, qui ne sont pas du trafic utilisateur.
3. **Propagation** : `HTTPXClientInstrumentor().instrument()`. Ce n'est pas qu'un span client : l'instrumentation **injecte l'en-tête W3C `traceparent`** dans les appels de `gateway` vers `dossiers` et `documents`. C'est ce qui relie les trois services dans **une seule trace**.
4. **Base de données et cache** : `PsycopgInstrumentor` et `RedisInstrumentor`. Chaque requête SQL devient un span, et le N+1 de la recherche saute aux yeux (une quarantaine de `SELECT` dans une seule trace).

Dans chaque service, l'ajout tient en deux lignes :

```diff
-from common import chaos
+from common import chaos, telemetry
+
+telemetry.setup()          # AVANT de créer le pool Postgres et les clients
 ...
 chaos.install(app, chaos_state)
+telemetry.instrument_app(app)
```

> **Piège** : `telemetry.setup()` doit être appelé **avant** de créer le pool Postgres et le client Redis. Sinon, les connexions déjà ouvertes ne sont pas instrumentées.

## Étape 4 — Les métriques RED

`_setup_metrics` crée un `MeterProvider` avec un `PeriodicExportingMetricReader`.

L'instrumentation FastAPI produit **automatiquement** l'histogramme `http.server.request.duration`, qui devient `http_server_request_duration_seconds_*` dans Prometheus. Ses labels sont `http_route`, `http_response_status_code`, `service_name` et `service_version`. Ces métriques suffisent pour la méthode RED :

| | PromQL |
|---|---|
| **R**ate | `sum by (service_name) (rate(http_server_request_duration_seconds_count[1m]))` |
| **E**rrors | idem avec `http_response_status_code=~"5.."`, divisé par le débit |
| **D**uration | `histogram_quantile(0.95, sum by (le, service_name) (rate(..._bucket[1m])))` |

> **Seuils de l'histogramme** : `_setup_metrics` ajoute une *View* qui reprend les seuils par défaut et ajoute **0,3 s**. Sans elle, il n'existe pas de bucket `le="0.3"` (on passe de 0,25 à 0,5), et le SLI de latence de l'atelier 2 (« réponse en moins de 300 ms ») ne peut pas s'écrire.

> `OTEL_SEMCONV_STABILITY_OPT_IN=http` active les noms de conventions sémantiques **stables** (`http.server.request.duration` en secondes). Sans cette variable, on obtient l'ancien `http.server.duration` en millisecondes.

## Étape 5 — Des logs structurés et corrélés

On remplace les `print()` par le module `logging`, avec des **champs** plutôt que du texte concaténé :

```diff
-        print(f"appel amont en echec {base_url}{path} tentative {attempt}: {last_error}")
+        log.warning(
+            "appel amont en échec",
+            extra={"upstream": base_url, "path": path, "attempt": attempt, "error": last_error},
+        )
```

`_setup_logs` branche **deux handlers** sur le logger racine :

- `LoggingHandler` (OTel) exporte en OTLP vers Loki **en ajoutant `trace_id` et `span_id`** du span courant. C'est ce qui permet le clic « log → trace » dans Grafana. Les champs `extra` deviennent des attributs filtrables dans Loki (`| upstream="http://documents:8000"`).
- `JsonFormatter` écrit le même log en JSON sur stdout, pour `docker compose logs`.

> Le message reste **constant** (« appel amont en échec ») et les détails vont dans des champs. On peut alors compter, grouper et filtrer. Un message qui contient des valeurs n'est pas groupable.

La gateway reçoit aussi un **log d'accès** (middleware `access_log`) : une ligne « requête API traitée » par appel, avec `method`, `path`, `status` et `duration_ms`. Elle est émise *à l'intérieur* du span serveur et porte donc le `trace_id`. Sans elle, le bouton « Related logs » d'une trace qui s'est bien passée ne trouverait rien côté gateway.

## Étape 6 — Des spans métier

L'auto-instrumentation voit le HTTP et le SQL, pas le métier. On ajoute des spans là où le temps se perd :

```python
tracer = trace.get_tracer("notadesk.dossiers")

with tracer.start_as_current_span("search") as span:
    span.set_attribute("dossier.query", q)
    ...
    span.set_attribute("dossier.results", len(results))
    if not results:
        span.add_event("aucun résultat")
```

Il y en a un autre dans `documents` : le span `generation_pdf`, avec l'attribut `notadesk.pdf.pages`.

## Étape 7 — Des métriques métier

```python
meter = metrics.get_meter("notadesk.dossiers")
recherches = meter.create_counter("notadesk.recherches")
recherches.add(1, {"resultat": "vide" if not results else "non_vide"})
```

Ces compteurs deviennent `notadesk_recherches_total`, `notadesk_cache_requetes_total{resultat="hit|miss"}` et `notadesk_pdf_generes_total`.

> **Cardinalité** : on met `resultat=vide|non_vide` en label, **jamais le terme recherché** ni l'identifiant du dossier. Chaque valeur distincte crée une série dans Prometheus. Ces détails vont dans les attributs de span ou les champs de log.

## Étape 8 — Vérifier

```powershell
docker compose up -d --build
```

1. Grafana > Explore > Tempo, recherche `{resource.service.name="gateway"}` : on obtient des traces gateway → dossiers → postgres.
2. Dashboard « NotaDesk — Vue service » : les graphes RED sont remplis.
3. Dans le panneau de logs, cliquer une ligne puis « Trace: … » ouvre la trace.

## Points de discussion

- **Données personnelles** : `dossiers` journalise le nom, l'e-mail et le téléphone du client (« Dossier … consulté »). Faut-il le faire ? Où les masquer : dans le code ou dans le collecteur ? Voir le processor `transform/anonymisation` de `otel/collector.yaml` (jour 2).
- **Coût** : chaque `SELECT` du N+1 est un span. Faut-il échantillonner ? En tête (head sampling) ou en queue (tail sampling) ?
- **Auto ou manuel** : `opentelemetry-instrument python main.py` ferait presque tout sans toucher au code. On ne l'utilise pas ici pour que chaque brique reste visible.
