// Synthèse vocale : voix neuronale Microsoft via edge-tts (le texte lu est envoyé au service en ligne).
// Chaque phrase est mise en cache dans out/tts/ : un texte inchangé n'est jamais re-synthétisé.
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const HERE = import.meta.dirname;
const DIR = path.join(HERE, "out", "tts");
const VOICE = process.env.TTS_VOICE ?? "fr-FR-DeniseNeural";
const RATE = process.env.TTS_RATE ?? "+4%";

// Ce que le moteur lirait mal : sigles, symboles, identifiants techniques.
const PRONUNCIATION = [
  [/`/g, ""], [/→/g, ", "], [/≈/g, "environ "], [/·/g, ", "], [/…/g, "..."],
  [/\bp50\b/gi, "p cinquante"], [/\bp95\b/gi, "p quatre-vingt-quinze"], [/\bp99\b/gi, "p quatre-vingt-dix-neuf"],
  [/\bN\+1\b/g, "N plus un"], [/\btrace_id\b/g, "trace id"], [/\bspan_id\b/g, "span id"],
  [/\bduration_ms\b/g, "duration ms"], [/\bservice\.name\b/g, "service point name"], [/\bservice\.version\b/g, "service point version"],
  [/\bOTEL_SERVICE_NAME\b/g, "OTEL service name"], [/\bOTEL_EXPORTER_OTLP_ENDPOINT\b/g, "OTEL exporter endpoint"],
  [/\bOTLP\b/g, "O T L P"], [/\bSLO\b/g, "S L O"], [/\bSLI\b/g, "S L I"], [/\bRED\b/g, "RED"], [/\bSQL\b/g, "S Q L"],
  [/\bAPI\b/g, "A P I"], [/\bJSON\b/g, "jisonne"], [/\bPDF\b/g, "P D F"], [/\bHTTP\b/g, "H T T P"],
  [/\bms\b/g, "millisecondes"], [/\bPromQL\b/g, "Prom Q L"], [/\bTraceQL\b/g, "Trace Q L"], [/\bLogQL\b/g, "Log Q L"],
  [/(\d+),(\d+)/g, "$1 virgule $2"], [/(\d+)\s*%/g, "$1 pour cent"], [/\b14\s+virgule\s+4\b/g, "quatorze virgule quatre"],
  [/\s{2,}/g, " "],
];

export const spoken = (text) => PRONUNCIATION.reduce((t, [re, to]) => t.replace(re, to), String(text).replace(/\n/g, ". ")).trim();

const durationOf = (file) => Number(spawnSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file], { encoding: "utf8" }).stdout);

/** Renvoie { file, duration } (secondes) pour un texte. */
export function speak(text) {
  fs.mkdirSync(DIR, { recursive: true });
  const say = spoken(text);
  const file = path.join(DIR, `${crypto.createHash("sha1").update(`${VOICE}|${RATE}|${say}`).digest("hex").slice(0, 16)}.mp3`);
  if (!fs.existsSync(file)) {
    const r = spawnSync("python", ["-m", "edge_tts", "--voice", VOICE, `--rate=${RATE}`, "--text", say, "--write-media", file], { encoding: "utf8" });
    if (r.status !== 0 || !fs.existsSync(file)) throw new Error(`edge-tts a échoué pour « ${say} » : ${r.stderr}`);
  }
  return { file, duration: durationOf(file) };
}
