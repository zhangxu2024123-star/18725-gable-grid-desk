'use strict';

/**
 * Real-Chromium screenshot capture for order 18725.
 *
 * Usage: node verifier/capture_screenshots.cjs <candidate-workspace> <label> <out-dir>
 *
 * Boots the candidate's own local host server (src/server/server.cjs) on a
 * loopback port with a fixed clock, drives a small legacy desk scenario over
 * HTTP, opens the renderer in headless Chromium (Playwright Chromium 1234)
 * and saves real PNG screenshots. Discloses: this is Chromium rendering the
 * Electron renderer bundle served by the same local host server the Electron
 * main process starts; no real Electron window is launched on this machine.
 */
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const PW = process.env.PW_CORE || 'C:\\Users\\ZhangXu\\Documents\\deepseek-harness\\default-workspace\\b2_20261228_pm\\18781\\verifier\\node_modules\\playwright-core';
const CHROME = process.env.CHROME_EXE || path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1234', 'chrome-win64', 'chrome.exe');
const requirePw = createRequire(__filename);
const { chromium } = requirePw(PW);

const candidate = path.resolve(process.argv[2]);
const label = process.argv[3] || 'reference';
const outDir = path.resolve(process.argv[4] || path.join(__dirname, '..', 'evidence', 'screenshots', label));

const serverMod = require(path.join(candidate, 'src', 'server', 'server.cjs'));

async function post(base, route, body) {
  const r = await fetch(base + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  return { status: r.status, body: await r.json() };
}

(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'gg-shot-')), 'desk.json');
  const clock = { now: Date.UTC(2027, 2, 10, 9, 0, 0) };
  const host = await serverMod.startServer({ file, clock: () => clock.now, port: 0 });
  const trace = [];
  try {
    const base = host.url;
    trace.push('server ' + base);
    let r = await post(base, '/api/jobs', { requestKey: 'shot-1', customer: 'Ada Quill', title: 'Spring menu cards', templateId: 'postcard', quantity: 100, paper: 'cotton-rag', dueDate: '2027-03-18T10:00' });
    trace.push('POST /api/jobs -> ' + r.status + ' ' + r.body.job.id + ' total ' + r.body.job.price.totalCents);
    r = await post(base, '/api/jobs', { requestKey: 'shot-2', customer: 'Bramwell Tearoom', title: 'Window broadside', templateId: 'broadsheet', quantity: 75, paper: 'recycled-kraft' });
    trace.push('POST /api/jobs -> ' + r.status + ' ' + r.body.job.id);
    r = await post(base, '/api/tickets', { jobId: 'J-1001', kind: 'proof', text: 'Proof posted to customer for sign-off' });
    trace.push('POST /api/tickets -> ' + r.status + ' ' + r.body.ticket.id);
    r = await post(base, '/api/jobs/J-1002/cancel', { reason: 'duplicate order' });
    trace.push('POST /api/jobs/J-1002/cancel -> ' + r.status + ' ' + r.body.job.status);

    const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--disable-gpu', '--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
    const consoleErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push('pageerror: ' + e.message));
    await page.goto(base + '/', { waitUntil: 'networkidle' });
    await page.waitForTimeout(600);
    const title = await page.title();
    const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 400));
    trace.push('title=' + JSON.stringify(title));
    trace.push('bodyText=' + JSON.stringify(bodyText));
    await page.screenshot({ path: path.join(outDir, '01_desk_overview.png'), fullPage: true });
    trace.push('saved 01_desk_overview.png');

    // open the ledger / tickets view if the renderer exposes tabs; otherwise keep the same screen
    const tabs = await page.$$eval('button, [role="tab"], nav a', (els) => els.map((e) => (e.innerText || '').trim()).filter(Boolean).slice(0, 20));
    trace.push('controls=' + JSON.stringify(tabs));
    for (const name of tabs) {
      if (/ticket/i.test(name)) {
        await page.getByText(name, { exact: true }).first().click();
        await page.waitForTimeout(500);
        await page.screenshot({ path: path.join(outDir, '02_tickets_view.png'), fullPage: true });
        trace.push('saved 02_tickets_view.png');
        break;
      }
    }
    trace.push('consoleErrors=' + JSON.stringify(consoleErrors));
    await browser.close();
  } finally {
    await host.close();
    fs.writeFileSync(path.join(outDir, '_capture_trace.txt'), trace.join('\n') + '\n', 'utf8');
    console.log(trace.join('\n'));
  }
})().catch((e) => { console.error(e); process.exit(1); });