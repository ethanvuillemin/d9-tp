# Crée un service account Grafana « Viewer » et affiche son token (Windows).
Set-Location (Join-Path $PSScriptRoot "..\..")
docker compose run --rm chaos mcp-token
