import { useEffect, useState, type FormEvent } from 'react';
import { api } from './client';
import { formatMoney, type Coupon, type CouponReport, type StoreSettings } from './model';

function PromotionEditor({ entry, currency, onSaved }: {
  entry?: CouponReport; currency: StoreSettings['currency']; onSaved: (coupon: CouponReport) => void;
}) {
  const [kind, setKind] = useState<Coupon['kind']>(entry?.kind ?? 'percent');
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const pricingCurrency = entry?.currency ?? currency;
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    const params: Coupon = {
      code: String(form.get('code')).trim().toUpperCase(),
      kind,
      value: kind === 'fixed' ? Math.round(Number(form.get('value')) * 100) : Number(form.get('value')),
      currency: pricingCurrency,
      minimum: Math.round(Number(form.get('minimum')) * 100),
      maxUses: form.get('maxUses') ? Number(form.get('maxUses')) : null,
      expiresOn: String(form.get('expiresOn') ?? '') || null,
      active: form.get('active') === 'on',
    };
    setBusy(true);
    setFeedback('');
    setError('');
    try {
      const { coupon } = await api<{ coupon: CouponReport }>(entry ? `/admin/coupons/${encodeURIComponent(entry.code)}` : '/admin/coupons', {
        method: entry ? 'PUT' : 'POST', body: JSON.stringify(params),
      });
      onSaved(coupon);
      setFeedback(`${coupon.code} saved.`);
      if (!entry) { target.reset(); setKind('percent'); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save this code.'); }
    finally { setBusy(false); }
  };
  return <form className="store-form promo-editor" onSubmit={save}>
    <div className="store-fields">
      <label>Promo code<input name="code" required minLength={3} maxLength={24} pattern="[A-Za-z0-9][A-Za-z0-9\-]+" autoCapitalize="characters"
        placeholder="Example SAVE10" defaultValue={entry?.code} readOnly={Boolean(entry)} /></label>
      <label>Discount type<select value={kind} onChange={event => setKind(event.target.value as Coupon['kind'])}>
        <option value="percent">Percentage</option><option value="fixed">Fixed amount</option>
      </select></label>
      <label>{kind === 'percent' ? 'Discount (%)' : `Discount (${pricingCurrency})`}
        <input key={kind} name="value" type="number" required min={kind === 'percent' ? 1 : .01} max={kind === 'percent' ? 90 : 1000000}
          step={kind === 'percent' ? 1 : '.01'}
          defaultValue={entry?.kind === kind ? entry.value / (kind === 'fixed' ? 100 : 1) : kind === 'percent' ? 10 : undefined} />
      </label>
      <label>Minimum subtotal ({pricingCurrency})
        <input name="minimum" type="number" required min="0" step=".01" max="1000000" defaultValue={(entry?.minimum ?? 0) / 100} />
      </label>
      <label>Maximum uses <input name="maxUses" type="number" min="1" max="1000000" step="1" placeholder="Unlimited" defaultValue={entry?.maxUses ?? ''} /></label>
      <label>Valid through (UTC)<input name="expiresOn" type="date" defaultValue={entry?.expiresOn ?? ''} /></label>
    </div>
    <label className="store-check"><input type="checkbox" name="active" defaultChecked={entry?.active ?? true} />Active at checkout</label>
    <button className="store-button" disabled={busy}>{busy ? 'Saving…' : entry ? 'Save promotion' : 'Create promotion'}</button>
    {error && <p className="store-error" role="alert">{error}</p>}
    {feedback && <p className="store-note" role="status">{feedback}</p>}
  </form>;
}

export function AdminPromotions({ currency }: { currency: StoreSettings['currency'] }) {
  const [coupons, setCoupons] = useState<CouponReport[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<{ coupons: CouponReport[] }>('/admin/coupons', { signal: controller.signal }).then(data => setCoupons(data.coupons)).catch(reason => {
      if (!controller.signal.aborted) setError(reason.message);
    });
    return () => controller.abort();
  }, []);
  const save = (updated: CouponReport) => setCoupons(previous => [
    ...(previous ?? []).filter(coupon => coupon.code !== updated.code), updated,
  ].sort((a, b) => a.code.localeCompare(b.code)));
  return <div className="dashboard-columns">
    <section className="store-panel">
      <h2>Promotions</h2>
      {!coupons && !error && <p role="status">Loading promotions…</p>}
      {error && <p className="store-error" role="alert">{error}</p>}
      {coupons?.length === 0 && <p>No promotions yet.</p>}
      {coupons?.map(coupon => (
        <details className="promotion-record" key={coupon.code}>
          <summary><strong>{coupon.code}</strong>
            <span>{coupon.kind === 'percent' ? `${coupon.value}%` : formatMoney(coupon.value, coupon.currency)} off</span>
            <span>{coupon.uses}{coupon.maxUses ? ` / ${coupon.maxUses}` : ''} used</span>
            <span>{coupon.active && (!coupon.expiresOn || coupon.expiresOn >= new Date().toISOString().slice(0, 10)) ? 'Active' : 'Inactive'}</span>
          </summary>
          <PromotionEditor entry={coupon} currency={currency} onSaved={save} />
        </details>
      ))}
    </section>
    <section className="store-panel">
      <h2>Create a promotion</h2>
      <PromotionEditor currency={currency} onSaved={save} />
    </section>
  </div>;
}
