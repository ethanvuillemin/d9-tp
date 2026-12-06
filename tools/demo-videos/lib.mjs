// Moteur d'enregistrement des vidéos de démo : chaque « clip » est enregistré
// dans son propre contexte Edge (Playwright), puis assemble.mjs les concatène.
import { chromium } from "playwright-core";
import { execSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { speak } from "./tts.mjs";

export const HERE = import.meta.dirname;
export const ROOT = path.resolve(HERE, "../..");
/** Dossier compose utilisé pour les démos (docker/ par défaut). */
export const COMPOSE_DIR = path.join(ROOT, process.env.ENGINE_DIR || "docker");
export const GRAFANA = process.env.GRAFANA_URL ?? "http://localhost:3000";
export const CLIPS = path.join(HERE, "out", "clips");
const VIEWPORT = { width: 1600, height: 900 };
const OVERLAY = fs.readFileSync(path.join(HERE, "overlay.js"), "utf8");
const DEFAULT_SETTLE_MS = 7000;
/** Marge gardée de part et d'autre d'une coupe (ms). */
const CUT_MARGIN_MS = 250;

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const log = (...a) => process.stdout.write(`[${new Date().toLocaleTimeString("fr-FR")}] ${a.join(" ")}\n`);

/** Exécute une commande dans le dossier compose (docker/) et renvoie sa sortie standard. */
export function sh(cmd, env = {}) {
  log("$", cmd);
  return execSync(cmd, { cwd: COMPOSE_DIR, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } }).trim();
}

export const chaos = (args) => sh(`docker compose run --rm chaos ${args}`);

/** Attente hors caméra, avec un rappel régulier dans la console. */
export async function offCamera(ms, why) {
  log(`hors caméra ${Math.round(ms / 1000)} s : ${why}`);
  await sleep(ms);
}

async function grafanaJson(p) {
  const res = await fetch(`${GRAFANA}${p}`);
  if (!res.ok) throw new Error(`${p} -> ${res.status} ${await res.text()}`);
  return res.json();
}

export const promInstant = async (expr) =>
  (await grafanaJson(`/api/datasources/proxy/uid/prometheus/api/v1/query?query=${encodeURIComponent(expr)}`)).data.result;

/** Cherche des traces dans Tempo (TraceQL) sur les `sinceS` dernières secondes. */
export async function tempoSearch(traceql, sinceS = 600, limit = 20) {
  const end = Math.floor(Date.now() / 1000);
  const q = new URLSearchParams({ q: traceql, start: String(end - sinceS), end: String(end), limit: String(limit) });
  return (await grafanaJson(`/api/datasources/proxy/uid/tempo/api/search?${q}`)).traces ?? [];
}

// ---------------------------------------------------------------- Code source
/** Lignes du diff entre deux chemins du dépôt (sans les en-têtes git). */
export function gitDiff(a, b, context = 2) {
  const r = spawnSync("git", ["diff", "--no-index", "--no-color", `-U${context}`, a, b], { cwd: ROOT, encoding: "utf8" });
  if (r.status > 1) throw new Error(r.stderr);
  return r.stdout.split("\n")
    .filter((l) => l && !/^(diff --git|index |--- |\+\+\+ |new file mode)/.test(l))
    .map((l) => ({ kind: l.startsWith("@@") ? "hunk" : l[0] === "+" ? "add" : l[0] === "-" ? "del" : "ctx", text: l }));
}

/** Extrait de fichier, numéroté : de la ligne contenant `fromText` jusqu'à celle contenant `toText` (incluse). */
export function fileExcerpt(rel, fromText, toText) {
  const all = fs.readFileSync(path.join(ROOT, rel), "utf8").split(/\r?\n/);
  const start = all.findIndex((l) => l.includes(fromText));
  const end = all.findIndex((l, i) => i >= start && l.includes(toText));
  if (start < 0 || end < 0) throw new Error(`${rel} : repères introuvables (${fromText} / ${toText})`);
  return all.slice(start, end + 1).map((text, i) => ({ kind: "ctx", text, n: start + 1 + i }));
}

