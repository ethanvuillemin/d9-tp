#!/bin/sh
# Crée un service account Grafana « Viewer » et affiche son token (macOS / Linux).
cd "$(dirname "$0")/../.." && exec docker compose run --rm chaos mcp-token
