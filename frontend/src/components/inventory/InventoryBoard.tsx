"use client";

import { useState, type FormEvent } from "react";
import { apiErrorMessage } from "@/lib/api/baseApi";
import { francs } from "@/lib/api/financeApi";
import {
  useChangeStockMutation,
  useCreateItemMutation,
  useGetItemsQuery,
  useGetMovementsQuery,
  useGetSalesQuery,
  useSellMutation,
  useUpdateItemMutation,
  useVoidSaleMutation,
  type Item,
  type ItemCategory,
  type SaleMethod,
  type SaleReceipt,
} from "@/lib/api/inventoryApi";
import { PERMISSIONS, useCan } from "@/lib/auth/permissions";
import { useActiveModules } from "@/lib/modules/useModules";
import { Badge, Field, Notice, dangerButton, formatDay, smallButton, smallPrimaryButton, type Message } from "@/components/academic/academicUi";

const selectClass = "mt-1 h-10 w-full rounded-lg border border-line bg-white px-3 text-sm text-ink";

const CATEGORIES: { value: ItemCategory; label: string }[] = [
  { value: "uniform", label: "Uniforms" },
  { value: "textbook", label: "Textbooks" },
  { value: "meal_voucher", label: "Meal vouchers" },
  { value: "stationery", label: "Stationery" },
  { value: "other", label: "Other" },
];

const METHODS: { value: SaleMethod; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "mobile_money", label: "Mobile money" },
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "card", label: "Card" },
  { value: "other", label: "Other" },
];
const methodName = (m: string) => METHODS.find((x) => x.value === m)?.label ?? m;

const KIND: Record<string, string> = { restock: "Delivery", sale: "Sale", adjustment: "Adjustment", sale_voided: "Sale voided" };

type Tab = "sell" | "stock" | "sales";

/**
 * /shop — inventory and point of sale (module "inventory", SRS FR-FN-05).
 * Sell: pick items, take payment, print the receipt. Stock: items, prices,
 * reorder levels, deliveries and counts, with each item's history.
 * Sales: takings of a period, by category and method; void a mistake.
 */
export default function InventoryBoard() {
  const modules = useActiveModules();
  const active = modules.codes.has("inventory");
  const canView = useCan(PERMISSIONS.inventoryView);
  const canSell = useCan(PERMISSIONS.inventorySell);
  const [tab, setTab] = useState<Tab>(canSell ? "sell" : "stock");
  const items = useGetItemsQuery(undefined, { skip: !active || !canView });

  let blocked: string | null = null;
  if (!canView) blocked = "You do not have permission to see the school shop.";
  else if (!modules.isLoading && !active) blocked = "The Inventory module is not active for your school.";

  const tabs: { id: Tab; label: string }[] = [
    ...(canSell ? [{ id: "sell" as const, label: "Sell" }] : []),
    { id: "stock", label: "Stock" },
    { id: "sales", label: "Sales" },
  ];

  return (
    <div className="flex flex-1 flex-col">
      <main className="mx-auto w-full max-w-7xl flex-1 px-6 py-8 print:p-0">
        <p className="text-sm text-muted print:hidden">Finance</p>
        <h1 className="mt-1 text-[28px] leading-tight font-semibold print:hidden">School shop</h1>
        {blocked ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {blocked}
          </p>
        ) : items.isLoading ? (
          <p className="mt-4 text-sm text-muted">Loading…</p>
        ) : items.error || !items.data ? (
          <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
            {apiErrorMessage(items.error)}
          </p>
        ) : (
          <>
            {items.data.reorder.length > 0 && (
              <p role="alert" className="mt-4 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn print:hidden">
                To reorder: {items.data.reorder.map((i) => `${i.name} (${i.stock} left)`).join(", ")}
              </p>
            )}
            <div role="tablist" aria-label="School shop" className="mt-5 flex gap-1 border-b border-line print:hidden">
              {tabs.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  onClick={() => setTab(t.id)}
                  className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
                    tab === t.id ? "border-brand text-brand" : "border-transparent text-muted hover:text-ink"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
            <div role="tabpanel" className="mt-5">
              {tab === "sell" && canSell && <SellTab items={items.data.items.filter((i) => i.active)} />}
              {tab === "stock" && <StockTab items={items.data.items} totalValue={items.data.totals.value} />}
              {tab === "sales" && <SalesTab />}
            </div>
          </>
        )}
      </main>
    </div>
  );
}

