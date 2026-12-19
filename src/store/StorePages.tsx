import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ACCORDION_ITEMS } from '../data/prints';
import { BrandWordmark } from '../components/BrandWordmark';
import { BRAND_NAME, COLLECTION_NAME } from './brand';
import { addBagItem, getBagCount, type BagLineItem } from '../utils/bag';
import { api, BAG_KEY, post, useStoredState } from './client';
import { formatMoney, paymentLabel, type Account, type Address, type Catalog, type DeliveryChoice, type DeliveryId, type Order, type PaymentChoice, type PaymentMethod, type Quote } from './model';
import { OrderSummary } from './OrderSummary';
import { OrderProgress } from './OrderProgress';
import { AdminPage } from './AdminPage';

export function StoreShell({ children, account }: { children: ReactNode; account: Account | null }) {
  return (
    <div className="store-shell">
      <header className="store-header">
        <a className="store-wordmark" href="/"><BrandWordmark /></a>
        <nav aria-label="Store navigation">
          <a href="/">Gallery</a><a href="/shop">Shop</a><a href="/account">Account</a>
          {account?.role === 'admin' && <a href="/admin">Admin</a>}
        </nav>
      </header>
      <main className="store-main">{children}</main>
      <footer className="store-footer"><a href="/info">About {BRAND_NAME}</a><a href="/help">Delivery & returns</a></footer>
    </div>
  );
}

export function ErrorText({ message }: { message: string }) {
  return message ? <p className="store-error" role="alert">{message}</p> : null;
}

const messageFrom = (error: unknown) => error instanceof Error ? error.message : 'Please try again.';
type QuoteData = { quote: Quote; methods: PaymentChoice[]; country: string; deliveryOptions: DeliveryChoice[] };
type QuoteSelection = { delivery?: DeliveryId; couponCode?: string };
const QUOTE_KEY = 'satinade.quote-options';

function savedQuoteSelection(): QuoteSelection {
  try { return JSON.parse(sessionStorage.getItem(QUOTE_KEY) ?? '{}') ?? {}; }
  catch { return {}; }
}
type OrdersData = { orders: Order[]; next: string | null };
type OrderData = { order: Order };

function safeReturn(value: string | null) {
  return value && (/^\/orders\/[\w-]+$/.test(value) || value === '/checkout' || value === '/admin') ? value : '/account';
}

function AccountPage({ account }: { account: Account | null }) {
  const query = new URLSearchParams(location.search);
  const resetToken = query.get('reset');
  const nextPath = safeReturn(query.get('next'));
  const [mode, setMode] = useState<'login' | 'register' | 'reset' | 'confirm'>(resetToken ? 'confirm' : 'login');
  const [orders, setOrders] = useState<OrdersData | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    if (account) api<OrdersData>('/orders').then(setOrders).catch(reason => setError(messageFrom(reason)));
  }, [account]);

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    const form = Object.fromEntries(new FormData(event.currentTarget));
    try {
      if (mode === 'confirm') {
        await post('/password/confirm', { password: form.password, token: resetToken });
        history.replaceState({}, '', '/account');
        setMode('login');
        setNotice('Password updated. Sign in with your new password.');
      } else if (mode === 'reset') {
        await post('/password/reset', { email: form.email });
        setNotice('If an account uses this email, you’ll receive a reset link.');
      } else {
        await post(mode === 'login' ? '/login' : '/register', form);
        location.assign(nextPath);
      }
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const signOut = async () => {
    try {
      await post('/logout', {});
      location.assign('/account');
    } catch (reason) {
      setError(messageFrom(reason));
    }
  };
  if (account && mode !== 'confirm') {
    return <>
      <div className="store-titlebar">
        <div><h1>Your account</h1><p>{account.name} · {account.email}</p></div>
        <button className="store-button store-button--quiet" onClick={signOut}>Sign out</button>
      </div>
      <ErrorText message={error} />
      <section className="store-panel"><h2>Order history</h2>
        {!orders && !error && <p>Loading orders…</p>}
        {orders?.orders.length === 0 && <p>Your orders will appear here. <a className="store-text-button" href="/shop">Browse prints</a></p>}
        {orders && <ul className="store-order-list">{orders.orders.map(order => (
          <li key={order.id}><a href={`/orders/${order.id}`}><strong>{order.number}</strong><span>{order.createdAt.slice(0, 10)} · {order.status} · {paymentLabel(order.paymentStatus)}</span></a><span>{formatMoney(order.quote.total, order.quote.currency)}</span></li>
        ))}</ul>}
        {orders?.next && <button className="store-button store-button--quiet" onClick={async () => {
          try {
            const later = await api<OrdersData>(`/orders?before=${encodeURIComponent(orders.next!)}`);
            setOrders({ orders: [...orders.orders, ...later.orders], next: later.next });
          } catch (reason) { setError(messageFrom(reason)); }
        }}>More orders</button>}
      </section>
    </>;
  }

  const titles = { login: 'Sign in', register: 'Create an account', reset: 'Reset your password', confirm: 'Choose a new password' };
  const switchMode = (next: typeof mode) => { setMode(next); setError(''); setNotice(''); };
  return (
    <section className="store-auth store-panel">
      <h1>{titles[mode]}</h1>
      {nextPath === '/checkout' && <p>Sign in to place your order and access tracking and invoices.</p>}
      <form key={mode} onSubmit={submit} className="store-form">
        {mode === 'register' && <label>Name<input name="name" autoComplete="name" required minLength={1} maxLength={100} /></label>}
        {mode !== 'confirm' && <label>Email<input type="email" name="email" autoComplete="email" required maxLength={254} /></label>}
        {mode !== 'reset' && <label>Password<input type="password" name="password" minLength={mode === 'login' ? 1 : 10} maxLength={128} required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} /></label>}
        <ErrorText message={error} />
        {notice && <p className="store-note" role="status">{notice}</p>}
        <button className="store-button" disabled={busy}>{busy ? 'Please wait…' : mode === 'reset' ? 'Email reset link' : mode === 'confirm' ? 'Save password' : titles[mode]}</button>
      </form>
      <div className="store-auth-actions">
        {mode === 'login' && <><button className="store-text-button" onClick={() => switchMode('register')}>Create an account</button><button className="store-text-button" onClick={() => switchMode('reset')}>Forgot password?</button></>}
        {mode !== 'login' && <button className="store-text-button" onClick={() => switchMode('login')}>Back to sign in</button>}
      </div>
    </section>
  );
}

