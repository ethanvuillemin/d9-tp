# NotaDesk avec Podman (Windows)

Ce dossier contient la version **Podman** de l'environnement de TP. Vous utilisez Docker Desktop ? Allez dans [`../docker`](../docker/README.md).

Toutes les commandes se tapent dans **PowerShell**, **depuis ce dossier** (`d9-tp\podman`). Toutes les données sont fictives.

> Testé avant la réorganisation en dossiers : Podman 4.9.3 rootless sous WSL 2 / Ubuntu 24.04 avec `docker-compose` v2 (`chaos smoke` complet). **Non testé : Podman Desktop / podman machine sous Windows** avec ce dossier. Si une étape échoue, notez le message d'erreur complet et prévenez le formateur.

## Ce qui change par rapport à la version Docker

| | Dossier `docker` | Dossier `podman` |
|---|---|---|
| Commande | `docker compose …` | `podman compose …` |
| Pods | sans objet | `x-podman: in_pod: false` (un conteneur par service, comme Docker) |
| SELinux | sans objet | `security_opt: label=disable` sur le collecteur et `chaos`, qui lisent le socket |
| Socket du moteur | `/var/run/docker.sock` | variable `DOCKER_SOCK` dans `.env` (vide sous Windows) |
| Limites mémoire | `compose.limits.yml` (formateur) | idem, mais refusées en rootless (`crun: open memory.max`) |

## Contenu du dossier

| Fichier | Rôle |
|---|---|
| `compose.yml` | La stack : NotaDesk (gateway, dossiers, documents), Postgres, Redis, le collecteur OpenTelemetry, Grafana (otel-lgtm), le générateur de charge et l'outil `chaos` |
| `.env.example` | Les réglages modifiables. Copiez-le en `.env` (dans ce dossier) |
| `compose.elastic.yml` | Surcouche Elasticsearch + Kibana (sur indication du formateur) |
| `compose.anonymisation.yml` | Surcouche : le collecteur masque les données personnelles des logs (jour 2, atelier 4) |
| `compose.limits.yml` | Limites mémoire, réservées au formateur |

## Ressources nécessaires

| | Minimum | Recommandé |
|---|---|---|
| RAM de la machine Podman | 4 Go | 6 Go (8 Go avec Elastic) |
| Disque libre | 8 Go | 12 Go (avec Elastic) |
| CPU | 2 cœurs | 4 cœurs |
| Logiciel | Podman 4.7 ou plus récent, un fournisseur Compose | `docker-compose` v2 comme fournisseur |

`podman compose` délègue à un fournisseur : **`docker-compose` v2** (recommandé) ou `podman-compose` 1.1 ou plus récent. Avec un `podman-compose` plus ancien, l'ordre de démarrage n'est pas respecté et certains services redémarrent au premier lancement.

## Installation

**1. Créer et démarrer la machine Podman** (une seule fois) :

```powershell
podman machine init --cpus 4 --memory 6144
podman machine start
podman compose version
```

Si la machine existe déjà avec moins de mémoire : `podman machine stop`, `podman machine set --memory 6144`, puis `podman machine start`.

