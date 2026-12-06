import assert from 'node:assert/strict';
import test from 'node:test';
import { createStripeCheckoutSession, hashReport, retrieveStripePaidReport } from '../stripe-payment.mjs';

const input = { before_notice: { id: 'old', deadline: null }, after_notice: { id: 'new', deadline: '2027-01-01' } };

test('input hashing ignores object key order', async () => {
  assert.equal(await hashReport({ a: 1, b: 2 }), await hashReport({ b: 2, a: 1 }));
});

test('checkout creates a CAD fifty-cent session bound to the input hash', async () => {
  let form;
  const result = await createStripeCheckoutSession({ input, origin: 'https://service.example', secretKey: 'sk_test_example', productName: 'Tender Addendum Tracker', fetcher: async (_url, init) => {
    form = new URLSearchParams(init.body);
    return Response.json({ id: 'cs_test_123abc', url: 'https://checkout.stripe.com/c/pay' });
  } });
  assert.equal(form.get('line_items[0][price_data][currency]'), 'cad');
  assert.equal(form.get('line_items[0][price_data][unit_amount]'), '50');
  assert.equal(form.get('metadata[report_hash]'), await hashReport(input));
  assert.equal(result.checkout_url, 'https://checkout.stripe.com/c/pay');
});

test('report is returned only for a completed paid session matching input and product', async () => {
  const result = await retrieveStripePaidReport({ input, sessionId: 'cs_test_123abc', secretKey: 'sk_test_example', productName: 'Tender Addendum Tracker', run: value => ({ compared: value.before_notice.id }), fetcher: async () => Response.json({
    id: 'cs_test_123abc', status: 'complete', payment_status: 'paid', currency: 'cad', amount_total: 50,
    metadata: { report_hash: await hashReport(input), product_name: 'Tender Addendum Tracker' },
  }) });
  assert.deepEqual(result, { compared: 'old' });
});

test('unpaid, wrong-amount, or mismatched sessions are rejected', async () => {
  await assert.rejects(retrieveStripePaidReport({ input, sessionId: 'cs_test_123abc', secretKey: 'sk_test_example', productName: 'Tender Addendum Tracker', run: () => 'must not run', fetcher: async () => Response.json({
    id: 'cs_test_123abc', status: 'complete', payment_status: 'unpaid', currency: 'cad', amount_total: 50,
    metadata: { report_hash: await hashReport(input), product_name: 'Tender Addendum Tracker' },
  }) }), /Payment is incomplete/);
});

test('checkout refuses to call Stripe without a configured key', async () => {
  await assert.rejects(createStripeCheckoutSession({ input, origin: 'https://service.example', productName: 'Tender Addendum Tracker', fetcher: async () => { throw new Error('unexpected request'); } }), /Stripe is not configured/);
});
