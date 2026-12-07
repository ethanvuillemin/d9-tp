# Guide formateur

Le dépôt a **deux dossiers de lancement** : `docker/` et `podman/`. Toutes les commandes `docker compose …` ci-dessous se lancent **depuis `docker\`** ; sous Podman, depuis `podman\` en remplaçant `docker` par `podman`. Le fichier `.env` se place dans ce même dossier.

`make <cible>` (depuis la racine, Linux/WSL) est un raccourci : chaque cible du `Makefile` correspond à une commande compose visible, avec `compose.limits.yml` ajouté. `make up ENGINE=podman` passe par le dossier `podman/` (attention : les limites mémoire échouent en rootless, `crun: open memory.max`).

| Action | Commande |
|---|---|
| Démarrer | `docker compose up -d` |
| Démarrer avec Elastic | `docker compose -f compose.yml -f compose.elastic.yml up -d` |
| État des scénarios | `docker compose run --rm chaos status` |
| Tout désactiver | `docker compose run --rm chaos reset` |
| Relancer un service tombé | `docker compose up -d documents` |
| Test complet | `docker compose run --rm chaos smoke` (environ 5 min) |
| Test d'un scénario | `docker compose run --rm chaos smoke cascade` |

Grafana : http://localhost:3000. Les visiteurs sont **Editor** en anonyme. Le compte `admin` a pour mot de passe `formation`, modifiable via `GRAFANA_ADMIN_PASSWORD`.

> **Avant chaque session** : lancez `chaos reset`, puis attendez 5 minutes de trafic normal. Les graphes ont ainsi une ligne de base avant l'incident.

> **Données perdues au redémarrage** : la télémétrie de `lgtm` n'est pas persistée, seuls les plugins Grafana le sont (volume `lgtm-plugins`). Un `docker compose restart lgtm` ou un `down` efface métriques, logs, traces, annotations et tokens MCP. C'est voulu : chaque groupe repart d'un état propre.

---

## Scénarios « Devs »

### `latency on|off` — latence sur la recherche

- **Effet** : `dossiers` ajoute 0,8 à 2 s aléatoires dans `GET /dossiers/recherche`.
- **Ce qu'on voit** :
  - *Vue service* : la p95 et la p99 de `dossiers` et de `gateway` grimpent, mais la p50 bouge peu, car la recherche ne représente que 20 % du trafic. C'est un bon support pour expliquer que la moyenne ment.
  - Panneau *Traces en erreur ou lentes* : des traces `GET /api/dossiers` de plus d'1 s.
  - Dans la trace, le span `search` est long **avant** le premier `SELECT`. Le temps n'est donc pas passé en base.
- **Cause racine** : une attente dans le code de la recherche (`dossiers/main.py`, `search_dossiers`).
- **Piège pédagogique** : le N+1 (une quarantaine de `SELECT` par recherche) est visible dans la même trace. Il est réel mais n'explique pas la latence ajoutée. Faire distinguer « bizarre » et « cause ».

### `errors on|off` — 30 % de 503 sur `documents`

- **Ce qu'on voit** :
  - *Vue service* : le taux d'erreur de `documents` est d'environ 30 %, mais **celui de la gateway reste proche de 0**.
  - Les traces gateway montrent 2 ou 3 spans `GET` vers documents pour une même requête.
  - Loki : `{service_name="gateway"} | attempt != ""` donne les logs « appel amont en échec ».
- **Cause racine** : `documents` renvoie des 503, et la gateway les **masque par ses retries**. 0,3³ ≈ 2,7 % d'échecs restent visibles. Le débit vers documents augmente d'environ 40 % (amplification).
- **Discussion** : les retries sont-ils une bonne idée ? Qui paie la charge supplémentaire ? Où alerter, sur le symptôme gateway ou sur la cause documents ?

### `cascade on|off` — panne en cascade

- **Effet** : `documents` répond en 5 s. La gateway a un timeout de 2 s et fait 3 tentatives, soit environ 6 s par requête. Ses 20 threads de travail sont vite tous occupés.
- **Ce qu'on voit** :
  - Les 504 explosent sur la gateway, **y compris sur `GET /api/dossiers?q=…`, qui n'appelle pas `documents`**. La latence de toutes les routes s'effondre.
  - Le taux d'erreur de `documents` reste à **0 %** : il est lent, pas en erreur. Ses spans serveur durent 5 s.
  - Loki : `{service_name="gateway"} | error="timeout"`.
  - Le burn rate du dashboard SLO solution s'envole, et l'alerte « [Bonne] … » se déclenche au bout de quelques minutes.
- **Cause racine** : un service lent, combiné à des retries naïfs sans backoff ni budget et à un pool de threads borné, propage l'indisponibilité à tout le système.
- **Remèdes à discuter** : timeouts plus courts que le SLO, retry budget, circuit breaker, bulkhead (pools séparés par dépendance).

---

## Scénarios « Ops / SRE »

### `saturation on|off` — épuisement des connexions Postgres

- **Effet** : à chaque requête, `dossiers` ouvre une connexion Postgres **hors pool** et en « oublie » une par seconde. En 20 à 30 s, `max_connections=30` est atteint.
- **Ce qu'on voit** :
  - *Infra* : « Connexions Postgres » monte en escalier jusqu'à 30. La métrique peut ensuite s'interrompre, car le collecteur ne peut plus se connecter non plus : c'est un indice en soi.
  - *Vue service* : erreurs 503 sur `dossiers` et 502 sur la gateway.
  - Loki : `{service_name="dossiers"} |= "connexion Postgres impossible"`, avec le message `sorry, too many clients already`.
- **Cause racine** : une fuite de connexions dans `dossiers` (`leak_connection_if_saturating`). Postgres n'est pas « en panne » : il protège sa limite.
- **Discussion** : pourquoi ne pas simplement augmenter `max_connections` ? Que mesure-t-on : les connexions par service, l'attente sur le pool ?

### `memleak on` — fuite mémoire jusqu'à l'OOMKill

- **Effet** : `documents` alloue environ 256 Ko par seconde sans jamais les libérer. La limite est de 160 Mo, sans swap (`memswap_limit`). **OOMKill mesuré au bout de ≈ 6 min 30 environ** (voir `ARCHITECTURE.md`).
- **Ce qu'on voit** :
  - *Infra* : « Mémoire utilisée / limite » monte en ligne droite vers 100 % pour `d9-tp-documents`. La jauge « Mémoire documents / limite » passe à l'orange puis au rouge.
  - Rien d'anormal sur la latence ni sur les erreurs **jusqu'à la mort**. Puis « Conteneurs applicatifs en ligne » passe à 2, la gateway renvoie des 502 et l'uptime du conteneur disparaît.
  - `docker inspect d9-tp-documents --format '{{.State.OOMKilled}}'` renvoie `true`.
- **Cause racine** : une fuite applicative (thread `memleak` de `documents/main.py`), pas un manque de RAM.
- **Discussion** : quelle alerte aurait prévenu 5 minutes avant ? (une tendance, par exemple `predict_linear`, plutôt qu'un seuil). Que fait `restart: always` à ce scénario : il masque la fuite et transforme l'incident en redémarrages en boucle.
- **Relance** : `docker compose up -d documents`.

### `crash` — perte d'un serveur

- **Effet** : `documents` s'arrête (`os._exit(1)`) et **reste arrêté** (`restart: "no"`).
- **Ce qu'on voit** :
  - Des 502 sur `/api/dossiers/{id}`, `/documents` et `/pdf`. La liste et la recherche continuent de marcher : c'est une dégradation partielle.
  - Les métriques de `documents` **s'arrêtent** : pas de série à zéro, une absence. C'est l'occasion de parler de `absent()` et du monitoring de la mort d'un service.
  - Les logs gateway « appel amont en échec », avec `upstream=http://documents:8000`.
