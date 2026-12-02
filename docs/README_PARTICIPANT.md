# Environnement de TP — installation (participants)

Vous allez faire tourner sur votre poste **NotaDesk**, une petite application fictive de gestion de dossiers pour une étude notariale imaginaire, ainsi qu'une stack d'observabilité complète : Grafana, Prometheus, Loki, Tempo et un collecteur OpenTelemetry.

**Vous n'avez besoin que de Docker.** Pas de Python, de `make` ni de bash : tous les outils tournent dans des conteneurs. Toutes les données sont fictives.

## Ressources nécessaires

| | Minimum | Recommandé |
|---|---|---|
| RAM allouée à Docker | 4 Go | 6 Go (8 Go avec Elastic) |
| Disque libre | 8 Go | 12 Go (avec Elastic) |
| CPU | 2 cœurs | 4 cœurs |
| Logiciel | Docker Desktop 4.x (Windows / macOS) ou Docker Engine 24+ avec le plugin Compose v2 (Linux) | |

Mesuré : environ 1,5 Go de RAM réellement utilisée sans Elastic, et environ 2,9 Go avec. Voir `ARCHITECTURE.md`.

## Installation en 5 étapes

**1. Installer et démarrer Docker.**
Windows et macOS : [Docker Desktop](https://docs.docker.com/desktop/). Linux : Docker Engine et le plugin `docker compose`.
Vérification dans un terminal (PowerShell, Terminal, etc.) :

```powershell
docker compose version
```

**2. Récupérer le dossier du TP.**
Téléchargez l'archive fournie par le formateur et décompressez-la, ou clonez le dépôt avec `git clone`. Ouvrez ensuite un terminal **dans ce dossier** : celui qui contient `docker-compose.yml`.

**3. Démarrer.**

```powershell
docker compose up -d
```

Le premier lancement télécharge environ 2 Go d'images (6 Go une fois décompressées) et construit les applications (5 à 10 min selon la connexion). Les suivants prennent moins d'une minute.

**4. Vérifier.**

```powershell
docker compose ps
```

Tous les services doivent être `Up`, ceux qui ont un healthcheck `(healthy)`. Puis ouvrez :

- **Grafana** : http://localhost:3000, puis *Dashboards > NotaDesk > NotaDesk — Vue service*. Les courbes se remplissent en 1 à 2 minutes : un générateur de charge simule des utilisateurs.
- **L'API** : http://localhost:8080/api/dossiers/42

**5. Tester l'injecteur d'incidents.**

```powershell
docker compose run --rm chaos status
```

Vous devez voir les 3 services « en ligne ». Le formateur vous dira quand lancer des incidents.

## Commandes utiles

| Je veux… | Commande |
|---|---|
| voir l'état des services et des incidents | `docker compose run --rm chaos status` |
| arrêter tous les incidents | `docker compose run --rm chaos reset` |
| relancer un service tombé | `docker compose up -d documents` |
| lire les logs d'un service | `docker compose logs -f gateway` |
| arrêter le TP (libère la RAM) | `docker compose down` |
| tout supprimer, images comprises | `docker compose down --rmi all -v` |

Pour la journée Elastic, le formateur vous donnera cette commande :

```powershell
docker compose -f docker-compose.yml -f docker-compose.elastic.yml up -d
```

Kibana sera alors sur http://localhost:5601.

## Dépannage

> Vous utilisez Podman et non Docker ? Suivez d'abord [PODMAN.md](PODMAN.md).

### Tous systèmes

| Symptôme | Solution |
|---|---|
| `port is already allocated` (3000, 8080 ou 5601) | Un autre logiciel utilise ce port. Arrêtez-le, ou lancez `docker ps` pour trouver un ancien conteneur à arrêter. |
| Un conteneur `Exited (137)` | Il a manqué de mémoire. Augmentez la RAM allouée à Docker (voir plus bas). Exception : `documents` peut être tué volontairement pendant un exercice. |
| Grafana affiche « No data » | Attendez 2 minutes. Sinon : `docker compose ps` (tout est-il `Up` ?) et `docker compose logs otel-collector`. |
| `chaos` répond « injoignable » | Le service est arrêté, parfois volontairement : `docker compose up -d documents`. |
| Tout est lent au démarrage | Normal la première fois (téléchargements). Ensuite, vérifiez la RAM allouée à Docker. |

### Windows

- **Docker Desktop doit être démarré** (icône de baleine stable dans la barre des tâches) avant toute commande. L'erreur `open //./pipe/dockerDesktopLinuxEngine` signifie qu'il ne l'est pas.
- Utilisez le **backend WSL 2** (*Settings > General > Use the WSL 2 based engine*).
- **RAM** : avec WSL 2, la mémoire se règle dans `%UserProfile%\.wslconfig` :

  ```ini
  [wsl2]
  memory=6GB
  ```

  Exécutez ensuite `wsl --shutdown` et redémarrez Docker Desktop.
- Si le dossier du TP est sous OneDrive, déplacez-le dans un dossier local, par exemple `C:\tp\`. La synchronisation peut gêner Docker.
- Antivirus d'entreprise ou proxy : si les téléchargements d'images échouent, contactez votre support (configuration du proxy dans *Settings > Resources > Proxies*).

### macOS (Intel ou Apple Silicon)

- Toutes les images existent en arm64 : aucune émulation n'est nécessaire sur M1, M2, M3 ou M4.
- **RAM** : *Docker Desktop > Settings > Resources > Memory*, à mettre à 6 Go au moins.
- Si `docker` n'est pas reconnu : relancez le terminal après l'installation de Docker Desktop.

### Linux

- Si `permission denied ... docker.sock` : ajoutez votre utilisateur au groupe `docker` (`sudo usermod -aG docker $USER`, puis reconnectez-vous) ou utilisez `sudo`.
- `docker-compose` (avec un tiret, v1) n'est pas supporté : il faut `docker compose` (v2).
- Le collecteur lit `/var/run/docker.sock` pour les métriques des conteneurs. Avec Docker *rootless*, ce chemin diffère : les métriques de conteneurs seront absentes, le reste fonctionne.

## Et la sécurité ?

- Les ports ne sont ouverts que sur `127.0.0.1` : personne d'autre sur le réseau ne voit votre TP.
- Grafana est en accès anonyme (rôle Editor) : c'est pratique pour un TP local, à ne jamais reproduire en production.
- Le collecteur a accès en lecture au socket Docker, pour mesurer CPU et mémoire des conteneurs.
