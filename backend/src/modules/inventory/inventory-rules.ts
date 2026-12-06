import type { Problem } from '../academic/academic-rules';

/**
 * Pure rules of inventory and point of sale (SRS FR-FN-05): items the school
 * sells or hands out (uniforms, textbooks, meal vouchers, stationery), their
 * stock and reorder level, and the sales that take stock out.
 * Prices and amounts are whole francs (FCFA).
 */

export const ITEM_CATEGORIES = ['uniform', 'textbook', 'meal_voucher', 'stationery', 'other'] as const;
export type ItemCategory = (typeof ITEM_CATEGORIES)[number];

export const ITEM_CATEGORY_NAMES: Record<ItemCategory, string> = {
  uniform: 'Uniforms',
  textbook: 'Textbooks',
  meal_voucher: 'Meal vouchers',
  stationery: 'Stationery',
  other: 'Other',
};

export const SALE_METHODS = ['cash', 'mobile_money', 'bank_transfer', 'card', 'other'] as const;
export type SaleMethod = (typeof SALE_METHODS)[number];

export const MAX_PRICE = 10_000_000;
export const MAX_QUANTITY = 100_000;
export const MAX_SALE_LINES = 50;

const tidy = (s: string | null | undefined) => (s ?? '').trim().replace(/\s+/g, ' ');

export interface ItemInput {
  sku: string;
  name: string;
  category: string;
  unitPrice: number;
  reorderLevel: number;
}

export function checkItem(
  input: ItemInput,
): { ok: true; sku: string; name: string; category: ItemCategory; unitPrice: number; reorderLevel: number } | { ok: false; problem: Problem } {
  const bad = (code: string, message: string) => ({ ok: false as const, problem: { code, message } });
  const sku = tidy(input.sku).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{1,29}$/.test(sku)) return bad('SKU_INVALID', 'The code is 2 to 30 letters, digits or dashes, for example UNI-SHIRT-M.');
  const name = tidy(input.name);
  if (name.length < 2 || name.length > 100) return bad('NAME_INVALID', 'Name the item (2 to 100 characters).');
  if (!(ITEM_CATEGORIES as readonly string[]).includes(input.category)) return bad('CATEGORY_INVALID', 'Choose the kind of item.');
  if (!Number.isInteger(input.unitPrice) || input.unitPrice < 0 || input.unitPrice > MAX_PRICE) return bad('PRICE_INVALID', 'The price is a whole number of francs, 0 or more.');
  if (!Number.isInteger(input.reorderLevel) || input.reorderLevel < 0 || input.reorderLevel > MAX_QUANTITY) {
    return bad('REORDER_INVALID', 'The reorder level is a whole number, 0 or more.');
  }
  return { ok: true, sku, name, category: input.category as ItemCategory, unitPrice: input.unitPrice, reorderLevel: input.reorderLevel };
}

/** A stock change: a restock adds; an adjustment (count, loss, damage) may add or take away, never below 0. */
export function checkStockChange(stock: number, change: number, kind: 'restock' | 'adjustment'): Problem | null {
  if (!Number.isInteger(change) || change === 0 || Math.abs(change) > MAX_QUANTITY) {
    return { code: 'QUANTITY_INVALID', message: 'Give a whole quantity other than 0.' };
  }
  if (kind === 'restock' && change < 0) return { code: 'QUANTITY_INVALID', message: 'A restock adds items; use an adjustment to take some away.' };
  if (stock + change < 0) return { code: 'STOCK_NEGATIVE', message: `Only ${stock} in stock; the stock cannot go below 0.` };
  return null;
}

export interface StockItem {
  id: string;
  name: string;
  unitPrice: number;
  stock: number;
  active: boolean;
}

export interface SaleLineInput {
  itemId: string;
  quantity: number;
}

export interface PricedLine {
  itemId: string;
  name: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

/**
 * Prices a sale at the current prices and checks the stock. The same item
 * twice is merged into one line.
 */
export function priceSale(lines: readonly SaleLineInput[], items: ReadonlyMap<string, StockItem>): { ok: true; lines: PricedLine[]; total: number } | { ok: false; problem: Problem } {
  const bad = (code: string, message: string, extra: Record<string, unknown> = {}) => ({ ok: false as const, problem: { code, message, ...extra } });
  if (lines.length === 0) return bad('SALE_EMPTY', 'Add at least one item.');
  if (lines.length > MAX_SALE_LINES) return bad('SALE_TOO_LONG', `A sale has at most ${MAX_SALE_LINES} lines.`);
  const merged = new Map<string, number>();
  for (const l of lines) {
    if (!Number.isInteger(l.quantity) || l.quantity <= 0 || l.quantity > MAX_QUANTITY) return bad('QUANTITY_INVALID', 'Quantities are whole numbers above 0.');
    merged.set(l.itemId, (merged.get(l.itemId) ?? 0) + l.quantity);
  }
  const out: PricedLine[] = [];
  for (const [itemId, quantity] of merged) {
    const item = items.get(itemId);
    if (!item) return bad('ITEM_NOT_FOUND', 'One of the items does not exist in your school.', { itemId });
    if (!item.active) return bad('ITEM_INACTIVE', `${item.name} is no longer sold.`, { itemId });
    if (quantity > item.stock) {
      return bad('OUT_OF_STOCK', `Only ${item.stock} ${item.name} left in stock; ${quantity} asked.`, { itemId, stock: item.stock, asked: quantity });
    }
    out.push({ itemId, name: item.name, quantity, unitPrice: item.unitPrice, amount: quantity * item.unitPrice });
  }
  return { ok: true, lines: out, total: out.reduce((s, l) => s + l.amount, 0) };
}

/** At or below its reorder level: time to order more. */
export function needsReorder(item: { stock: number; reorderLevel: number; active: boolean }): boolean {
  return item.active && item.stock <= item.reorderLevel;
}

/** "SL-2026-00042": the calendar year, then a number that only goes up. */
export function saleNumber(year: number, sequence: number): string {
  return `SL-${year}-${String(sequence).padStart(5, '0')}`;
}

export function nextSaleSequence(existing: readonly string[], year: number): number {
  const prefix = `SL-${year}-`;
  let max = 0;
  for (const n of existing) {
    if (!n.startsWith(prefix)) continue;
    const v = Number(n.slice(prefix.length));
    if (Number.isInteger(v) && v > max) max = v;
  }
  return max + 1;
}
