---
name: invoice-followup-queue
description: Use when a user wants to prioritize unpaid invoices, account for promised payment dates, or draft a short follow-up message for human review.
---

# Invoice Follow-up Queue

Use `preview_invoice_followup_queue` first for a free trial with up to 10 open invoices. For a larger list, explain the CAD $0.50 checkout tool and retrieve results only after Stripe confirms payment. Never claim that an email was sent; this service only creates drafts and a review queue.

## Prepare rows

- Include only invoices that are still unpaid.
- Include `as_of_date` and each invoice's ID, client name, open amount in integer minor units, and due date.
- Preserve `last_contacted_date`, `promised_date`, and `chase_count` from your tracker so the schedule is accurate.
- Keep currencies separate. The service omits aggregate totals when multiple currencies are present.

## Explain the queue

- `due_today` contains drafts that a person may review and send.
- `waiting` includes the next eligible action date, including when a promised date postpones contact.
- `not_due` contains future-due invoices.
- `escalation_required` pauses message drafting after the configured chase count.
- Verify payment status and every detail before sending. This is not collections or legal advice.
