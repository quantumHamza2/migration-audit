'use strict';
// Entry point for merchant questions: Claude when configured and opted in, otherwise the offline assistant.
const Catalog = require('./catalog.cjs');
const Local = require('./local.cjs');
const {explainError} = require('./claude.cjs');

function cleanHistory(history) {
  if (!Array.isArray(history)) return [];
  return history.slice(-12).filter(t => t && (t.role === 'user' || t.role === 'assistant') && typeof t.text === 'string')
    .map(t => ({role: t.role, text: t.text.slice(0, 4000)}));
}

async function ask(projectText, body, claude, log = () => {}) {
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question || question.length > 600) throw Error('Enter a question of up to 600 characters.');
  const ctx = Catalog.load(projectText);
  const local = () => Local.answer(ctx, question);
  if (!body.ai) return local();
  if (!claude?.configured) return {...local(), notice: 'Claude isn\'t set up on this computer yet, so this answer comes from the audit data only.'};
  try {
    const result = await claude.answer(ctx, projectText, question, cleanHistory(body.history));
    result.followUps = Local.followUps(ctx, question);
    return result;
  } catch (error) {
    log(error);
    return {...local(), notice: explainError(error)};
  }
}

// Starter prompts and a realistic placeholder for a freshly opened dashboard.
function starter(audit) {
  const ctx = Catalog.fromAudit(audit);
  const top = Catalog.bySeverity(ctx.issues)[0];
  const priced = ctx.issues.find(i => i.code === 'price-change');
  return {
    suggestions: ['What needs attention first?', ...Local.followUps(ctx, 'What needs attention first?')].slice(0, 4),
    placeholder: priced ? `Why did the price of ${priced.product} change?` : top ? `Tell me about ${top.product}` : 'Is this ready to launch?'
  };
}

module.exports = {ask, starter, cleanHistory};
