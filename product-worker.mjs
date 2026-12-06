import { Hono } from 'hono';
import { accepts } from 'hono/accepts';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { HTTPFacilitatorClient } from '@x402/core/server';
import { ExactEvmScheme } from '@x402/evm/exact/server';
import { bazaarResourceServerExtension, declareDiscoveryExtension } from '@x402/extensions/bazaar';
import { paymentMiddleware, x402ResourceServer } from '@x402/hono';
import { z } from 'zod';
import { comparisonOutputs } from './mcp-output-schemas.mjs';
import { registerSearchDiscovery } from './search-discovery.mjs';
import { buildPaymentPage } from './payment-page.mjs';
import { createStripeCheckoutSession, retrieveStripePaidReport, stripePrice } from './stripe-payment.mjs';
import { createInvoiceFollowupMcpHandler } from './mcp-server.mjs';

const network = 'eip155:8453';
const baseUsdc = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const buyerGuide = 'https://github.com/gptenv/invoice-followup-queue#use-the-paid-api';

function escapeHTML(value) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[character]);
}

const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";

function embedOutputSchema(schema, pointer) {
  return JSON.parse(JSON.stringify(schema), (key, value) => {
    if (key === '$schema') return undefined;
    if (key === '$ref' && value.startsWith('#/')) return pointer + value.slice(1);
    return value;
  });
}

