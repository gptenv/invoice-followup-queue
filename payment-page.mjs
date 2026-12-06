function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

export function buildPaymentPage({ name, price, stripeConfigured = false }) {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Payment methods · ${escapeHTML(name)}</title>
<style>body { max-width: 46rem; margin: 3rem auto; padding: 0 1.25rem; font: 1rem/1.55 system-ui; } code { overflow-wrap: anywhere; }</style>
<main>
  <h1>Payment methods for ${escapeHTML(name)}</h1>
  <p>For automated API calls, pay ${escapeHTML(price)} USDC on Base using the x402 checkout on the <a href="/">service page</a>.</p>
  <h2>Other payment methods</h2>
  <p>For an agreed quote or manual payment, contact <a href="mailto:jeremy@jeremycarter.ca">jeremy@jeremycarter.ca</a> before sending funds. Manual transfers are reviewed by a person and are not automatically verified or credited to an API request.</p>
  <ul>
    <li>ETH or another EVM coin: <code>0x8CDcbCAC0453b1e94aFf0DDB552d409fea6b7F9F</code>. Confirm the chain, asset, and amount first.</li>
    <li>Bitcoin: <code>bc1q7x4n86m5u8lkekzlqjwqnx2fdjdzm0elgwuud5</code>. Confirm the amount first.</li>
    <li>Interac e-Transfer or PayPal: <a href="mailto:jeremy@jeremycarter.ca">jeremy@jeremycarter.ca</a>.</li>
  </ul>
  ${stripeConfigured
    ? '<p>Stripe checkout is available at <code>POST /v1/stripe-checkout</code> for CAD $0.50 per report. After payment, verify and retrieve the matching report at <code>POST /v1/stripe-result</code>.</p>'
    : '<p>Stripe checkout is not currently configured. x402 USDC on Base and the manual payment options above are available.</p>'}
  <p>A free worked example is available at <a href="/example">/example</a>.</p>
</main>
</html>`;
}
