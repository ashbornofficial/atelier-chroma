import type { ReactNode } from 'react';
import { CropThumbnail } from '../components/CropThumbnail';
import { formatMoney, type Quote } from './model';

export function OrderSummary({ quote, title = 'Order summary', children }: { quote: Quote; title?: string; children?: ReactNode }) {
  const money = (value: number) => formatMoney(value, quote.currency);
  return (
    <section className="store-panel store-summary" aria-label={title}>
      <h2>{title}</h2>
      <ul className="summary-lines">
        {quote.lines.map((line, index) => (
          <li key={index}>
            <div className="summary-art"><CropThumbnail printIndex={line.printId} /></div>
            <div className="summary-art-info">
              <strong>{line.title} × {line.qty}</strong>
              <span>{line.size} · {line.paper}</span>
              <span>{line.signature} · {line.frame}</span>
            </div>
            <strong>{money(line.total)}</strong>
          </li>
        ))}
      </ul>
      <dl className="summary-totals">
        <div><dt>Subtotal</dt><dd>{money(quote.subtotal)}</dd></div>
        {!!quote.discount && <div className="summary-discount"><dt>Discount · {quote.couponCode}</dt><dd>−{money(quote.discount)}</dd></div>}
        <div><dt>{quote.delivery?.label ?? 'Delivery'}</dt><dd>{quote.shipping ? money(quote.shipping) : 'Free'}</dd></div>
        {quote.tax > 0 && <div><dt>Tax</dt><dd>{money(quote.tax)}</dd></div>}
        <div className="summary-grand"><dt>Total</dt><dd>{money(quote.total)}</dd></div>
      </dl>
      {children}
    </section>
  );
}
