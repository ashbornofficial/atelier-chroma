import { PRINTS } from '../src/data/prints.ts';

export function couponUses(db, code) {
  return db.prepare(`
    SELECT COUNT(*) AS total FROM coupon_redemptions
    JOIN orders ON orders.id = coupon_redemptions.order_id
    WHERE coupon_redemptions.code = ? AND orders.status != 'cancelled'
  `).get(code).total;
}

export function lookupCoupon(db, code, currency) {
  if (!code) return undefined;
  const row = db.prepare('SELECT value FROM coupons WHERE code = ?').get(code);
  const coupon = row && JSON.parse(row.value);
  if (!coupon?.active || coupon.currency !== currency
    || (coupon.expiresOn && coupon.expiresOn < new Date().toISOString().slice(0, 10))) {
    throw new Error('This promo code is unavailable for this order.');
  }
  if (coupon.maxUses !== null && couponUses(db, code) >= coupon.maxUses) {
    throw new Error('This promo code has reached its usage limit.');
  }
  return coupon;
}

export function recordEvent(db, orderId, kind, occurredAt = new Date().toISOString()) {
  db.prepare('INSERT OR IGNORE INTO order_history (order_id, kind, occurred_at) VALUES (?, ?, ?)')
    .run(orderId, kind, occurredAt);
}

export function orderTimeline(db, order) {
  const entries = db.prepare(`
    SELECT kind, occurred_at AS occurredAt FROM order_history WHERE order_id = ? ORDER BY occurred_at, id
  `).all(order.id);
  // Existing orders predate this history table. Their original creation date and current state are known.
  if (!entries.some(event => event.kind === 'placed')) entries.unshift({ kind: 'placed', occurredAt: order.created_at });
  const paymentEvent = order.payment_status === 'paid' ? 'paid' : order.payment_status === 'review' ? 'review' : null;
  if (paymentEvent && !entries.some(event => event.kind === paymentEvent)) {
    entries.push({ kind: paymentEvent, occurredAt: null });
  }
  if (!entries.some(event => event.kind === order.status)) entries.push({ kind: order.status, occurredAt: null });
  return entries;
}

export function orderDashboard(db, days, now = new Date()) {
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - (days - 1));
  start.setUTCHours(0, 0, 0, 0);
  const rows = db.prepare(`
    SELECT date(created_at) AS day, status, payment_status,
      json_extract(quote, '$.currency') AS currency,
      COUNT(*) AS count,
      SUM(CASE WHEN payment_status = 'paid' AND status != 'cancelled' THEN json_extract(quote, '$.total') ELSE 0 END) AS paidValue
    FROM orders WHERE created_at >= ? GROUP BY day, status, payment_status, currency
  `).all(start.toISOString());
  const daily = Array.from({ length: days }, (_, index) => {
    const date = new Date(start);
    date.setUTCDate(date.getUTCDate() + index);
    return { date: date.toISOString().slice(0, 10), orders: 0 };
  });
  const dayById = new Map(daily.map(day => [day.date, day]));
  const totals = { placed: 0, paid: 0, toFulfill: 0, shipped: 0, delivered: 0, cancelled: 0 };
  const paidValue = {};
  for (const row of rows) {
    const day = dayById.get(row.day);
    if (day) day.orders += row.count;
    totals.placed += row.count;
    if (row.status === 'cancelled') { totals.cancelled += row.count; continue; }
    if (row.payment_status === 'paid') {
      totals.paid += row.count;
      paidValue[row.currency] = (paidValue[row.currency] ?? 0) + row.paidValue;
    }
    if (row.status === 'processing' || row.status === 'placed') totals.toFulfill += row.count;
    if (row.status === 'shipped') totals.shipped += row.count;
    if (row.status === 'delivered') totals.delivered += row.count;
  }
  const topPrints = db.prepare(`
    SELECT json_extract(line.value, '$.printId') AS printId, SUM(json_extract(line.value, '$.qty')) AS units
    FROM orders CROSS JOIN json_each(orders.quote, '$.lines') AS line
    WHERE created_at >= ? AND payment_status = 'paid' AND status != 'cancelled'
    GROUP BY printId ORDER BY units DESC, printId LIMIT 5
  `).all(start.toISOString()).map(row => ({ ...row, title: PRINTS[row.printId]?.title ?? 'Print' }));
  return { days, totals, paidValue, daily, topPrints };
}
