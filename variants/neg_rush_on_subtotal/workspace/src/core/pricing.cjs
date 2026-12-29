'use strict';

/**
 * Production pricing for print batches.
 *
 * Pure functions, integer USD cents, explicit half-up rounding. The shop
 * calendar is derived from the received timestamp, written as shop-local wall
 * time and converted to a plain epoch number by time.cjs, so the host
 * timezone never influences a quote. TASK.md §4 is the authoritative contract.
 */
const { AppError } = require('./errors.cjs');
const { PAPER_STOCKS, getTemplate } = require('./catalog.cjs');
const { formatLocal, weekday, dateKey } = require('./time.cjs');

const RULES = Object.freeze({
  rushRateBps: 3500, // 35.00 % of the discounted subtotal, rounded half up
  lateFeeCents: 900, // flat late-desk fee when rush is requested outside a rush window
  discount: Object.freeze({ templateId: 'bookmark', minQuantity: 1000, bps: 500 }), // 5.00 % on the subtotal
  deposit: Object.freeze({ thresholdCents: 50000, standardBps: 1000, highValueBps: 5000 }),
  cutoffHour: 16,
  eveMonthDay: '12-24',
  eveCutoffHour: 14,
  blackoutStartMonthDay: '12-27',
  /// Nationally observed closure days, as month-day strings (shop local).
  closedHolidays: Object.freeze(['01-01', '07-05', '11-11', '12-25', '12-26']),
});

function at(y, mo, d, h, mi) {
  return Date.UTC(y, mo - 1, d, h || 0, mi || 0, 0, 0);
}

function inRange(ms, range) {
  return ms >= range.start && ms < range.end;
}

/**
 * Shop calendar for a batch received at `atMs`: the calendar year of the
 * received timestamp. The winter blackout is Dec 27 of that year through
 * Jan 1 inclusive (i.e. until Jan 2 00:00).
 */
function buildCalendar(atMs) {
  if (!Number.isFinite(atMs)) throw new AppError('VALIDATION', 'A received timestamp is required to build the shop calendar.');
  const y = new Date(atMs).getUTCFullYear();
  return {
    year: y,
    at: atMs,
    atText: formatLocal(atMs),
    closedHolidays: RULES.closedHolidays.map((s) => `${y}-${s}`),
    eveWindow: { start: at(y, 12, 24, 0, 0), end: at(y, 12, 24, RULES.eveCutoffHour, 0) },
    closedWindow: { start: at(y, 12, 27, 0, 0), end: at(y + 1, 1, 2, 0, 0) },
  };
}

/**
 * Classify the rush window at `atMs` against a calendar. Exactly one of:
 *   blackout        Dec 27 00:00 <= t < Jan 2 00:00
 *   holiday_closed  a listed holiday date outside the blackout
 *   weekend         Saturday or Sunday
 *   after_cutoff    business day at/after 16:00 (or at/after 14:00 on Dec 24)
 *   before_cutoff   rush-eligible
 * Precedence follows the list above.
 */
function rushWindowAt(atMs, calendar) {
  if (!calendar || typeof calendar !== 'object') throw new AppError('VALIDATION', 'A shop calendar is required to evaluate rush eligibility.');
  if (!Number.isFinite(atMs)) throw new AppError('VALIDATION', 'A timestamp is required to evaluate rush eligibility.');
  const wd = weekday(atMs);
  const date = dateKey(atMs);
  const hour = new Date(atMs).getUTCHours();
  if (inRange(atMs, calendar.closedWindow)) return { code: 'blackout', eligible: false, date, hour };
  if (calendar.closedHolidays.includes(date)) return { code: 'holiday_closed', eligible: false, date, hour };
  if (wd === 6 || wd === 7) return { code: 'weekend', eligible: false, date, hour };
  const cutoffHour = calendar.eveWindow && inRange(atMs, calendar.eveWindow)
    ? RULES.eveCutoffHour
    : (date.endsWith('-12-24') ? RULES.eveCutoffHour : RULES.cutoffHour);
  const cutoff = hour >= cutoffHour;
  return { code: cutoff ? 'after_cutoff' : 'before_cutoff', eligible: !cutoff, date, hour };
}

