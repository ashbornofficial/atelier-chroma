import { BRAND_NAME } from '../src/store/brand.ts';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import Razorpay from 'razorpay';
import Stripe from 'stripe';

function verifyRazorpay(rawBody, signature, secret) {
  if (typeof signature !== 'string' || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
}

export async function configurePayments(env, appUrl) {
  const adapters = {};
  if (env.STRIPE_SECRET_KEY && env.STRIPE_WEBHOOK_SECRET) {
    const stripe = new Stripe(env.STRIPE_SECRET_KEY, { maxNetworkRetries: 2, timeout: 12000 });
    adapters.stripe = {
      label: 'Stripe',
      description: 'Pay securely on Stripe Checkout.',
      async create({ order, attemptKey, returnUrl }) {
        const session = await stripe.checkout.sessions.create({
          mode: 'payment',
          client_reference_id: order.id,
          customer_email: order.email,
          line_items: [{
            price_data: {
              currency: order.quote.currency.toLowerCase(),
              product_data: { name: `${BRAND_NAME} order ${order.number}` },
              unit_amount: order.quote.total,
            },
            quantity: 1,
          }],
          metadata: { orderId: order.id },
          success_url: returnUrl,
          cancel_url: returnUrl,
        }, { idempotencyKey: attemptKey });
        return { reference: session.id, url: session.url };
      },
      async verify({ rawBody, headers }) {
        const event = stripe.webhooks.constructEvent(rawBody, headers['stripe-signature'], env.STRIPE_WEBHOOK_SECRET);
        const session = event.data.object;
        const expired = event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed';
        const paid = ['checkout.session.completed', 'checkout.session.async_payment_succeeded'].includes(event.type)
          && session.payment_status === 'paid';
        if ((!paid && !expired) || !session.metadata?.orderId) return null;
        return {
          eventId: event.id,
          orderId: session.metadata.orderId,
          reference: session.id,
          receipt: typeof session.payment_intent === 'string' ? session.payment_intent : session.id,
          status: paid ? 'paid' : 'expired',
          amount: session.amount_total,
          currency: session.currency?.toUpperCase(),
        };
      },
    };
  }
  if (env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET && env.RAZORPAY_WEBHOOK_SECRET) {
    const razorpay = new Razorpay({ key_id: env.RAZORPAY_KEY_ID, key_secret: env.RAZORPAY_KEY_SECRET });
    adapters.razorpay = {
      label: 'Razorpay',
      description: 'Pay with UPI, cards or another method available on Razorpay.',
      currencies: ['INR'],
      async create({ order, attemptKey, returnUrl }) {
        const referenceId = attemptKey.replace(/-/g, '').slice(0, 40);
        let link;
        try {
          link = await razorpay.paymentLink.create({
            amount: order.quote.total,
            currency: order.quote.currency,
            accept_partial: false,
            reference_id: referenceId,
            description: `${BRAND_NAME} order ${order.number}`,
            notes: { orderId: order.id },
            customer: { email: order.email },
            notify: { sms: false, email: false, whatsapp: false },
            reminder_enable: false,
            callback_url: returnUrl,
            callback_method: 'get',
          });
        } catch (error) {
          if (error.statusCode && error.statusCode !== 400) throw error;
          const existing = await razorpay.paymentLink.all({ reference_id: referenceId, count: 10 });
          link = existing.payment_links?.find(item => item.reference_id === referenceId && item.notes?.orderId === order.id);
          if (!link || link.amount !== order.quote.total || link.currency !== order.quote.currency) throw error;
        }
        return { reference: link.id, url: link.short_url };
      },
      async verify({ rawBody, headers }) {
        if (!verifyRazorpay(rawBody, headers['x-razorpay-signature'], env.RAZORPAY_WEBHOOK_SECRET)) {
          throw new Error('Invalid Razorpay signature.');
        }
        const event = JSON.parse(rawBody);
        const link = event.payload?.payment_link?.entity;
        const payment = event.payload?.payment?.entity;
        const expired = ['payment_link.expired', 'payment_link.cancelled'].includes(event.event);
        const paid = event.event === 'payment_link.paid' && link?.status === 'paid'
          && link.amount_paid === link.amount && payment?.status === 'captured'
          && payment.amount === link.amount && payment.currency === link.currency;
        if ((!paid && !expired) || !link?.notes?.orderId) return null;
        return {
          eventId: headers['x-razorpay-event-id'] ?? `${event.event}:${link.id}:${payment?.id ?? ''}`,
          orderId: link.notes.orderId,
          reference: link.id,
          receipt: payment?.id ?? link.id,
          status: paid ? 'paid' : 'expired',
          amount: link.amount,
          currency: link.currency,
        };
      },
    };
  }
  if (env.CUSTOM_GATEWAY_MODULE) {
    const { default: adapter } = await import(pathToFileURL(resolve(env.CUSTOM_GATEWAY_MODULE)).href);
    if (typeof adapter?.label !== 'string' || typeof adapter?.description !== 'string'
      || typeof adapter?.create !== 'function' || typeof adapter?.verify !== 'function') {
      throw new Error('CUSTOM_GATEWAY_MODULE must export a payment adapter with label, description, create and verify.');
    }
    adapters.custom = adapter;
  }

  const onlineAvailable = !!appUrl
    && (new URL(appUrl).protocol === 'https:' || ['localhost', '127.0.0.1'].includes(new URL(appUrl).hostname));
  return { adapters, onlineAvailable };
}

export function paymentChoices(settings, providers) {
  const methods = [];
  const add = (id, label, description) => {
    if (settings.enabledMethods.includes(id)) methods.push({ id, label, description });
  };
  add('cod', 'Cash on delivery', 'Pay when your order arrives.');
  if (settings.manualInstructions) add('manual', settings.manualLabel, 'Follow the payment instructions after placing your order.');
  if (providers.onlineAvailable) {
    for (const [id, adapter] of Object.entries(providers.adapters)) {
      if (!adapter.currencies || adapter.currencies.includes(settings.currency)) add(id, adapter.label, adapter.description);
    }
  }
  return methods;
}

export function isOnline(method) {
  return method === 'stripe' || method === 'razorpay' || method === 'custom';
}
