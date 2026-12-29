#!/usr/bin/env node
'use strict';

/**
 * CLI host for the Gable & Grid desk.
 *
 *   node src/server/index.cjs [--port 4173] [--host 127.0.0.1]
 *                             [--file <store.json>] [--clock <YYYY-MM-DDTHH:mm>]
 *
 * With --clock the desk's wall clock is pinned to that shop-local minute;
 * otherwise it follows the real clock. Prints one line when ready:
 *   GABLE_GRID_LISTENING http://127.0.0.1:<port>
 */
const path = require('node:path');
const { startServer } = require('./server.cjs');
const { parseLocal } = require('../core/time.cjs');

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq !== -1) {
      out[token.slice(2, eq)] = token.slice(eq + 1);
    } else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) {
      out[token.slice(2)] = argv[i + 1];
      i += 1;
    } else {
      out[token.slice(2)] = 'true';
    }
  }
  return out;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const host = args.host || '127.0.0.1';
  const port = args.port === undefined ? 4173 : Number(args.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    process.stderr.write('--port must be an integer from 0 to 65535.\n');
    process.exitCode = 2;
    return;
  }
  const file = path.resolve(args.file || process.env.GABLE_GRID_FILE || path.join(process.cwd(), '.gable-grid-store.json'));
  let clock;
  if (args.clock !== undefined) {
    const pinned = parseLocal(args.clock, '--clock');
    clock = () => pinned;
  }
  let handle;
  try {
    handle = await startServer({ host, port, file, clock });
  } catch (err) {
    process.stderr.write(`Could not open the desk store or listen: ${err && err.message ? err.message : err}\n`);
    process.exitCode = 1;
    return;
  }
  process.stdout.write(`GABLE_GRID_LISTENING ${handle.url}\n`);
  process.stdout.write(`GABLE_GRID_STORE ${file}\n`);
  const shutdown = () => {
    handle.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  main().catch((err) => {
    process.stderr.write(`Fatal: ${err && err.stack ? err.stack : err}\n`);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs };
