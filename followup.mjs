const MAX_INVOICES = 1000;
const DAY_MS = 86_400_000;

function parseDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${label} must use YYYY-MM-DD.`);
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) throw new Error(`${label} must be a real calendar date.`);
  return time;
}

function addDays(date, days) {
  return new Date(date + days * DAY_MS).toISOString().slice(0, 10);
}

function safeText(value, max, label, optional = false) {
  if (value === undefined && optional) return '';
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) throw new Error(`${label} must be a string${optional ? '' : ' and cannot be empty'} (max ${max} characters).`);
  return value.trim();
}

export function buildInvoiceFollowupQueue(input = {}) {
  const asOf = input.as_of_date;
  const asOfTime = parseDate(asOf, 'as_of_date');
  const rows = input.open_invoices;
  if (!Array.isArray(rows) || rows.length > MAX_INVOICES) throw new Error(`open_invoices must contain at most ${MAX_INVOICES} rows.`);
  const initialDelay = input.first_nudge_after_days ?? 3;
  const repeatDays = input.repeat_every_days ?? 7;
  const maxChases = input.max_chases ?? 3;
  if (!Number.isInteger(initialDelay) || initialDelay < 0 || initialDelay > 60 ||
      !Number.isInteger(repeatDays) || repeatDays < 1 || repeatDays > 90 ||
      !Number.isInteger(maxChases) || maxChases < 1 || maxChases > 10) {
    throw new Error('first_nudge_after_days must be 0–60, repeat_every_days 1–90, and max_chases 1–10.');
  }

  const seen = new Set();
  const dueToday = [];
  const waiting = [];
  const notDue = [];
  const escalation = [];
  const currencies = new Set();
  rows.forEach((row, index) => {
    const label = `open_invoices[${index}]`;
    if (!row || typeof row !== 'object') throw new Error(`${label} must be an object.`);
    const invoiceId = safeText(row.invoice_id, 100, `${label}.invoice_id`);
    if (seen.has(invoiceId)) throw new Error(`Duplicate invoice_id: ${invoiceId}.`);
    seen.add(invoiceId);
    const clientName = safeText(row.client_name, 160, `${label}.client_name`);
    const contactName = safeText(row.contact_name, 120, `${label}.contact_name`, true);
    const contactEmail = safeText(row.contact_email, 254, `${label}.contact_email`, true);
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) throw new Error(`${label}.contact_email must be a valid email address.`);
    const currency = row.currency ?? 'CAD';
    if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) throw new Error(`${label}.currency must be a three-letter ISO currency code.`);
    currencies.add(currency);
    const amount = row.amount_due_cents;
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 1_000_000_000_000) throw new Error(`${label}.amount_due_cents must be a positive integer in cents.`);
    const dueDate = row.due_date;
    const dueTime = parseDate(dueDate, `${label}.due_date`);
    const lastDate = row.last_contacted_date ?? null;
    const promisedDate = row.promised_date ?? null;
    const lastTime = lastDate === null ? null : parseDate(lastDate, `${label}.last_contacted_date`);
    const promiseTime = promisedDate === null ? null : parseDate(promisedDate, `${label}.promised_date`);
    if (lastTime !== null && lastTime > asOfTime) throw new Error(`${label}.last_contacted_date cannot be after as_of_date.`);
    const chaseCount = row.chase_count ?? 0;
    if (!Number.isInteger(chaseCount) || chaseCount < 0 || chaseCount > 100) throw new Error(`${label}.chase_count must be an integer from 0 to 100.`);

    const naturalNextTime = lastTime === null ? dueTime + initialDelay * DAY_MS : lastTime + repeatDays * DAY_MS;
    const nextTime = promiseTime === null ? naturalNextTime : Math.max(naturalNextTime, promiseTime + DAY_MS);
    const nextDate = new Date(nextTime).toISOString().slice(0, 10);
    const nextAction = {
      row: index,
      invoice_id: invoiceId,
      client_name: clientName,
      contact_name: contactName || null,
      contact_email: contactEmail || null,
      amount_due_cents: amount,
      currency,
      due_date: dueDate,
      last_contacted_date: lastDate,
      promised_date: promisedDate,
      chase_count: chaseCount,
      next_action_date: nextDate,
    };

    if (dueTime > asOfTime) {
      notDue.push({ ...nextAction, reason: 'invoice_not_due' });
      return;
    }
    if (chaseCount >= maxChases) {
      escalation.push({ ...nextAction, action: 'human_review', reason: 'maximum_chases_reached', instruction: 'Pause automated reminders. Review the agreement and choose a personal next step.' });
      return;
    }
    if (nextTime > asOfTime) {
      waiting.push({ ...nextAction, reason: promiseTime !== null && promiseTime >= asOfTime ? 'waiting_for_promised_date' : 'next_chase_not_due' });
      return;
    }
    const first = chaseCount === 0;
    const subject = `Follow-up: invoice ${invoiceId}`;
    const greeting = contactName ? `Hi ${contactName},` : `Hi ${clientName},`;
    const message = first
      ? `${greeting}\n\nJust checking that invoice ${invoiceId} for ${currency} ${(amount / 100).toFixed(2)} reached you and has everything needed for payment. It was due ${dueDate}. Please let me know if anything is holding it up.\n\nThanks,`
      : `${greeting}\n\nFollowing up on invoice ${invoiceId} for ${currency} ${(amount / 100).toFixed(2)}, due ${dueDate}. Could you confirm the expected payment date?\n\nThanks,`;
    dueToday.push({ ...nextAction, action: 'review_and_send_if_appropriate', reason: promiseTime !== null ? 'promised_date_passed' : first ? 'first_followup_due' : 'repeat_followup_due', subject, message });
  });

  const mixedCurrencies = currencies.size > 1;
  return {
    as_of_date: asOf,
    invoice_count: rows.length,
    due_today: dueToday,
    waiting,
    not_due: notDue,
    escalation_required: escalation,
    totals: mixedCurrencies ? null : { currency: [...currencies][0] ?? (input.default_currency ?? 'CAD'), due_today_cents: dueToday.reduce((sum, row) => sum + row.amount_due_cents, 0), waiting_cents: waiting.reduce((sum, row) => sum + row.amount_due_cents, 0), not_due_cents: notDue.reduce((sum, row) => sum + row.amount_due_cents, 0), escalation_cents: escalation.reduce((sum, row) => sum + row.amount_due_cents, 0) },
    notes: [
      'This is a reminder queue, not a debt-collection or legal notice.',
      'Review every message before sending. This service never sends email or contacts clients.',
      'Rows at the maximum chase count are paused for a human decision.',
      ...(mixedCurrencies ? ['Totals are omitted because the input contains multiple currencies.'] : []),
    ],
  };
}

export const example = {
  as_of_date: '2026-12-06',
  first_nudge_after_days: 3,
  repeat_every_days: 7,
  max_chases: 3,
  open_invoices: [
    { invoice_id: 'INV-204', client_name: 'Northstar Studio', contact_name: 'Morgan', contact_email: 'morgan@example.test', amount_due_cents: 48000, currency: 'CAD', due_date: '2026-12-01', chase_count: 0 },
    { invoice_id: 'INV-205', client_name: 'Lumen Works', amount_due_cents: 125000, currency: 'CAD', due_date: '2026-11-20', last_contacted_date: '2026-12-02', promised_date: '2026-12-08', chase_count: 2 },
    { invoice_id: 'INV-206', client_name: 'Maple North', amount_due_cents: 32000, currency: 'CAD', due_date: '2026-11-01', last_contacted_date: '2026-11-20', chase_count: 3 },
  ],
};
