import { BRAND_NAME } from '../src/store/brand.ts';
import nodemailer from 'nodemailer';
import PDFDocument from 'pdfkit';

const amountText = (amount, currency) => `${currency} ${(amount / 100).toFixed(2)}`;

export function createInvoice(order, seller, fontPath) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, info: { Title: `Invoice ${order.number}` } });
    const chunks = [];
    doc.on('data', chunk => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(chunks)));

    if (fontPath) doc.font(fontPath);
    const { quote, address } = order;
    const money = amount => amountText(amount, quote.currency);
    doc.fillColor('#2b251e').fontSize(28).text('PAYMENT INVOICE');
    doc.fontSize(11).text(`${order.number}  /  Order date ${order.createdAt.slice(0, 10)}`).moveDown();
    doc.text(seller.sellerName);
    if (seller.sellerAddress) doc.text(seller.sellerAddress);
    if (seller.sellerTaxId) doc.text(`Tax ID ${seller.sellerTaxId}`);
    doc.moveDown().fontSize(13).text('Bill to');
    doc.fontSize(10).text(address.name).text(order.email).text(address.line1);
    if (address.line2) doc.text(address.line2);
    doc.text(`${address.city}, ${address.region} ${address.postalCode}`).text(address.country).moveDown();
    for (const line of quote.lines) {
      if (doc.y > 730) doc.addPage();
      doc.fillColor('#2b251e').fontSize(12).text(`${line.title}  ·  ${line.qty} × ${money(line.unitPrice)}`);
      doc.fillColor('#554d42').fontSize(9).text(`${line.size} / ${line.paper} / ${line.signature} / ${line.frame}`);
      doc.text(money(line.total), { align: 'right' }).moveDown(0.7);
    }
    if (doc.y > 700) doc.addPage();
    doc.moveDown().fillColor('#2b251e').fontSize(11);
    doc.text(`Subtotal  ${money(quote.subtotal)}`, { align: 'right' });
    if (quote.discount) doc.text(`Discount (${quote.couponCode})  -${money(quote.discount)}`, { align: 'right' });
    doc.text(`${quote.delivery?.label ?? 'Delivery'}  ${money(quote.shipping)}`, { align: 'right' });
    doc.text(`Tax  ${money(quote.tax)}`, { align: 'right' });
    doc.moveDown(0.4).fontSize(15).text(`Total paid  ${money(quote.total)}`, { align: 'right' });
    doc.end();
  });
}

export function makeMailer(db, env, appUrl, readOrder) {
  const from = env.SMTP_FROM;
  const configured = Boolean(env.SMTP_URL && from && appUrl);
  const smtpUrl = configured ? new URL(env.SMTP_URL) : null;
  if (smtpUrl && !['smtp:', 'smtps:'].includes(smtpUrl.protocol)) throw new Error('SMTP_URL must use smtp:// or smtps://.');
  const encrypted = smtpUrl?.protocol === 'smtps:';
  const host = smtpUrl?.hostname.replace(/^\[|\]$/g, '');
  const transport = smtpUrl
    ? nodemailer.createTransport({
        host,
        port: Number(smtpUrl.port || (encrypted ? 465 : 587)),
        secure: encrypted,
        auth: smtpUrl.username ? {
          user: decodeURIComponent(smtpUrl.username),
          pass: decodeURIComponent(smtpUrl.password),
        } : undefined,
        connectionTimeout: 12000,
        socketTimeout: 18000,
        requireTLS: !encrypted && !['localhost', '127.0.0.1', '::1'].includes(host),
        disableFileAccess: true,
        disableUrlAccess: true,
      })
    : null;
  let working = false;
  let delivery = Promise.resolve();

  async function flush() {
    if (!transport || working) return;
    working = true;
    try {
      const rows = db.prepare(`
        SELECT * FROM outbox WHERE sent_at IS NULL AND failed = 0 AND next_attempt <= ? ORDER BY id LIMIT 10
      `).all(Date.now());
      for (const row of rows) {
        try {
          const payload = JSON.parse(row.payload);
          if (row.kind === 'reset' && payload.expires <= Date.now()) {
            db.prepare("UPDATE outbox SET failed = 1, payload = '{}' WHERE id = ?").run(row.id);
            continue;
          }
          const record = row.order_id && db.prepare('SELECT * FROM orders WHERE id = ?').get(row.order_id);
          const order = record && readOrder(record);
          const link = order && new URL(`/orders/${order.id}`, appUrl).href;
          const subject = {
            reset: `Reset your ${BRAND_NAME} password`,
            placed: `${BRAND_NAME} order ${order?.number}`,
            paid: `${BRAND_NAME} invoice ${order?.number}`,
            cancelled: `${BRAND_NAME} order cancelled ${order?.number}`,
            shipped: `${BRAND_NAME} order shipped ${order?.number}`,
          }[row.kind];
          const content = {
            placed: order && `Your order ${order.number} has been received. Total ${amountText(order.quote.total, order.quote.currency)}.\n\nOrder details: ${link}`,
            paid: order && `We received payment for ${order.number}. Your invoice is attached.\n\nOrder details: ${link}`,
            cancelled: order && `Your order ${order.number} has been cancelled.\n\nOrder details: ${link}`,
            shipped: order && `Your order ${order.number} has shipped.${payload.trackingCode ? `\nTracking: ${payload.carrier ?? ''} ${payload.trackingCode}` : ''}\n\nOrder details: ${link}`,
          }[row.kind];
          const message = row.kind === 'reset'
            ? `Choose a new password using this link. It expires in 30 minutes.\n\n${new URL(`/account?reset=${payload.token}`, appUrl).href}`
            : content;
          const attachments = row.kind === 'paid' ? [{
            filename: `invoice-${order.number}.pdf`,
            content: await createInvoice(order, JSON.parse(record.seller), env.INVOICE_FONT_PATH),
          }] : [];
          await transport.sendMail({
            from, to: row.recipient, subject, text: message, attachments,
            messageId: `<satinade-${row.id}-${new URL(appUrl).hostname}>`,
          });
          db.prepare("UPDATE outbox SET sent_at = ?, payload = '{}' WHERE id = ?").run(new Date().toISOString(), row.id);
        } catch {
          const attempts = row.attempts + 1;
          db.prepare('UPDATE outbox SET attempts = ?, next_attempt = ?, failed = ? WHERE id = ?')
            .run(attempts, Date.now() + Math.min(60, 2 ** attempts) * 60000, attempts >= 6 ? 1 : 0, row.id);
        }
      }
    } finally {
      working = false;
    }
  }

  const kick = () => {
    if (transport && !working) delivery = flush().catch(() => console.error('Email outbox could not be processed.'));
  };
  const timer = transport ? setInterval(kick, 15000) : null;
  timer?.unref();
  return { configured, kick, async stop() { clearInterval(timer); await delivery; transport?.close(); } };
}