- **Cause racine** : le processus est mort, `docker compose ps -a` affiche `Exited (1)`.
- **Relance** : `docker compose up -d documents`.

---

## Jour 3 — corrélation avec les mises en production

### `deploy <service> <version> [--bad]`

```powershell
docker compose run --rm chaos deploy dossiers 2.2.0          # déploiement sain
docker compose run --rm chaos deploy gateway 1.5.0 --bad     # déploiement fautif
```

- Crée une **annotation Grafana**, tags `deploy`, `<service>`, `<version>`, visible comme un trait vertical violet sur tous les dashboards NotaDesk.
- Avec `--bad`, une **régression silencieuse** est activée sur le service, tirée au hasard entre +300 ms sur toutes les routes et 5 % d'erreurs 500. `chaos status` l'affiche ; les participants doivent la trouver en corrélant la courbe avec l'annotation.
- **Exercice** : « Depuis quand ça se dégrade ? Qu'est-ce qui a changé à ce moment-là ? »
- Limite connue : le label `service_version` des métriques ne change pas, puisque c'est la même image. La version déployée n'est portée que par l'annotation. À mentionner si un participant cherche à filtrer par version.

---

## Jour 2 — diagnostic : `mystery` et `reveal`

```powershell
docker compose run --rm chaos mystery   # active un scénario au hasard, sans le dire
docker compose run --rm chaos status    # affiche « masqué » tant que le mystère est actif
docker compose run --rm chaos reveal    # (formateur) affiche la réponse et le temps écoulé
docker compose run --rm chaos reset     # termine l'exercice et remet le chronomètre à zéro
```

