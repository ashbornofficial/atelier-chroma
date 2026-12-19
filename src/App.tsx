import { useCallback, useEffect, useRef, useState } from 'react';
import { BagDrawer } from './components/BagDrawer';
import { GalleryHud } from './components/GalleryHud';
import { ListView } from './components/ListView';
import { BRAND_NAME, COLLECTION_NAME, STORE_TITLE } from './store/brand';
import { NavHeader } from './components/NavHeader';
import { PrintPage, type SelectedPrintOptions } from './components/PrintPage';
import { ART_SHEET_URL, getDomCropStyle, PRINTS } from './data/prints';
import type { PrintSlot } from './scene/cameraMath';
import type { PillState, ScreenRect, SilkRoomScene } from './scene/SilkRoomScene';
import { addBagItem, getBagCount, removeBagItem, updateBagQty, type BagLineItem } from './utils/bag';
import { api, BAG_KEY, SAVED_KEY, useStoredState } from './store/client';
import { FALLBACK_CATALOG, printSlug, type Account, type Catalog } from './store/model';

type View = { mode: 'gallery' | 'list' | 'page'; saved: boolean; printId: number };
const emptyPill = { visible: false, x: 0, y: 0 };

function routeView(): View {
  const pathname = window.location.pathname.replace(/\/$/, '');
  const print = PRINTS.find(item => pathname === `/prints/${printSlug(item.id)}`);
  if (print) return { mode: 'page', saved: false, printId: print.id };
  if (!pathname) return { mode: 'gallery', saved: false, printId: 0 };
  return { mode: 'list', saved: pathname === '/saved', printId: 0 };
}

