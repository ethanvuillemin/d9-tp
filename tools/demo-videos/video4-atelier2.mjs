// Vidéo 4 — Corrigé de l'atelier 2 : votre premier SLO (fiche, SLI, dashboard, alerte).
import path from "node:path";
import { chapters, chaos, clip, dashUrl, exploreUrl, GRAFANA, log, main, offCamera, ROOT, sleep } from "./lib.mjs";

const M = "http_server_request_duration_seconds";
const SEL = 'service_name="gateway", http_route="/api/dossiers"';
const SLI_DISPO = `sum(rate(${M}_count{${SEL}, http_response_status_code!~"5.."}[5m]))\n/ sum(rate(${M}_count{${SEL}}[5m]))`;
const SLI_LATENCE = `sum(rate(${M}_bucket{${SEL}, le="0.3"}[5m]))\n/ sum(rate(${M}_count{${SEL}}[5m]))`;
const BURN_RULE = "[Bonne] Budget d'erreur de la gateway consommé trop vite";
const SOLUTION_UID = "notadesk-slo-solution";
const ALERT_TIMEOUT_MS = 30 * 60_000;
const sloUrl =(svc) => dashUrl(SOLUTION_UID, `from=now-15m&to=now&var-service=${svc}`);

const ficheCss = `
  .wrap{padding:34px 110px} h1{font-size:36px;margin:0 0 6px} .sub{color:#9fb3d9;font-size:20px;margin-bottom:18px}
  table{border-collapse:collapse;width:100%;font-size:21px} td{padding:9px 18px;border-bottom:1px solid #2c3140}
  td:first-child{color:#9fb3d9;width:24%} td:last-child{color:#fff} b{color:#ffb37a}`;

/** Déplie le dossier NotaDesk et son groupe de règles dans la liste des alertes. */
async function expandAlertGroup(s, page) {
  for (const label of ["NotaDesk", "notadesk-exemples"]) {
    const el = page.getByText(label, { exact: true }).last();
    if (await el.count()) await s.click(el).catch((e) => log(`dépliage ${label} impossible : ${e.message}`));
  }
  await sleep(1500);
}

async function alertState(title) {
  const res = await fetch(`${GRAFANA}/api/prometheus/grafana/api/v1/rules`);
  const body = await res.json();
  const rule = body.data.groups.flatMap((g) => g.rules).find((r) => r.name === title);
  return rule?.state ?? "inconnu";
}

async function waitAlert(title, wanted, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const state = await alertState(title);
    log(`alerte « ${title} » : ${state}`);
    if (state === wanted) return true;
    if (Date.now() > deadline) return false;
    await sleep(15_000);
  }
}

chapters(["Fiche SLO", "SLI", "Dashboard", "Alerte", "Test"], { "v4-2-fiche": 0, "v4-3-sli": 1, "v4-4-dashboard": 2, "v4-5-alerte": 3, "v4-6-errors": 4, "v4-7-errors-constat": 4, "v4-8-cascade": 4 });

