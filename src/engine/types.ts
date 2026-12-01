export type Level = 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal';

export interface LogEntry {
  index: number;
  ts: number;
  level: Level;
  service: string;
  message: string;
  durationMs?: number;
  traceId?: string;
  spanId?: string;
  parentId?: string;
  query?: string;
  queue?: string;
  stack?: string[];
}

export interface HeapSample {
  ts: number;
  heapMB: number;
  handles?: number;
  limitMB?: number;
}

export interface ParsedInput {
  entries: LogEntry[];
  heap: HeapSample[];
  warnings: string[];
}

export type AnomalyKind =
  | 'latency-spike'
  | 'cascade'
  | 'n-plus-one'
  | 'memory-leak'
  | 'handle-leak'
  | 'dead-letter';

export type Severity = 'low' | 'medium' | 'high' | 'critical';

export interface Anomaly {
  id: string;
  kind: AnomalyKind;
  severity: Severity;
  title: string;
  detail: string;
  start: number;
  end: number;
  service?: string;
  evidence: string[];
  remediation: string;
}

export interface LatencyStats {
  count: number;
  p50: number;
  p95: number;
  p99: number;
  max: number;
}

export interface FlameNode {
  name: string;
  value: number;
  count: number;
  children: FlameNode[];
}

export interface TimelineBucket {
  start: number;
  end: number;
  info: number;
  warn: number;
  error: number;
}

export interface Report {
  generatedFrom: { entries: number; heapSamples: number; services: string[] };
  range: { start: number; end: number };
  latency: LatencyStats;
  anomalies: Anomaly[];
  healthScore: number;
  timeline: TimelineBucket[];
  flame: FlameNode | null;
  flameSource: 'trace' | 'stack' | 'none';
  heap: HeapSample[];
  warnings: string[];
}
