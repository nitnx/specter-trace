# 👻 SpecterTrace

**A haunted, gothic-terminal spectral debugger for logs, traces and memory leaks.**
Built for the **Kiroween 2026** hackathon — *Costume Contest* category (a serious dev tool wearing a ghost costume).

**Live demo:** https://nitnx.github.io/specter-trace/

Everything runs 100% in your browser. No servers, no paid APIs, no AI calls at analysis time. The engine is fully deterministic, so the same logs always yield the same apparitions.

## Features

- **Tolerant ingestion** — JSON lines, JSON arrays, `{ "logs": [], "heap": [] }` documents, plain-text logs, `at ...` stack traces and `HEAP used=… handles=…` summary lines. Paste or upload a file.
- **Five deterministic detectors** (`src/engine/analyzer.ts`):
  - **Latency spikes** — p50/p95/p99 with outlier detection per service.
  - **Cascading error chains** — error bursts hopping across services, with "patient zero" and top stack frame.
  - **N+1 query loops** — normalized SQL repeated within a single trace.
  - **Memory & unclosed-handle leaks** — linear-regression slope and R² (distinguishes real leaks from GC sawtooth), with ETA to heap limit.
  - **Dead-letter anomalies** — DLQ traffic grouped by queue.
- **Spooky UI** — obsidian / ectoplasm green / phantom violet, hand-written SVG spectral flamegraph (trace spans or stack traces), anomaly timeline, heap & handle chart, soul-health score.
- **Preset scenarios** — *Midnight Outage*, *Zombie Handle Leak*, *Phantom N+1* (seeded generators, fully reproducible).
- **Postmortem export** — Markdown and JSON.

## Kiro usage

This project was built with Kiro. The `.kiro/` directory is committed on purpose:

- `.kiro/steering/architecture.md` — always-on steering describing the layered, pure-engine architecture, palette and release checklist that guided every change.
- `.kiro/hooks/test-on-save.json` — a `PostFileSave` hook that runs `npm test` whenever a file in `src/` or `tests/` is saved, keeping the detectors honest.

## Run locally

```bash
npm install
npm run dev      # http://localhost:5173/specter-trace/
npm test         # Vitest unit tests (detectors + edge cases)
npm run build    # type-check + production build into dist/
```

## Log formats

```text
2026-10-31T23:52:00Z ERROR [orders] query failed duration=5400ms trace=t1 span=s2 parent=s1
    at OrderRepo.find (/srv/orders/repo.js:41:20)
2026-10-31T23:52:30Z HEAP used=412MB handles=310
{"ts":"2026-10-31T23:52:31Z","level":"warn","service":"payments","message":"moved to dead-letter queue","queue":"payments-dlq"}
```

## License

MIT © nitnx