const CODE_CSS = `
  .file{margin:26px 40px 140px;border:1px solid #2c3140;border-radius:10px;overflow:hidden;background:#161922}
  .file h2{margin:0;padding:12px 18px;font:600 19px Consolas,monospace;background:#202534;color:#9fb3d9}
  .file h2 span{color:#ff8833;font-family:"Segoe UI",Arial;margin-left:12px;font-weight:600}
  pre{margin:0;padding:10px 0;font:19px/1.5 Consolas,"Cascadia Mono",monospace}
  .l{padding:0 18px;white-space:pre}
  .l .n{display:inline-block;width:44px;color:#5b6478;user-select:none}
  .add{background:rgba(46,160,67,.18);color:#aff5b4}
  .del{background:rgba(248,81,73,.16);color:#ffc1bc}
  .hunk{color:#7c8db5;background:#1b2030}
  .ctx{color:#c9d1d9}`;

// ---------------------------------------------------------------- URLs Grafana
const DS = {
  prometheus: { type: "prometheus", uid: "prometheus" },
  loki: { type: "loki", uid: "loki" },
  tempo: { type: "tempo", uid: "tempo" },
};

function query(ds, text, extra = {}) {
  if (ds === "tempo") return { refId: "A", datasource: DS.tempo, queryType: "traceql", query: text, limit: 20, tableType: "traces", ...extra };
  return { refId: "A", datasource: DS[ds], expr: text, ...extra };
}

/** URL Explore ; panes = [{ ds, q, extra? }], une ou deux colonnes. */
export function exploreUrl(panes, from = "now-15m", to = "now") {
  const obj = {};
  panes.forEach((p, i) => {
    obj[String.fromCharCode(97 + i)] = { datasource: p.ds, queries: [query(p.ds, p.q, p.extra)], range: { from: String(from), to: String(to) } };
  });
  return `${GRAFANA}/explore?schemaVersion=1&orgId=1&panes=${encodeURIComponent(JSON.stringify(obj))}`;
}

export const dashUrl = (uid, params = "from=now-15m&to=now") => `${GRAFANA}/d/${uid}?orgId=1&${params}`;

// ---------------------------------------------------------------- Scène
export class Stage {
  constructor(page, t0 = Date.now()) {
    this.page = page;
    this.termLines = [];
    this.t0 = t0;
    this.cuts = [];
    this.voice = [];
  }

