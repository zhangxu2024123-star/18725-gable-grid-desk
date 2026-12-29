'use strict';

/**
 * Gable & Grid local host server.
 *
 * The Electron main process (src/electron/main.cjs) starts this server on a
 * loopback port and points its BrowserWindow at it; `node src/server/index.cjs`
 * runs exactly the same host in a plain terminal or Chromium for development.
 *
 * The server knows nothing about production scheduling. It serves the static
 * renderer, exposes the legacy ledger routes and translates AppErrors into
 * `{ error: { code, message, details } }` JSON with a matching HTTP status.
 */
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { AppError, statusFor } = require('../core/errors.cjs');
const { templateList, PAPER_STOCKS } = require('../core/catalog.cjs');
const { formatLocal } = require('../core/time.cjs');
const { createDesk } = require('../core/desk.cjs');

const RENDERER_DIR = path.join(__dirname, '..', 'renderer');
const MAX_BODY_BYTES = 64 * 1024;
const APP_NAME = 'Gable & Grid Letterpress Desk';

const MIME = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
});

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let stopped = false;
    req.on('data', (chunk) => {
      if (stopped) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        stopped = true;
        reject(new AppError('PAYLOAD_TOO_LARGE', `Request body must be at most ${MAX_BODY_BYTES} bytes.`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (stopped) return;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (text === '') return resolve({});
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch (err) {
        return reject(new AppError('VALIDATION', 'Request body must be valid JSON.'));
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return reject(new AppError('VALIDATION', 'Request body must be a JSON object.'));
      }
      return resolve(parsed);
    });
    req.on('error', (err) => reject(err));
  });
}

function serveStatic(req, res, rendererDir) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: 'Static files are read-only.', details: null } });
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  } catch (err) {
    return sendJson(res, 400, { error: { code: 'VALIDATION', message: 'Malformed URL.', details: null } });
  }
  if (pathname === '/') pathname = '/index.html';
  const resolved = path.resolve(rendererDir, '.' + pathname);
  const rootWithSep = path.resolve(rendererDir) + path.sep;
  if (!resolved.startsWith(rootWithSep)) {
    return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'No such file.', details: null } });
  }
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch (err) {
    stat = null;
  }
  if (!stat || !stat.isFile()) {
    return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `No such file: ${pathname}`, details: null } });
  }
  const type = MIME[path.extname(resolved).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'Content-Length': stat.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(resolved).pipe(res);
  return undefined;
}

/**
 * Build the route table for a desk. Each entry is [method, RegExp, handler].
 * `handler(ctx)` receives { desk, params, query, body, request } and returns
 * { status?, body } or a plain body (sent as 200).
 */
function buildRoutes() {
  const routes = [];
  const add = (method, pattern, handler) => routes.push({ method, pattern, handler });

  add('GET', /^\/api\/health$/, () => ({ status: 200, body: { ok: true, app: APP_NAME } }));

  add('GET', /^\/api\/bootstrap$/, ({ desk }) => ({
    status: 200,
    body: {
      app: APP_NAME,
      today: formatLocal(desk.now()),
      templates: templateList(),
      paperStocks: PAPER_STOCKS.slice(),
      state: desk.getState(),
    },
  }));

  add('GET', /^\/api\/state$/, ({ desk }) => ({ status: 200, body: desk.getState() }));

  // ----- legacy ledger routes -------------------------------------------------
  add('POST', /^\/api\/jobs$/, ({ desk, body }) => {
    const result = desk.createJob(body);
    return { status: result.created ? 201 : 200, body: result };
  });

  add('POST', /^\/api\/jobs\/([^/]+)\/cancel$/, ({ desk, params, body }) => ({
    status: 200,
    body: desk.cancelJob(params[0], body.reason),
  }));

  add('POST', /^\/api\/tickets$/, ({ desk, body }) => ({
    status: 201,
    body: desk.addTicket(body),
  }));

  add('POST', /^\/api\/tickets\/([^/]+)\/resolve$/, ({ desk, params }) => ({
    status: 200,
    body: desk.resolveTicket(params[0]),
  }));

  // ----- production scheduling routes ----------------------------------------
  add('POST', /^\/api\/quote$/, ({ desk, body }) => ({ status: 200, body: desk.quoteBatch(body) }));

  add('POST', /^\/api\/stock\/([^/]+)$/, ({ desk, params, body }) => ({
    status: 200,
    body: desk.setStock(params[0], body.onHand),
  }));

  add('POST', /^\/api\/batches$/, ({ desk, body }) => {
    const result = desk.createBatch(body);
    return { status: result.created ? 201 : 200, body: result };
  });

  add('GET', /^\/api\/batches\/([^/]+)$/, ({ desk, params }) => ({ status: 200, body: desk.getBatch(params[0]) }));

  add('PATCH', /^\/api\/batches\/([^/]+)$/, ({ desk, params, body }) => ({
    status: 200,
    body: desk.updateBatch(params[0], body),
  }));

  add('DELETE', /^\/api\/batches\/([^/]+)$/, ({ desk, params }) => ({
    status: 200,
    body: desk.deleteBatch(params[0]),
  }));

  add('POST', /^\/api\/batches\/([^/]+)\/(start|pause|resume|complete|cancel)$/, ({ desk, params, body }) => ({
    status: 200,
    body: desk.transitionBatch(params[0], params[1], body),
  }));

  add('POST', /^\/api\/undo$/, ({ desk }) => ({ status: 200, body: desk.undo() }));

  return routes;
}

