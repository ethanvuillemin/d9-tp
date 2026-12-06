# Connecter Claude à Grafana via MCP (en lecture seule)

Claude interroge le Grafana du TP (métriques, logs, traces, dashboards) grâce au **serveur MCP officiel de Grafana** : l'image Docker [`grafana/mcp-grafana`](https://github.com/grafana/mcp-grafana), épinglée en **2.4.0** (amd64 et arm64).

La lecture seule est garantie à **deux niveaux** :

1. **Côté Grafana** : un *service account* au rôle **Viewer**. Même si un outil tentait d'écrire, Grafana refuserait.
2. **Côté serveur MCP** : l'option `--disable-write` retire tous les outils d'écriture. Ce sont 63 outils exposés en 2.4.0, testés : aucun `create_*`, `update_*` ni `delete_*`. Les outils SQL bruts sont aussi retirés.

## 1. Créer le token (une commande)

Depuis le dossier du TP, la stack étant démarrée :

```powershell
docker compose run --rm chaos mcp-token     # depuis docker\ (ou podman compose … depuis podman\)
```

Ou, au choix : `tools/mcp/create-token.ps1` (Windows, `-Engine podman` pour Podman), `tools/mcp/create-token.sh` (macOS/Linux) ou `make mcp-token`.

La commande crée (ou réutilise) le service account `claude-mcp-lecture` au rôle Viewer. Elle affiche un **nouveau token** `glsa_…` à chaque exécution. Copiez-le : Grafana ne le réaffichera pas.

> Les données de Grafana ne sont pas persistées : seul le dossier des plugins a un volume. Après un `docker compose down`, ou un redémarrage de `lgtm`, il faut recréer le token.

## 2. Pourquoi lancer le serveur dans le réseau Docker du TP

Le serveur MCP tourne dans un conteneur. Dans ce conteneur, `localhost:3000` désigne le conteneur lui-même, pas votre machine. On le branche donc sur le réseau du TP (`d9-tp_default`) et il joint Grafana par son nom de service, `http://lgtm:3000`. Ça marche de la même façon sous Windows, macOS et Linux, sans `host.docker.internal`.

Le transport est **stdio** (`-t stdio` et `-i`). L'image démarre en SSE par défaut : il faut forcer stdio, comme l'indique la doc officielle.

## 3. Claude Desktop

Ouvrez *Paramètres > Développeur > Modifier la configuration*. Le fichier s'appelle `claude_desktop_config.json`. Ajoutez le bloc suivant (modèle dans `tools/mcp/claude_desktop_config.example.json`) :

```json
{
  "mcpServers": {
    "grafana-tp": {
      "command": "docker",
      "args": [
        "run", "--rm", "-i",
        "--network", "d9-tp_default",
        "-e", "GRAFANA_URL=http://lgtm:3000",
        "-e", "GRAFANA_SERVICE_ACCOUNT_TOKEN",
        "-e", "DO_NOT_TRACK=1",
        "grafana/mcp-grafana:2.4.0",
        "-t", "stdio",
        "--disable-write"
      ],
      "env": {
        "GRAFANA_SERVICE_ACCOUNT_TOKEN": "glsa_COLLEZ_ICI_LE_TOKEN"
      }
    }
  }
}
```

Redémarrez Claude Desktop. Le serveur `grafana-tp` doit apparaître dans la liste des connecteurs.

## 4. Claude Code

```powershell
claude mcp add grafana-tp --env GRAFANA_SERVICE_ACCOUNT_TOKEN=glsa_COLLEZ_ICI_LE_TOKEN -- docker run --rm -i --network d9-tp_default -e GRAFANA_URL=http://lgtm:3000 -e GRAFANA_SERVICE_ACCOUNT_TOKEN -e DO_NOT_TRACK=1 grafana/mcp-grafana:2.4.0 -t stdio --disable-write
```

Vérifiez avec `claude mcp list`, puis `/mcp` dans une session Claude Code.

> `DO_NOT_TRACK=1` désactive les statistiques d'usage anonymes que le serveur envoie par défaut à Grafana Labs (comportement documenté par le projet).

## 5. Trois questions pour vérifier que ça marche

1. **Métriques** : « Quel est le débit actuel, en requêtes par seconde, de chacun des services NotaDesk ? Utilise la métrique `http_server_request_duration_seconds_count`. »
   *Attendu* : gateway, dossiers et documents, avec quelques requêtes par seconde chacun.
2. **Logs** : « Montre-moi les 5 derniers logs d'erreur du service gateway dans Loki, et dis-moi quel service amont est en cause. »
   *Attendu* : vide en temps normal, ou des erreurs sur `http://documents:8000` après `chaos errors on` ou `chaos cascade on`.
3. **Diagnostic** : « Liste les dashboards du dossier NotaDesk, puis analyse la latence p95 de la gateway sur les 15 dernières minutes. Y a-t-il eu un déploiement récent ? »
   *Attendu* : les 3 dashboards, une p95 de quelques dizaines de ms, et une mention de l'annotation si `chaos deploy …` a été lancé.

Avant l'exercice `chaos mystery` du jour 2, ces questions servent aussi de premier test : Claude trouve-t-il la cause racine ?

## Dépannage

| Symptôme | Cause probable |
|---|---|
| `network d9-tp_default not found` | La stack n'est pas démarrée (`docker compose up -d`). |
| `401 Unauthorized` | Le token est invalide : stack redémarrée depuis sa création ? Relancez `chaos mcp-token`. |
| Claude Desktop ne voit pas le serveur | JSON invalide, ou Docker Desktop arrêté. Consultez les logs MCP de Claude Desktop. |
| `endTime is required` dans une réponse | Claude a mal appelé l'outil. Il corrige en général tout seul au deuxième essai. |
