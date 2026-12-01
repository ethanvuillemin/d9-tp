// Vidéo 3 — Corrigé de l'atelier 1 : instrumenter et enquêter.
// L'étape 1 (version start) réutilise le clip v2-2-start de la vidéo 2.
import { chapters, chaos, clip, exploreUrl, fileExcerpt, gitDiff, main, offCamera, sh, tempoSearch } from "./lib.mjs";

const SOL = "services/solution";
const P95_ROUTE = (svc) =>
  `histogram_quantile(0.95, sum by (le, http_route) (rate(http_server_request_duration_seconds_bucket{service_name="${svc}"}[1m])))`;
const hhmm = (d) => d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });

const tableCss = `
  .wrap{padding:60px 110px} h1{font-size:40px;margin:0 0 8px} .sub{color:#9fb3d9;font-size:22px;margin-bottom:30px}
  table{border-collapse:collapse;width:100%;font-size:24px} td{padding:15px 20px;border-bottom:1px solid #2c3140;vertical-align:top}
  td:first-child{color:#9fb3d9;width:36%} td:last-child{color:#fff;font-weight:600} code{font-family:Consolas,monospace;color:#ffb37a}`;

chapters(["Instrumenter", "Logs utiles", "L'enquête", "Bonus"], { "v3-2-instrumentation": 0, "v3-3-logs": 1, "v3-4-enquete-metriques": 2, "v3-5-enquete-trace": 2, "v3-6-bonus": 3 });

