import { checkItem, checkStockChange, needsReorder, nextSaleSequence, priceSale, saleNumber, type StockItem } from './inventory-rules';

describe('inventory rules', () => {
  it('checks an item', () => {
    expect(checkItem({ sku: ' uni-shirt-m ', name: ' School  shirt (M) ', category: 'uniform', unitPrice: 4_500, reorderLevel: 10 })).toEqual({
      ok: true,
      sku: 'UNI-SHIRT-M',
      name: 'School shirt (M)',
      category: 'uniform',
      unitPrice: 4_500,
      reorderLevel: 10,
    });
    const code = (over: object) => {
      const r = checkItem({ sku: 'BK-1', name: 'Book', category: 'textbook', unitPrice: 1, reorderLevel: 0, ...over });
      return r.ok ? 'ok' : r.problem.code;
    };
    expect(code({ sku: 'a b' })).toBe('SKU_INVALID');
    expect(code({ name: 'B' })).toBe('NAME_INVALID');
    expect(code({ category: 'food' })).toBe('CATEGORY_INVALID');
    expect(code({ unitPrice: -1 })).toBe('PRICE_INVALID');
    expect(code({ reorderLevel: 1.5 })).toBe('REORDER_INVALID');
  });

  it('checks stock changes', () => {
    expect(checkStockChange(5, 10, 'restock')).toBeNull();
    expect(checkStockChange(5, -2, 'restock')?.code).toBe('QUANTITY_INVALID');
    expect(checkStockChange(5, -2, 'adjustment')).toBeNull();
    expect(checkStockChange(5, -6, 'adjustment')?.code).toBe('STOCK_NEGATIVE');
    expect(checkStockChange(5, 0, 'adjustment')?.code).toBe('QUANTITY_INVALID');
  });

  it('prices a sale and checks the stock', () => {
    const items = new Map<string, StockItem>([
      ['shirt', { id: 'shirt', name: 'School shirt', unitPrice: 4_500, stock: 3, active: true }],
      ['book', { id: 'book', name: 'Maths textbook', unitPrice: 6_000, stock: 10, active: true }],
      ['old', { id: 'old', name: 'Old tie', unitPrice: 1_000, stock: 5, active: false }],
    ]);
    expect(priceSale([{ itemId: 'shirt', quantity: 1 }, { itemId: 'book', quantity: 2 }, { itemId: 'shirt', quantity: 1 }], items)).toEqual({
      ok: true,
      lines: [
        { itemId: 'shirt', name: 'School shirt', quantity: 2, unitPrice: 4_500, amount: 9_000 },
        { itemId: 'book', name: 'Maths textbook', quantity: 2, unitPrice: 6_000, amount: 12_000 },
      ],
      total: 21_000,
    });
    const code = (lines: { itemId: string; quantity: number }[]) => {
      const r = priceSale(lines, items);
      return r.ok ? 'ok' : r.problem.code;
    };
    expect(code([])).toBe('SALE_EMPTY');
    expect(code([{ itemId: 'shirt', quantity: 2 }, { itemId: 'shirt', quantity: 2 }])).toBe('OUT_OF_STOCK');
    expect(code([{ itemId: 'old', quantity: 1 }])).toBe('ITEM_INACTIVE');
    expect(code([{ itemId: 'ghost', quantity: 1 }])).toBe('ITEM_NOT_FOUND');
    expect(code([{ itemId: 'book', quantity: 0 }])).toBe('QUANTITY_INVALID');
  });

  it('flags items to reorder and numbers sales', () => {
    expect(needsReorder({ stock: 10, reorderLevel: 10, active: true })).toBe(true);
    expect(needsReorder({ stock: 11, reorderLevel: 10, active: true })).toBe(false);
    expect(needsReorder({ stock: 0, reorderLevel: 10, active: false })).toBe(false);
    expect(saleNumber(2026, 42)).toBe('SL-2026-00042');
    expect(nextSaleSequence(['SL-2026-00002', 'SL-2025-00090'], 2026)).toBe(3);
  });
});
