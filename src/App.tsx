import { useMemo, useRef, useState } from 'react';
import { analyze } from './engine/analyzer';
import { toJSON, toMarkdown } from './engine/export';
import { PRESETS } from './engine/presets';
import { Flamegraph } from './components/Flamegraph';
import { HeapChart } from './components/HeapChart';
import { Timeline } from './components/Timeline';

function download(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

const Ghost = () => (
  <svg className="ghost" viewBox="0 0 64 64" width="44" height="44" aria-hidden="true">
    <path d="M12 56V28C12 14 22 6 32 6s20 8 20 22v28l-7-6-6 6-7-6-7 6-6-6z" fill="#39ff9c" />
    <circle cx="24" cy="28" r="4" fill="#07060d" /><circle cx="40" cy="28" r="4" fill="#07060d" />
    <path d="M26 40q6 5 12 0" stroke="#07060d" strokeWidth="3" fill="none" strokeLinecap="round" />
  </svg>
);

export function App() {
  const [text, setText] = useState('');
  const [active, setActive] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const report = useMemo(() => (submitted ? analyze(submitted) : null), [submitted]);

  const run = (src: string, id: string | null) => { setText(src); setActive(id); setSubmitted(src); };
  const onFile = async (f?: File) => { if (f) run(await f.text(), null); };

  return (
    <div className="app">
      <header>
        <Ghost />
        <div>
          <h1>Specter<span>Trace</span></h1>
          <p className="tag">a spectral debugger for logs, traces &amp; leaking souls</p>
        </div>
      </header>

      <section className="panel">
        <h2>$ summon --scenario</h2>
        <div className="presets">
          {PRESETS.map((p) => (
            <button key={p.id} className={`preset ${active === p.id ? 'on' : ''}`} onClick={() => run(p.build(), p.id)}>
              <strong>{p.name}</strong><span>{p.blurb}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>$ cat &gt; offering.log</h2>
        <textarea
          aria-label="Paste logs"
          value={text}
          onChange={(e) => { setText(e.target.value); setActive(null); }}
          placeholder={'Paste JSON lines, plain-text logs, stack traces or HEAP lines…\n2026-10-31T23:52:00Z ERROR [orders] query failed duration=5400ms'}
          spellCheck={false}
        />
        <div className="row">
          <button className="btn" onClick={() => setSubmitted(text)} disabled={!text.trim()}>Conduct séance</button>
          <button className="btn ghosty" onClick={() => fileRef.current?.click()}>Upload file</button>
          <input ref={fileRef} type="file" hidden accept=".log,.txt,.json,.jsonl,.ndjson" onChange={(e) => void onFile(e.target.files?.[0])} />
          <button className="btn ghosty" onClick={() => { setText(''); setSubmitted(''); setActive(null); }}>Banish</button>
        </div>
      </section>

      {report && (
        <>
          <section className="panel summary">
            <div className={`health ${report.healthScore >= 80 ? 'ok' : report.healthScore >= 50 ? 'warn' : 'bad'}`}>
              <b>{report.healthScore}</b><small>soul health</small>
            </div>
            <dl>
              <div><dt>entries</dt><dd>{report.generatedFrom.entries}</dd></div>
              <div><dt>heap samples</dt><dd>{report.generatedFrom.heapSamples}</dd></div>
              <div><dt>p50</dt><dd>{report.latency.p50.toFixed(0)}ms</dd></div>
              <div><dt>p95</dt><dd>{report.latency.p95.toFixed(0)}ms</dd></div>
              <div><dt>p99</dt><dd>{report.latency.p99.toFixed(0)}ms</dd></div>
              <div><dt>apparitions</dt><dd>{report.anomalies.length}</dd></div>
            </dl>
            <div className="row">
              <button className="btn" onClick={() => download('specter-postmortem.md', toMarkdown(report), 'text/markdown')}>Export .md</button>
              <button className="btn ghosty" onClick={() => download('specter-postmortem.json', toJSON(report), 'application/json')}>Export .json</button>
            </div>
          </section>

          {report.warnings.length > 0 && <div className="warnings">{report.warnings.map((w) => <p key={w}>⚠ {w}</p>)}</div>}

          <section className="panel">
            <h2>Anomaly timeline</h2>
            <Timeline report={report} />
          </section>

          {report.heap.length > 1 && (
            <section className="panel"><h2>Heap &amp; handle growth</h2><HeapChart heap={report.heap} /></section>
          )}

          <section className="panel">
            <h2>Spectral flamegraph <small>({report.flameSource})</small></h2>
            <Flamegraph root={report.flame} source={report.flameSource} />
          </section>

          <section className="panel">
            <h2>Apparitions ({report.anomalies.length})</h2>
            {!report.anomalies.length && <p className="muted">No apparitions detected. The system rests in peace. 🕯️</p>}
            {report.anomalies.map((a) => (
              <article key={a.id} className={`anomaly ${a.severity}`}>
                <header><span className="badge">{a.severity}</span><h3>{a.title}</h3><em>{a.kind}</em></header>
                <p>{a.detail}</p>
                <ul>{a.evidence.map((e) => <li key={e}>{e}</li>)}</ul>
                <p className="fix">⚰ {a.remediation}</p>
              </article>
            ))}
          </section>
        </>
      )}
      <footer>SpecterTrace · 100% client-side · no data ever leaves your crypt · MIT</footer>
    </div>
  );
}
