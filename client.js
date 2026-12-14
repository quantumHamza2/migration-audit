'use strict';
const byId = id => document.getElementById(id);
const form = byId('audit-form');
const controls = form.querySelectorAll('input, button, .store-route select');

async function json(url, options) {
  const response = await fetch(url, options);
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw Error('Open the local audit app at http://127.0.0.1:8766/ and try again.');
  }
  const result = await response.json();
  if (!response.ok) throw Error(result.error || 'The comparison could not finish. Try again.');
  return result;
}

async function readExport(field, platform, inspectOnly = false) {
  const file = byId(field).files[0];
  if (!file) throw Error('Choose your ' + platform + ' CSV.');
  if (file.size > 10 * 1024 * 1024) throw Error('The ' + platform + ' file exceeds 10 MB.');
  let text;
  try {
    text = new TextDecoder('utf-8', {fatal: true}).decode(await file.arrayBuffer());
  } catch {
    throw Error('Export your ' + platform + ' CSV again using UTF-8 encoding.');
  }
  if (inspectOnly) return {text};
  const {headers} = MigrationAudit.parseCSV(text);
  checkRoute(field, headers);
  return {name: file.name, text, layout: layoutFor(field)};
}

function checkRoute(side, headers) {
  const selected = byId(side+'-store').value;
  const detected = MigrationAudit.detect(headers);
  if (selected && selected !== 'Custom catalog' && selected !== detected) {
    throw Error('The ' + (side === 'source' ? 'original' : 'destination') + ' file does not match the selected ' + selected + ' format. Choose its matching export or select Other platform to map its columns.');
  }
  return selected || detected;
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

let currentReport;
let downloadUrl;
const resume = byId('resume-dashboard');
function remember(reportId) {
  if (!/^[a-f0-9-]{36}$/.test(reportId)) return;
  resume.href = location.pathname + '?resume=1#' + reportId;
  resume.hidden = false;
}
try { remember(localStorage.getItem('recent-migration')); } catch {}
function showReport(report) {
  currentReport = report;
  remember(report.id);
  try { localStorage.setItem('recent-migration',report.id); } catch {}
  resetChat(report);

  byId('start').hidden = true;
  byId('result').hidden = false;
  byId('report-title').textContent = report.sample ? 'Sample migration dashboard' : 'Your migration dashboard';
  byId('outcome').textContent = report.summary;
  document.querySelector('.report-hero .route').textContent = report.route;
  byId('download').href = '/api/reports/' + report.id + '/download';
  const metrics = byId('metrics');
  metrics.replaceChildren();
  for (const [label, value] of [['SKU pairs matched', report.matched], ['Prices compared', report.prices], ['Publication checks', report.publications]]) {
    const tile = document.createElement('div');
    tile.append(element('strong', value), element('span', label));
    metrics.append(tile);
  }
  const findings = byId('findings');
  findings.replaceChildren();
  for (const group of report.groups) {
    const detail = document.createElement('details');
    detail.open = group === report.groups[0];
    const examples = document.createElement('ul');
    for (const item of group.items) examples.append(element('li', item));
    detail.append(element('summary', (group.kind === 'difference' ? 'Changed · ' : 'Verify · ') + group.title + ' (' + group.count + ')'), element('p', group.message), examples);
    if (group.count > group.items.length) detail.append(element('small', 'Download the report for the full list.'));
    findings.append(detail);
  }
  if (!report.groups.length) findings.append(element('p', 'No open findings in the checks performed.'));
  const coverage = byId('coverage');
  coverage.replaceChildren(element('p', report.sourceName + ' → ' + report.targetName), element('p', 'The comparison uses exact product SKUs. Live checkout, redirects, images and inventory are outside its scope.'));
  for (const warning of report.warnings) coverage.append(element('p', warning));
  if (report.expected) coverage.append(element('p', report.expected + ' findings were previously documented as expected changes.'));
  history.replaceState(null, '', '#' + report.id);
  byId('report-title').focus();
}

async function work(message, operation) {
  controls.forEach(control => control.disabled = true);
  byId('error').hidden = true;
  byId('status').textContent = message;
  try {
    showReport(await operation());
  } catch (error) {
    byId('error').textContent = error.message;
    byId('error').hidden = false;
  } finally {
    controls.forEach(control => control.disabled = false);
    byId('status').textContent = '';
  }
}

function compare(sample) {
  return work('Comparing your products…', async () => {
    const request = sample ? {sample: true} : {
      source: await readExport('source', 'original store'),
      target: await readExport('target', 'new store'),
      sameBasis: byId('prices').checked
    };
    const {token} = await json('/api/status');
    return json('/api/reports', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Workflow-Token': token}, body: JSON.stringify(request)});
  });
}

form.addEventListener('submit', event => {event.preventDefault(); compare(false);});
byId('sample').addEventListener('click', () => compare(true));
byId('restart').addEventListener('click', () => {
  history.replaceState(null, '', location.pathname);
  form.reset();
  byId('result').hidden = true;
  byId('start').hidden = false;
  byId('source-store').focus();
});
const savedId = location.hash.slice(1);
if (/^[a-f0-9-]{36}$/.test(savedId)) {
  work('Opening your saved audit…', () => json('/api/reports/' + savedId));
}

const fieldLabels = {sku:'Product SKU',title:'Product name',price:'Regular price',sale:'Sale price',published:'Published online'};
function layoutFor(side) {
  const fields = byId(side + '-format').querySelectorAll('select');
  if (!fields.length) return {format:byId(side+'-store').value === 'Custom catalog' ? 'mapped' : 'auto'};
  return {format:'mapped', mapping:Object.fromEntries([...fields].map(select => [select.name,select.value]))};
}
function mapColumns(container, headers, side) {
  container.replaceChildren(element('strong', side === 'source' ? 'Original catalog columns' : 'Destination catalog columns'));
  container.append(element('p','Select the SKU for each product or variant. Leave optional fields empty if they do not apply.'));
  const suggested = MigrationAudit.suggest(headers);
  for (const [key,label] of Object.entries(fieldLabels)) {
    const wrapper = element('label',label);
    const select = document.createElement('select');
    select.name = key;
    select.required = key === 'sku';
    select.append(new Option(select.required ? 'Select column' : 'Skip this field',''));
    for (const h of headers) select.append(new Option(h,h));
    select.value = suggested[key];
    wrapper.append(select);
    container.append(wrapper);
  }
}
for (const side of ['source','target']) {
  const picker = byId(side+'-store');
  const caption = byId(side+'-caption');
  const defaultCaption = caption.textContent;
  async function refresh() {
    caption.textContent = picker.value ? picker.selectedOptions[0].textContent + ' CSV' : defaultCaption;
    byId('error').hidden = true;
    const file = byId(side).files[0], box = byId(side+'-format');
    byId(side+'-name').textContent = file?.name || 'Choose CSV file ↗';
    box.replaceChildren();
    if (!file) return;
    try {
      const input = await readExport(side,side,true);
      if (file !== byId(side).files[0]) return;
      const {headers} = MigrationAudit.parseCSV(input.text);
      const platform = checkRoute(side, headers);
      if (platform === 'Custom catalog') mapColumns(box,headers,side);
      else if (picker.value) box.append(element('strong',platform + ' export'));
      else {
        const edit = element('button','Choose columns');
        edit.type = 'button';
        edit.className = 'link';
        edit.onclick = () => mapColumns(box,headers,side);
        box.append(element('strong',platform + ' export'),edit);
      }
    } catch (error) { box.textContent = error.message; }
  }
  picker.addEventListener('change', refresh);
  byId(side).addEventListener('change', refresh);
  form.addEventListener('reset', () => { caption.textContent = defaultCaption; });
}
form.addEventListener('reset', () => {
  for (const side of ['source','target']) {
    byId(side+'-name').textContent = 'Choose CSV file ↗';
    byId(side+'-format').replaceChildren();
  }
});
byId('guide-button').addEventListener('click', () => byId('guide').showModal());
byId('close-guide').addEventListener('click', () => byId('guide').close());

// ---------- Migration assistant (chat) ----------
const chatLog = byId('chat-log');
const assistantPanel = byId('assistant');
let chat = [];
let busy = false;

function rich(text) {
  // Minimal, safe formatting: **bold**, "- " bullets and paragraphs. Text is never parsed as HTML.
  const box = document.createElement('div');
  box.className = 'rich';
  let list = null;
  for (const raw of String(text).split('\n')) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-•*]\s+/.test(line);
    if (!line.trim()) { list = null; continue; }
    const target = bullet ? (list ||= box.appendChild(document.createElement('ul'))).appendChild(document.createElement('li')) : box.appendChild(document.createElement('p'));
    if (!bullet) list = null;
    line.replace(/^\s*[-•*]\s+/, '').split('**').forEach((part, i) => target.append(i % 2 ? element('strong', part) : document.createTextNode(part)));
  }
  return box;
}

