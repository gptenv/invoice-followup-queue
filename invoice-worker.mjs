import { z } from 'zod';
import { createProductWorker } from './product-worker.mjs';
import { buildInvoiceFollowupQueue, example } from './followup.mjs';

const invoice = z.object({
  invoice_id: z.string().min(1).max(100),
  client_name: z.string().min(1).max(160),
  contact_name: z.string().max(120).optional(),
  contact_email: z.string().max(254).optional(),
  amount_due_cents: z.number().int().positive().max(1_000_000_000_000),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  last_contacted_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  promised_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  chase_count: z.number().int().min(0).max(100).optional(),
});

const inputSchema = z.object({
  as_of_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  first_nudge_after_days: z.number().int().min(0).max(60).default(3),
  repeat_every_days: z.number().int().min(1).max(90).default(7),
  max_chases: z.number().int().min(1).max(10).default(3),
  open_invoices: z.array(invoice).max(1000),
});

const app = createProductWorker({
  operationId: 'build_invoice_followup_queue',
  name: 'Invoice Follow-up Queue',
  path: '/v1/queue',
  description: 'Turn an open-invoice export into a daily review queue that respects promised payment dates, spaces follow-ups, drafts concise messages, and pauses after a set chase limit.',
  price: '0.04',
  example,
  schema: z.toJSONSchema(inputSchema),
  mcpInputSchema: inputSchema,
  run: buildInvoiceFollowupQueue,
  privacy: 'Submit invoice rows as JSON. This service makes no accounting, email, or bank connections, calls no AI providers, never sends messages, and does not store submitted data.',
  guide: [{ href: '/example', label: 'Try the free sample' }],
});

export default app;
