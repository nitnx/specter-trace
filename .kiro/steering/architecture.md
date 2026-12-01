---
inclusion: always
---

# SpecterTrace Architecture

SpecterTrace is a 100% client-side, deterministic log / trace / heap analyzer. No network calls, no paid APIs, no randomness at analysis time.

## Layers
- `src/engine/types.ts` — shared data model (LogEntry, HeapSample, Anomaly, Report).
- `src/engine/parser.ts` — tolerant parser for JSON lines, JSON arrays, `{logs, heap}` documents and plain-text logs, including `at ...` stack traces and `HEAP` summary lines.
- `src/engine/analyzer.ts` — pure detectors: latency spikes (p95/p99), cascading error chains, N+1 query loops, memory / handle leak slopes (linear regression), dead-letter anomalies. Also builds the timeline and flamegraph trees.
- `src/engine/presets.ts` — seeded (mulberry32) scenario generators: Midnight Outage, Zombie Handle Leak, Phantom N+1.
- `src/engine/export.ts` — JSON and Markdown postmortem serializers.
- `src/components/*` — hand-written SVG visualizations (flamegraph, timeline, heap chart).
- `src/App.tsx` — UI shell.

## Rules
1. The engine must stay pure and DOM-free so it can be unit tested under Vitest (node environment).
2. Detectors take parsed data and return `Anomaly[]`; never mutate input.
3. Every detector needs a positive test and at least one edge-case test in `tests/`.
4. Keep the palette: obsidian `#07060d`, ectoplasm `#39ff9c`, phantom violet `#a66bff`.
5. `vite.config.ts` must keep `base: '/specter-trace/'` for GitHub Pages.
6. Run `npm test` and `npm run build` before committing.
