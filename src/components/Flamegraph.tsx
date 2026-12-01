import type { FlameNode } from '../engine/types';

interface Box { x: number; y: number; w: number; node: FlameNode; depth: number; }

const W = 960;
const ROW = 24;

function layout(root: FlameNode): { boxes: Box[]; depth: number } {
  const boxes: Box[] = [];
  let maxDepth = 0;
  const walk = (n: FlameNode, x: number, w: number, d: number) => {
    maxDepth = Math.max(maxDepth, d);
    boxes.push({ x, y: d * (ROW + 2), w, node: n, depth: d });
    const total = n.children.reduce((a, c) => a + c.value, 0) || 1;
    let cx = x;
    for (const c of n.children) {
      const cw = (c.value / Math.max(total, n.value)) * w;
      if (cw >= 1.5) walk(c, cx, cw, d + 1);
      cx += cw;
    }
  };
  walk(root, 0, W, 0);
  return { boxes, depth: maxDepth + 1 };
}

export function Flamegraph({ root, source }: { root: FlameNode | null; source: string }) {
  if (!root) return <p className="muted">No spans or stack traces to conjure a flamegraph from.</p>;
  const { boxes, depth } = layout(root);
  const H = depth * (ROW + 2) + 4;
  const unit = source === 'trace' ? 'ms' : '×';
  return (
    <svg className="viz" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Spectral flamegraph">
      <defs>
        <linearGradient id="flameg" x1="0" x2="1">
          <stop offset="0" stopColor="#a66bff" />
          <stop offset="1" stopColor="#39ff9c" />
        </linearGradient>
        <filter id="glow"><feGaussianBlur stdDeviation="1.6" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
      </defs>
      {boxes.map((b, i) => {
        const hot = b.depth > 0 && b.node.value / root.value > 0.3 && b.node.children.length === 0;
        const fill = hot ? '#ff4f8b' : b.depth === 0 ? 'url(#flameg)' : b.depth % 2 ? '#7a45d6' : '#1fbf79';
        const label = `${b.node.name}${b.node.count > 1 ? ` ×${b.node.count}` : ''}`;
        const maxChars = Math.floor(b.w / 6.4);
        return (
          <g key={i} filter={hot ? 'url(#glow)' : undefined}>
            <title>{`${label} — ${Math.round(b.node.value)}${unit}`}</title>
            <rect x={b.x} y={b.y} width={Math.max(b.w - 1, 0.5)} height={ROW} rx={2} fill={fill} fillOpacity={0.85} stroke="#07060d" />
            {maxChars > 3 && <text x={b.x + 5} y={b.y + 16} fontSize="11" fill="#07060d" fontWeight="700">{label.length > maxChars ? label.slice(0, maxChars - 1) + '…' : label}</text>}
          </g>
        );
      })}
    </svg>
  );
}