// ---------------------------------------------------------------- sell

function SellTab({ items }: { items: Item[] }) {
  const [cart, setCart] = useState<Record<string, number>>({});
  const [search, setSearch] = useState("");
  const [method, setMethod] = useState<SaleMethod>("cash");
  const [buyer, setBuyer] = useState("");
  const [message, setMessage] = useState<Message>(null);
  const [receipt, setReceipt] = useState<SaleReceipt | null>(null);
  const [sell, { isLoading }] = useSellMutation();
  const byId = new Map(items.map((i) => [i.id, i]));
  const lines = Object.entries(cart)
    .filter(([, q]) => q > 0)
    .map(([id, quantity]) => ({ item: byId.get(id), quantity }))
    .filter((l): l is { item: Item; quantity: number } => l.item !== undefined);
  const total = lines.reduce((s, l) => s + l.item.unitPrice * l.quantity, 0);
  const shown = items.filter((i) => `${i.name} ${i.sku}`.toLowerCase().includes(search.trim().toLowerCase()));
  const add = (id: string, delta: number) =>
    setCart((c) => {
      const stock = byId.get(id)?.stock ?? 0;
      return { ...c, [id]: Math.max(0, Math.min(stock, (c[id] ?? 0) + delta)) };
    });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      const r = await sell({ lines: lines.map((l) => ({ itemId: l.item.id, quantity: l.quantity })), method, buyer: buyer.trim() || null }).unwrap();
      setReceipt(r);
      setCart({});
      setBuyer("");
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  if (receipt) return <Receipt sale={receipt} onNew={() => setReceipt(null)} />;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
      <section>
        <Field label="Find an item" value={search} onChange={setSearch} width="w-72" required={false} placeholder="shirt, BK-…" />
        <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((i) => (
            <button
              key={i.id}
              type="button"
              disabled={i.stock === 0 || (cart[i.id] ?? 0) >= i.stock}
              onClick={() => add(i.id, 1)}
              className="rounded-xl border border-line bg-white p-3 text-left hover:border-brand disabled:opacity-50"
            >
              <span className="block font-medium">{i.name}</span>
              <span className="block text-xs text-muted">
                {i.sku} · {i.stock} in stock
              </span>
              <span className="mt-1 block font-semibold">{francs(i.unitPrice)}</span>
            </button>
          ))}
        </div>
      </section>
      <form onSubmit={(e) => void submit(e)} className="h-fit rounded-xl border border-line bg-white p-4">
        <p className="font-semibold">Sale</p>
        {lines.length === 0 ? (
          <p className="mt-2 text-sm text-muted">Click items to add them.</p>
        ) : (
          <ul className="mt-2 divide-y divide-line text-sm">
            {lines.map((l) => (
              <li key={l.item.id} className="flex items-center justify-between gap-2 py-2">
                <span>
                  {l.item.name}
                  <span className="block text-xs text-muted">{francs(l.item.unitPrice)} each</span>
                </span>
                <span className="flex items-center gap-1">
                  <button type="button" onClick={() => add(l.item.id, -1)} className={smallButton} aria-label={`One ${l.item.name} less`}>
                    −
                  </button>
                  <span className="w-6 text-center">{l.quantity}</span>
                  <button type="button" onClick={() => add(l.item.id, 1)} disabled={l.quantity >= l.item.stock} className={smallButton} aria-label={`One ${l.item.name} more`}>
                    +
                  </button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 flex justify-between border-t border-line pt-3 text-lg font-semibold">
          <span>Total</span>
          <span>{francs(total)}</span>
        </p>
        <label className="mt-3 block text-xs font-medium text-muted">
          Paid by
          <select value={method} onChange={(e) => setMethod(e.target.value as SaleMethod)} className={selectClass}>
            {METHODS.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <div className="mt-3">
          <Field label="Buyer (optional)" value={buyer} onChange={setBuyer} width="w-full" required={false} placeholder="Parent of …" />
        </div>
        <Notice message={message} />
        <button type="submit" disabled={isLoading || lines.length === 0} className={`mt-4 w-full ${smallPrimaryButton}`}>
          {isLoading ? "Recording…" : `Take ${francs(total)}`}
        </button>
      </form>
    </div>
  );
}

function Receipt({ sale, onNew }: { sale: SaleReceipt; onNew?: () => void }) {
  return (
    <div className="max-w-md">
      <div className="rounded-xl border border-line bg-white p-5 print:border-0">
        <p className="text-center text-lg font-semibold">Receipt {sale.number}</p>
        <p className="text-center text-xs text-muted">
          {formatDay(sale.soldOn)} · {methodName(sale.method)} · served by {sale.recordedBy}
        </p>
        {sale.buyer && <p className="mt-2 text-center text-sm">For {sale.buyer}</p>}
        <table className="mt-4 w-full text-sm">
          <tbody>
            {sale.lines.map((l) => (
              <tr key={l.itemId} className="border-t border-line">
                <td className="py-1.5">
                  {l.quantity} × {l.name}
                </td>
                <td className="py-1.5 text-right">{francs(l.amount)}</td>
              </tr>
            ))}
            <tr className="border-t-2 border-ink font-semibold">
              <td className="py-2">Total</td>
              <td className="py-2 text-right">{francs(sale.total)}</td>
            </tr>
          </tbody>
        </table>
        {sale.voided && <p className="mt-3 text-center text-sm font-semibold text-err">VOIDED: {sale.voided.reason}</p>}
      </div>
      <div className="mt-3 flex gap-2 print:hidden">
        <button type="button" onClick={() => window.print()} className={smallPrimaryButton}>
          Print
        </button>
        {onNew && (
          <button type="button" onClick={onNew} className={smallButton}>
            New sale
          </button>
        )}
      </div>
    </div>
  );
}

// --------------------------------------------------------------- stock

function StockTab({ items, totalValue }: { items: Item[]; totalValue: number }) {
  const canManage = useCan(PERMISSIONS.inventoryItems);
  const [open, setOpen] = useState<Item | null>(null);
  const [adding, setAdding] = useState(false);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
      <section>
        <div className="flex items-center justify-between">
          <p className="text-sm text-muted">Stock value: {francs(totalValue)}</p>
          {canManage && (
            <button
              type="button"
              onClick={() => {
                setOpen(null);
                setAdding(true);
              }}
              className={smallPrimaryButton}
            >
              Add an item
            </button>
          )}
        </div>
        <div className="mt-3 overflow-x-auto rounded-xl border border-line bg-white">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
                <th className="px-3 py-2">Item</th>
                <th className="px-3 py-2">Kind</th>
                <th className="px-3 py-2 text-right">Price</th>
                <th className="px-3 py-2 text-right">Stock</th>
                <th className="px-3 py-2 text-right">Reorder at</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr
                  key={i.id}
                  onClick={() => {
                    setAdding(false);
                    setOpen(i);
                  }}
                  className={`cursor-pointer border-t border-line hover:bg-ground ${i.active ? "" : "text-muted"} ${open?.id === i.id ? "bg-brand/5" : ""}`}
                >
                  <td className="px-3 py-2">
                    <span className="font-medium">{i.name}</span>
                    <span className="block font-mono text-xs text-muted">{i.sku}</span>
                  </td>
                  <td className="px-3 py-2">{i.categoryName}</td>
                  <td className="px-3 py-2 text-right">{francs(i.unitPrice)}</td>
                  <td className="px-3 py-2 text-right">
                    {i.reorder ? <Badge tone="brand">{i.stock} · reorder</Badge> : i.stock}
                    {!i.active && <span className="block text-xs">no longer sold</span>}
                  </td>
                  <td className="px-3 py-2 text-right">{i.reorderLevel}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <aside className="space-y-4">
        {adding && <ItemForm onDone={() => setAdding(false)} />}
        {open && !adding && <ItemPanel key={open.id} item={items.find((i) => i.id === open.id) ?? open} canManage={canManage} />}
      </aside>
    </div>
  );
}

function ItemForm({ item, onDone }: { item?: Item; onDone: () => void }) {
  const [sku, setSku] = useState(item?.sku ?? "");
  const [name, setName] = useState(item?.name ?? "");
  const [category, setCategory] = useState<ItemCategory>(item?.category ?? "uniform");
  const [price, setPrice] = useState(item ? String(item.unitPrice) : "");
  const [reorder, setReorder] = useState(item ? String(item.reorderLevel) : "0");
  const [opening, setOpening] = useState("0");
  const [active, setActive] = useState(item?.active ?? true);
  const [message, setMessage] = useState<Message>(null);
  const [create, { isLoading: creating }] = useCreateItemMutation();
  const [update, { isLoading: saving }] = useUpdateItemMutation();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const body = { sku, name, category, unitPrice: Number(price), reorderLevel: Number(reorder) };
    try {
      if (item) await update({ id: item.id, ...body, active }).unwrap();
      else await create({ ...body, openingStock: Number(opening) }).unwrap();
      onDone();
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-xl border border-line bg-white p-4">
      <p className="font-semibold">{item ? "Change the item" : "Add an item"}</p>
      <Field label="Code" value={sku} onChange={setSku} width="w-full" placeholder="UNI-SHIRT-M" />
      <Field label="Name" value={name} onChange={setName} width="w-full" />
      <label className="block text-xs font-medium text-muted">
        Kind
        <select value={category} onChange={(e) => setCategory(e.target.value as ItemCategory)} className={selectClass}>
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-3">
        <Field label="Price (FCFA)" type="number" value={price} onChange={setPrice} width="flex-1" />
        <Field label="Reorder at" type="number" value={reorder} onChange={setReorder} width="flex-1" />
      </div>
      {item ? (
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Still sold
        </label>
      ) : (
        <Field label="Opening stock" type="number" value={opening} onChange={setOpening} width="w-full" />
      )}
      <Notice message={message} />
      <div className="flex gap-2">
        <button type="submit" disabled={creating || saving} className={smallPrimaryButton}>
          {creating || saving ? "Saving…" : "Save"}
        </button>
        <button type="button" onClick={onDone} className={smallButton}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function ItemPanel({ item, canManage }: { item: Item; canManage: boolean }) {
  const history = useGetMovementsQuery(item.id);
  const [change, { isLoading }] = useChangeStockMutation();
  const [editing, setEditing] = useState(false);
  const [kind, setKind] = useState<"restock" | "adjust">("restock");
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<Message>(null);

  if (editing) return <ItemForm item={item} onDone={() => setEditing(false)} />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    try {
      await change({ id: item.id, kind, quantity: Number(quantity), note: note.trim() || null }).unwrap();
      setQuantity("");
      setNote("");
      setMessage({ kind: "ok", text: "Stock updated." });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="font-semibold">{item.name}</p>
          <p className="text-xs text-muted">
            {item.sku} · {francs(item.unitPrice)} · {item.stock} in stock
          </p>
        </div>
        {canManage && (
          <button type="button" onClick={() => setEditing(true)} className={smallButton}>
            Change
          </button>
        )}
      </div>
      {canManage && (
        <form onSubmit={(e) => void submit(e)} className="mt-4 space-y-2 border-t border-line pt-3">
          <div className="flex gap-2">
            <label className="block flex-1 text-xs font-medium text-muted">
              Change
              <select value={kind} onChange={(e) => setKind(e.target.value as "restock" | "adjust")} className={selectClass}>
                <option value="restock">Delivery (adds)</option>
                <option value="adjust">Count, loss, damage (+ or −)</option>
              </select>
            </label>
            <Field label="Quantity" type="number" value={quantity} onChange={setQuantity} width="w-24" />
          </div>
          <Field label={kind === "adjust" ? "Why" : "Note (optional)"} value={note} onChange={setNote} width="w-full" required={kind === "adjust"} />
          <Notice message={message} />
          <button type="submit" disabled={isLoading} className={smallPrimaryButton}>
            Record
          </button>
        </form>
      )}
      <p className="mt-4 text-sm font-semibold">History</p>
      <ul className="mt-1 max-h-72 divide-y divide-line overflow-y-auto text-xs">
        {(history.data?.movements ?? []).map((m) => (
          <li key={m.id} className="flex justify-between gap-2 py-1.5">
            <span>
              {KIND[m.kind] ?? m.kind}
              {m.sale ? ` ${m.sale}` : ""}
              {m.note ? ` · ${m.note}` : ""}
              <span className="block text-muted">
                {new Date(m.createdAt).toLocaleString()} · {m.recordedByName}
              </span>
            </span>
            <span className={`shrink-0 font-semibold ${m.quantity < 0 ? "text-err" : "text-ok"}`}>
              {m.quantity > 0 ? `+${m.quantity}` : m.quantity} → {m.stockAfter}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// --------------------------------------------------------------- sales

function SalesTab() {
  const canVoid = useCan(PERMISSIONS.inventoryVoid);
  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(`${today.slice(0, 7)}-01`);
  const [to, setTo] = useState(today);
  const report = useGetSalesQuery({ from, to }, { skip: !from || !to });
  const [voidSale, { isLoading }] = useVoidSaleMutation();
  const [message, setMessage] = useState<Message>(null);

  async function cancel(id: string, number: string) {
    const reason = window.prompt(`Why is ${number} voided? The items go back in stock.`);
    if (!reason) return;
    setMessage(null);
    try {
      await voidSale({ id, reason }).unwrap();
      setMessage({ kind: "ok", text: `${number} voided.` });
    } catch (err) {
      setMessage({ kind: "error", text: apiErrorMessage(err) });
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="From" type="date" value={from} onChange={setFrom} />
        <Field label="To" type="date" value={to} onChange={setTo} />
      </div>
      <Notice message={message} />
      {report.isLoading ? (
        <p className="mt-4 text-sm text-muted">Loading…</p>
      ) : report.error || !report.data ? (
        <p role="alert" className="mt-4 rounded-lg bg-warn-bg p-4 text-sm text-warn">
          {apiErrorMessage(report.error)}
        </p>
      ) : (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-line bg-white p-4">
              <p className="text-xs text-muted">Takings</p>
              <p className="mt-1 text-2xl font-semibold">{francs(report.data.totals.revenue)}</p>
              <p className="text-xs text-muted">{report.data.totals.sales} sales</p>
            </div>
            <div className="rounded-xl border border-line bg-white p-4 text-sm">
              <p className="text-xs text-muted">By kind</p>
              {report.data.totals.byCategory.map((c) => (
                <p key={c.category} className="flex justify-between">
                  <span>{c.name}</span>
                  <span>{francs(c.amount)}</span>
                </p>
              ))}
            </div>
            <div className="rounded-xl border border-line bg-white p-4 text-sm">
              <p className="text-xs text-muted">By payment</p>
              {report.data.totals.byMethod.map((m) => (
                <p key={m.method} className="flex justify-between">
                  <span>{methodName(m.method)}</span>
                  <span>{francs(m.amount)}</span>
                </p>
              ))}
            </div>
          </div>
          {report.data.sales.length === 0 ? (
            <p className="mt-4 text-sm text-muted">No sale in this period.</p>
          ) : (
            <div className="mt-4 overflow-x-auto rounded-xl border border-line bg-white">
              <table className="w-full min-w-[640px] text-sm">
                <thead>
                  <tr className="bg-ground text-left text-xs uppercase tracking-wide text-muted">
                    <th className="px-3 py-2">Number</th>
                    <th className="px-3 py-2">Day</th>
                    <th className="px-3 py-2">Buyer</th>
                    <th className="px-3 py-2">Paid by</th>
                    <th className="px-3 py-2 text-right">Items</th>
                    <th className="px-3 py-2 text-right">Total</th>
                    {canVoid && <th className="px-3 py-2" />}
                  </tr>
                </thead>
                <tbody>
                  {report.data.sales.map((s) => (
                    <tr key={s.id} className={`border-t border-line ${s.voided ? "text-muted line-through" : ""}`}>
                      <td className="px-3 py-2 font-mono text-xs">{s.number}</td>
                      <td className="px-3 py-2">{formatDay(s.soldOn)}</td>
                      <td className="px-3 py-2">{s.buyer ?? "—"}</td>
                      <td className="px-3 py-2">{methodName(s.method)}</td>
                      <td className="px-3 py-2 text-right">{s.items}</td>
                      <td className="px-3 py-2 text-right">{francs(s.total)}</td>
                      {canVoid && (
                        <td className="px-3 py-2 text-right">
                          {!s.voided && (
                            <button type="button" disabled={isLoading} onClick={() => void cancel(s.id, s.number)} className={dangerButton}>
                              Void
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