function issueCard(card) {
  const box = document.createElement('article');
  box.className = 'issue-card sev-' + card.severity;
  const head = document.createElement('div');
  head.className = 'issue-head';
  head.append(element('span', card.type), element('strong', card.product));
  box.append(head);
  if (card.was !== null && card.now !== null && card.was !== card.now && /price/.test(card.code)) {
    const diff = document.createElement('p');
    diff.className = 'diff';
    diff.append(element('s', card.was), document.createTextNode(' → '), element('b', card.now));
    box.append(diff);
  }
  box.append(element('p', card.detail));
  const fix = element('p', card.fix);
  fix.className = 'fix';
  box.append(fix);
  if (card.sku) box.append(element('small', 'SKU ' + card.sku));
  return box;
}

function productLine(p) {
  const row = document.createElement('div');
  row.className = 'product-line';
  const price = p.oldStore && p.newStore ? (p.oldStore.price === p.newStore.price ? 'Price ' + p.newStore.price : p.oldStore.price + ' → ' + p.newStore.price) : p.newStore ? 'Only in new store' : 'Only in old store';
  row.append(element('strong', p.name || p.sku), element('span', [p.sku, price, p.status].filter(Boolean).join(' · ')));
  return row;
}

function bubble(role) {
  const node = document.createElement('div');
  node.className = 'msg ' + role;
  chatLog.append(node);
  return node;
}

