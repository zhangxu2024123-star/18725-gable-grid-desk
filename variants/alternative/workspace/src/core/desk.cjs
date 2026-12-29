'use strict';

/**
 * Desk - composition root (alternative implementation).
 * Production commands delegate to src/core/scheduling.cjs; every mutation is
 * one JsonStore.commit and leaves a one-slot undo journal in doc.undo.
 */
const { AppError } = require('./errors.cjs');
const { JsonStore } = require('./store.cjs');
const { PAPER_STOCKS } = require('./catalog.cjs');
const { formatLocal } = require('./time.cjs');
const ledger = require('./ledger.cjs');
const sched = require('./scheduling.cjs');

function dollars(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

class Desk {
  constructor(options) {
    options = options || {};
    this.clock = typeof options.clock === 'function' ? options.clock : () => Date.now();
    this.store = options.store || new JsonStore(options.file, { clock: this.clock });
    this._normalize(this.store.data);
  }

  _normalize(doc) {
    if (!doc.appointments || typeof doc.appointments !== 'object' || Array.isArray(doc.appointments)) doc.appointments = {};
    if (!Number.isInteger(doc.nextBatchNumber) || doc.nextBatchNumber < 1) doc.nextBatchNumber = 1;
    if (typeof doc.undo === 'undefined') doc.undo = null;
    if (!doc.stock || typeof doc.stock !== 'object') doc.stock = {};
    PAPER_STOCKS.forEach((p) => {
      const row = doc.stock[p];
      if (!row || typeof row !== 'object') doc.stock[p] = { onHand: 0, reserved: 0 };
      else {
        if (!Number.isFinite(row.onHand)) row.onHand = 0;
        if (!Number.isFinite(row.reserved)) row.reserved = 0;
      }
    });
    return doc;
  }

  now() {
    return this.clock();
  }

  _log(doc, type, summary, nowMs) {
    doc.history.push({ seq: doc.history.length + 1, type, at: formatLocal(nowMs), atMs: nowMs, summary });
  }

  _journal(doc) {
    const reserved = {};
    PAPER_STOCKS.forEach((p) => { reserved[p] = (doc.stock[p] && doc.stock[p].reserved) || 0; });
    return { batches: sched.deepCopy(doc.batches), reserved, nextBatchNumber: doc.nextBatchNumber };
  }

  _restore(doc, snap) {
    doc.batches = sched.deepCopy(snap.batches);
    PAPER_STOCKS.forEach((p) => {
      sched.stockRow(doc, p);
      doc.stock[p].reserved = (snap.reserved && snap.reserved[p]) || 0;
    });
    doc.nextBatchNumber = snap.nextBatchNumber;
  }

  // legacy ledger ------------------------------------------------------------
  createJob(input) {
    const nowMs = this.now();
    return this.store.commit((doc) => {
      const result = ledger.createJob(doc, input, nowMs);
      if (result.created) {
        const j = result.job;
        this._log(doc, 'job.created', `${j.id} ${j.customer} — ${j.templateName} ×${j.quantity}, ${dollars(j.price.totalCents)}`, nowMs);
        doc.updatedAt = new Date(nowMs).toISOString();
      }
      return result;
    });
  }

  cancelJob(id, reason) {
    const nowMs = this.now();
    const job = this.store.commit((doc) => {
      const updated = ledger.cancelJob(doc, id, reason, nowMs);
      this._log(doc, 'job.cancelled', `${updated.id} withdrawn${updated.cancelReason ? ` (${updated.cancelReason})` : ''}`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      return updated;
    });
    return { job };
  }

  addTicket(input) {
    const nowMs = this.now();
    const ticket = this.store.commit((doc) => {
      const created = ledger.addTicket(doc, input, nowMs);
      this._log(doc, 'ticket.created', `${created.id} ${created.kind}${created.jobId ? ` on ${created.jobId}` : ''}: ${created.text.slice(0, 60)}`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      return created;
    });
    return { ticket };
  }

  resolveTicket(id) {
    const nowMs = this.now();
    const ticket = this.store.commit((doc) => {
      const resolved = ledger.resolveTicket(doc, id, nowMs);
      this._log(doc, 'ticket.resolved', `${resolved.id} resolved`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      return resolved;
    });
    return { ticket };
  }

  // production ----------------------------------------------------------------
  setStock(paper, onHand) {
    if (!PAPER_STOCKS.includes(paper)) throw new AppError('VALIDATION', `Paper must be one of: ${PAPER_STOCKS.join(', ')}.`);
    if (!Number.isInteger(onHand) || onHand < 0) throw new AppError('VALIDATION', 'onHand must be a whole number of sheets, zero or more.');
    const nowMs = this.now();
    return this.store.commit((doc) => {
      this._normalize(doc);
      const row = doc.stock[paper];
      const previous = row.onHand;
      row.onHand = onHand;
      this._log(doc, 'stock.adjusted', `${paper} on hand ${previous} → ${onHand} sheets`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      return { paper, onHand, reserved: row.reserved, available: row.onHand - row.reserved };
    });
  }

  quoteBatch(input) {
    return sched.quote(input || {}, { receivedAt: this.now() });
  }

  createBatch(input) {
    const nowMs = this.now();
    let replay = null;
    const result = this.store.commit((doc) => {
      this._normalize(doc);
      const before = this._journal(doc);
      const made = sched.createBatch(doc, input, nowMs);
      if (!made.created) {
        replay = made;
        return made;
      }
      const quote = sched.reprice(made.batch);
      this._log(doc, 'batch.created', `${made.batch.id} queued · ${made.batch.templateName} ×${made.batch.quantity} on ${made.batch.paper}${made.batch.rush ? ' (rush)' : ''} · ${dollars(quote.totalCents)}`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      doc.undo = { type: 'batch.created', batchId: made.batch.id, atMs: nowMs, before };
      return made;
    });
    if (replay) return { batch: { ...replay.batch, quote: sched.reprice(replay.batch) }, created: false, replayed: true };
    return { batch: { ...result.batch, quote: sched.reprice(result.batch) }, created: true, replayed: false };
  }

  updateBatch(id, patch) {
    const nowMs = this.now();
    const updated = this.store.commit((doc) => {
      this._normalize(doc);
      const before = this._journal(doc);
      const res = sched.editBatch(doc, id, patch, nowMs);
      this._log(doc, 'batch.updated', `${id} revised to ${res.batch.templateName} ×${res.batch.quantity} on ${res.batch.paper}`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      doc.undo = { type: 'batch.updated', batchId: id, atMs: nowMs, before };
      return res.batch;
    });
    return { batch: { ...updated, quote: sched.reprice(updated) } };
  }

  deleteBatch(id) {
    const nowMs = this.now();
    const deleted = this.store.commit((doc) => {
      this._normalize(doc);
      const before = this._journal(doc);
      const res = sched.removeBatch(doc, id);
      this._log(doc, 'batch.deleted', `${id} deleted and its paper hold released`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      doc.undo = { type: 'batch.deleted', batchId: id, atMs: nowMs, before };
      return res.deleted;
    });
    return { deleted };
  }

  transitionBatch(id, action, payload) {
    const nowMs = this.now();
    const result = this.store.commit((doc) => {
      this._normalize(doc);
      const before = this._journal(doc);
      const out = sched.applyAction(doc, id, action, nowMs, payload);
      const labels = { start: 'started', pause: 'paused', resume: 'resumed', complete: 'completed', cancel: 'cancelled' };
      let extra = '';
      if (action === 'cancel' && out.batch.cancelReason) extra = ` (${out.batch.cancelReason})`;
      this._log(doc, 'batch.transition', `${id} ${labels[action] || action} · ${out.batch.templateName} ×${out.batch.quantity} on ${out.batch.paper}${out.batch.rush ? ' (rush)' : ''}${extra}`, nowMs);
      doc.updatedAt = new Date(nowMs).toISOString();
      doc.undo = { type: 'batch.transition', batchId: id, from: out.from, to: out.to, atMs: nowMs, before };
      return out;
    });
    return { batch: { ...result.batch, quote: sched.reprice(result.batch) }, from: result.from, to: result.to };
  }

  undo() {
    const nowMs = this.now();
    if (!this.store.snapshot().undo) throw new AppError('NOTHING_TO_UNDO', 'There is no production change to undo.');
    const done = this.store.commit((doc) => {
      this._normalize(doc);
      const u = doc.undo;
      if (!u) throw new AppError('NOTHING_TO_UNDO', 'There is no production change to undo.');
      const current = doc.batches.find((b) => b.id === u.batchId) || null;
      if (u.type === 'batch.created' || u.type === 'batch.updated') {
        if (!current) throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} no longer exists.`);
        if (current.status !== 'queued') throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} has already left the queue and can no longer be undone.`);
      } else if (u.type === 'batch.deleted') {
        if (current) throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} already exists again; nothing to restore.`);
      } else if (u.type === 'batch.transition') {
        if (!current) throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} no longer exists.`);
        if (current.status !== u.to) throw new AppError('UNDO_NOT_POSSIBLE', `${u.batchId} has changed again since; undo only reverts the latest press action.`);
        if (u.from === 'queued' && u.to === 'in_progress') throw new AppError('UNDO_NOT_POSSIBLE', 'The press has already started this batch; pause or cancel it instead.');
      } else {
        throw new AppError('UNDO_NOT_POSSIBLE', 'The last change cannot be undone.');
      }
      this._restore(doc, u.before);
      this._log(doc, 'batch.undone', `${u.batchId} ${String(u.type).replace('batch.', '')} undone`, nowMs);
      doc.undo = null;
      doc.updatedAt = new Date(nowMs).toISOString();
      return { batchId: u.batchId, undoneType: u.type };
    });
    const fresh = this._normalize(this.store.snapshot());
    const batch = fresh.batches.find((b) => b.id === done.batchId);
    return { ...done, batch: batch ? { ...batch, quote: sched.reprice(batch) } : null };
  }

  // reads ---------------------------------------------------------------------
  getState() {
    const doc = this._normalize(this.store.snapshot());
    const nowMs = this.now();
    return {
      nextJobNumber: doc.nextJobNumber,
      jobs: doc.jobs,
      tickets: doc.tickets,
      batches: doc.batches.map((b) => ({ ...b, quote: sched.reprice(b) })),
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
    const batch = this.store.snapshot().batches.find((b) => b.id === id);
    if (!batch) throw new AppError('UNKNOWN_BATCH', `No print batch with id "${String(id)}".`);
    return { ...batch, quote: sched.reprice(batch) };
  }
}

function createDesk(options) {
  return new Desk(options);
}

module.exports = { Desk, createDesk, dollars };