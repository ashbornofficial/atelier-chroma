import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import express from 'express';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { getAccount, hashPassword, makeToken, signIn, signOut, tokenDigest, verifyPassword } from './auth.mjs';
import { getSettings, openStore, queueEmail, transaction } from './database.mjs';
import { couponUses, lookupCoupon, orderDashboard, orderTimeline, recordEvent } from './commerce.mjs';
import { createInvoice, makeMailer } from './mailer.mjs';
import { configurePayments, isOnline, paymentChoices } from './payments.mjs';
import { checkoutSchema, couponCodeSchema, couponSchema, emailSchema, passwordSchema, quoteSchema, settingsSchema, text } from './validation.mjs';
import { deliveryOptions, quoteOrder } from '../src/store/model.ts';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const handler = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);
const badRequest = message => new HttpError(400, message);
const conflict = message => new HttpError(409, message);

function readOrder(row) {
  return {
    id: row.id,
    number: row.number,
    email: row.email,
    createdAt: row.created_at,
    address: JSON.parse(row.address),
    quote: JSON.parse(row.quote),
    method: row.method,
    methodLabel: row.method_label,
    manualInstructions: row.manual_instructions,
    status: row.status,
    paymentStatus: row.payment_status,
    paymentReference: row.payment_reference,
    carrier: row.carrier,
    trackingCode: row.tracking_code,
    canPay: isOnline(row.method) && row.payment_status !== 'paid' && row.status !== 'cancelled',
  };
}

const fulfillmentStatus = z.enum(['placed', 'processing', 'shipped', 'delivered', 'cancelled']);

const webhookEventSchema = z.object({
  eventId: text(200), orderId: z.uuid(), reference: text(200), receipt: text(200),
  amount: z.number().int().positive(), currency: z.enum(['INR', 'USD']), status: z.enum(['paid', 'expired']),
});

