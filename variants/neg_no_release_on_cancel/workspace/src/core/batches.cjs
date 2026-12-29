'use strict';

/**
 * Production scheduling: print batches, the press state machine, the paper
 * ledger and undo. Functions either read state or work on a draft document
 * supplied by the Desk's single atomic commit.
 *
 * Status graph (all other transitions are illegal):
 *   queued      -> in_progress | cancelled
 *   in_progress -> paused | completed | cancelled
 *   paused      -> in_progress | cancelled
 *   completed   -> (terminal)
 *   cancelled   -> (terminal)
 */
const { AppError } = require('./errors.cjs');
const { PAPER_STOCKS, getTemplate } = require('./catalog.cjs');
const { formatLocal } = require('./time.cjs');
const { quoteBatch, rushWindowAt, buildCalendar } = require('./pricing.cjs');

const STATUSES = Object.freeze(['queued', 'in_progress', 'paused', 'completed', 'cancelled']);
const HOLDING_STATUSES = Object.freeze(['queued', 'in_progress', 'paused']);
const ALLOWED = Object.freeze({
  queued: Object.freeze(['in_progress', 'cancelled']),
  in_progress: Object.freeze(['paused', 'completed', 'cancelled']),
  paused: Object.freeze(['in_progress', 'cancelled']),
  completed: Object.freeze([]),
  cancelled: Object.freeze([]),
});
const ACTION_TARGET = Object.freeze({
  start: 'in_progress',
  pause: 'paused',
  resume: 'in_progress',
  complete: 'completed',
  cancel: 'cancelled',
});
const ACTION_FROM = Object.freeze({
  start: Object.freeze(['queued']),
  pause: Object.freeze(['in_progress']),
  resume: Object.freeze(['paused']),
  complete: Object.freeze(['in_progress']),
  cancel: Object.freeze(['queued', 'in_progress', 'paused']),
});
const DEFAULT_RUN_MINUTES = 120;
const MAX_RUN_MINUTES = 480;
const UNDOABLE_TYPES = Object.freeze(['batch.created', 'batch.updated', 'batch.deleted', 'batch.transition']);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function normalizeKey(value, field) {
  const name = field || 'enqueueKey';
  if (typeof value !== 'string') throw new AppError('VALIDATION', `${name} is required.`);
  const key = value.trim();
  if (key === '' || key.length > 80) throw new AppError('VALIDATION', `${name} must be 1-80 characters.`);
  return key;
}

function stockEntry(doc, paper) {
  if (!doc.stock[paper]) doc.stock[paper] = { onHand: 0, reserved: 0 };
  const entry = doc.stock[paper];
  if (!Number.isFinite(entry.onHand)) entry.onHand = 0;
  if (!Number.isFinite(entry.reserved)) entry.reserved = 0;
  return entry;
}

function isHolding(status) {
  return HOLDING_STATUSES.includes(status);
}

function reserve(doc, paper, sheets) {
  const entry = stockEntry(doc, paper);
  const available = entry.onHand - entry.reserved;
  if (available < sheets) {
    throw new AppError('INSUFFICIENT_STOCK', `Not enough ${paper} stock: ${sheets} sheets needed, ${available} available.`, { paper, needed: sheets, available });
  }
  entry.reserved += sheets;
}

function release(doc, paper, sheets) {
  const entry = stockEntry(doc, paper);
  entry.reserved = Math.max(0, Math.floor(entry.reserved - sheets));
}

/**
 * Work elapsed on a batch as of `atMs`, in milliseconds.
 * Time on the press between a start/resume and the next pause/completion is
 * work and is never lost; time spent paused is not work. Accrued work can
 * exceed the booked run time if the press overruns — it is capped only by the
 * time actually spent on the press (floored at zero if the clock went back).
 */
function workElapsed(batch, atMs) {
  const running = batch.work.startedAtMs !== null;
  const open = running ? Math.max(0, atMs - batch.work.startedAtMs) : 0;
  return Math.max(0, batch.work.accumulatedMs + open);
}