  /** Lance la narration d'un texte maintenant ; renvoie sa durée (ms). */
  narrate(text) {
    if (process.env.NO_VOICE) return 0;
    const v = speak(text);
    this.voice.push({ t: this.#now() / 1000, file: v.file });
    return v.duration * 1000;
  }

  #now() { return Date.now() - this.t0; }

  /** Exécute fn hors montage : ce temps sera coupé à l'assemblage. */
  async offCut(fn) {
    const a = this.#now();
    const r = await fn();
    const b = this.#now();
    if (b - a > 2 * CUT_MARGIN_MS) this.cuts.push([(a + CUT_MARGIN_MS) / 1000, (b - CUT_MARGIN_MS) / 1000]);
    return r;
  }

  /** Barre de chapitres en haut de l'écran. */
  async steps(list, i) { await this.#set({ steps: list ? { list, i } : null }); }

  /** Zoom animé centré sur un élément (null pour revenir à 1). */
  async zoom(locator, s = 1.6) {
    if (!locator) { await this.#set({ zoom: null, spot: null }); await sleep(900); return; }
    await this.#set({ zoom: null });
    const b = await this.boxOf(locator);
    const W = VIEWPORT.width, H = VIEWPORT.height;
    const fit = Math.min(s, (W * 0.9) / b.width, (H * 0.75) / b.height);
    const sc = Math.max(1, fit);
    const clamp = (v, lo) => Math.min(0, Math.max(lo, v));
    const tx = clamp(W / 2 - sc * (b.x + b.width / 2), W * (1 - sc));
    const ty = clamp(H * 0.44 - sc * (b.y + b.height / 2), H * (1 - sc));
    await this.#set({ zoom: { tx, ty, s: sc }, spot: null });
    await sleep(1000);
  }

  async #set(patch) {
    await this.page.evaluate((p) => window.__demo.set(p), patch);
  }

  /** Affiche un sous-titre, puis le laisse lisible le temps nécessaire. */
  async say(text, { kicker, hold } = {}) {
    await this.#set({ caption: { text, kicker } });
    const speech = this.narrate(text);
    await sleep(Math.max(hold ?? 0, speech + 600, speech ? 0 : 2800));
  }

  async hideCaption() { await this.#set({ caption: null }); }

  async card(title, { kicker, sub, hold = 4500 } = {}) {
    await this.#set({ card: { title, kicker, sub }, caption: null, spot: null });
    const speech = this.narrate(sub ? `${title}. ${sub}` : title);
    await sleep(Math.max(Math.min(hold, 2500), speech + 700));
  }

  async hideCard() { await this.#set({ card: null }); }

  /** Tape une commande dans le faux terminal, l'exécute (si run) et affiche sa sortie. */
  async terminal(cmd, { run, output, keep = 2500 } = {}) {
    await this.page.evaluate(([lines, c]) => window.__demo.type(lines, c, 24), [this.termLines, cmd]);
    let out = output ?? "";
    if (run) out = await this.offCut(async () => run());
    this.termLines = [...this.termLines, { kind: "cmd", text: cmd },
      ...String(out).split("\n").filter(Boolean).map((text) => ({ kind: "out", text }))].slice(-12);
    await this.page.evaluate((lines) => window.__demo.set({ term: { html: window.__demo.termHtml(lines) } }), this.termLines);
    await sleep(keep);
  }

  async hideTerminal() {
    this.termLines = [];
    await this.#set({ term: null });
  }

  /** Navigue en masquant le chargement derrière un carton (optionnel). */
  async go(url, { settle = DEFAULT_SETTLE_MS, cover } = {}) {
    if (cover) { await this.#set({ card: cover, caption: null, spot: null, zoom: null }); await sleep(1600); }
    else await this.#set({ caption: null, spot: null, zoom: null });
    // Le chargement est coupé au montage : on ne voit que la page prête.
    await this.offCut(async () => {
      await this.page.goto(url, { waitUntil: "load" });
      await this.page.waitForLoadState("networkidle", { timeout: 15000 }).catch(() => {});
      await sleep(settle);
    });
    await this.#clearToasts();
    if (cover) await this.hideCard();
  }

  /** Page HTML locale (diff de code, fiche SLO…). */
  async html(body, { css = "" } = {}) {
    // On quitte la page Grafana : son appli continuerait sinon d'afficher ses notifications (« 404 Not Found »…).
    if (this.page.url() !== "about:blank") {
      const name = await this.page.evaluate(() => window.name);
      await this.page.goto("about:blank");
      await this.page.evaluate((n) => { window.name = n; }, name);
    }
    await this.page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>
      body{margin:0;background:#111217;color:#e6e9f0;font-family:"Segoe UI",Arial,sans-serif;}${css}</style></head>
      <body>${body}</body></html>`);
    await this.page.evaluate(() => window.__demo?.set({ zoom: null }));
    await this.#clearToasts();
  }

  /** Retire les notifications d'erreur de Grafana (ex. « 404 Not Found »), qui traînent par-dessus la scène. */
  async #clearToasts() {
    await this.page.evaluate(() => document.querySelectorAll('[data-testid="data-testid Alert error"]').forEach((e) => e.remove())).catch(() => {});
  }

  /** Affiche des fichiers de code : [{ title, label?, lines }]. Chaque ligne a l'id L<i>. */
  async code(files) {
    let i = 0;
    const esc = (t) => t.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
    const body = files.map((f) => `<div class="file"><h2>${esc(f.title)}${f.label ? `<span>${esc(f.label)}</span>` : ""}</h2><pre>${
      f.lines.map((l) => `<div class="l ${l.kind}" id="L${i++}">${l.n ? `<span class="n">${l.n}</span>` : ""}${esc(l.text) || " "}</div>`).join("")
    }</pre></div>`).join("");
    await this.html(body, { css: CODE_CSS });
  }

  /** Encadre les lignes de code contenant `from` … `to` (textes). */
  async spotCode(fromText, toText = fromText) {
    const a = this.page.locator(".l", { hasText: fromText }).first();
    const b = this.page.locator(".l", { hasText: toText }).first();
    const ba = await this.boxOf(a);
    const bb = await b.boundingBox();
    await this.#set({ spot: { x: ba.x - 4, y: ba.y - 4, w: ba.width + 8, h: bb.y + bb.height - ba.y + 8 } });
  }

  async boxOf(locator) {
    const el = locator.first();
    await el.scrollIntoViewIfNeeded({ timeout: 8000 });
    await sleep(250);
    return el.boundingBox();
  }

  /** Encadre un élément en assombrissant le reste. */
  async spot(locator, pad = 6) {
    const b = await this.boxOf(locator);
    if (!b) throw new Error("élément introuvable pour la mise en évidence");
    await this.#set({ spot: { x: b.x - pad, y: b.y - pad, w: b.width + 2 * pad, h: b.height + 2 * pad } });
  }

  async spotRect(x, y, w, h) { await this.#set({ spot: { x, y, w, h } }); }

  async unspot() { await this.#set({ spot: null }); }

  async moveTo(locator) {
    const b = await this.boxOf(locator);
    await this.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 30 });
    await sleep(300);
    return b;
  }

  async click(locator) {
    await this.moveTo(locator);
    await locator.first().click();
    await sleep(600);
  }

  /** Défilement doux de la page (ou du conteneur principal de Grafana). */
  async scroll(dy, steps = 12) {
    await this.page.mouse.move(980, 500);
    for (let i = 0; i < steps; i++) {
      await this.page.mouse.wheel(0, dy / steps);
      await sleep(60);
    }
    await sleep(700);
  }
}

// ---------------------------------------------------------------- Clips
let browserPromise;
const browser = () => (browserPromise ??= chromium.launch({ channel: "msedge", headless: true }));

export async function closeBrowser() {
  if (browserPromise) await (await browserPromise).close();
}

let chapterList = null;
let chapterOf = {};
/** Barre de chapitres : liste des titres, et index du chapitre de chaque clip. */
export function chapters(list, byClip) {
  chapterList = list;
  chapterOf = byClip;
}

/** Enregistre un clip vidéo nommé : out/clips/<name>.webm */
export async function clip(name, scene) {
  fs.mkdirSync(CLIPS, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(CLIPS, ".tmp-"));
  const context = await (await browser()).newContext({
    viewport: VIEWPORT, recordVideo: { dir: tmp, size: VIEWPORT }, locale: "fr-FR", timezoneId: "Europe/Paris",
  });
  await context.addInitScript(OVERLAY);
  // Menu latéral de Grafana replié : plus de place pour les graphes et les traces.
  await context.addInitScript(() => {
    try { localStorage.setItem("grafana.navigation.docked", "false"); } catch { /* about:blank */ }
  });
  const page = await context.newPage();
  const stage = new Stage(page, Date.now());
  log(`▶ clip ${name}`);
  try {
    await page.setContent('<body style="margin:0;background:#0d0f14"></body>');
    if (chapterList && name in chapterOf) await stage.steps(chapterList, chapterOf[name]);
    await scene(stage, page);
    await sleep(800);
  } finally {
    await context.close();
  }
  const video = await page.video().path();
  fs.renameSync(video, path.join(CLIPS, `${name}.webm`));
  fs.writeFileSync(path.join(CLIPS, `${name}.cuts.json`), JSON.stringify(stage.cuts));
  fs.writeFileSync(path.join(CLIPS, `${name}.voice.json`), JSON.stringify(stage.voice));
  fs.rmSync(tmp, { recursive: true, force: true });
  log(`■ clip ${name} enregistré`);
}

/** Lance une fonction principale avec fermeture propre du navigateur. */
export function main(fn) {
  fn().then(closeBrowser, async (err) => {
    console.error(err);
    await closeBrowser();
    process.exit(1);
  });
}
