import { lazy, Suspense } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import './store/store.css';
import { BRAND_NAME } from './store/brand';

const Gallery = lazy(() => import('./App'));
const Store = lazy(() => import('./store/StorePages'));
const path = location.pathname.replace(/\/$/, '');
const isStore = ['/account', '/checkout', '/admin', '/info', '/help'].includes(path) || path.startsWith('/orders/');

createRoot(document.getElementById('root')!).render(
  <Suspense fallback={<div className="store-loading" role="status">Opening {BRAND_NAME}…</div>}>
    {isStore ? <Store /> : <Gallery />}
  </Suspense>,
);
