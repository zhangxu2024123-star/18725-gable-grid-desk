'use strict';

// Starter legacy test suite for the Gable & Grid letterpress desk.
// These tests describe behaviour that already works and must keep working.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const core = require('../src/core/index.cjs');
const { createDesk, JsonStore, AppError, TEMPLATES, getTemplate, priceJob, time } = core;
const { startServer } = require('../src/server/server.cjs');

function freshDesk(startIso) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-legacy-'));
  const clock = { now: time.parseLocal(startIso || '2027-03-05T09:30') };
  const desk = createDesk({ file: path.join(dir, 'store.json'), clock: () => clock.now });
  return { desk, clock, dir, file: path.join(dir, 'store.json') };
}

test('legacy: catalogue exposes the three print templates with tier tables', () => {
  assert.deepEqual(TEMPLATES.map((t) => t.id), ['postcard', 'broadsheet', 'bookmark']);
  const postcard = getTemplate('postcard');
  assert.equal(postcard.baseSheetCents, 7400);
  assert.deepEqual(postcard.tiers.map((t) => t.minQty), [1, 50, 100]);
  assert.equal(getTemplate('nonesuch'), null);
});

test('legacy: priceJob picks the applicable unit tier and rejects bad input', () => {
  assert.deepEqual(
    { totalCents: priceJob({ templateId: 'postcard', quantity: 100 }).totalCents, unitCents: priceJob({ templateId: 'postcard', quantity: 100 }).unitCents },
    { totalCents: 7400 + 100 * 235, unitCents: 235 });
  assert.equal(priceJob({ templateId: 'broadsheet', quantity: 74 }).unitCents, 520);
  assert.equal(priceJob({ templateId: 'broadsheet', quantity: 75 }).unitCents, 465);
  assert.equal(priceJob({ templateId: 'bookmark', quantity: 1 }).totalCents, 4800 + 175);
  assert.throws(() => priceJob({ templateId: 'postcard', quantity: 0 }), (err) => err instanceof AppError && err.code === 'VALIDATION');
  assert.throws(() => priceJob({ templateId: 'postcard', quantity: 3.5 }), (err) => err.code === 'VALIDATION');
  assert.throws(() => priceJob({ templateId: 'ghost', quantity: 10 }), (err) => err.code === 'UNKNOWN_TEMPLATE');
});

test('legacy: entering a job numbers it, quotes it and records history', () => {
  const { desk } = freshDesk();
  const first = desk.createJob({ customer: 'Hollowmere Book Club', title: 'Spring list', templateId: 'postcard', quantity: 100, paper: 'cotton-rag' });
  assert.equal(first.created, true);
  assert.equal(first.job.id, 'J-1001');
  assert.equal(first.job.status, 'open');
  assert.equal(first.job.price.totalCents, 7400 + 23500);
  assert.equal(first.job.price.unitCents, 235);
  assert.equal(first.job.dueAt, null);
  const second = desk.createJob({ customer: 'Tidewater Cinema', title: 'Season programme', templateId: 'broadsheet', quantity: 150, paper: 'recycled-kraft', dueDate: '2027-03-19T17:00' });
  assert.equal(second.job.id, 'J-1002');
  assert.equal(second.job.dueDate, '2027-03-19T17:00');
  assert.equal(second.job.price.totalCents, 10800 + 150 * 410);
  const state = desk.getState();
  assert.equal(state.jobs.length, 2);
  assert.deepEqual(state.history.map((h) => h.type), ['job.created', 'job.created']);
  assert.equal(state.history[0].at, '2027-03-05T09:30');
});

test('legacy: requestKey makes job entry idempotent', () => {
  const { desk, clock } = freshDesk();
  const a = desk.createJob({ customer: 'Marrow Lane Bakery', title: 'Price cards', templateId: 'bookmark', quantity: 40, requestKey: 'bakery-cards' });
  clock.now += 60000;
  const b = desk.createJob({ customer: 'Someone Else', title: 'Other', templateId: 'postcard', quantity: 10, requestKey: 'bakery-cards' });
  assert.equal(a.created, true);
  assert.equal(b.created, false);
  assert.equal(b.job.id, a.job.id);
  assert.equal(b.job.customer, 'Marrow Lane Bakery');
  assert.equal(desk.getState().jobs.length, 1);
  assert.equal(desk.getState().history.length, 1);
});

