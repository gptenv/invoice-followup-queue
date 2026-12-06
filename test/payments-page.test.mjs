import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPaymentPage } from '../payment-page.mjs';

test('payment page lists manual payment options and explains handling', () => {
  const html = buildPaymentPage({ name: 'Payout Reconciler', price: '0.04' });
  assert.match(html, /0x8CDcbCAC0453b1e94aFf0DDB552d409fea6b7F9F/);
  assert.match(html, /bc1q7x4n86m5u8lkekzlqjwqnx2fdjdzm0elgwuud5/);
  assert.match(html, /jeremy@jeremycarter\.ca/);
  assert.match(html, /not automatically verified or credited/);
  assert.match(html, /Stripe checkout is not currently configured/);
  assert.doesNotMatch(html, /POST \/v1\/stripe-checkout/);
  assert.match(buildPaymentPage({ name: '<script>', price: '0.04' }), /&lt;script&gt;/);
});

test('payment page advertises checkout only when configured', () => {
  const html = buildPaymentPage({ name: 'Payout Reconciler', price: '0.04', stripeConfigured: true });
  assert.match(html, /POST \/v1\/stripe-checkout/);
  assert.match(html, /CAD \$0\.50/);
  assert.doesNotMatch(html, /not currently configured/);
});
