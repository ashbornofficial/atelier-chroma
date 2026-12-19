import { useEffect, useState, type FormEvent } from 'react';
import { PRINTS } from '../data/prints';
import { api, post } from './client';
import { AdminOverview } from './AdminOverview';
import { AdminPromotions } from './AdminPromotions';
import { formatMoney, OPTION_GROUPS, paymentLabel, type Account, type GroupName, type Order, type OrderStatus, type PaymentMethod, type StoreSettings } from './model';

interface AdminSettingsData {
  settings: StoreSettings;
  gateways: Partial<Record<PaymentMethod, string>>;
  onlineAvailable: boolean;
  emailConfigured: boolean;
  queuedEmails: number;
  failedEmails: number;
}
type OrdersData = { orders: Order[]; next: string | null };

const statuses: Record<OrderStatus, OrderStatus[]> = {
  placed: ['placed', 'processing', 'cancelled'],
  processing: ['processing', 'shipped', 'cancelled'],
  shipped: ['shipped', 'delivered'],
  delivered: ['delivered'],
  cancelled: ['cancelled'],
};
const methodNames = { cod: 'Cash on delivery', manual: 'Manual payment', stripe: 'Stripe', razorpay: 'Razorpay', custom: 'Custom gateway' };
const labels: Record<GroupName, string> = { size: 'Size', paper: 'Paper', signature: 'Signature', frame: 'Frame' };
const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'The action failed. Try again.';

function PriceInput({ price, onChange, label, currency }: {
  price: number | null; onChange: (value: number | null) => void; label: string; currency: string;
}) {
  return <label>{label} <span className="store-muted">({currency})</span>
    <input type="number" inputMode="decimal" min="0" max="1000000" step="0.01"
      value={price === null ? '' : price / 100}
      onChange={event => onChange(event.target.value ? Math.round(Number(event.target.value) * 100) : null)} />
  </label>;
}