function appointmentOf(doc, input, receivedAt) {
  const appt = input && input.appointment;
  if (!appt) return { startAt: receivedAt, runMinutes: DEFAULT_RUN_MINUTES };
  if (!Number.isFinite(appt.startAt)) throw new AppError('VALIDATION', 'appointment.startAt must be epoch milliseconds.');
  const minutes = appt.runMinutes === undefined ? DEFAULT_RUN_MINUTES : appt.runMinutes;
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > MAX_RUN_MINUTES) {
    throw new AppError('VALIDATION', `appointment.runMinutes must be a whole number from 5 to ${MAX_RUN_MINUTES}.`);
  }
  return { startAt: appt.startAt, runMinutes: minutes };
}

function priceInputOf(input) {
  return {
    templateId: input.templateId,
    quantity: input.quantity,
    paper: input.paper === undefined ? PAPER_STOCKS[0] : input.paper,
    rush: input.rush === undefined ? false : input.rush,
  };
}

/** Quote a prospective batch as it would be received at `nowMs`. */
function quoteFor(doc, nowMs, input) {
  return quoteBatch(priceInputOf(input || {}), { receivedAt: nowMs });
}

function createBatch(doc, input, nowMs) {
  input = input || {};
  const priceInput = priceInputOf(input);
  const quote = quoteBatch(priceInput, { receivedAt: nowMs });
  const enqueueKey = normalizeKey(input.enqueueKey);
  const existing = doc.batches.find((b) => b.enqueueKey === enqueueKey);
  if (existing) {
    const same = existing.templateId === quote.templateId && existing.quantity === quote.quantity
      && existing.paper === quote.paper && existing.rush === quote.rush;
    if (!same) {
      throw new AppError('IDEMPOTENCY_CONFLICT', `Enqueue key "${enqueueKey}" is already used by ${existing.id} for a different batch request.`, { batchId: existing.id });
    }
    return { batch: clone(existing), created: false, replayed: true };
  }
  const appointment = appointmentOf(doc, input, nowMs);
  reserve(doc, quote.paper, quote.sheets);
  const number = doc.nextBatchNumber;
  doc.nextBatchNumber = number + 1;
  const stamp = formatLocal(nowMs);
  const batch = {
    id: `B-${100 + number}`,
    batchNumber: number,
    enqueueKey,
    templateId: quote.templateId,
    templateName: quote.templateName,
    quantity: quote.quantity,
    paper: quote.paper,
    rush: quote.rush,
    receivedAt: quote.receivedAt,
    receivedAtText: quote.receivedAtText,
    calendar: buildCalendar(nowMs),
    sheets: quote.sheets,
    status: 'queued',
    createdAtMs: nowMs,
    createdAt: stamp,
    updatedAtMs: nowMs,
    updatedAt: stamp,
    revision: 1,
    completedAtMs: null,
    completedAt: null,
    cancelledAtMs: null,
    cancelledAt: null,
    cancelReason: null,
    appointment,
    work: { accumulatedMs: 0, startedAtMs: null },
    breaks: [],
    revisionLog: [{ revision: 1, status: 'queued', action: 'create', atMs: nowMs, at: stamp }],
  };
  doc.batches.push(batch);
  return { batch: clone(batch), created: true, replayed: false };
}

/** Immutable quote inputs of a stored batch, for re-pricing at receipt time. */
function quoteInputOf(batch) {
  return { templateId: batch.templateId, quantity: batch.quantity, paper: batch.paper, rush: batch.rush };
}

/** Re-price a stored batch exactly as it was quoted when received. */
function priceStored(batch) {
  return quoteBatch(quoteInputOf(batch), { receivedAt: batch.receivedAt, calendar: batch.calendar });
}

function describe(batch) {
  return `${batch.id} ${batch.templateName} ×${batch.quantity} on ${batch.paper}`;
}

