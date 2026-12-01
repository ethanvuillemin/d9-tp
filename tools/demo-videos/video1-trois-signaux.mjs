// Vidéo 1 — Démo du jour 1, slide 17 : une lenteur, trois signaux.
// Tour de NotaDesk, présentation de chaque signal à froid, puis l'enquête :
// chaos latency on -> métriques -> logs -> trace -> chaos latency off.
import { chaos, clip, dashUrl, exploreUrl, main, offCamera, sleep, tempoSearch } from "./lib.mjs";

const panel = (page, title) => page.locator(`[data-testid="data-testid Panel header ${title}"]`);
const panelBox = (page, title) => panel(page, title).locator("xpath=..");
const LATENCY_PANEL = "Latence par service (p50 / p95 / p99)";
const P95_STAT = "Latence p95 (gateway)";
const STEPS = ["L'application", "Métriques", "Logs", "Traces", "L'enquête"];
const API = process.env.API_URL ?? "http://localhost:8080";

const ARCHI_CSS = `
  .wrap{padding:60px 50px} h1{font-size:40px;margin:0 0 6px} .sub{color:#9fb3d9;font-size:22px;margin-bottom:46px}
  .row{display:flex;align-items:center;gap:12px;margin-bottom:34px}
  .box{padding:16px 16px;border-radius:12px;background:#1c2130;border:2px solid #2f3850;font-size:21px;font-weight:600;min-width:130px;text-align:center;
    opacity:0;animation:in .5s cubic-bezier(.2,.9,.3,1) forwards}
  .box small{display:block;font-size:16px;font-weight:400;color:#9fb3d9;margin-top:4px}
  .arrow{color:#5b6478;font-size:34px;opacity:0;animation:in .4s forwards}
  .m{border-color:#ff8833} .l{border-color:#3b9cff} .t{border-color:#b77cff} .g{border-color:#f2cc0c}
  .lab{font-size:18px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#ff8833;width:130px;opacity:0;animation:in .4s forwards}
  @keyframes in{from{opacity:0;transform:translateY(18px)}to{opacity:1;transform:none}}`;

function archiHtml() {
  let d = 0;
  const box = (t, small = "", cls = "") => `<div class="box ${cls}" style="animation-delay:${(d += 0.25)}s">${t}${small ? `<small>${small}</small>` : ""}</div>`;
  const arrow = () => `<div class="arrow" style="animation-delay:${(d += 0.1)}s">→</div>`;
  const lab = (t) => `<div class="lab" style="animation-delay:${(d += 0.2)}s">${t}</div>`;
  return `<div class="wrap"><h1>NotaDesk</h1><div class="sub">Une application de gestion de dossiers de notaires, en 3 microservices</div>
    <div class="row">${lab("L'appli")}${box("Utilisateurs", "≈ 8 req/s simulées")}${arrow()}${box("gateway", "API publique")}${arrow()}${box("dossiers", "recherche · Postgres · Redis")}${box("documents", "PDF")}</div>
    <div class="row">${lab("Télémétrie")}${box("OpenTelemetry", "dans chaque service")}${arrow()}${box("Collecteur OTel")}${arrow()}
      ${box("Prometheus", "métriques", "m")}${box("Loki", "logs", "l")}${box("Tempo", "traces", "t")}${arrow()}${box("Grafana", "pour tout voir", "g")}</div></div>`;
}