function ManageOrder({ order, onSaved }: { order: Order; onSaved: (order: Order) => void }) {
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(order.status);
  const manualCanConfirm = order.method === 'manual' && order.paymentStatus === 'review';
  const codCanConfirm = order.method === 'cod' && order.paymentStatus === 'unpaid';
  const canConfirm = order.status !== 'cancelled' && (manualCanConfirm || codCanConfirm);
  const update = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    setNotice('');
    const form = new FormData(event.currentTarget);
    try {
      const result = await api<{ order: Order }>(`/admin/orders/${order.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          status,
          carrier: form.get('carrier'),
          trackingCode: form.get('trackingCode'),
          confirmPayment: form.get('confirmPayment') === 'on',
        }),
      });
      onSaved(result.order);
      setNotice('Order updated.');
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setBusy(false); }
  };
  return <details className="admin-order">
    <summary>
      <strong>{order.number}</strong><span>{order.email}</span><span className="store-status">{order.status}</span>
      <span>{formatMoney(order.quote.total, order.quote.currency)}</span>
    </summary>
    <div className="admin-order-inner">
      <div>
        <p>{order.createdAt.slice(0, 10)} · {order.methodLabel} · <strong>{paymentLabel(order.paymentStatus)}</strong></p>
        {order.paymentReference && <p>Payment reference <strong>{order.paymentReference}</strong></p>}
        {order.quote.delivery && <p>{order.quote.delivery.label}{order.quote.delivery.transit ? ` · ${order.quote.delivery.transit} after dispatch` : ''}</p>}
        {order.quote.couponCode && <p>Promo code <strong>{order.quote.couponCode}</strong></p>}
        <address>{order.address.name} · {order.address.phone}<br />{order.address.line1}
          {order.address.line2 && `, ${order.address.line2}`}<br />{order.address.city}, {order.address.region} {order.address.postalCode}, {order.address.country}</address>
        <ul className="admin-order-lines">{order.quote.lines.map((line, index) => <li key={index}>
          <strong>{line.title} × {line.qty}</strong><span>{line.size} · {line.paper} · {line.frame} · {line.signature}</span>
        </li>)}</ul>
        <a className="store-text-button" href={`/orders/${order.id}`}>Open order details</a>
      </div>
      <form className="store-form" onSubmit={update}>
        <label>Fulfillment<select value={status} onChange={event => setStatus(event.target.value as OrderStatus)}>
          {statuses[order.status].map(value => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <label>Carrier<input name="carrier" defaultValue={order.carrier ?? ''} maxLength={80} /></label>
        <label>Tracking code<input name="trackingCode" defaultValue={order.trackingCode ?? ''} maxLength={100} /></label>
        {canConfirm && <label className="store-check"><input name="confirmPayment" type="checkbox" />{manualCanConfirm ? 'I verified that the payment was received' : 'Cash has been collected'}</label>}
        <button className="store-button" disabled={busy}>{busy ? 'Saving…' : 'Update order'}</button>
        {error && <p className="store-error" role="alert">{error}</p>}
        {notice && <p className="store-note" role="status">{notice}</p>}
      </form>
    </div>
  </details>;
}

export function AdminPage({ account }: { account: Account | null }) {
  const [active, setActive] = useState<'overview' | 'orders' | 'pricing' | 'promotions' | 'payments'>('overview');
  const [config, setConfig] = useState<AdminSettingsData | null>(null);
  const [orders, setOrders] = useState<OrdersData>({ orders: [], next: null });
  const [query, setQuery] = useState('');
  const [orderStatus, setOrderStatus] = useState('');
  const [appliedFilter, setAppliedFilter] = useState({ search: '', status: '' });
  const [ordersBusy, setOrdersBusy] = useState(false);
  const [fetching, setFetching] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const requestOrders = async (filter: { search: string; status: string }, before?: string) => {
    const params = new URLSearchParams({ search: filter.search });
    if (filter.status) params.set('status', filter.status);
    if (before) params.set('before', before);
    setOrdersBusy(true);
    try {
      const result = await api<OrdersData>(`/admin/orders?${params}`);
      setAppliedFilter(filter);
      setOrders(previous => ({ orders: before ? [...previous.orders, ...result.orders] : result.orders, next: result.next }));
    } finally {
      setOrdersBusy(false);
    }
  };

  useEffect(() => {
    if (account?.role !== 'admin') return;
    const controller = new AbortController();
    api<AdminSettingsData>('/admin/settings', { signal: controller.signal }).then(setConfig).catch(reason => {
      if (!controller.signal.aborted) setError(errorMessage(reason));
    }).finally(() => {
      if (!controller.signal.aborted) setFetching(false);
    });
    return () => controller.abort();
  }, [account?.role]);

  const selectSection = (section: typeof active) => {
    setActive(section);
    setError('');
    setNotice('');
    if (section === 'orders' && !ordersBusy) requestOrders(appliedFilter).catch(reason => setError(errorMessage(reason)));
  };

  if (!account) return <section className="store-panel store-auth"><h1>Store admin</h1><a className="store-button" href="/account?next=%2Fadmin">Sign in</a></section>;
  if (account.role !== 'admin') return <section className="store-panel"><h1>Store admin</h1><p>This area is available to store administrators.</p><a href="/account" className="store-text-button">Your account</a></section>;

  const settings = config?.settings;
  const change = (edit: (previous: StoreSettings) => StoreSettings) => {
    setConfig(previous => previous ? { ...previous, settings: edit(previous.settings) } : previous);
  };
  const field = <K extends keyof StoreSettings>(key: K, value: StoreSettings[K]) => change(previous => ({ ...previous, [key]: value }));
  const saveSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const result = await api<{ settings: StoreSettings }>('/admin/settings', { method: 'PUT', body: JSON.stringify(settings) });
      setConfig(previous => previous ? { ...previous, settings: result.settings } : previous);
      setNotice('Store settings saved.');
    } catch (reason) { setError(errorMessage(reason)); }
    finally { setSaving(false); }
  };

  return <>
    <div className="store-titlebar"><div><h1>Store admin</h1><p>{account.email}</p></div><a className="store-text-button" href="/shop">View storefront</a></div>
    <nav className="admin-tabs" aria-label="Admin sections">
      {([
        ['overview', 'Overview'],
        ['orders', 'Orders'],
        ['pricing', 'Catalog & pricing'],
        ['promotions', 'Promotions'],
        ['payments', 'Payments & delivery'],
      ] as const).map(([key, label]) => <button key={key} aria-pressed={active === key} className="store-button store-button--quiet" onClick={() => selectSection(key)}>{label}</button>)}
    </nav>
    {error && <p className="store-error" role="alert">{error}</p>}
    {notice && <p className="store-note" role="status">{notice}</p>}
    {fetching && <p role="status">Loading store data…</p>}
    {active === 'overview' && <AdminOverview currency={settings?.currency ?? 'INR'} onViewOrders={() => selectSection('orders')} />}
    {active === 'promotions' && settings && <AdminPromotions currency={settings.currency} />}
    {active === 'orders' && !fetching && <section className="store-panel">
      <h2>Orders</h2>
      <form className="admin-search" onSubmit={event => {
        event.preventDefault(); setError(''); requestOrders({ search: query, status: orderStatus }).catch(reason => setError(errorMessage(reason)));
      }}>
        <label><span className="sr-only">Order number or email</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Order number or email" /></label>
        <label><span className="sr-only">Fulfillment filter</span>
          <select value={orderStatus} onChange={event => setOrderStatus(event.target.value)}>
            <option value="">All statuses</option>
            {Object.keys(statuses).map(value => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <button className="store-button store-button--quiet" disabled={ordersBusy}>Search</button>
      </form>
      {orders.orders.length === 0 && <p role="status">{ordersBusy ? 'Loading orders…' : 'No orders found.'}</p>}
      {orders.orders.map(order => <ManageOrder key={order.id} order={order} onSaved={updated => setOrders(previous => ({
        ...previous, orders: previous.orders.map(item => item.id === updated.id ? updated : item)
          .filter(item => !appliedFilter.status || item.status === appliedFilter.status),
      }))} />)}
      {orders.next && <button disabled={ordersBusy} className="store-button store-button--quiet" onClick={() => requestOrders(appliedFilter, orders.next!).catch(reason => setError(errorMessage(reason)))}>More orders</button>}
    </section>}
    {active === 'pricing' && settings && <form className="store-stack" onSubmit={saveSettings}>
      <section className="store-panel">
        <h2>Print prices</h2><p>Set each print’s starting price and whether customers can buy it.</p>
        <div className="admin-product-grid">
          {PRINTS.map(print => <div className="admin-product" key={print.id}>
            <strong>{print.title}</strong>
            <PriceInput price={settings.products[print.id].price} currency={settings.currency} label="Base price" onChange={price =>
              change(previous => ({ ...previous, products: { ...previous.products, [print.id]: { ...previous.products[print.id], price: price ?? 0 } } }))
            } />
            <label className="store-check"><input type="checkbox" checked={settings.products[print.id].active} onChange={event => {
              const active = event.target.checked;
              change(previous => ({ ...previous, products: { ...previous.products, [print.id]: { ...previous.products[print.id], active } } }));
            }} />Available for sale</label>
          </div>)}
        </div>
      </section>
      <section className="store-panel">
        <h2>Variant surcharges</h2>
        {Object.entries(OPTION_GROUPS).map(([group, options]) => <fieldset key={group} className="admin-fields">
          <legend>{labels[group as GroupName]}</legend>
          {options.map(option => <PriceInput key={option} label={option} currency={settings.currency}
            price={settings.adjustments[group as GroupName][option]}
            onChange={price => change(previous => ({
              ...previous, adjustments: {
                ...previous.adjustments, [group]: { ...previous.adjustments[group as GroupName], [option]: price ?? 0 },
              },
            }))} />)}
        </fieldset>)}
      </section>
      <button className="store-button" disabled={saving}>{saving ? 'Saving…' : 'Save pricing'}</button>
    </form>}
    {active === 'payments' && settings && config && <form className="store-stack" onSubmit={saveSettings}>
      <section className="store-panel store-form">
        <h2>Checkout payment methods</h2>
        {(Object.keys(methodNames) as PaymentMethod[]).map(method => <label key={method} className="store-check">
          <input type="checkbox" checked={settings.enabledMethods.includes(method)} onChange={event => {
            const enabled = event.target.checked;
            field('enabledMethods', enabled ? [...settings.enabledMethods, method] : settings.enabledMethods.filter(id => id !== method));
          }} />
          <span>{config.gateways[method] || methodNames[method]}
            {method === 'razorpay' && settings.currency !== 'INR' ? <small>Available for INR checkout.</small>
              : ['stripe', 'razorpay', 'custom'].includes(method) ? <small>{config.gateways[method] && config.onlineAvailable ? 'Gateway configured' : 'Requires server credentials and an application URL'}</small> : null}
          </span>
        </label>)}
        <label>Manual payment label<input value={settings.manualLabel} maxLength={60} onChange={event => field('manualLabel', event.target.value)} required /></label>
        <label>Manual payment instructions<textarea rows={4} value={settings.manualInstructions} maxLength={1800} onChange={event => field('manualInstructions', event.target.value)} placeholder="Add your UPI ID or bank transfer details. Verified buyers see these after placing an order." /></label>
      </section>
      <section className="store-panel store-form">
        <h2>Delivery and invoice settings</h2>
        <div className="store-fields">
          <label>Delivery country<input value={settings.country} maxLength={80} required onChange={event => field('country', event.target.value)} /></label>
          <label>Store currency<select value={settings.currency} onChange={event => field('currency', event.target.value as StoreSettings['currency'])}><option>INR</option><option>USD</option></select></label>
          <PriceInput label="Flat delivery fee" currency={settings.currency} price={settings.shippingFee} onChange={value => field('shippingFee', value ?? 0)} />
          <PriceInput label="Free delivery minimum" currency={settings.currency} price={settings.freeShippingMinimum} onChange={value => field('freeShippingMinimum', value)} />
          <label>Tax rate (%)<input type="number" min="0" max="100" step=".01" value={settings.taxRate / 100} onChange={event => field('taxRate', Math.round(Number(event.target.value) * 100))} /></label>
        </div>
        <p className="store-muted">Changing currency keeps the same numeric prices. Review catalog and delivery amounts before saving. Leave the free delivery minimum blank to charge the flat fee.</p>
        <label>Standard transit estimate<input value={settings.standardTransit} maxLength={80} placeholder="Example 3–5 working days"
          onChange={event => field('standardTransit', event.target.value)} /></label>
        <label className="store-check"><input type="checkbox" checked={settings.expressDelivery !== null}
          onChange={event => field('expressDelivery', event.target.checked ? { fee: settings.shippingFee, transit: '' } : null)} />Offer express delivery</label>
        {settings.expressDelivery && <div className="store-fields">
          <PriceInput label="Express delivery fee" currency={settings.currency} price={settings.expressDelivery.fee}
            onChange={fee => change(previous => ({ ...previous, expressDelivery: { ...previous.expressDelivery!, fee: fee ?? 0 } }))} />
          <label>Express transit estimate<input value={settings.expressDelivery.transit} maxLength={80} required placeholder="Example 1–2 working days"
            onChange={event => {
              const transit = event.target.value;
              change(previous => ({ ...previous, expressDelivery: { ...previous.expressDelivery!, transit } }));
            }} /></label>
        </div>}
        <p className="store-muted">Transit estimates start after the existing print production and dispatch window.</p>
        <label>Seller name<input value={settings.sellerName} maxLength={100} required onChange={event => field('sellerName', event.target.value)} /></label>
        <label>Seller address<textarea rows={2} value={settings.sellerAddress} maxLength={600} onChange={event => field('sellerAddress', event.target.value)} /></label>
        <label>Tax ID<input value={settings.sellerTaxId} maxLength={80} onChange={event => field('sellerTaxId', event.target.value)} /></label>
      </section>
      <section className="store-panel">
        <h2>Order email</h2>
        <p>{config.emailConfigured ? 'SMTP delivery is configured.' : 'Emails are queued until SMTP and the application URL are configured.'} {config.queuedEmails} queued · {config.failedEmails} failed.</p>
        {config.failedEmails > 0 && <button className="store-button store-button--quiet" type="button" onClick={async () => {
          try {
            await post('/admin/outbox/retry', {});
            setNotice('Failed order emails have been queued for retry.');
            setConfig(previous => previous ? { ...previous, queuedEmails: previous.queuedEmails + previous.failedEmails, failedEmails: 0 } : previous);
          } catch (reason) { setError(errorMessage(reason)); }
        }}>Retry failed emails</button>}
      </section>
      <button className="store-button" disabled={saving}>{saving ? 'Saving…' : 'Save store settings'}</button>
    </form>}
  </>;
}
