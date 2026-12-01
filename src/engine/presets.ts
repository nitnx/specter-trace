export interface Preset {
  id: string;
  name: string;
  blurb: string;
  build: () => string;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const T0 = Date.UTC(2026, 9, 31, 23, 40, 0);
const iso = (ms: number) => new Date(ms).toISOString();
const line = (o: Record<string, unknown>) => JSON.stringify(o);

function midnightOutage(): string {
  const r = rng(1031);
  const out: string[] = [];
  const svcs = ['gateway', 'auth', 'orders', 'payments'];
  for (let t = 0; t < 20 * 60_000; t += 3000) {
    const svc = svcs[Math.floor(r() * svcs.length)]!;
    const outage = t >= 12 * 60_000 && t < 12 * 60_000 + 20_000;
    out.push(line({ ts: iso(T0 + t), level: 'info', service: svc, message: `GET /api/${svc} 200`, duration: Math.round((outage ? 3500 + r() * 6000 : 40 + r() * 90)) }));
  }
  const b = T0 + 12 * 60_000;
  const stack = ['PoolClient.connect (/srv/db/pool.js:88:13)', 'OrderRepo.find (/srv/orders/repo.js:41:20)', 'OrdersController.get (/srv/orders/ctl.js:19:11)'];
  const chain: [string, string][] = [
    ['db-pool', 'ECONNREFUSED postgres:5432 — connection pool exhausted'],
    ['orders', 'query failed: could not acquire connection'],
    ['orders', 'order lookup aborted'],
    ['payments', 'upstream orders timeout after 5000ms'],
    ['payments', 'charge failed: dependency unavailable'],
    ['auth', 'session store unreachable'],
    ['gateway', '502 Bad Gateway from orders'],
    ['gateway', '502 Bad Gateway from payments'],
    ['gateway', '503 circuit open for orders'],
    ['payments', 'refund worker crashed'],
    ['gateway', '502 Bad Gateway from auth'],
    ['orders', 'health check failed'],
  ];
  chain.forEach(([service, message], i) => {
    const o: Record<string, unknown> = { ts: iso(b + i * 400), level: i === 0 ? 'fatal' : 'error', service, message };
    if (i === 0) o.stack = stack;
    out.push(line(o));
  });
  for (let i = 0; i < 6; i++) {
    out.push(line({ ts: iso(b + 6000 + i * 1500), level: 'warn', service: 'payments', message: `payment event moved to dead-letter queue (retries exhausted) queue=payments-dlq id=${9000 + i}`, queue: 'payments-dlq' }));
  }
  return out.join('\n');
}

function zombieHandleLeak(): string {
  const r = rng(666);
  const out: string[] = [];
  for (let i = 0; i <= 30; i++) {
    const t = i * 30_000;
    const min = t / 60_000;
    out.push(line({ type: 'heap', ts: iso(T0 + t), heapUsedMB: Math.round((120 + 3.4 * min + (r() - 0.5) * 2) * 10) / 10, handles: Math.round(200 + 14 * min + (r() - 0.5) * 6), limitMB: 512 }));
    if (i % 4 === 0) out.push(line({ ts: iso(T0 + t + 50), level: 'info', service: 'socket-hub', message: 'client connected', duration: Math.round(30 + r() * 20) }));
    if (i % 6 === 3) out.push(line({ ts: iso(T0 + t + 90), level: 'warn', service: 'socket-hub', message: 'socket not closed after client disconnect (leaked handle)' }));
  }
  out.push(line({ ts: iso(T0 + 14.8 * 60_000), level: 'error', service: 'socket-hub', message: 'EMFILE: too many open files, accept', stack: ['Server.accept (net.js:1201:9)', 'SocketHub.onConnect (/srv/hub.js:55:5)'] }));
  return out.join('\n');
}

function phantomNPlusOne(): string {
  const r = rng(13);
  const out: string[] = [];
  let t = T0;
  for (let i = 0; i < 24; i++) {
    t += 4000;
    const bad = i % 4 === 1;
    const trace = `tr-${i}`;
    if (!bad) {
      out.push(line({ ts: iso(t), level: 'info', service: 'api', message: 'GET /api/health', duration: Math.round(20 + r() * 25), traceId: trace, spanId: `${trace}-r` }));
      continue;
    }
    const n = 30 + Math.floor(r() * 15);
    let qd = 0;
    out.push(line({ ts: iso(t + 5), level: 'info', service: 'api', message: 'SELECT * FROM orders ORDER BY created_at DESC LIMIT 40', duration: 12, traceId: trace, spanId: `${trace}-q0`, parentId: `${trace}-r` }));
    for (let k = 1; k <= n; k++) {
      const d = Math.round(8 + r() * 8);
      qd += d;
      out.push(line({ ts: iso(t + 10 + k * 15), level: 'info', service: 'api', message: `SELECT * FROM order_items WHERE order_id = ${1000 + i * 100 + k}`, duration: d, traceId: trace, spanId: `${trace}-q${k}`, parentId: `${trace}-r` }));
    }
    out.push(line({ ts: iso(t + 20 + n * 15), level: 'warn', service: 'api', message: 'GET /api/orders', duration: qd + 40, traceId: trace, spanId: `${trace}-r` }));
  }
  return out.join('\n');
}

export const PRESETS: Preset[] = [
  { id: 'midnight', name: 'Midnight Outage', blurb: 'Postgres dies at 23:52. Errors cascade across four services and payments spill into the dead-letter queue.', build: midnightOutage },
  { id: 'zombie', name: 'Zombie Handle Leak', blurb: 'Sockets never close. Heap and open handles creep upward until EMFILE rises from the grave.', build: zombieHandleLeak },
  { id: 'n1', name: 'Phantom N+1', blurb: 'Every orders request haunts the database with dozens of identical lookups.', build: phantomNPlusOne },
];