**2. Récupérer le dépôt** dans un dossier local, hors OneDrive (par exemple `C:\tp\`), puis se placer dans ce dossier :

```powershell
cd C:\tp\d9-tp\podman
```

**3. Choisir la variante.** Le premier jour, on commence sans instrumentation :

```powershell
Set-Content .env "APP_VARIANT=start"
Get-Content .env
```

Sous Windows, laissez `DOCKER_SOCK` absent ou vide : le chemin par défaut `/var/run/docker.sock` est fourni par la machine Podman. Sans fichier `.env`, la variante par défaut est `solution`.

**4. Démarrer.**

```powershell
podman compose up -d
```

Le premier lancement télécharge environ 2 Go d'images et construit les applications (5 à 10 min). Les images sont préfixées par leur registre (`docker.io/...`) : Podman ne demande pas quel registre utiliser.

**5. Vérifier.**

```powershell
podman compose ps
podman compose run --rm chaos status
```

Tous les services doivent être `Up`, et `chaos status` doit afficher les 3 services « en ligne ». Puis ouvrez :

- **Grafana** : http://localhost:3000, dossier *Dashboards > NotaDesk*
- **L'API** : http://localhost:8080/api/dossiers/42

## Changer de variante

```powershell
Set-Content .env "APP_VARIANT=solution"
podman compose up -d --build
podman compose ps        # la colonne IMAGE affiche :solution
```

## Commandes utiles

| Je veux… | Commande |
|---|---|
| voir l'état des services et des incidents | `podman compose run --rm chaos status` |
| arrêter tous les incidents | `podman compose run --rm chaos reset` |
| relancer un service tombé | `podman compose up -d --no-deps documents` |
| lire les logs d'un service | `podman compose logs -f gateway` |
| voir CPU et mémoire des conteneurs | `podman stats --no-stream` |
| arrêter le TP | `podman compose down` |
| journée Elastic (Kibana sur http://localhost:5601) | `podman compose -f compose.yml -f compose.elastic.yml up -d` |
| activer l'anonymisation des logs (jour 2) | `podman compose -f compose.yml -f compose.anonymisation.yml up -d --no-deps otel-collector` |
| réappliquer le masquage après avoir modifié la règle | `podman compose -f compose.yml -f compose.anonymisation.yml up -d --no-deps --force-recreate otel-collector` |
| revenir au collecteur d'origine | `podman compose up -d --no-deps otel-collector` |

## Dépannage

| Symptôme | Cause et solution |
|---|---|
| Grafana est vide (dashboards, logs, annotations perdus) après un `podman compose up -d <service>` | Podman a recréé `lgtm` en même temps que le service demandé. Ajoutez `--no-deps` quand vous relancez un seul service : `podman compose up -d --no-deps <service>`. |
| `Cannot connect to Podman` | La machine est arrêtée : `podman machine start`. |
| `no configuration file provided` | Vous n'êtes pas dans le dossier `podman` : `cd C:\tp\d9-tp\podman`. |
| Aucune métrique de conteneur, ou `chaos` ne relance pas `documents` | Le socket n'est pas joignable : vérifiez que `DOCKER_SOCK` est vide dans `.env` sous Windows. |
| Un service démarre avant sa base et redémarre | Fournisseur `podman-compose` trop ancien : installez `docker-compose` v2, ou relancez `podman compose up -d`. |
| `network d9-tp_default was found but has incorrect label` | Réseau créé par un autre fournisseur compose : `podman compose down`, `podman rm -f -a`, `podman network rm d9-tp_default`, puis relancer. |
| `crun: open memory.max for writing` | `compose.limits.yml` a été ajouté : les limites mémoire ne sont pas permises en rootless. Relancez sans ce fichier. |
| Le conteneur `lgtm` est tué (code 137) | La machine Podman manque de RAM : `podman machine set --memory 6144`. |
| Avertissement « configured to build using Bake, but buildkit isn't enabled » | Sans gravité. |
| La variante ne change pas | `Get-Content .env` doit afficher la bonne valeur et le fichier doit être dans `podman\`. Une variable `$env:APP_VARIANT` l'emporte : `Remove-Item Env:APP_VARIANT`. |

## Linux (pour information)

En rootless sous Linux ou WSL 2, activez le socket et renseignez-le dans `.env` :

```bash
systemctl --user enable --now podman.socket
echo "DOCKER_SOCK=$XDG_RUNTIME_DIR/podman/podman.sock" >> .env
export DOCKER_HOST=unix://$XDG_RUNTIME_DIR/podman/podman.sock   # pour docker-compose
```

## Sécurité

- Les ports ne sont ouverts que sur `127.0.0.1`.
- Grafana est en accès anonyme (rôle Editor) : pratique pour un TP local, à ne jamais reproduire en production.
