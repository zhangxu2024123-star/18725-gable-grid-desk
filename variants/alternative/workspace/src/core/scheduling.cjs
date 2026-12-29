'use strict';

/**
 * Alternative implementation of the production scheduling rules.
 * Different structure from the reference: one functional module, BigInt
 * percentage arithmetic, explicit switch transitions and a snapshot-based
 * undo journal stored by the Desk.
 */
const { AppError } = require('./errors.cjs');
const { PAPER_STOCKS, getTemplate } = require('./catalog.cjs');
const { formatLocal } = require('./time.cjs');

const holidayKeys = ['01-01', '07-05', '11-11', '12-25', '12-26'];
const RUSH_BPS = 3500;
const LATE_FEE = 900;
const HIGH_VALUE_THRESHOLD = 50000;

function deepCopy(v) {
  return JSON.parse(JSON.stringify(v));
}

function halfUpPercent(amount, bps) {
  if (!Number.isInteger(amount) || amount < 0) throw new AppError('VALIDATION', 'Percentage base must be a non-negative integer.');
  return Number((BigInt(amount) * BigInt(bps) + 5000n) / 10000n);
}

function calendarFor(receivedAt) {
  const y = new Date(receivedAt).getUTCFullYear();
  const stamp = (yy, mo, d, h) => Date.UTC(yy, mo - 1, d, h || 0, 0, 0, 0);
  return {
    year: y,
    at: receivedAt,
    atText: formatLocal(receivedAt),
    closedHolidays: holidayKeys.map((k) => `${y}-${k}`),
    eveWindow: { start: stamp(y, 12, 24, 0), end: stamp(y, 12, 24, 14) },
    closedWindow: { start: stamp(y, 12, 27, 0), end: stamp(y + 1, 1, 2, 0) },
  };
}

function classifyWindow(atMs, cal) {
  const date = formatLocal(atMs).slice(0, 10);
  const hour = new Date(atMs).getUTCHours();
  const dow = new Date(atMs).getUTCDay();
  let code;
  if (atMs >= cal.closedWindow.start && atMs < cal.closedWindow.end) code = 'blackout';
  else if (cal.closedHolidays.includes(date)) code = 'holiday_closed';
  else if (dow === 0 || dow === 6) code = 'weekend';
  else {
    const cut = date.endsWith('-12-24') ? 14 : 16;
    code = hour < cut ? 'before_cutoff' : 'after_cutoff';
  }
  return { code, eligible: code === 'before_cutoff', date, hour };
}

function quote(input, options) {
  input = input || {};
  options = options || {};
  const receivedAt = Number.isFinite(options.receivedAt) ? options.receivedAt : (options.calendar && options.calendar.at);
  if (!Number.isFinite(receivedAt)) throw new AppError('VALIDATION', 'receivedAt must be epoch milliseconds.');
  const cal = options.calendar || calendarFor(receivedAt);
  const template = getTemplate(input.templateId);
  if (!template) throw new AppError('UNKNOWN_TEMPLATE', `No print template with id "${String(input.templateId)}".`);
  const quantity = input.quantity;
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > template.maxQty) {
    throw new AppError('VALIDATION', `Quantity for ${template.name} must be a whole number from 1 to ${template.maxQty}.`);
  }
  const paper = input.paper === undefined ? PAPER_STOCKS[0] : input.paper;
  if (!PAPER_STOCKS.includes(paper)) throw new AppError('VALIDATION', `Paper must be one of: ${PAPER_STOCKS.join(', ')}.`);
  if (input.rush !== undefined && typeof input.rush !== 'boolean') throw new AppError('VALIDATION', 'rush must be true or false.');
  const rush = input.rush === true;

  let tier = template.tiers[0];
  template.tiers.forEach((t) => { if (quantity >= t.minQty) tier = t; });
  const printsCents = tier.unitCents * quantity;
  const subtotalCents = template.baseSheetCents + printsCents;
  const volumeDiscountCents = (template.id === 'bookmark' && quantity >= 1000) ? halfUpPercent(subtotalCents, 500) : 0;
  const afterDiscountCents = subtotalCents - volumeDiscountCents;
  const win = classifyWindow(receivedAt, cal);
  const rushCents = win.eligible ? halfUpPercent(afterDiscountCents, RUSH_BPS) : LATE_FEE;
  const rushFeeCents = rush ? rushCents : 0;
  const totalCents = afterDiscountCents + rushFeeCents;
  const high = totalCents > HIGH_VALUE_THRESHOLD;
  const depositRateBps = high ? 5000 : 1000;
  const depositCents = halfUpPercent(totalCents, depositRateBps);
  return {
    templateId: template.id,
    templateName: template.name,
    quantity,
    paper,
    rush,
    receivedAt,
    receivedAtText: formatLocal(receivedAt),
    calendarYear: cal.year,
    baseSheetCents: template.baseSheetCents,
    sheetsPerBatch: template.sheetsPerBatch,
    tierMinQty: tier.minQty,
    unitCents: tier.unitCents,
    printsCents,
    subtotalCents,
    discountApplies: volumeDiscountCents > 0,
    discountBps: volumeDiscountCents > 0 ? 500 : 0,
    volumeDiscountCents,
    afterDiscountCents,
    rushWindow: { code: win.code, eligible: win.eligible },
    rushApplies: rush && win.eligible,
    rushRule: win.eligible ? 'before_cutoff_percent' : 'late_fee_flat',
    rushRateBps: RUSH_BPS,
    rushCents,
    rushFeeCents,
    totalCents,
    depositMode: high ? 'high_value' : 'standard',
    depositRateBps,
    depositCents,
    balanceCents: totalCents - depositCents,
    sheets: quantity * template.sheetsPerBatch,
  };
}

