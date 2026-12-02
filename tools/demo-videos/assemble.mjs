// Assemble les clips enregistrés en vidéos MP4 (H.264), une par démo.
// Usage : node assemble.mjs [v1 v2 ...]   (toutes par défaut)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CLIPS, HERE, log } from "./lib.mjs";

const VIDEOS = {
  v1: { file: "J1-demo-1-trois-signaux.mp4", clips: ["v1-1-app", "v1-2-signaux", "v1-3-metriques", "v1-4-logs", "v1-5-trace", "v1-6-fin"] },
  v2: { file: "J1-demo-2-avant-apres-instrumentation.mp4", clips: ["v2-1-intro", "v2-2-start", "v2-3-diff", "v2-4-solution", "v2-5-fin"] },
  v3: {
    file: "J1-atelier-1-corrige.mp4",
    clips: ["v3-1-intro", "v2-2-start", "v3-2-instrumentation", "v3-3-logs", "v3-4-enquete-metriques", "v3-5-enquete-trace", "v3-6-bonus", "v3-7-fin"],
  },
  v4: {
    file: "J1-atelier-2-corrige-slo.mp4",
    clips: ["v4-1-intro", "v4-2-fiche", "v4-3-sli", "v4-4-dashboard", "v4-5-alerte", "v4-6-errors", "v4-7-errors-constat", "v4-8-cascade"],
  },
};
const FPS = 25;
const OUT = path.join(HERE, "out", "videos");

/** Segments [début, fin] à garder dans un clip, d'après son fichier .cuts.json. */
function keptSegments(webm) {
  const cutsFile = webm.replace(/\.webm$/, ".cuts.json");
  const cuts = fs.existsSync(cutsFile) ? JSON.parse(fs.readFileSync(cutsFile, "utf8")) : [];
  const segs = [];
  let t = 0;
  for (const [a, b] of [...cuts].sort((x, y) => x[0] - y[0])) {
    if (a > t + 0.05) segs.push([t, a]);
    t = Math.max(t, b);
  }
  segs.push([t, null]);
  return segs.map(([a, z]) => [a.toFixed(3), z == null ? null : z.toFixed(3)]);
}

function assemble(key) {
  const { file, clips } = VIDEOS[key];
  const inputs = clips.map((c) => path.join(CLIPS, `${c}.webm`));
  const missing = inputs.filter((f) => !fs.existsSync(f));
  if (missing.length) throw new Error(`${key} : clips manquants : ${missing.map((m) => path.basename(m)).join(", ")}`);
  fs.mkdirSync(OUT, { recursive: true });
  // Chaque clip est découpé en segments gardés (les temps de chargement sautent).
  const parts = [];
  const filters = inputs.map((f, i) => {
    const segs = keptSegments(f);
    const labels = segs.map((_, j) => `[c${i}s${j}]`);
    parts.push(...labels);
    const split = segs.length > 1 ? `[${i}:v]split=${segs.length}${segs.map((_, j) => `[i${i}s${j}]`).join("")};` : "";
    return split + segs.map(([a, z], j) => {
      const src = segs.length > 1 ? `[i${i}s${j}]` : `[${i}:v]`;
      const fade = j > 0 ? `,fade=in:st=0:d=0.2` : "";
      return `${src}trim=start=${a}${z == null ? "" : `:end=${z}`},setpts=PTS-STARTPTS,fps=${FPS},scale=1600:900,setsar=1${fade}${labels[j]}`;
    }).join(";");
  }).join(";");
  const concat = `${parts.join("")}concat=n=${parts.length}:v=1:a=0[out]`;
  const args = ["-y", "-loglevel", "error", ...inputs.flatMap((f) => ["-i", f]),
    "-filter_complex", `${filters};${concat}`, "-map", "[out]",
    "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
    path.join(OUT, file)];
  log(`assemblage ${file} (${inputs.length} clips)`);
  execFileSync("ffmpeg", args, { stdio: "inherit" });
  if (!process.env.NO_VOICE) addNarration(path.join(OUT, file), inputs);
}

const probe = (f) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", f], { encoding: "utf8" }));

/** Instant (s) dans la vidéo finale d'un instant t du clip, une fois les coupes retirées. */
function finalTime(segs, t) {
  let acc = 0;
  for (const [a, z] of segs) {
    if (t < Number(a)) return acc;
    if (z == null || t <= Number(z)) return acc + (t - Number(a));
    acc += Number(z) - Number(a);
  }
  return acc;
}

/** Mixe la narration (un fichier par phrase, placé à son instant) dans la vidéo, sans la ré-encoder. */
function addNarration(videoFile, inputs) {
  const voices = [];
  let offset = 0;
  for (const webm of inputs) {
    const segs = keptSegments(webm);
    const voiceFile = webm.replace(/\.webm$/, ".voice.json");
    const events = fs.existsSync(voiceFile) ? JSON.parse(fs.readFileSync(voiceFile, "utf8")) : [];
    for (const e of events) voices.push({ file: e.file, at: offset + finalTime(segs, e.t) });
    const total = probe(webm);
    offset += segs.reduce((n, [a, z]) => n + (z == null ? total : Number(z)) - Number(a), 0);
  }
  if (!voices.length) return;
  const delays = voices.map((v, i) => `[${i + 1}:a]adelay=${Math.round(v.at * 1000)}:all=1[a${i}]`).join(";");
  const mix = `${voices.map((_, i) => `[a${i}]`).join("")}amix=inputs=${voices.length}:normalize=0:dropout_transition=0,loudnorm=I=-16:TP=-1.5:LRA=11,apad[aout]`;
  const tmp = videoFile.replace(/\.mp4$/, ".voice.mp4");
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-i", videoFile, ...voices.flatMap((v) => ["-i", v.file]),
    "-filter_complex", `${delays};${mix}`, "-map", "0:v", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-b:a", "160k",
    "-t", String(probe(videoFile)), "-movflags", "+faststart", tmp], { stdio: "inherit" });
  fs.renameSync(tmp, videoFile);
  log(`narration ajoutée : ${voices.length} phrases`);
}

const keys = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VIDEOS);
for (const k of keys) assemble(k);
