# Utiliser Podman à la place de Docker

La version Podman a désormais son propre dossier : **[../podman/README.md](../podman/README.md)**.

Elle contient un `compose.yml` adapté (pas de pod, `security_opt: label=disable` pour SELinux, socket via `DOCKER_SOCK`), son `.env.example` et le guide d'installation Windows avec dépannage.
