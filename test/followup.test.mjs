import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInvoiceFollowupQueue, example } from '../followup.mjs';

test('example drafts first reminder, respects future promise and pauses after the chase limit', () => {
  const result = buildInvoiceFollowupQueue(example);
  assert.equal(result.due_today.length, 1);
  assert.equal(result.due_today[0].invoice_id, 'INV-204');
  assert.match(result.due_today[0].message, /reached you/);
  assert.equal(result.waiting[0].invoice_id, 'INV-205');
  assert.equal(result.waiting[0].next_action_date, '2026-12-09');
  assert.equal(result.escalation_required[0].invoice_id, 'INV-206');
  assert.equal(result.escalation_required[0].action, 'human_review');
});

test('future due invoices are not chased before the due date', () => {
  const input = { as_of_date: '2026-12-01', open_invoices: [{ invoice_id: 'A', client_name: 'Client', amount_due_cents: 1000, due_date: '2026-12-02' }] };
  const result = buildInvoiceFollowupQueue(input);
  assert.equal(result.not_due[0].reason, 'invoice_not_due');
  assert.equal(result.due_today.length, 0);
});

test('a promise date postpones the reminder through that day', () => {
  const input = { as_of_date: '2026-12-08', open_invoices: [{ invoice_id: 'A', client_name: 'Client', amount_due_cents: 1000, due_date: '2026-11-01', promised_date: '2026-12-08' }] };
  const result = buildInvoiceFollowupQueue(input);
  assert.equal(result.waiting[0].next_action_date, '2026-12-09');
  assert.equal(result.due_today.length, 0);
  input.as_of_date = '2026-12-09';
  assert.equal(buildInvoiceFollowupQueue(input).due_today[0].reason, 'promised_date_passed');
});

test('repeat reminders are spaced from the last contact date', () => {
  const input = { as_of_date: '2026-12-10', repeat_every_days: 7, open_invoices: [{ invoice_id: 'A', client_name: 'Client', amount_due_cents: 1000, due_date: '2026-11-01', last_contacted_date: '2026-12-03', chase_count: 1 }] };
  assert.equal(buildInvoiceFollowupQueue(input).due_today[0].reason, 'repeat_followup_due');
});

test('mixed currencies omit aggregate totals', () => {
  const input = { as_of_date: '2026-12-10', open_invoices: [
    { invoice_id: 'A', client_name: 'Client', amount_due_cents: 1000, currency: 'CAD', due_date: '2026-11-01' },
    { invoice_id: 'B', client_name: 'Client', amount_due_cents: 1000, currency: 'USD', due_date: '2026-11-01' },
  ] };
  const result = buildInvoiceFollowupQueue(input);
  assert.equal(result.totals, null);
  assert.ok(result.notes.some(note => note.includes('multiple currencies')));
});

test('duplicate invoice IDs and invalid dates fail closed', () => {
  const duplicate = { as_of_date: '2026-12-10', open_invoices: [
    { invoice_id: 'A', client_name: 'Client', amount_due_cents: 1000, due_date: '2026-11-01' },
    { invoice_id: 'A', client_name: 'Client', amount_due_cents: 1000, due_date: '2026-11-01' },
  ] };
  assert.throws(() => buildInvoiceFollowupQueue(duplicate), /Duplicate invoice_id/);
  assert.throws(() => buildInvoiceFollowupQueue({ ...duplicate, open_invoices: [{ ...duplicate.open_invoices[0], due_date: '2026-02-30' }] }), /real calendar date/);
});

test('missing contact email remains a copyable draft without an invalid recipient', () => {
  const input = { as_of_date: '2026-12-10', open_invoices: [{ invoice_id: 'A', client_name: 'Client', amount_due_cents: 1000, due_date: '2026-11-01' }] };
  const message = buildInvoiceFollowupQueue(input).due_today[0];
  assert.equal(message.contact_email, null);
  assert.match(message.message, /Hi Client/);
});