function CheckoutPage({ account }: { account: Account | null }) {
  const [bag] = useStoredState<BagLineItem[]>(BAG_KEY, []);
  const [data, setData] = useState<QuoteData | null>(null);
  const [method, setMethod] = useState<PaymentMethod | ''>('');
  const [promoInput, setPromoInput] = useState(() => savedQuoteSelection().couponCode ?? '');
  const [quoteError, setQuoteError] = useState('');
  const [updatingQuote, setUpdatingQuote] = useState(false);
  const [pendingDelivery, setPendingDelivery] = useState<DeliveryId>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const quoting = useRef(false);
  const refreshQuote = useCallback(async (selection: QuoteSelection = {}, signal?: AbortSignal) => {
    const next = await api<QuoteData>('/quote', { method: 'POST', body: JSON.stringify({ items: bag, ...selection }), signal });
    if (signal?.aborted) return;
    setData(next);
    setMethod(current => next.methods.some(choice => choice.id === current) ? current : next.methods[0]?.id ?? '');
    try {
      sessionStorage.setItem(QUOTE_KEY, JSON.stringify({ delivery: next.quote.delivery?.id, couponCode: next.quote.couponCode }));
    } catch {}
  }, [bag]);
  useEffect(() => {
    if (!bag.length) return;
    const controller = new AbortController();
    const saved = savedQuoteSelection();
    refreshQuote(saved, controller.signal).catch(async reason => {
      if (controller.signal.aborted) return;
      if (!saved.couponCode && saved.delivery !== 'express') {
        setError(messageFrom(reason));
        return;
      }
      setQuoteError(messageFrom(reason));
      await refreshQuote({}, controller.signal).catch(fallbackError => {
        if (!controller.signal.aborted) setError(messageFrom(fallbackError));
      });
    });
    return () => controller.abort();
  }, [bag.length, refreshQuote]);
  const updateQuote = async (selection: QuoteSelection) => {
    if (quoting.current || submitting.current) return;
    quoting.current = true;
    setUpdatingQuote(true);
    setPendingDelivery(selection.delivery);
    setQuoteError('');
    try {
      await refreshQuote(selection);
      setPromoInput(selection.couponCode ?? '');
    } catch (reason) {
      setQuoteError(messageFrom(reason));
    } finally {
      quoting.current = false;
      setUpdatingQuote(false);
      setPendingDelivery(undefined);
    }
  };
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!data || !account || !method || submitting.current || quoting.current) return;
    submitting.current = true;
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? '');
    const address: Address = {
      name: field('name'), phone: field('phone'), line1: field('line1'), line2: field('line2'),
      city: field('city'), region: field('region'), postalCode: field('postalCode'), country: data.country,
    };
    const selection = { delivery: data.quote.delivery?.id === 'express' ? 'express' as const : undefined, couponCode: data.quote.couponCode };
    const request = { address, method, items: bag, expectedTotal: data.quote.total, currency: data.quote.currency, ...selection };
    // Keep the idempotency key across refreshes without storing the delivery address.
    const bytes = new TextEncoder().encode(JSON.stringify(request));
    setBusy(true);
    setError('');
    try {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const fingerprint = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      let savedAttempt = attempt.current;
      try { savedAttempt = JSON.parse(sessionStorage.getItem('satinade.checkout') ?? 'null') ?? savedAttempt; } catch {}
      const key = savedAttempt?.fingerprint === fingerprint ? savedAttempt.key : crypto.randomUUID();
      attempt.current = { fingerprint, key };
      try { sessionStorage.setItem('satinade.checkout', JSON.stringify(attempt.current)); } catch {}
      const { order } = await post<OrderData>('/orders', { ...request, requestKey: key });
      try { localStorage.removeItem(BAG_KEY); sessionStorage.removeItem('satinade.checkout'); sessionStorage.removeItem(QUOTE_KEY); } catch {}
      location.assign(`/orders/${order.id}`);
    } catch (reason) {
      setError(messageFrom(reason));
      await refreshQuote(selection).catch(async quoteFailure => {
        if (!selection.couponCode && selection.delivery !== 'express') return;
        await refreshQuote().then(() => setQuoteError(messageFrom(quoteFailure))).catch(() => {});
      });
    } finally {
      setBusy(false);
      submitting.current = false;
    }
  };
  return <>
    <div className="store-titlebar"><div><h1>Checkout</h1><p>Prints are made to order and packed for delivery.</p></div><a className="store-text-button" href="/shop">Back to shop</a></div>
    <ErrorText message={error} />
    {!bag.length ? <section className="store-panel"><h2>Your bag is empty</h2><a className="store-button" href="/shop">Find a print</a></section>
      : !data ? !error && <p>Calculating your order…</p> : (
        <div className="store-columns checkout-columns">
          {account ? <form className="store-panel store-form" onSubmit={submit}>
            <h2>Delivery address</h2><p className="store-muted">Order updates will go to {account.email}.</p>
            <div className="store-fields">
              <label>Full name<input name="name" autoComplete="shipping name" defaultValue={account.name} maxLength={100} required /></label>
              <label>Phone<input name="phone" type="tel" autoComplete="shipping tel" maxLength={25} required /></label>
              <label className="store-span">Street address<input name="line1" autoComplete="shipping address-line1" maxLength={150} required /></label>
              <label className="store-span">Apartment or landmark <span className="store-muted">(optional)</span><input name="line2" autoComplete="shipping address-line2" maxLength={150} /></label>
              <label>City<input name="city" autoComplete="shipping address-level2" maxLength={80} required /></label>
              <label>State or region<input name="region" autoComplete="shipping address-level1" maxLength={80} required /></label>
              <label>Postal code<input name="postalCode" autoComplete="shipping postal-code" maxLength={20} required /></label>
              <label>Delivery country<input value={data.country} readOnly /></label>
            </div>
            <p className="store-muted">Unframed prints ship within 3–5 working days. Framed pieces ship within 7–10 working days.</p>
            <fieldset className="store-payment" disabled={updatingQuote || busy}>
              <legend>Delivery service</legend>
              {data.deliveryOptions.map(option => (
                <label key={option.id} className={`payment-choice${option.id === (pendingDelivery ?? data.quote.delivery?.id) ? ' payment-choice--active' : ''}`}>
                  <input type="radio" name="deliveryChoice" checked={option.id === (pendingDelivery ?? data.quote.delivery?.id)}
                    onChange={() => updateQuote({ delivery: option.id, couponCode: data.quote.couponCode })} />
                  <span><strong>{option.label} · {option.fee ? formatMoney(option.fee, data.quote.currency) : 'Free'}</strong>
                    {option.transit && <small>{option.transit} after dispatch</small>}
                  </span>
                </label>
              ))}
            </fieldset>
            <fieldset className="store-payment">
              <legend>Payment method</legend>
              {data.methods.map(option => (
                <label key={option.id} className={`payment-choice${option.id === method ? ' payment-choice--active' : ''}`}>
                  <input type="radio" name="method" checked={option.id === method} onChange={() => setMethod(option.id)} />
                  <span><strong>{option.label}</strong><small>{option.description}</small></span>
                </label>
              ))}
              {data.methods.length === 0 && <p>Checkout is currently unavailable.</p>}
            </fieldset>
            <button className="store-button" disabled={!method || busy || updatingQuote}>{busy ? 'Placing order…' : 'Place order'}</button>
            <ErrorText message={error} />
          </form> : <section className="store-panel"><h2>Sign in to continue</h2>
            <p>Your account keeps your order history, tracking, and invoices in one place.</p>
            <a className="store-button" href="/account?next=%2Fcheckout">Sign in or create account</a>
          </section>}
          <OrderSummary quote={data.quote}>
            <form className="checkout-promo" onSubmit={event => {
              event.preventDefault();
              updateQuote({ delivery: data.quote.delivery?.id, couponCode: promoInput.trim().toUpperCase() });
            }}>
              <label htmlFor="checkout-code">Promo code</label>
              <div>
                <input id="checkout-code" value={promoInput} maxLength={24} autoCapitalize="characters" autoComplete="off"
                  onChange={event => setPromoInput(event.target.value.toUpperCase())} />
                <button className="store-button store-button--quiet" disabled={busy || updatingQuote || !promoInput.trim()}>Apply</button>
              </div>
              {data.quote.couponCode && <p className="promo-applied"><span>{data.quote.couponCode} applied</span>
                <button className="store-text-button" type="button" disabled={busy || updatingQuote}
                  onClick={() => updateQuote({ delivery: data.quote.delivery?.id })}>Remove code</button>
              </p>}
              {updatingQuote && <p className="store-muted" role="status">Updating your total…</p>}
              <ErrorText message={quoteError} />
            </form>
          </OrderSummary>
        </div>
      )}
  </>;
}

