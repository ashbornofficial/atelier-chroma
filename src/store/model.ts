import { BRAND_NAME } from './brand.ts';
import { FRAME_OPTIONS, PAPER_OPTIONS, PRINTS, SIGNATURE_OPTIONS, SIZE_OPTIONS, type FrameOptionId } from '../data/prints.ts';

export interface Variant {
  printId: number;
  size: string;
  paper: string;
  signature: string;
  frame: FrameOptionId;
  qty: number;
}

export const OPTION_GROUPS = {
  size: SIZE_OPTIONS,
  paper: PAPER_OPTIONS,
  signature: SIGNATURE_OPTIONS,
  frame: FRAME_OPTIONS.map(({ id }) => id),
};

export type GroupName = keyof typeof OPTION_GROUPS;
export type PaymentMethod = 'cod' | 'manual' | 'stripe' | 'razorpay' | 'custom';
export type PaymentStatus = 'unpaid' | 'review' | 'paid';
export type OrderStatus = 'placed' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
export type DeliveryId = 'standard' | 'express';
export interface DeliveryChoice {
  id: DeliveryId;
  label: string;
  transit: string;
  fee: number;
}

export interface Coupon {
  code: string;
  kind: 'percent' | 'fixed';
  value: number;
  currency: StoreSettings['currency'];
  minimum: number;
  maxUses: number | null;
  expiresOn: string | null;
  active: boolean;
}

export interface CouponReport extends Coupon {
  uses: number;
}

export interface OrderEvent {
  kind: 'placed' | 'processing' | 'shipped' | 'delivered' | 'cancelled' | 'paid' | 'review';
  occurredAt: string | null;
}

export type Adjustments = Record<GroupName, Record<string, number>>;

export interface PriceEntry {
  price: number;
  active: boolean;
}

export interface StoreSettings {
  currency: 'INR' | 'USD';
  country: string;
  shippingFee: number;
  freeShippingMinimum: number | null;
  standardTransit: string;
  expressDelivery: { fee: number; transit: string } | null;
  taxRate: number;
  sellerName: string;
  sellerAddress: string;
  sellerTaxId: string;
  manualLabel: string;
  manualInstructions: string;
  enabledMethods: PaymentMethod[];
  products: Record<number, PriceEntry>;
  adjustments: Adjustments;
}

export const DEFAULT_SETTINGS: StoreSettings = {
  currency: 'INR',
  country: 'India',
  shippingFee: 14900,
  freeShippingMinimum: null,
  standardTransit: '',
  expressDelivery: null,
  taxRate: 0,
  sellerName: BRAND_NAME,
  sellerAddress: '',
  sellerTaxId: '',
  manualLabel: 'Manual payment',
  manualInstructions: '',
  enabledMethods: ['cod', 'manual', 'stripe', 'razorpay', 'custom'],
  products: Object.fromEntries(PRINTS.map(print => [print.id, { price: print.price * 10000, active: true }])),
  adjustments: {
    size: Object.fromEntries(SIZE_OPTIONS.map((option, index) => [option, [0, 50000, 140000, 240000][index]])),
    paper: { 'Art Paper': 0, 'Fine Art Paper': 65000, 'Recycled Paper': 25000 },
    signature: { Unsigned: 0, 'Signed and Numbered': 80000 },
    frame: { Unframed: 0, 'Classic Frame': 125000, 'Framed Canvas': 190000 },
  },
};

export const DEFAULT_VARIANT = {
  paper: PAPER_OPTIONS[0],
  size: SIZE_OPTIONS[0],
  signature: SIGNATURE_OPTIONS[0],
  frame: FRAME_OPTIONS[0].id,
} as const;

export interface Address {
  name: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  region: string;
  postalCode: string;
  country: string;
}

export interface PaymentChoice {
  id: PaymentMethod;
  label: string;
  description: string;
}

export interface Catalog extends StoreSettings {
  methods: PaymentChoice[];
}

