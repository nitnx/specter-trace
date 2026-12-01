import { describe, expect, it } from 'vitest';
import {
  analyze, detectCascades, detectDeadLetters, detectLatencySpikes, detectLeaks, detectNPlusOne,
  linearRegression, normalizeQuery, percentile,
} from '../src/engine/analyzer';
import { parseInput } from '../src/engine/parser';
import { toJSON, toMarkdown } from '../src/engine/export';
import { PRESETS } from '../src/engine/presets';
import type { HeapSample, LogEntry } from '../src/engine/types';

const T = Date.UTC(2026, 9, 31, 23, 0, 0);
let idx = 0;
const mk = (o: Partial<LogEntry> & { ts: number }): LogEntry => ({ index: idx++, level: 'info', service: 'api', message: 'm', ...o });

describe('parser', () => {
  it('parses JSON lines, text logs with stacks, and heap lines', () => {
    const txt = [
      '{"ts":"2026-10-31T23:00:00Z","level":"info","service":"a","message":"hi","duration":12}',
      '2026-10-31T23:00:01Z ERROR [b] boom duration=1.5s trace=t1',
      '    at fn (/x.js:1:1)',
      '2026-10-31T23:00:02Z HEAP used=128MB handles=40',
      'garbage line',
    ].join('\n');
    const p = parseInput(txt);
    expect(p.entries).toHaveLength(2);
    expect(p.entries[1]!.durationMs).toBe(1500);
    expect(p.entries[1]!.stack).toEqual(['fn (/x.js:1:1)']);
    expect(p.heap[0]).toMatchObject({ heapMB: 128, handles: 40 });
    expect(p.warnings.join()).toMatch(/1 line/);
  });

  it('handles {logs, heap} documents, empty input and garbage', () => {
    const doc = JSON.stringify({ logs: [{ ts: 1700000000, message: 'x' }], heap: [{ ts: 1700000000, heapMB: 10 }] });
    const p = parseInput(doc);
    expect(p.entries).toHaveLength(1);
    expect(p.heap).toHaveLength(1);
    expect(parseInput('   ').warnings[0]).toMatch(/empty/i);
    expect(parseInput('???').warnings.join()).toMatch(/No log entries/);
  });
});

describe('latency spikes', () => {
  const base = Array.from({ length: 30 }, (_, i) => mk({ ts: T + i * 1000, durationMs: 50 + (i % 5) }));
  it('flags p99-class outliers with severity', () => {
    const a = detectLatencySpikes([...base, mk({ ts: T + 31000, durationMs: 4000, service: 'db' })]);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: 'latency-spike', service: 'db', severity: 'critical' });
  });
  it('ignores uniform data and too-small samples', () => {
    expect(detectLatencySpikes(base)).toEqual([]);
    expect(detectLatencySpikes(base.slice(0, 4))).toEqual([]);
  });
  it('computes percentiles', () => {
    expect(percentile([1, 2, 3, 4, 5], 50)).toBe(3);
    expect(percentile([], 95)).toBe(0);
    expect(percentile([7], 99)).toBe(7);
  });
});

describe('cascading errors', () => {
  it('detects multi-service error chains', () => {
    const es = ['db', 'orders', 'gateway', 'gateway'].map((s, i) => mk({ ts: T + i * 500, level: 'error', service: s, message: `fail ${s}` }));
    const a = detectCascades(es);
    expect(a).toHaveLength(1);
    expect(a[0]!.evidence[0]).toBe('chain: db → orders → gateway');
  });
  it('ignores single-service bursts, sparse errors and non-errors', () => {
    const one = Array.from({ length: 5 }, (_, i) => mk({ ts: T + i * 100, level: 'error', service: 'x' }));
    const sparse = ['a', 'b', 'c'].map((s, i) => mk({ ts: T + i * 60_000, level: 'error', service: s }));
    expect(detectCascades(one)).toEqual([]);
    expect(detectCascades(sparse)).toEqual([]);
    expect(detectCascades([])).toEqual([]);
  });
});

