import { BadRequestException, ConflictException, HttpException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditService } from '../../core/audit/audit.service';
import type { AuthContext } from '../../core/auth/auth.types';
import { currentTenantId } from '../../core/tenancy/tenant-context';
import { TenantPrismaService } from '../../core/tenancy/tenant-prisma.service';
import { formatDay, parseDay, today as todayOf, type Problem } from '../academic/academic-rules';
import type { ItemDto, SaleDto } from './dto/inventory.dto';
import {
  checkItem,
  checkStockChange,
  ITEM_CATEGORIES,
  ITEM_CATEGORY_NAMES,
  needsReorder,
  nextSaleSequence,
  priceSale,
  saleNumber,
  type ItemCategory,
  type StockItem,
} from './inventory-rules';

function fail(status: 400 | 404 | 409, problem: Problem): HttpException {
  if (status === 404) return new NotFoundException(problem);
  if (status === 409) return new ConflictException(problem);
  return new BadRequestException(problem);
}

interface ItemRow {
  id: string;
  sku: string;
  name: string;
  category: string;
  unitPrice: number;
  stock: number;
  reorderLevel: number;
  active: boolean;
}

interface SaleRow {
  id: string;
  number: string;
  soldOn: Date;
  buyer: string | null;
  studentId: string | null;
  method: string;
  total: number;
  recordedByName: string;
  voidedAt: Date | null;
  voidedByName: string | null;
  voidReason: string | null;
  createdAt: Date;
}

const ITEM_SELECT = { id: true, sku: true, name: true, category: true, unitPrice: true, stock: true, reorderLevel: true, active: true } as const;
const SALE_SELECT = {
  id: true,
  number: true,
  soldOn: true,
  buyer: true,
  studentId: true,
  method: true,
  total: true,
  recordedByName: true,
  voidedAt: true,
  voidedByName: true,
  voidReason: true,
  createdAt: true,
} as const;

export interface ItemView extends ItemRow {
  category: ItemCategory;
  categoryName: string;
  value: number;
  reorder: boolean;
}

const toItem = (r: ItemRow): ItemView => ({
  ...r,
  category: r.category as ItemCategory,
  categoryName: ITEM_CATEGORY_NAMES[r.category as ItemCategory] ?? r.category,
  value: r.stock * r.unitPrice,
  reorder: needsReorder(r),
});

/**
 * Inventory and point of sale (module "inventory", SRS FR-FN-05).
 * Whoever manages the stock (inventory.item.manage) lists the items, their
 * prices and reorder levels, and records deliveries and counts. The cashier
 * (inventory.sale.record) sells at the counter: the sale is priced at the
 * day's prices, refused beyond the stock, numbered, and takes the items
 * out of stock. Every change of stock is kept as a movement. A sale is never
 * deleted: voiding it (inventory.sale.void) brings the items back.
 */
@Injectable()
export class InventoryService {
  constructor(
    private readonly tdb: TenantPrismaService,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.tdb.db;
  }

  // ------------------------------------------------------------- items

