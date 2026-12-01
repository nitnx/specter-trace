import { parseInput } from './parser';
import type {
  Anomaly, FlameNode, HeapSample, LatencyStats, LogEntry, ParsedInput, Report, Severity, TimelineBucket,
} from './types';

const isErr = (e: LogEntry) => e.level === 'error' || e.level === 'fatal';

export function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

export function latencyStats(entries: LogEntry[]): LatencyStats {
  const d = entries.filter((e) => e.durationMs !== undefined).map((e) => e.durationMs!).sort((a, b) => a - b);
  return {
    count: d.length,
    p50: percentile(d, 50),
    p95: percentile(d, 95),
    p99: percentile(d, 99),
    max: d.length ? d[d.length - 1]! : 0,
  };
}

const r1 = (n: number) => Math.round(n * 10) / 10;

// ---------------------------------------------------------------- latency
export function detectLatencySpikes(entries: LogEntry[], minSamples = 8): Anomaly[] {
  const timed = entries.filter((e) => e.durationMs !== undefined && !e.query);
  const pool = timed.length >= minSamples ? timed : entries.filter((e) => e.durationMs !== undefined);
  if (pool.length < minSamples) return [];
  const stats = latencyStats(pool);
  const base = Math.max(stats.p50, 1);
  const threshold = Math.max(stats.p95, base * 3);
  const spikes = pool.filter((e) => e.durationMs! > threshold);
  if (!spikes.length) return [];
  const byService = new Map<string, LogEntry[]>();
  for (const s of spikes) (byService.get(s.service) ?? byService.set(s.service, []).get(s.service)!).push(s);
  const out: Anomaly[] = [];
  for (const [service, list] of byService) {
    const max = Math.max(...list.map((e) => e.durationMs!));
    const ratio = max / base;
    const severity: Severity = ratio >= 20 ? 'critical' : ratio >= 10 ? 'high' : ratio >= 5 ? 'medium' : 'low';
    const worst = list.reduce((a, b) => (b.durationMs! > a.durationMs! ? b : a));
    out.push({
      id: `latency-${service}`,
      kind: 'latency-spike',
      severity,
      title: `Latency apparitions in ${service}`,
      detail: `${list.length} request(s) exceeded ${r1(threshold)}ms (p50 ${r1(stats.p50)}ms, p95 ${r1(stats.p95)}ms, p99 ${r1(stats.p99)}ms). Worst: ${r1(max)}ms, ${r1(ratio)}× the median.`,
      start: Math.min(...list.map((e) => e.ts)),
      end: Math.max(...list.map((e) => e.ts)),
      service,
      evidence: [`worst: "${worst.message.slice(0, 80)}" took ${r1(max)}ms`, `global p95=${r1(stats.p95)}ms p99=${r1(stats.p99)}ms`],
      remediation: 'Inspect downstream dependencies and lock contention around the spike window; add timeouts and circuit breakers.',
    });
  }
  return out;
}

// ---------------------------------------------------------------- cascade
export function detectCascades(entries: LogEntry[], gapMs = 2000, minSize = 3): Anomaly[] {
  const errors = entries.filter(isErr).sort((a, b) => a.ts - b.ts);
  const clusters: LogEntry[][] = [];
  for (const e of errors) {
    const last = clusters[clusters.length - 1];
    if (last && e.ts - last[last.length - 1]!.ts <= gapMs) last.push(e);
    else clusters.push([e]);
  }
  const out: Anomaly[] = [];
  for (const c of clusters) {
    const order: string[] = [];
    for (const e of c) if (!order.includes(e.service)) order.push(e.service);
    if (c.length < minSize || order.length < 2) continue;
    const severity: Severity = c.length >= 10 || order.length >= 4 ? 'critical' : c.length >= 6 ? 'high' : 'medium';
    const first = c[0]!;
    const evidence = [`chain: ${order.join(' → ')}`, `patient zero: [${first.service}] ${first.message.slice(0, 100)}`];
    if (first.stack?.length) evidence.push(`top frame: ${first.stack[0]}`);
    out.push({
      id: `cascade-${first.ts}`,
      kind: 'cascade',
      severity,
      title: `Cascading error chain from ${first.service}`,
      detail: `${c.length} errors across ${order.length} services within ${Math.round((c[c.length - 1]!.ts - first.ts) / 100) / 10}s, each ≤${gapMs}ms apart.`,
      start: first.ts,
      end: c[c.length - 1]!.ts,
      service: first.service,
      evidence,
      remediation: `Fix the origin (${first.service}) first; add bulkheads, retries with jitter and fail-fast fallbacks on downstream callers.`,
    });
  }
  return out;
}

