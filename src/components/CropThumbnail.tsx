import React, { useEffect, useRef, useState } from 'react';
import {
  ART_SHEET_URL,
  getDomCropStyle,
} from '../data/prints';

interface CropThumbnailProps {
  printIndex: number;
  className?: string;
  innerRef?: React.Ref<HTMLDivElement>;
  style?: React.CSSProperties;
  ariaLabel?: string;
}

export const CropThumbnail: React.FC<CropThumbnailProps> = ({
  printIndex,
  className = '',
  innerRef,
  style,
  ariaLabel,
}) => {
  const localRef = useRef<HTMLDivElement | null>(null);
  const [cropCss, setCropCss] = useState<{
    backgroundSize: string;
    backgroundPosition: string;
  }>({
    backgroundSize: '300% 300%',
    backgroundPosition: '0 0',
  });

  const setRefs = (el: HTMLDivElement | null) => {
    localRef.current = el;
    if (typeof innerRef === 'function') {
      innerRef(el);
    } else if (innerRef && typeof innerRef === 'object') {
      (innerRef as React.MutableRefObject<HTMLDivElement | null>).current = el;
    }
  };

  useEffect(() => {
    const el = localRef.current;
    if (!el) return;

    const recompute = () => {
      const rect = el.getBoundingClientRect();
      const w = rect.width || el.offsetWidth;
      const h = rect.height || el.offsetHeight;
      if (w > 0 && h > 0) {
        setCropCss(getDomCropStyle(printIndex, w, h));
      }
    };

    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(el);
    window.addEventListener('resize', recompute);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', recompute);
    };
  }, [printIndex]);

  return (
    <div
      ref={setRefs}
      className={`crop-thumb ${className}`}
      role={ariaLabel ? 'img' : undefined}
      aria-label={ariaLabel}
      style={{
        backgroundImage: `url("${ART_SHEET_URL}")`,
        backgroundRepeat: 'no-repeat',
        backgroundSize: cropCss.backgroundSize,
        backgroundPosition: cropCss.backgroundPosition,
        ...style,
      }}
    />
  );
};
