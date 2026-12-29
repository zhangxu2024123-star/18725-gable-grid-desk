/* Gable & Grid — Letterpress Desk renderer (vanilla ES module, no build step).
 * Talks only to the loopback host over HTTP. All values come from the desk. */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const dom = {
  today: $('#today-label'),
  errorBanner: $('#error-banner'),
  errorMessage: $('#error-message'),
  errorDismiss: $('#error-dismiss'),
  noticeBanner: $('#notice-banner'),
  noticeMessage: $('#notice-message'),
  noticeDismiss: $('#notice-dismiss'),
  // ledger
  ledgerOpen: $('#ledger-open-count'),
  jobForm: $('#job-form'),
  jobCustomer: $('#job-customer'),
  jobTitle: $('#job-title'),
  jobTemplate: $('#job-template'),
  jobQuantity: $('#job-quantity'),
  jobPaper: $('#job-paper'),
  jobDue: $('#job-due'),
  jobQuote: $('#job-quote-preview'),
  jobFormError: $('#job-form-error'),
  jobReset: $('#job-reset'),
  jobsBody: $('#jobs-body'),
  jobsEmpty: $('#jobs-empty'),
  jobsCount: $('#jobs-count'),
  newJobBtn: $('#new-job-btn'),
  // tickets
  ticketForm: $('#ticket-form'),
  ticketKind: $('#ticket-kind'),
  ticketJob: $('#ticket-job'),
  ticketText: $('#ticket-text'),
  ticketPinned: $('#ticket-pinned'),
  ticketFormError: $('#ticket-form-error'),
  ticketsList: $('#tickets-list'),
  ticketsEmpty: $('#tickets-empty'),
  ticketsOpen: $('#tickets-open-count'),
  // production
  batchForm: $('#batch-form'),
  batchTemplate: $('#batch-template'),
  batchQuantity: $('#batch-quantity'),
  batchPaper: $('#batch-paper'),
  batchEnqueueKey: $('#batch-enqueue-key'),
  batchRush: $('#batch-rush'),
  batchFormError: $('#batch-form-error'),
  batchSubmit: $('#batch-submit'),
  batchCancelEdit: $('#batch-cancel-edit'),
  quoteBase: $('#quote-base'),
  quotePrints: $('#quote-prints'),
  quotePrintsDetail: $('#quote-prints-detail'),
  quoteSubtotal: $('#quote-subtotal'),
  quoteRush: $('#quote-rush'),
  quoteRushDetail: $('#quote-rush-detail'),
  quoteDiscount: $('#quote-discount'),
  quoteTotal: $('#quote-total'),
  quoteDeposit: $('#quote-deposit'),
  quoteDepositMode: $('#quote-deposit-mode'),
  quotePaperUsage: $('#quote-paper-usage'),
  batchCount: $('#batch-count'),
  undoBtn: $('#undo-btn'),
  productionEmpty: $('#production-empty'),
  stockList: $('#stock-list'),
  historyList: $('#history-list'),
  historyEmpty: $('#history-empty'),
  queueBoard: $('#queue-board'),
};

const app = {
  templates: [],
  paperStocks: [],
  state: null,
  today: '',
  activeTab: 'ledger',
  busy: false,
};

const PAPER_LABELS = {
  'cotton-rag': 'Cotton rag',
  'recycled-kraft': 'Recycled kraft',
  'linen-ivory': 'Linen ivory',
  'speckled-buff': 'Speckled buff',
};

function paperLabel(id) {
  return PAPER_LABELS[id] || id;
}

