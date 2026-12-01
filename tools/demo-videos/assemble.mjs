// Assemble les clips enregistrés en vidéos MP4 (H.264), une par démo.
// Usage : node assemble.mjs [v1 v2 ...]   (toutes par défaut)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { CLIPS, HERE, log } from "./lib.mjs";

const VIDEOS = {
  v1: { file: "J1-demo-1-trois-signaux.mp4", clips: ["v1-1-intro", "v1-2-metriques", "v1-3-logs", "v1-4-trace", "v1-5-fin"] },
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

function assemble(key) {
  const { file, clips } = VIDEOS[key];
  const inputs = clips.map((c) => path.join(CLIPS, `${c}.webm`));
  const missing = inputs.filter((f) => !fs.existsSync(f));
  if (missing.length) throw new Error(`${key} : clips manquants : ${missing.map((m) => path.basename(m)).join(", ")}`);
  fs.mkdirSync(OUT, { recursive: true });
  const filters = inputs.map((_, i) => `[${i}:v]fps=${FPS},scale=1600:900,setsar=1[v${i}]`).join(";");
  const concat = `${inputs.map((_, i) => `[v${i}]`).join("")}concat=n=${inputs.length}:v=1:a=0[out]`;
  const args = ["-y", "-loglevel", "error", ...inputs.flatMap((f) => ["-i", f]),
    "-filter_complex", `${filters};${concat}`, "-map", "[out]",
    "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart",
    path.join(OUT, file)];
  log(`assemblage ${file} (${inputs.length} clips)`);
  execFileSync("ffmpeg", args, { stdio: "inherit" });
}

const keys = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(VIDEOS);
for (const k of keys) assemble(k);