function scrollChat() { chatLog.lastElementChild?.scrollIntoView({block: 'nearest', behavior: 'smooth'}); }

function setSuggestions(list) {
  const box = byId('suggestions');
  box.replaceChildren();
  for (const q of list || []) {
    const chip = element('button', q);
    chip.type = 'button';
    chip.className = 'chip';
    chip.onclick = () => ask(q);
    box.append(chip);
  }
}

function showAnswer(result) {
  const node = bubble('assistant');
  const who = element('span', result.mode === 'ai' ? 'Claude' : 'Audit assistant');
  who.className = 'who';
  node.append(who, rich(result.text));
  if (result.notice) { const n = element('p', result.notice); n.className = 'notice'; node.append(n); }
  if (result.cards?.length) {
    const cards = document.createElement('div');
    cards.className = 'cards';
    result.cards.forEach(c => cards.append(issueCard(c)));
    node.append(cards);
  }
  if (result.products?.length) {
    const list = document.createElement('div');
    list.className = 'products';
    result.products.forEach(p => list.append(productLine(p)));
    node.append(list);
  }
  for (const action of result.actions || []) {
    if (action.type !== 'price-draft') continue;
    const b = element('button', action.label);
    b.type = 'button';
    b.className = 'primary action';
    b.onclick = () => priceDraft();
    node.append(b);
  }
  setSuggestions(result.followUps);
  scrollChat();
}