export const FALLBACK_CATALOG: Catalog = { ...DEFAULT_SETTINGS, methods: [] };

export interface PricedLine extends Variant {
  title: string;
  unitPrice: number;
  total: number;
}

export interface Quote {
  currency: StoreSettings['currency'];
  lines: PricedLine[];
  subtotal: number;
  shipping: number;
  tax: number;
  total: number;
  discount?: number;
  couponCode?: string;
  delivery?: DeliveryChoice;
}

export interface Order {
  id: string;
  number: string;
  createdAt: string;
  email: string;
  address: Address;
  quote: Quote;
  method: PaymentMethod;
  methodLabel: string;
  manualInstructions: string;
  paymentStatus: PaymentStatus;
  status: OrderStatus;
  paymentReference: string | null;
  carrier: string | null;
  trackingCode: string | null;
  canPay: boolean;
  timeline?: OrderEvent[];
}

export interface Account {
  id: number;
  name: string;
  email: string;
  role: 'customer' | 'admin';
}

export function printSlug(printId: number): string {
  return PRINTS[printId].title.toLowerCase().replace(/[^a-z0-9]+/g, '-');
}

export function formatMoney(amount: number, currency: StoreSettings['currency']): string {
  return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', {
    style: 'currency',
    currency,
  }).format(amount / 100);
}

export function priceVariant(settings: StoreSettings, item: Omit<Variant, 'qty'>): number {
  const product = settings.products[item.printId];
  return product.price + settings.adjustments.size[item.size] + settings.adjustments.paper[item.paper]
    + settings.adjustments.signature[item.signature] + settings.adjustments.frame[item.frame];
}

export function deliveryOptions(settings: StoreSettings, netSubtotal: number): DeliveryChoice[] {
  const standardFee = settings.freeShippingMinimum !== null && netSubtotal >= settings.freeShippingMinimum
    ? 0 : settings.shippingFee;
  const choices: DeliveryChoice[] = [
    { id: 'standard', label: 'Standard delivery', transit: settings.standardTransit, fee: standardFee },
  ];
  if (settings.expressDelivery) choices.push({ id: 'express', label: 'Express delivery', ...settings.expressDelivery });
  return choices;
}

export function quoteOrder(
  settings: StoreSettings,
  variants: Variant[],
  options: { delivery?: DeliveryId; coupon?: Coupon } = {},
): Quote {
  const lines = variants.map(item => {
    const print = PRINTS[item.printId];
    if (!print || !settings.products[item.printId]?.active) {
      throw new Error('A print in your bag is no longer available.');
    }
    const unitPrice = priceVariant(settings, item);
    if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0) {
      throw new Error('A print in your bag could not be priced.');
    }
    return { ...item, title: print.title, unitPrice, total: unitPrice * item.qty };
  });
  const subtotal = lines.reduce((sum, item) => sum + item.total, 0);
  const { coupon } = options;
  if (coupon && subtotal < coupon.minimum) {
    throw new Error(`This code requires a print subtotal of ${formatMoney(coupon.minimum, settings.currency)}.`);
  }
  const discount = coupon ? Math.min(subtotal, coupon.kind === 'fixed' ? coupon.value : Math.round(subtotal * coupon.value / 100)) : 0;
  const netSubtotal = subtotal - discount;
  const delivery = deliveryOptions(settings, netSubtotal).find(choice => choice.id === (options.delivery ?? 'standard'));
  if (!delivery) throw new Error('This delivery service is unavailable. Choose standard delivery.');
  const shipping = lines.length ? delivery.fee : 0;
  const tax = Math.round(netSubtotal * settings.taxRate / 10000);
  return {
    currency: settings.currency, lines, subtotal, shipping, tax, total: netSubtotal + shipping + tax,
    discount, couponCode: coupon?.code, delivery,
  };
}

export function paymentLabel(status: PaymentStatus): string {
  return { unpaid: 'Awaiting payment', review: 'Payment under review', paid: 'Paid' }[status];
}