const STATUS_FLOW = {
  queued: { start: 'in_progress', cancel: 'cancelled' },
  in_progress: { pause: 'paused', complete: 'completed', cancel: 'cancelled' },
  paused: { resume: 'in_progress', cancel: 'cancelled' },
  completed: {},
  cancelled: {},
};

function stockRow(doc, paper) {
  if (!doc.stock[paper]) doc.stock[paper] = { onHand: 0, reserved: 0 };
  return doc.stock[paper];
}

function takeHold(doc, paper, sheets) {
  const row = stockRow(doc, paper);
  const available = row.onHand - row.reserved;
  if (available < sheets) {
    throw new AppError('INSUFFICIENT_STOCK', `Not enough ${paper} stock: ${sheets} sheets needed, ${available} available.`, { paper, needed: sheets, available });
  }
  row.reserved += sheets;
}

function dropHold(doc, paper, sheets) {
  const row = stockRow(doc, paper);
  row.reserved = Math.max(0, row.reserved - sheets);
}

function checkKey(value) {
  if (typeof value !== 'string') throw new AppError('VALIDATION', 'enqueueKey is required.');
  const k = value.trim();
  if (!k || k.length > 80) throw new AppError('VALIDATION', 'enqueueKey must be 1-80 characters.');
  return k;
}

function readAppointment(input, fallbackAt) {
  const ap = input && input.appointment;
  if (!ap) return { startAt: fallbackAt, runMinutes: 120 };
  if (!Number.isFinite(ap.startAt)) throw new AppError('VALIDATION', 'appointment.startAt must be epoch milliseconds.');
  const m = ap.runMinutes === undefined ? 120 : ap.runMinutes;
  if (!Number.isInteger(m) || m < 5 || m > 480) throw new AppError('VALIDATION', 'appointment.runMinutes must be a whole number from 5 to 480.');
  return { startAt: ap.startAt, runMinutes: m };
}

