// Vidéo 1 — Démo du jour 1, slide 17 : une lenteur, trois signaux.
// chaos latency on -> métriques -> logs -> trace -> chaos latency off
import { chaos, clip, dashUrl, exploreUrl, main, offCamera, sleep, tempoSearch } from "./lib.mjs";

const KICK = "Démo · une lenteur, trois signaux";
const panel = (page, title) => page.locator(`[data-testid="data-testid Panel header ${title}"]`);
const LATENCY_PANEL = "Latence par service (p50 / p95 / p99)";
const P95_STAT = "Latence p95 (gateway)";

main(async () => {
  chaos("reset");
  let traceId;

  await clip("v1-1-intro", async (s, page) => {
    await s.card("Une lenteur, trois signaux", {
      kicker: "Jour 1 · démo · slide 17",
      sub: "On injecte une lenteur dans NotaDesk, puis on la suit :\nmétriques → logs → traces.",
      hold: 6000,
    });
    await s.go(dashUrl("notadesk-service"), { cover: { kicker: "Grafana", title: "Dashboard « NotaDesk — Vue service »" } });
    await s.say("Le dashboard « Vue service » applique la méthode RED : débit, erreurs, durée, pour les 3 services.", { kicker: "État normal" });
    await s.spot(panel(page, P95_STAT));
    await s.say("La latence p95 de la gateway est d'moins de 100 ms. Tout va bien.", { kicker: "État normal" });
    await s.spot(panel(page, LATENCY_PANEL));
    await s.say("Ici, la p50, la p95 et la p99 de chaque service : c'est notre référence avant l'incident.", { kicker: "État normal" });
    await s.unspot();
    await s.hideCaption();
    await s.terminal("docker compose run --rm chaos latency on", { run: () => chaos("latency on") });
    await s.say("J'injecte une lenteur, sans dire où. Il faut environ une minute pour que les métriques remontent.", { kicker: "Incident" });
  });

  await offCamera(80_000, "les métriques de latence remontent");

  await clip("v1-2-metriques", async (s, page) => {
    await s.card("1. Les métriques", { kicker: "≈ 1 minute plus tard", sub: "Combien ? Depuis quand ?", hold: 3500 });
    await s.go(dashUrl("notadesk-service", "from=now-10m&to=now"));
    await s.hideCard();
    await s.spot(panel(page, P95_STAT));
    await s.say("La p95 de la gateway décolle : le symptôme est là.", { kicker: "Métriques" });
    await s.spot(panel(page, LATENCY_PANEL));
    await s.say("La p95 et la p99 de gateway et dossiers grimpent au-delà d'une seconde… mais la p50 bouge à peine.", { kicker: "Métriques" });
    await s.say("Seule la recherche est touchée, soit environ 20 % du trafic. Une moyenne aurait masqué le problème.", { kicker: "Pourquoi la moyenne ment" });
    await s.unspot();
    await s.say("Les métriques disent combien et depuis quand. Pas encore où ni pourquoi.", { kicker: "Métriques" });
  });

  await clip("v1-3-logs", async (s, page) => {
    await s.card("2. Les logs", { kicker: "Loki", sub: "Quoi exactement ?", hold: 3000 });
    await s.go(exploreUrl([{ ds: "loki", q: '{service_name="gateway"} | duration_ms > 800' }], "now-5m"));
    await s.hideCard();
    await s.spot(page.locator(".monaco-editor").first(), 4);
    await s.say("Dans Explore → Loki : les requêtes de la gateway qui ont pris plus de 800 ms (champ `duration_ms`).", { kicker: "Logs" });
    await s.unspot();
    const line = page.getByText("requête API traitée").first();
    await s.click(line);
    await s.scroll(420);
    await s.say("Elles concernent toutes `/api/dossiers` : la recherche de dossiers.", { kicker: "Logs" });
    const link = page.locator("a, button").filter({ hasText: /^Trace: / }).first();
    traceId = (await link.textContent()).replace("Trace:", "").trim();
    await s.spot(link, 8);
    await s.say("Chaque log porte le `trace_id` de sa requête. Un clic, et on passe du log à la trace.", { kicker: "Le pont entre les signaux" });
    await s.unspot();
    await s.moveTo(link);
    await sleep(800);
  });

  if (!traceId) traceId = (await tempoSearch('{name="search" && duration > 800ms}', 300, 1))[0].traceID;

  await clip("v1-4-trace", async (s, page) => {
    await s.card("3. La trace", { kicker: "Tempo", sub: "Où ?", hold: 3000 });
    await s.go(exploreUrl([{ ds: "tempo", q: traceId }], "now-15m"));
    await s.hideCard();
    await s.say("La trace complète de la requête : gateway → dossiers → Postgres.", { kicker: "Traces" });
    await s.scroll(470);
    const row = page.getByText(/^search \(/).first();
    const b = await s.boxOf(row);
    await s.spotRect(b.x - 50, b.y - 6, 1600 - b.x + 30, b.height + 12);
    await s.say("Le span `search`, dans le service dossiers, porte presque toute la durée de la requête.", { kicker: "Le span responsable" });
    await s.say("Regardez sa barre : le temps est perdu AVANT les premiers SELECT. Ce n'est pas la base, c'est le code de la recherche.", { kicker: "La cause" });
    await s.unspot();
    await s.click(row);
    await s.scroll(200);
    await s.spot(page.getByText("Span attributes").locator("xpath=../..").first(), 6);
    await s.say("Les attributs métier du span : le texte recherché (`dossier.query`) et le nombre de résultats (`dossier.results`).", { kicker: "Spans métier" });
    await s.unspot();
    await s.say("Au passage : une quarantaine de SELECT en série, c'est le N+1 volontaire. Bizarre, mais pas la cause. On en reparle au jour 3.", { kicker: "Piège" });
  });

  await clip("v1-5-fin", async (s) => {
    await s.go(dashUrl("notadesk-service", "from=now-10m&to=now"));
    await s.terminal("docker compose run --rm chaos latency off", { run: () => chaos("latency off") });
    await s.say("Je coupe l'incident. En une à deux minutes, la p95 redescend.", { kicker: "Fin de l'incident" });
    await s.hideTerminal();
    await s.card("Combien ? Quoi ? Où ?", {
      kicker: "À retenir",
      sub: "Métriques pour le symptôme, logs pour le détail, traces pour la localisation.\nLe `trace_id` relie les trois.",
      hold: 6000,
    });
  });
});