// ---------------------------------------------------------------- N+1
export function normalizeQuery(q: string): string {
  return q
    .toLowerCase()
    .replace(/'(?:[^'\\]|\\.)*'/g, '?')
    .replace(/"(?:[^"\\]|\\.)*"/g, '?')
    .replace(/\bin\s*\([^)]*\)/g, 'in (?)')
    .replace(/\b\d+(?:\.\d+)?\b/g, '?')
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectNPlusOne(entries: LogEntry[], threshold = 5): Anomaly[] {
  const groups = new Map<string, Map<string, LogEntry[]>>();
  for (const e of entries) {
    if (!e.query) continue;
    const gk = e.traceId ?? `w${Math.floor(e.ts / 1000)}`;
    const nq = normalizeQuery(e.query);
    const g = groups.get(nq) ?? groups.set(nq, new Map()).get(nq)!;
    (g.get(gk) ?? g.set(gk, []).get(gk)!).push(e);
  }
  const out: Anomaly[] = [];
  for (const [nq, byGroup] of groups) {
    const hot = [...byGroup.values()].filter((l) => l.length >= threshold);
    if (!hot.length) continue;
    const all = hot.flat();
    const maxRep = Math.max(...hot.map((l) => l.length));
    const wasted = all.reduce((s, e) => s + (e.durationMs ?? 0), 0);
    const severity: Severity = maxRep >= 50 ? 'critical' : maxRep >= 20 ? 'high' : maxRep >= 10 ? 'medium' : 'low';
    out.push({
      id: `n1-${nq.slice(0, 40)}`,
      kind: 'n-plus-one',
      severity,
      title: 'Phantom N+1 query loop',
      detail: `Same query fired up to ${maxRep}× inside a single ${hot[0]![0]!.traceId ? 'trace' : 'second'} across ${hot.length} request(s); ${all.length} executions burned ${r1(wasted)}ms.`,
      start: Math.min(...all.map((e) => e.ts)),
      end: Math.max(...all.map((e) => e.ts)),
      service: all[0]!.service,
      evidence: [`pattern: ${nq.slice(0, 120)}`, `repetitions per request: ${hot.map((l) => l.length).join(', ')}`],
      remediation: 'Batch with a JOIN / IN (...) query or use a dataloader / eager loading to collapse the loop into one round trip.',
    });
  }
  return out;
}

// ---------------------------------------------------------------- leaks
export interface Regression { slopePerMin: number; r2: number; first: number; last: number; growth: number; }

export function linearRegression(points: { x: number; y: number }[]): Regression | null {
  const n = points.length;
  if (n < 2) return null;
  const mx = points.reduce((s, p) => s + p.x, 0) / n;
  const my = points.reduce((s, p) => s + p.y, 0) / n;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of points) { sxx += (p.x - mx) ** 2; sxy += (p.x - mx) * (p.y - my); syy += (p.y - my) ** 2; }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const r2 = syy === 0 ? 0 : (sxy * sxy) / (sxx * syy);
  const first = points[0]!.y, last = points[n - 1]!.y;
  return { slopePerMin: slope, r2, first, last, growth: first > 0 ? (last - first) / first : 0 };
}

function seriesLeak(samples: { ts: number; v: number }[], minGrowth: number, minR2: number): Regression | null {
  if (samples.length < 4) return null;
  const t0 = samples[0]!.ts;
  const reg = linearRegression(samples.map((s) => ({ x: (s.ts - t0) / 60000, y: s.v })));
  if (!reg || reg.slopePerMin <= 0 || reg.r2 < minR2 || reg.growth < minGrowth) return null;
  return reg;
}

