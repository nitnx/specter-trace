import type { HeapSample } from '../engine/types';

const W = 960;
const H = 170;
const P = 30;

export function HeapChart({ heap }: { heap: HeapSample[] }) {
  if (heap.length < 2) return null;
  const t0 = heap[0]!.ts, t1 = heap[heap.length - 1]!.ts;
  const maxH = Math.max(...heap.map((h) => h.heapMB)) * 1.05;
  const hs = heap.filter((h) => h.handles !== undefined);
  const maxN = Math.max(1, ...hs.map((h) => h.handles!)) * 1.05;
  const x = (t: number) => P + ((t - t0) / Math.max(t1 - t0, 1)) * (W - 2 * P);
  const path = (pts: [number, number][]) => pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)},${b.toFixed(1)}`).join(' ');
  const hp = path(heap.map((h) => [x(h.ts), H - P - (h.heapMB / maxH) * (H - 2 * P)]));
  const np = path(hs.map((h) => [x(h.ts), H - P - (h.handles! / maxN) * (H - 2 * P)]));
  return (
    <svg className="viz" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Heap and handle growth">
      <line x1={P} x2={W - P} y1={H - P} y2={H - P} stroke="#3b2a66" />
      <path d={hp} fill="none" stroke="#39ff9c" strokeWidth={2} />
      {hs.length > 1 && <path d={np} fill="none" stroke="#a66bff" strokeWidth={2} strokeDasharray="5 4" />}
      <text x={P} y={14} fill="#39ff9c" fontSize="11">heap MB (max {Math.round(maxH)})</text>
      {hs.length > 1 && <text x={240} y={14} fill="#a66bff" fontSize="11">open handles (max {Math.round(maxN)})</text>}
    </svg>
  );
}
