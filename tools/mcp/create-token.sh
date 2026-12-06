#!/bin/sh
# Crée un service account Grafana « Viewer » et affiche son token (macOS / Linux).
# ENGINE=podman pour utiliser Podman (docker par défaut)
ENGINE="${ENGINE:-docker}"
cd "$(dirname "$0")/../../$ENGINE" && exec "$ENGINE" compose run --rm chaos mcp-token