main(async () => {
  chaos("reset");

  await clip("v3-1-intro", async (s) => {
    await s.card("Atelier 1 · Instrumenter et enquêter", {
      kicker: "Jour 1 · corrigé",
      sub: "1. Partir d'une application aveugle\n2. Instrumenter le service dossiers\n3. Rendre les logs utiles\n4. L'enquête : trouver le span responsable\nBonus : un panneau avec Claude",
      hold: 7500,
    });
  });

  await clip("v3-2-instrumentation", async (s) => {
    await s.card("Étape 2 · Instrumenter dossiers", { kicker: "Corrigé", sub: "Dépendances, initialisation, auto-instrumentation, Resource.", hold: 3500 });
    await s.code([{ title: "requirements.txt", label: "dépendances", lines: gitDiff("services/start/requirements.txt", `${SOL}/requirements.txt`) }]);
    await s.hideCard();
    await s.spotCode("opentelemetry-sdk", "instrumentation-redis");
    await s.say("Le SDK, l'exporteur OTLP et les 4 instrumentations : FastAPI, httpx, psycopg, Redis.", { kicker: "Dépendances" });
    await s.code([{ title: "common/telemetry.py", label: "initialisation", lines: fileExcerpt(`${SOL}/common/telemetry.py`, "def _resource", "excluded_urls") }]);
    await s.spotCode("def _resource", "return Resource");
    await s.say("La Resource : `service.name` (variable OTEL_SERVICE_NAME) et `service.version`.", { kicker: "Initialisation" });
    await s.spotCode("def _setup_traces", "set_logger_provider");
    await s.say("TracerProvider, MeterProvider et LoggerProvider, chacun avec son exporteur OTLP. L'adresse du collecteur vient de OTEL_EXPORTER_OTLP_ENDPOINT.", { kicker: "Initialisation" });
    await s.unspot();
    await s.scroll(520);
    await s.spotCode("HTTPXClientInstrumentor", "excluded_urls");
    await s.say("Puis l'auto-instrumentation de FastAPI, du client HTTP, de Postgres et de Redis.", { kicker: "Auto-instrumentation" });
    await s.unspot();
    await s.html("");
    await s.terminal("docker compose up -d --build dossiers", { output: " ✔ Container d9-tp-dossiers-1  Started" });
    await s.hideTerminal();
    await s.go(exploreUrl([{ ds: "tempo", q: '{ resource.service.name = "dossiers" }' }], "now-5m"));
    await s.scroll(350);
    await s.say("Vérification dans Tempo : les traces du service dossiers arrivent.", { kicker: "Vérification" });
  });

  await clip("v3-3-logs", async (s, page) => {
    await s.card("Étape 3 · Rendre les logs utiles", { kicker: "Corrigé", sub: "Logs JSON, trace_id dans chaque log, span métier.", hold: 3500 });
    await s.code([{ title: "common/telemetry.py", label: "logs JSON", lines: fileExcerpt(`${SOL}/common/telemetry.py`, "class JsonFormatter", "return json.dumps") }]);
    await s.hideCard();
    await s.spotCode("ctx = trace.get_current_span", "span_id");
    await s.say("Le formatter JSON lit le span courant et ajoute `trace_id` et `span_id`, au format hexadécimal.", { kicker: "trace_id dans les logs" });
    await s.unspot();
    await s.code([{ title: "dossiers/main.py", label: "span manuel", lines: fileExcerpt(`${SOL}/dossiers/main.py`, "@app.get(\"/dossiers/recherche\")", "return results") }]);
    await s.spotCode('start_as_current_span("search")', 'dossier.query');
    await s.say("Un span manuel `search` autour de la recherche, avec le texte recherché…", { kicker: "Span métier" });
    await s.spotCode("dossier.results", "aucun résultat");
    await s.say("… et le nombre de résultats. Bonus : un événement quand la recherche ne trouve rien.", { kicker: "Span métier" });
    await s.unspot();
    await s.html("");
    await s.terminal("docker compose logs --tail 2 dossiers", {
      run: () => sh("docker compose logs --no-log-prefix --tail 2 dossiers"), keep: 2000,
    });
    await s.say("Sur la sortie standard : du JSON, avec le trace_id.", { kicker: "Vérification" });
    await s.hideTerminal();
    await s.go(exploreUrl([{ ds: "loki", q: '{service_name="dossiers"} | resultats > 0' }], "now-5m"));
    await s.click(page.getByText("recherche de dossiers").first());
    await s.scroll(420);
    const link = page.locator("a, button").filter({ hasText: /^Trace: / }).first();
    await s.spot(link, 8);
    await s.say("Dans Loki, on clique sur un log : le lien vers sa trace est là. Vérification réussie.", { kicker: "Vérification" });
    await s.unspot();
    const empty = await tempoSearch("{ span.dossier.results = 0 }", 900, 1);
    const q = empty.length ? "{ span.dossier.results = 0 }" : '{ name = "search" }';
    await s.go(exploreUrl([{ ds: "tempo", q }], "now-15m"));
    await s.scroll(350);
    await s.say(`Les attributs métier deviennent interrogeables : \`${q}\`.`, { kicker: "Bonus TraceQL" });
  });

  const incidentAt = new Date();
  await clip("v3-4-enquete-metriques", async (s) => {
    await s.card("Étape 4 · L'enquête", { kicker: "Corrigé", sub: "Le formateur déclenche un incident, sans dire lequel.", hold: 3500 });
    await s.hideCard();
    await s.html("");
    await s.terminal("docker compose run --rm chaos latency on", { run: () => chaos("latency on") });
    await s.say("(Formateur) Incident déclenché. Côté participants, on ne sait rien.", { kicker: "Incident" });
  });

  await offCamera(90_000, "la latence s'accumule");

  await clip("v3-5-enquete-trace", async (s, page) => {
    await s.go(exploreUrl([{ ds: "prometheus", q: P95_ROUTE("gateway") }], "now-10m"), { cover: { kicker: "Symptôme", title: "1. Les métriques" } });
    await s.spot(page.locator(".monaco-editor").first(), 4);
    await s.say("Explore → Prometheus : la latence p95 de la gateway, par route.", { kicker: "Symptôme" });
    await s.unspot();
    await s.scroll(300);
    await s.say(`Une seule route décolle : \`/api/dossiers\`, la recherche, depuis ${hhmm(incidentAt)}. Les autres routes sont normales.`, { kicker: "Symptôme" });
    await s.go(exploreUrl([{ ds: "tempo", q: '{ resource.service.name = "gateway" && duration > 1s }' }], "now-5m"), { cover: { kicker: "Localisation", title: "2. Une trace lente" } });
    await s.scroll(350);
    await s.say("Tempo : les traces de la gateway de plus d'une seconde. Toutes sur GET /api/dossiers.", { kicker: "Traces" });
    const [slow] = await tempoSearch('{ resource.service.name = "gateway" && duration > 1s }', 300, 1);
    await s.go(exploreUrl([{ ds: "tempo", q: slow.traceID }], "now-15m"), { cover: { kicker: "Localisation", title: "3. Le span responsable" } });
    await s.scroll(470);
    const row = page.getByText(/^search \(/).first();
    const b = await s.boxOf(row);
    await s.spotRect(b.x - 50, b.y - 6, 1600 - b.x + 30, b.height + 12);
    await s.say("Le span `search` du service dossiers porte presque toute la durée, et le temps passe avant les SELECT.", { kicker: "Cause" });
    await s.unspot();
    await s.html(`<div class="wrap"><h1>Notre réponse</h1><div class="sub">Atelier 1 · étape 4</div><table>
      <tr><td>Service et route touchés</td><td>gateway et dossiers · <code>GET /api/dossiers</code> (recherche)</td></tr>
      <tr><td>Heure de début</td><td>${hhmm(incidentAt)}</td></tr>
      <tr><td>Span responsable</td><td><code>search</code> (service dossiers), lent avant toute requête SQL</td></tr>
      <tr><td>Temps mis pour trouver</td><td>moins de 2 minutes, grâce aux traces</td></tr>
      <tr><td>Chemin suivi</td><td>métrique (p95 par route) → trace lente → span</td></tr>
      </table></div>`, { css: tableCss });
    await s.say("La cause : une latence injectée de 0,8 à 2 s dans la recherche. Avec les seuls logs, on aurait cherché bien plus longtemps.", { kicker: "Réponse" });
    await s.say("Et si vous avez remarqué la quarantaine de SELECT en série : c'est le N+1 volontaire. Bravo, on en reparle au jour 3.", { kicker: "Bonus" });
  });

  await clip("v3-6-bonus", async (s, page) => {
    await s.card("Bonus · Un panneau avec Claude", { kicker: "Corrigé", sub: "« Écris la requête PromQL de la latence p95 par route du service dossiers. »", hold: 4500 });
    await s.go(exploreUrl([{ ds: "prometheus", q: P95_ROUTE("dossiers") }], "now-10m"));
    await s.hideCard();
    await s.spot(page.locator(".monaco-editor").first(), 4);
    await s.say("La requête proposée : histogram_quantile sur les _bucket, regroupés par `le` et `http_route`.", { kicker: "Bonus" });
    await s.unspot();
    await s.scroll(300);
    await s.say("On vérifie avant d'adopter : les routes existent, les valeurs sont en secondes, et la recherche ressort bien pendant l'incident.", { kicker: "Toujours vérifier" });
  });

  await clip("v3-7-fin", async (s) => {
    await s.html("");
    await s.terminal("docker compose run --rm chaos reset", { run: () => chaos("reset") });
    await s.hideTerminal();
    await s.card("Instrumenter, c'est investir", {
      kicker: "À retenir",
      sub: "Sans instrumentation, on diagnostique à l'aveugle.\nAvec les traces, la cause se trouve en quelques minutes.",
      hold: 6000,
    });
  });
});
