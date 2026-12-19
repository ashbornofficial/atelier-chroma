import { z } from 'zod';
import { PRINTS } from '../src/data/prints.ts';
import { OPTION_GROUPS } from '../src/store/model.ts';

export const methodSchema = z.enum(['cod', 'manual', 'stripe', 'razorpay', 'custom']);
export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const passwordSchema = z.string().min(10).max(128);
export const text = (max, min = 1) => z.string().trim().min(min).max(max);
const money = z.number().int().min(0).max(100000000);
const quantity = z.number().int().min(1).max(9);
export const variantSchema = z.object({
  printId: z.number().int().min(0).max(PRINTS.length - 1),
  size: z.enum(OPTION_GROUPS.size),
  paper: z.enum(OPTION_GROUPS.paper),
  signature: z.enum(OPTION_GROUPS.signature),
  frame: z.enum(OPTION_GROUPS.frame),
  qty: quantity,
});
export const linesSchema = z.array(variantSchema).min(1).max(35).superRefine((lines, ctx) => {
  const identities = lines.map(({ qty, ...variant }) => JSON.stringify(variant));
  if (new Set(identities).size !== identities.length) {
    ctx.addIssue({ code: 'custom', message: 'Merge identical variants before placing an order.' });
  }
});
const address = z.object({
  name: text(100),
  phone: text(25).regex(/^\+?[\d ()-]{7,25}$/).refine(value => value.replace(/\D/g, '').length >= 7),
  line1: text(150),
  line2: text(150, 0),
  city: text(80),
  region: text(80),
  postalCode: text(20),
  country: text(80),
});
export const couponCodeSchema = text(24, 3).toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]+$/, 'Use letters, numbers or hyphens.');
const deliverySchema = z.enum(['standard', 'express']);
const quoteShape = {
  items: linesSchema,
  delivery: deliverySchema.optional(),
  couponCode: couponCodeSchema.optional(),
};
export const quoteSchema = z.object(quoteShape);
export const checkoutSchema = z.object({
  address,
  method: methodSchema,
  items: linesSchema,
  requestKey: z.uuid(),
  expectedTotal: money,
  currency: z.enum(['INR', 'USD']),
  delivery: quoteShape.delivery,
  couponCode: quoteShape.couponCode,
});
export const settingsSchema = z.object({
  currency: z.enum(['INR', 'USD']),
  country: text(80),
  shippingFee: money,
  freeShippingMinimum: money.nullable(),
  standardTransit: text(80, 0).default(''),
  expressDelivery: z.object({ fee: money, transit: text(80) }).nullable().default(null),
  taxRate: z.number().int().min(0).max(10000),
  sellerName: text(100),
  sellerAddress: text(600, 0),
  sellerTaxId: text(80, 0),
  manualLabel: text(60),
  manualInstructions: text(1800, 0),
  enabledMethods: z.array(methodSchema).max(5).refine(values => new Set(values).size === values.length),
  products: z.object(Object.fromEntries(PRINTS.map(({id}) => [
    id, z.object({ price: money.min(1), active: z.boolean() }),
  ]))),
  adjustments: z.object(Object.fromEntries(Object.entries(OPTION_GROUPS).map(([group, options]) => [
    group, z.object(Object.fromEntries(options.map(option => [option, money]))),
  ]))),
});

export const couponSchema = z.object({
  code: couponCodeSchema,
  kind: z.enum(['percent', 'fixed']),
  value: money.min(1),
  currency: z.enum(['INR', 'USD']),
  minimum: money,
  maxUses: z.number().int().min(1).max(1000000).nullable(),
  expiresOn: z.iso.date().nullable(),
  active: z.boolean(),
}).refine(coupon => coupon.kind !== 'percent' || coupon.value <= 90, {
  path: ['value'], message: 'Percentage discounts must be between 1 and 90.',
});
