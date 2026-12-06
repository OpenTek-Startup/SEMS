import { baseApi, type ApiSuccess } from "./baseApi";

export type ItemCategory = "uniform" | "textbook" | "meal_voucher" | "stationery" | "other";
export type SaleMethod = "cash" | "mobile_money" | "bank_transfer" | "card" | "other";

export interface Item {
  id: string;
  sku: string;
  name: string;
  category: ItemCategory;
  categoryName: string;
  unitPrice: number;
  stock: number;
  reorderLevel: number;
  active: boolean;
  /** stock × price */
  value: number;
  /** at or below its reorder level */
  reorder: boolean;
}

export interface ItemsView {
  items: Item[];
  reorder: Item[];
  totals: { items: number; units: number; value: number; byCategory: { category: ItemCategory; name: string; value: number }[] };
}

export interface ItemInput {
  sku: string;
  name: string;
  category: ItemCategory;
  unitPrice: number;
  reorderLevel: number;
  active?: boolean;
  openingStock?: number;
}

export interface Movement {
  id: string;
  kind: "restock" | "sale" | "adjustment" | "sale_voided";
  quantity: number;
  stockAfter: number;
  note: string | null;
  sale: string | null;
  recordedByName: string;
  createdAt: string;
}

export interface SaleSummary {
  id: string;
  number: string;
  soldOn: string;
  soldAt: string;
  buyer: string | null;
  studentId: string | null;
  method: SaleMethod;
  total: number;
  items: number;
  recordedBy: string;
  voided: { at: string; by: string | null; reason: string | null } | null;
}

export interface SaleReceipt extends SaleSummary {
  lines: { itemId: string; name: string; quantity: number; unitPrice: number; amount: number }[];
}

export interface SalesReport {
  from: string;
  to: string;
  sales: SaleSummary[];
  totals: {
    sales: number;
    revenue: number;
    byCategory: { category: ItemCategory; name: string; amount: number }[];
    byMethod: { method: SaleMethod; amount: number }[];
    topItems: { name: string; quantity: number; amount: number }[];
  };
}

const base = baseApi.enhanceEndpoints({ addTagTypes: ["Inventory"] });
const unwrap = <T,>(response: ApiSuccess<T>) => response.data;

/** Inventory and the school shop (module "inventory"). */
export const inventoryApi = base.injectEndpoints({
  endpoints: (build) => ({
    getItems: build.query<ItemsView, void>({
      query: () => "/inventory/items",
      transformResponse: unwrap<ItemsView>,
      providesTags: ["Inventory"],
    }),
    createItem: build.mutation<Item, ItemInput>({
      query: (body) => ({ url: "/inventory/items", method: "POST", body }),
      transformResponse: unwrap<Item>,
      invalidatesTags: ["Inventory"],
    }),
    updateItem: build.mutation<Item, ItemInput & { id: string }>({
      query: ({ id, ...body }) => ({ url: `/inventory/items/${id}`, method: "PUT", body }),
      transformResponse: unwrap<Item>,
      invalidatesTags: ["Inventory"],
    }),
    changeStock: build.mutation<Item, { id: string; kind: "restock" | "adjust"; quantity: number; note: string | null }>({
      query: ({ id, kind, ...body }) => ({ url: `/inventory/items/${id}/${kind}`, method: "POST", body }),
      transformResponse: unwrap<Item>,
      invalidatesTags: ["Inventory"],
    }),
    getMovements: build.query<{ item: Item; movements: Movement[] }, string>({
      query: (id) => `/inventory/items/${id}/movements`,
      transformResponse: unwrap<{ item: Item; movements: Movement[] }>,
      providesTags: ["Inventory"],
    }),
    sell: build.mutation<SaleReceipt, { lines: { itemId: string; quantity: number }[]; method: SaleMethod; buyer: string | null }>({
      query: (body) => ({ url: "/inventory/sales", method: "POST", body }),
      transformResponse: unwrap<SaleReceipt>,
      invalidatesTags: ["Inventory"],
    }),
    getSales: build.query<SalesReport, { from: string; to: string }>({
      query: ({ from, to }) => `/inventory/sales?from=${from}&to=${to}`,
      transformResponse: unwrap<SalesReport>,
      providesTags: ["Inventory"],
    }),
    getSale: build.query<SaleReceipt, string>({
      query: (id) => `/inventory/sales/${id}`,
      transformResponse: unwrap<SaleReceipt>,
      providesTags: ["Inventory"],
    }),
    voidSale: build.mutation<SaleReceipt, { id: string; reason: string }>({
      query: ({ id, reason }) => ({ url: `/inventory/sales/${id}/void`, method: "POST", body: { reason } }),
      transformResponse: unwrap<SaleReceipt>,
      invalidatesTags: ["Inventory"],
    }),
  }),
});

export const {
  useGetItemsQuery,
  useCreateItemMutation,
  useUpdateItemMutation,
  useChangeStockMutation,
  useGetMovementsQuery,
  useSellMutation,
  useGetSalesQuery,
  useGetSaleQuery,
  useVoidSaleMutation,
} = inventoryApi;