function money(cents) {
  if (typeof cents !== 'number' || !Number.isFinite(cents)) return '—';
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  return `${sign}$${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

function templateName(id) {
  const t = app.templates.find((x) => x.id === id);
  return t ? t.name : id;
}

/** Tiny element builder. Never interprets strings as HTML. */
function el(tag, props, ...children) {
  const node = document.createElement(tag);
  if (props) {
    for (const [key, value] of Object.entries(props)) {
      if (value === undefined || value === null || value === false) continue;
      if (key === 'class') node.className = value;
      else if (key === 'text') node.textContent = value;
      else if (key === 'dataset') Object.assign(node.dataset, value);
      else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
      else if (key === 'disabled' || key === 'hidden' || key === 'checked' || key === 'selected') node[key] = Boolean(value);
      else node.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

// --------------------------------------------------------------------- API

async function api(method, path, body) {
  const init = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(path, init);
  } catch (err) {
    const error = new Error('The desk host is not answering. Is the workstation still running?');
    error.code = 'NETWORK';
    throw error;
  }
  let payload = null;
  try {
    payload = await response.json();
  } catch (err) {
    payload = null;
  }
  if (!response.ok) {
    const info = payload && payload.error ? payload.error : {};
    const error = new Error(info.message || `The desk answered with HTTP ${response.status}.`);
    error.code = info.code || 'INTERNAL';
    error.details = info.details || null;
    throw error;
  }
  return payload;
}

// ------------------------------------------------------------------ banners

function showError(message) {
  dom.errorMessage.textContent = message;
  dom.errorBanner.hidden = false;
}

function clearError() {
  dom.errorMessage.textContent = '';
  dom.errorBanner.hidden = true;
}

function showNotice(message) {
  dom.noticeMessage.textContent = message;
  dom.noticeBanner.hidden = false;
}

function clearNotice() {
  dom.noticeMessage.textContent = '';
  dom.noticeBanner.hidden = true;
}

function clearFormError(node) {
  node.hidden = true;
  node.replaceChildren();
}

function showFormError(node, title, message) {
  node.replaceChildren(el('strong', { text: title }), document.createTextNode(message));
  node.hidden = false;
}

// --------------------------------------------------------------------- tabs

function selectTab(name) {
  app.activeTab = name;
  for (const tab of $$('.tab')) {
    const on = tab.dataset.tab === name;
    tab.classList.toggle('is-active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  for (const panel of $$('.panel')) {
    const on = panel.id === `panel-${name}`;
    panel.classList.toggle('is-active', on);
    panel.hidden = !on;
  }
}

// ------------------------------------------------------------------- ledger

function fillSelect(select, options) {
  select.replaceChildren(...options.map(([value, label]) => el('option', { value, text: label })));
}

function renderTemplates() {
  const options = app.templates.map((t) => [t.id, `${t.name} — ${money(t.baseSheetCents)} set-up`]);
  fillSelect(dom.jobTemplate, options);
  fillSelect(dom.batchTemplate, options);
  const paperOptions = app.paperStocks.map((p) => [p, paperLabel(p)]);
  fillSelect(dom.jobPaper, paperOptions);
  fillSelect(dom.batchPaper, paperOptions);
}

function renderJobQuotePreview() {
  const template = app.templates.find((t) => t.id === dom.jobTemplate.value);
  const qty = Number(dom.jobQuantity.value);
  if (!template || !Number.isInteger(qty) || qty < 1 || qty > template.maxQty) {
    dom.jobQuote.textContent = `Quote: enter a whole quantity from 1 to ${template ? template.maxQty : '—'}.`;
    return;
  }
  let tier = template.tiers[0];
  for (const t of template.tiers) if (qty >= t.minQty) tier = t;
  const total = template.baseSheetCents + tier.unitCents * qty;
  dom.jobQuote.textContent = `Quote: ${money(template.baseSheetCents)} set-up + ${qty} × ${money(tier.unitCents)} = ${money(total)} (tier from ${tier.minQty}).`;
}

function jobRow(job) {
  const open = job.status === 'open';
  const actions = el('td');
  if (open) {
    actions.append(el('button', {
      type: 'button',
      class: 'btn btn-small btn-danger',
      disabled: app.busy,
      dataset: { action: 'cancel-job', jobId: job.id },
      text: 'Withdraw',
    }));
  }
  return el('tr', { class: open ? '' : 'job-cancelled', dataset: { jobId: job.id, jobStatus: job.status } },
    el('td', null, el('span', { class: 'job-id', text: job.id })),
    el('td', null,
      el('div', { class: 'job-customer', text: job.customer }),
      el('div', { class: 'job-title', text: job.title })),
    el('td', null, el('div', { class: 'job-spec' }, `${job.templateName} ×${job.quantity}`, el('small', { text: paperLabel(job.paper) }))),
    el('td', { text: job.dueDate ? job.dueDate.replace('T', ' ') : '—' }),
    el('td', { class: 'num', text: money(job.price.totalCents) }),
    el('td', null, el('span', { class: `badge badge-${job.status}`, text: job.status })),
    actions);
}

function renderLedger() {
  const { jobs } = app.state;
  const open = jobs.filter((j) => j.status === 'open').length;
  dom.ledgerOpen.textContent = String(open);
  dom.jobsCount.textContent = jobs.length ? `· ${jobs.length}` : '';
  dom.jobsBody.replaceChildren(...jobs.map(jobRow));
  dom.jobsEmpty.hidden = jobs.length > 0;
}

// ------------------------------------------------------------------ tickets

function ticketCard(ticket) {
  const card = el('li', {
    class: `ticket${ticket.pinned ? ' ticket-pinned' : ''}${ticket.resolved ? ' ticket-resolved' : ''}`,
    dataset: { ticketId: ticket.id },
  });
  const meta = el('div', { class: 'ticket-meta' },
    el('span', { class: 'ticket-kind', text: ticket.kind }),
    el('span', { text: ticket.id }),
    ticket.jobId ? el('span', null, `on ${ticket.jobId} · ${ticket.customer || ''}`) : el('span', { text: 'general desk' }),
    ticket.pinned ? el('span', { class: 'badge badge-rush', text: 'pinned' }) : null,
    el('span', { text: ticket.createdAt.replace('T', ' ') }),
    ticket.resolved ? el('span', { text: `· resolved ${ticket.resolvedAt.replace('T', ' ')}` }) : null);
  const side = el('div', { class: 'ticket-side' });
  if (!ticket.resolved) {
    side.append(el('button', {
      type: 'button',
      class: 'btn btn-small btn-ghost',
      disabled: app.busy,
      dataset: { action: 'resolve-ticket', ticketId: ticket.id },
      text: 'Mark resolved',
    }));
  }
  card.append(meta, side, el('p', { class: 'ticket-text', text: ticket.text }));
  return card;
}

function renderTickets() {
  const { tickets, jobs } = app.state;
  const open = tickets.filter((t) => !t.resolved).length;
  dom.ticketsOpen.textContent = String(open);
  // Open tickets first; pinned float to the top of the desk.
  const ordered = tickets.slice().sort((a, b) => {
    if (a.resolved !== b.resolved) return a.resolved ? 1 : -1;
    if (a.resolved && b.resolved) return b.createdAtMs - a.createdAtMs;
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    return b.createdAtMs - a.createdAtMs;
  });
  dom.ticketsList.replaceChildren(...ordered.map(ticketCard));
  dom.ticketsEmpty.hidden = tickets.length > 0;

  const previous = dom.ticketJob.value;
  const options = [['', '— General desk ticket —']].concat(jobs.filter((j) => j.status !== 'cancelled').map((j) => [j.id, `${j.id} · ${j.customer}`]));
  fillSelect(dom.ticketJob, options);
  if (options.some(([value]) => value === previous)) dom.ticketJob.value = previous;
}

// --------------------------------------------------------------- production

function renderStock() {
  const stock = (app.state && app.state.stock) || {};
  dom.stockList.replaceChildren(...app.paperStocks.map((paper) => {
    const entry = stock[paper] || { onHand: 0, reserved: 0 };
    const onHand = Number(entry.onHand) || 0;
    const reserved = Number(entry.reserved) || 0;
    const available = onHand - reserved;
    const pct = onHand > 0 ? Math.max(0, Math.min(100, Math.round((available / onHand) * 100))) : 0;
    const low = onHand > 0 && available <= Math.ceil(onHand * 0.25);
    return el('li', { class: `stock-item${low ? ' stock-low' : ''}`, dataset: { paper } },
      el('span', { class: 'stock-name', text: paperLabel(paper) }),
      el('span', { class: 'stock-bar', role: 'img', 'aria-label': `${paperLabel(paper)} availability ${pct}%` },
        el('span', { style: `width:${pct}%` })),
      el('span', { class: 'stock-numbers' }, el('strong', { text: String(available) }), ` free · ${reserved} held · ${onHand} on hand`));
  }));
}

function renderHistory() {
  const history = (app.state && app.state.history) || [];
  dom.historyList.replaceChildren(...history.slice().reverse().map((entry) => el('li', { dataset: { seq: String(entry.seq), type: entry.type } },
    el('span', { class: 'history-seq', text: `#${String(entry.seq).padStart(3, '0')} ${entry.at.slice(11)}` }),
    el('span', { class: 'history-summary', text: entry.summary }))));
  dom.historyEmpty.hidden = history.length > 0;
}