main(async () => {
  chaos("reset");
  let traceId;

  await clip("v1-1-app", async (s, page) => {
    await s.card("Une lenteur, trois signaux", {
      kicker: "Jour 1 · démo · slide 17",
      sub: "D'abord un tour de l'application et de ses 3 signaux.\nPuis on casse quelque chose, et on enquête.",
      hold: 4500,
    });
    await s.html(archiHtml(), { css: ARCHI_CSS });
    await s.hideCard();
    await s.steps(STEPS, 0);
    await sleep(2600);
    await s.say("NotaDesk : une gateway qui appelle deux services. Un générateur de charge joue les utilisateurs en continu.", { kicker: "L'application" });
    await s.say("Chaque service émet sa télémétrie avec OpenTelemetry. Elle est rangée dans 3 bases, une par signal, et Grafana affiche le tout.", { kicker: "L'application" });
    const json = await (await fetch(`${API}/api/dossiers?limit=2`)).text();
    const pretty = JSON.stringify(JSON.parse(json), null, 2).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
    await s.html(`<div class="req"><b>GET</b> ${API}/api/dossiers?limit=2 <span>200 OK</span></div><pre>${pretty}</pre>`, {
      css: `.req{margin:60px 120px 0;padding:16px 22px;background:#1c2130;border-radius:10px 10px 0 0;font:600 24px Consolas,monospace;color:#9fb3d9}
        .req b{color:#73bf69;margin-right:10px} .req span{float:right;color:#73bf69}
        pre{margin:0 120px;padding:20px 24px;background:#161922;border-radius:0 0 10px 10px;font:21px/1.4 Consolas,monospace;color:#c9d1d9;height:560px;overflow:hidden}`,
    });
    await s.say("Ce que voit un client : une API qui répond en JSON. Rien ne dit si elle va bien, ni à quelle vitesse.", { kicker: "Une requête" });
  });


  await clip("v1-2-signaux", async (s, page) => {
    await s.steps(STEPS, 1);
    await s.go(dashUrl("notadesk-service", "from=now-30m&to=now"), { cover: { kicker: "Signal n°1", title: "Les métriques", sub: "Combien ? Depuis quand ?" } });
    await s.steps(STEPS, 1);
    await s.zoom(panelBox(page, P95_STAT), 2.2);
    await s.say("Une métrique, c'est un nombre mesuré dans le temps. Ici, la latence p95 de la gateway : notre référence avant l'incident.", { kicker: "Métriques" });
    await s.zoom(panelBox(page, LATENCY_PANEL), 1.6);
    await s.say("Peu coûteuses, toujours disponibles : on s'en sert pour les dashboards et les alertes.", { kicker: "À quoi ça sert" });

    await s.go(exploreUrl([{ ds: "loki", q: '{service_name="gateway"}' }], "now-5m"), { cover: { kicker: "Signal n°2", title: "Les logs", sub: "Que s'est-il passé, exactement ?" } });
    await s.steps(STEPS, 2);
    await s.click(page.getByText("requête API traitée").first());
    await s.scroll(380);
    await s.zoom(page.getByText("Fields").first().locator("xpath=../.."), 1.5);
    await s.say("Un log, c'est un événement précis, avec son contexte : route, statut, durée, `trace_id`.", { kicker: "Logs" });
    await s.say("On s'en sert pour le détail : quelle requête, quelle erreur, quel client.", { kicker: "À quoi ça sert" });

    const [t] = await tempoSearch('{ name = "search" }', 300, 1);
    await s.go(exploreUrl([{ ds: "tempo", q: t.traceID }], "now-15m"), { cover: { kicker: "Signal n°3", title: "Les traces", sub: "Où passe le temps ?" } });
    await s.steps(STEPS, 3);
    await s.scroll(470);
    await s.say("Une trace, c'est le parcours complet d'une requête : gateway → dossiers → Postgres, avec la durée de chaque étape.", { kicker: "Traces" });
    await s.say("On s'en sert pour localiser : quel service, quelle étape ralentit.", { kicker: "À quoi ça sert" });

    await s.card("Maintenant, cassons quelque chose", { kicker: "L'enquête", sub: "J'injecte une lenteur, sans dire où.", hold: 2600 });
    await s.html("");
    await s.hideCard();
    await s.steps(STEPS, 4);
    await s.terminal("docker compose run --rm chaos latency on", { run: () => chaos("latency on"), keep: 1500 });
  });

  if (process.env.ONLY_INTRO) return chaos("reset");
  await offCamera(80_000, "les métriques de latence remontent");

  await clip("v1-3-metriques", async (s, page) => {
    await s.go(dashUrl("notadesk-service", "from=now-10m&to=now"), { cover: { kicker: "1 minute plus tard", title: "Combien ? Depuis quand ?", sub: "→ les métriques" } });
    await s.steps(STEPS, 4);
    await s.zoom(panelBox(page, P95_STAT), 2.2);
    await s.say("La p95 de la gateway décolle : le symptôme est là.", { kicker: "Métriques" });
    await s.zoom(panelBox(page, LATENCY_PANEL), 1.6);
    await s.say("La p95 et la p99 dépassent la seconde… mais la p50 bouge à peine : seuls ~20 % des appels sont lents. Une moyenne l'aurait caché.", { kicker: "Métriques" });
  });

  await clip("v1-4-logs", async (s, page) => {
    await s.go(exploreUrl([{ ds: "loki", q: '{service_name="gateway"} | duration_ms > 800' }], "now-5m"), { cover: { kicker: "Logs", title: "Quoi exactement ?" } });
    await s.steps(STEPS, 4);
    await s.zoom(page.locator(".monaco-editor").first(), 1.8);
    await s.say("On filtre les logs de la gateway à plus de 800 ms.", { kicker: "Logs" });
    await s.zoom(null);
    await s.click(page.getByText("requête API traitée").first());
    await s.scroll(420);
    const link = page.locator("a, button").filter({ hasText: /^Trace: / }).first();
    traceId = (await link.textContent()).replace("Trace:", "").trim();
    await s.zoom(page.getByText("Fields").first().locator("xpath=../.."), 1.4);
    await s.say("Toutes sur `/api/dossiers` : la recherche. Et chaque log porte son `trace_id`…", { kicker: "Logs" });
    await s.spot(link, 8);
    await s.say("… un clic, et on passe du log à la trace.", { kicker: "Le pont entre les signaux" });
  });

  if (!traceId) traceId = (await tempoSearch('{name="search" && duration > 800ms}', 300, 1))[0].traceID;

  await clip("v1-5-trace", async (s, page) => {
    await s.go(exploreUrl([{ ds: "tempo", q: traceId }], "now-15m"), { cover: { kicker: "Traces", title: "Où ?" } });
    await s.steps(STEPS, 4);
    await s.scroll(470);
    const row = page.getByText(/^search \(/).first();
    const b = await s.boxOf(row);
    await s.spotRect(b.x - 50, b.y - 6, 1600 - b.x + 30, b.height + 12);
    await s.say("Le span `search` du service dossiers porte presque toute la durée…", { kicker: "Le coupable" });
    await s.say("… et le temps passe AVANT les premiers SELECT. Ce n'est pas la base : c'est le code de la recherche.", { kicker: "La cause" });
    await s.unspot();
    await s.click(row);
    await s.scroll(200);
    await s.zoom(page.getByText("Span attributes").locator("xpath=../..").first(), 1.6);
    await s.say("Ses attributs métier : le texte cherché (`dossier.query`) et le nombre de résultats.", { kicker: "Spans métier" });
  });

  await clip("v1-6-fin", async (s) => {
    await s.html("");
    await s.terminal("docker compose run --rm chaos latency off", { run: () => chaos("latency off"), keep: 1200 });
    await s.hideTerminal();
    await s.card("Combien ? Quoi ? Où ?", {
      kicker: "À retenir",
      sub: "Métriques → le symptôme.  Logs → le détail.  Traces → la localisation.\nLe `trace_id` relie les trois. Moins de 2 minutes d'enquête.",
      hold: 6000,
    });
  });
});