function createBatch(doc, input, nowMs) {
  input = input || {};
  const paper = input.paper === undefined ? PAPER_STOCKS[0] : input.paper;
  const rush = input.rush === undefined ? false : input.rush;
  const q = quote({ templateId: input.templateId, quantity: input.quantity, paper, rush }, { receivedAt: nowMs });
  const key = checkKey(input.enqueueKey);
  const found = doc.batches.find((b) => b.enqueueKey === key);
  if (found) {
    const identical = found.templateId === q.templateId && found.quantity === q.quantity && found.paper === q.paper && found.rush === q.rush;
    if (!identical) throw new AppError('IDEMPOTENCY_CONFLICT', `Enqueue key "${key}" is already used by ${found.id} for a different batch request.`, { batchId: found.id });
    return { batch: deepCopy(found), created: false, replayed: true };
  }
  const appointment = readAppointment(input, nowMs);
  takeHold(doc, q.paper, q.sheets);
  const n = doc.nextBatchNumber;
  doc.nextBatchNumber = n + 1;
  const stamp = formatLocal(nowMs);
  const batch = {
    id: `B-${100 + n}`,
    batchNumber: n,
    enqueueKey: key,
    templateId: q.templateId,
    templateName: q.templateName,
    quantity: q.quantity,
    paper: q.paper,
    rush: q.rush,
    receivedAt: q.receivedAt,
    receivedAtText: q.receivedAtText,
    calendar: calendarFor(nowMs),
    sheets: q.sheets,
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
  return { batch: deepCopy(batch), created: true, replayed: false };
}

function reprice(batch) {
  return quote({ templateId: batch.templateId, quantity: batch.quantity, paper: batch.paper, rush: batch.rush }, { receivedAt: batch.receivedAt, calendar: batch.calendar });
}

function elapsed(batch, atMs) {
  const open = batch.work.startedAtMs === null ? 0 : Math.max(0, atMs - batch.work.startedAtMs);
  return Math.max(0, batch.work.accumulatedMs + open);
}

function applyAction(doc, id, action, nowMs, payload) {
  payload = payload || {};
  const batch = doc.batches.find((b) => b.id === id);
  if (!batch) throw new AppError('UNKNOWN_BATCH', `No print batch with id "${String(id)}".`);
  const flow = STATUS_FLOW[batch.status] || {};
  const target = flow[action];
  if (!target) {
    if (!['start', 'pause', 'resume', 'complete', 'cancel'].includes(action)) {
      throw new AppError('VALIDATION', `Unknown press action "${String(action)}". Use start, pause, resume, complete or cancel.`);
    }
    throw new AppError('ILLEGAL_TRANSITION', `${batch.id} cannot ${action} while it is ${batch.status}.`, { from: batch.status, action, to: null });
  }
  const from = batch.status;
  switch (action) {
    case 'start': {
      const occupant = doc.batches.find((b) => b.id !== batch.id && (b.status === 'in_progress' || b.status === 'paused'));
      if (occupant) throw new AppError('ILLEGAL_TRANSITION', `The press is occupied by ${occupant.id}; finish or cancel it before starting ${batch.id}.`, { from, action, to: target, occupant: occupant.id });
      batch.work.startedAtMs = nowMs;
      break;
    }
    case 'resume':
      batch.work.startedAtMs = nowMs;
      batch.breaks[batch.breaks.length - 1].toMs = nowMs;
      break;
    case 'pause':
      batch.work.accumulatedMs = elapsed(batch, nowMs);
      batch.work.startedAtMs = null;
      batch.breaks.push({ atMs: nowMs, at: formatLocal(nowMs) });
      break;
    case 'complete':
      batch.work.accumulatedMs = elapsed(batch, nowMs);
      batch.work.startedAtMs = null;
      batch.completedAtMs = nowMs;
      batch.completedAt = formatLocal(nowMs);
      break;
    case 'cancel': {
      batch.work.accumulatedMs = elapsed(batch, nowMs);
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
      dropHold(doc, batch.paper, batch.sheets);
      break;
    }
    default:
      break;
  }
  batch.status = target;
  batch.updatedAtMs = nowMs;
  batch.updatedAt = formatLocal(nowMs);
  batch.revision += 1;
  batch.revisionLog.push({ revision: batch.revision, status: target, action, atMs: nowMs, at: batch.updatedAt });
  return { batch: deepCopy(batch), from, to: target };
}

function editBatch(doc, id, patch, nowMs) {
  patch = patch || {};
  const batch = doc.batches.find((b) => b.id === id);
  if (!batch) throw new AppError('UNKNOWN_BATCH', `No print batch with id "${String(id)}".`);
  if (batch.status !== 'queued') throw new AppError('ILLEGAL_TRANSITION', `${batch.id} can only be edited while queued (it is ${batch.status}).`, { from: batch.status, action: 'edit' });
  const nextKey = patch.enqueueKey === undefined ? batch.enqueueKey : checkKey(patch.enqueueKey);
  if (nextKey !== batch.enqueueKey && doc.batches.some((b) => b.id !== batch.id && b.enqueueKey === nextKey)) {
    throw new AppError('IDEMPOTENCY_CONFLICT', `Enqueue key "${nextKey}" is already used by another batch.`, { batchId: id });
  }
  const next = {
    templateId: patch.templateId === undefined ? batch.templateId : patch.templateId,
    quantity: patch.quantity === undefined ? batch.quantity : patch.quantity,
    paper: patch.paper === undefined ? batch.paper : patch.paper,
    rush: patch.rush === undefined ? batch.rush : patch.rush,
  };
  const q = quote(next, { receivedAt: batch.receivedAt });
  const appointment = patch.appointment === undefined ? batch.appointment : readAppointment({ appointment: patch.appointment }, batch.receivedAt);
  const oldHold = { paper: batch.paper, sheets: batch.sheets };
  dropHold(doc, oldHold.paper, oldHold.sheets);
  takeHold(doc, q.paper, q.sheets);
  Object.assign(batch, {
    templateId: q.templateId,
    templateName: q.templateName,
    quantity: q.quantity,
    paper: q.paper,
    rush: q.rush,
    sheets: q.sheets,
    enqueueKey: nextKey,
    appointment,
    updatedAtMs: nowMs,
    updatedAt: formatLocal(nowMs),
  });
  batch.revision += 1;
  batch.revisionLog.push({ revision: batch.revision, status: batch.status, action: 'edit', atMs: nowMs, at: batch.updatedAt });
  return { batch: deepCopy(batch) };
}

function removeBatch(doc, id) {
  const idx = doc.batches.findIndex((b) => b.id === id);
  if (idx < 0) throw new AppError('UNKNOWN_BATCH', `No print batch with id "${String(id)}".`);
  const batch = doc.batches[idx];
  if (batch.status !== 'queued') throw new AppError('ILLEGAL_TRANSITION', `${batch.id} can only be deleted while queued (it is ${batch.status}).`, { from: batch.status, action: 'delete' });
  dropHold(doc, batch.paper, batch.sheets);
  doc.batches.splice(idx, 1);
  return { deleted: deepCopy(batch) };
}

module.exports = {
  RUSH_BPS,
  LATE_FEE,
  halfUpPercent,
  calendarFor,
  classifyWindow,
  quote,
  reprice,
  createBatch,
  applyAction,
  editBatch,
  removeBatch,
  deepCopy,
  stockRow,
};