/**
 * Validate and apply one press action on a draft document. Returns the updated
 * batch (a copy) and the previous status. `payload.reason` may accompany cancel.
 */
function transition(doc, id, action, nowMs, payload) {
  payload = payload || {};
  const target = ACTION_TARGET[action];
  if (!target) throw new AppError('VALIDATION', `Unknown press action "${String(action)}". Use start, pause, resume, complete or cancel.`);
  const index = doc.batches.findIndex((b) => b.id === id);
  if (index < 0) throw new AppError('UNKNOWN_BATCH', `No print batch with id "${String(id)}".`);
  const batch = doc.batches[index];
  if (!ACTION_FROM[action].includes(batch.status) || !ALLOWED[batch.status].includes(target)) {
    throw new AppError('ILLEGAL_TRANSITION', `${batch.id} cannot ${action} while it is ${batch.status}.`, { from: batch.status, action, to: target });
  }
  const from = batch.status;
  if (action === 'start') {
    const busy = doc.batches.find((b) => b.id !== batch.id && (b.status === 'in_progress' || b.status === 'paused'));
    if (busy) {
      throw new AppError('ILLEGAL_TRANSITION', `The press is occupied by ${busy.id}; finish or cancel it before starting ${batch.id}.`, { from, action, to: target, occupant: busy.id });
    }
    batch.work.startedAtMs = nowMs;
  } else if (action === 'resume') {
    batch.work.startedAtMs = nowMs;
    batch.breaks[batch.breaks.length - 1].toMs = nowMs;
  } else if (action === 'pause') {
    batch.work.accumulatedMs = workElapsed(batch, nowMs);
    batch.work.startedAtMs = null;
    batch.breaks.push({ atMs: nowMs, at: formatLocal(nowMs) });
  } else if (action === 'complete') {
    batch.work.accumulatedMs = workElapsed(batch, nowMs);
    batch.work.startedAtMs = null;
    batch.completedAtMs = nowMs;
    batch.completedAt = formatLocal(nowMs);
  } else if (action === 'cancel') {
    batch.work.accumulatedMs = workElapsed(batch, nowMs);
    batch.work.startedAtMs = null;
    batch.cancelledAtMs = nowMs;
    batch.cancelledAt = formatLocal(nowMs);
    let reason = payload.reason;
    if (reason !== undefined && reason !== null) {
      if (typeof reason !== 'string') throw new AppError('VALIDATION', 'Cancellation reason must be text.');
      reason = reason.trim();
      if (reason.length > 200) throw new AppError('VALIDATION', 'Cancellation reason must be at most 200 characters.');
      batch.cancelReason = reason === '' ? null : reason;
    }
  }
  batch.status = target;
  batch.updatedAtMs = nowMs;
  batch.updatedAt = formatLocal(nowMs);
  batch.revision += 1;
  batch.revisionLog.push({ revision: batch.revision, status: target, action, atMs: nowMs, at: batch.updatedAt });
  return { batch: clone(batch), from, to: target };
}