function OrderPage({ account }: { account: Account | null }) {
  const orderId = location.pathname.split('/').at(-1)!;
  const [order, setOrder] = useState<Order | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [reordering, setReordering] = useState(false);
  const [reorderMessage, setReorderMessage] = useState('');
  const [reorderUnits, setReorderUnits] = useState(0);
  const gatewayReturn = new URLSearchParams(location.search).has('return');
  const load = useCallback(async () => {
    const data = await api<OrderData>(`/orders/${encodeURIComponent(orderId)}`);
    setOrder(data.order);
    return data.order;
  }, [orderId]);
  useEffect(() => {
    if (!account) return;
    let timer: number | undefined;
    let cancelled = false;
    let checks = 0;
    const refresh = () => load().then(data => {
      if (!cancelled && gatewayReturn && data.paymentStatus !== 'paid' && ++checks < 14) timer = window.setTimeout(refresh, 3500);
    }).catch(reason => { if (!cancelled) setError(messageFrom(reason)); });
    refresh();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [account, gatewayReturn, load]);
  if (!account) return <div className="store-panel store-auth"><h1>View your order</h1><a className="store-button" href={`/account?next=${encodeURIComponent(location.pathname)}`}>Sign in</a></div>;
  if (!order) return <><h1>Order details</h1><ErrorText message={error} />{!error && <p>Loading order…</p>}</>;
  const pay = async () => {
    setBusy(true);
    setError('');
    try {
      const { url } = await post<{ url: string }>(`/orders/${order.id}/pay`, {});
      location.assign(url);
    } catch (reason) { setError(messageFrom(reason)); setBusy(false); }
  };
  const submitReference = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { order: updated } = await post<OrderData>(`/orders/${order.id}/reference`, { reference: new FormData(event.currentTarget).get('reference') });
      setOrder(updated);
    } catch (reason) { setError(messageFrom(reason)); }
    finally { setBusy(false); }
  };
  const buyAgain = async () => {
    setReordering(true);
    setReorderMessage('');
    setReorderUnits(0);
    try {
      const catalog = await api<Catalog>('/catalog');
      const previous: BagLineItem[] = JSON.parse(localStorage.getItem(BAG_KEY) ?? '[]');
      const available = order.quote.lines.filter(line => catalog.products[line.printId]?.active);
      const unavailable = order.quote.lines.length - available.length;
      const next = available.reduce((bag, { title, unitPrice, total, ...variant }) =>
        addBagItem(bag, variant, Date.now()).items, previous);
      const added = getBagCount(next) - getBagCount(previous);
      if (added) localStorage.setItem(BAG_KEY, JSON.stringify(next));
      setReorderUnits(added);
      setReorderMessage(added ? `${added} ${added === 1 ? 'print' : 'prints'} added to your bag at current prices.`
        + (unavailable ? ' Unavailable variants were skipped.' : '')
        : unavailable === order.quote.lines.length ? 'These prints are currently unavailable.' : 'Your bag already has the maximum quantity for these available variants.');
    } catch {
      setReorderMessage('Could not update your bag. Please try again.');
    } finally {
      setReordering(false);
    }
  };
  const { address } = order;
  return <>
    <div className="store-titlebar"><div><h1>{order.number}</h1><p>{order.createdAt.slice(0, 10)} · <span className="store-status">{order.status}</span></p></div><a className="store-text-button" href="/account">Order history</a></div>
    <div className="store-columns">
      <div className="store-stack">
        <section className="store-panel">
          <h2>Payment</h2><p>{order.methodLabel} · <strong>{paymentLabel(order.paymentStatus)}</strong></p>
          {order.method === 'cod' && order.paymentStatus !== 'paid' && order.status !== 'cancelled' && <p>Pay the order total when the package arrives.</p>}
          {order.method === 'manual' && order.paymentStatus !== 'paid' && order.status !== 'cancelled' && <>
            <p className="store-multiline">{order.manualInstructions}</p>
            <form className="store-form" onSubmit={submitReference}>
              <label>Transaction reference<input name="reference" required minLength={3} maxLength={100} defaultValue={order.paymentReference ?? ''} /></label>
              <button className="store-button" disabled={busy}>{order.paymentStatus === 'review' ? 'Update reference' : 'Submit reference'}</button>
            </form>
          </>}
          {gatewayReturn && order.canPay && <p className="store-note" role="status">Waiting for the payment provider to confirm your payment. If you already paid, refresh this status before trying again.</p>}
          {order.canPay && <div className="store-actions">
            <button className={`store-button${gatewayReturn ? ' store-button--quiet' : ''}`} disabled={busy} onClick={pay}>{busy ? 'Opening payment…' : `Pay with ${order.methodLabel}`}</button>
            {gatewayReturn && <button className="store-button store-button--quiet" onClick={() => load().catch(reason => setError(messageFrom(reason)))}>Refresh payment status</button>}
          </div>}
          {order.paymentStatus === 'paid' && <a className="store-button store-button--quiet" href={`/api/orders/${order.id}/invoice`}>Download invoice</a>}
          <ErrorText message={error} />
        </section>
        <section className="store-panel">
          <h2>Delivery</h2>
          <p><strong>{order.quote.delivery?.label ?? 'Standard delivery'}</strong>{order.quote.delivery?.transit && ` · ${order.quote.delivery.transit} after dispatch`}</p>
          <address>{address.name}<br />{address.line1}{address.line2 && <><br />{address.line2}</>}<br />{address.city}, {address.region} {address.postalCode}<br />{address.country}<br />{address.phone}</address>
          {order.trackingCode && <p>Tracking {order.carrier} · <strong>{order.trackingCode}</strong></p>}
        </section>
      </div>
      <div className="store-stack">
        <OrderProgress order={order} />
        <OrderSummary quote={order.quote}>
          <div className="order-repeat">
            <button className="store-button store-button--quiet" disabled={reordering} onClick={buyAgain}>
              {reordering ? 'Adding…' : 'Buy again'}
            </button>
            {reorderUnits > 0 && <a className="store-text-button" href="/checkout">Review checkout</a>}
            {reorderMessage && <p className="store-muted" role="status">{reorderMessage}</p>}
          </div>
        </OrderSummary>
      </div>
    </div>
  </>;
}