test('legacy: job validation rejects missing fields, bad paper, bad dates and past due dates', () => {
  const { desk } = freshDesk();
  const base = { customer: 'Fern & Fenwick', title: 'Invitation', templateId: 'postcard', quantity: 50 };
  const bad = [
    [{ ...base, customer: '   ' }, 'VALIDATION'],
    [{ ...base, title: '' }, 'VALIDATION'],
    [{ ...base, paper: 'papyrus' }, 'VALIDATION'],
    [{ ...base, quantity: 0 }, 'VALIDATION'],
    [{ ...base, quantity: 5000 }, 'VALIDATION'],
    [{ ...base, templateId: 'scroll' }, 'UNKNOWN_TEMPLATE'],
    [{ ...base, dueDate: '2027-03-05T09:29' }, 'VALIDATION'],
    [{ ...base, dueDate: '2027-02-30T10:00' }, 'VALIDATION'],
    [{ ...base, dueDate: 'next tuesday' }, 'VALIDATION'],
  ];
  for (const [input, code] of bad) {
    assert.throws(() => desk.createJob(input), (err) => err instanceof AppError && err.code === code, JSON.stringify(input));
  }
  assert.equal(desk.getState().jobs.length, 0);
  assert.equal(desk.getState().nextJobNumber, 1);
});

test('legacy: cancelling a job keeps it on the books and cannot be repeated', () => {
  const { desk, clock } = freshDesk();
  const { job } = desk.createJob({ customer: 'Low Tide Choir', title: 'Concert flyer', templateId: 'postcard', quantity: 25 });
  clock.now += 3600000;
  const out = desk.cancelJob(job.id, 'Customer changed the date');
  assert.equal(out.job.status, 'cancelled');
  assert.equal(out.job.cancelledAt, '2027-03-05T10:30');
  assert.equal(out.job.cancelReason, 'Customer changed the date');
  assert.throws(() => desk.cancelJob(job.id), (err) => err.code === 'ILLEGAL_TRANSITION');
  assert.throws(() => desk.cancelJob('J-9999'), (err) => err.code === 'UNKNOWN_JOB');
  const next = desk.createJob({ customer: 'Next', title: 'Next job', templateId: 'bookmark', quantity: 1 });
  assert.equal(next.job.id, 'J-1002');
});

test('legacy: desk tickets can be pinned to a job and resolved once', () => {
  const { desk } = freshDesk();
  const { job } = desk.createJob({ customer: 'Orchard Press Fair', title: 'Banner', templateId: 'broadsheet', quantity: 75 });
  const { ticket } = desk.addTicket({ kind: 'proof', jobId: job.id, text: 'Check the second colour.', pinned: true });
  assert.equal(ticket.id, 'T-0001');
  assert.equal(ticket.customer, 'Orchard Press Fair');
  assert.equal(ticket.pinned, true);
  const general = desk.addTicket({ text: 'Order more ink rags.' });
  assert.equal(general.ticket.kind, 'note');
  assert.equal(general.ticket.jobId, null);
  const resolved = desk.resolveTicket(ticket.id);
  assert.equal(resolved.ticket.resolved, true);
  assert.equal(resolved.ticket.resolvedAt, '2027-03-05T09:30');
  assert.throws(() => desk.resolveTicket(ticket.id), (err) => err.code === 'ILLEGAL_TRANSITION');
  assert.throws(() => desk.addTicket({ text: 'x', jobId: 'J-4242' }), (err) => err.code === 'UNKNOWN_JOB');
  assert.throws(() => desk.addTicket({ kind: 'shout', text: 'x' }), (err) => err.code === 'VALIDATION');
  assert.throws(() => desk.addTicket({ text: '' }), (err) => err.code === 'VALIDATION');
});

test('legacy: state survives a restart and callers cannot mutate the store', () => {
  const { desk, file } = freshDesk();
  const { job } = desk.createJob({ customer: 'Bracken Bindery', title: 'Order cards', templateId: 'bookmark', quantity: 120 });
  desk.addTicket({ jobId: job.id, text: 'Awaiting delivery note.' });
  const peek = desk.getState();
  peek.jobs[0].customer = 'Tampered';
  peek.jobs.push({ id: 'J-0000' });
  assert.equal(desk.getJob(job.id).customer, 'Bracken Bindery');
  const reopened = createDesk({ file, clock: () => time.parseLocal('2027-03-05T11:00') });
  const state = reopened.getState();
  assert.equal(state.jobs.length, 1);
  assert.equal(state.jobs[0].customer, 'Bracken Bindery');
  assert.equal(state.tickets.length, 1);
  assert.equal(state.history.length, 2);
});

