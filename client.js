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
  byId('merchant-answer').replaceChildren();
  byId('merchant-chat').reset();
  byId('draft-prices').hidden = !report.groups.some(g=>g.title==='Price changed');
  json('/api/status').then(status=>{byId('ai-choice').hidden=!status.aiConfigured;}).catch(()=>{});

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

const assistantPanel = document.querySelector('.merchant-panel');
async function dashboardAction(action,body) {
  const id = currentReport.id;
  const answer = byId('merchant-answer');
  const buttons = [...assistantPanel.querySelectorAll('button'),byId('recheck-file'),byId('restart')];
  buttons.forEach(button => button.disabled = true);
  answer.textContent = action === 'ask' ? 'Checking this catalog…' : 'Preparing and verifying the catalog…';
  try {
    const {token} = await json('/api/status');
    const result = await json('/api/reports/'+id+'/'+action,{method:'POST',headers:{'Content-Type':'application/json','X-Workflow-Token':token},body:JSON.stringify(body)});
    if (action === 'recheck') {
      const old = currentReport;
      showReport(result);
      answer.textContent = 'Rechecked against the original catalog. Confirmed changes: '+old.differences+' → '+result.differences+'. Findings needing review: '+old.uncertain+' → '+result.uncertain+'.';
    } else if (action === 'price-draft') {
      if (downloadUrl) URL.revokeObjectURL(downloadUrl);
      downloadUrl = URL.createObjectURL(new Blob([result.text],{type:'text/csv;charset=utf-8'}));
      const link = element('a','Download corrected destination CSV ↓');
      link.href = downloadUrl;
      link.download = result.filename;
      answer.replaceChildren(element('strong','Correction draft verified'),element('p','Restored original regular prices for '+result.count+' matched items. The new comparison has '+result.remaining+' remaining findings. Review this file before importing it into your store.'),link);
    } else {
      answer.replaceChildren(element('strong',result.mode),element('p',result.message));
      if (result.notice) answer.append(element('p',result.notice));
      for (const rec of result.advice || []) answer.append(element('p',rec.text+' ['+rec.evidenceIds.join(', ')+']'));
      const list = document.createElement('ul');
      for (const item of result.items) list.append(element('li',item.id+' · '+item.text+' '+item.action));
      answer.append(list);
    }
  } catch (error) {answer.textContent = error.message;}
  finally {buttons.forEach(button=>button.disabled=false);}
}
function ask(question) {
  byId('merchant-question').value = question;
  if (/^(prepare|generate|create) (a |the )?(price correction(s| draft)?|corrected price (csv|file))\s*[.!]?$/i.test(question.trim()))
    return dashboardAction('price-draft',{});
  return dashboardAction('ask',{question,ai:byId('use-ai').checked});
}
byId('merchant-chat').onsubmit = event => {event.preventDefault();ask(byId('merchant-question').value);};
for (const button of document.querySelectorAll('[data-question]')) button.onclick = () => ask(button.dataset.question);
byId('draft-prices').onclick = () => dashboardAction('price-draft',{});
byId('recheck-file').onchange = async event => {
  const file = event.target.files[0];
  event.target.value = '';
  if (!file) return;
  try {
    if (file.size > 10*1024*1024) throw Error('Choose a destination CSV under 10 MB.');
    const text = new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
    await dashboardAction('recheck',{target:{name:file.name,text}});
  } catch (e) {byId('merchant-answer').textContent=e.message;}
};
