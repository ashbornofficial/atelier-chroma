import { BRAND_NAME } from '../store/brand';

export function BrandWordmark() {
  return (
    <span className="brand-wordmark">
      <span className="brand-symbol" aria-hidden="true" />
      <span>{BRAND_NAME}</span>
    </span>
  );
}
