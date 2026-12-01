// Vidéo 2 — Démo du jour 1, slide 24 : avant / après instrumentation.
// Enregistre aussi le clip v2-2-start, réutilisé dans le corrigé de l'atelier 1.
import { chapters, clip, dashUrl, exploreUrl, fileExcerpt, gitDiff, main, offCamera, sh, tempoSearch } from "./lib.mjs";

const SWITCH_WAIT_MS = 100_000;
const START_WAIT_MS = 330_000;
const S = "services/start";
const SOL = "services/solution";

export function switchVariant(variant) {
  return sh("docker compose up -d --build --wait gateway dossiers documents", { APP_VARIANT: variant })
    .split("\n").filter((l) => /Started|Running|Healthy/.test(l)).slice(-3).join("\n");
}

/** Clip partagé : la version start, une application « aveugle ». */
export async function recordStartClip(since) {
  await clip("v2-2-start", async (s, page) => {
    await s.card("La version « start »", { kicker: "Avant", sub: "L'application fonctionne… mais n'émet aucune télémétrie.", hold: 4000 });
    await s.go(exploreUrl([{ ds: "tempo", q: '{ resource.service.name = "dossiers" }' }], since, "now"));
    await s.hideCard();
    await s.say("Grafana → Explore → Tempo : on cherche les traces du service dossiers depuis le passage en version start…", { kicker: "Traces" });
    await s.scroll(350);
    await s.say("Rien. Aucune trace.", { kicker: "Traces" });
    // +90 s : la fenêtre de rate() ne voit plus les dernières valeurs de la version solution.
    await s.go(dashUrl("notadesk-service", `from=${since + 90_000}&to=now`));
    await s.say("Le dashboard RED est vide lui aussi : aucune métrique applicative, aucun log dans Loki.", { kicker: "Métriques et logs" });
    await s.html("");
    await s.terminal("docker compose logs --tail 6 dossiers", {
      run: () => sh("docker compose logs --no-log-prefix --tail 6 dossiers"), keep: 1500,
    });
    await s.say("Il ne reste que des print() en vrac : pas de niveau, pas de contexte, pas de trace_id.", { kicker: "Les logs bruts" });
    await s.say("En cas de lenteur, impossible de savoir quel service, quelle route, quelle requête SQL. On diagnostique à l'aveugle.", { kicker: "Constat" });
    await s.hideTerminal();
  });
}

chapters(["Avant", "Le diff", "Après"], { "v2-3-diff": 1, "v2-4-solution": 2 });