export default function StorePages() {
  const [account, setAccount] = useState<Account | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState('');
  const path = location.pathname;
  useEffect(() => {
    api<{ account: Account | null }>('/account').then(result => setAccount(result.account))
      .catch(reason => setError(messageFrom(reason))).finally(() => setLoaded(true));
  }, []);
  let content: ReactNode;
  if (path === '/info') content = <section className="store-panel store-editorial"><h1>{COLLECTION_NAME}</h1><p>{BRAND_NAME} presents nine couture gouache prints in a walk-through gallery. Each print is made to order, with your choice of paper, size, signature and frame.</p><a href="/shop" className="store-button">Explore the collection</a></section>;
  else if (path === '/help') content = <section className="store-panel store-editorial"><h1>Delivery & returns</h1>
    {ACCORDION_ITEMS.map(item => <div key={item.id}><h2>{item.title}</h2><p>{item.body}</p></div>)}
    <p>For tracking and payment updates, open your <a className="store-text-button" href="/account">order history</a>.</p></section>;
  else if (!loaded) content = <p role="status">Opening the store…</p>;
  else if (error) content = <ErrorText message={error} />;
  else if (path === '/checkout') content = <CheckoutPage account={account} />;
  else if (path.startsWith('/orders/')) content = <OrderPage account={account} />;
  else if (path === '/admin') content = <AdminPage account={account} />;
  else content = <AccountPage account={account} />;
  return <StoreShell account={account}>{content}</StoreShell>;
}
