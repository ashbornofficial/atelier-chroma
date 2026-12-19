# Atelier Chroma setup and operations

The Atelier Chroma print shop combines the original Three.js gallery with a React storefront, an Express API, and a persistent SQLite database. Checkout records a priced order, delivery address, and payment state before directing the customer to any external checkout.

## Run locally

Use Node 24 or newer and Bun for the supplied lockfile.

```sh
bun install --frozen-lockfile
cp .env.example .env
npm run dev
```

Open `http://localhost:3000`. For a production process, run `npm run build` and `npm start`. Express serves the storefront and API together. Use the existing `DATABASE_PATH` when upgrading this store. Keep it on a persistent, private volume and use a single application process per SQLite database. Back up the database through a SQLite-aware backup operation.

Add `ADMIN_EMAIL` and `ADMIN_PASSWORD` to local environment secrets, then run `npm run admin`. Sign in at `/account` and open `/admin`. The command also resets an existing administrator’s password and revokes their sessions. It will not promote a customer account. Remove one-time bootstrap secrets from runtime configuration when setup is complete.

## Store configuration

- **Catalog & pricing** controls nine catalog prices, purchase availability, and surcharges for size, paper, signature and frame. The starter configuration uses INR, delivery within India, an editable ₹149 flat delivery fee and a zero tax rate. Review all figures and seller details before accepting orders. Changing currency keeps the same numeric price values.
- **Payments & delivery** controls the delivery destination, shipping fee and free-delivery threshold, tax rate, seller invoice details, and the payment methods customers see. The original made-to-order dispatch estimates remain 3–5 working days for unframed prints and 7–10 for framed pieces. Enter carrier and tracking details in each order.
- **Cash on delivery** is active by default. Confirm cash collection in the order screen. **Manual payment** appears once you enter instructions. This can be an approved UPI ID, bank transfer details, or another transfer method you can reconcile. The customer submits a reference and an administrator verifies receipt before marking it paid.
- Customer accounts support sign-up, sign-in, sign-out, password reset by email, order history and paid PDF invoice downloads. Bags and saved prints persist in the customer’s browser. Checkout requires a customer account.

## Promotions, delivery and reporting

- **Admin → Promotions** creates one promo code per checkout with a percentage or fixed discount. Set an optional minimum print subtotal, usage limit and expiration date. The end date is inclusive in UTC. A placed order reserves a use, and cancelling the order releases that use. The limit is enforced in the same SQLite transaction that places the order.
- **Admin → Payments & delivery** keeps standard delivery and its optional free-shipping minimum. Set an optional standard transit estimate and enable express delivery with its own fee and transit estimate. Transit starts after the existing dispatch window. The checkout applies discounts to merchandise before evaluating standard free delivery and calculating tax.
- **Admin → Overview** shows 7-, 30- and 90-day order activity, paid order value by currency and the most ordered paid prints. Metrics use order creation dates. **Orders** can be filtered by fulfillment status.
- Customer order details show payment and fulfillment events, delivery service and tracking. **Buy again** adds available variants to the bag at current prices. Existing orders keep their original totals and show historical timestamps when they were recorded.

## Hosted payment gateways

Set a canonical HTTPS `APP_URL` and configure your provider’s sandbox credentials first. The store only offers a provider after its credentials, webhook secret and payment settings are configured. Payment details remain on the provider’s hosted checkout screen. The browser return page displays the order’s stored status and checks for webhook confirmation.

| Method | Server configuration | Provider setup |
| --- | --- | --- |
| Stripe Checkout | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Endpoint `/api/webhooks/stripe`. Subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, and `checkout.session.expired`. |
| Razorpay Payment Links | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | INR checkout. Endpoint `/api/webhooks/razorpay`. Subscribe to `payment_link.paid`, `payment_link.expired`, and `payment_link.cancelled`. Use a merchant account eligible for Payment Links. |
| Custom merchant gateway | `CUSTOM_GATEWAY_MODULE` points to a trusted server module | Endpoint `/api/webhooks/custom`. Implement the provider’s hosted checkout and event verification contract below. |

### Custom adapter contract

Export a default object from your server module with these properties and methods.

- `label` and `description` are what the customer sees. You may specify `currencies`, an array of supported currency codes.
- `create({ order, attemptKey, returnUrl })` creates a hosted checkout and returns `{ reference, url }`. Use the attempt key to make provider session creation safe to retry. Use `order.quote.total` in the currency’s minor unit and record `order.id` in provider metadata. Return an HTTPS payment URL.
- `verify({ rawBody, headers })` authenticates the exact request with the merchant provider’s signing secret or official webhook verifier. Return `null` for irrelevant events. For a successfully captured payment or a provider-confirmed expiration, return `{ eventId, orderId, reference, receipt, status, amount, currency }`. Use `paid` or `expired` for status. `reference` must match the created payment session. `receipt` is the payment receipt identifier, or the session identifier on expiration. The store checks reference, amount, currency and duplicate event IDs.
- FamPay/FamApp can be listed as a manual payment option if your merchant arrangement permits it. For a direct integration, install an adapter against your provider’s approved merchant API. This project does not assume a consumer FamPay account provides a merchant gateway API.

## Emails and invoices

Set `SMTP_URL`, `SMTP_FROM` and `APP_URL`. The SQLite outbox sends order confirmations, invoice PDFs after payment, shipment updates and cancellation notices. Failed sending is retried and the admin panel shows the queue. An optional `INVOICE_FONT_PATH` installs a Unicode-capable font for addresses outside the default PDF font’s character set. A local SMTP fixture verifies email delivery without real recipients. Configure seller details and confirm invoice and tax requirements for your jurisdiction.

Hosted previews are for reviewing the store. Use a deployment where the provider can reach your webhook endpoints when you configure live or sandbox payments. Handle provider refunds and disputes in the provider dashboard and reconcile them with fulfillment records.

## Verification

```sh
npm run lint
npm test
npm run build
```

The tests cover persisted checkout, server-calculated totals, concurrent promotion redemption, legacy order compatibility, delivery snapshots, order activity, duplicate submission, order ownership, COD and manual payment states, provider event verification, invoice generation, email and password reset. Stripe and Razorpay use local signed fixtures. Run a purchase with each enabled provider’s sandbox account and verify the provider’s deliveries before accepting live payments.