main(async () => {
  // ONLY_SOLUTION=1 : ré-enregistre seulement le clip « après » (stack déjà en solution).
  if (process.env.ONLY_SOLUTION) return recordSolutionClip(Date.now() - 300_000);
  // ONLY_START=1 : ré-enregistre seulement le clip « start », puis revient en solution.
  if (process.env.ONLY_START) {
    switchVariant("start");
    const t = Date.now();
    await offCamera(START_WAIT_MS, "les anciennes données sortent de la fenêtre");
    await recordStartClip(t);
    return switchVariant("solution");
  }
  await clip("v2-1-intro", async (s) => {
    await s.card("Avant / après instrumentation", {
      kicker: "Jour 1 · démo · slide 24",
      sub: "La même application NotaDesk, sans puis avec OpenTelemetry.\nEt le diff entre les deux.",
      hold: 6000,
    });
    await s.hideCard();
    await s.html("");
    await s.terminal("# dans .env : APP_VARIANT=start", { output: "", keep: 800 });
    await s.terminal("docker compose up -d --build", {
      output: " ✔ Container d9-tp-dossiers-1   Started\n ✔ Container d9-tp-documents-1  Started\n ✔ Container d9-tp-gateway-1    Started",
    });
    await s.say("On repasse les 3 services applicatifs en version « start » : le même code, sans aucune instrumentation.", { kicker: "Démo" });
  });

  switchVariant("start");
  const startSince = Date.now();
  // Sans marqueur d'obsolescence (ingestion OTLP), Prometheus garde 5 min les dernières valeurs.
  await offCamera(START_WAIT_MS, "la version start tourne, les anciennes données sortent de la fenêtre");
  await recordStartClip(startSince);

  await clip("v2-3-diff", async (s) => {
    await s.card("Le diff", { kicker: "Ce qu'il faut ajouter", sub: "Un fichier nouveau, et quelques lignes par service.", hold: 3500 });
    await s.code([{ title: "requirements.txt", label: "1. les dépendances", lines: gitDiff(`${S}/requirements.txt`, `${SOL}/requirements.txt`) }]);
    await s.hideCard();
    await s.spotCode("opentelemetry-sdk", "instrumentation-redis");
    await s.say("Le SDK, l'exporteur OTLP, et une instrumentation par bibliothèque : FastAPI, httpx, psycopg, Redis.", { kicker: "1. Dépendances" });
    await s.code([{ title: "common/telemetry.py", label: "2. l'initialisation (fichier nouveau)", lines: fileExcerpt(`${SOL}/common/telemetry.py`, "def _resource", "excluded_urls") }]);
    await s.spotCode("def _resource", "return Resource");
    await s.say("La Resource : le nom du service vient de OTEL_SERVICE_NAME, on ajoute `service.version`.", { kicker: "2. Initialisation" });
    await s.spotCode("def _setup_traces", "set_tracer_provider");
    await s.say("Les traces : TracerProvider → BatchSpanProcessor → exporteur OTLP vers le collecteur.", { kicker: "2. Initialisation" });
    await s.spotCode("def _setup_metrics", "metric_readers");
    await s.say("Les métriques : un MeterProvider exporté toutes les 10 secondes.", { kicker: "2. Initialisation" });
    await s.unspot();
    await s.scroll(520);
    await s.spotCode("HTTPXClientInstrumentor", "excluded_urls");
    await s.say("L'auto-instrumentation : HTTP entrant et sortant, SQL, Redis. httpx propage aussi le `traceparent` entre services.", { kicker: "3. Auto-instrumentation" });
    await s.unspot();
    await s.code([{ title: "dossiers/main.py", label: "4. dans chaque service", lines: gitDiff(`${S}/dossiers/main.py`, `${SOL}/dossiers/main.py`).slice(0, 60) }]);
    await s.spotCode("from common import chaos, db, telemetry", "telemetry.setup()");
    await s.say("Dans chaque service : `telemetry.setup()` tout en haut, AVANT de créer le pool Postgres et le client Redis.", { kicker: "4. Dans le service" });
    await s.spotCode('log.error("connexion', 'log.error("connexion');
    await s.say("Les print() deviennent des logs structurés : un message constant, le contexte dans des champs.", { kicker: "5. Logs" });
    await s.unspot();
    await s.scroll(380);
    await s.spotCode('start_as_current_span("search")', 'dossier.query');
    await s.say("Un span métier `search` autour de la recherche, avec ses attributs.", { kicker: "6. Span métier" });
    await s.unspot();
  });

  switchVariant("solution");
  const solSince = Date.now();
  await offCamera(SWITCH_WAIT_MS, "la version solution envoie sa télémétrie");

  await recordSolutionClip(solSince);

  await clip("v2-5-fin", async (s) => {
    await s.card("À vous de jouer", {
      kicker: "Atelier 1",
      sub: "C'est exactement ce que vous allez faire : partir de la version start\net instrumenter le service dossiers.\nAide : docs/ATELIER_OTEL_DIFF.md",
      hold: 6500,
    });
  });
});

/** Clip « après » : la télémétrie de la version solution arrive. */
async function recordSolutionClip(solSince) {
  await clip("v2-4-solution", async (s, page) => {
    await s.card("La version « solution »", { kicker: "Après", sub: "docker compose up -d --build, avec APP_VARIANT=solution", hold: 3500 });
    await s.go(exploreUrl([{ ds: "tempo", q: '{ resource.service.name = "dossiers" }' }], solSince, "now"));
    await s.hideCard();
    await s.scroll(350);
    await s.say("Même recherche dans Tempo : les traces arrivent.", { kicker: "Traces" });
    const [t] = await tempoSearch('{ name = "search" }', 90, 1);
    await s.go(exploreUrl([{ ds: "tempo", q: t.traceID }], solSince, "now"));
    await s.scroll(470);
    await s.say("Une requête de recherche, de bout en bout : gateway → dossiers → span search → requêtes SQL.", { kicker: "Traces" });
    await s.go(exploreUrl([{ ds: "loki", q: '{service_name="dossiers"}' }], solSince, "now"));
    await s.click(page.getByText("recherche de dossiers").first());
    await s.scroll(420);
    await s.say("Les logs sont structurés, et chacun porte son `trace_id` : un clic pour ouvrir la trace.", { kicker: "Logs" });
    await s.go(dashUrl("notadesk-service", "from=now-5m&to=now"));
    await s.say("Et les métriques RED sont de retour sur le dashboard.", { kicker: "Métriques" });
  });
}
