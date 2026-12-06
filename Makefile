# Raccourcis FORMATEUR (Linux, macOS ou WSL). Les participants n'en ont pas besoin :
# ils tapent les commandes « docker compose » ou « podman compose » depuis docker\ ou podman\.

# Moteur : make up (Docker) ou make ENGINE=podman up (Podman)
ENGINE ?= docker
DC = $(ENGINE) compose
CT = $(ENGINE)
# Les fichiers compose de chaque moteur sont dans son dossier (docker/ ou podman/).
DIR = $(ENGINE)
# Le formateur ajoute les limites mémoire (scénario memleak, jauges du dashboard Infra).
LIMITS = --project-directory $(DIR) -f $(DIR)/compose.yml -f $(DIR)/compose.limits.yml
COMPOSE = $(DC) $(LIMITS)
ELASTIC = $(DC) $(LIMITS) -f $(DIR)/compose.elastic.yml
CHAOS = $(COMPOSE) run --rm chaos

.PHONY: up up-elastic down reset status incident smoke mcp-token ram logs start solution

up:            ## Démarre la stack (sans Elastic)
	$(COMPOSE) up -d --build

up-elastic:    ## Démarre la stack avec Elasticsearch + Kibana
	$(ELASTIC) up -d --build

down:          ## Arrête tout (les données de télémétrie sont perdues)
	$(ELASTIC) down

reset:         ## Désactive tous les scénarios de chaos
	$(CHAOS) reset

status:        ## État des services et scénarios
	$(CHAOS) status

incident:      ## Lance un scénario : make incident S=cascade (ou S="deploy gateway 1.5.0 --bad")
	$(CHAOS) $(S) $(if $(filter latency errors cascade saturation memleak,$(S)),on,)

smoke:         ## Test de bout en bout de tous les scénarios (~5 min)
	$(CHAOS) smoke

mcp-token:     ## Crée un token Grafana « Viewer » pour le serveur MCP
	$(CHAOS) mcp-token

ram:           ## Mémoire réelle de chaque conteneur
	$(CT) stats --no-stream --format "table {{.Name}}	{{.MemUsage}}	{{.CPUPerc}}"

logs:          ## Logs applicatifs en direct
	$(COMPOSE) logs -f gateway dossiers documents

start:         ## Bascule sur la variante non instrumentée
	APP_VARIANT=start $(COMPOSE) up -d --build gateway dossiers documents

solution:      ## Bascule sur la variante instrumentée
	APP_VARIANT=solution $(COMPOSE) up -d --build gateway dossiers documents