**Chronomètre** (« diagnostic contre la montre ») : il démarre au premier incident lancé (`<scénario> on`, `crash`, `mystery`, `deploy --bad`) et s'arrête au `reveal`, qui affiche le temps écoulé avec l'heure de début et de fin. `status` affiche le temps en cours. L'heure de début est stockée dans le volume `chaos-state` (`/state/chrono.json`), car chaque commande `chaos` est un conteneur éphémère. Un second incident lancé pendant que le chronomètre tourne ne le relance pas ; un incident lancé après un `reveal` en démarre un nouveau. **Faites `reveal` avant `reset`** : `reset` efface le chronomètre. Les heures sont affichées à l'heure de Paris (variable `CHAOS_TZ` dans `.env` pour changer, au format POSIX).

Le tirage se fait entre latency, errors, cascade, saturation, memleak et une régression silencieuse sur un service au hasard, **sans annotation**. La réponse est stockée dans le volume `chaos-state` (`/state/mystery.txt`), invisible des participants.

**Déroulé suggéré** : 1. symptômes (dashboard *Vue service*), 2. hypothèses, 3. traces et logs, 4. cause racine. Ensuite, refaire l'exercice avec Claude via MCP (voir `MCP.md`) et comparer.

---

## Alertes (fatigue d'alerte)

Les deux règles se trouvent dans *Alerting > Alert rules*, dossier NotaDesk :

| Règle | Type | Se déclenche pendant… |
|---|---|---|
| `[Mauvaise] CPU d'un conteneur > 80 %` | cause | rarement, et pas pendant les vrais incidents (cascade, crash, saturation n'utilisent pas de CPU) |
| `[Bonne] Budget d'erreur de la gateway consommé trop vite` | symptôme (burn rate 1 h et 5 min > 14,4, SLO 99,5 %) | cascade, saturation, crash, `deploy --bad` en mode erreurs |

Le point à faire constater : pendant **tous** les scénarios, la « mauvaise » alerte reste muette, car aucun incident n'est causé par le CPU. La « bonne » sonne dès que les utilisateurs souffrent. Les deux règles ont `for: 2m` : comptez 3 à 5 minutes d'incident avant le passage en *Firing*.

## Atelier SLO

- Le dashboard **« SLO — à compléter »** contient les variables (`service`, `objectif`, `seuil_latence`), le SLI de disponibilité en exemple et trois sections à remplir.
- La solution, **non provisionnée**, est dans `grafana/solutions/slo-dashboard.json`. Pour la montrer : *Dashboards > New > Import*, puis collez le fichier.

## Anonymisation (jour 2)

`dossiers` journalise le nom, l'e-mail et le téléphone des clients (« Dossier ND-… consulté (client …, …@exemple.test, 06 39 98 …) »).

1. Montrer ces logs dans Loki : `{service_name="dossiers"} |= "consulté"`.
2. Dans `otel/collector.yaml`, commenter la ligne `processors: [memory_limiter, batch]` du pipeline `logs` et décommenter celle qui contient `transform/anonymisation`.
3. Lancer `docker compose restart otel-collector`.
4. Les nouveaux logs affichent `***@***`, `** ** ** ** **` et `client_nom=***`.
5. Discussion : les logs **déjà stockés** ne sont pas modifiés. Masquer dans le collecteur protège le stockage, pas le réseau entre l'application et le collecteur. Et que voit Claude via MCP ?

## Variante `start` (atelier jour 1)

Voir `ATELIER_OTEL_DIFF.md`. Bascule : `APP_VARIANT=start` dans `docker\.env` (ou `podman\.env`), puis `docker compose up -d --build`. Les scénarios de chaos fonctionnent toujours, mais sans télémétrie applicative : il ne reste que les métriques de conteneurs, de Postgres et de Redis.

## Problèmes connus

| Problème | Explication |
|---|---|
| Après un `crash`, les appels gateway vers `documents` prennent environ 3 s par tentative | La résolution DNS d'un conteneur arrêté est lente sous Docker Desktop. Cela amplifie la cascade, ce qui reste réaliste. |
| La courbe « Connexions Postgres » s'arrête pendant `saturation` | Le receiver `postgresql` du collecteur ne trouve plus de connexion libre. |
| `chaos ...` affiche « injoignable » | Le service est arrêté (crash ou OOM) : `docker compose up -d documents`. |
| Un participant a `Address already in use` sur 3000 ou 8080 | Un autre logiciel occupe le port. Changez le port publié dans `docker/compose.yml` (ou `podman/compose.yml`), ou arrêtez ce logiciel. |
