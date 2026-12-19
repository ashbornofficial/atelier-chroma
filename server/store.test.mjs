import { createHmac, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import test from 'node:test';
import Stripe from 'stripe';
import { createStoreApp } from './app.mjs';
import { hashPassword } from './auth.mjs';
import { getSettings, openStore } from './database.mjs';
import { configurePayments } from './payments.mjs';
import { DEFAULT_VARIANT } from '../src/store/model.ts';

const address = {
  name: 'Test Customer', phone: '+91 9876543210', line1: 'Example Road 20', line2: '',
  city: 'Pune', region: 'Maharashtra', postalCode: '411001', country: 'India',
};
const item = { printId: 0, ...DEFAULT_VARIANT, paper: 'Fine Art Paper', frame: 'Classic Frame', qty: 2 };
const password = 'Test password used only by integration checks';

async function start(options) {
  const store = await createStoreApp({ staticRoot: null, ...options });
  const server = await new Promise(resolve => {
    const listener = store.app.listen(0, '127.0.0.1', () => resolve(listener));
  });
  const base = `http://127.0.0.1:${server.address().port}/api`;
  async function request(path, { method, body, cookie, status = 200, headers = {} } = {}) {
    const response = await fetch(base + path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'),
      headers: { ...(cookie ? { cookie } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = response.headers.get('content-type')?.includes('application/pdf')
      ? Buffer.from(await response.arrayBuffer()) : await response.json();
    if (status !== null) assert.equal(response.status, status, JSON.stringify(data));
    return { data, status: response.status, cookie: response.headers.get('set-cookie')?.split(';')[0] };
  }
  return { ...store, request, async stop() {
    await new Promise(resolve => server.close(resolve));
    await store.close();
  } };
}

async function seedUsers(store) {
  store.db.prepare("INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, 'admin')")
    .run('Store Admin', 'admin@example.test', await hashPassword(password));
  const admin = (await store.request('/login', { body: { email: 'admin@example.test', password } })).cookie;
  const buyer = (await store.request('/register', { body: { name: 'Test Customer', email: 'buyer@example.test', password }, status: 201 })).cookie;
  return { admin, buyer };
}

async function checkout(store, buyer, method, requestKey = randomUUID()) {
  const { data: { quote } } = await store.request('/quote', { body: { items: [item] } });
  const body = { address, items: [item], method, requestKey, expectedTotal: quote.total, currency: quote.currency };
  const result = await store.request('/orders', { body, cookie: buyer, status: 201 });
  return { order: result.data.order, body };
}

test('COD, variant totals, stable order snapshots, account permissions and invoices survive SQLite restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'satinade-test-'));
  const database = join(dir, 'test.sqlite');
  let store = await start({ database, env: {} });
  try {
    const { admin, buyer } = await seedUsers(store);
    await store.request('/admin/settings', { cookie: buyer, status: 403 });
    const { order, body } = await checkout(store, buyer, 'cod');
    assert.equal(order.quote.lines[0].unitPrice, 840000);
    assert.equal(order.quote.total, 1694900);
    assert.equal(order.paymentStatus, 'unpaid');
    await store.request(`/orders/${order.id}/invoice`, { cookie: buyer, status: 409 });
    assert.equal((await store.request('/orders', { body, cookie: buyer })).data.order.id, order.id);
    await store.request('/orders', { body: { ...body, address: { ...address, name: 'Changed' } }, cookie: buyer, status: 409 });
    await store.request('/orders', { body: { ...body, requestKey: randomUUID(), expectedTotal: 1 }, cookie: buyer, status: 409 });
    await store.request('/orders', { body: { ...body, requestKey: randomUUID(), items: [item, item] }, cookie: buyer, status: 400 });
    const other = (await store.request('/register', { body: { name: 'Other Customer', email: 'other@example.test', password }, status: 201 })).cookie;
    await store.request(`/orders/${order.id}`, { cookie: other, status: 404 });
    await store.request('/logout', { body: {}, cookie: other });
    await store.request('/orders', { cookie: other, status: 401 });
    await store.request('/orders', { body, cookie: buyer, headers: { origin: 'https://unrelated.example' }, status: 403 });

    const { data: { settings } } = await store.request('/admin/settings', { cookie: admin });
    settings.products[0].price += 10000;
    await store.request('/admin/settings', { method: 'PUT', body: settings, cookie: admin });
    for (const status of ['processing', 'shipped', 'delivered']) {
      await store.request(`/admin/orders/${order.id}`, {
        method: 'PUT', cookie: admin, body: { status, carrier: 'Local courier', trackingCode: 'TEST-42', confirmPayment: status === 'delivered' },
      });
    }
    assert.equal((await store.request(`/orders/${order.id}/invoice`, { cookie: buyer })).data.subarray(0, 5).toString(), '%PDF-');
    assert.equal(store.db.prepare('SELECT COUNT(*) AS count FROM outbox WHERE order_id = ?').get(order.id).count, 3);
    await store.stop();
    store = await start({ database, env: {} });
    const { data } = await store.request(`/orders/${order.id}`, { cookie: buyer });
    assert.equal(data.order.status, 'delivered');
    assert.equal(data.order.paymentStatus, 'paid');
    assert.equal(data.order.trackingCode, 'TEST-42');
    assert.equal(data.order.quote.total, order.quote.total);
  } finally {
    await store.stop();
    await rm(dir, { force: true, recursive: true });
  }
});

test('manual payment instructions, reference and admin confirmation', async () => {
  const store = await start({ database: ':memory:', env: {} });
  try {
    const { admin, buyer } = await seedUsers(store);
    const { data: { settings } } = await store.request('/admin/settings', { cookie: admin });
    assert.deepEqual((await store.request('/catalog')).data.methods.map(method => method.id), ['cod']);
    settings.manualLabel = 'UPI transfer';
    settings.manualInstructions = 'Pay to the demo merchant account and enter the reference.';
    await store.request('/admin/settings', { method: 'PUT', body: settings, cookie: admin });
    assert.equal((await store.request('/catalog')).data.manualInstructions, '');
    const { order } = await checkout(store, buyer, 'manual');
    assert.equal(order.methodLabel, 'UPI transfer');
    assert.equal(order.manualInstructions, settings.manualInstructions);
    await store.request(`/admin/orders/${order.id}`, {
      method: 'PUT', cookie: admin, status: 409,
      body: { status: 'processing', carrier: '', trackingCode: '', confirmPayment: true },
    });
    const { data } = await store.request(`/orders/${order.id}/reference`, { cookie: buyer, body: { reference: 'TEST123' } });
    assert.equal(data.order.paymentStatus, 'review');
    const paid = await store.request(`/admin/orders/${order.id}`, {
      method: 'PUT', cookie: admin, body: { status: 'processing', carrier: '', trackingCode: '', confirmPayment: true },
    });
    assert.equal(paid.data.order.paymentStatus, 'paid');
  } finally { await store.stop(); }
});

test('online callbacks require a verified payment and are idempotent', async () => {
  let creates = 0;
  const adapter = {
    label: 'Test gateway', description: 'Offline test adapter',
    async create({ attemptKey }) {
      creates++;
      return { reference: attemptKey, url: 'https://checkout.example.test/session' };
    },
    async verify({ rawBody, headers }) {
      assert.equal(headers['x-test-adapter'], 'local-fixture');
      return JSON.parse(rawBody);
    },
  };
  const store = await start({
    database: ':memory:',
    env: { APP_URL: 'http://localhost:3000' },
    providers: { onlineAvailable: true, adapters: { custom: adapter } },
  });
  try {
    const { admin, buyer } = await seedUsers(store);
    const { order } = await checkout(store, buyer, 'custom');
    const open = () => store.request(`/orders/${order.id}/pay`, { cookie: buyer, body: {} });
    await Promise.all([open(), open()]);
    assert.equal(creates, 1);
    const deliver = (event, status = 200) => store.request('/webhooks/custom', {
      body: event, headers: { 'x-test-adapter': 'local-fixture' }, status,
    });
    const event = {
      eventId: 'evt_paid', orderId: order.id, reference: order.id + '-1', receipt: 'payment-fixture',
      amount: order.quote.total, currency: order.quote.currency, status: 'paid',
    };
    await store.request('/webhooks/custom', { body: event, status: 400 });
    await deliver({ ...event, amount: 1 }, 400);
    await store.request(`/admin/orders/${order.id}`, {
      method: 'PUT', cookie: admin, status: 409,
      body: { status: 'processing', carrier: '', trackingCode: '', confirmPayment: true },
    });
    assert.equal((await store.request(`/orders/${order.id}`, { cookie: buyer })).data.order.paymentStatus, 'unpaid');
    await deliver(event);
    await deliver(event);
    assert.equal((await store.request(`/orders/${order.id}`, { cookie: buyer })).data.order.paymentStatus, 'paid');
    assert.equal(store.db.prepare("SELECT COUNT(*) AS count FROM outbox WHERE order_id = ? AND kind = 'paid'").get(order.id).count, 1);
  } finally { await store.stop(); }
});

test('Stripe and Razorpay fixtures use the documented signed payload shapes', async () => {
  const env = {
    STRIPE_SECRET_KEY: 'sk_test_fixture', STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
    RAZORPAY_KEY_ID: 'rzp_test_fixture', RAZORPAY_KEY_SECRET: 'test-key', RAZORPAY_WEBHOOK_SECRET: 'test-webhook',
  };
  const { adapters } = await configurePayments(env, 'https://store.example.test');
  const orderId = randomUUID();
  const stripe = new Stripe(env.STRIPE_SECRET_KEY);
  const stripeBody = JSON.stringify({
    id: 'evt_test', type: 'checkout.session.completed',
    data: { object: { id: 'cs_test', metadata: { orderId }, payment_status: 'paid', payment_intent: 'pi_test', amount_total: 50000, currency: 'inr' } },
  });
  const stripeSignature = stripe.webhooks.generateTestHeaderString({ payload: stripeBody, secret: env.STRIPE_WEBHOOK_SECRET });
  const verifiedStripe = await adapters.stripe.verify({ rawBody: Buffer.from(stripeBody), headers: { 'stripe-signature': stripeSignature } });
  assert.deepEqual(verifiedStripe, {
    eventId: 'evt_test', orderId, reference: 'cs_test', receipt: 'pi_test', status: 'paid', amount: 50000, currency: 'INR',
  });
  const razorpayBody = Buffer.from(JSON.stringify({
    event: 'payment_link.paid', payload: {
      payment_link: { entity: { id: 'plink_test', status: 'paid', amount: 50000, amount_paid: 50000, currency: 'INR', notes: { orderId } } },
      payment: { entity: { id: 'pay_test', amount: 50000, currency: 'INR', status: 'captured' } },
    },
  }));
  const signature = createHmac('sha256', env.RAZORPAY_WEBHOOK_SECRET).update(razorpayBody).digest('hex');
  const verifiedRazorpay = await adapters.razorpay.verify({
    rawBody: razorpayBody, headers: { 'x-razorpay-signature': signature, 'x-razorpay-event-id': 'rzp_event' },
  });
  assert.deepEqual(verifiedRazorpay, {
    eventId: 'rzp_event', orderId, reference: 'plink_test', receipt: 'pay_test', status: 'paid', amount: 50000, currency: 'INR',
  });
});

test('SMTP sends order confirmation, a paid PDF invoice and a usable password reset link', async () => {
  const messages = [];
  const mailbox = createServer(socket => {
    socket.setEncoding('utf8');
    socket.write('220 localhost test SMTP\r\n');
    let input = '';
    let mail = [];
    let inData = false;
    socket.on('data', chunk => {
      input += chunk;
      let end;
      while ((end = input.indexOf('\r\n')) >= 0) {
        const line = input.slice(0, end);
        input = input.slice(end + 2);
        if (inData && line === '.') {
          inData = false;
          messages.push(mail.join('\n'));
          mail = [];
          socket.write('250 Queued\r\n');
        } else if (inData) {
          mail.push(line);
        } else if (line === 'DATA') {
          inData = true;
          socket.write('354 Begin message\r\n');
        } else if (line === 'QUIT') socket.end('221 Bye\r\n');
        else socket.write('250 OK\r\n');
      }
    });
  });
  await new Promise(resolve => mailbox.listen(0, '127.0.0.1', resolve));
  const store = await start({
    database: ':memory:',
    env: { APP_URL: 'http://localhost:3000', SMTP_URL: `smtp://127.0.0.1:${mailbox.address().port}`, SMTP_FROM: 'store@example.test' },
  });
  const waitForMessages = async count => {
    for (let i = 0; i < 150 && messages.length < count; i++) await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(messages.length, count);
  };
  try {
    const { admin, buyer } = await seedUsers(store);
    const { order } = await checkout(store, buyer, 'cod');
    await waitForMessages(1);
    assert.match(messages[0], new RegExp(`Subject: Atelier Chroma order ${order.number}`));
    await store.request(`/admin/orders/${order.id}`, {
      method: 'PUT', cookie: admin,
      body: { status: 'processing', carrier: '', trackingCode: '', confirmPayment: true },
    });
    await waitForMessages(2);
    assert.match(messages[1], /Content-Type: application\/pdf/);
    await store.request('/password/reset', { body: { email: 'buyer@example.test' } });
    await waitForMessages(3);
    const reset = messages[2].replace(/=\n/g, '').match(/reset(?:=3D|=)([\w-]{43})/);
    assert.ok(reset);
    await store.request('/password/confirm', { body: { token: reset[1], password: 'New test password 123' } });
    await store.request('/orders', { cookie: buyer, status: 401 });
    await store.request('/password/confirm', { body: { token: reset[1], password }, status: 400 });
    await store.request('/login', { body: { email: 'buyer@example.test', password: 'New test password 123' } });
  } finally {
    await store.stop();
    await new Promise(resolve => mailbox.close(resolve));
  }
});

test('checkout locks promo limits and delivery rates, preserves the snapshot and records order activity', async () => {
  const store = await start({ database: ':memory:', env: {} });
  try {
    const { admin, buyer } = await seedUsers(store);
    const { data: { settings } } = await store.request('/admin/settings', { cookie: admin });
    settings.standardTransit = '3–5 working days';
    settings.expressDelivery = { fee: 34900, transit: '1–2 working days' };
    settings.taxRate = 1000;
    settings.freeShippingMinimum = 1600000;
    await store.request('/admin/settings', { method: 'PUT', body: settings, cookie: admin });

    const promotion = {
      code: 'ATELIER10', kind: 'percent', value: 10, minimum: 1500000,
      currency: 'INR', maxUses: 1, expiresOn: null, active: true,
    };
    await store.request('/admin/coupons', { body: promotion, cookie: buyer, status: 403 });
    await store.request('/admin/coupons', { body: promotion, cookie: admin, status: 201 });
    await store.request('/admin/coupons', { body: promotion, cookie: admin, status: 409 });
    await store.request('/quote', { body: { items: [{ ...item, qty: 1 }], couponCode: promotion.code }, status: 409 });

    const selection = { items: [item], couponCode: 'atelier10', delivery: 'express' };
    const { data: { quote, deliveryOptions } } = await store.request('/quote', { body: selection });
    assert.equal(quote.couponCode, promotion.code);
    assert.equal(quote.discount, 168000);
    assert.equal(quote.tax, 151200);
    assert.equal(quote.shipping, 34900);
    assert.equal(quote.total, 1698100);
    assert.equal(deliveryOptions[0].fee, 14900);
    const checkoutBody = {
      ...selection, address, method: 'cod', requestKey: randomUUID(), expectedTotal: quote.total, currency: 'INR',
    };
    const outcomes = await Promise.all([
      store.request('/orders', { body: checkoutBody, cookie: buyer, status: null }),
      store.request('/orders', { body: { ...checkoutBody, requestKey: randomUUID() }, cookie: buyer, status: null }),
    ]);
    assert.deepEqual(outcomes.map(result => result.status).sort(), [201, 409]);
    const orders = (await store.request('/orders', { cookie: buyer })).data.orders;
    assert.equal(orders.length, 1);
    const order = orders[0];
    const replayKey = store.db.prepare('SELECT request_key FROM orders WHERE id = ?').get(order.id).request_key;
    const replay = await store.request('/orders', { body: { ...checkoutBody, requestKey: replayKey }, cookie: buyer });
    assert.equal(replay.data.order.id, order.id);
    assert.equal(replay.data.order.timeline[0].kind, 'placed');
    await store.request('/quote', { body: selection, status: 409 });

    const editStatus = (id, status, confirmPayment = false) => store.request(`/admin/orders/${id}`, {
      method: 'PUT', cookie: admin, body: { status, confirmPayment, carrier: 'Test courier', trackingCode: 'EXAMPLE-42' },
    });
    await editStatus(order.id, 'cancelled');
    const second = await store.request('/orders', { body: { ...checkoutBody, requestKey: randomUUID() }, cookie: buyer, status: 201 });
    const active = second.data.order;
    await editStatus(active.id, 'processing');
    await editStatus(active.id, 'shipped');
    await editStatus(active.id, 'delivered', true);
    assert.equal((await store.request('/admin/coupons', { cookie: admin })).data.coupons[0].uses, 1);
    const { data: { order: delivered } } = await store.request(`/orders/${active.id}`, { cookie: buyer });
    assert.deepEqual(delivered.timeline.map(event => event.kind), ['placed', 'processing', 'shipped', 'paid', 'delivered']);
    assert.ok(delivered.timeline.every(event => event.occurredAt));
    assert.equal(delivered.quote.delivery.transit, '1–2 working days');
    await store.request(`/orders/${active.id}/invoice`, { cookie: buyer });
    await store.request('/admin/overview?days=7', { cookie: buyer, status: 403 });
    const overview = (await store.request('/admin/overview?days=7', { cookie: admin })).data;
    assert.equal(overview.daily.length, 7);
    assert.equal(overview.totals.placed, 2);
    assert.equal(overview.totals.paid, 1);
    assert.equal(overview.totals.cancelled, 1);
    assert.equal(overview.paidValue.INR, quote.total);
    assert.equal(overview.topPrints[0].title, 'Midnight Silk');
    assert.equal((await store.request('/admin/orders?status=delivered', { cookie: admin })).data.orders[0].id, active.id);
  } finally { await store.stop(); }
});

test('legacy settings and orders still load without delivery options or recorded events', async () => {
  const store = await start({ database: ':memory:', env: {} });
  try {
    const { admin, buyer } = await seedUsers(store);
    const { data: { settings } } = await store.request('/admin/settings', { cookie: admin });
    delete settings.standardTransit;
    delete settings.expressDelivery;
    store.db.prepare('UPDATE settings SET value = ? WHERE id = 1').run(JSON.stringify(settings));
    const { order } = await checkout(store, buyer, 'cod');
    delete order.quote.delivery;
    delete order.quote.discount;
    store.db.prepare("UPDATE orders SET quote = ?, status = 'delivered', payment_status = 'paid' WHERE id = ?")
      .run(JSON.stringify(order.quote), order.id);
    store.db.prepare('DELETE FROM order_history WHERE order_id = ?').run(order.id);

    const { data } = await store.request(`/orders/${order.id}`, { cookie: buyer });
    assert.equal(data.order.quote.total, order.quote.total);
    assert.deepEqual(data.order.timeline.map(event => event.kind), ['placed', 'paid', 'delivered']);
    assert.equal(data.order.timeline[0].occurredAt, order.createdAt);
    assert.equal(data.order.timeline[2].occurredAt, null);
    await store.request(`/orders/${order.id}/invoice`, { cookie: buyer });
  } finally { await store.stop(); }
});

test('rebrand upgrades the default invoice name and keeps custom seller names', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'atelier-chroma-brand-'));
  try {
    for (const [before, after] of [['Satinade', 'Atelier Chroma'], ['Independent Print Studio', 'Independent Print Studio']]) {
      const filename = join(dir, `${before}.sqlite`);
      const old = openStore(filename);
      old.exec('PRAGMA user_version = 0');
      old.prepare("UPDATE settings SET value = json_set(value, '$.sellerName', ?, '$.shippingFee', 17500) WHERE id = 1").run(before);
      old.close();

      const updated = openStore(filename);
      try {
        const settings = getSettings(updated);
        assert.equal(settings.sellerName, after);
        assert.equal(settings.shippingFee, 17500);
      } finally { updated.close(); }
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
