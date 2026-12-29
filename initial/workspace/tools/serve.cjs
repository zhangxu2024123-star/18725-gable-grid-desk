#!/usr/bin/env node
'use strict';

/**
 * Development host launcher for Gable & Grid.
 *
 *   node tools/serve.cjs [--port 4173] [--file <store.json>] [--clock 2027-03-05T09:30]
 *
 * Environment equivalents: GABLE_GRID_PORT, GABLE_GRID_FILE, GABLE_GRID_CLOCK.
 * Prints `GABLE_GRID_LISTENING <url>` when ready.
 */
const path = require('node:path');
const { startServer } = require('../src/server/server.cjs');
const { parseLocal } = require('../src/core/time.cjs');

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
  const port = Number(args.port || process.env.GABLE_GRID_PORT || 4173);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('--port must be an integer from 0 to 65535.');
  }
  const file = path.resolve(args.file || process.env.GABLE_GRID_FILE || path.join(process.cwd(), '.gable-grid-store.json'));
  let clock;
  if (args.clock || process.env.GABLE_GRID_CLOCK) {
    const pinned = parseLocal(args.clock || process.env.GABLE_GRID_CLOCK, 'clock');
    clock = () => pinned;
  }
  const handle = await startServer({ port, file, clock });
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
    process.stderr.write(`Gable & Grid did not start: ${err && err.message ? err.message : err}\n`);
    process.exitCode = 1;
  });
}

module.exports = { main };
