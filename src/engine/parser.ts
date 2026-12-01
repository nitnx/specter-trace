import type { HeapSample, Level, LogEntry, ParsedInput } from './types';

type Obj = Record<string, unknown>;

const LEVELS: Record<string, Level> = {
  trace: 'trace', debug: 'debug', info: 'info', notice: 'info', warn: 'warn', warning: 'warn',
  error: 'error', err: 'error', fatal: 'fatal', critical: 'fatal', crit: 'fatal',
};

export function parseTs(v: unknown): number | undefined {
  if (typeof v === 'number' && Number.isFinite(v)) return v < 1e11 ? v * 1000 : v;
  if (typeof v === 'string' && v.trim() !== '') {
    if (/^\d+(\.\d+)?$/.test(v.trim())) return parseTs(Number(v));
    const t = Date.parse(v);
    if (!Number.isNaN(t)) return t;
  }
  return undefined;
}

function pick(o: Obj, keys: string[]): unknown {
  for (const k of keys) if (o[k] !== undefined && o[k] !== null) return o[k];
  return undefined;
}

function pickNum(o: Obj, keys: string[]): number | undefined {
  const v = pick(o, keys);
  if (v === undefined) return undefined;
  const n = typeof v === 'number' ? v : parseFloat(String(v));
  return Number.isFinite(n) ? n : undefined;
}

function pickStr(o: Obj, keys: string[]): string | undefined {
  const v = pick(o, keys);
  return v === undefined ? undefined : String(v);
}

function toLevel(v: unknown): Level {
  if (typeof v === 'number') return v >= 60 ? 'fatal' : v >= 50 ? 'error' : v >= 40 ? 'warn' : v >= 30 ? 'info' : 'debug';
  return LEVELS[String(v ?? 'info').toLowerCase()] ?? 'info';
}

function toStack(v: unknown): string[] | undefined {
  let lines: string[] = [];
  if (Array.isArray(v)) lines = v.map(String);
  else if (typeof v === 'string') lines = v.split('\n');
  else return undefined;
  const frames = lines.map((l) => l.trim().replace(/^at\s+/, '')).filter((l) => l && !/^\w*Error\b/.test(l));
  return frames.length ? frames : undefined;
}

function toMB(v: number): number {
  return v > 1_000_000 ? v / 1048576 : v;
}

function heapFromObj(o: Obj): HeapSample | undefined {
  const heap = pickNum(o, ['heapMB', 'heapUsedMB', 'heap_used_mb', 'heap_mb', 'usedMB', 'heapUsed', 'heap_used', 'rss']);
  if (heap === undefined) return undefined;
  const ts = parseTs(pick(o, ['ts', 'timestamp', 'time', '@timestamp']));
  if (ts === undefined) return undefined;
  const handles = pickNum(o, ['handles', 'openHandles', 'open_handles', 'fds', 'activeHandles']);
  const limit = pickNum(o, ['limitMB', 'heapLimitMB', 'heap_limit_mb']);
  const s: HeapSample = { ts, heapMB: toMB(heap) };
  if (handles !== undefined) s.handles = handles;
  if (limit !== undefined) s.limitMB = limit;
  return s;
}

function isHeapObj(o: Obj): boolean {
  const t = String(o.type ?? o.kind ?? '').toLowerCase();
  if (t === 'heap' || t === 'memory' || t === 'heapsnapshot') return true;
  return o.message === undefined && o.msg === undefined && heapFromObj(o) !== undefined;
}

function entryFromObj(o: Obj, index: number, fallbackTs: number): LogEntry {
  const msg = pickStr(o, ['message', 'msg', 'text']) ?? '';
  const e: LogEntry = {
    index,
    ts: parseTs(pick(o, ['ts', 'timestamp', 'time', '@timestamp', 't'])) ?? fallbackTs,
    level: toLevel(pick(o, ['level', 'severity', 'lvl'])),
    service: pickStr(o, ['service', 'svc', 'app', 'component', 'logger']) ?? 'app',
    message: msg,
  };
  const d = pickNum(o, ['durationMs', 'duration_ms', 'duration', 'latencyMs', 'latency_ms', 'latency', 'elapsed_ms', 'elapsedMs']);
  if (d !== undefined) e.durationMs = d;
  const tr = pickStr(o, ['traceId', 'trace_id', 'trace']);
  if (tr) e.traceId = tr;
  const sp = pickStr(o, ['spanId', 'span_id', 'span']);
  if (sp) e.spanId = sp;
  const pa = pickStr(o, ['parentId', 'parent_id', 'parentSpanId', 'parent']);
  if (pa) e.parentId = pa;
  const q = pickStr(o, ['query', 'sql', 'statement']);
  if (q) e.query = q;
  else if (/^\s*(select|insert|update|delete)\b/i.test(msg)) e.query = msg;
  const qu = pickStr(o, ['queue', 'queueName']);
  if (qu) e.queue = qu;
  const st = toStack(pick(o, ['stack', 'stacktrace', 'stack_trace']));
  if (st) e.stack = st;
  return e;
}

const TEXT_RE = /^(\S+)\s+(TRACE|DEBUG|INFO|NOTICE|WARN|WARNING|ERROR|ERR|FATAL|CRITICAL)\b:?\s*(?:\[([^\]]+)\]\s*)?(.*)$/i;
const HEAP_RE = /^(\S+)\s+HEAP\b\s*(.*)$/i;

function kv(text: string, keys: string[]): string | undefined {
  for (const k of keys) {
    const m = new RegExp(`(?:^|\\s)${k}[=:]\\s*("[^"]*"|\\S+)`, 'i').exec(text);
    if (m) return m[1]!.replace(/^"|"$/g, '');
  }
  return undefined;
}

function textDuration(text: string): number | undefined {
  const m = /\b(?:duration|latency|took|elapsed)(?:_ms|Ms)?[=:\s]\s*(\d+(?:\.\d+)?)\s*(ms|s)?\b/i.exec(text);
  if (!m) return undefined;
  const n = parseFloat(m[1]!);
  return m[2]?.toLowerCase() === 's' ? n * 1000 : n;
}

function parseTextHeap(ts: number, rest: string): HeapSample | undefined {
  const used = /(?:used|heap(?:Used)?|rss)[=:]\s*(\d+(?:\.\d+)?)\s*(kb|mb|gb|b)?/i.exec(rest);
  if (!used) return undefined;
  let v = parseFloat(used[1]!);
  const unit = (used[2] ?? 'mb').toLowerCase();
  if (unit === 'gb') v *= 1024;
  else if (unit === 'kb') v /= 1024;
  else if (unit === 'b') v /= 1048576;
  const s: HeapSample = { ts, heapMB: v };
  const h = /(?:handles|fds)[=:]\s*(\d+)/i.exec(rest);
  if (h) s.handles = Number(h[1]);
  const l = /limit[=:]\s*(\d+(?:\.\d+)?)/i.exec(rest);
  if (l) s.limitMB = Number(l[1]);
  return s;
}

export function parseInput(text: string): ParsedInput {
  const entries: LogEntry[] = [];
  const heap: HeapSample[] = [];
  const warnings: string[] = [];
  const trimmed = text.trim();
  if (!trimmed) return { entries, heap, warnings: ['Input is empty — the spirits have nothing to read.'] };

  let lastTs = 0;
  const addObj = (o: Obj) => {
    if (isHeapObj(o)) {
      const h = heapFromObj(o);
      if (h) heap.push(h);
      else warnings.push('Skipped heap record without timestamp or heap size.');
      return;
    }
    const e = entryFromObj(o, entries.length, lastTs + 1);
    lastTs = e.ts;
    entries.push(e);
  };

  // Whole-document JSON (array or {logs, heap})
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const doc: unknown = JSON.parse(trimmed);
      const consume = (arr: unknown[]) => arr.forEach((x) => { if (x && typeof x === 'object') addObj(x as Obj); });
      if (Array.isArray(doc)) consume(doc);
      else if (doc && typeof doc === 'object') {
        const d = doc as Obj;
        const logs = d.logs ?? d.entries ?? d.events;
        if (Array.isArray(logs) || Array.isArray(d.heap) || Array.isArray(d.heapSamples)) {
          if (Array.isArray(logs)) consume(logs);
          const hs = (d.heap ?? d.heapSamples) as unknown;
          if (Array.isArray(hs)) hs.forEach((x) => { if (x && typeof x === 'object') { const h = heapFromObj(x as Obj); if (h) heap.push(h); } });
        } else addObj(d);
      }
      return finish(entries, heap, warnings);
    } catch {
      entries.length = 0; heap.length = 0; lastTs = 0; // fall through to line mode
    }
  }

  let prev: LogEntry | undefined;
  let bad = 0;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim()) continue;
    if (/^\s+at\s+/.test(line) || /^\s+\.\.\.\s*\d+ more/.test(line)) {
      if (prev) (prev.stack ??= []).push(line.trim().replace(/^at\s+/, ''));
      continue;
    }
    const t = line.trim();
    if (t.startsWith('{')) {
      try {
        const before = entries.length;
        addObj(JSON.parse(t) as Obj);
        prev = entries.length > before ? entries[entries.length - 1] : prev;
        continue;
      } catch { /* fall through to text */ }
    }
    const hm = HEAP_RE.exec(t);
    if (hm) {
      const ts = parseTs(hm[1]);
      const h = ts !== undefined ? parseTextHeap(ts, hm[2]!) : undefined;
      if (h) heap.push(h); else bad++;
      continue;
    }
    const m = TEXT_RE.exec(t);
    if (m) {
      const ts = parseTs(m[1]) ?? lastTs + 1;
      const rest = m[4] ?? '';
      const e: LogEntry = {
        index: entries.length, ts, level: toLevel(m[2]), service: m[3] ?? 'app', message: rest,
      };
      const d = textDuration(rest); if (d !== undefined) e.durationMs = d;
      const tr = kv(rest, ['trace', 'traceId', 'trace_id']); if (tr) e.traceId = tr;
      const sp = kv(rest, ['span', 'spanId', 'span_id']); if (sp) e.spanId = sp;
      const pa = kv(rest, ['parent', 'parentId', 'parent_id']); if (pa) e.parentId = pa;
      const qu = kv(rest, ['queue']); if (qu) e.queue = qu;
      if (/^\s*(select|insert|update|delete)\b/i.test(rest)) e.query = rest.replace(/\s+\b(?:duration|took|trace|span|parent)[=:].*$/i, '');
      lastTs = ts;
      entries.push(e);
      prev = e;
    } else {
      bad++;
    }
  }
  if (bad) warnings.push(`${bad} line(s) could not be understood and were skipped.`);
  return finish(entries, heap, warnings);
}

function finish(entries: LogEntry[], heap: HeapSample[], warnings: string[]): ParsedInput {
  entries.sort((a, b) => a.ts - b.ts || a.index - b.index);
  entries.forEach((e, i) => { e.index = i; });
  heap.sort((a, b) => a.ts - b.ts);
  if (!entries.length && !heap.length) warnings.push('No log entries or heap samples recognized.');
  return { entries, heap, warnings };
}
