# Utiliser Podman à la place de Docker

Le projet est prévu pour Docker Compose. Il fonctionne aussi avec Podman, à condition de suivre cette page. Les commandes `docker compose ...` du reste de la documentation se tapent alors `podman compose ...`.

> Testé : Podman 4.9.3 rootless (cgroups v2) sous WSL 2 / Ubuntu 24.04, avec `docker-compose` v2 : la stack démarre et `chaos smoke` passe en entier (9 scénarios, dont la fuite mémoire et le crash). Non testé : macOS, Fedora/SELinux, `podman-compose`. Si une étape échoue, signalez-le au formateur avec le message d'erreur complet.

## 1. Prérequis

- Podman 4.7 ou plus récent.
- Un fournisseur Compose : **`docker-compose` v2** (recommandé) ou `podman-compose` 1.1 ou plus récent.
  `podman compose` délègue à l'un des deux. Avec `podman-compose` plus ancien, l'ordre de démarrage (`depends_on` avec santé) n'est pas respecté et certains services peuvent redémarrer au premier lancement.
- Sur Windows et macOS : une machine Podman avec au moins 6 Go de RAM.
  ```powershell
  podman machine init --cpus 4 --memory 6144
  podman machine start
  ```

## 2. Activer le socket de Podman

Deux composants lisent le socket du moteur de conteneurs : le collecteur OpenTelemetry (métriques des conteneurs) et l'outil `chaos` (relance de `documents` pendant le test de bout en bout).

**Linux** (Podman rootless) :

```bash
systemctl --user enable --now podman.socket
echo "DOCKER_SOCK=$XDG_RUNTIME_DIR/podman/podman.sock" >> .env
export DOCKER_HOST=unix://$XDG_RUNTIME_DIR/podman/podman.sock   # pour docker-compose
```

Sous WSL 2, Ubuntu 24.04 : `sudo apt install podman uidmap`, puis les commandes ci-dessus (systemd doit être actif, c'est le cas par défaut).

**Windows / macOS** : le socket est dans la machine Podman. Le plus simple est de laisser `DOCKER_SOCK` vide : le chemin par défaut `/var/run/docker.sock` y est déjà fourni par Podman.

Sous Fedora ou RHEL (SELinux), rien de plus à faire : les services concernés ont `security_opt: label=disable`.

## 3. Lancer

```bash
podman compose up -d --build
podman compose run --rm chaos --help
```

Les images sont préfixées par leur registre (`docker.io/...`) pour éviter la question « quel registre ? » de Podman.

## 4. Dépannage

| Symptôme | Cause et solution |
|---|---|
| `Cannot connect to the Docker daemon` | Le socket n'est pas actif : `systemctl --user enable --now podman.socket`, puis `DOCKER_SOCK` dans `.env`. |
| Aucune métrique de conteneur, ou `chaos smoke` échoue sur `crash` | Même cause : `DOCKER_SOCK` mal renseigné. Vérifiez `ls $XDG_RUNTIME_DIR/podman/podman.sock`. |
| `permission denied` sur le socket | Exécutez en rootless avec votre utilisateur, sans `sudo`. |
| Un service démarre avant sa base et redémarre | Votre `podman-compose` est trop ancien : passez à `docker-compose` v2 ou relancez `podman compose up -d`. |
| Avertissement « configured to build using Bake, but buildkit isn't enabled » | Sans gravité. Pour le faire disparaître : `export COMPOSE_BAKE=false`. |
| `docker stats` introuvable | Utilisez `podman stats --no-stream`. |
| `network d9-tp_default was found but has incorrect label` | Le réseau vient d'un autre fournisseur compose : `podman compose down`, `podman rm -f -a`, `podman network rm d9-tp_default`, puis relancer. |
| `crun: open memory.max for writing` | Limite mémoire non permise en rootless. Les limites ne sont plus dans le compose par défaut : faites `git pull`, puis `podman compose down` et `podman compose up -d`. |
| Le conteneur `lgtm` est tué (code 137) | La machine Podman manque de RAM : `podman machine set --memory 6144`. |
