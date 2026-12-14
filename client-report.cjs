'use strict';
const Core = require('./core.js');
const Project = require('./project.js');
const Report = require('./report.js');
const Workspace = require('./workspace.js');
const Demo = require('./demo.js');
const Assistant = require('./assistant/index.cjs');

function exportFile(input, side) {
  const platform = input?.layout ? (side === 'source' ? 'Original store' : 'New store') : (side === 'source' ? 'WooCommerce' : 'Shopify');
  if (!input || typeof input.name !== 'string' || !input.name || input.name.length > 255) {
    throw Error('Choose your ' + platform + ' product CSV.');
  }
  try {
    Core.normalize(input.text, side, input.layout);
  } catch (error) {
    throw Error(platform + ' file: ' + error.message);
  }
  return {name: input.name, text: input.text, layout: input.layout};
}

async function generate(engine, request) {
  const sample = request.sample === true;
  const inputs = sample ? {
    source: {name: 'sample-woocommerce.csv', text: Demo.source},
    target: {name: 'sample-shopify.csv', text: Demo.target}
  } : {source: exportFile(request.source, 'source'), target: exportFile(request.target, 'target')};
  const audit = Core.audit(inputs.source.text, inputs.target.text, {
    sameBasis: sample || request.sameBasis === true, demo: sample,
    sourceLayout: inputs.source.layout, targetLayout: inputs.target.layout, sourceName: inputs.source.name, targetName: inputs.target.name
  });
  const project = Project.writeProject(sample ? 'Sample catalog audit' : 'Catalog audit', inputs, audit);
  let run = await engine.create(project, {reportOnly: true});
  while (run.status === 'ready') run = await engine.advance(run.id, run.revision);
  if (run.status !== 'analysis_complete') throw Error('The comparison could not finish. Please try again.');
  return overview(run.id, audit);
}

function overview(id, audit) {
  const open = audit.findings.filter(finding => finding.disposition !== 'expected');
  const groups = new Map();
  for (const finding of Report.prioritize(open)) {
    if (!groups.has(finding.code)) groups.set(finding.code, {kind: finding.kind, title: finding.title, count: 0, message: finding.message, items: []});
    const group = groups.get(finding.code);
    group.count++;
    if (group.items.length < 5) {
      group.items.push(Report.explain(finding));
    }
  }
  return {id, route: [audit.source.platform, audit.target.platform].join(' → '), summary: Report.summary(audit), sourceName:audit.sourceName, targetName:audit.targetName, sample: audit.demo, matched: audit.matched, prices: audit.priceChecked,
    publications: audit.publicationChecked, differences: open.filter(f => f.kind === 'difference').length,
    uncertain: open.filter(f => f.kind === 'review').length, expected: audit.findings.length-open.length,
    groups: [...groups.values()], warnings: Workspace.warnings(audit), assistant: Assistant.starter(audit)};
}

function download(project) {
  const {audit, name} = Project.readProject(project);
  return Report.report({...audit, projectName: name});
}
module.exports = {generate, overview, download};
