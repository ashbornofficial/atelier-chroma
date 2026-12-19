import React, { useLayoutEffect, useRef } from 'react';
import type { PillState } from '../scene/SilkRoomScene';
import { SMALL_SCREEN_QUERY } from '../scene/cameraMath';

interface GalleryHudProps {
  visible: boolean;
  activeView: 'gallery' | 'list' | 'page';
  isFocused: boolean;
  introReady: boolean;
  pill: PillState;
  onPrev: () => void;
  onNext: () => void;
  onSelectGallery: () => void;
  onSelectList: () => void;
  onOpenFocusedFromPill?: () => void;
}

export const GalleryHud: React.FC<GalleryHudProps> = ({
  visible,
  activeView,
  isFocused,
  introReady,
  pill,
  onPrev,
  onNext,
  onSelectGallery,
  onSelectList,
  onOpenFocusedFromPill,
}) => {
  const headlineRowRef = useRef<HTMLDivElement | null>(null);
  const headlineRef = useRef<HTMLHeadingElement | null>(null);
  const enterLinkRef = useRef<HTMLButtonElement | null>(null);

  useLayoutEffect(() => {
    const positionEnterLink = () => {
      const row = headlineRowRef.current;
      const h1 = headlineRef.current;
      const link = enterLinkRef.current;
      if (!row || !h1 || !link) return;

      const isSmall = window.matchMedia(SMALL_SCREEN_QUERY).matches;
      if (isSmall) {
        link.style.left = '';
        return;
      }

      const rowRect = row.getBoundingClientRect();
      const h1Rect = h1.getBoundingClientRect();
      const u = Math.min(window.innerWidth / 1440, window.innerHeight / 900);
      const offsetLeft = h1Rect.right - rowRect.left + 26 * u;
      link.style.left = `${offsetLeft}px`;
    };

    positionEnterLink();
    window.addEventListener('resize', positionEnterLink);
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) positionEnterLink();
    });
    return () => {
      cancelled = true;
      window.removeEventListener('resize', positionEnterLink);
    };
  }, [introReady]);

  const riseClass = introReady ? 'mask-rise mask-go' : 'mask-rise';

  const showToggle = activeView === 'gallery';

  return (
    <>
      <div
        className={`gui${visible ? '' : ' gui--hidden'}`}
        aria-hidden={!visible}
        inert={!visible}
      >
        <div className="gui-arrows">
          <button
            type="button"
            className="arrow-btn"
            aria-label="Previous print"
            onClick={onPrev}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="11 6 5 12 11 18" />
            </svg>
          </button>
          <button
            type="button"
            className="arrow-btn"
            aria-label="Next print"
            onClick={onNext}
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="5" y1="12" x2="19" y2="12" />
              <polyline points="13 6 19 12 13 18" />
            </svg>
          </button>
        </div>

        <div className="gui-hint" data-testid="gallery-hint">
          <span className="mask-line">
            <span
              className={riseClass}
              style={{ '--intro-i': 0 } as React.CSSProperties}
            >
              {isFocused
                ? 'Click the painting to open it'
                : 'Scroll or drag to walk round'}
            </span>
          </span>
          <span className="mask-line">
            <span
              className={riseClass}
              style={{ '--intro-i': 1 } as React.CSSProperties}
            >
              {isFocused
                ? 'Esc or click away to step back'
                : 'Click a painting to look closer'}
            </span>
          </span>
        </div>

        <div className="gui-caption">
          <div className="gui-kicker">
            <span className="mask-line">
              <span
                className={riseClass}
                style={{ '--intro-i': 2 } as React.CSSProperties}
              >
                YOU ARE WALKING PAST
              </span>
            </span>
          </div>

          <div className="gui-headline-row" ref={headlineRowRef}>
            <span className="mask-line gui-h1-mask">
              <h1
                ref={headlineRef}
                className={`gui-headline ${riseClass}`}
                style={{ '--intro-i': 3 } as React.CSSProperties}
              >
                THE SILK <span className="gui-headline-break">ROOM</span>
              </h1>
            </span>

            <button
              ref={enterLinkRef}
              type="button"
              className="gui-enter"
              onClick={onSelectList}
            >
              <span className="mask-line">
                <span
                  className={riseClass}
                  style={{ '--intro-i': 4 } as React.CSSProperties}
                >
                  ENTER THE COLLECTION →
                </span>
              </span>
            </button>
          </div>
        </div>
      </div>

      <div
        className={`gui-toggle${showToggle ? '' : ' is-hidden'}${activeView === 'list' ? ' is-on-list' : ''}`}
        role="group"
        aria-label="View mode"
        aria-hidden={!showToggle}
      >
        <button
          type="button"
          className={`toggle-btn${activeView === 'gallery' ? ' is-active' : ''}`}
          tabIndex={showToggle ? 0 : -1}
          onClick={onSelectGallery}
        >
          GALLERY
        </button>
        <button
          type="button"
          className={`toggle-btn${activeView === 'list' ? ' is-active' : ''}`}
          tabIndex={showToggle ? 0 : -1}
          onClick={onSelectList}
        >
          LIST
        </button>
      </div>

      <button
        type="button"
        className={`open-pill${pill.visible && visible ? ' is-visible' : ''}`}
        style={{
          left: `${pill.x}px`,
          top: `${pill.y}px`,
        }}
        data-testid="open-print-pill"
        aria-hidden={!pill.visible || !visible}
        tabIndex={pill.visible && visible ? 0 : -1}
        onClick={onOpenFocusedFromPill}
      >
        OPEN THE PRINT
      </button>
    </>
  );
};
