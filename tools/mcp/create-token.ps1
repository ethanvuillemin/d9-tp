# Crée un service account Grafana « Viewer » et affiche son token (Windows).
# Usage : .\tools\mcp\create-token.ps1            (Docker)
#         .\tools\mcp\create-token.ps1 -Engine podman
param([ValidateSet("docker", "podman")][string]$Engine = "docker")
Set-Location (Join-Path $PSScriptRoot "..\..\$Engine")
& $Engine compose run --rm chaos mcp-token