/** Production scheduling is not implemented in this starter. */
function renderProductionPlaceholder() {
  const batches = (app.state && app.state.batches) || [];
  dom.batchCount.textContent = String(batches.length);
  dom.productionEmpty.hidden = batches.length > 0;
  dom.undoBtn.disabled = true;
  renderStock();
  renderHistory();
  for (const column of $$('.queue-column', dom.queueBoard)) {
    const cards = $('.queue-cards', column);
    const count = batches.filter((b) => b.status === column.dataset.column).length;
    $('.queue-count', column).textContent = String(count);
    cards.replaceChildren();
    if (count === 0) cards.append(el('p', { class: 'queue-placeholder', text: 'No batches' }));
  }
}

// ------------------------------------------------------------------- render

function renderAll() {
  if (!app.state) return;
  dom.today.textContent = app.today;
  renderLedger();
  renderTickets();
  renderProductionPlaceholder();
  dom.undoBtn.disabled = true;
}

function setBusy(busy) {
  app.busy = busy;
  for (const button of $$('[data-action]')) button.disabled = busy;
}

async function refreshState() {
  const payload = await api('GET', '/api/bootstrap');
  app.templates = payload.templates;
  app.paperStocks = payload.paperStocks;
  app.today = payload.today;
  app.state = payload.state;
  renderTemplates();
  renderAll();
  renderJobQuotePreview();
}

