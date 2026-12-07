# NotaDesk avec Docker (Windows)

Ce dossier contient la version **Docker** de l'environnement de TP. Vous utilisez Podman ? Allez dans [`../podman`](../podman/README.md).

Toutes les commandes se tapent dans **PowerShell**, **depuis ce dossier** (`d9-tp\docker`). Toutes les données sont fictives.

## Contenu du dossier

| Fichier | Rôle |
|---|---|
| `compose.yml` | La stack : NotaDesk (gateway, dossiers, documents), Postgres, Redis, le collecteur OpenTelemetry, Grafana (otel-lgtm), le générateur de charge et l'outil `chaos` |
| `.env.example` | Les réglages modifiables. Copiez-le en `.env` (dans ce dossier) pour choisir la variante `start` ou `solution` |
| `compose.elastic.yml` | Surcouche Elasticsearch + Kibana (journée Elastic, sur indication du formateur) |
| `compose.anonymisation.yml` | Surcouche : le collecteur masque les données personnelles des logs (jour 2, atelier 4) |
| `compose.limits.yml` | Limites mémoire, réservées au formateur (scénario de fuite mémoire) |

Le code commun (services, configuration du collecteur, dashboards…) est à la racine du dépôt : les chemins `../` du `compose.yml` y renvoient.

## Ressources nécessaires

| | Minimum | Recommandé |
|---|---|---|
| RAM allouée à Docker (WSL 2) | 4 Go | 6 Go (8 Go avec Elastic) |
| Disque libre | 8 Go | 12 Go (avec Elastic) |
| CPU | 2 cœurs | 4 cœurs |
| Logiciel | Docker Desktop 4.x, backend WSL 2 | |

## Installation

**1. Docker Desktop démarré.** L'icône de baleine doit être stable dans la barre des tâches.

```powershell
docker compose version
```

**2. Récupérer le dépôt** dans un dossier local, hors OneDrive (par exemple `C:\tp\`), puis se placer dans ce dossier :

```powershell
cd C:\tp\d9-tp\docker
```

**3. Choisir la variante.** Le premier jour, on commence sans instrumentation :

```powershell
Set-Content .env "APP_VARIANT=start"
Get-Content .env
```

Sans fichier `.env`, la variante par défaut est `solution` (instrumentée).

**4. Démarrer.**

```powershell
docker compose up -d
```

Le premier lancement télécharge environ 2 Go d'images et construit les applications (5 à 10 min selon la connexion). Les suivants prennent moins d'une minute.

**5. Vérifier.**

```powershell
docker compose ps
docker compose run --rm chaos status
```

Tous les services doivent être `Up`, et `chaos status` doit afficher les 3 services « en ligne ». Puis ouvrez :

- **Grafana** : http://localhost:3000, dossier *Dashboards > NotaDesk*
- **L'API** : http://localhost:8080/api/dossiers/42

## Changer de variante

```powershell
Set-Content .env "APP_VARIANT=solution"
docker compose up -d --build
docker compose ps        # la colonne IMAGE affiche :solution
```

## Commandes utiles

| Je veux… | Commande |
|---|---|
| voir l'état des services et des incidents | `docker compose run --rm chaos status` |
| arrêter tous les incidents | `docker compose run --rm chaos reset` |
| relancer un service tombé | `docker compose up -d documents` |
| lire les logs d'un service | `docker compose logs -f gateway` |
| arrêter le TP (libère la RAM) | `docker compose down` |
| tout supprimer, images comprises | `docker compose down --rmi all -v` |
| journée Elastic (Kibana sur http://localhost:5601) | `docker compose -f compose.yml -f compose.elastic.yml up -d` |
| activer l'anonymisation des logs (jour 2) | `docker compose -f compose.yml -f compose.anonymisation.yml up -d otel-collector` |
| réappliquer le masquage après avoir modifié la règle | `docker compose -f compose.yml -f compose.anonymisation.yml up -d --force-recreate otel-collector` |
| revenir au collecteur d'origine | `docker compose up -d otel-collector` |

## Dépannage

| Symptôme | Solution |
|---|---|
| `open //./pipe/dockerDesktopLinuxEngine` | Docker Desktop n'est pas démarré. |
| `no configuration file provided` | Vous n'êtes pas dans le dossier `docker` : `cd C:\tp\d9-tp\docker`. |
| `port is already allocated` (3000, 8080 ou 5601) | Un autre logiciel utilise ce port. Arrêtez-le, ou trouvez l'ancien conteneur avec `docker ps`. |
| Un conteneur `Exited (137)` | Manque de mémoire : augmentez la RAM de WSL 2 (ci-dessous). Exception : `documents` peut être arrêté volontairement pendant un exercice. |
| Grafana affiche « No data » | Attendez 2 minutes. Sinon : `docker compose ps`, puis `docker compose logs otel-collector`. |
| La variante ne change pas | `Get-Content .env` doit afficher la bonne valeur, et le fichier doit être dans `docker\`. Une variable `$env:APP_VARIANT` définie dans la fenêtre l'emporte sur `.env` : `Remove-Item Env:APP_VARIANT`. |
| `chaos` répond « injoignable » | Le service est arrêté, parfois volontairement : `docker compose up -d documents`. |

**RAM de WSL 2** : dans `%UserProfile%\.wslconfig` :

```ini
[wsl2]
memory=6GB
```

Puis `wsl --shutdown` et redémarrage de Docker Desktop.

**Proxy d'entreprise** : si les téléchargements d'images échouent, réglez le proxy dans *Docker Desktop > Settings > Resources > Proxies*, ou contactez votre support.

## Sécurité

- Les ports ne sont ouverts que sur `127.0.0.1` : personne d'autre sur le réseau ne voit votre TP.
- Grafana est en accès anonyme (rôle Editor) : pratique pour un TP local, à ne jamais reproduire en production.
- Le collecteur lit le socket Docker, pour mesurer CPU et mémoire des conteneurs.
