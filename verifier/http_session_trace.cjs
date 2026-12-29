'use strict';

/**
 * Real HTTP walk-through against a candidate workspace for order 18725.
 * Usage: node verifier/http_session_trace.cjs <candidate-workspace>
 * Prints a plain-text transcript of every request/response (used as evidence).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const candidate = path.resolve(process.argv[2]);
const serverMod = require(path.join(candidate, 'src', 'server', 'server.cjs'));

async function call(base, method, route, body) {
  const r = await fetch(base + route, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch (e) { parsed = text; }
  return { status: r.status, body: parsed };
}

function brief(route, res) {
  const b = res.body;
  let note = '';
  if (b && b.error) note = `error.code=${b.error.code}`;
  else if (b && b.batch) {
    const q = b.batch.quote || {};
    note = `batch=${b.batch.id} status=${b.batch.status} rev=${b.batch.revision} sheets=${b.batch.sheets} totalCents=${q.totalCents} created=${b.created} replayed=${b.replayed}`;
  } else if (b && b.undoneType) note = `undoneType=${b.undoneType} batch=${b.batch ? b.batch.status : 'null'}`;
  else if (b && Array.isArray(b.stockList)) note = `batches=${b.batches.length} cotton-rag=${JSON.stringify(b.stockList.find((s) => s.paper === 'cotton-rag'))} undo=${JSON.stringify(b.undo)}`;
  else note = JSON.stringify(b).slice(0, 240);
  return `${route} -> ${res.status} ${note}`;
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-trace-'));
  const clock = { now: Date.UTC(2027, 2, 10, 9, 0, 0) };
  const host = await serverMod.startServer({ file: path.join(dir, 'desk.json'), clock: () => clock.now, port: 0 });
  const lines = [];
  try {
    const steps = [
      ['POST', '/api/stock/cotton-rag', { onHand: 1000 }],
      ['POST', '/api/quote', { templateId: 'postcard', quantity: 100, rush: true }],
      ['POST', '/api/batches', { enqueueKey: 'trace-1', templateId: 'postcard', quantity: 100, paper: 'cotton-rag', rush: true }],
      ['POST', '/api/batches', { enqueueKey: 'trace-1', templateId: 'postcard', quantity: 100, paper: 'cotton-rag', rush: true }],
      ['PATCH', '/api/batches/B-101', { quantity: 50, rush: false }],
      ['POST', '/api/batches/B-101/start', {}],
      ['POST', '/api/batches/B-101/pause', {}],
      ['POST', '/api/undo', {}],
      ['POST', '/api/batches/B-101/complete', {}],
      ['GET', '/api/state', undefined],
      ['POST', '/api/batches', { enqueueKey: 'trace-2', templateId: 'broadsheet', quantity: 300, paper: 'cotton-rag' }],
      ['DELETE', '/api/batches/B-101', undefined],
      ['POST', '/api/undo', {}],
      ['POST', '/api/undo', {}],
    ];
    for (const [m, route, body] of steps) {
      if (m === 'PATCH' && route === '/api/batches/B-101' && clock) clock.now += 60 * 1000;
      const res = await call(host.url, m, route, body);
      lines.push(`${m} ${route}${body !== undefined ? ' ' + JSON.stringify(body) : ''}`);
      lines.push('  ' + brief(route, res));
    }
  } finally {
    await host.close();
  }
  console.log(lines.join('\n'));
})().catch((e) => { console.error('TRACE_FAILED', e && e.message); process.exit(1); });