main(async () => {
  // ONLY_FINAL=1 : relance la cascade et ré-enregistre seulement le clip final (alerte qui sonne).
  if (process.env.ONLY_FINAL) {
    chaos("cascade on");
    return recordFiringClip(Date.now());
  }
  chaos("reset");
  await fetch(`${GRAFANA}/api/dashboards/uid/${SOLUTION_UID}`, { method: "DELETE" }); // ré-enregistrement propre

  await clip("v4-1-intro", async (s) => {
    await s.card("Atelier 2 · Votre premier SLO", {
      kicker: "Jour 1 · corrigé · livrable 1",
      sub: "1. Choisir un parcours critique\n2. Remplir la fiche SLO\n3. Écrire la requête du SLI\n4. Compléter le dashboard\n5. Créer l'alerte de burn rate, et la tester",
      hold: 7500,
    });
  });

  await clip("v4-2-fiche", async (s, page) => {
    await s.html(`<div class="wrap"><h1>Fiche SLO — exemple de corrigé</h1><div class="sub">Livrable 1</div><table>
      <tr><td>Service</td><td>gateway</td></tr>
      <tr><td>Parcours</td><td>Rechercher un dossier — GET /api/dossiers?q=</td></tr>
      <tr><td>Pourquoi</td><td>Premier geste de la journée pour tous les utilisateurs de l'étude</td></tr>
      <tr><td>Type de SLI</td><td>Disponibilité + latence</td></tr>
      <tr><td>Définition</td><td>Bonne requête = réponse non 5xx <b>et</b> en moins de 300 ms</td></tr>
      <tr><td>Objectif</td><td>99,5 %</td></tr>
      <tr><td>Fenêtre</td><td>28 jours glissants</td></tr>
      <tr id="budget"><td>Budget</td><td>0,5 % × 40 320 min = 201,6 min ≈ <b>3 h 22</b></td></tr>
      <tr id="alerte"><td>Alerte</td><td>Burn rate &gt; 14,4 sur 1 h (confirmé sur 5 min) → astreinte</td></tr>
      <tr><td>Exclusions</td><td>404, /health, trafic du générateur de tests si identifiable</td></tr></table></div>`, { css: ficheCss });
    await s.say("Le parcours choisi : la recherche de dossiers, le premier geste de la journée pour tous les utilisateurs.", { kicker: "Étapes 1 et 2" });
    await s.spot(page.locator("#budget"));
    await s.say("Le budget d'erreur : 0,5 % des 40 320 minutes de 28 jours, soit environ 3 h 22.", { kicker: "Budget d'erreur" });
    await s.spot(page.locator("#alerte"));
    await s.say("Burn rate 14,4 : à ce rythme, 2 % du budget part en une heure. Il faut réagir maintenant.", { kicker: "Alerte" });
    await s.unspot();
  });

  await clip("v4-3-sli", async (s, page) => {
    await s.card("Étape 3 · La requête du SLI", { kicker: "Corrigé", sub: "Bons événements / événements totaux, sur 5 minutes.", hold: 3500 });
    await s.go(exploreUrl([{ ds: "prometheus", q: SLI_DISPO }], "now-15m"));
    await s.hideCard();
    await s.spot(page.locator(".monaco-editor").first(), 4);
    await s.say("SLI de disponibilité : les requêtes de recherche qui ne sont pas des 5xx, divisées par toutes les requêtes de recherche.", { kicker: "Disponibilité" });
    await s.unspot();
    await s.scroll(300);
    await s.say("Résultat : 1, soit 100 % de bonnes requêtes en ce moment.", { kicker: "Disponibilité" });
    await s.go(exploreUrl([{ ds: "prometheus", q: SLI_LATENCE }], "now-15m"));
    await s.spot(page.locator(".monaco-editor").first(), 4);
    await s.say('SLI de latence : le bucket `le="0.3"` de l\'histogramme compte les requêtes servies en moins de 300 ms.', { kicker: "Latence" });
    await s.unspot();
    await s.scroll(300);
    await s.say("Vérifiez toujours les noms réels des métriques et des labels dans Explore avant d'écrire la requête.", { kicker: "Conseil" });
  });

  await clip("v4-4-dashboard", async (s, page) => {
    await s.card("Étape 4 · Compléter le dashboard", { kicker: "Corrigé", sub: "Valeur du SLI, SLI dans le temps, budget restant, burn rate.", hold: 3500 });
    await s.go(dashUrl("notadesk-slo", "from=now-15m&to=now&var-service=gateway"));
    await s.hideCard();
    await s.say("Le dashboard « SLO — à compléter » : le SLI de disponibilité est fourni, le reste est à construire.", { kicker: "Point de départ" });
    await s.go(`${GRAFANA}/dashboard/import`);
    await s.say("La solution complète est dans `grafana/solutions/slo-dashboard.json`. Dashboards → New → Import.", { kicker: "Import" });
    await page.locator('input[type="file"]').first().setInputFiles(path.join(ROOT, "grafana/solutions/slo-dashboard.json"));
    await sleep(2500);
    const importBtn = page.getByRole("button", { name: /^Import$/ }).last();
    await s.click(importBtn);
    await page.waitForURL(/\/d\//, { timeout: 15000 });
    await sleep(2500);
    await s.go(sloUrl("gateway"), { settle: 9000 });
    const rows = [
      ["SLI disponibilité (requêtes non-5xx)", "1. La valeur actuelle du SLI, sur la plage du dashboard."],
      ["Disponibilité glissante (5 min) vs objectif", "2. Le SLI dans le temps, avec la ligne de l'objectif à 99,5 %."],
      ["SLI latence (requêtes < seuil)", "Le SLI de latence, avec le seuil de 0,3 s."],
      ["Budget d'erreur restant", "3. Le budget d'erreur restant, en %."],
      ["Burn rate (1 = on consomme le budget exactement à la fin de la période)", "4. Le burn rate sur 5 min, 1 h et 6 h. 1 = budget épuisé pile à la fin de la période."],
    ];
    for (const [title, text] of rows) {
      await s.spot(page.locator(`[data-testid="data-testid Panel header ${title}"]`));
      await s.say(text, { kicker: "Dashboard SLO" });
    }
    await s.unspot();
  });

  await clip("v4-5-alerte", async (s, page) => {
    await s.card("Étape 5 · L'alerte de burn rate", { kicker: "Corrigé", sub: "Alerting → Alert rules → New alert rule", hold: 3500 });
    await s.go(`${GRAFANA}/alerting/grafana/notadesk-burn-rate/view?tab=query`);
    await s.hideCard();
    await s.say("La règle de référence est fournie : « [Bonne] Budget d'erreur de la gateway consommé trop vite ».", { kicker: "La règle" });
    await s.scroll(300);
    await s.say("Requête A : le burn rate sur 1 h. Requête B : le burn rate sur 5 min, la fenêtre courte de confirmation.", { kicker: "La règle" });
    await s.scroll(400);
    await s.say("Condition : A > 14,4 ET B > 14,4, pendant 2 minutes. La fenêtre de 5 min évite d'alerter sur un incident déjà terminé.", { kicker: "La règle" });
    await s.go(`${GRAFANA}/alerting/list?search=${encodeURIComponent("namespace:NotaDesk")}`);
    await expandAlertGroup(s, page);
    await s.say("À côté, une « mauvaise » alerte : CPU > 80 %. Elle porte sur une cause, pas sur ce que vit l'utilisateur.", { kicker: "Pour comparer" });
  });

  await clip("v4-6-errors", async (s) => {
    await s.card("Le test : chaos errors on", { kicker: "Étape 5", sub: "30 % de réponses 503 sur le service documents.", hold: 3500 });
    await s.hideCard();
    await s.html("");
    await s.terminal("docker compose run --rm chaos errors on", { run: () => chaos("errors on") });
    await s.say("On lance l'incident proposé par le cahier, puis on attend quelques minutes.", { kicker: "Test" });
  });

  await offCamera(180_000, "chaos errors : on laisse le budget se consommer");
  const errorsState = await alertState(BURN_RULE);

  await clip("v4-7-errors-constat", async (s, page) => {
    await s.go(sloUrl("documents"), { cover: { kicker: "3 minutes plus tard", title: "Le burn rate de documents…" }, settle: 12000 });
    const burn = page.locator('[data-testid^="data-testid Panel header Burn rate"]');
    await s.spot(burn);
    await s.say("Côté documents, le burn rate explose : environ 60, très au-dessus de 14,4.", { kicker: "documents" });
    await s.go(sloUrl("gateway"));
    await s.spot(burn);
    await s.say(`Côté gateway, il reste vers 4 ou 5 : l'alerte gateway ne se déclenche pas (état : ${errorsState}).`, { kicker: "gateway" });
    await s.unspot();
    await s.say("Pourquoi ? La gateway réessaie 3 fois : 30 % d'échecs deviennent environ 3 %. Et la recherche n'appelle même pas documents.", { kicker: "Les retries masquent les erreurs" });
    await s.say("Le SLO mesure ce que vit l'utilisateur : ici, il souffre peu. L'alerte a raison de se taire.", { kicker: "À retenir" });
    await s.html("");
    await s.terminal("docker compose run --rm chaos errors off", { run: () => chaos("errors off") });
    await s.terminal("docker compose run --rm chaos cascade on", { run: () => chaos("cascade on") });
    await s.say("Pour voir l'alerte sonner, il faut un incident que l'utilisateur subit vraiment : une cascade de timeouts.", { kicker: "Second test" });
  });

  // SKIP_FINAL=1 : s'arrête avant le clip final (déjà enregistré).
  if (process.env.SKIP_FINAL) return chaos("reset");
  await recordFiringClip(Date.now());
});

/** Attend (hors caméra) que l'alerte burn rate sonne pendant la cascade, puis enregistre le clip final. */
async function recordFiringClip(cascadeStartedAt) {
  const fired = await waitAlert(BURN_RULE, "firing", ALERT_TIMEOUT_MS);
  if (!fired) throw new Error("l'alerte burn rate n'a pas sonné dans le délai : clip final non enregistré");
  const minutes = Math.max(1, Math.round((Date.now() - cascadeStartedAt) / 60_000));
  log(`alerte déclenchée après ${minutes} min de cascade`);

  await clip("v4-8-cascade", async (s, page) => {
    await s.go(`${GRAFANA}/alerting/grafana/notadesk-burn-rate/view`, {
      cover: { kicker: "Quelques minutes plus tard", title: "L'alerte sonne" },
    });
    const badge = page.getByText("Firing", { exact: true }).first();
    if (await badge.count()) await s.spot(badge, 8);
    await s.say("La « bonne » alerte est passée en Pending, puis en Firing : les utilisateurs reçoivent vraiment des erreurs.", { kicker: "Alerting" });
    await s.unspot();
    await s.say("Elle exige que la fenêtre d'1 h dépasse aussi 14,4 : elle ne sonne pas pour un incident de 30 secondes.", { kicker: "Pourquoi pas tout de suite" });
    await s.go(`${GRAFANA}/alerting/grafana/notadesk-cpu-80/view`);
    const normal = page.getByText("Normal", { exact: true }).first();
    if (await normal.count()) await s.spot(normal, 8);
    await s.say("La « mauvaise », sur le CPU, reste en Normal : pendant une cascade de timeouts, le CPU est au repos.", { kicker: "Pour comparer" });
    await s.unspot();
    await s.go(sloUrl("gateway"), { settle: 9000 });
    await s.spot(page.locator('[data-testid^="data-testid Panel header Burn rate"]'));
    await s.say("Le burn rate de la gateway dépasse 14,4 sur 5 min comme sur 1 h.", { kicker: "Burn rate" });
    await s.unspot();
    await s.html("");
    await s.terminal("docker compose run --rm chaos reset", { run: () => chaos("reset") });
    await s.hideTerminal();
    await s.card("Le SLO décide pour vous", {
      kicker: "À retenir",
      sub: "On alerte sur ce que vit l'utilisateur, au rythme du budget d'erreur.\nUne alerte SLO sonne moins souvent, mais toujours à raison.",
      hold: 6500,
    });
  });
}