export function detectLeaks(heap: HeapSample[]): Anomaly[] {
  const out: Anomaly[] = [];
  const sorted = [...heap].sort((a, b) => a.ts - b.ts);
  const start = sorted[0]?.ts ?? 0;
  const end = sorted[sorted.length - 1]?.ts ?? 0;

  const mem = seriesLeak(sorted.map((h) => ({ ts: h.ts, v: h.heapMB })), 0.15, 0.85);
  if (mem) {
    const severity: Severity = mem.growth >= 1 ? 'critical' : mem.growth >= 0.5 ? 'high' : 'medium';
    const limit = sorted.find((h) => h.limitMB)?.limitMB;
    const evidence = [`slope +${r1(mem.slopePerMin)} MB/min (R²=${mem.r2.toFixed(3)})`, `heap ${r1(mem.first)}MB → ${r1(mem.last)}MB (+${Math.round(mem.growth * 100)}%)`];
    if (limit && mem.last < limit) evidence.push(`ETA to ${limit}MB limit: ~${Math.round((limit - mem.last) / mem.slopePerMin)} min`);
    out.push({
      id: 'leak-heap', kind: 'memory-leak', severity,
      title: 'Memory leak: monotonic heap growth',
      detail: `Heap grows steadily at ${r1(mem.slopePerMin)} MB/min with no garbage-collection sawtooth (R²=${mem.r2.toFixed(2)}).`,
      start, end, evidence,
      remediation: 'Take two heap snapshots a few minutes apart and diff retained sizes; look for growing caches, listeners and closures.',
    });
  }

  const hs = sorted.filter((h) => h.handles !== undefined).map((h) => ({ ts: h.ts, v: h.handles! }));
  const hnd = seriesLeak(hs, 0.25, 0.85);
  if (hnd) {
    const severity: Severity = hnd.growth >= 2 ? 'critical' : hnd.growth >= 1 ? 'high' : 'medium';
    out.push({
      id: 'leak-handles', kind: 'handle-leak', severity,
      title: 'Zombie handles: unclosed handle growth',
      detail: `Open handles climb ${r1(hnd.slopePerMin)}/min (${hnd.first} → ${hnd.last}). Sockets, files or timers are never closed.`,
      start: hs[0]!.ts, end: hs[hs.length - 1]!.ts,
      evidence: [`slope +${r1(hnd.slopePerMin)} handles/min (R²=${hnd.r2.toFixed(3)})`, `growth +${Math.round(hnd.growth * 100)}%`],
      remediation: 'Ensure every socket / file / timer has a close path in finally blocks; add idle timeouts and pool limits.',
    });
  }
  return out;
}

// ---------------------------------------------------------------- dead-letter
export function detectDeadLetters(entries: LogEntry[]): Anomaly[] {
  const re = /dead[-_ ]?letter|\bdlq\b|\bdlx\b/i;
  const hits = entries.filter((e) => re.test(e.message) || (e.queue && re.test(e.queue)));
  const byQueue = new Map<string, LogEntry[]>();
  for (const e of hits) {
    const q = e.queue ?? /queue[=:]\s*(\S+)/i.exec(e.message)?.[1] ?? 'default';
    (byQueue.get(q) ?? byQueue.set(q, []).get(q)!).push(e);
  }
  const out: Anomaly[] = [];
  for (const [queue, list] of byQueue) {
    const severity: Severity = list.length >= 20 ? 'critical' : list.length >= 10 ? 'high' : list.length >= 3 ? 'medium' : 'low';
    out.push({
      id: `dlq-${queue}`, kind: 'dead-letter', severity,
      title: `Dead-letter haunting in ${queue}`,
      detail: `${list.length} message(s) were abandoned to the dead-letter queue "${queue}".`,
      start: list[0]!.ts, end: list[list.length - 1]!.ts, service: list[0]!.service,
      evidence: [`first: ${list[0]!.message.slice(0, 100)}`, ...(list.length > 1 ? [`last: ${list[list.length - 1]!.message.slice(0, 100)}`] : [])],
      remediation: 'Inspect poison messages, fix the consumer, then replay the DLQ; add alerting on DLQ depth.',
    });
  }
  return out;
}

// ---------------------------------------------------------------- viz data
export function buildTimeline(entries: LogEntry[], buckets = 48): TimelineBucket[] {
  if (!entries.length) return [];
  const start = entries[0]!.ts;
  const end = entries[entries.length - 1]!.ts;
  const span = Math.max(end - start, 1);
  const size = span / buckets;
  const out: TimelineBucket[] = Array.from({ length: buckets }, (_, i) => ({
    start: start + i * size, end: start + (i + 1) * size, info: 0, warn: 0, error: 0,
  }));
  for (const e of entries) {
    const b = out[Math.min(buckets - 1, Math.floor((e.ts - start) / size))]!;
    if (isErr(e)) b.error++; else if (e.level === 'warn') b.warn++; else b.info++;
  }
  return out;
}