test('legacy: a store that fails validation on write rolls back in memory', () => {
  const { desk, file } = freshDesk();
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => desk.createJob({ customer: 'X', title: 'Y', templateId: 'postcard', quantity: -1 }), (err) => err.code === 'VALIDATION');
  assert.equal(desk.getState().jobs.length, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((n) => n.includes('.tmp-')), []);
});

test('legacy: a damaged store is quarantined, never silently overwritten', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gg-legacy-corrupt-'));
  const file = path.join(dir, 'store.json');
  const garbage = '{"schemaVersion":1,"jobs":[';
  fs.writeFileSync(file, garbage, 'utf8');
  const clockMs = time.parseLocal('2027-03-05T09:30');
  assert.throws(() => new JsonStore(file, { clock: () => clockMs }), (err) => err instanceof AppError && err.code === 'STORE_CORRUPT');
  const files = fs.readdirSync(dir);
  const copies = files.filter((name) => name.includes('.corrupt-'));
  assert.equal(copies.length, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), garbage);
  assert.equal(fs.readFileSync(path.join(dir, copies[0]), 'utf8'), garbage);
});

test('legacy: clock helpers are deterministic and reject impossible stamps', () => {
  const t = time.parseLocal('2027-03-05T09:30');
  assert.equal(time.formatLocal(t), '2027-03-05T09:30');
  assert.equal(time.parseLocal('2027-03-05T09:30:00.000'), t);
  assert.equal(time.parseLocal(''), null);
  assert.equal(time.weekday(time.parseLocal('2027-03-05T23:59')), 5);
  assert.equal(time.weekday(time.parseLocal('2027-03-07T00:00')), 7);
  assert.throws(() => time.parseLocal('2027-13-01T00:00'), (err) => err.code === 'VALIDATION');
  assert.throws(() => time.parseLocal(12345), (err) => err.code === 'VALIDATION');
});

test('legacy: HTTP ledger routes create, list, cancel and report coded errors', async () => {
  const { desk, dir } = freshDesk();
  const handle = await startServer({ desk, port: 0 });
  try {
    const created = await fetch(`${handle.url}/api/jobs`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer: 'Alder & Ash', title: 'Menu cards', templateId: 'postcard', quantity: 50, paper: 'linen-ivory' }),
    });
    assert.equal(created.status, 201);
    const { job } = await created.json();
    assert.equal(job.id, 'J-1001');
    assert.equal(job.price.totalCents, 7400 + 50 * 270);

    const bad = await fetch(`${handle.url}/api/jobs`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ customer: '' }),
    });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, 'VALIDATION');

    const cancelled = await fetch(`${handle.url}/api/jobs/${job.id}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(cancelled.status, 200);
    assert.equal((await cancelled.json()).job.status, 'cancelled');

    const again = await fetch(`${handle.url}/api/jobs/${job.id}/cancel`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(again.status, 409);
    assert.equal((await again.json()).error.code, 'ILLEGAL_TRANSITION');

    const ticket = await fetch(`${handle.url}/api/tickets`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jobId: job.id, kind: 'call', text: 'Ring about delivery.' }),
    });
    assert.equal(ticket.status, 201);
    const resolved = await fetch(`${handle.url}/api/tickets/T-0001/resolve`, { method: 'POST' });
    assert.equal((await resolved.json()).ticket.resolved, true);

    const state = await (await fetch(`${handle.url}/api/state`)).json();
    assert.equal(state.jobs.length, 1);
    assert.equal(state.tickets.length, 1);

    const index = await fetch(`${handle.url}/`);
    assert.equal(index.status, 200);
    assert.match(await index.text(), /Gable &amp; Grid/);

    const missing = await fetch(`${handle.url}/api/nonsense`);
    assert.equal(missing.status, 404);

    const malformed = await fetch(`${handle.url}/api/jobs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{oops' });
    assert.equal(malformed.status, 400);

    const rootDoc = JSON.parse(fs.readFileSync(path.join(dir, 'store.json'), 'utf8'));
    assert.equal(rootDoc.jobs.length, 1);
    assert.equal(rootDoc.tickets.length, 1);
  } finally {
    await handle.close();
  }
});
