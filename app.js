(() => {
  'use strict';
  const $ = id => document.getElementById(id), esc = AuditReport.escape;
  let inputs = { source: null, target: null }, audit = null, previous = null, filter = 'all', demoMode = false, dirty = false, busy = false;
  let page = 0, draftTimer, pendingDraft = null, storageQueue = Promise.resolve();
  const PAGE_SIZE = 40;
  function metric(label, value, caption, kind = '') { return `<div class="metric ${kind}"><div class="metric-label">${label}</div><div class="metric-value">${value}</div><div class="metric-caption">${caption}</div></div>`; }
  function state(message) { $('project-status').textContent = message; }
  function changed() { dirty = true; state('Unsaved changes · Download a project file to keep a portable copy.'); scheduleDraft(); }
  function scheduleDraft() {
    clearTimeout(draftTimer);
    if (!$('autosave').checked || !audit) return;
    draftTimer = setTimeout(() => {
      let saved; try { saved = AuditProject.writeProject($('project-name').value, inputs, audit, previous); } catch(e) { error(e); return; }
      storageQueue = storageQueue.catch(()=>{}).then(()=>AuditWorkspace.storage('put', {text:saved, saved:new Date().toISOString()})).then(()=>state('Draft saved on this browser · Download a project file for a portable backup.')).catch(error);
    }, 600);
  }
  function discardOK() { return !dirty || window.confirm('There are unsaved changes. Continue without saving this project?'); }
  function controls() {
    for (const id of ['source','target','basis','demo','new-project','open-project','project-name']) $(id).disabled = busy;
    for (const id of ['save-project','export','export-csv','recheck-file','demo-fix','start-workflow']) $(id).disabled = busy || !audit;
    $('run').disabled = busy || !(inputs.source && inputs.target);
    $('findings').inert = busy;
  }
  function error(e) { $('error').textContent = e.message; $('error').hidden = false; }
  function syncInputs() { for (const side of ['source','target']) $(side+'-name').textContent = inputs[side]?.name || 'No file selected'; }
  function resetResults(message) {
    clearTimeout(draftTimer); audit = null; previous = null; $('results').hidden = true; $('coverage-detail').textContent = ''; $('input-status').textContent = message; $('error').hidden = true; controls();
  }
  function renderMetrics() {
    const open = audit.findings.filter(f => f.disposition === 'open');
    $('metrics').innerHTML = metric('Source records in scope', audit.source.items.length, `${audit.source.skipped.length} parent / unsupported records skipped`) + metric('Unique SKU matches', audit.matched, `${audit.priceChecked} prices compared`) + metric('Open differences', open.filter(f => f.kind === 'difference').length, 'Observed changes to review', 'warn') + metric('Needs review', open.filter(f => f.kind === 'review').length, 'Uncertain or incomplete checks', 'review');
    $('queue-count').textContent = audit.findings.length;
    const expected = audit.findings.length - open.length;
    $('progress-label').textContent = `${expected} / ${audit.findings.length}`;
    $('review-progress').max = Math.max(1, audit.findings.length); $('review-progress').value = expected;
    $('result-title').textContent = audit.recheck ? 'Your recheck is ready.' : audit.demo ? 'A sample audit, ready to explore.' : 'Here’s what needs a closer look.';
  }
  function renderFindings() {
    if (!audit) return;
    const query = $('search').value.toLowerCase().trim();
    const matches = audit.findings.filter(f => (filter === 'all' || (filter === 'expected' ? f.disposition === 'expected' : f.kind === filter && f.disposition === 'open')) && (!query || [f.title,f.sku,...f.source.map(x => x.title),...f.target.map(x => x.title)].join(' ').toLowerCase().includes(query)));
    page = Math.min(page, Math.max(0, Math.ceil(matches.length / PAGE_SIZE)-1));
    const visible = matches.slice(page * PAGE_SIZE, (page+1)*PAGE_SIZE);
    $('previous-page').disabled = page === 0; $('next-page').disabled = (page+1)*PAGE_SIZE >= matches.length;
    $('page-label').textContent = `${page+1} / ${Math.max(1,Math.ceil(matches.length/PAGE_SIZE))}`;
    $('findings').innerHTML = visible.length ? visible.map(f => `<details class="finding" data-id="${f.id}"><summary><span class="finding-icon ${f.disposition === 'expected' ? 'expected' : f.kind}">${f.disposition === 'expected' ? '✓' : f.kind === 'difference' ? '!' : '?'}</span><span class="finding-title-wrap"><span class="finding-title">${esc(f.title)}</span><div class="finding-subtitle">${esc(f.sku || 'No SKU')} · ${esc(f.source[0]?.title || f.target[0]?.title || 'Unnamed item')}${f.recheckState ? ' · '+esc(f.recheckState === 'changed' ? 'Review again' : f.recheckState) : ''}</div></span><span class="tag ${f.disposition}">${f.disposition === 'expected' ? 'Expected change' : f.kind === 'difference' ? 'Observed difference' : 'Needs review'}</span><span class="chevron">›</span></summary><div class="finding-detail"><p>${esc(f.message)}</p>${f.previousReview ? `<p class="review-reset"><b>Review reopened.</b> Evidence, settings or matching context changed. Previous status: ${esc(f.previousReview.disposition)}.${f.previousReview.note ? ' Previous note: '+esc(f.previousReview.note) : ''}</p>` : ''}<div class="evidence">${AuditReport.evidence(f.source, 'WooCommerce')}${AuditReport.evidence(f.target, 'Shopify')}</div><div class="review-actions"><textarea aria-label="Reviewer note for ${esc(f.sku || f.id)}" placeholder="Add context before marking an expected change…" maxlength="1000">${esc(f.note)}</textarea><button class="button disposition">${f.disposition === 'expected' ? 'Reopen finding' : 'Mark expected'}</button></div></div></details>`).join('') : '<div class="empty">'+ (audit.findings.length ? 'No findings match this view.' : 'No findings in the checks performed. Review the coverage before drawing conclusions.') + '</div>';
    $('shown').textContent = `${matches.length} matching · ${audit.findings.length} total findings`;
  }
  function render() {
    $('results').hidden = false; $('demo-badge').hidden = !audit.demo; $('demo-fix').hidden = !audit.demo || !!audit.recheck;
    $('coverage-alerts').innerHTML = AuditWorkspace.warnings(audit).map(w=>`<p>${esc(w)}</p>`).join('');
    renderMetrics(); renderFindings(); $('recheck-summary').hidden = !audit.recheck; $('recheck-summary').innerHTML = AuditReport.recheckSection(audit).replaceAll('<details open>', '<details>');
    $('coverage-detail').innerHTML = `<p><b>${audit.matched} matched pairs.</b> ${audit.priceChecked} price comparisons and ${audit.publicationChecked} publication assessments. ${audit.sameBasis ? 'Same currency and pricing basis confirmed.' : 'Price comparison disabled.'}</p>` + ['source','target'].map(s => `<p><b>${s === 'source' ? 'WooCommerce' : 'Shopify'}:</b> ${audit[s].total} data records, ${audit[s].items.length} in scope, ${audit[s].skipped.length} skipped.</p>${audit[s].skipped.length ? '<ul>'+audit[s].skipped.map(r => `<li>Data record ${r.record}: ${esc(r.reason)}</li>`).join('')+'</ul>' : ''}`).join('');
    controls();
  }
  function updateFilters() { document.querySelectorAll('.filter').forEach(b => { const selected = b.dataset.filter === filter; b.classList.toggle('selected', selected); b.setAttribute('aria-pressed', String(selected)); }); }
  function resetFilters() { page=0; filter = 'all'; $('search').value = ''; updateFilters(); }
  function run() {
    if (audit) { render(); return; }
    $('error').hidden = true;
    try {
      const next = MigrationAudit.audit(inputs.source.text, inputs.target.text, { sameBasis: $('basis').checked, sourceName: inputs.source.name, targetName: inputs.target.name, demo: demoMode });
      if (audit) { previous = AuditProject.snapshot(inputs, audit); AuditProject.recheck(audit, next); }
      audit = next; resetFilters(); render(); changed();
      $('input-status').textContent = demoMode ? 'Synthetic demo data. Use “Try demo fixes” to see a recheck.' : 'Comparison complete. Save your project to keep the exports and review decisions.';
    } catch (e) { error(e); }
  }
  function loadDemo(initial = false) {
    if (busy || (!initial && !discardOK())) return;
    clearTimeout(draftTimer);
    audit = null; previous = null; demoMode = true;
    inputs = { source: { text: AuditDemo.source, name: 'demo-woocommerce.csv' }, target: { text: AuditDemo.target, name: 'demo-shopify.csv' } };
    $('project-name').value = 'Demo · catalog migration'; $('basis').checked = true;
    syncInputs(); run(); clearTimeout(draftTimer); dirty = false; state('Demo project · Synthetic data. Save a project after adding review notes.');
  }
  async function readFile(file, limit) {
    if (file.size > limit) throw new Error(`File exceeds the ${limit / 1024 / 1024} MB limit.`);
    try { return new TextDecoder('utf-8', {fatal:true}).decode(await file.arrayBuffer()); } catch { throw new Error('This file is not valid UTF-8. Re-export it as UTF-8 CSV or JSON.'); }
  }
  async function fileTask(input, action) {
    const file = input.files[0]; input.value = ''; if (!file || busy) return;
    busy = true; controls(); $('error').hidden = true;
    try { await action(file); } catch (e) { error(e); }
    finally { busy = false; controls(); }
  }
  async function upload(side, file) {
    const text = await readFile(file, 10 * 1024 * 1024); MigrationAudit.normalize(text, side);
    if (!discardOK()) return;
    if (demoMode) { inputs = { source: null, target: null }; demoMode = false; $('project-name').value = 'Untitled audit'; }
    inputs[side] = { text, name: file.name }; $('basis').checked = false;
    syncInputs(); resetResults(inputs.source && inputs.target ? 'Exports loaded. Confirm the price basis if applicable, then run the comparison.' : 'First export loaded. Choose the other export to continue.');
    dirty = false; state('New inputs · Run a comparison before saving a project.');
  }
  for (const side of ['source','target']) {
    $(side).addEventListener('change', event => fileTask(event.target, file => upload(side,file)));
    const zone = document.querySelector(`[data-drop="${side}"]`);
    zone.addEventListener('dragover', e=>{e.preventDefault(); zone.classList.add('dragging')});
    zone.addEventListener('dragleave', ()=>zone.classList.remove('dragging'));
    zone.addEventListener('drop', async e=>{
      e.preventDefault(); zone.classList.remove('dragging'); if(busy) return;
      const files=e.dataTransfer.files; if(files.length!==1) {error(new Error('Drop one CSV export at a time.')); return;}
      busy=true; controls(); $('error').hidden=true;
      try {await upload(side,files[0]);} catch(err){error(err)} finally {busy=false;controls()}
    });
  }
  $('basis').addEventListener('change', () => {
    if (!discardOK()) { $('basis').checked = !$('basis').checked; return; }
    resetResults('Settings changed. Run the comparison again.'); dirty = false; state('Settings changed · Run a comparison before saving.');
  });
  function performRecheck(file) {
    const nextInputs = { source: inputs.source, target: file };
    const next = MigrationAudit.audit(nextInputs.source.text, file.text, { sameBasis: audit.sameBasis, sourceName: nextInputs.source.name, targetName: file.name, demo: demoMode });
    const baseline = AuditProject.snapshot(inputs, audit);
    AuditProject.recheck(audit, next); previous = baseline; audit = next; inputs = nextInputs;
    syncInputs(); resetFilters(); render(); changed();
    $('input-status').textContent = 'Rechecked against the same source export and pricing assumptions. Save the project to preserve this comparison.';
  }
  $('recheck-file').addEventListener('change', event => fileTask(event.target, async file => {
    const text = await readFile(file, 10 * 1024 * 1024);
    if (!window.confirm('Use this Shopify export for the SAME store migration, currency and pricing basis? The original WooCommerce export will stay fixed.')) return;
    performRecheck({ text, name: file.name });
  }));
  $('demo-fix').addEventListener('click', () => { try { performRecheck({ text: AuditDemo.fixedTarget, name: 'demo-shopify-corrected.csv' }); } catch (e) { error(e); } });
  $('open-project').addEventListener('change', event => fileTask(event.target, async file => {
    const restored = AuditProject.readProject(await readFile(file, AuditProject.PROJECT_LIMIT));
    if (!discardOK()) return;
    clearTimeout(draftTimer); inputs = restored.inputs; audit = restored.audit; previous = restored.previous; demoMode = audit.demo;
    $('project-name').value = restored.name; $('basis').checked = audit.sameBasis;
    dirty = false; syncInputs(); resetFilters(); render(); scheduleDraft(); state('Project opened · Review decisions restored from the saved evidence.'); $('input-status').textContent = 'Ready to review or recheck with an updated Shopify export.';
  }));
  function download(text, type, filename) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement('a'); link.href = url; link.download = filename;
    document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  $('start-workflow').addEventListener('click', async () => {
    if(busy || !audit)return;
    busy=true;controls();$('error').hidden=true;
    try {
      const statusResponse=await fetch('/api/status',{cache:'no-store'});
      if(!statusResponse.ok)throw new Error('Open the audit through the workflow server at http://127.0.0.1:8766/ to plan this audit.');
      const status=await statusResponse.json();
      const project=AuditProject.writeProject($('project-name').value,inputs,audit,previous);
      const response=await fetch('/api/workflows',{method:'POST',headers:{'Content-Type':'application/json','X-Workflow-Token':status.token},body:JSON.stringify({project,mode:'local',consent:false})});
      const result=await response.json();if(!response.ok)throw new Error(result.error || 'Could not create the workflow.');
      dirty=false;window.location.href='team.html#'+result.id;
    } catch(e){error(e);} finally{busy=false;controls();}
  });
  $('save-project').addEventListener('click', () => {
    try { const text = AuditProject.writeProject($('project-name').value, inputs, audit, previous); download(text, 'application/json;charset=utf-8', (demoMode ? 'demo-' : '')+'migration-audit.project.json'); dirty = false; state('Project download requested · Keep the JSON file to reopen this review. It contains both exports and notes.'); } catch (e) { error(e); }
  });
  $('project-name').addEventListener('input', changed);
  $('new-project').addEventListener('click', () => {
    if (!discardOK()) return;
    inputs = { source: null, target: null }; demoMode = false; dirty = false;
    $('project-name').value = 'Untitled audit'; $('basis').checked = false; syncInputs(); resetResults('Choose the original and destination product exports.'); state('New audit · Save a project after running your comparison.');
  });
  $('run').addEventListener('click', run); $('demo').addEventListener('click', () => loadDemo());
  document.querySelectorAll('.filter').forEach(b => b.addEventListener('click', () => { page=0; filter = b.dataset.filter; updateFilters(); renderFindings(); }));
  $('search').addEventListener('input', ()=>{page=0;renderFindings()});
  $('previous-page').addEventListener('click',()=>{page--;renderFindings()});
  $('next-page').addEventListener('click',()=>{page++;renderFindings()});
  $('findings').addEventListener('input', event => {
    if (event.target.tagName !== 'TEXTAREA') return;
    const finding = audit.findings.find(f => f.id === event.target.closest('.finding').dataset.id); finding.note = event.target.value;
    if (finding.disposition === 'expected' && !finding.note.trim()) { finding.disposition = 'open'; renderMetrics(); const d=event.target.closest('.finding'); d.querySelector('.tag').textContent = 'Open · note removed'; d.querySelector('.tag').className = 'tag open'; d.querySelector('.finding-icon').className = 'finding-icon '+finding.kind; d.querySelector('.finding-icon').textContent = finding.kind === 'difference' ? '!' : '?'; d.querySelector('.disposition').textContent = 'Mark expected'; }
    event.target.setCustomValidity(''); changed();
  });
  $('findings').addEventListener('click', event => {
    const button = event.target.closest('.disposition'); if (!button) return;
    const detail = button.closest('.finding'), finding = audit.findings.find(f => f.id === detail.dataset.id), note = detail.querySelector('textarea');
    if (finding.disposition === 'open' && !finding.note.trim()) { note.setCustomValidity('Add a note explaining why this change is expected.'); note.reportValidity(); return; }
    finding.disposition = finding.disposition === 'open' ? 'expected' : 'open'; renderMetrics(); renderFindings(); changed();
    const restored = document.querySelector(`[data-id="${finding.id}"]`); if (restored) { restored.open = true; restored.querySelector('.disposition').focus(); }
  });
  $('export').addEventListener('click', () => download(AuditReport.report({ ...audit, projectName: $('project-name').value }), 'text/html;charset=utf-8', (audit.demo ? 'sample-' : '')+'migration-audit-report.html'));
  window.addEventListener('beforeunload', event => { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
  $('export-csv').addEventListener('click',()=>download(AuditWorkspace.csv(audit),'text/csv;charset=utf-8','migration-audit-findings.csv'));
  document.querySelectorAll('[data-guide]').forEach(b=>b.addEventListener('click',()=>$('guide').showModal()));
  $('close-guide').addEventListener('click',()=>$('guide').close());
  $('autosave').addEventListener('change',()=>{
    if($('autosave').checked) scheduleDraft();
    else {clearTimeout(draftTimer);state('Draft saving paused. Existing drafts remain until you clear them.');}
  });
  $('clear-local').addEventListener('click',async()=>{
    if(!window.confirm('Delete the saved draft from this browser? Your current review and downloaded files will remain.')) return;
    clearTimeout(draftTimer);$('autosave').checked=false;
    storageQueue=storageQueue.catch(()=>{}).then(()=>AuditWorkspace.storage('delete')).then(()=>{pendingDraft=null;$('recovery').hidden=true;state('Saved browser draft cleared.');}).catch(error);
  });
  $('dismiss-draft').addEventListener('click',()=>{$('recovery').hidden=true;});
  $('restore-draft').addEventListener('click',()=>{
    try {
      if(!pendingDraft||!discardOK())return;
      const restored=AuditProject.readProject(pendingDraft.text);
      clearTimeout(draftTimer);inputs=restored.inputs;audit=restored.audit;previous=restored.previous;demoMode=audit.demo;
      $('project-name').value=restored.name;$('basis').checked=audit.sameBasis;$('autosave').checked=true;dirty=false;
      syncInputs();resetFilters();render();$('recovery').hidden=true;state('Draft restored · Local saving is enabled.');$('input-status').textContent='Ready to review or recheck with an updated Shopify export.';
    } catch(e){error(e)}
  });
  loadDemo(true);
  AuditWorkspace.storage('get').then(draft=>{if(!draft)return;pendingDraft=draft;$('recovery-description').textContent='Last saved '+new Date(draft.saved).toLocaleString()+'. Stored only on this browser.';$('recovery').hidden=false;}).catch(()=>{state('Local draft storage unavailable. Download project files to keep your work.');});
})();
