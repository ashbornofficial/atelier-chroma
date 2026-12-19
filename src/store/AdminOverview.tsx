import { useEffect, useState } from 'react';
import { api } from './client';
import { formatMoney, type StoreSettings } from './model';

interface Dashboard {
  days: number;
  totals: { placed: number; paid: number; toFulfill: number; shipped: number; delivered: number; cancelled: number };
  paidValue: Partial<Record<StoreSettings['currency'], number>>;
  daily: { date: string; orders: number }[];
  topPrints: { printId: number; title: string; units: number }[];
}

export function AdminOverview({ currency, onViewOrders }: { currency: StoreSettings['currency']; onViewOrders: () => void }) {
  const [days, setDays] = useState('30');
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setData(null);
    setError('');
    api<Dashboard>(`/admin/overview?days=${days}`, { signal: controller.signal }).then(setData).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, [days]);

  const rows = data ? Object.entries(data.paidValue) as [StoreSettings['currency'], number][] : [];
  const peak = Math.max(1, ...(data?.daily.map(day => day.orders) ?? []));
  return <section className="admin-overview store-stack" aria-label="Store overview">
    <div className="section-toolbar">
      <h2>Overview</h2>
      <label>Period <select value={days} onChange={event => setDays(event.target.value)}>
        <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
      </select></label>
    </div>
    {!data && !error && <p role="status">Loading overview…</p>}
    {error && <p className="store-error" role="alert">{error}</p>}
    {data && <>
      <div className="metric-grid">
        <article><h3>Orders placed</h3><strong>{data.totals.placed}</strong></article>
        <article><h3>Open orders</h3><strong>{data.totals.toFulfill}</strong></article>
        <article><h3>Paid orders</h3><strong>{data.totals.paid}</strong></article>
        <article><h3>Paid order value</h3><strong>{rows.length
          ? rows.map(([code, amount]) => <span key={code}>{formatMoney(amount, code)}</span>)
          : formatMoney(0, currency)}</strong></article>
      </div>
      <div className="dashboard-columns">
        <section className="store-panel">
          <h2>Daily orders</h2>
          <div className="daily-orders" role="img" aria-label={`Orders placed by UTC day. ${data.totals.placed} total.`}>
            {data.daily.map(day => <span key={day.date} title={`${day.date} · ${day.orders} orders`}
              style={{ '--bar': `${day.orders / peak * 100}%` } as React.CSSProperties} />)}
          </div>
          <div className="chart-dates"><time>{data.daily[0]?.date}</time><time>{data.daily.at(-1)?.date}</time></div>
          <p className="store-muted">Totals use the order date. Paid value includes delivery and tax.</p>
          <button className="store-text-button" onClick={onViewOrders}>View orders</button>
        </section>
        <section className="store-panel">
          <h2>Top prints</h2>
          {data.topPrints.length === 0 ? <p>Prints will appear here after orders are paid.</p> : (
            <ol className="top-prints">{data.topPrints.map(print => <li key={print.printId}>
              <span>{print.title}</span><strong>{print.units} sold</strong>
            </li>)}</ol>
          )}
        </section>
      </div>
    </>}
  </section>;
}
