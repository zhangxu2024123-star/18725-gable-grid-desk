'use strict';

/**
 * Durable JSON storage for the letterpress desk.
 *
 * One store = one JSON document on disk. Every mutation is applied in memory,
 * written to a sibling temp file, flushed, and only then renamed over the live
 * file, so a reader never observes a half-written document. The previous good
 * document is kept as `<file>.bak`; a document that cannot be parsed is never
 * silently replaced - it is copied aside as `<file>.corrupt-<n>` and the desk
 * refuses to continue until an operator decides what to do.
 */
const fs = require('node:fs');
const path = require('node:path');
const { AppError } = require('./errors.cjs');

function pid() {
  return typeof process !== 'undefined' && process.pid ? process.pid : 0;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function parseDocument(text) {
  if (typeof text !== 'string') return { ok: false, reason: 'store file is not text' };
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    return { ok: false, reason: `store file is not valid JSON (${err.message})` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'store root must be a JSON object' };
  }
  if (parsed.schemaVersion !== 1) return { ok: false, reason: 'unsupported store schemaVersion' };
  for (const key of ['jobs', 'tickets', 'batches', 'history']) {
    if (!Array.isArray(parsed[key])) return { ok: false, reason: `store is missing the "${key}" collection` };
  }
  if (!parsed.stock || typeof parsed.stock !== 'object' || Array.isArray(parsed.stock)) {
    return { ok: false, reason: 'store is missing the stock ledger' };
  }
  if (!Number.isInteger(parsed.nextJobNumber) || parsed.nextJobNumber < 1) {
    return { ok: false, reason: 'store is missing nextJobNumber' };
  }
  if (typeof parsed.updatedAt !== 'string') return { ok: false, reason: 'store is missing updatedAt' };
  return { ok: true, value: parsed };
}

class JsonStore {
  /**
   * @param {string} file absolute or relative path to the JSON document.
   * @param {{ clock?: () => number }} [options]
   */
  constructor(file, options) {
    options = options || {};
    this.file = path.resolve(file);
    this.dir = path.dirname(this.file);
    this.backupFile = `${this.file}.bak`;
    this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
    this.data = null;
    this.corruptCopy = null;
    this._load();
  }

  _empty() {
    return {
      schemaVersion: 1,
      updatedAt: '',
      nextJobNumber: 1,
      jobs: [],
      tickets: [],
      batches: [],
      history: [],
      stock: {},
    };
  }

  _quarantine(reason, rawText) {
    fs.mkdirSync(this.dir, { recursive: true });
    const stamp = new Date(this.clock()).toISOString().replace(/[:.]/g, '-');
    let target = path.join(this.dir, `${path.basename(this.file)}.corrupt-${stamp}.json`);
    let n = 0;
    while (fs.existsSync(target)) {
      n += 1;
      target = path.join(this.dir, `${path.basename(this.file)}.corrupt-${stamp}-${n}.json`);
    }
    try {
      fs.writeFileSync(target, rawText, 'utf8');
    } catch (err) {
      target = null;
    }
    this.corruptCopy = target;
    return target;
  }

  _load() {
    fs.mkdirSync(this.dir, { recursive: true });
    if (!fs.existsSync(this.file)) {
      this.data = this._empty();
      this._writeAtomic(this.data);
      return;
    }
    let raw;
    try {
      raw = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      this.data = this._empty();
      throw new AppError('STORE_CORRUPT', `The desk store could not be read: ${err.message}`);
    }
    const result = parseDocument(raw);
    if (!result.ok) {
      const copy = this._quarantine(result.reason, raw);
      this.data = this._empty();
      const where = copy ? ` A copy was quarantined at ${path.basename(copy)}.` : '';
      throw new AppError('STORE_CORRUPT', `The desk store is damaged: ${result.reason}.${where}`, {
        file: this.file,
        quarantine: copy,
        reason: result.reason,
      });
    }
    this.data = result.value;
  }

  _writeAtomic(doc) {
    fs.mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file}.tmp-${pid()}`;
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, JSON.stringify(doc, null, 2) + '\n', 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.file);
  }

  /**
   * Apply `mutator(draft)` to a deep copy of the state. If the mutator throws,
   * nothing is written. Otherwise the draft is persisted atomically and becomes
   * the live state. `updatedAt` is stamped from the store clock when absent.
   */
  commit(mutator) {
    const draft = clone(this.data);
    const result = mutator(draft);
    if (typeof draft.updatedAt !== 'string' || draft.updatedAt === '') {
      draft.updatedAt = new Date(this.clock()).toISOString();
    }
    this._writeAtomic(draft);
    try {
      fs.copyFileSync(this.file, this.backupFile);
    } catch (err) {
      /* the backup is best-effort; the live document is already durable */
    }
    this.data = draft;
    return result;
  }

  /** A deep copy of the live document, safe for callers to mutate. */
  snapshot() {
    return clone(this.data);
  }
}

module.exports = { JsonStore, parseDocument };