/** bps percent of a non-negative integer cent amount, rounded half up. */
function pctHalfUp(cents, bps) {
  if (!Number.isInteger(cents) || cents < 0 || !Number.isInteger(bps) || bps < 0) {
    throw new AppError('VALIDATION', 'Percentage operands must be non-negative integers.');
  }
  return Math.floor((cents * bps + 5000) / 10000);
}

/**
 * quoteBatch({ templateId, quantity, paper?, rush? }, { receivedAt, calendar? })
 * Complete price breakdown for a batch received at `receivedAt` (epoch ms).
 */
function quoteBatch(input, options) {
  input = input || {};
  options = options || {};
  const calendar = options.calendar || buildCalendar(options.receivedAt);
  const receivedAt = Number.isFinite(options.receivedAt) ? options.receivedAt : calendar.at;
  if (!Number.isFinite(receivedAt)) throw new AppError('VALIDATION', 'receivedAt must be epoch milliseconds.');

  const template = getTemplate(input.templateId);
  if (!template) throw new AppError('UNKNOWN_TEMPLATE', `No print template with id "${String(input.templateId)}".`);
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > template.maxQty) {
    throw new AppError('VALIDATION', `Quantity for ${template.name} must be a whole number from 1 to ${template.maxQty}.`);
  }
  const paper = input.paper === undefined ? PAPER_STOCKS[0] : input.paper;
  if (!PAPER_STOCKS.includes(paper)) throw new AppError('VALIDATION', `Paper must be one of: ${PAPER_STOCKS.join(', ')}.`);
  if (input.rush !== undefined && typeof input.rush !== 'boolean') throw new AppError('VALIDATION', 'rush must be true or false.');
  const rush = input.rush === true;

  // 1. Base sheet set-up plus the unit price of the applicable tier.
  let tier = template.tiers[0];
  for (const candidate of template.tiers) if (input.quantity >= candidate.minQty) tier = candidate;
  const printsCents = tier.unitCents * input.quantity;
  const subtotalCents = template.baseSheetCents + printsCents;

  // 2. Volume discount: bookmark only, from 1,000 copies, 5% of the subtotal.
  const volumeDiscountCents = template.id === RULES.discount.templateId && input.quantity >= RULES.discount.minQuantity
    ? pctHalfUp(subtotalCents, RULES.discount.bps) : 0;
  const afterDiscountCents = subtotalCents - volumeDiscountCents;

  // 3. Rush fee: 35% of the discounted subtotal in a rush window, else flat late fee.
  const window = rushWindowAt(receivedAt, calendar);
  const rushCents = window.eligible ? pctHalfUp(subtotalCents, RULES.rushRateBps) : RULES.lateFeeCents;
  const rushFeeCents = rush ? rushCents : 0;
  const totalCents = afterDiscountCents + rushFeeCents;

  // 4. Deposit: 50% above $500.00 total, otherwise 10%. Strictly greater.
  const depositMode = totalCents > RULES.deposit.thresholdCents ? 'high_value' : 'standard';
  const depositRateBps = depositMode === 'high_value' ? RULES.deposit.highValueBps : RULES.deposit.standardBps;
  const depositCents = pctHalfUp(totalCents, depositRateBps);
  const balanceCents = totalCents - depositCents;

  return {
    templateId: template.id,
    templateName: template.name,
    quantity: input.quantity,
    paper,
    rush,
    receivedAt,
    receivedAtText: formatLocal(receivedAt),
    calendarYear: calendar.year,
    baseSheetCents: template.baseSheetCents,
    sheetsPerBatch: template.sheetsPerBatch,
    tierMinQty: tier.minQty,
    unitCents: tier.unitCents,
    printsCents,
    subtotalCents,
    discountApplies: volumeDiscountCents > 0,
    discountBps: volumeDiscountCents > 0 ? RULES.discount.bps : 0,
    volumeDiscountCents,
    afterDiscountCents,
    rushWindow: { code: window.code, eligible: window.eligible },
    rushApplies: rush && window.eligible,
    rushRule: window.eligible ? 'before_cutoff_percent' : 'late_fee_flat',
    rushRateBps: RULES.rushRateBps,
    rushCents,
    rushFeeCents,
    totalCents,
    depositMode,
    depositRateBps,
    depositCents,
    balanceCents,
    sheets: input.quantity * template.sheetsPerBatch,
  };
}

module.exports = { RULES, rushWindowAt, buildCalendar, pctHalfUp, quoteBatch };
