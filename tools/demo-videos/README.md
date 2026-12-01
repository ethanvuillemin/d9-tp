# Vidéos de démo du jour 1

Scripts qui enregistrent automatiquement les vidéos de démo : Edge est piloté par Playwright sur le Grafana du TP. Les vidéos ont des sous-titres incrustés, un terminal simulé et un curseur visible. Elles n'ont pas de son.

| Script | Vidéo produite (`out/videos/`) | Durée d'enregistrement |
|---|---|---|
| `video1-trois-signaux.mjs` | `J1-demo-1-trois-signaux.mp4` (slide 17) | ≈ 5 min |
| `video2-avant-apres.mjs` | `J1-demo-2-avant-apres-instrumentation.mp4` (slide 24) | ≈ 10 min (2 reconstructions) |
| `video3-atelier1.mjs` | `J1-atelier-1-corrige.mp4` | ≈ 6 min, **après** la vidéo 2 (réutilise son clip « start ») |
| `video4-atelier2.mjs` | `J1-atelier-2-corrige-slo.mp4` | ≈ 15 min (attente des alertes) |

## Prérequis

- La stack du TP démarrée, en variante `solution` : `docker compose up -d`.
- Microsoft Edge (présent par défaut sous Windows), Node.js 22+ et ffmpeg.

## Enregistrer

```powershell
cd tools/demo-videos
npm ci
node video1-trois-signaux.mjs
node video2-avant-apres.mjs
node video3-atelier1.mjs
node video4-atelier2.mjs
node assemble.mjs          # ou : node assemble.mjs v1 v3
```

Les scripts lancent eux-mêmes les scénarios de chaos (`chaos latency`, `errors`, `cascade`, `reset`). Les attentes, le temps que les métriques remontent, se font **hors caméra** : la vidéo passe directement à « ≈ 1 minute plus tard ».

N'utilisez pas la stack pendant un enregistrement : les scripts changent la variante applicative et déclenchent des incidents.

## Structure

- `lib.mjs` : moteur (clips, sous-titres, terminal, mise en évidence, URLs Grafana, pages de code).
- `overlay.js` : surcouche injectée dans les pages enregistrées.
- `assemble.mjs` : concaténation des clips en MP4 H.264 (1600×900, 25 i/s).