  async items() {
    this.requireSchool();
    const rows = (await this.db.inventoryItem.findMany({ select: ITEM_SELECT })) as ItemRow[];
    const items = rows.map(toItem).sort((a, b) => Number(b.active) - Number(a.active) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    const live = items.filter((i) => i.active);
    return {
      items,
      reorder: live.filter((i) => i.reorder),
      totals: {
        items: live.length,
        units: live.reduce((s, i) => s + i.stock, 0),
        value: live.reduce((s, i) => s + i.value, 0),
        byCategory: ITEM_CATEGORIES.map((c) => ({
          category: c,
          name: ITEM_CATEGORY_NAMES[c],
          value: live.filter((i) => i.category === c).reduce((s, i) => s + i.value, 0),
        })).filter((c) => c.value > 0),
      },
    };
  }

  async createItem(actor: AuthContext, dto: ItemDto, ip: string | null): Promise<ItemView> {
    const tenantId = this.requireSchool();
    const checked = checkItem(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    if (await this.db.inventoryItem.findFirst({ where: { sku: checked.sku }, select: { id: true } })) {
      throw fail(409, { code: 'SKU_TAKEN', message: `Another item already uses the code ${checked.sku}.` });
    }
    const opening = dto.openingStock ?? 0;
    const row = (await this.db.inventoryItem.create({
      data: { tenantId, sku: checked.sku, name: checked.name, category: checked.category, unitPrice: checked.unitPrice, reorderLevel: checked.reorderLevel, stock: opening },
      select: ITEM_SELECT,
    })) as ItemRow;
    const name = await this.userName(actor.userId);
    if (opening > 0) {
      await this.db.stockMovement.create({ data: { tenantId, itemId: row.id, kind: 'restock', quantity: opening, stockAfter: opening, note: 'Opening stock', recordedByName: name } });
    }
    await this.audit.record({
      action: 'inventory.item.created',
      tenantId,
      actorUserId: actor.userId,
      entity: 'inventory_item',
      entityId: row.id,
      detail: { sku: row.sku, name: row.name, unitPrice: row.unitPrice, openingStock: opening },
      ipAddress: ip,
    });
    return toItem(row);
  }

  async updateItem(actor: AuthContext, id: string, dto: ItemDto, ip: string | null): Promise<ItemView> {
    const tenantId = this.requireSchool();
    const before = await this.findItem(id);
    const checked = checkItem(dto);
    if (!checked.ok) throw fail(400, checked.problem);
    if (checked.sku !== before.sku && (await this.db.inventoryItem.findFirst({ where: { sku: checked.sku }, select: { id: true } }))) {
      throw fail(409, { code: 'SKU_TAKEN', message: `Another item already uses the code ${checked.sku}.` });
    }
    const row = (await this.db.inventoryItem.update({
      where: { id: before.id },
      data: { sku: checked.sku, name: checked.name, category: checked.category, unitPrice: checked.unitPrice, reorderLevel: checked.reorderLevel, active: dto.active ?? before.active },
      select: ITEM_SELECT,
    })) as ItemRow;
    const changed = (['sku', 'name', 'category', 'unitPrice', 'reorderLevel', 'active'] as const).filter((k) => before[k] !== row[k]);
    if (changed.length > 0) {
      await this.audit.record({
        action: 'inventory.item.updated',
        tenantId,
        actorUserId: actor.userId,
        entity: 'inventory_item',
        entityId: row.id,
        detail: { sku: row.sku, changed: [...changed], before: Object.fromEntries(changed.map((k) => [k, before[k]])) },
        ipAddress: ip,
      });
    }
    return toItem(row);
  }

  /** A delivery (restock: adds) or a count, loss or damage (adjustment: adds or takes away). */
  async changeStock(actor: AuthContext, id: string, kind: 'restock' | 'adjustment', quantity: number, note: string | null | undefined, ip: string | null): Promise<ItemView> {
    const tenantId = this.requireSchool();
    const item = await this.findItem(id);
    const problem = checkStockChange(item.stock, quantity, kind);
    if (problem) throw fail(400, problem);
    const reason = note?.trim() || null;
    if (kind === 'adjustment' && (!reason || reason.length < 3)) throw fail(400, { code: 'NOTE_REQUIRED', message: 'Say why the stock is adjusted (count, loss, damage…).' });
    const stockAfter = item.stock + quantity;
    const row = (await this.db.inventoryItem.update({ where: { id: item.id }, data: { stock: stockAfter }, select: ITEM_SELECT })) as ItemRow;
    await this.db.stockMovement.create({ data: { tenantId, itemId: item.id, kind, quantity, stockAfter, note: reason, recordedByName: await this.userName(actor.userId) } });
    await this.audit.record({
      action: `inventory.stock.${kind === 'restock' ? 'restocked' : 'adjusted'}`,
      tenantId,
      actorUserId: actor.userId,
      entity: 'inventory_item',
      entityId: item.id,
      detail: { sku: item.sku, quantity, stockAfter, note: reason },
      ipAddress: ip,
    });
    return toItem(row);
  }

  async movements(id: string) {
    this.requireSchool();
    const item = await this.findItem(id);
    const rows = await this.db.stockMovement.findMany({
      where: { itemId: item.id },
      select: { id: true, kind: true, quantity: true, stockAfter: true, note: true, saleId: true, recordedByName: true, createdAt: true },
    });
    const sales = new Map(
      (await this.db.sale.findMany({ select: { id: true, number: true } })).map((s) => [s.id, s.number]),
    );
    return {
      item: toItem(item),
      movements: rows
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map((m) => ({ ...m, createdAt: m.createdAt.toISOString(), sale: m.saleId ? (sales.get(m.saleId) ?? null) : null })),
    };
  }

  // ------------------------------------------------------------- sales

  async sell(actor: AuthContext, dto: SaleDto, ip: string | null) {
    const tenantId = this.requireSchool();
    const rows = (await this.db.inventoryItem.findMany({ select: ITEM_SELECT })) as ItemRow[];
    const items = new Map<string, StockItem>(rows.map((r) => [r.id, r]));
    const priced = priceSale(dto.lines, items);
    if (!priced.ok) throw fail(priced.problem.code === 'OUT_OF_STOCK' ? 409 : 400, priced.problem);
    let buyer = dto.buyer?.trim().replace(/\s+/g, ' ') || null;
    if (dto.studentId) {
      const student = await this.db.student.findFirst({ where: { id: dto.studentId }, select: { firstName: true, lastName: true, matricule: true } });
      if (!student) throw fail(404, { code: 'STUDENT_NOT_FOUND', message: 'This student does not exist in your school.' });
      buyer = buyer ?? `${student.firstName} ${student.lastName} (${student.matricule})`;
    }
    const today = formatDay(todayOf());
    const year = Number(today.slice(0, 4));
    const numbers = (await this.db.sale.findMany({ select: { number: true } })).map((s) => s.number);
    const number = saleNumber(year, nextSaleSequence(numbers, year));
    const name = (await this.userName(actor.userId)) ?? 'Unknown';
    const sale = (await this.db.sale.create({
      data: {
        tenantId,
        number,
        soldOn: parseDay(today)!,
        buyer,
        studentId: dto.studentId ?? null,
        method: dto.method,
        total: priced.total,
        recordedByUserId: actor.userId,
        recordedByName: name,
      },
      select: SALE_SELECT,
    })) as SaleRow;
    for (const line of priced.lines) {
      const item = items.get(line.itemId)!;
      const stockAfter = item.stock - line.quantity;
      await this.db.saleLine.create({ data: { tenantId, saleId: sale.id, ...line } });
      await this.db.inventoryItem.update({ where: { id: line.itemId }, data: { stock: stockAfter } });
      await this.db.stockMovement.create({ data: { tenantId, itemId: line.itemId, kind: 'sale', quantity: -line.quantity, stockAfter, saleId: sale.id, recordedByName: name } });
    }
    await this.audit.record({
      action: 'inventory.sale.recorded',
      tenantId,
      actorUserId: actor.userId,
      entity: 'sale',
      entityId: sale.id,
      detail: { number, total: priced.total, method: dto.method, lines: priced.lines.map((l) => `${l.quantity} × ${l.name}`) },
      ipAddress: ip,
    });
    return this.saleView(sale.id);
  }

  async sales(from?: string, to?: string) {
    this.requireSchool();
    const today = formatDay(todayOf());
    const start = from ?? `${today.slice(0, 7)}-01`;
    const end = to ?? today;
    if (end < start) throw fail(400, { code: 'RANGE_INVALID', message: 'The end of the period is before its start.' });
    const rows = (await this.db.sale.findMany({ select: SALE_SELECT })) as SaleRow[];
    const lines = await this.db.saleLine.findMany({ select: { saleId: true, itemId: true, name: true, quantity: true, amount: true } });
    const inRange = rows.filter((s) => formatDay(s.soldOn) >= start && formatDay(s.soldOn) <= end);
    const live = inRange.filter((s) => !s.voidedAt);
    const liveIds = new Set(live.map((s) => s.id));
    const items = (await this.db.inventoryItem.findMany({ select: { id: true, category: true } })) as { id: string; category: string }[];
    const categoryOf = new Map(items.map((i) => [i.id, i.category]));
    const soldLines = lines.filter((l) => liveIds.has(l.saleId));
    const byItem = new Map<string, { name: string; quantity: number; amount: number }>();
    for (const l of soldLines) {
      const cur = byItem.get(l.itemId) ?? { name: l.name, quantity: 0, amount: 0 };
      byItem.set(l.itemId, { name: cur.name, quantity: cur.quantity + l.quantity, amount: cur.amount + l.amount });
    }
    const byMethod = new Map<string, number>();
    for (const s of live) byMethod.set(s.method, (byMethod.get(s.method) ?? 0) + s.total);
    return {
      from: start,
      to: end,
      sales: inRange
        .sort((a, b) => b.soldOn.getTime() - a.soldOn.getTime() || b.number.localeCompare(a.number))
        .map((s) => this.saleSummary(s, lines.filter((l) => l.saleId === s.id))),
      totals: {
        sales: live.length,
        revenue: live.reduce((s, x) => s + x.total, 0),
        byCategory: ITEM_CATEGORIES.map((c) => ({
          category: c,
          name: ITEM_CATEGORY_NAMES[c],
          amount: soldLines.filter((l) => categoryOf.get(l.itemId) === c).reduce((s, l) => s + l.amount, 0),
        })).filter((c) => c.amount > 0),
        byMethod: [...byMethod].map(([method, amount]) => ({ method, amount })).sort((a, b) => b.amount - a.amount),
        topItems: [...byItem.values()].sort((a, b) => b.amount - a.amount || a.name.localeCompare(b.name)).slice(0, 10),
      },
    };
  }

  /** One sale, as a receipt. */
  async saleView(id: string) {
    this.requireSchool();
    const sale = (await this.db.sale.findFirst({ where: { id }, select: SALE_SELECT })) as SaleRow | null;
    if (!sale) throw fail(404, { code: 'SALE_NOT_FOUND', message: 'This sale does not exist in your school.' });
    const lines = await this.db.saleLine.findMany({ where: { saleId: sale.id }, select: { itemId: true, name: true, quantity: true, unitPrice: true, amount: true } });
    return { ...this.saleSummary(sale, lines), lines };
  }

  async voidSale(actor: AuthContext, id: string, reasonText: string, ip: string | null) {
    const tenantId = this.requireSchool();
    const sale = (await this.db.sale.findFirst({ where: { id }, select: SALE_SELECT })) as SaleRow | null;
    if (!sale) throw fail(404, { code: 'SALE_NOT_FOUND', message: 'This sale does not exist in your school.' });
    if (sale.voidedAt) throw fail(409, { code: 'ALREADY_VOIDED', message: `Sale ${sale.number} is already voided.` });
    const reason = reasonText.trim();
    if (reason.length < 5) throw fail(400, { code: 'REASON_REQUIRED', message: 'Say why the sale is voided.' });
    const name = (await this.userName(actor.userId)) ?? 'Unknown';
    await this.db.sale.update({ where: { id: sale.id }, data: { voidedAt: new Date(), voidedByName: name, voidReason: reason } });
    const lines = await this.db.saleLine.findMany({ where: { saleId: sale.id }, select: { itemId: true, quantity: true } });
    for (const line of lines) {
      const item = await this.db.inventoryItem.findFirst({ where: { id: line.itemId }, select: { stock: true } });
      if (!item) continue;
      const stockAfter = item.stock + line.quantity;
      await this.db.inventoryItem.update({ where: { id: line.itemId }, data: { stock: stockAfter } });
      await this.db.stockMovement.create({ data: { tenantId, itemId: line.itemId, kind: 'sale_voided', quantity: line.quantity, stockAfter, saleId: sale.id, note: reason, recordedByName: name } });
    }
    await this.audit.record({
      action: 'inventory.sale.voided',
      tenantId,
      actorUserId: actor.userId,
      entity: 'sale',
      entityId: sale.id,
      detail: { number: sale.number, total: sale.total, reason },
      ipAddress: ip,
    });
    return this.saleView(sale.id);
  }

  // ----------------------------------------------------------- helpers

  private saleSummary(s: SaleRow, lines: readonly { quantity: number }[]) {
    return {
      id: s.id,
      number: s.number,
      soldOn: formatDay(s.soldOn),
      soldAt: s.createdAt.toISOString(),
      buyer: s.buyer,
      studentId: s.studentId,
      method: s.method,
      total: s.total,
      items: lines.reduce((n, l) => n + l.quantity, 0),
      recordedBy: s.recordedByName,
      voided: s.voidedAt ? { at: s.voidedAt.toISOString(), by: s.voidedByName, reason: s.voidReason } : null,
    };
  }

  private async findItem(id: string): Promise<ItemRow> {
    const row = (await this.db.inventoryItem.findFirst({ where: { id }, select: ITEM_SELECT })) as ItemRow | null;
    if (!row) throw fail(404, { code: 'ITEM_NOT_FOUND', message: 'This item does not exist in your school.' });
    return row;
  }

  private async userName(userId: string): Promise<string> {
    const u = await this.db.user.findFirst({ where: { id: userId }, select: { firstName: true, lastName: true } });
    return u ? `${u.firstName} ${u.lastName}` : 'Unknown';
  }

  private requireSchool(): string {
    const tenantId = currentTenantId();
    if (!tenantId) throw fail(400, { code: 'SCHOOL_REQUIRED', message: 'This action needs a school.' });
    return tenantId;
  }
}
