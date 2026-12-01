import type { Anomaly, Report } from '../engine/types';

const W = 960;
const H = 190;
const PAD = 24;
const COLORS: Record<Anomaly['kind'], string> = {
  'latency-spike': '#ffd166', cascade: '#ff4f8b', 'n-plus-one': '#a66bff',
  'memory-leak': '#39ff9c', 'handle-leak': '#39ff9c', 'dead-letter': '#ff9b54',
};

export function Timeline({ report }: { report: Report }) {
  const { timeline, anomalies, range } = report;
  if (!timeline.length) return <p className="muted">No log entries — the timeline is silent.</p>;
  const max = Math.max(1, ...timeline.map((b) => b.info + b.warn + b.error));
  const bw = (W - PAD * 2) / timeline.length;
  const span = Math.max(range.end - range.start, 1);
  const xOf = (t: number) => PAD + ((t - range.start) / span) * (W - PAD * 2);
  const base = H - 50;
  const scale = (n: number) => (n / max) * (base - 16);
  return (
    <svg className="viz" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Anomaly timeline">
      <line x1={PAD} x2={W - PAD} y1={base} y2={base} stroke="#3b2a66" />
      {timeline.map((b, i) => {
        const x = PAD + i * bw;
        const hi = scale(b.info), hw = scale(b.warn), he = scale(b.error);
        return (
          <g key={i}>
            <title>{`${new Date(b.start).toISOString()} — ${b.info} info, ${b.warn} warn, ${b.error} error`}</title>
            <rect x={x + 1} y={base - hi} width={bw - 2} height={hi} fill="#39ff9c" opacity={0.35} />
            <rect x={x + 1} y={base - hi - hw} width={bw - 2} height={hw} fill="#ffd166" opacity={0.8} />
            <rect x={x + 1} y={base - hi - hw - he} width={bw - 2} height={he} fill="#ff4f8b" />
          </g>
        );
      })}
      {anomalies.map((a, i) => {
        const x1 = xOf(a.start), x2 = Math.max(xOf(a.end), x1 + 4);
        const y = base + 12 + (i % 3) * 10;
        return (
          <g key={a.id}>
            <title>{`${a.title} (${a.severity})`}</title>
            <rect x={x1} y={y} width={x2 - x1} height={6} rx={3} fill={COLORS[a.kind]} />
            <circle cx={x1} cy={y + 3} r={4} fill={COLORS[a.kind]} className="pulse" />
          </g>
        );
      })}
    </svg>
  );
}
