import { env } from 'cloudflare:workers';
import { McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';
import { z } from 'zod';
import { createStripeCheckoutSession, retrieveStripePaidReport } from './stripe-payment.mjs';

const text = (max = 254) => z.string().max(max);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const invoice = z.object({
  invoice_id: text(100).min(1),
  client_name: text(160).min(1),
  contact_name: text(120).optional(),
  contact_email: text(254).optional(),
  amount_due_cents: z.number().int().positive().max(1_000_000_000_000),
  currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  due_date: date,
  last_contacted_date: date.optional(),
  promised_date: date.optional(),
  chase_count: z.number().int().min(0).max(100).optional(),
});
export const followupInputSchema = z.object({
  as_of_date: date,
  first_nudge_after_days: z.number().int().min(0).max(60).optional(),
  repeat_every_days: z.number().int().min(1).max(90).optional(),
  max_chases: z.number().int().min(1).max(10).optional(),
  open_invoices: z.array(invoice).max(1000),
});

const resultText = value => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

export function createInvoiceFollowupMcpHandler({ name, run, origin }) {
  return createMcpHandler(() => {
    const server = new McpServer({ name, version: '0.1.0' });
    const previewSchema = followupInputSchema.extend({ open_invoices: z.array(invoice).max(10) });
    server.registerTool('preview_invoice_followup_queue', {
      description: 'Free trial: build a review-only follow-up queue for up to 10 open invoices. It respects promised payment dates and pauses invoices after the configured chase limit. It never sends email.',
      inputSchema: previewSchema,
    }, async input => {
      try { return resultText(run(input)); }
      catch (error) { return { ...resultText({ error: error.message }), isError: true }; }
    });

    server.registerTool('create_invoice_followup_checkout', {
      description: 'Create a CAD $0.50 Stripe Checkout session for the full invoice follow-up queue. This does not charge until the user completes Stripe Checkout.',
      inputSchema: followupInputSchema,
    }, async input => {
      if (!env.STRIPE_SECRET_KEY) return { ...resultText({ error: 'Stripe is not configured for this service.' }), isError: true };
      try {
        const checkout = await createStripeCheckoutSession({ input, origin, secretKey: env.STRIPE_SECRET_KEY, productName: name });
        return resultText(checkout);
      } catch (error) { return { ...resultText({ error: error.message }), isError: true }; }
    });

    server.registerTool('retrieve_paid_invoice_followup_queue', {
      description: 'Retrieve the full follow-up queue after Stripe confirms the Checkout session is paid for this exact input.',
      inputSchema: { input: followupInputSchema, session_id: z.string().regex(/^cs_(test_|live_)?[A-Za-z0-9]+$/) },
    }, async ({ input, session_id: sessionId }) => {
      if (!env.STRIPE_SECRET_KEY) return { ...resultText({ error: 'Stripe is not configured for this service.' }), isError: true };
      try {
        const result = await retrieveStripePaidReport({ input, sessionId, secretKey: env.STRIPE_SECRET_KEY, productName: name, run });
        return resultText(result);
      } catch (error) { return { ...resultText({ error: error.message }), isError: true }; }
    });
    return server;
  }, { route: '/mcp', legacy: 'stateless' });
}
