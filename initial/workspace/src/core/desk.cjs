'use strict';

/**
 * Desk - the composition root of the Gable & Grid core.
 *
 * One Desk owns one JsonStore. Every command validates its input, applies the
 * change to a draft document inside a single atomic commit, and appends a
 * human-readable ledger entry. Timestamps come only from the injected clock.
 */
const { AppError } = require('./errors.cjs');
const { JsonStore } = require('./store.cjs');
const { formatLocal } = require('./time.cjs');
const ledger = require('./ledger.cjs');

function dollars(cents) {
  return `$${(cents / 100).toFixed(2)}`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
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
    const event = this.store.commit((doc) => {
      const result = ledger.createJob(doc, input, nowMs);
      if (result.created) {
        const j = result.job;
        this._append(doc, 'job.created', `${j.id} ${j.customer} — ${j.templateName} ×${j.quantity}, ${dollars(j.price.totalCents)}`, nowMs);
      }
      doc.updatedAt = new Date(nowMs).toISOString();
      return result;
    });
    return event;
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

  // ------------------------------------------------------------------ reads
  /** Full operator view of the desk. Always a deep copy. */
  getState() {
    const doc = this.store.snapshot();
    return {
      nextJobNumber: doc.nextJobNumber,
      jobs: doc.jobs,
      tickets: doc.tickets,
      batches: doc.batches,
      stock: doc.stock,
      history: doc.history,
      updatedAt: doc.updatedAt,
    };
  }

  getJob(id) {
    const job = this.store.snapshot().jobs.find((j) => j.id === id);
    if (!job) throw new AppError('UNKNOWN_JOB', `No print job with id "${String(id)}".`);
    return job;
  }
}

function createDesk(options) {
  return new Desk(options);
}

module.exports = { Desk, createDesk, dollars };
