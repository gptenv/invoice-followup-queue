# Invoice Follow-up Queue

A stateless daily review queue for freelancers and small teams working from an open-invoice export. It respects a client's promised payment date, spaces follow-ups, drafts short messages for human review, and pauses after a configurable chase limit. It never sends email, connects to invoicing software, or stores submitted invoice data.

The opportunity came from freelancers describing the lost work after an invoice is overdue: remembering who was contacted, when a client promised to pay, and what the next step should be. Existing tools already automate invoice reminders; this service is a lightweight, privacy-first queue for people who want to review each action and keep their data in their own spreadsheet. It is not a claim that invoice-follow-up software is a new category.

## Trial and paid use

- Free MCP trial: `preview_invoice_followup_queue`, up to 10 invoices per run.
- Full queue: `POST /v1/queue`, 0.04 USDC on Base using x402.
- Stripe checkout: CAD $0.50 per full queue, when `STRIPE_SECRET_KEY` is configured; payment is checked against the exact request before the result is returned.
- Manual EVM, Bitcoin, Interac e-Transfer, and PayPal instructions are available at `/payments`. Manual transfers are reviewed by a person and are not automatically credited to a request.

Stripe checkout remains disabled until the operator configures the SaladFinder Stripe secret. The application does not store invoice rows or checkout reports.

## Request example

```json
{
  "as_of_date": "2026-12-06",
  "first_nudge_after_days": 3,
  "repeat_every_days": 7,
  "max_chases": 3,
  "open_invoices": [
    {
      "invoice_id": "INV-204",
      "client_name": "Northstar Studio",
      "contact_name": "Morgan",
      "contact_email": "morgan@example.test",
      "amount_due_cents": 48000,
      "currency": "CAD",
      "due_date": "2026-12-01",
      "chase_count": 0
    }
  ]
}
```

Use `/example` for a worked request and response. Amounts are integer minor units. Only include unpaid invoices. Use `last_contacted_date`, `promised_date`, and `chase_count` to preserve the current status from your own spreadsheet. If currencies differ, the service omits combined totals.

## Queue rules

- The first nudge becomes eligible on the due date plus `first_nudge_after_days` (default 3).
- Later nudges are spaced by `repeat_every_days` from the last contact date (default 7).
- A promised date postpones the next action until at least the day after the promise.
- Once `max_chases` is reached (default 3), the invoice is moved to `escalation_required` for a human decision; no message is drafted.
- All suggested copy is a neutral draft. Review it and verify payment status before sending.

This is not debt collection or legal advice. It does not decide whether late fees, work pauses, or escalation are appropriate.

## API and MCP

- MCP endpoint: `/mcp`
- REST endpoint: `POST /v1/queue`
- OpenAPI: `/openapi.json`
- Payment options: `/payments`
- Health: `/health`

An unsigned REST request returns an x402 quote. Only submit invoice information you are authorized to process. Processing is in memory and no row data is retained.

## Development

```sh
npm ci
npm test
npm run build
npx wrangler deploy
```

## Demand signals and alternatives

- [Freelancers discuss promised dates and tracking the next follow-up](https://www.indiehackers.com/post/im-testing-a-simple-tool-for-freelancers-who-struggle-with-unpaid-invoices-0f65288673) (2026). This is a product-research thread, not proof of paid demand.
- [Chasivo's freelancer invoice chasing workflow](https://chasivo.com/invoice-chasing-for-freelancers/) shows that direct competitors exist and bundle reminders with integrations and sending. This queue stays stateless and review-only.

## License

MIT. See [LICENSE](LICENSE).
