'use strict';

/**
 * Legacy ledger: print jobs and desk tickets. This is the behaviour the shop
 * has relied on since the first version of the workstation; new production
 * features must keep it exactly as it is.
 */
const { AppError } = require('./errors.cjs');
const { PAPER_STOCKS, getTemplate, priceJob } = require('./catalog.cjs');
const { formatLocal, parseLocal } = require('./time.cjs');

const TICKET_KINDS = Object.freeze(['note', 'proof', 'call']);
const MAX_TEXT = 500;

function requireText(value, field, max) {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AppError('VALIDATION', `${field} is required.`);
  }
  const text = value.trim();
  if (text.length > max) {
    throw new AppError('VALIDATION', `${field} must be at most ${max} characters.`);
  }
  return text;
}

function createJob(draft, input, nowMs) {
  input = input || {};
  const customer = requireText(input.customer, 'Customer', 80);
  const title = requireText(input.title, 'Job title', 80);
  const paper = input.paper === undefined ? PAPER_STOCKS[0] : input.paper;
  if (!PAPER_STOCKS.includes(paper)) {
    throw new AppError('VALIDATION', `Paper must be one of: ${PAPER_STOCKS.join(', ')}.`);
  }
  const due = input.dueDate === undefined || input.dueDate === null || input.dueDate === ''
    ? null : parseLocal(input.dueDate, 'Due date');
  if (due !== null && due < nowMs) {
    throw new AppError('VALIDATION', 'Due date cannot be in the past.');
  }
  const template = getTemplate(input.templateId);
  const price = priceJob({ templateId: input.templateId, quantity: input.quantity === undefined ? 100 : input.quantity });
  const requestKey = input.requestKey === undefined || input.requestKey === null ? null : String(input.requestKey).trim();
  if (requestKey !== null && (requestKey === '' || requestKey.length > 80)) {
    throw new AppError('VALIDATION', 'requestKey must be 1-80 characters when supplied.');
  }
  if (requestKey !== null) {
    const existing = draft.jobs.find((job) => job.requestKey === requestKey);
    if (existing) return { job: JSON.parse(JSON.stringify(existing)), created: false };
  }
  const number = draft.nextJobNumber;
  draft.nextJobNumber += 1;
  const job = {
    id: `J-${1000 + number}`,
    jobNumber: number,
    requestKey,
    customer,
    title,
    templateId: template.id,
    templateName: template.name,
    quantity: price.quantity,
    paper,
    dueDate: due === null ? null : formatLocal(due),
    dueAt: due,
    status: 'open',
    createdAtMs: nowMs,
    createdAt: formatLocal(nowMs),
    cancelledAt: null,
    cancelReason: null,
    price: {
      baseSheetCents: price.baseSheetCents,
      unitCents: price.unitCents,
      tierMinQty: price.tierMinQty,
      totalCents: price.totalCents,
    },
  };
  draft.jobs.push(job);
  return { job: JSON.parse(JSON.stringify(job)), created: true };
}

function cancelJob(draft, id, reason, nowMs) {
  const job = draft.jobs.find((j) => j.id === id);
  if (!job) throw new AppError('UNKNOWN_JOB', `No print job with id "${String(id)}".`);
  if (job.status !== 'open') {
    throw new AppError('ILLEGAL_TRANSITION', `${job.id} is ${job.status} and can no longer be withdrawn from the ledger.`);
  }
  let note = null;
  if (reason !== undefined && reason !== null && String(reason).trim() !== '') {
    note = requireText(String(reason), 'Reason', 200);
  }
  job.status = 'cancelled';
  job.cancelledAt = formatLocal(nowMs);
  job.cancelReason = note;
  return JSON.parse(JSON.stringify(job));
}

function addTicket(draft, input, nowMs) {
  input = input || {};
  const kind = input.kind === undefined ? 'note' : input.kind;
  if (!TICKET_KINDS.includes(kind)) {
    throw new AppError('VALIDATION', `Ticket kind must be one of: ${TICKET_KINDS.join(', ')}.`);
  }
  let job = null;
  if (input.jobId !== undefined && input.jobId !== null && input.jobId !== '') {
    job = draft.jobs.find((j) => j.id === input.jobId);
    if (!job) throw new AppError('UNKNOWN_JOB', `No print job with id "${String(input.jobId)}".`);
  }
  const text = requireText(input.text, 'Ticket text', MAX_TEXT);
  const seq = draft.tickets.length + 1;
  const ticket = {
    id: `T-${String(seq).padStart(4, '0')}`,
    jobId: job ? job.id : null,
    customer: job ? job.customer : null,
    kind,
    text,
    pinned: input.pinned === true,
    resolved: false,
    createdAtMs: nowMs,
    createdAt: formatLocal(nowMs),
    resolvedAt: null,
  };
  draft.tickets.push(ticket);
  return JSON.parse(JSON.stringify(ticket));
}

function resolveTicket(draft, id, nowMs) {
  const ticket = draft.tickets.find((t) => t.id === id);
  if (!ticket) throw new AppError('NOT_FOUND', `No desk ticket with id "${String(id)}".`);
  if (ticket.resolved) {
    throw new AppError('ILLEGAL_TRANSITION', `${ticket.id} is already resolved.`);
  }
  ticket.resolved = true;
  ticket.resolvedAt = formatLocal(nowMs);
  return JSON.parse(JSON.stringify(ticket));
}

module.exports = { TICKET_KINDS, MAX_TEXT, createJob, cancelJob, addTicket, resolveTicket };
