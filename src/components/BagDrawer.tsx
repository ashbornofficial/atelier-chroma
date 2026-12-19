import { useEffect, useRef } from 'react';
import { PRINTS } from '../data/prints';
import type { BagLineItem } from '../utils/bag';
import { CropThumbnail } from './CropThumbnail';
import { formatMoney, priceVariant, type Catalog } from '../store/model';

interface BagDrawerProps {
  open: boolean;
  items: ReadonlyArray<BagLineItem>;
  catalog: Catalog;
  revealingKey: string | null;
  reducedMotion: boolean;
  onClose: () => void;
  onUpdateQty: (key: string, delta: number) => void;
  onRemove: (key: string) => void;
}

export function BagDrawer({ open, items, catalog, revealingKey, reducedMotion, onClose, onUpdateQty, onRemove }: BagDrawerProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const focusBefore = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!open) return;
    focusBefore.current = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    return () => {
      requestAnimationFrame(() => focusBefore.current?.focus());
    };
  }, [open]);

  const valid = (item: BagLineItem) => {
    if (!catalog.products[item.printId]?.active) return false;
    return Number.isSafeInteger(priceVariant(catalog, item));
  };
  const everythingAvailable = items.every(valid);
  const subtotal = items.reduce((sum, item) => sum + (valid(item) ? priceVariant(catalog, item) * item.qty : 0), 0);

  return (
    <>
      <div className={`drawer-backdrop${open ? ' is-open' : ''}`} aria-hidden="true" onClick={onClose} />
      <aside
        ref={drawerRef}
        className={`drawer${open ? ' is-open' : ''}`}
        role="dialog"
        aria-modal={open ? true : undefined}
        aria-labelledby="bag-title"
        aria-hidden={!open}
        inert={!open}
        data-testid="bag-drawer"
        onKeyDown={event => {
          if (event.key !== 'Tab') return;
          const focusable = drawerRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled), a[href]');
          const first = focusable?.[0];
          const last = focusable?.[focusable.length - 1];
          if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
          if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }}
      >
        <div className="drawer-head">
          <h2 className="drawer-title" id="bag-title">Your bag</h2>
          <button ref={closeRef} className="drawer-close" aria-label="Close bag" onClick={onClose}>×</button>
        </div>
        <div className="drawer-body">
          {items.length === 0 ? <div className="drawer-empty">Your bag is empty</div> : (
            <ul className="drawer-list">
              {items.map(item => {
                const print = PRINTS[item.printId];
                return (
                  <li key={item.key} className={`drawer-item${revealingKey === item.key && !reducedMotion ? ' is-entering' : ''}`}>
                    <div className="drawer-thumb-wrap"><CropThumbnail printIndex={item.printId} className="drawer-thumb" /></div>
                    <div className="drawer-item-info">
                      <div className="drawer-item-top">
                        <div>
                          <div className="drawer-item-title">{print?.title ?? 'Print'}</div>
                          <div className="drawer-item-size">{item.size} · {item.paper}</div>
                          <div className="drawer-item-size">{item.signature} · {item.frame}</div>
                        </div>
                        <div className="drawer-item-price">{valid(item) ? formatMoney(priceVariant(catalog, item) * item.qty, catalog.currency) : 'Unavailable'}</div>
                      </div>
                      <div className="drawer-item-actions">
                        <div className="drawer-qty">
                          <button className="drawer-qty-btn" disabled={item.qty <= 1} aria-label={`Decrease quantity for ${print?.title}`} onClick={() => onUpdateQty(item.key, -1)}>−</button>
                          <span className="drawer-qty-val">{item.qty}</span>
                          <button className="drawer-qty-btn" disabled={item.qty >= 9} aria-label={`Increase quantity for ${print?.title}`} onClick={() => onUpdateQty(item.key, 1)}>+</button>
                        </div>
                        <button className="drawer-trash" aria-label={`Remove ${print?.title}`} onClick={() => {
                          onRemove(item.key);
                          closeRef.current?.focus();
                        }}>×</button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="drawer-foot">
          <div className="drawer-subtotal"><span>Subtotal</span><span data-testid="bag-subtotal" aria-live="polite">{formatMoney(subtotal, catalog.currency)}</span></div>
          {!everythingAvailable && <p className="drawer-note">Remove unavailable prints to continue.</p>}
          {items.length && everythingAvailable
            ? <a className="checkout-btn" href="/checkout">Checkout →</a>
            : <button className="checkout-btn" disabled>Checkout →</button>}
        </div>
      </aside>
    </>
  );
}