export default function App() {
  const [view, setView] = useState<View>(routeView);
  const [catalog, setCatalog] = useState<Catalog>(FALLBACK_CATALOG);
  const [account, setAccount] = useState<Account | null>(null);
  const [bag, setBag] = useStoredState<BagLineItem[]>(BAG_KEY, []);
  const [saved, setSaved] = useStoredState<number[]>(SAVED_KEY, []);
  const [introReady, setIntroReady] = useState(() => routeView().mode !== 'gallery');
  const [gpuUnavailable, setGpuUnavailable] = useState(false);
  const [focused, setFocused] = useState<PrintSlot | null>(null);
  const [pill, setPill] = useState<PillState>(emptyPill);
  const [cursor, setCursor] = useState('grab');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [detailsVisible, setDetailsVisible] = useState(true);
  const [imageHidden, setImageHidden] = useState(false);
  const [searchRequest, setSearchRequest] = useState(0);
  const galleryMount = useRef<HTMLDivElement>(null);
  const hero = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  const scene = useRef<SilkRoomScene | null>(null);
  const sceneRequested = useRef(false);
  const paused = useRef(false);
  const lastPrint = useRef<number | null>(view.mode === 'page' ? view.printId : null);
  const drawerOpener = useRef<HTMLElement | null>(null);
  const flyer = useRef<{ node: HTMLDivElement; animation: Animation } | null>(null);
  const frame = useRef(0);
  const detailsTimer = useRef(0);
  const sceneCallbacks = useRef<(printId: number, rect: ScreenRect) => void>(() => {});
  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const cancelFlyer = useCallback(() => {
    window.cancelAnimationFrame(frame.current);
    window.clearTimeout(detailsTimer.current);
    if (flyer.current) {
      const current = flyer.current;
      flyer.current = null;
      current.animation.cancel();
      current.node.remove();
    }
  }, []);

  const navigate = useCallback((path: string) => {
    if (window.location.pathname !== path) history.pushState({}, '', path);
    const next = routeView();
    setView(next);
    setPill(emptyPill);
    if (next.mode === 'page') lastPrint.current = next.printId;
    document.title = next.mode === 'page' ? `${PRINTS[next.printId].title} — ${BRAND_NAME}` : STORE_TITLE;
  }, []);

  const openList = useCallback((savedOnly = false, search = false) => {
    cancelFlyer();
    setDetailsVisible(true);
    setImageHidden(false);
    navigate(savedOnly ? '/saved' : '/shop');
    if (search) setSearchRequest(value => value + 1);
  }, [cancelFlyer, navigate]);

  const openGallery = useCallback(() => {
    if (gpuUnavailable) {
      openList();
      return;
    }
    cancelFlyer();
    setDetailsVisible(true);
    setImageHidden(false);
    navigate('/');
    if (view.mode !== 'gallery' && lastPrint.current !== null) scene.current?.focusNearestPrint(lastPrint.current);
  }, [cancelFlyer, gpuUnavailable, navigate, openList, view.mode]);

  const openPrint = useCallback((id: number, rect: ScreenRect) => {
    cancelFlyer();
    navigate(`/prints/${printSlug(id)}`);
    page.current?.scrollTo({ top: 0, behavior: 'instant' });
    if (reduced() || rect.width < 2 || rect.height < 2) {
      setDetailsVisible(true);
      setImageHidden(false);
      return;
    }
    setDetailsVisible(false);
    setImageHidden(true);
    detailsTimer.current = window.setTimeout(() => setDetailsVisible(true), 480);
    frame.current = requestAnimationFrame(() => {
      const target = hero.current?.getBoundingClientRect();
      if (!target || target.width < 2 || target.height < 2) {
        setImageHidden(false);
        return;
      }
      const node = document.createElement('div');
      node.className = 'print-flyer';
      node.setAttribute('aria-hidden', 'true');
      Object.assign(node.style, {
        left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px`,
        backgroundImage: `url("${ART_SHEET_URL}")`, backgroundRepeat: 'no-repeat', ...getDomCropStyle(id, rect.width, rect.height),
      });
      document.body.appendChild(node);
      const animation = node.animate([
        { transform: 'translate(0, 0) scale(1)' },
        { transform: `translate(${target.left - rect.left}px, ${target.top - rect.top}px) scale(${target.width / rect.width}, ${target.height / rect.height})` },
      ], { duration: 340, easing: 'cubic-bezier(.25,.75,.25,1)', fill: 'forwards' });
      flyer.current = { node, animation };
      animation.onfinish = () => {
        if (flyer.current?.node !== node) return;
        node.remove();
        flyer.current = null;
        setImageHidden(false);
      };
    });
  }, [cancelFlyer, navigate]);

  useEffect(() => {
    sceneCallbacks.current = openPrint;
  }, [openPrint]);

  useEffect(() => {
    const controller = new AbortController();
    if (routeView().mode === 'page') document.title = `${PRINTS[routeView().printId].title} — ${BRAND_NAME}`;
    api<Catalog>('/catalog', { signal: controller.signal }).then(setCatalog).catch(() => {});
    api<{ account: Account | null }>('/account', { signal: controller.signal }).then(data => setAccount(data.account)).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const onBack = () => {
      cancelFlyer();
      setDetailsVisible(true);
      setImageHidden(false);
      setDrawerOpen(false);
      if (gpuUnavailable && routeView().mode === 'gallery') {
        history.replaceState({}, '', '/shop');
      }
      navigate(location.pathname);
      page.current?.scrollTo({ top: 0, behavior: 'instant' });
    };
    window.addEventListener('popstate', onBack);
    return () => window.removeEventListener('popstate', onBack);
  }, [cancelFlyer, gpuUnavailable, navigate]);

  const wantsGallery = view.mode === 'gallery';
  useEffect(() => {
    paused.current = !wantsGallery || drawerOpen;
    scene.current?.setPaused(paused.current);
  }, [wantsGallery, drawerOpen]);

  useEffect(() => {
    if (!wantsGallery || sceneRequested.current || gpuUnavailable) return;
    sceneRequested.current = true;
    let ready = false;
    let art = false;
    let fonts = false;
    const reveal = () => {
      if (ready) return;
      ready = true;
      setIntroReady(true);
      scene.current?.startIntro();
    };
    const timer = window.setTimeout(reveal, 3000);
    import('./scene/SilkRoomScene').then(({ SilkRoomScene }) => {
      if (!galleryMount.current) return;
      const instance = new SilkRoomScene(galleryMount.current, {
        onFocusChange: slot => { setFocused(slot); if (slot) lastPrint.current = slot.printIndex; },
        onOpenPrint: (id, rect) => sceneCallbacks.current(id, rect),
        onCursorChange: setCursor,
        onPillChange: setPill,
        onArtLoaded: () => { art = true; if (fonts) reveal(); },
      });
      scene.current = instance;
      instance.setPaused(paused.current);
      if (ready) instance.startIntro();
      const toFocus = lastPrint.current;
      if (toFocus !== null && !paused.current) instance.focusNearestPrint(toFocus);
      Promise.resolve(document.fonts?.ready).then(() => {
        instance.redrawLabels();
        fonts = true;
        if (art) reveal();
      });
    }).catch(() => {
      window.clearTimeout(timer);
      setGpuUnavailable(true);
      setIntroReady(true);
      if (routeView().mode === 'gallery') {
        history.replaceState({}, '', '/shop');
        navigate('/shop');
      }
    }).finally(() => {
      if (ready) window.clearTimeout(timer);
    });
  }, [wantsGallery, gpuUnavailable, navigate]);

  useEffect(() => () => {
    scene.current?.dispose();
    cancelFlyer();
  }, [cancelFlyer]);

  const openBag = useCallback(() => {
    drawerOpener.current = document.activeElement as HTMLElement | null;
    setDrawerOpen(true);
  }, []);
  const closeBag = useCallback(() => {
    setDrawerOpen(false);
    requestAnimationFrame(() => drawerOpener.current?.focus());
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (drawerOpen) closeBag();
        else if (view.mode !== 'gallery') openGallery();
        else scene.current?.stepBack();
      }
      if (drawerOpen) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        openList(false, true);
        return;
      }
      if (view.mode !== 'gallery' || (event.target as HTMLElement)?.closest('input, textarea, select')) return;
      if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(event.key)) {
        event.preventDefault();
        scene.current?.stepArrow(event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeBag, drawerOpen, openGallery, openList, view.mode]);

  const add = (printId: number, options: SelectedPrintOptions) => {
    setBag(previous => addBagItem(previous, { printId, ...options }, Date.now()).items);
    openBag();
  };

  const headingMode = view.mode !== 'gallery';
  return (
    <div className="satinade-root" data-view={view.mode} data-focused={focused?.printIndex ?? 'none'} data-intro={introReady ? 'ready' : 'loading'}>
      <div inert={drawerOpen}>
        <NavHeader isOverlayOpen={headingMode} bagCount={getBagCount(bag)} savedCount={saved.length}
          introReady={introReady || headingMode} currency={catalog.currency} account={account}
          onGoGallery={openGallery} onGoList={() => openList()} onSearch={() => openList(false, true)}
          onSaved={() => openList(true)} onOpenBag={openBag} />
        <main className={`gallery-stage cursor-${cursor}`} aria-label={`${COLLECTION_NAME} 3D gallery`} inert={headingMode} aria-hidden={headingMode}>
          <div ref={galleryMount} className="canvas-mount" />
          <div id="veil" className={introReady ? 'is-clear' : ''} aria-hidden="true" />
        </main>
        {!gpuUnavailable && <GalleryHud visible={!headingMode} activeView={view.mode} isFocused={focused !== null}
          introReady={introReady} pill={pill} onPrev={() => scene.current?.stepArrow(-1)} onNext={() => scene.current?.stepArrow(1)}
          onSelectGallery={openGallery} onSelectList={() => openList()}
          onOpenFocusedFromPill={() => {
            const rect = focused && scene.current?.getSlotScreenRect(focused);
            if (focused && rect) openPrint(focused.printIndex, rect);
          }} />}
        <PrintPage open={view.mode === 'page'} printId={view.printId} catalog={catalog} canViewRoom={!gpuUnavailable}
          imageHidden={imageHidden} detailsVisible={detailsVisible} isSaved={saved.includes(view.printId)}
          heroImageRef={hero} scrollContainerRef={page} onAddToBag={add} onSelectCollectionPrint={openPrint}
          onToggleSaved={id => setSaved(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous, id])}
          onViewInRoom={openGallery} />
        <ListView open={view.mode === 'list'} savedOnly={view.saved} searchRequest={searchRequest} saved={saved}
          catalog={catalog} canViewRoom={!gpuUnavailable} onGallery={openGallery} onSelectPrint={openPrint} onShowAll={() => openList()} />
      </div>
      <BagDrawer open={drawerOpen} items={bag} catalog={catalog} revealingKey={null} reducedMotion={reduced()} onClose={closeBag}
        onUpdateQty={(key, delta) => setBag(previous => updateBagQty(previous, key, delta))}
        onRemove={key => setBag(previous => removeBagItem(previous, key))} />
    </div>
  );
}
