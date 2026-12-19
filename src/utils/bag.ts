import { FrameOptionId, PRINTS } from '../data/prints';

export interface BagLineItem {
  key: string;
  printId: number;
  size: string;
  paper: string;
  signature: string;
  frame: FrameOptionId;
  qty: number;
  addedAt: number;
}

export function makeBagKey(
  printId: number,
  size: string,
  paper: string,
  signature: string,
  frame: FrameOptionId,
): string {
  return `${printId}|${size}|${paper}|${signature}|${frame}`;
}

export function clampQty(qty: number): number {
  return Math.max(1, Math.min(9, Math.round(qty)));
}

export function addBagItem(
  items: ReadonlyArray<BagLineItem>,
  input: Omit<BagLineItem, 'key' | 'addedAt'>,
  now: number,
): { items: BagLineItem[]; addedKey: string; isNew: boolean } {
  const key = makeBagKey(
    input.printId,
    input.size,
    input.paper,
    input.signature,
    input.frame,
  );
  const existingIdx = items.findIndex((item) => item.key === key);
  if (existingIdx >= 0) {
    const next = items.map((item, idx) =>
      idx === existingIdx
        ? { ...item, qty: clampQty(item.qty + input.qty) }
        : item,
    );
    return { items: next, addedKey: key, isNew: false };
  }
  return {
    items: [
      ...items,
      {
        ...input,
        key,
        qty: clampQty(input.qty),
        addedAt: now,
      },
    ],
    addedKey: key,
    isNew: true,
  };
}

export function updateBagQty(
  items: ReadonlyArray<BagLineItem>,
  key: string,
  delta: number,
): BagLineItem[] {
  return items.map((item) =>
    item.key === key ? { ...item, qty: clampQty(item.qty + delta) } : item,
  );
}

export function removeBagItem(
  items: ReadonlyArray<BagLineItem>,
  key: string,
): BagLineItem[] {
  return items.filter((item) => item.key !== key);
}

export function getBagCount(items: ReadonlyArray<BagLineItem>): number {
  return items.reduce((sum, item) => sum + item.qty, 0);
}

export function getBagSubtotal(items: ReadonlyArray<BagLineItem>): number {
  return items.reduce((sum, item) => {
    const print = PRINTS[item.printId];
    return sum + (print ? print.price * item.qty : 0);
  }, 0);
}