// ------------------------------------------------------------------ actions

async function submitJob(event) {
  event.preventDefault();
  clearFormError(dom.jobFormError);
  clearError();
  const body = {
    customer: dom.jobCustomer.value,
    title: dom.jobTitle.value,
    templateId: dom.jobTemplate.value,
    quantity: Number(dom.jobQuantity.value),
    paper: dom.jobPaper.value,
    dueDate: dom.jobDue.value || null,
  };
  setBusy(true);
  try {
    const result = await api('POST', '/api/jobs', body);
    app.state.jobs.push(result.job);
    renderLedger();
    renderTickets();
    dom.jobCustomer.value = '';
    dom.jobTitle.value = '';
    dom.jobDue.value = '';
    dom.jobCustomer.focus();
    showNotice(`${result.job.id} entered for ${result.job.customer} — ${money(result.job.price.totalCents)}.`);
  } catch (err) {
    showFormError(dom.jobFormError, 'Job not added', err.message);
    clearNotice();
  } finally {
    setBusy(false);
  }
}

async function withdrawJob(jobId, button) {
  clearError();
  clearNotice();
  setBusy(true);
  try {
    const result = await api('POST', `/api/jobs/${encodeURIComponent(jobId)}/cancel`, {});
    const index = app.state.jobs.findIndex((j) => j.id === jobId);
    if (index >= 0) app.state.jobs[index] = result.job;
    renderLedger();
    showNotice(`${result.job.id} withdrawn from the ledger.`);
    const next = $(`[data-action="cancel-job"][data-job-id="${result.job.id}"]`);
    if (next) next.focus();
  } catch (err) {
    showError(err.message);
  } finally {
    setBusy(false);
    if (button && button.isConnected) button.disabled = false;
  }
}