function resetChat(report) {
  chat = [];
  chatLog.replaceChildren();
  const intro = bubble('assistant');
  intro.append(rich(report.groups.length
    ? 'I\'ve checked **' + report.matched + ' products** across both stores. Ask me about any product, price or issue, or whether this is ready to launch.'
    : 'I\'ve checked **' + report.matched + ' products** and found no issues. Ask me about any product to double-check it.'));
  setSuggestions(report.assistant?.suggestions);
  byId('merchant-question').placeholder = report.assistant?.placeholder || 'Ask about a product, a price or launch readiness';
  json('/api/status').then(status => {
    byId('ai-choice').hidden = !status.assistantAI;
    let saved = false;
    try { saved = localStorage.getItem('assistant-ai') === 'on'; } catch {}
    byId('use-ai').checked = !!status.assistantAI && saved;
    updateBadge();
  }).catch(() => {});
}

function updateBadge() {
  const ai = byId('use-ai').checked && !byId('ai-choice').hidden;
  byId('assistant-badge').textContent = ai ? 'Claude' : 'Audit data';
  byId('assistant-badge').classList.toggle('ai', ai);
}
byId('use-ai').onchange = () => {
  try { localStorage.setItem('assistant-ai', byId('use-ai').checked ? 'on' : 'off'); } catch {}
  updateBadge();
};

function lock(on) {
  busy = on;
  for (const b of [...assistantPanel.querySelectorAll('button, input'), byId('recheck-file'), byId('restart')]) b.disabled = on;
}

async function call(action, body) {
  const {token} = await json('/api/status');
  return json('/api/reports/' + currentReport.id + '/' + action, {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Workflow-Token': token}, body: JSON.stringify(body)});
}

async function ask(question) {
  question = String(question || '').trim();
  if (!question || busy) return;
  byId('merchant-question').value = '';
  bubble('user').append(element('p', question));
  const ai = byId('use-ai').checked && !byId('ai-choice').hidden;
  const waiting = bubble('assistant pending');
  waiting.append(element('p', ai ? 'Claude is looking through your catalog…' : 'Checking your catalog…'));
  setSuggestions([]);
  scrollChat();
  lock(true);
  try {
    const result = await call('ask', {question, ai, history: chat});
    waiting.remove();
    chat.push({role: 'user', text: question}, {role: 'assistant', text: result.text});
    showAnswer(result);
  } catch (error) {
    waiting.remove();
    showAnswer({mode: 'local', text: error.message, followUps: currentReport.assistant?.suggestions});
  } finally { lock(false); byId('merchant-question').focus(); }
}

async function priceDraft() {
  if (busy) return;
  lock(true);
  const waiting = bubble('assistant pending');
  waiting.append(element('p', 'Restoring original prices and re-checking the file…'));
  scrollChat();
  try {
    const result = await call('price-draft', {});
    waiting.remove();
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = URL.createObjectURL(new Blob([result.text], {type: 'text/csv;charset=utf-8'}));
    const node = bubble('assistant');
    node.append(rich('**Corrected file ready.** Original prices restored on **' + result.count + ' products**. I re-ran the audit on it: ' + (result.remaining ? result.remaining + ' other issues remain and need their own fixes.' : 'no issues remain.') + '\n\nCheck the file, import it into your new store, then upload a fresh export with **Recheck updated destination CSV**.'));
    const link = element('a', 'Download corrected CSV ↓');
    link.className = 'primary action';
    link.href = downloadUrl;
    link.download = result.filename;
    node.append(link);
    scrollChat();
  } catch (error) {
    waiting.remove();
    showAnswer({mode: 'local', text: error.message});
  } finally { lock(false); }
}

byId('merchant-chat').onsubmit = event => { event.preventDefault(); ask(byId('merchant-question').value); };

byId('recheck-file').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file || busy) return;
  const old = currentReport;
  try {
    if (file.size > 10*1024*1024) throw Error('Choose a destination CSV under 10 MB.');
    const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
    lock(true);
    const result = await call('recheck', {target: {name: file.name, text}});
    lock(false);
    showReport(result);
    const fixed = (old.differences + old.uncertain) - (result.differences + result.uncertain);
    bubble('assistant').append(rich('**Rechecked** against your original catalog. Issues: **' + (old.differences + old.uncertain) + ' → ' + (result.differences + result.uncertain) + '**' + (fixed > 0 ? ', so ' + fixed + ' cleared.' : '.')));
  } catch (e) { lock(false); showAnswer({mode: 'local', text: e.message}); }
};
