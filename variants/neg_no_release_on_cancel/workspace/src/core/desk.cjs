'use strict';

/**
 * Desk - the composition root of the Gable & Grid core.
 *
 * One Desk owns one JsonStore. Every command validates its input, applies the
 * change to a draft document inside a single atomic commit, and appends a
 * human-readable ledger entry. Timestamps come only from the injected clock.
 *
 * Production scheduling (batches) is layered on top of the legacy ledger:
 * batches live in doc.batches, paper holds in doc.stock[paper].reserved and
 * appointments in doc.appointments. No command touches the JSON store itself
 * except through JsonStore.commit.
 */
const { AppError } = require('./errors.cjs');
const { JsonStore } = require('./store.cjs');
const { PAPER_STOCKS } = require('./catalog.cjs');
const { formatLocal } = require('./time.cjs');
const ledger = require('./ledger.cjs');
const batches = require('./batches.cjs');

function dollars(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

function snapshotProduction(doc) {
  return {
    batches: batches.clone(doc.batches),
    reserved: Object.fromEntries(PAPER_STOCKS.map((p) => [p, (doc.stock[p] && doc.stock[p].reserved) || 0])),
    nextBatchNumber: doc.nextBatchNumber,
  };
}

function restoreProduction(doc, snap) {
  doc.batches = batches.clone(snap.batches);
  for (const p of PAPER_STOCKS) {
    if (!doc.stock[p]) doc.stock[p] = { onHand: 0, reserved: 0 };
    doc.stock[p].reserved = (snap.reserved && snap.reserved[p]) || 0;
  }
  doc.nextBatchNumber = snap.nextBatchNumber;
}

class Desk {
  /**
   * @param {object} options
   * @param {string} [options.file] path of the JSON store (required unless `store` is given).
   * @param {() => number} [options.clock] returns epoch milliseconds.
   * @param {JsonStore} [options.store] pre-built store (used by tests).
   */
  constructor(options) {
    options = options || {};
    this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
    this.store = options.store || new JsonStore(options.file, { clock: this.clock });
    this._ensureProductionShape();
  }

  _ensureProductionShape() {
    const doc = this.store.data;
    this._ensureShape(doc);
  }

  _ensureShape(doc) {
    if (!doc.appointments || typeof doc.appointments !== 'object' || Array.isArray(doc.appointments)) doc.appointments = {};
    if (!Number.isInteger(doc.nextBatchNumber) || doc.nextBatchNumber < 1) doc.nextBatchNumber = 1;
    if (typeof doc.undo === 'undefined') doc.undo = null;
    if (!doc.stock || typeof doc.stock !== 'object') doc.stock = {};
    for (const paper of PAPER_STOCKS) {
      const entry = doc.stock[paper];
      if (!entry || typeof entry !== 'object') doc.stock[paper] = { onHand: 0, reserved: 0 };
      else {
        if (!Number.isFinite(entry.onHand)) entry.onHand = 0;
        if (!Number.isFinite(entry.reserved)) entry.reserved = 0;
      }
    }
    return doc;
  }

  now() {
    return this.clock();
  }

  _append(doc, type, summary, nowMs) {
    const seq = doc.history.length + 1;
    doc.history.push({ seq, type, at: formatLocal(nowMs), atMs: nowMs, summary });
    return seq;
  }

  // ----------------------------------------------------------------- legacy
  /** Create a print job in the ledger. */
  createJob(input) {
    const nowMs = this.now();
    return this.store.commit((doc) => {
      const result = ledger.createJob(doc, input, nowMs);
      if (result.created) {
        const j = result.job;
        this._append(doc, 'job.created', `${j.id} ${j.customer} — ${j.templateName} ×${j.quantity}, ${dollars(j.price.totalCents)}`, nowMs);
        doc.updatedAt = new Date(nowMs).toISOString();
      }
      return result;
    });
  }

  /** Withdraw an open print job. */
  cancelJob(id, reason) {
    const nowMs = this.now();
    const job = this.store.commit((doc) => {
      const updated = ledger.cancelJob(doc, id, reason, nowMs);
      this._append(doc, 'job.cancelled', `${updated.id} withdrawn${updated.cancelReason ? ` (${updated.cancelReason})` : ''}`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      return updated;
    });
    return { job };
  }

  /** Add a note / proof / call ticket, optionally attached to a print job. */
  addTicket(input) {
    const nowMs = this.now();
    const ticket = this.store.commit((doc) => {
      const created = ledger.addTicket(doc, input, nowMs);
      this._append(doc, 'ticket.created', `${created.id} ${created.kind}${created.jobId ? ` on ${created.jobId}` : ''}: ${created.text.slice(0, 60)}`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      return created;
    });
    return { ticket };
  }

  /** Mark a desk ticket resolved. */
  resolveTicket(id) {
    const nowMs = this.now();
    const ticket = this.store.commit((doc) => {
      const resolved = ledger.resolveTicket(doc, id, nowMs);
      this._append(doc, 'ticket.resolved', `${resolved.id} resolved`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      return resolved;
    });
    return { ticket };
  }

  // ------------------------------------------------------------- paper stock
  /**
   * Set the absolute sheet count on hand for one paper stock. Holds are never
   * changed here; a lower on-hand count may push available stock negative,
   * which blocks new reservations until more paper is received.
   */
  setStock(paper, onHand) {
    if (!PAPER_STOCKS.includes(paper)) throw new AppError('VALIDATION', `Paper must be one of: ${PAPER_STOCKS.join(', ')}.`);
    if (!Number.isInteger(onHand) || onHand < 0) throw new AppError('VALIDATION', 'onHand must be a whole number of sheets, zero or more.');
    const nowMs = this.now();
    return this.store.commit((doc) => {
      this._ensureShape(doc);
      const entry = doc.stock[paper];
      const previous = entry.onHand;
      entry.onHand = onHand;
      this._append(doc, 'stock.adjusted', `${paper} on hand ${previous} → ${onHand} sheets`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      return { paper, onHand, reserved: entry.reserved, available: entry.onHand - entry.reserved };
    });
  }

  // -------------------------------------------------------------- production
  /** Price a prospective batch at the desk's current clock. Never mutates. */
  quoteBatch(input) {
    const doc = this._ensureShape(this.store.snapshot());
    return batches.quoteFor(doc, this.now(), input);
  }

  /** Enqueue a new print batch. Idempotent per enqueueKey. */
  createBatch(input) {
    const nowMs = this.now();
    let replay = null;
    const result = this.store.commit((doc) => {
      this._ensureShape(doc);
      const before = snapshotProduction(doc);
      const made = batches.createBatch(doc, input, nowMs);
      if (!made.created) {
        replay = made;
        return made;
      }
      const quote = batches.priceStored(made.batch);
      this._append(doc, 'batch.created', `${made.batch.id} queued · ${describeBatch(made.batch)} · ${dollars(quote.totalCents)}`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      doc.undo = { type: 'batch.created', batchId: made.batch.id, atMs: nowMs, before };
      return made;
    });
    if (replay) return { batch: { ...replay.batch, quote: batches.priceStored(replay.batch) }, created: false, replayed: true };
    const quote = batches.priceStored(result.batch);
    return { batch: { ...result.batch, quote }, created: true, replayed: false };
  }

  /** Edit a queued batch. */
  updateBatch(id, patch) {
    const nowMs = this.now();
    const updated = this.store.commit((doc) => {
      this._ensureShape(doc);
      const before = snapshotProduction(doc);
      const result = batches.updateBatch(doc, id, patch, nowMs);
      this._append(doc, 'batch.updated', `${id} revised to ${result.batch.templateName} ×${result.batch.quantity} on ${result.batch.paper}`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      doc.undo = { type: 'batch.updated', batchId: id, atMs: nowMs, before };
      return result.batch;
    });
    return { batch: { ...updated, quote: batches.priceStored(updated) } };
  }

  /** Delete a queued batch and release its paper hold. */
  deleteBatch(id) {
    const nowMs = this.now();
    const deleted = this.store.commit((doc) => {
      this._ensureShape(doc);
      const before = snapshotProduction(doc);
      const result = batches.deleteBatch(doc, id);
      this._append(doc, 'batch.deleted', `${id} deleted and its paper hold released`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      doc.undo = { type: 'batch.deleted', batchId: id, atMs: nowMs, before };
      return result.deleted;
    });
    return { deleted };
  }

  /**
   * One press action: 'start' | 'pause' | 'resume' | 'complete' | 'cancel'.
   * `payload.reason` is only meaningful for cancel.
   */
  transitionBatch(id, action, payload) {
    const nowMs = this.now();
    const result = this.store.commit((doc) => {
      this._ensureShape(doc);
      const before = snapshotProduction(doc);
      const out = batches.transition(doc, id, action, nowMs, payload);
      const stamps = { start: 'started', pause: 'paused', resume: 'resumed', complete: 'completed', cancel: 'cancelled' };
      const label = stamps[action] || action;
      let extra = '';
      if (action === 'cancel' && out.batch.cancelReason) extra = ` (${out.batch.cancelReason})`;
      this._append(doc, 'batch.transition', `${id} ${label} · ${describeBatch(out.batch)}${extra}`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      doc.undo = { type: 'batch.transition', batchId: id, from: out.from, to: out.to, atMs: nowMs, before };
      return out;
    });
    const batch = { ...result.batch, quote: batches.priceStored(result.batch) };
    return { batch, from: result.from, to: result.to };
  }

  /**
   * Undo the most recent undoable production command. The whole production
   * slice (batches, paper holds, next batch number) returns to its exact
   * pre-command values. One level only: the slot is consumed by undo.
   *
   * Refusals:
   *  - nothing recorded             -> NOTHING_TO_UNDO
   *  - created/updated batch no longer queued, or changed again -> UNDO_NOT_POSSIBLE
   *  - undoing a 'start' (queued -> in_progress) -> UNDO_NOT_POSSIBLE (press has run)
   *  - transitioned batch has moved on since -> UNDO_NOT_POSSIBLE
   */
  undo() {
    const nowMs = this.now();
    const look = this.store.snapshot();
    const undo = look.undo;
    if (!undo) throw new AppError('NOTHING_TO_UNDO', 'There is no production change to undo.');
    const done = this.store.commit((doc) => {
      this._ensureShape(doc);
      const u = doc.undo;
      if (!u) throw new AppError('NOTHING_TO_UNDO', 'There is no production change to undo.');
      const current = doc.batches.find((b) => b.id === u.batchId) || null;
      if (u.type === 'batch.created') {
        if (!current) throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} no longer exists.`);
        if (current.status !== 'queued') throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} has already left the queue and can no longer be undone.`);
      } else if (u.type === 'batch.updated') {
        if (!current) throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} no longer exists.`);
        if (current.status !== 'queued') throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} has already left the queue and can no longer be reverted.`);
      } else if (u.type === 'batch.deleted') {
        if (current) throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} already exists again; nothing to restore.`);
        const restored = u.before.batches.find((b) => b.id === u.batchId);
        if (!restored) throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} is missing from the undo record.`);
        if (doc.batches.some((b) => b.enqueueKey === restored.enqueueKey)) {
          throw new AppError('UNDO_NOT_POSSIBLE', `Enqueue key "${restored.enqueueKey}" has been reused by another batch.`);
        }
      } else if (u.type === 'batch.transition') {
        if (!current) throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} no longer exists.`);
        if (current.status !== u.to) throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} has changed again since; undo only reverts the latest press action.`);
        if (u.from === 'queued' && u.to === 'in_progress') {
          throw new AppError('UNDO_NOT_POSSIBLE', 'The press has already started this batch; pause or cancel it instead.');
        }
      } else {
        throw new AppError('UNDO_NOT_POSSIBLE', 'The last change cannot be undone.');
      }
      restoreProduction(doc, u.before);
      this._append(doc, 'batch.undone', `${u.batchId} ${u.type.replace('batch.', '')} undone`, nowMs);
      doc.undo = null;
      doc.updatedAt = new Date(nowMs).toISOString();
      return { batchId: u.batchId, undoneType: u.type };
    });
    const after = this._ensureShape(this.store.snapshot());
    const batch = after.batches.find((b) => b.id === done.batchId);
    return { ...done, batch: batch ? { ...batch, quote: batches.priceStored(batch) } : null };
  }

  // ------------------------------------------------------------------ reads
  /** Full operator view of the desk. Always a deep copy. */
  getState() {
    const doc = this._ensureShape(this.store.snapshot());
    const nowMs = this.now();
    const batchesOut = doc.batches.map((b) => ({ ...b, quote: batches.priceStored(b) }));
    return {
      nextJobNumber: doc.nextJobNumber,
      jobs: doc.jobs,
      tickets: doc.tickets,
      batches: batchesOut,
      stock: doc.stock,
      stockList: PAPER_STOCKS.map((paper) => ({
        paper,
        onHand: doc.stock[paper].onHand,
        reserved: doc.stock[paper].reserved,
        available: doc.stock[paper].onHand - doc.stock[paper].reserved,
      })),
      appointments: doc.appointments,
      history: doc.history,
      undo: doc.undo ? { type: doc.undo.type, batchId: doc.undo.batchId, atMs: doc.undo.atMs } : null,
      updatedAt: doc.updatedAt,
      now: nowMs,
    };
  }

  getJob(id) {
    const job = this.store.snapshot().jobs.find((j) => j.id === id);
    if (!job) throw new AppError('UNKNOWN_JOB', `No print job with id "${String(id)}".`);
    return job;
  }

  getBatch(id) {
    const doc = this.store.snapshot();
    const batch = doc.batches.find((b) => b.id === id);
    if (!batch) throw new AppError('UNKNOWN_BATCH', `No print batch with id "${String(id)}".`);
    return { ...batch, quote: batches.priceStored(batch) };
  }
}

function describeBatch(batch) {
  return `${batch.templateName} ×${batch.quantity} on ${batch.paper}${batch.rush ? ' (rush)' : ''}`;
}

function createDesk(options) {
  return new Desk(options);
}

module.exports = { Desk, createDesk, dollars };