async function submitTicket(event) {
  event.preventDefault();
  clearFormError(dom.ticketFormError);
  clearNotice();
  clearError();
  const body = {
    kind: dom.ticketKind.value,
    jobId: dom.ticketJob.value || null,
    text: dom.ticketText.value,
    pinned: dom.ticketPinned.checked,
  };
  setBusy(true);
  try {
    const result = await api('POST', '/api/tickets', body);
    app.state.tickets.push(result.ticket);
    renderTickets();
    dom.ticketText.value = '';
    dom.ticketPinned.checked = false;
    dom.ticketText.focus();
    showNotice(`${result.ticket.id} pinned to the desk board.`);
  } catch (err) {
    showFormError(dom.ticketFormError, 'Ticket not added', err.message);
  } finally {
    setBusy(false);
  }
}

async function resolveTicket(ticketId) {
  clearError();
  clearNotice();
  setBusy(true);
  try {
    const result = await api('POST', `/api/tickets/${encodeURIComponent(ticketId)}/resolve`, {});
    const index = app.state.tickets.findIndex((t) => t.id === ticketId);
    if (index >= 0) app.state.tickets[index] = result.ticket;
    renderTickets();
    showNotice(`${result.ticket.id} marked resolved.`);
  } catch (err) {
    showError(err.message);
  } finally {
    setBusy(false);
    renderTickets();
  }
}

async function submitBatchPlaceholder(event) {
  event.preventDefault();
  showFormError(dom.batchFormError, 'Not available', 'Production scheduling is not part of this desk yet.');
}

function wireEvents() {
  for (const tab of $$('.tab')) tab.addEventListener('click', () => selectTab(tab.dataset.tab));
  dom.errorDismiss.addEventListener('click', clearError);
  dom.noticeDismiss.addEventListener('click', clearNotice);
  dom.jobForm.addEventListener('submit', submitJob);
  dom.jobForm.addEventListener('reset', () => {
    clearFormError(dom.jobFormError);
    setTimeout(renderJobQuotePreview, 0);
  });
  dom.jobTemplate.addEventListener('change', renderJobQuotePreview);
  dom.jobTemplate.addEventListener('input', renderJobQuotePreview);
  dom.jobQuantity.addEventListener('input', renderJobQuotePreview);
  dom.newJobBtn.addEventListener('click', () => {
    selectTab('ledger');
    dom.jobCustomer.focus();
  });
  dom.jobsBody.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action="cancel-job"]');
    if (button && !button.disabled) withdrawJob(button.dataset.jobId, button);
  });
  dom.ticketForm.addEventListener('submit', submitTicket);
  dom.ticketsList.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action="resolve-ticket"]');
    if (button && !button.disabled) resolveTicket(button.dataset.ticketId);
  });
  dom.batchForm.addEventListener('submit', submitBatchPlaceholder);
  $('#refresh-btn').addEventListener('click', async () => {
    clearError();
    try {
      await refreshState();
      showNotice('Desk reloaded from disk.');
    } catch (err) {
      showError(err.message);
    }
  });
}

async function boot() {
  wireEvents();
  try {
    await refreshState();
  } catch (err) {
    dom.today.textContent = 'offline';
    showError(err.message);
  }
}

boot();