/**
 * createServer({ desk?, file?, clock?, rendererDir? }) -> http.Server
 * The returned server is not listening yet. `server.desk` is the live Desk.
 */
function createServer(options) {
  options = options || {};
  const rendererDir = options.rendererDir ? path.resolve(options.rendererDir) : RENDERER_DIR;
  const desk = options.desk || createDesk({ file: options.file, clock: options.clock });
  const routes = buildRoutes();

  const server = http.createServer((req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://127.0.0.1');
    } catch (err) {
      return sendJson(res, 400, { error: { code: 'VALIDATION', message: 'Malformed URL.', details: null } });
    }
    const pathname = url.pathname;
    if (!pathname.startsWith('/api/')) return serveStatic(req, res, rendererDir);
    if (pathname.length > 1 && pathname.endsWith('/')) pathname = pathname.slice(0, -1);
    let matchedPath = false;
    for (const route of routes) {
      const match = route.pattern.exec(pathname);
      if (!match) continue;
      matchedPath = true;
      if (route.method !== req.method) continue;
      readBody(req)
        .then((body) => {
          const params = match.slice(1).map((p) => decodeURIComponent(p));
          return route.handler({ desk, params, query: url.searchParams, body, request: req });
        })
        .then((result) => {
          if (result && typeof result.status === 'number' && result.body !== undefined) {
            return sendJson(res, result.status, result.body);
          }
          return sendJson(res, 200, result === undefined ? {} : result);
        })
        .catch((err) => {
          if (err instanceof AppError) {
            return sendJson(res, statusFor(err.code), { error: { code: err.code, message: err.message, details: err.details } });
          }
          return sendJson(res, 500, { error: { code: 'INTERNAL', message: 'The desk hit an unexpected error.', details: String(err && err.message ? err.message : err) } });
        });
      return undefined;
    }
    if (matchedPath) {
      return sendJson(res, 405, { error: { code: 'METHOD_NOT_ALLOWED', message: `Method ${req.method} is not allowed for ${pathname}.`, details: null } });
    }
    return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: `No such endpoint: ${pathname}`, details: null } });
  });
  server.desk = desk;
  server.routes = routes;
  return server;
}

/** Start a server on a port (0 = OS-assigned) and resolve once listening. */
function startServer(options) {
  options = options || {};
  const server = createServer(options);
  const host = options.host || '127.0.0.1';
  const port = Number.isInteger(options.port) ? options.port : 0;
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      server.removeListener('error', reject);
      const address = server.address();
      resolve({
        server,
        desk: server.desk,
        host,
        port: address.port,
        url: `http://${host}:${address.port}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

module.exports = { createServer, startServer, buildRoutes, RENDERER_DIR, APP_NAME, MAX_BODY_BYTES };