export async function createStoreApp({
  env = process.env,
  database = env.DATABASE_PATH || 'data/satinade.sqlite',
  staticRoot = resolve('dist'),
  providers: providedAdapters,
  dev = false,
} = {}) {
  const publicUrl = env.APP_URL ? new URL(env.APP_URL).origin : env.CODEX_PREVIEW_HOST ? `https://${env.CODEX_PREVIEW_HOST}` : '';
  const secure = env.SECURE_COOKIES === 'true' || publicUrl.startsWith('https:');
  const providers = providedAdapters ?? await configurePayments(env, publicUrl);
  const db = openStore(database);
  const findRow = id => db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  const orderDetail = row => ({ ...readOrder(row), timeline: orderTimeline(db, row) });
  const mailer = makeMailer(db, env, publicUrl, readOrder);
  const app = express();
  const sessions = new Map();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY_HOPS) app.set('trust proxy', Number(env.TRUST_PROXY_HOPS));

  if (!dev) {
    app.use(helmet({
      crossOriginEmbedderPolicy: false,
      referrerPolicy: { policy: 'no-referrer' },
      contentSecurityPolicy: {
        directives: {
          'img-src': ["'self'", 'data:'],
          'font-src': ["'self'", 'https://fonts.gstatic.com'],
          'style-src': ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          'upgrade-insecure-requests': secure ? [] : null,
        },
      },
      strictTransportSecurity: secure ? {} : false,
    }));
  }

  const api = express.Router();
  app.use('/api', api);
  api.use((req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const orderEmail = (row, kind, payload) => queueEmail(db, {
    key: `${row.id}:${kind}`, orderId: row.id, recipient: row.email, kind, payload,
  });

  api.post('/webhooks/:method', express.raw({ type: 'application/json', limit: '256kb' }), handler(async (req, res) => {
    const method = req.params.method;
    const adapter = isOnline(method) && providers.adapters[method];
    if (!adapter) throw new HttpError(404, 'Gateway is unavailable.');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw badRequest('Webhook body is missing.');
    let verified;
    try {
      verified = await adapter.verify({ rawBody: req.body, headers: req.headers });
    } catch {
      throw badRequest('Webhook verification failed.');
    }
    if (verified == null) return res.json({ received: true });
    const event = webhookEventSchema.parse(verified);
    transaction(db, () => {
      if (db.prepare('SELECT 1 FROM payment_events WHERE method = ? AND event_id = ?').get(method, event.eventId)) return;
      const row = findRow(event.orderId);
      if (!row || row.method !== method) throw badRequest('Webhook order does not match.');
      const quote = JSON.parse(row.quote);
      if (event.amount !== quote.total || event.currency !== quote.currency) throw badRequest('Webhook amount or currency does not match.');
      if (row.provider_reference !== event.reference) throw conflict('Payment reference does not match the order.');
      if (row.status === 'cancelled') throw conflict('The receiving order has been cancelled.');
      db.prepare('INSERT INTO payment_events VALUES (?, ?, ?, ?)').run(method, event.eventId, row.id, new Date().toISOString());
      if (row.payment_status === 'paid') return;
      if (event.status === 'expired') {
        db.prepare(`
          UPDATE orders SET provider_reference = NULL, payment_url = NULL, payment_started = 0,
          payment_attempt = payment_attempt + 1 WHERE id = ?
        `).run(row.id);
      } else {
        db.prepare("UPDATE orders SET payment_status = 'paid', payment_reference = ?, payment_url = NULL WHERE id = ?")
          .run(event.receipt, row.id);
        recordEvent(db, row.id, 'paid');
        orderEmail(row, 'paid');
      }
    });
    mailer.kick();
    res.json({ received: true });
  }));

  api.use(express.json({ limit: '64kb' }));
  api.use((req, res, next) => {
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      const origin = req.get('Origin');
      const sameHost = origin === `https://${req.get('Host')}` || origin === `http://${req.get('Host')}`;
      if ((origin && origin !== publicUrl && !sameHost) || req.get('Sec-Fetch-Site') === 'cross-site') {
        return next(new HttpError(403, 'This request must come from the store.'));
      }
      if (!req.is('application/json')) return next(new HttpError(415, 'Use a JSON request body.'));
    }
    next();
  });
  const authLimit = rateLimit({
    windowMs: 10 * 60 * 1000, limit: 30, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many requests. Please wait a few minutes and try again.' },
  });
  const checkoutLimit = rateLimit({
    windowMs: 10 * 60 * 1000, limit: 45, standardHeaders: 'draft-8', legacyHeaders: false,
    message: { error: 'Too many checkout requests. Please try again shortly.' },
  });
  const needAccount = (req, res, next) => {
    req.account = getAccount(db, req);
    if (!req.account) return next(new HttpError(401, 'Sign in to continue.'));
    next();
  };
  const needAdmin = (req, res, next) => {
    if (req.account.role !== 'admin') return next(new HttpError(403, 'Admin access is required.'));
    next();
  };
  const ownedRow = (req) => {
    const row = findRow(req.params.id);
    if (!row || (row.user_id !== req.account.id && req.account.role !== 'admin')) {
      throw new HttpError(404, 'Order not found.');
    }
    return row;
  };

  api.get('/health', (req, res) => res.json({ ok: true }));
  api.get('/catalog', (req, res) => {
    const settings = getSettings(db);
    // Manual payment instructions are limited to buyers with a placed order.
    res.json({ ...settings, manualInstructions: '', methods: paymentChoices(settings, providers) });
  });
  api.get('/account', (req, res) => res.json({ account: getAccount(db, req) }));
  api.post('/register', authLimit, handler(async (req, res) => {
    const input = z.object({ name: text(100), email: emailSchema, password: passwordSchema }).parse(req.body);
    const password = await hashPassword(input.password);
    const row = db.prepare("INSERT OR IGNORE INTO users (name, email, password, role) VALUES (?, ?, ?, 'customer') RETURNING id, name, email, role")
      .get(input.name, input.email, password);
    if (!row) throw conflict('An account already uses that email. Try signing in.');
    signIn(db, req, res, row.id, secure);
    res.status(201).json({ account: row });
  }));
  api.post('/login', authLimit, handler(async (req, res) => {
    const { email, password } = z.object({ email: emailSchema, password: z.string().min(1).max(128) }).parse(req.body);
    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    const valid = await verifyPassword(password, user?.password);
    if (!user || !valid) throw new HttpError(401, 'The email or password is incorrect.');
    signIn(db, req, res, user.id, secure);
    res.json({ account: { id: user.id, name: user.name, email: user.email, role: user.role } });
  }));
  api.post('/logout', (req, res) => {
    signOut(db, req, res, secure);
    res.json({ ok: true });
  });
  api.post('/password/reset', authLimit, handler(async (req, res) => {
    const { email } = z.object({ email: emailSchema }).parse(req.body);
    if (!mailer.configured) throw new HttpError(503, 'Password reset email is unavailable. Contact the store to recover access.');
    const user = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
    if (user) transaction(db, () => {
      const token = makeToken();
      const expires = Date.now() + 30 * 60000;
      db.prepare('DELETE FROM resets WHERE expires <= ? OR user_id = ?').run(Date.now(), user.id);
      db.prepare('INSERT INTO resets VALUES (?, ?, ?)').run(tokenDigest(token), user.id, expires);
      queueEmail(db, { key: `reset:${tokenDigest(token)}`, recipient: email, kind: 'reset', payload: { token, expires } });
    });
    mailer.kick();
    res.json({ ok: true });
  }));
  api.post('/password/confirm', authLimit, handler(async (req, res) => {
    const { token, password } = z.object({ token: z.string().regex(/^[\w-]{43}$/), password: passwordSchema }).parse(req.body);
    const hash = await hashPassword(password);
    transaction(db, () => {
      const reset = db.prepare('SELECT user_id FROM resets WHERE token = ? AND expires > ?').get(tokenDigest(token), Date.now());
      if (!reset) throw badRequest('This password reset link has expired or already been used.');
      db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, reset.user_id);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(reset.user_id);
      db.prepare('DELETE FROM resets WHERE user_id = ?').run(reset.user_id);
    });
    signOut(db, req, res, secure);
    res.json({ ok: true });
  }));

  const price = (settings, { items, delivery, couponCode }) => {
    let quote;
    try {
      const coupon = lookupCoupon(db, couponCode, settings.currency);
      quote = quoteOrder(settings, items, { delivery, coupon });
    } catch (error) { throw conflict(error.message); }
    if (quote.total < 1) throw conflict('This promo code would make the order free. Enter a different code.');
    if (quote.total > 100000000) throw conflict('This order exceeds the store checkout limit.');
    return quote;
  };
  api.post('/quote', checkoutLimit, handler((req, res) => {
    const input = quoteSchema.parse(req.body);
    const settings = getSettings(db);
    const quote = price(settings, input);
    res.json({
      quote, country: settings.country, methods: paymentChoices(settings, providers),
      deliveryOptions: deliveryOptions(settings, quote.subtotal - (quote.discount ?? 0)),
    });
  }));
  api.post('/orders', checkoutLimit, needAccount, handler((req, res) => {
    const input = checkoutSchema.parse(req.body);
    const fingerprint = tokenDigest(JSON.stringify(input));
    const { row, created } = transaction(db, () => {
      const existing = db.prepare('SELECT * FROM orders WHERE user_id = ? AND request_key = ?').get(req.account.id, input.requestKey);
      if (existing) {
        if (existing.request_hash !== fingerprint) throw conflict('Checkout changed after this order was submitted. Check your order history.');
        return { row: existing, created: false };
      }
      const settings = getSettings(db);
      if (input.address.country !== settings.country) throw badRequest(`Delivery is available in ${settings.country}.`);
      const method = paymentChoices(settings, providers).find(option => option.id === input.method);
      if (!method) throw conflict('This payment method is unavailable. Choose another method.');
      const quote = price(settings, input);
      if (input.expectedTotal !== quote.total || input.currency !== quote.currency) {
        throw conflict('The order total has changed. Review the updated quote before placing your order.');
      }
      const id = randomUUID();
      const number = `ST-${id.replace(/-/g, '').slice(0, 12).toUpperCase()}`;
      const seller = { sellerName: settings.sellerName, sellerAddress: settings.sellerAddress, sellerTaxId: settings.sellerTaxId };
      db.prepare(`
        INSERT INTO orders (id, number, user_id, email, created_at, request_key, request_hash, address,
          quote, seller, method, method_label, manual_instructions) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(id, number, req.account.id, req.account.email, new Date().toISOString(), input.requestKey, fingerprint,
        JSON.stringify(input.address), JSON.stringify(quote), JSON.stringify(seller), method.id, method.label,
        method.id === 'manual' ? settings.manualInstructions : '');
      const row = findRow(id);
      if (quote.couponCode) db.prepare('INSERT INTO coupon_redemptions VALUES (?, ?)').run(row.id, quote.couponCode);
      recordEvent(db, row.id, 'placed', row.created_at);
      orderEmail(row, 'placed');
      return { row, created: true };
    });
    mailer.kick();
    res.status(created ? 201 : 200).json({ order: orderDetail(row) });
  }));

  api.get('/orders', needAccount, (req, res) => {
    const before = typeof req.query.before === 'string' ? req.query.before : '9999';
    const rows = db.prepare('SELECT * FROM orders WHERE user_id = ? AND created_at < ? ORDER BY created_at DESC LIMIT 51')
      .all(req.account.id, before);
    res.json({ orders: rows.slice(0, 50).map(readOrder), next: rows.length > 50 ? rows[49].created_at : null });
  });
  api.get('/orders/:id', needAccount, handler((req, res) => res.json({ order: orderDetail(ownedRow(req)) })));
  api.get('/orders/:id/invoice', needAccount, handler(async (req, res) => {
    const row = ownedRow(req);
    if (row.payment_status !== 'paid') throw conflict('The invoice is available after payment is confirmed.');
    const pdf = await createInvoice(readOrder(row), JSON.parse(row.seller), env.INVOICE_FONT_PATH);
    res.attachment(`invoice-${row.number}.pdf`).type('pdf').send(pdf);
  }));
  api.post('/orders/:id/reference', needAccount, handler((req, res) => {
    const input = z.object({ reference: text(100, 3) }).parse(req.body);
    const row = ownedRow(req);
    if (row.method !== 'manual' || row.payment_status === 'paid' || row.status === 'cancelled') {
      throw conflict('A manual payment reference is unavailable for this order.');
    }
    transaction(db, () => {
      db.prepare("UPDATE orders SET payment_reference = ?, payment_status = 'review' WHERE id = ?").run(input.reference, row.id);
      recordEvent(db, row.id, 'review');
    });
    res.json({ order: orderDetail(findRow(row.id)) });
  }));
  api.post('/orders/:id/pay', checkoutLimit, needAccount, handler(async (req, res) => {
    const row = ownedRow(req);
    const adapter = providers.adapters[row.method];
    if (!readOrder(row).canPay || !adapter || !providers.onlineAvailable || !publicUrl) {
      throw conflict('Online payment is unavailable for this order.');
    }
    if (row.payment_url) return res.json({ url: row.payment_url });
    let promise = sessions.get(row.id);
    if (!promise) {
      db.prepare('UPDATE orders SET payment_started = 1 WHERE id = ?').run(row.id);
      const returnUrl = new URL(`/orders/${row.id}?return=payment`, publicUrl).href;
      promise = (async () => {
        const result = await adapter.create({ order: readOrder(row), attemptKey: `${row.id}-${row.payment_attempt}`, returnUrl });
        const url = new URL(result.url);
        if (url.protocol !== 'https:' || url.username || url.password || typeof result.reference !== 'string'
          || !result.reference || result.reference.length > 200) {
          throw new Error('Gateway returned an invalid checkout link.');
        }
        db.prepare('UPDATE orders SET provider_reference = ?, payment_url = ? WHERE id = ? AND payment_attempt = ?')
          .run(result.reference, url.href, row.id, row.payment_attempt);
        return url.href;
      })().finally(() => sessions.delete(row.id));
      sessions.set(row.id, promise);
    }
    try {
      return res.json({ url: await promise });
    } catch {
      throw new HttpError(502, 'The payment provider could not open checkout. Your order is saved. Please try again.');
    }
  }));

  api.use('/admin', needAccount, needAdmin);
  api.get('/admin/overview', handler((req, res) => {
    const { days } = z.object({ days: z.enum(['7', '30', '90']).default('30') }).parse(req.query);
    res.json(orderDashboard(db, Number(days)));
  }));
  api.get('/admin/coupons', (req, res) => {
    const rows = db.prepare('SELECT code, value FROM coupons ORDER BY code').all();
    res.json({ coupons: rows.map(row => ({ ...JSON.parse(row.value), uses: couponUses(db, row.code) })) });
  });
  api.post('/admin/coupons', handler((req, res) => {
    const coupon = couponSchema.parse(req.body);
    const result = db.prepare('INSERT OR IGNORE INTO coupons VALUES (?, ?)').run(coupon.code, JSON.stringify(coupon));
    if (!result.changes) throw conflict('This promo code already exists.');
    res.status(201).json({ coupon: { ...coupon, uses: 0 } });
  }));
  api.put('/admin/coupons/:code', handler((req, res) => {
    const code = couponCodeSchema.parse(req.params.code);
    const coupon = couponSchema.parse(req.body);
    if (coupon.code !== code) throw badRequest('Create a new code to change its name.');
    const result = db.prepare('UPDATE coupons SET value = ? WHERE code = ?').run(JSON.stringify(coupon), code);
    if (!result.changes) throw new HttpError(404, 'Promo code not found.');
    res.json({ coupon: { ...coupon, uses: couponUses(db, code) } });
  }));
  api.get('/admin/settings', (req, res) => res.json({
    settings: getSettings(db),
    gateways: Object.fromEntries(Object.entries(providers.adapters).map(([id, adapter]) => [id, adapter.label])),
    onlineAvailable: providers.onlineAvailable,
    emailConfigured: mailer.configured,
    queuedEmails: db.prepare('SELECT COUNT(*) AS total FROM outbox WHERE sent_at IS NULL AND failed = 0').get().total,
    failedEmails: db.prepare('SELECT COUNT(*) AS total FROM outbox WHERE failed = 1 AND kind != ?').get('reset').total,
  }));
  api.put('/admin/settings', handler((req, res) => {
    const settings = settingsSchema.parse(req.body);
    db.prepare('UPDATE settings SET value = ? WHERE id = 1').run(JSON.stringify(settings));
    res.json({ settings });
  }));
  api.post('/admin/outbox/retry', (req, res) => {
    db.prepare("UPDATE outbox SET failed = 0, next_attempt = 0, attempts = 0 WHERE failed = 1 AND kind != 'reset'").run();
    mailer.kick();
    res.json({ ok: true });
  });
  api.get('/admin/orders', handler((req, res) => {
    const filter = z.object({
      search: text(120, 0).optional(), before: text(40).optional(), status: fulfillmentStatus.optional(),
    }).parse(req.query);
    const search = filter.search ?? '';
    const rows = db.prepare(`
      SELECT * FROM orders WHERE created_at < ? AND (? IS NULL OR status = ?)
        AND (? = '' OR instr(lower(number), lower(?)) > 0 OR instr(lower(email), lower(?)) > 0)
      ORDER BY created_at DESC LIMIT 51
    `).all(filter.before ?? '9999', filter.status ?? null, filter.status ?? null, search, search, search);
    res.json({ orders: rows.slice(0, 50).map(readOrder), next: rows.length > 50 ? rows[49].created_at : null });
  }));
  api.put('/admin/orders/:id', handler((req, res) => {
    const input = z.object({
      status: fulfillmentStatus,
      carrier: text(80, 0),
      trackingCode: text(100, 0),
      confirmPayment: z.boolean(),
    }).parse(req.body);
    const result = transaction(db, () => {
      const row = ownedRow(req);
      const nextStatuses = {
        placed: ['processing', 'cancelled'],
        processing: ['shipped', 'cancelled'],
        shipped: ['delivered'],
        delivered: [],
        cancelled: [],
      };
      if (row.status !== input.status && !nextStatuses[row.status].includes(input.status)) {
        throw conflict('That fulfillment status change is unavailable.');
      }
      if (input.confirmPayment && (isOnline(row.method) || row.status === 'cancelled'
        || (row.method === 'manual' && row.payment_status !== 'review' && row.payment_status !== 'paid'))) {
        throw conflict('Only a submitted manual payment or collected cash can be confirmed here.');
      }
      const paid = row.payment_status === 'paid' || input.confirmPayment;
      if (input.status === 'cancelled' && (paid || row.payment_started)) {
        throw conflict('Resolve the payment with the provider before cancelling this order.');
      }
      if (['processing', 'shipped', 'delivered'].includes(input.status) && row.method !== 'cod' && !paid) {
        throw conflict('Payment must be confirmed before fulfillment.');
      }
      db.prepare('UPDATE orders SET status = ?, payment_status = ?, carrier = ?, tracking_code = ? WHERE id = ?')
        .run(input.status, paid ? 'paid' : row.payment_status, input.carrier || null, input.trackingCode || null, row.id);
      if (paid && row.payment_status !== 'paid') {
        recordEvent(db, row.id, 'paid');
        orderEmail(row, 'paid');
      }
      if (input.status !== row.status) recordEvent(db, row.id, input.status);
      if (input.status === 'shipped' && row.status !== 'shipped') orderEmail(row, 'shipped', input);
      if (input.status === 'cancelled' && row.status !== 'cancelled') orderEmail(row, 'cancelled');
      return findRow(row.id);
    });
    mailer.kick();
    res.json({ order: orderDetail(result) });
  }));

  api.use((req, res) => res.status(404).json({ error: 'API route not found.' }));
  if (staticRoot) {
    if (!existsSync(resolve(staticRoot, 'index.html'))) throw new Error('Run npm run build before starting the store.');
    app.use(express.static(staticRoot, { index: false, maxAge: '1h' }));
    app.get(['/', '/shop', '/saved', '/prints/:slug', '/checkout', '/account', '/orders/:id', '/admin', '/info', '/help'], (req, res) => {
      res.set('Cache-Control', 'no-cache').sendFile(resolve(staticRoot, 'index.html'));
    });
  }
  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error instanceof z.ZodError) {
      const issue = error.issues[0];
      return res.status(400).json({ error: issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message });
    }
    if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
    if (error.type === 'entity.too.large') return res.status(413).json({ error: 'The submitted form is too large.' });
    if (error.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON request.' });
    console.error('Store request failed', error.code ?? error.name);
    res.status(500).json({ error: 'The store could not complete this action. Please try again.' });
  });
  mailer.kick();
  return { app, db, async close() { await mailer.stop(); db.close(); } };
}