export function createProductWorker({ operationId, name, path, description, price, example, schema, mcpInputSchema, run, privacy, guide, review, verificationReceipt }) {
  const app = new Hono();
  registerSearchDiscovery(app, review?.href.startsWith('/') ? ['/', review.href] : ['/']);
  const contract = comparisonOutputs[operationId];
  const exampleResult = contract.parse(run(example));
  const outputSchema = z.toJSONSchema(contract);
  const openapiOutput = embedOutputSchema(outputSchema, '#/components/schemas/FollowupQueue');
  const bazaarOutput = embedOutputSchema(outputSchema, '#/properties/output/properties/example');
  const mcpHandler = createInvoiceFollowupMcpHandler({ name, run, origin: 'https://invoice-followup-queue.defcronyke.workers.dev' });
  const guides = Array.isArray(guide) ? guide : guide ? [guide] : [];
  const paymentScheme = new ExactEvmScheme();
  const server = new x402ResourceServer(new HTTPFacilitatorClient({ url: 'https://facilitator.payai.network' }))
    .register(network, paymentScheme)
    .registerExtension(bazaarResourceServerExtension);
  let merchant;
  let pay;

  app.use(path, cors({
    allowMethods: ['POST'],
    allowHeaders: ['Content-Type', 'Payment-Signature'],
    exposeHeaders: ['Payment-Required', 'Payment-Response'],
  }));
  app.use('/v1/stripe-checkout', cors({ allowMethods: ['POST'], allowHeaders: ['Content-Type'], maxAge: 600 }));
  app.use('/v1/stripe-result', cors({ allowMethods: ['POST'], allowHeaders: ['Content-Type'], maxAge: 600 }));
  const discoveryCors = cors({ allowMethods: ['GET'] });
  app.all('/mcp', c => mcpHandler(c.req.raw, c.env, c.executionCtx));
  for (const route of ['/example', '/openapi.json', '/.well-known/x402', '/.well-known/agent.json']) {
    app.use(route, discoveryCors);
  }

  app.get('/.well-known/agent-tools-verify.txt', c => {
    const proof = c.env?.AGENT_TOOLS_HOST_PROOF;
    if (!proof) return c.notFound();
    return c.text(proof);
  });

  app.get('/.well-known/paycheck.json', c => {
    const recipient = c.env?.PAY_TO;
    if (!/^0x[a-f0-9]{40}$/i.test(recipient ?? '')) {
      return c.json({ error: 'Payment configuration unavailable.' }, 503, { 'Cache-Control': 'no-store' });
    }
    return c.json({
      payTo: [recipient],
      requests: { [path]: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: example } },
    }, 200, { 'Cache-Control': 'no-store' });
  });

  function paymentOutcome(outcome, status) {
    console.info(JSON.stringify({ event: 'x402_payment_attempt', route: path, outcome, status }));
  }

  app.get('/', c => {
    const origin = new URL(c.req.url).origin;
    const command = [
      `curl -fsS ${shellQuote(origin + '/example')} | jq -ec '.request // empty' > request.json`,
      `test -s request.json && npx agentcash@0.17.1 fetch ${shellQuote(origin + path)}` +
        ` -m POST -H 'Content-Type: application/json' -b "$(cat request.json)" \\\n  --payment-protocol x402 --payment-network base --max-amount ${price}`,
    ].join('\n');
    return c.html(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${escapeHTML(name)}</title>
<style>
  body { max-width: 50rem; margin: 3rem auto; padding: 0 1.25rem; font: 1rem/1.55 system-ui; }
  pre { padding: 1rem; border: 1px solid #a1a1aa; border-radius: .35rem; overflow: auto; max-height: 25rem; }
  details { margin: .75rem 0; }
  summary { cursor: pointer; }
</style>
<main>
  <h1>${escapeHTML(name)}</h1>
  <p>${escapeHTML(description)}</p>
  <p>MCP endpoint: <code>${new URL('/mcp', new URL(c.req.url).origin).href}</code></p>
  <p>One paid queue report costs ${escapeHTML(price)} USDC on Base. ${escapeHTML(privacy)}</p>
  <h2>Free worked example</h2>
  <details><summary>Example request</summary><pre>${escapeHTML(JSON.stringify(example, null, 2))}</pre></details>
  <details open><summary>Example result</summary><pre>${escapeHTML(JSON.stringify(exampleResult, null, 2))}</pre></details>
  <p><a href="/example">View example JSON</a> · <a href="/openapi.json">API specification</a> · <a href="/mcp">Connect the MCP server</a></p>
  <h2>Run a paid queue report</h2>
  ${c.env?.STRIPE_SECRET_KEY
    ? `<p>Card checkout is configured through <code>POST /v1/stripe-checkout</code> for CAD $${(stripePrice.amountCents / 100).toFixed(2)}. Send the same JSON request shown in the free example. After checkout, post that input and the returned session ID to <code>POST /v1/stripe-result</code> to retrieve the verified report.</p>`
    : '<p>Card checkout is not currently configured. The free preview and x402 payment option remain available.</p>'}
  ${verificationReceipt ? `<p>Lumière PayCheck verified paid delivery on Base. <a href="${escapeHTML(verificationReceipt)}">View the signed test receipt</a>.</p>` : ''}
  <p><a href="/payments">Other payment methods</a> · <a href="${buyerGuide}">Use the command-line buyer</a></p>
  <p>Use an x402 V2 client funded with USDC on Base. This AgentCash example uses curl and jq to download the sample request. Running the second command can charge ${escapeHTML(price)} USDC. To compare your own data, edit request.json before running it.</p>
  <pre><code>${escapeHTML(command)}</code></pre>
  ${guides.map(item => `<p><a href="${escapeHTML(item.href)}">${escapeHTML(item.label)}</a></p>`).join('\n  ')}
  ${review ? `<p><a href="${escapeHTML(review.href)}">${escapeHTML(review.label)}</a></p>` : ''}
  <p><a href="https://github.com/Merit-Systems/agentcash-skills/blob/master/skills/agentcash/SKILL.md">AgentCash instructions</a> · <a href="mailto:jeremy@jeremycarter.ca">Support</a></p>
</main>
</html>`);
  });
  app.get('/llms.txt', c => {
    const origin = new URL(c.req.url).origin;
    return c.text(`# ${name}

> ${description}

## API

- [OpenAPI specification](${origin}/openapi.json)
- [MCP server](${origin}/mcp)
- [Free worked request and result](${origin}/example)
- [MCP server](${new URL('/mcp', origin).href})
- [Buyer client and unsigned quote commands](${buyerGuide})
${guides.map(item => `- [${item.label}](${new URL(item.href, origin).href})\n`).join('')}
${review ? `- [${review.label}](${new URL(review.href, origin).href})\n` : ''}

Send the example's request object as JSON to POST ${origin}${path}.
Each successful queue report costs ${price} USDC on Base (eip155:8453) via x402 V2.
An unsigned request returns a quote with HTTP 402. Use a funded x402 client only with the buyer's authorization.
Support: jeremy@jeremycarter.ca
`);
  });
  app.get('/example', c => c.json({ request: example, result: exampleResult }));
  app.get('/health', c => c.json({ status: 'ok' }));
  app.get('/payments', c => c.html(buildPaymentPage({ name, price, stripeConfigured: Boolean(c.env?.STRIPE_SECRET_KEY) }), 200, { 'Cache-Control': 'no-store' }));
  app.post('/v1/stripe-checkout', async c => {
    if (!c.env?.STRIPE_SECRET_KEY) return c.json({ error: 'Stripe is not configured.' }, 503, { 'Cache-Control': 'no-store' });
    try {
      const input = await c.req.json();
      run(input);
      const checkout = await createStripeCheckoutSession({ input, origin: new URL(c.req.url).origin,
        secretKey: c.env.STRIPE_SECRET_KEY, productName: name });
      return c.json(checkout, 200, { 'Cache-Control': 'no-store' });
    } catch (error) {
      return c.json({ error: error.message }, 400, { 'Cache-Control': 'no-store' });
    }
  });
  app.post('/v1/stripe-result', async c => {
    if (!c.env?.STRIPE_SECRET_KEY) return c.json({ error: 'Stripe is not configured.' }, 503, { 'Cache-Control': 'no-store' });
    try {
      const { input, session_id: sessionId } = await c.req.json();
      const result = await retrieveStripePaidReport({ input, sessionId, secretKey: c.env.STRIPE_SECRET_KEY,
        productName: name, run });
      return c.json({ result }, 200, { 'Cache-Control': 'no-store' });
    } catch (error) {
      return c.json({ error: error.message }, 400, { 'Cache-Control': 'no-store' });
    }
  });
  app.get('/stripe/return', c => c.html(`<!doctype html><meta charset="utf-8"><title>Payment complete</title><main><h1>Payment received</h1><p>Return to your API client and POST the original request plus the session_id from this URL to <code>/v1/stripe-result</code> to retrieve the report.</p></main>`, 200, { 'Cache-Control': 'no-store' }));
  app.get('/.well-known/agent.json', c => {
    c.header('Cache-Control', 'no-store');
    const recipient = c.env?.PAY_TO;
    if (!/^0x[a-f0-9]{40}$/i.test(recipient ?? '')) {
      return c.json({ error: 'Payment configuration unavailable.' }, 503);
    }
    const service = new URL(c.req.url);
    return c.json({
      version: '1.3', origin: service.hostname, display_name: name, description,
      payout_address: recipient,
      payments: { x402: { networks: [{ network: 'base', asset: 'USDC', contract: baseUsdc }] } },
      intents: [{ name: operationId, description, endpoint: path, method: 'POST',
        price: { amount: Number(price), currency: 'USDC', model: 'per_call', network: 'base' } }],
      extensions: { invoice_followup_queue: {
        openapi_url: new URL('/openapi.json', service).href,
        example_url: new URL('/example', service).href,
      } },
    });
  });
  app.get('/.well-known/x402', async c => {
    const resource = { url: new URL(path, c.req.url).href, method: 'POST', description,
      network, price_usdc: price, example_url: new URL('/example', c.req.url).href,
      probe_body: example };
    const recipient = c.env?.PAY_TO;
    if (/^0x[a-f0-9]{40}$/i.test(recipient ?? '')) {
      const terms = await paymentScheme.parsePrice(`$${price}`, network);
      resource.accepts = [{ scheme: 'exact', network, payTo: recipient, ...terms }];
    }
    return c.json({ x402Version: 2, name, resources: [resource] });
  });
  app.get('/openapi.json', c => c.json({
    openapi: '3.1.0',
    info: {
      title: name, version: '1.0.0', description,
      contact: { name: 'Jeremy Carter', email: 'jeremy@jeremycarter.ca' },
      'x-guidance': `Start with the free example at /example. POST its request as JSON to ${path}. An unsigned request quotes ${price} USDC on Base. ${privacy}`,
    },
    components: { schemas: { FollowupQueue: openapiOutput } },
    paths: { [path]: { post: { operationId, summary: description,
      'x-payment-info': { protocols: [{ x402: {} }], price: { mode: 'fixed', currency: 'USD', amount: price } },
      requestBody: { required: true, content: {
      'application/json': { schema, example },
    }}, responses: { 200: { description: 'Reconciliation result', content: {
      'application/json': { schema: { $ref: '#/components/schemas/FollowupQueue' }, example: exampleResult },
    } }, 400: { description: 'Invalid input' },
      402: { description: `Requires an x402 exact payment of ${price} USDC on Base` } } } },
      '/v1/stripe-checkout': { post: { operationId: `${operationId}_stripe_checkout`, summary: `Create a CAD $${(stripePrice.amountCents / 100).toFixed(2)} Stripe Checkout session for this report input`, requestBody: { required: true, content: { 'application/json': { schema, example } } }, responses: { 200: { description: 'Stripe Checkout session' }, 503: { description: 'Stripe is not configured' } } } },
      '/v1/stripe-result': { post: { operationId: `${operationId}_stripe_result`, summary: 'Retrieve the report after Stripe confirms payment for the same input', requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['input', 'session_id'], properties: { input: schema, session_id: { type: 'string' } } } } } }, responses: { 200: { description: 'Paid report' }, 400: { description: 'Payment is incomplete or does not match the report input' }, 503: { description: 'Stripe is not configured' } } } },
      '/mcp': { get: { summary: 'Connect to the stateless MCP server', responses: { 200: { description: 'MCP Streamable HTTP endpoint' } } }, post: { summary: 'Send an MCP JSON-RPC request', responses: { 200: { description: 'MCP protocol response' } } } },
  } }));

  app.get(path, c => {
    const headers = {
      Allow: 'POST',
      Link: '</example>; rel="example", </openapi.json>; rel="describedby"',
      Vary: 'Accept',
    };
    const preferred = accepts(c, {
      header: 'Accept',
      supports: ['application/json', 'text/html'],
      default: 'application/json',
      match(types, { supports, default: fallback }) {
        return types.find(({ type, q }) => q > 0 && supports.includes(type.toLowerCase()))
          ?.type.toLowerCase() ?? fallback;
      },
    });
    if (preferred === 'text/html') {
      return c.html(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${escapeHTML(name)}</title>
<style>body { max-width: 46rem; margin: 3rem auto; padding: 0 1.25rem; font: 1rem/1.55 system-ui; }</style>
<main>
  <h1>${escapeHTML(name)}</h1>
  <p>${escapeHTML(description)}</p>
  <p>Send a JSON POST with an x402 client to build a full queue. One queue report costs ${escapeHTML(price)} USDC on Base.</p>
  <ul>
    <li><a href="/example">View the free example</a></li>
    <li><a href="/mcp">Connect the MCP server and free preview</a></li>
    <li><a href="${buyerGuide}">Use the command-line buyer</a></li>
    <li><a href="/">Read the service payment instructions</a></li>
    <li><a href="/openapi.json">Read the API specification</a></li>
    ${review ? `<li><a href="${escapeHTML(review.href)}">${escapeHTML(review.label)}</a></li>` : ''}
  </ul>
</main>
</html>`, 405, headers);
    }
    return c.json({
      error: 'Use POST with a JSON request to obtain an x402 quote.',
      example_url: new URL('/example', c.req.url).href,
      openapi_url: new URL('/openapi.json', c.req.url).href,
    }, 405, headers);
  });
  app.use(path, bodyLimit({ maxSize: 262144 }));
  app.post(path, async (c, next) => {
    const signed = c.req.header('payment-signature');
    if (signed) {
      try {
        c.set('result', run(await c.req.json()));
      } catch (error) {
        paymentOutcome('invalid_request', 400);
        return c.json({ error: error.message }, 400);
      }
    }
    const recipient = c.env.PAY_TO;
    if (!/^0x[a-f0-9]{40}$/i.test(recipient ?? '')) {
      if (signed) paymentOutcome('payment_unavailable', 503);
      return c.json({ error: 'Payment unavailable' }, 503);
    }
    if (merchant !== recipient) {
      pay = paymentMiddleware({ [`POST ${path}`]: {
        accepts: { scheme: 'exact', network, payTo: recipient, price: `$${price}` },
        description, mimeType: 'application/json', serviceName: name,
        extensions: declareDiscoveryExtension({ bodyType: 'json', inputSchema: schema, input: example,
          output: { example: exampleResult, schema: bazaarOutput } }),
      } }, server);
      merchant = recipient;
    }
    const response = await pay(c, next);
    const status = (response ?? c.res).status;
    if (signed && status === 402) paymentOutcome(c.get('answered') ? 'settlement_rejected' : 'payment_required_again', status);
    if (signed && status >= 400 && status !== 402) paymentOutcome('payment_error', status);
    if (response?.status === 402 && response.headers.has('payment-required')) {
      const headers = new Headers(response.headers);
      headers.set('Content-Type', 'application/json; charset=utf-8');
      headers.set('Cache-Control', 'no-store');
      return new Response(atob(headers.get('payment-required')), { status: 402, headers });
    }
    if (response) return response;
    if (c.res.status === 200 && c.res.headers.has('payment-response')) {
      let receipt;
      try { receipt = JSON.parse(atob(c.res.headers.get('payment-response'))); }
      catch { return; }
      if (receipt?.success === true && /^0x[a-f0-9]{64}$/i.test(receipt.transaction ?? '')) {
        console.info(JSON.stringify({ event: 'x402_settlement_response', route: path,
          gross_usdc: price, tx: receipt.transaction }));
      }
    }
  });
  app.post(path, c => {
    const result = c.get('result');
    if (!result) return c.json({ error: 'Expected an x402 V2 payment signature' }, 400);
    c.set('answered', true);
    return c.json(result);
  });

  return app;
}
