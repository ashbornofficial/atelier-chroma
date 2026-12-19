import type { Account, StoreSettings } from '../store/model';
import { BrandWordmark } from './BrandWordmark';

interface NavHeaderProps {
  isOverlayOpen: boolean;
  bagCount: number;
  savedCount: number;
  introReady: boolean;
  currency: StoreSettings['currency'];
  account: Account | null;
  onGoGallery: () => void;
  onGoList: () => void;
  onSearch: () => void;
  onSaved: () => void;
  onOpenBag: () => void;
}

export function NavHeader(props: NavHeaderProps) {
  const { isOverlayOpen, bagCount, savedCount, introReady, currency, account, onGoGallery, onGoList, onSearch, onSaved, onOpenBag } = props;
  const fade = introReady ? 'intro-fade intro-go' : 'intro-fade';
  return (
    <header className={`nav${isOverlayOpen ? ' nav--solid' : ''}`} data-testid="main-nav">
      <button className={`nav-logo ${fade}`} onClick={onGoGallery}><BrandWordmark /></button>
      <nav className={`nav-links ${fade}`} aria-label="Primary navigation">
        <button className="nav-link" onClick={onGoGallery}>Gallery</button>
        <button className="nav-link" onClick={onGoList}>Shop</button>
        <a className="nav-link" href="/info">Info</a>
        <a className="nav-link" href="/help">Help</a>
      </nav>
      <div className={`nav-right ${fade}`}>
        <button className="nav-search store-search-button" aria-label="Search prints" onClick={onSearch}>
          <svg className="nav-search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
            <circle cx="11" cy="11" r="7" /><path d="m16 16 4 4" />
          </svg>
          <span className="nav-search-placeholder">Search…</span><kbd className="nav-kbd">⌘K</kbd>
        </button>
        <span className="nav-currency">{currency}</span>
        <a className="nav-icon-btn store-account-link" href={account?.role === 'admin' ? '/admin' : '/account'} aria-label={account?.role === 'admin' ? 'Store admin' : 'Account'}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <circle cx="12" cy="8" r="4" /><path d="M4.5 20c1.4-3.7 4.1-5.5 7.5-5.5s6.1 1.8 7.5 5.5" />
          </svg>
        </a>
        <button className="nav-icon-btn store-saved-link" aria-label={savedCount ? `Saved prints (${savedCount})` : 'Saved prints'} onClick={onSaved}>
          <svg viewBox="0 0 24 24" fill={savedCount ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
            <path d="M12 20.4l-1.2-1.1C6 15 3 12.2 3 8.8 3 6.1 5.1 4 7.8 4c1.6 0 3.1.8 4.2 2.1C13.1 4.8 14.6 4 16.2 4 18.9 4 21 6.1 21 8.8c0 3.4-3 6.2-7.8 10.5L12 20.4z" />
          </svg>
        </button>
        <button className="nav-icon-btn nav-icon-bag" aria-label={`Shopping bag${bagCount ? `, ${bagCount} items` : ''}`} onClick={onOpenBag}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 8h12l1 12H5L6 8zM9 8V6.5a3 3 0 0 1 6 0V8" />
          </svg>
          {bagCount > 0 && <span className="nav-bag-badge" data-testid="bag-badge">{bagCount}</span>}
        </button>
      </div>
    </header>
  );
}
