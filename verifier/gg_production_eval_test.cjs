'use strict';

/**
 * Hidden black-box acceptance suite for the Gable & Grid production
 * scheduling feature (order 18725). Loaded by verifier/verify.py into a
 * scratch copy of the candidate workspace as test/gg_production_eval_test.cjs.
 *
 * Every check goes through the public API documented in TASK.md:
 *   - require('../src/core/index.cjs').createDesk
 *   - require('../src/server/server.cjs').startServer
 * No private module is imported and no internal field is assumed beyond the
 * documented state shape.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const core = require(path.join(ROOT, 'src', 'core', 'index.cjs'));
const serverMod = require(path.join(ROOT, 'src', 'server', 'server.cjs'));
const { createDesk } = core;

function tmpStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-eval-'));
  return path.join(dir, 'desk-store.json');
}

function makeDesk(startMs, file) {
  const clock = { now: startMs };
  const desk = createDesk({ file: file || tmpStore(), clock: () => clock.now });
  return { desk, clock };
}

function expectCode(fn, code) {
  let err = null;
  try {
    fn();
  } catch (e) {
    err = e;
  }
  assert.ok(err, `expected AppError ${code} but nothing was thrown`);
  assert.equal(err.code, code, `expected ${code}, got ${err.code}: ${err.message}`);
  return err;
}

async function expectCodeAsync(fn, code) {
  let err = null;
  try {
    await fn();
  } catch (e) {
    err = e;
  }
  assert.ok(err, `expected AppError ${code} but nothing was thrown`);
  assert.equal(err.code, code, `expected ${code}, got ${err.code}: ${err.message}`);
  return err;
}

// 2027-03-10 is a Wednesday; all shop-local timestamps are built with Date.UTC
// exactly like the core's time.cjs contract.
const WED_0900 = Date.UTC(2027, 2, 10, 9, 0, 0);
const MIN = 60 * 1000;

// ------------------------------------------------------------------ pricing
test('P01 tier selection and base + unit arithmetic', () => {
  const { desk } = makeDesk(WED_0900);
  const q1 = desk.quoteBatch({ templateId: 'postcard', quantity: 100 });
  assert.equal(q1.tierMinQty, 100);
  assert.equal(q1.unitCents, 235);
  assert.equal(q1.printsCents, 23500);
  assert.equal(q1.subtotalCents, 30900);
  assert.equal(q1.baseSheetCents, 7400);
  assert.equal(q1.paper, 'cotton-rag');
  assert.equal(q1.rush, false);
  assert.equal(q1.totalCents, 30900);
  assert.equal(q1.sheets, 400);

  const q2 = desk.quoteBatch({ templateId: 'broadsheet', quantity: 75, paper: 'recycled-kraft' });
  assert.equal(q2.tierMinQty, 75);
  assert.equal(q2.unitCents, 465);
  assert.equal(q2.subtotalCents, 45675);
  assert.equal(q2.paper, 'recycled-kraft');
  assert.equal(q2.sheets, 450);

  const q3 = desk.quoteBatch({ templateId: 'bookmark', quantity: 39, paper: 'linen-ivory' });
  assert.equal(q3.tierMinQty, 1);
  assert.equal(q3.unitCents, 175);
  assert.equal(q3.subtotalCents, 4800 + 175 * 39);
});

test('P02 bookmark volume discount is 5% of the subtotal from 1000 copies', () => {
  const { desk } = makeDesk(WED_0900);
  const q = desk.quoteBatch({ templateId: 'bookmark', quantity: 1200 });
  assert.equal(q.subtotalCents, 154800);
  assert.equal(q.discountApplies, true);
  assert.equal(q.discountBps, 500);
  assert.equal(q.volumeDiscountCents, 7740);
  assert.equal(q.afterDiscountCents, 147060);

  const below = desk.quoteBatch({ templateId: 'bookmark', quantity: 999 });
  assert.equal(below.discountApplies, false);
  assert.equal(below.volumeDiscountCents, 0);
  assert.equal(below.afterDiscountCents, below.subtotalCents);
});

test('P03 discount applies to bookmark only', () => {
  const { desk } = makeDesk(WED_0900);
  const pc = desk.quoteBatch({ templateId: 'postcard', quantity: 1500 });
  assert.equal(pc.discountApplies, false);
  assert.equal(pc.volumeDiscountCents, 0);
  const bs = desk.quoteBatch({ templateId: 'broadsheet', quantity: 1200 });
  assert.equal(bs.discountApplies, false);
  assert.equal(bs.volumeDiscountCents, 0);
});

test('P04 rush window classification (before/after cutoff, eve, weekend, holiday, blackout)', () => {
  const at = (y, mo, d, h, mi) => Date.UTC(y, mo - 1, d, h, mi, 0);
  const check = (ms, code, eligible) => {
    const { desk } = makeDesk(ms);
    const q = desk.quoteBatch({ templateId: 'postcard', quantity: 10 });
    assert.equal(q.rushWindow.code, code, `at ${new Date(ms).toISOString()}`);
    assert.equal(q.rushWindow.eligible, eligible);
  };
  check(at(2027, 3, 10, 9, 0), 'before_cutoff', true);
  check(at(2027, 3, 10, 15, 59), 'before_cutoff', true);
  check(at(2027, 3, 10, 16, 0), 'after_cutoff', false);
  check(at(2027, 3, 10, 23, 59), 'after_cutoff', false);
  check(at(2027, 12, 24, 13, 59), 'before_cutoff', true);
  check(at(2027, 12, 24, 14, 0), 'after_cutoff', false);
  check(at(2027, 3, 13, 11, 0), 'weekend', false);
  check(at(2027, 3, 14, 11, 0), 'weekend', false);
  check(at(2027, 7, 5, 11, 0), 'holiday_closed', false);
  check(at(2027, 11, 11, 11, 0), 'holiday_closed', false);
  check(at(2027, 12, 25, 11, 0), 'holiday_closed', false);
  check(at(2027, 12, 27, 0, 0), 'blackout', false);
  check(at(2027, 12, 31, 23, 0), 'blackout', false);
});

test('P05 rush fee is 35% of the discounted subtotal, rounded half up', () => {
  const { desk } = makeDesk(WED_0900);
  const q = desk.quoteBatch({ templateId: 'postcard', quantity: 100, rush: true });
  assert.equal(q.rushWindow.eligible, true);
  assert.equal(q.rushApplies, true);
  assert.equal(q.rushRule, 'before_cutoff_percent');
  assert.equal(q.rushCents, 10815);
  assert.equal(q.rushFeeCents, 10815);
  assert.equal(q.totalCents, 30900 + 10815);

  // 35% of 45675 = 15986.25 -> 15986 (half-up)
  const b = desk.quoteBatch({ templateId: 'broadsheet', quantity: 75, rush: true });
  assert.equal(b.rushCents, 15986);
  assert.equal(b.totalCents, 45675 + 15986);

  // discount first, then rush on the discounted subtotal
  const d = desk.quoteBatch({ templateId: 'bookmark', quantity: 1200, rush: true });
  assert.equal(d.afterDiscountCents, 147060);
  assert.equal(d.rushCents, 51471);
  assert.equal(d.totalCents, 147060 + 51471);

  // rush requested when the window is not eligible -> flat late fee, not marked as rush
  const late = makeDesk(Date.UTC(2027, 2, 10, 16, 30));
  const l = late.desk.quoteBatch({ templateId: 'postcard', quantity: 100, rush: true });
  assert.equal(l.rushWindow.code, 'after_cutoff');
  assert.equal(l.rushApplies, false);
  assert.equal(l.rushRule, 'late_fee_flat');
  assert.equal(l.rushCents, 900);
  assert.equal(l.rushFeeCents, 900);
  assert.equal(l.totalCents, 30900 + 900);

  // rush not requested -> no rush fee at all, even inside a window
  const none = desk.quoteBatch({ templateId: 'postcard', quantity: 100, rush: false });
  assert.equal(none.rushFeeCents, 0);
  assert.equal(none.totalCents, 30900);
});

test('P06 deposit is 50% above $500.00 total, otherwise 10%', () => {
  const { desk } = makeDesk(WED_0900);
  const std = desk.quoteBatch({ templateId: 'postcard', quantity: 100 });
  assert.equal(std.totalCents, 30900);
  assert.equal(std.depositMode, 'standard');
  assert.equal(std.depositRateBps, 1000);
  assert.equal(std.depositCents, 3090);
  assert.equal(std.balanceCents, 27810);

  // 45675 + 4568 rounding check: 4567.5 -> 4568 half up
  const half = desk.quoteBatch({ templateId: 'broadsheet', quantity: 75 });
  assert.equal(half.totalCents, 45675);
  assert.equal(half.depositCents, 4568);
  assert.equal(half.balanceCents, 41107);

  const high = desk.quoteBatch({ templateId: 'broadsheet', quantity: 75, rush: true });
  assert.equal(high.totalCents, 61661);
  assert.equal(high.depositMode, 'high_value');
  assert.equal(high.depositRateBps, 5000);
  assert.equal(high.depositCents, 30831);
  assert.equal(high.balanceCents, 30830);

  // 50% deposit applies on any total above the threshold (bookmark 600: 79800)
  const heavy = desk.quoteBatch({ templateId: 'bookmark', quantity: 600, rush: false });
  assert.equal(heavy.discountApplies, false);
  assert.equal(heavy.totalCents, 4800 + 125 * 600);
  assert.equal(heavy.totalCents, 79800);
  assert.equal(heavy.depositMode, 'high_value');
  assert.equal(heavy.depositCents, 39900);
  assert.equal(heavy.balanceCents, 39900);
});

test('P07 quote validation rejects bad input and never mutates', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 100);
  const before = JSON.stringify(desk.getState());
  expectCode(() => desk.quoteBatch({ templateId: 'nope', quantity: 10 }), 'UNKNOWN_TEMPLATE');
  expectCode(() => desk.quoteBatch({ templateId: 'postcard', quantity: 0 }), 'VALIDATION');
  expectCode(() => desk.quoteBatch({ templateId: 'postcard', quantity: 1.5 }), 'VALIDATION');
  expectCode(() => desk.quoteBatch({ templateId: 'postcard', quantity: 2001 }), 'VALIDATION');
  expectCode(() => desk.quoteBatch({ templateId: 'postcard', quantity: 10, paper: 'silk' }), 'VALIDATION');
  expectCode(() => desk.quoteBatch({ templateId: 'postcard', quantity: 10, rush: 'yes' }), 'VALIDATION');
  assert.equal(JSON.stringify(desk.getState()), before);
  assert.equal(desk.getState().now, clock.now);
});

// -------------------------------------------------------------------- stock
test('S10 setStock validates, reports availability and records history', () => {
  const { desk } = makeDesk(WED_0900);
  expectCode(() => desk.setStock('silk', 10), 'VALIDATION');
  expectCode(() => desk.setStock('cotton-rag', -1), 'VALIDATION');
  expectCode(() => desk.setStock('cotton-rag', 2.5), 'VALIDATION');
  const r = desk.setStock('cotton-rag', 1200);
  assert.deepEqual(r, { paper: 'cotton-rag', onHand: 1200, reserved: 0, available: 1200 });
  const st = desk.getState();
  const row = st.stockList.find((s) => s.paper === 'cotton-rag');
  assert.deepEqual(row, { paper: 'cotton-rag', onHand: 1200, reserved: 0, available: 1200 });
  assert.ok(st.history.some((h) => h.type === 'stock.adjusted' && h.summary.includes('1200')));
});

test('S11 creating a batch reserves sheets = quantity x sheetsPerBatch', () => {
  const { desk } = makeDesk(WED_0900);
  desk.setStock('linen-ivory', 500);
  const r = desk.createBatch({ enqueueKey: 'stock-1', templateId: 'bookmark', quantity: 100, paper: 'linen-ivory' });
  assert.equal(r.created, true);
  assert.equal(r.batch.sheets, 300);
  assert.equal(r.batch.quote.sheets, 300);
  const row = desk.getState().stockList.find((s) => s.paper === 'linen-ivory');
  assert.equal(row.reserved, 300);
  assert.equal(row.available, 200);
});

test('S12 insufficient stock rejects cleanly without consuming a batch number or hold', () => {
  const { desk } = makeDesk(WED_0900);
  desk.setStock('linen-ivory', 299);
  const err = expectCode(() => desk.createBatch({ enqueueKey: 'short-1', templateId: 'bookmark', quantity: 100, paper: 'linen-ivory' }), 'INSUFFICIENT_STOCK');
  assert.equal(err.details.paper, 'linen-ivory');
  assert.equal(err.details.needed, 300);
  assert.equal(err.details.available, 299);
  const st = desk.getState();
  assert.equal(st.batches.length, 0);
  assert.equal(st.stockList.find((s) => s.paper === 'linen-ivory').reserved, 0);
  desk.setStock('linen-ivory', 1000);
  const ok = desk.createBatch({ enqueueKey: 'short-2', templateId: 'bookmark', quantity: 100, paper: 'linen-ivory' });
  assert.equal(ok.batch.id, 'B-101');
});

test('S13 holds are released on cancel/delete and kept on completion', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 2000);
  const a = desk.createBatch({ enqueueKey: 'hold-a', templateId: 'postcard', quantity: 100 }).batch;
  const b = desk.createBatch({ enqueueKey: 'hold-b', templateId: 'postcard', quantity: 50 }).batch;
  const c = desk.createBatch({ enqueueKey: 'hold-c', templateId: 'postcard', quantity: 25 }).batch;
  let row = () => desk.getState().stockList.find((s) => s.paper === 'cotton-rag');
  assert.equal(row().reserved, 400 + 200 + 100);
  desk.transitionBatch(b.id, 'cancel', { reason: 'customer withdrew' });
  assert.equal(row().reserved, 400 + 100);
  desk.deleteBatch(c.id);
  assert.equal(row().reserved, 400);
  desk.transitionBatch(a.id, 'start', {});
  clock.now += 5 * MIN;
  desk.transitionBatch(a.id, 'complete', {});
  assert.equal(row().reserved, 400);
  assert.equal(row().available, 1600);
});

test('S14 lowering on-hand below holds blocks new reservations until restocked', () => {
  const { desk } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 1000);
  desk.createBatch({ enqueueKey: 'low-1', templateId: 'postcard', quantity: 100 });
  const after = desk.setStock('cotton-rag', 300);
  assert.equal(after.reserved, 400);
  assert.equal(after.available, -100);
  expectCode(() => desk.createBatch({ enqueueKey: 'low-2', templateId: 'postcard', quantity: 1 }), 'INSUFFICIENT_STOCK');
  desk.setStock('cotton-rag', 800);
  const ok = desk.createBatch({ enqueueKey: 'low-3', templateId: 'postcard', quantity: 100 });
  assert.equal(ok.created, true);
  assert.equal(desk.getState().stockList.find((s) => s.paper === 'cotton-rag').reserved, 800);
});

// ---------------------------------------------------------- batch lifecycle
test('B20 createBatch builds the full documented batch record', () => {
  const { desk } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 5000);
  const r = desk.createBatch({ enqueueKey: '  key-alpha  ', templateId: 'postcard', quantity: 100, paper: 'cotton-rag', rush: true });
  assert.equal(r.created, true);
  assert.equal(r.replayed, false);
  const b = r.batch;
  assert.equal(b.id, 'B-101');
  assert.equal(b.batchNumber, 1);
  assert.equal(b.enqueueKey, 'key-alpha');
  assert.equal(b.status, 'queued');
  assert.equal(b.revision, 1);
  assert.equal(b.sheets, 400);
  assert.equal(b.receivedAt, WED_0900);
  assert.equal(b.receivedAtText, '2027-03-10T09:00');
  assert.equal(b.createdAtMs, WED_0900);
  assert.equal(b.updatedAtMs, WED_0900);
  assert.deepEqual(b.appointment, { startAt: WED_0900, runMinutes: 120 });
  assert.deepEqual(b.work, { accumulatedMs: 0, startedAtMs: null });
  assert.deepEqual(b.breaks, []);
  assert.equal(b.revisionLog.length, 1);
  assert.equal(b.revisionLog[0].action, 'create');
  assert.equal(b.quote.totalCents, 30900 + 10815);
  assert.equal(b.completedAtMs, null);
  assert.equal(b.cancelledAtMs, null);
  const st = desk.getState();
  assert.equal(st.batches.length, 1);
  assert.equal(st.batches[0].quote.totalCents, b.quote.totalCents);
  assert.ok(st.history.some((h) => h.type === 'batch.created'));
});

test('B21 enqueueKey replay is idempotent; different request with same key conflicts', () => {
  const { desk } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 5000);
  const first = desk.createBatch({ enqueueKey: 'idem-1', templateId: 'postcard', quantity: 100 });
  const second = desk.createBatch({ enqueueKey: 'idem-1', templateId: 'postcard', quantity: 100 });
  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.replayed, true);
  assert.equal(second.batch.id, first.batch.id);
  assert.equal(desk.getState().batches.length, 1);
  assert.equal(desk.getState().stockList.find((s) => s.paper === 'cotton-rag').reserved, 400);
  expectCode(() => desk.createBatch({ enqueueKey: 'idem-1', templateId: 'postcard', quantity: 200 }), 'IDEMPOTENCY_CONFLICT');
  const third = desk.createBatch({ enqueueKey: 'idem-2', templateId: 'postcard', quantity: 100 });
  assert.equal(third.batch.id, 'B-102');
});

test('B22 enqueueKey and appointment validation', () => {
  const { desk } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 50000);
  expectCode(() => desk.createBatch({ templateId: 'postcard', quantity: 10 }), 'VALIDATION');
  expectCode(() => desk.createBatch({ enqueueKey: '   ', templateId: 'postcard', quantity: 10 }), 'VALIDATION');
  expectCode(() => desk.createBatch({ enqueueKey: 'x'.repeat(81), templateId: 'postcard', quantity: 10 }), 'VALIDATION');
  expectCode(() => desk.createBatch({ enqueueKey: 'ap-1', templateId: 'postcard', quantity: 10, appointment: { startAt: 'soon' } }), 'VALIDATION');
  expectCode(() => desk.createBatch({ enqueueKey: 'ap-2', templateId: 'postcard', quantity: 10, appointment: { startAt: WED_0900 + MIN, runMinutes: 4 } }), 'VALIDATION');
  expectCode(() => desk.createBatch({ enqueueKey: 'ap-3', templateId: 'postcard', quantity: 10, appointment: { startAt: WED_0900 + MIN, runMinutes: 481 } }), 'VALIDATION');
  expectCode(() => desk.createBatch({ enqueueKey: 'ap-4', templateId: 'postcard', quantity: 10, appointment: { startAt: WED_0900 + MIN, runMinutes: 30.5 } }), 'VALIDATION');
  const ok = desk.createBatch({ enqueueKey: 'ap-5', templateId: 'postcard', quantity: 10, appointment: { startAt: WED_0900 + 30 * MIN, runMinutes: 480 } });
  assert.equal(ok.created, true);
  assert.deepEqual(ok.batch.appointment, { startAt: WED_0900 + 30 * MIN, runMinutes: 480 });
  assert.equal(desk.getState().batches.length, 1);
});

test('B23 updateBatch rewrites a queued batch and re-balances its paper hold', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 5000);
  desk.setStock('recycled-kraft', 5000);
  const b = desk.createBatch({ enqueueKey: 'upd-1', templateId: 'postcard', quantity: 100 }).batch;
  clock.now += 10 * MIN;
  const r = desk.updateBatch(b.id, { templateId: 'broadsheet', quantity: 75, paper: 'recycled-kraft', rush: true });
  assert.equal(r.batch.id, b.id);
  assert.equal(r.batch.templateId, 'broadsheet');
  assert.equal(r.batch.templateName, 'Broadsheet');
  assert.equal(r.batch.quantity, 75);
  assert.equal(r.batch.paper, 'recycled-kraft');
  assert.equal(r.batch.rush, true);
  assert.equal(r.batch.sheets, 450);
  assert.equal(r.batch.revision, 2);
  assert.equal(r.batch.revisionLog[1].action, 'edit');
  assert.equal(r.batch.updatedAtMs, clock.now);
  assert.equal(r.batch.quote.totalCents, 45675 + 15986);
  let st = desk.getState();
  assert.equal(st.stockList.find((s) => s.paper === 'cotton-rag').reserved, 0);
  assert.equal(st.stockList.find((s) => s.paper === 'recycled-kraft').reserved, 450);
  // renaming the key to one already used by another batch is a conflict
  desk.createBatch({ enqueueKey: 'upd-2', templateId: 'postcard', quantity: 10 });
  expectCode(() => desk.updateBatch(b.id, { enqueueKey: 'upd-2' }), 'IDEMPOTENCY_CONFLICT');
  // failed edit leaves everything untouched (atomic rollback)
  const snapshot = JSON.stringify(desk.getState());
  expectCode(() => desk.updateBatch(b.id, { quantity: 3001 }), 'VALIDATION');
  expectCode(() => desk.updateBatch(b.id, { templateId: 'postcard', quantity: 100, paper: 'linen-ivory' }), 'INSUFFICIENT_STOCK');
  assert.equal(JSON.stringify(desk.getState()), snapshot);
});

test('B24 updateBatch / deleteBatch only work on queued batches and known ids', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 5000);
  const b = desk.createBatch({ enqueueKey: 'q-1', templateId: 'postcard', quantity: 100 }).batch;
  expectCode(() => desk.updateBatch('B-999', { quantity: 10 }), 'UNKNOWN_BATCH');
  expectCode(() => desk.deleteBatch('B-999'), 'UNKNOWN_BATCH');
  desk.transitionBatch(b.id, 'start', {});
  expectCode(() => desk.updateBatch(b.id, { quantity: 10 }), 'ILLEGAL_TRANSITION');
  expectCode(() => desk.deleteBatch(b.id), 'ILLEGAL_TRANSITION');
  clock.now += MIN;
  desk.transitionBatch(b.id, 'complete', {});
  expectCode(() => desk.updateBatch(b.id, { quantity: 10 }), 'ILLEGAL_TRANSITION');
  expectCode(() => desk.deleteBatch(b.id), 'ILLEGAL_TRANSITION');
  const d = desk.createBatch({ enqueueKey: 'q-2', templateId: 'postcard', quantity: 20 }).batch;
  const del = desk.deleteBatch(d.id);
  assert.equal(del.deleted.id, d.id);
  assert.equal(desk.getState().batches.length, 1);
  expectCode(() => desk.getBatch(d.id), 'UNKNOWN_BATCH');
});

test('B25 state survives a restart and returned objects cannot mutate the store', () => {
  const file = tmpStore();
  const clock = { now: WED_0900 };
  const desk = createDesk({ file, clock: () => clock.now });
  desk.setStock('cotton-rag', 2000);
  const b = desk.createBatch({ enqueueKey: 'persist-1', templateId: 'postcard', quantity: 100 }).batch;
  const state = desk.getState();
  state.batches[0].status = 'hacked';
  state.batches[0].quote.totalCents = 1;
  state.history.length = 0;
  desk.transitionBatch(b.id, 'start', {});
  clock.now += 10 * MIN;
  desk.transitionBatch(b.id, 'pause', {});

  const reopened = createDesk({ file, clock: () => clock.now });
  const st = reopened.getState();
  assert.equal(st.batches.length, 1);
  const rb = st.batches[0];
  assert.equal(rb.id, b.id);
  assert.equal(rb.status, 'paused');
  assert.equal(rb.work.accumulatedMs, 10 * MIN);
  assert.equal(rb.quote.totalCents, 30900);
  assert.equal(st.stockList.find((s) => s.paper === 'cotton-rag').reserved, 400);
  assert.ok(st.history.length >= 4);
  assert.equal(st.undo.type, 'batch.transition');
  // the reopened desk can keep driving the same batch
  clock.now += 5 * MIN;
  const done = reopened.transitionBatch(b.id, 'resume', {});
  assert.equal(done.to, 'in_progress');
  clock.now += 7 * MIN;
  const fin = reopened.transitionBatch(b.id, 'complete', {});
  assert.equal(fin.batch.work.accumulatedMs, 17 * MIN);
});

// ---------------------------------------------------------- press state machine
test('M30 legal press transitions walk the status graph', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 10000);
  const a = desk.createBatch({ enqueueKey: 'm-1', templateId: 'postcard', quantity: 10 }).batch;
  let r = desk.transitionBatch(a.id, 'start', {});
  assert.equal(r.from, 'queued');
  assert.equal(r.to, 'in_progress');
  assert.equal(r.batch.status, 'in_progress');
  assert.equal(r.batch.work.startedAtMs, clock.now);
  assert.equal(r.batch.revision, 2);
  clock.now += 3 * MIN;
  r = desk.transitionBatch(a.id, 'pause', {});
  assert.equal(r.from, 'in_progress');
  assert.equal(r.to, 'paused');
  assert.equal(r.batch.work.startedAtMs, null);
  assert.equal(r.batch.work.accumulatedMs, 3 * MIN);
  assert.equal(r.batch.breaks.length, 1);
  clock.now += 4 * MIN;
  r = desk.transitionBatch(a.id, 'resume', {});
  assert.equal(r.from, 'paused');
  assert.equal(r.to, 'in_progress');
  assert.equal(r.batch.work.startedAtMs, clock.now);
  assert.equal(r.batch.breaks[0].toMs, clock.now);
  clock.now += 2 * MIN;
  r = desk.transitionBatch(a.id, 'complete', {});
  assert.equal(r.from, 'in_progress');
  assert.equal(r.to, 'completed');
  assert.equal(r.batch.work.accumulatedMs, 5 * MIN);
  assert.equal(r.batch.completedAtMs, clock.now);
  assert.equal(r.batch.completedAt, '2027-03-10T09:09');

  const b = desk.createBatch({ enqueueKey: 'm-2', templateId: 'postcard', quantity: 10 }).batch;
  const c = desk.transitionBatch(b.id, 'cancel', { reason: '  paper torn  ' });
  assert.equal(c.from, 'queued');
  assert.equal(c.to, 'cancelled');
  assert.equal(c.batch.cancelReason, 'paper torn');
  assert.equal(c.batch.cancelledAtMs, clock.now);
});

test('M31 illegal transitions and unknown actions are refused', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 10000);
  const a = desk.createBatch({ enqueueKey: 'ill-1', templateId: 'postcard', quantity: 10 }).batch;
  expectCode(() => desk.transitionBatch(a.id, 'pause', {}), 'ILLEGAL_TRANSITION');
  expectCode(() => desk.transitionBatch(a.id, 'resume', {}), 'ILLEGAL_TRANSITION');
  expectCode(() => desk.transitionBatch(a.id, 'complete', {}), 'ILLEGAL_TRANSITION');
  expectCode(() => desk.transitionBatch(a.id, 'teleport', {}), 'VALIDATION');
  expectCode(() => desk.transitionBatch('B-999', 'start', {}), 'UNKNOWN_BATCH');
  desk.transitionBatch(a.id, 'start', {});
  expectCode(() => desk.transitionBatch(a.id, 'start', {}), 'ILLEGAL_TRANSITION');
  expectCode(() => desk.transitionBatch(a.id, 'resume', {}), 'ILLEGAL_TRANSITION');
  clock.now += MIN;
  desk.transitionBatch(a.id, 'complete', {});
  for (const action of ['start', 'pause', 'resume', 'complete', 'cancel']) {
    expectCode(() => desk.transitionBatch(a.id, action, {}), 'ILLEGAL_TRANSITION');
  }
  const b = desk.createBatch({ enqueueKey: 'ill-2', templateId: 'postcard', quantity: 10 }).batch;
  desk.transitionBatch(b.id, 'cancel', {});
  for (const action of ['start', 'pause', 'resume', 'complete', 'cancel']) {
    expectCode(() => desk.transitionBatch(b.id, action, {}), 'ILLEGAL_TRANSITION');
  }
  const c = desk.createBatch({ enqueueKey: 'ill-3', templateId: 'postcard', quantity: 10 }).batch;
  desk.transitionBatch(c.id, 'start', {});
  desk.transitionBatch(c.id, 'pause', {});
  expectCode(() => desk.transitionBatch(c.id, 'pause', {}), 'ILLEGAL_TRANSITION');
  expectCode(() => desk.transitionBatch(c.id, 'complete', {}), 'ILLEGAL_TRANSITION');
});

test('M32 one press: a second batch cannot start while another is running or paused', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 10000);
  const a = desk.createBatch({ enqueueKey: 'p-1', templateId: 'postcard', quantity: 10 }).batch;
  const b = desk.createBatch({ enqueueKey: 'p-2', templateId: 'postcard', quantity: 10 }).batch;
  desk.transitionBatch(a.id, 'start', {});
  const err = expectCode(() => desk.transitionBatch(b.id, 'start', {}), 'ILLEGAL_TRANSITION');
  assert.equal(err.details.occupant, a.id);
  clock.now += 2 * MIN;
  desk.transitionBatch(a.id, 'pause', {});
  expectCode(() => desk.transitionBatch(b.id, 'start', {}), 'ILLEGAL_TRANSITION');
  clock.now += 2 * MIN;
  desk.transitionBatch(a.id, 'resume', {});
  expectCode(() => desk.transitionBatch(b.id, 'start', {}), 'ILLEGAL_TRANSITION');
  clock.now += 2 * MIN;
  desk.transitionBatch(a.id, 'complete', {});
  const started = desk.transitionBatch(b.id, 'start', {});
  assert.equal(started.to, 'in_progress');
  desk.transitionBatch(b.id, 'cancel', {});
  const c = desk.createBatch({ enqueueKey: 'p-3', templateId: 'postcard', quantity: 10 }).batch;
  assert.equal(desk.transitionBatch(c.id, 'start', {}).to, 'in_progress');
});

test('M33 work time counts only press time, never paused gaps', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 10000);
  const a = desk.createBatch({ enqueueKey: 'w-1', templateId: 'postcard', quantity: 10 }).batch;
  desk.transitionBatch(a.id, 'start', {});
  clock.now += 10 * MIN;
  let r = desk.transitionBatch(a.id, 'pause', {});
  assert.equal(r.batch.work.accumulatedMs, 10 * MIN);
  clock.now += 60 * MIN; // long lunch, not work
  r = desk.transitionBatch(a.id, 'resume', {});
  clock.now += 5 * MIN;
  r = desk.transitionBatch(a.id, 'pause', {});
  assert.equal(r.batch.work.accumulatedMs, 15 * MIN);
  assert.equal(r.batch.breaks.length, 2);
  clock.now += 7 * MIN;
  desk.transitionBatch(a.id, 'resume', {});
  clock.now += 20 * MIN;
  r = desk.transitionBatch(a.id, 'complete', {});
  assert.equal(r.batch.work.accumulatedMs, 35 * MIN);
  assert.equal(r.batch.work.startedAtMs, null);
  assert.equal(r.batch.breaks[1].toMs, clock.now - 20 * MIN);
});

test('M34 cancel reason validation and revision log entries', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 10000);
  const a = desk.createBatch({ enqueueKey: 'rev-1', templateId: 'postcard', quantity: 10 }).batch;
  expectCode(() => desk.transitionBatch(a.id, 'cancel', { reason: 42 }), 'VALIDATION');
  expectCode(() => desk.transitionBatch(a.id, 'cancel', { reason: 'x'.repeat(201) }), 'VALIDATION');
  clock.now += MIN;
  const r = desk.transitionBatch(a.id, 'cancel', { reason: '   ' });
  assert.equal(r.batch.cancelReason, null);
  assert.deepEqual(r.batch.revisionLog.map((e) => [e.revision, e.status, e.action]), [
    [1, 'queued', 'create'],
    [2, 'cancelled', 'cancel'],
  ]);
  assert.equal(r.batch.revision, 2);
  const st = desk.getState();
  const types = st.history.map((h) => h.type);
  assert.ok(types.includes('batch.created'));
  assert.ok(types.includes('batch.transition'));
});

// --------------------------------------------------------------------- undo
test('U40 undo createBatch removes the batch, releases its hold and restores the number', () => {
  const { desk } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 5000);
  const b = desk.createBatch({ enqueueKey: 'u-1', templateId: 'postcard', quantity: 100 }).batch;
  assert.equal(desk.getState().undo.type, 'batch.created');
  const u = desk.undo();
  assert.equal(u.undoneType, 'batch.created');
  assert.equal(u.batchId, b.id);
  assert.equal(u.batch, null);
  let st = desk.getState();
  assert.equal(st.batches.length, 0);
  assert.equal(st.stockList.find((s) => s.paper === 'cotton-rag').reserved, 0);
  assert.equal(st.undo, null);
  assert.ok(st.history.some((h) => h.type === 'batch.undone'));
  expectCode(() => desk.undo(), 'NOTHING_TO_UNDO');
  const again = desk.createBatch({ enqueueKey: 'u-2', templateId: 'postcard', quantity: 100 }).batch;
  assert.equal(again.id, 'B-101');
  // stock adjust is not an undoable production command and keeps the undo slot
  desk.undo();
  desk.setStock('cotton-rag', 4000);
  const afterStock = desk.createBatch({ enqueueKey: 'u-3', templateId: 'postcard', quantity: 100 }).batch;
  desk.setStock('cotton-rag', 1000);
  const undone = desk.undo();
  assert.equal(undone.undoneType, 'batch.created');
  st = desk.getState();
  assert.equal(st.batches.length, 0);
  assert.equal(st.stockList.find((s) => s.paper === 'cotton-rag').onHand, 1000);
  assert.equal(st.stockList.find((s) => s.paper === 'cotton-rag').reserved, 0);
});

test('U41 undo updateBatch restores the previous request, hold and revision', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 5000);
  desk.setStock('recycled-kraft', 5000);
  const b = desk.createBatch({ enqueueKey: 'u-4', templateId: 'postcard', quantity: 100 }).batch;
  clock.now += 5 * MIN;
  const upd = desk.updateBatch(b.id, { templateId: 'broadsheet', quantity: 75, paper: 'recycled-kraft' }).batch;
  assert.equal(upd.revision, 2);
  const u = desk.undo();
  assert.equal(u.undoneType, 'batch.updated');
  assert.equal(u.batch.templateId, 'postcard');
  assert.equal(u.batch.quantity, 100);
  assert.equal(u.batch.paper, 'cotton-rag');
  assert.equal(u.batch.sheets, 400);
  assert.equal(u.batch.revision, 1);
  assert.equal(u.batch.revisionLog.length, 1);
  const st = desk.getState();
  assert.equal(st.stockList.find((s) => s.paper === 'cotton-rag').reserved, 400);
  assert.equal(st.stockList.find((s) => s.paper === 'recycled-kraft').reserved, 0);
  assert.equal(st.undo, null);
});

test('U42 undo deleteBatch restores the batch and its hold; one level only', () => {
  const { desk } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 5000);
  const a = desk.createBatch({ enqueueKey: 'u-5', templateId: 'postcard', quantity: 100 }).batch;
  desk.deleteBatch(a.id);
  assert.equal(desk.getState().batches.length, 0);
  const u = desk.undo();
  assert.equal(u.undoneType, 'batch.deleted');
  assert.equal(u.batch.id, a.id);
  assert.equal(u.batch.status, 'queued');
  const st = desk.getState();
  assert.equal(st.batches.length, 1);
  assert.equal(st.stockList.find((s) => s.paper === 'cotton-rag').reserved, 400);
  expectCode(() => desk.undo(), 'NOTHING_TO_UNDO');
  assert.equal(desk.getState().batches.length, 1);

  // deleting again then running another production command replaces the slot
  desk.deleteBatch(a.id);
  desk.createBatch({ enqueueKey: 'u-5b', templateId: 'postcard', quantity: 10 });
  const undone = desk.undo();
  assert.equal(undone.undoneType, 'batch.created');
  assert.equal(desk.getState().batches.length, 0);
});

test('U43 undo press actions: pause/complete/cancel revert; start cannot be undone', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 10000);
  const a = desk.createBatch({ enqueueKey: 'u-6', templateId: 'postcard', quantity: 10 }).batch;
  desk.transitionBatch(a.id, 'start', {});
  clock.now += 4 * MIN;
  expectCode(() => desk.undo(), 'UNDO_NOT_POSSIBLE');
  assert.equal(desk.getState().batches[0].status, 'in_progress');
  assert.equal(desk.getState().undo.type, 'batch.transition');

  desk.transitionBatch(a.id, 'pause', {});
  clock.now += 3 * MIN;
  let u = desk.undo();
  assert.equal(u.undoneType, 'batch.transition');
  assert.equal(u.batch.status, 'in_progress');
  assert.equal(u.batch.work.accumulatedMs, 0);
  assert.equal(u.batch.work.startedAtMs, WED_0900);
  assert.equal(u.batch.breaks.length, 0);

  desk.transitionBatch(a.id, 'cancel', { reason: 'spoil' });
  assert.equal(desk.getState().stockList.find((s) => s.paper === 'cotton-rag').reserved, 0);
  u = desk.undo();
  assert.equal(u.batch.status, 'in_progress');
  assert.equal(u.batch.cancelReason, null);
  assert.equal(desk.getState().stockList.find((s) => s.paper === 'cotton-rag').reserved, 40);

  clock.now += MIN;
  desk.transitionBatch(a.id, 'complete', {});
  u = desk.undo();
  assert.equal(u.batch.status, 'in_progress');
  assert.equal(u.batch.completedAtMs, null);
});

test('U44 undo is one level deep; start cannot be undone but resume can', () => {
  const { desk, clock } = makeDesk(WED_0900);
  desk.setStock('cotton-rag', 10000);
  const a = desk.createBatch({ enqueueKey: 'u-7', templateId: 'postcard', quantity: 10 }).batch;
  desk.updateBatch(a.id, { quantity: 20 });
  // the create slot was replaced by the update slot; one undo reverts the update only
  const u = desk.undo();
  assert.equal(u.undoneType, 'batch.updated');
  assert.equal(desk.getState().batches[0].quantity, 10);
  expectCode(() => desk.undo(), 'NOTHING_TO_UNDO');

  const b = desk.createBatch({ enqueueKey: 'u-8', templateId: 'postcard', quantity: 10 }).batch;
  desk.transitionBatch(b.id, 'start', {});
  clock.now += 2 * MIN;
  desk.transitionBatch(b.id, 'pause', {});
  clock.now += 3 * MIN;
  desk.transitionBatch(b.id, 'resume', {});
  const back = desk.undo();
  assert.equal(back.undoneType, 'batch.transition');
  assert.equal(back.batch.status, 'paused');
  assert.equal(back.batch.work.accumulatedMs, 2 * MIN);
  assert.equal(back.batch.work.startedAtMs, null);
  expectCode(() => desk.undo(), 'NOTHING_TO_UNDO');
  assert.equal(desk.getState().batches.find((x) => x.id === b.id).status, 'paused');
});

// ----------------------------------------------------------- legacy + HTTP
test('L50 legacy ledger behaviour is preserved end to end', () => {
  const { desk } = makeDesk(WED_0900);
  const job = desk.createJob({ requestKey: 'legacy-1', customer: 'Ada Quill', title: 'Spring menu', templateId: 'postcard', quantity: 100, paper: 'cotton-rag', dueDate: '2027-03-20T10:00' });
  assert.equal(job.created, true);
  assert.equal(job.job.id, 'J-1001');
  assert.equal(job.job.price.totalCents, 30900);
  const replay = desk.createJob({ requestKey: 'legacy-1', customer: 'Ada Quill', title: 'Spring menu', templateId: 'postcard', quantity: 100, paper: 'cotton-rag', dueDate: '2027-03-20T10:00' });
  assert.equal(replay.created, false);
  const t = desk.addTicket({ jobId: job.job.id, kind: 'proof', text: 'Proof posted to customer' });
  assert.equal(t.ticket.id, 'T-0001');
  const resolved = desk.resolveTicket('T-0001');
  assert.equal(resolved.ticket.resolved, true);
  const cancelled = desk.cancelJob('J-1001', 'changed mind');
  assert.equal(cancelled.job.status, 'cancelled');
  expectCode(() => desk.cancelJob('J-1001', 'again'), 'ILLEGAL_TRANSITION');
  const st = desk.getState();
  assert.equal(st.jobs.length, 1);
  assert.equal(st.tickets.length, 1);
  assert.ok(st.history.some((h) => h.type === 'job.created'));
  assert.ok(st.history.some((h) => h.type === 'job.cancelled'));
  // creating a legacy job never touches the production undo slot
  desk.createJob({ customer: 'Second', title: 'Second job', templateId: 'postcard', quantity: 10 });
  assert.ok(!desk.getState().undo);
});

test('H60 HTTP production routes work through the real local host server', async () => {
  const file = tmpStore();
  const clock = { now: WED_0900 };
  const host = await serverMod.startServer({ file, clock: () => clock.now, port: 0 });
  try {
    const base = host.url;
    let r = await fetch(base + '/api/stock/cotton-rag', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ onHand: 5000 }) });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).available, 5000);

    r = await fetch(base + '/api/quote', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ templateId: 'postcard', quantity: 100, rush: true }) });
    assert.equal(r.status, 200);
    const quote = await r.json();
    assert.equal(quote.totalCents, 41715);
    assert.equal(host.desk.getState().batches.length, 0);

    r = await fetch(base + '/api/batches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enqueueKey: 'http-1', templateId: 'postcard', quantity: 100, rush: true }) });
    assert.equal(r.status, 201);
    const created = await r.json();
    assert.equal(created.created, true);
    assert.equal(created.batch.id, 'B-101');
    const id = created.batch.id;

    r = await fetch(base + '/api/batches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enqueueKey: 'http-1', templateId: 'postcard', quantity: 100, rush: true }) });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).replayed, true);

    r = await fetch(base + '/api/batches/' + id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ quantity: 50 }) });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).batch.quantity, 50);

    r = await fetch(base + '/api/batches/' + id + '/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).to, 'in_progress');

    r = await fetch(base + '/api/batches/' + id + '/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error.code, 'ILLEGAL_TRANSITION');

    r = await fetch(base + '/api/undo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error.code, 'UNDO_NOT_POSSIBLE');

    r = await fetch(base + '/api/batches/' + id + '/pause', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).to, 'paused');

    r = await fetch(base + '/api/undo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).undoneType, 'batch.transition');

    r = await fetch(base + '/api/state');
    assert.equal(r.status, 200);
    const state = await r.json();
    assert.equal(state.batches.length, 1);
    assert.equal(state.batches[0].status, 'in_progress');
    assert.equal(state.batches[0].quantity, 50);
    assert.equal(state.batches[0].quote.totalCents, 28215);
    assert.ok(Array.isArray(state.stockList));
    assert.equal(state.stockList.find((s) => s.paper === 'cotton-rag').reserved, 200);
    assert.equal(state.appointments && typeof state.appointments, 'object');
  } finally {
    await host.close();
  }
});

test('H61 HTTP error mapping for production routes (400/404/409)', async () => {
  const host = await serverMod.startServer({ file: tmpStore(), clock: () => WED_0900, port: 0 });
  try {
    const base = host.url;
    const json = { 'Content-Type': 'application/json' };
    let r = await fetch(base + '/api/batches', { method: 'POST', headers: json, body: JSON.stringify({ enqueueKey: 'e-1', templateId: 'postcard', quantity: 10 }) });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error.code, 'INSUFFICIENT_STOCK');

    r = await fetch(base + '/api/batches/B-404/start', { method: 'POST', headers: json, body: '{}' });
    assert.equal(r.status, 404);
    assert.equal((await r.json()).error.code, 'UNKNOWN_BATCH');

    r = await fetch(base + '/api/batches', { method: 'POST', headers: json, body: JSON.stringify({ enqueueKey: '', templateId: 'postcard', quantity: 10 }) });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error.code, 'VALIDATION');

    r = await fetch(base + '/api/quote', { method: 'POST', headers: json, body: JSON.stringify({ templateId: 'ghost', quantity: 10 }) });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error.code, 'UNKNOWN_TEMPLATE');

    r = await fetch(base + '/api/undo', { method: 'POST', headers: json, body: '{}' });
    assert.equal(r.status, 409);
    assert.equal((await r.json()).error.code, 'NOTHING_TO_UNDO');

    r = await fetch(base + '/api/stock/silk', { method: 'POST', headers: json, body: JSON.stringify({ onHand: 10 }) });
    assert.equal(r.status, 400);
    assert.equal((await r.json()).error.code, 'VALIDATION');
  } finally {
    await host.close();
  }
});

test('H62 legacy HTTP routes still behave exactly as before', async () => {
  const host = await serverMod.startServer({ file: tmpStore(), clock: () => WED_0900, port: 0 });
  try {
    const base = host.url;
    const json = { 'Content-Type': 'application/json' };
    let r = await fetch(base + '/api/health');
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ok, true);

    r = await fetch(base + '/api/jobs', { method: 'POST', headers: json, body: JSON.stringify({ customer: 'Legacy Co', title: 'Card', templateId: 'postcard', quantity: 100 }) });
    assert.equal(r.status, 201);
    const job = (await r.json()).job;
    assert.equal(job.id, 'J-1001');

    r = await fetch(base + '/api/jobs/' + job.id + '/cancel', { method: 'POST', headers: json, body: JSON.stringify({ reason: 'dup' }) });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).job.status, 'cancelled');

    r = await fetch(base + '/api/tickets', { method: 'POST', headers: json, body: JSON.stringify({ jobId: job.id, kind: 'call', text: 'Left voicemail' }) });
    assert.equal(r.status, 201);
    const ticket = (await r.json()).ticket;
    r = await fetch(base + '/api/tickets/' + ticket.id + '/resolve', { method: 'POST', headers: json, body: '{}' });
    assert.equal(r.status, 200);
    assert.equal((await r.json()).ticket.resolved, true);

    r = await fetch(base + '/api/bootstrap');
    assert.equal(r.status, 200);
    const boot = await r.json();
    assert.equal(boot.app, 'Gable & Grid Letterpress Desk');
    assert.equal(boot.paperStocks.length, 4);
    assert.ok(boot.state.jobs.length === 1);

    r = await fetch(base + '/api/nope');
    assert.equal(r.status, 404);
    r = await fetch(base + '/api/jobs', { method: 'DELETE' });
    assert.equal(r.status, 405);
    r = await fetch(base + '/');
    assert.equal(r.status, 200);
    assert.ok((await r.text()).toLowerCase().includes('<!doctype html>'));
  } finally {
    await host.close();
  }
});