/** Structural edit of a queued batch. Releases its hold and reserves for the new request. */
function updateBatch(doc, id, patch, nowMs) {
  patch = patch || {};
  const index = doc.batches.findIndex((b) => b.id === id);
  if (index < 0) throw new AppError('UNKNOWN_BATCH', `No print batch with id "${String(id)}".`);
  const batch = doc.batches[index];
  if (batch.status !== 'queued') {
    throw new AppError('ILLEGAL_TRANSITION', `${batch.id} can only be edited while queued (it is ${batch.status}).`, { from: batch.status, action: 'edit' });
  }
  const next = {
    templateId: patch.templateId === undefined ? batch.templateId : patch.templateId,
    quantity: patch.quantity === undefined ? batch.quantity : patch.quantity,
    paper: patch.paper === undefined ? batch.paper : patch.paper,
    rush: patch.rush === undefined ? batch.rush : patch.rush,
  };
  const enqueueKey = patch.enqueueKey === undefined ? batch.enqueueKey : normalizeKey(patch.enqueueKey);
  if (enqueueKey !== batch.enqueueKey && doc.batches.some((b) => b.id !== batch.id && b.enqueueKey === enqueueKey)) {
    throw new AppError('IDEMPOTENCY_CONFLICT', `Enqueue key "${enqueueKey}" is already used by another batch.`, { batchId: id });
  }
  const template = getTemplate(next.templateId);
  if (!template) throw new AppError('UNKNOWN_TEMPLATE', `No print template with id "${String(next.templateId)}".`);
  if (!Number.isInteger(next.quantity) || next.quantity < 1 || next.quantity > template.maxQty) {
    throw new AppError('VALIDATION', `Quantity for ${template.name} must be a whole number from 1 to ${template.maxQty}.`);
  }
  if (!PAPER_STOCKS.includes(next.paper)) throw new AppError('VALIDATION', `Paper must be one of: ${PAPER_STOCKS.join(', ')}.`);
  if (typeof next.rush !== 'boolean') throw new AppError('VALIDATION', 'rush must be true or false.');
  const appointment = patch.appointment === undefined
    ? batch.appointment
    : appointmentOf(doc, { appointment: patch.appointment }, batch.receivedAt);
  const sheets = next.quantity * template.sheetsPerBatch;
  // The draft is discarded if anything throws, so a failed edit cannot leak a hold.
  release(doc, batch.paper, batch.sheets);
  reserve(doc, next.paper, sheets);
  const stamp = formatLocal(nowMs);
  batch.templateId = template.id;
  batch.templateName = template.name;
  batch.quantity = next.quantity;
  batch.paper = next.paper;
  batch.rush = next.rush;
  batch.sheets = sheets;
  batch.enqueueKey = enqueueKey;
  batch.appointment = appointment;
  batch.updatedAtMs = nowMs;
  batch.updatedAt = stamp;
  batch.revision += 1;
  batch.revisionLog.push({ revision: batch.revision, status: batch.status, action: 'edit', atMs: nowMs, at: stamp });
  return { batch: clone(batch) };
}

/** Delete a queued batch and release its hold. */
function deleteBatch(doc, id) {
  const index = doc.batches.findIndex((b) => b.id === id);
  if (index < 0) throw new AppError('UNKNOWN_BATCH', `No print batch with id "${String(id)}".`);
  const batch = doc.batches[index];
  if (batch.status !== 'queued') {
    throw new AppError('ILLEGAL_TRANSITION', `${batch.id} can only be deleted while queued (it is ${batch.status}).`, { from: batch.status, action: 'delete' });
  }
  release(doc, batch.paper, batch.sheets);
  doc.batches.splice(index, 1);
  return { deleted: clone(batch) };
}

/** Put a previously deleted batch back, subject to stock and enqueue-key rules. */
function restoreBatch(doc, batch) {
  if (doc.batches.some((b) => b.id === batch.id || b.enqueueKey === batch.enqueueKey)) {
    throw new AppError('UNDO_NOT_POSSIBLE', `${batch.id} cannot be restored: its id or enqueue key is in use.`);
  }
  reserve(doc, batch.paper, batch.sheets);
  doc.batches.push(clone(batch));
}

module.exports = {
  STATUSES,
  ALLOWED,
  ACTION_TARGET,
  ACTION_FROM,
  HOLDING_STATUSES,
  DEFAULT_RUN_MINUTES,
  MAX_RUN_MINUTES,
  UNDOABLE_TYPES,
  clone,
  normalizeKey,
  isHolding,
  reserve,
  release,
  quoteFor,
  quoteInputOf,
  priceStored,
  createBatch,
  workElapsed,
  transition,
  updateBatch,
  deleteBatch,
  restoreBatch,
  describe,
};