describe('N+1 queries', () => {
  const q = (n: number, trace: string) => Array.from({ length: n }, (_, i) =>
    mk({ ts: T + i, traceId: trace, query: `SELECT * FROM items WHERE id = ${i}`, durationMs: 5 }));
  it('detects repeated normalized queries within one trace', () => {
    const a = detectNPlusOne(q(25, 't1'));
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: 'n-plus-one', severity: 'high' });
  });
  it('does not flag below threshold or when spread across traces', () => {
    expect(detectNPlusOne(q(3, 't1'))).toEqual([]);
    expect(detectNPlusOne([...q(3, 'a'), ...q(3, 'b'), ...q(3, 'c')])).toEqual([]);
  });
  it('normalizes literals', () => {
    expect(normalizeQuery("SELECT * FROM t WHERE a = 'x' AND id IN (1,2,3) AND n=42")).toBe('select * from t where a = ? and id in (?) and n=?');
  });
});

describe('leaks', () => {
  const series = (f: (i: number) => number, handles?: (i: number) => number): HeapSample[] =>
    Array.from({ length: 12 }, (_, i) => ({ ts: T + i * 60_000, heapMB: f(i), ...(handles ? { handles: handles(i) } : {}) }));
  it('detects steady heap and handle growth', () => {
    const a = detectLeaks(series((i) => 100 + 5 * i, (i) => 50 + 10 * i));
    expect(a.map((x) => x.kind).sort()).toEqual(['handle-leak', 'memory-leak']);
    expect(a.find((x) => x.kind === 'memory-leak')!.evidence[0]).toMatch(/\+5(\.0)? MB\/min/);
  });
  it('ignores flat and sawtooth (GC) series and tiny samples', () => {
    expect(detectLeaks(series(() => 100))).toEqual([]);
    expect(detectLeaks(series((i) => 100 + (i % 4) * 20))).toEqual([]);
    expect(detectLeaks(series((i) => 100 + 5 * i).slice(0, 3))).toEqual([]);
  });
  it('regression handles degenerate input', () => {
    expect(linearRegression([{ x: 1, y: 1 }])).toBeNull();
    expect(linearRegression([{ x: 1, y: 1 }, { x: 1, y: 2 }])).toBeNull();
  });
});

describe('dead letters', () => {
  it('groups DLQ events by queue with severity', () => {
    const es = Array.from({ length: 4 }, (_, i) => mk({ ts: T + i, message: 'moved to dead-letter queue', queue: 'pay-dlq' }));
    const a = detectDeadLetters([...es, mk({ ts: T + 9, message: 'ok' })]);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ kind: 'dead-letter', severity: 'medium' });
  });
  it('returns nothing when no DLQ activity', () => {
    expect(detectDeadLetters([mk({ ts: T, message: 'fine' })])).toEqual([]);
  });
});

describe('end-to-end presets & export', () => {
  const kinds = (id: string) => analyze(PRESETS.find((p) => p.id === id)!.build()).anomalies.map((a) => a.kind);
  it('Midnight Outage reveals cascade, latency and dead letters', () => {
    expect(kinds('midnight')).toEqual(expect.arrayContaining(['cascade', 'latency-spike', 'dead-letter']));
  });
  it('Zombie Handle Leak reveals memory and handle leaks', () => {
    expect(kinds('zombie')).toEqual(expect.arrayContaining(['memory-leak', 'handle-leak']));
  });
  it('Phantom N+1 reveals n-plus-one and builds a trace flamegraph', () => {
    const r = analyze(PRESETS.find((p) => p.id === 'n1')!.build());
    expect(r.anomalies.map((a) => a.kind)).toContain('n-plus-one');
    expect(r.flameSource).toBe('trace');
    expect(r.flame!.children.length).toBeGreaterThan(0);
  });
  it('is deterministic and exports valid JSON/Markdown', () => {
    const src = PRESETS[0]!.build();
    expect(analyze(src)).toEqual(analyze(src));
    const r = analyze(src);
    expect(JSON.parse(toJSON(r)).anomalies.length).toBe(r.anomalies.length);
    expect(toMarkdown(r)).toContain('# SpecterTrace Postmortem');
    expect(toMarkdown(analyze('2026-10-31T23:00:00Z INFO [a] ok'))).toContain('No apparitions');
  });
});