function mergeSiblings(node: FlameNode): FlameNode {
  const merged = new Map<string, FlameNode>();
  for (const c of node.children) {
    const ex = merged.get(c.name);
    if (ex) { ex.value += c.value; ex.count += c.count; ex.children = ex.children.concat(c.children); }
    else merged.set(c.name, { ...c, children: [...c.children] });
  }
  const children = [...merged.values()].map(mergeSiblings).sort((x, y) => y.value - x.value);
  return { ...node, children };
}

function fixValues(n: FlameNode): void {
  n.children.forEach(fixValues);
  const cs = n.children.reduce((a, c) => a + c.value, 0);
  if (cs > n.value) n.value = cs;
}

export function buildFlame(entries: LogEntry[]): { flame: FlameNode | null; source: 'trace' | 'stack' | 'none' } {
  const spans = entries.filter((e) => e.traceId && e.durationMs !== undefined);
  if (spans.length) {
    const byTrace = new Map<string, LogEntry[]>();
    for (const s of spans) (byTrace.get(s.traceId!) ?? byTrace.set(s.traceId!, []).get(s.traceId!)!).push(s);
    let best: LogEntry[] = [];
    let bestScore = -1;
    for (const list of byTrace.values()) {
      const ids = new Set(list.map((s) => s.spanId).filter(Boolean));
      const roots = list.filter((s) => !s.parentId || !ids.has(s.parentId));
      const score = roots.reduce((a, s) => a + s.durationMs!, 0);
      if (score > bestScore) { bestScore = score; best = list; }
    }
    const nodes = new Map<string, FlameNode>();
    const mk = (s: LogEntry): FlameNode => ({ name: (s.query ? s.query : s.message).slice(0, 60) || s.service, value: s.durationMs!, count: 1, children: [] });
    best.forEach((s, i) => nodes.set(s.spanId ?? `anon-${i}`, mk(s)));
    const roots: FlameNode[] = [];
    best.forEach((s, i) => {
      const n = nodes.get(s.spanId ?? `anon-${i}`)!;
      const p = s.parentId ? nodes.get(s.parentId) : undefined;
      if (p && p !== n) p.children.push(n); else roots.push(n);
    });
    const total = roots.reduce((a, r) => a + r.value, 0);
    const root: FlameNode = roots.length === 1 ? roots[0]! : { name: `trace ${best[0]!.traceId}`, value: total, count: 1, children: roots };
    fixValues(root);
    return { flame: mergeSiblings(root), source: 'trace' };
  }
  const stacks = entries.filter((e) => e.stack?.length);
  if (stacks.length) {
    const root: FlameNode = { name: 'all errors', value: 0, count: 0, children: [] };
    for (const e of stacks) {
      root.value++; root.count++;
      let cur = root;
      for (const frame of [...e.stack!].reverse()) {
        const name = frame.replace(/\s*\(.*\)$/, '').slice(0, 60) || frame.slice(0, 60);
        let ch = cur.children.find((c) => c.name === name);
        if (!ch) { ch = { name, value: 0, count: 0, children: [] }; cur.children.push(ch); }
        ch.value++; ch.count++;
        cur = ch;
      }
    }
    return { flame: root, source: 'stack' };
  }
  return { flame: null, source: 'none' };
}

// ---------------------------------------------------------------- entrypoints
const WEIGHT: Record<Severity, number> = { critical: 30, high: 18, medium: 9, low: 4 };
const ORDER: Record<Severity, number> = { critical: 0, high: 1, medium: 2, low: 3 };

export function analyzeParsed(input: ParsedInput): Report {
  const { entries, heap } = input;
  const anomalies = [
    ...detectLatencySpikes(entries),
    ...detectCascades(entries),
    ...detectNPlusOne(entries),
    ...detectLeaks(heap),
    ...detectDeadLetters(entries),
  ].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.start - b.start);
  const health = Math.max(0, 100 - anomalies.reduce((s, a) => s + WEIGHT[a.severity], 0));
  const times = [...entries.map((e) => e.ts), ...heap.map((h) => h.ts)];
  const { flame, source } = buildFlame(entries);
  return {
    generatedFrom: { entries: entries.length, heapSamples: heap.length, services: [...new Set(entries.map((e) => e.service))].sort() },
    range: { start: times.length ? Math.min(...times) : 0, end: times.length ? Math.max(...times) : 0 },
    latency: latencyStats(entries),
    anomalies,
    healthScore: health,
    timeline: buildTimeline(entries),
    flame,
    flameSource: source,
    heap,
    warnings: input.warnings,
  };
}

export function analyze(text: string): Report {
  return analyzeParsed(parseInput(text));
}
