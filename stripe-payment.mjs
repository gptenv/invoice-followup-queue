const PRICE_CENTS = 50;
const CURRENCY = 'cad';

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stable(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}

export async function hashReport(input) {
  const bytes = new TextEncoder().encode(stable(input));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join('');
}

async function stripeJson(url, secretKey, init, fetcher) {
  if (!secretKey) throw new Error('Stripe is not configured.');
  const response = await fetcher(url, { ...init, headers: { Authorization: `Bearer ${secretKey}`, ...(init?.headers ?? {}) } });
  const data = await response.json();
  if (!response.ok) throw new Error(data?.error?.message ?? `Stripe returned ${response.status}.`);
  return data;
}

export async function createStripeCheckoutSession({ input, origin, secretKey, productName, fetcher = fetch }) {
  const reportHash = await hashReport(input);
  const form = new URLSearchParams({
    mode: 'payment',
    success_url: `${origin}/stripe/return?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/payments?cancelled=1`,
    client_reference_id: reportHash,
    'line_items[0][price_data][currency]': CURRENCY,
    'line_items[0][price_data][unit_amount]': String(PRICE_CENTS),
    'line_items[0][price_data][product_data][name]': `${productName} report`,
    'line_items[0][quantity]': '1',
    'metadata[report_hash]': reportHash,
    'metadata[product_name]': productName,
  });
  const session = await stripeJson('https://api.stripe.com/v1/checkout/sessions', secretKey, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: form,
  }, fetcher);
  if (typeof session.url !== 'string' || typeof session.id !== 'string') throw new Error('Stripe returned an incomplete Checkout session.');
  return { checkout_url: session.url, session_id: session.id, report_hash: reportHash, currency: CURRENCY, amount_cents: PRICE_CENTS };
}

export async function retrieveStripePaidReport({ input, sessionId, secretKey, productName, run, fetcher = fetch }) {
  if (typeof sessionId !== 'string' || !/^cs_(test_|live_)?[A-Za-z0-9]+$/.test(sessionId)) throw new Error('Invalid checkout session id.');
  const session = await stripeJson(`https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(sessionId)}`, secretKey, undefined, fetcher);
  const reportHash = await hashReport(input);
  if (session.payment_status !== 'paid' || session.status !== 'complete' || session.currency !== CURRENCY || session.amount_total !== PRICE_CENTS || session.metadata?.report_hash !== reportHash || session.metadata?.product_name !== productName) {
    throw new Error('Payment is incomplete or does not match this report input.');
  }
  return run(input);
}

export const stripePrice = { currency: CURRENCY, amountCents: PRICE_CENTS };
