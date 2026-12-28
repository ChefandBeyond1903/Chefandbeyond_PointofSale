"use client";

import { modelFromSku } from "@/lib/modelNumber";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError, describeApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { MoneyInput } from "@/components/MoneyInput";
import type { Category, Product } from "@/lib/types";
import { matchesSearch } from "@/lib/search";
import { ProductAddonsEditor } from "./ProductAddonsEditor";
import { usePaged } from "@/lib/usePaged";
import { useSort } from "@/lib/useSort";
import { SortTh } from "@/components/SortTh";
import { Pager } from "@/components/Pager";
import { LabelSheetModal } from "@/components/LabelSheetModal";
import { WebsiteCatalogResults } from "@/components/WebsiteCatalogResults";
import { InvoiceModal } from "@/components/InvoiceModal";

const modelOf = (r: { sku: string; modelNumber?: string }) => r.modelNumber || modelFromSku(r.sku);

type ProductSaleHistory = {
  saleId: string;
  number: number;
  websiteOrderNumber: string;
  status: string;
  date: string;
  customer: string;
  store: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  serialNumber: string;
};

type ProductPoHistory = {
  poId: string;
  poNumber: string;
  vendor: string;
  status: string;
  date: string;
  store: string;
  quantity: number;
  receivedQuantity: number;
  unitCostCents: number;
  lineCostCents: number;
};

type Draft = {
  id?: string;
  name: string;
  sku: string;
  barcode: string;
  description: string;
  modelNumber: string;
  priceCents: number;
  costCents: number;
  umrpCents: number;
  trackStock: boolean;
  categoryId: string;
  active: boolean;
  favorite: boolean;
  vendor: string;
  excludeFromRebate: boolean;
  buyingGroup: "" | "STRATA" | "USAFED";
  reorderPoint: number;
  reorderQty: number;
};

const emptyDraft: Draft = {
  name: "",
  sku: "",
  barcode: "",
  description: "",
  modelNumber: "",
  priceCents: 0,
  costCents: 0,
  umrpCents: 0,
  trackStock: true,
  categoryId: "",
  active: true,
  favorite: false,
  vendor: "",
  excludeFromRebate: false,
  buyingGroup: "",
  reorderPoint: 0,
  reorderQty: 0,
};

export function ProductManager({
  canManage = true,
  isAdmin = false,
}: {
  canManage?: boolean;
  isAdmin?: boolean;
}) {
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [q, setQ] = useState("");
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [vendorNames, setVendorNames] = useState<string[]>([]);
  const [vendorFilter, setVendorFilter] = useState("");

  // Per-store on-hand for the product open in the edit modal.
  const [editStock, setEditStock] = useState<
    { storeId: string; storeName: string; quantity: number }[] | null
  >(null);
  const [editStockLoading, setEditStockLoading] = useState(false);
  const [editableStoreIds, setEditableStoreIds] = useState<string[]>([]);

  // Sales/purchase-order history for the product open in the edit modal.
  const [history, setHistory] = useState<{
    sales: ProductSaleHistory[];
    purchaseOrders: ProductPoHistory[];
  } | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  // A history row's sale, opened in the usual invoice viewer.
  const [historySaleId, setHistorySaleId] = useState<string | null>(null);
  const [stockDraft, setStockDraft] = useState<Record<string, string>>({});
  const [savingStoreId, setSavingStoreId] = useState<string | null>(null);

  // Bulk selection / actions.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkCategoryId, setBulkCategoryId] = useState("");
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkGroup, setBulkGroup] = useState("");
  const [labelsOpen, setLabelsOpen] = useState(false);

  // Inline "add vendor" state for the product modal.
  const [addingVendor, setAddingVendor] = useState(false);
  const [newVendor, setNewVendor] = useState({ name: "", email: "", phone: "" });
  const [savingVendor, setSavingVendor] = useState(false);

  // Inline "add category" state for the product modal.
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [savingCategory, setSavingCategory] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [p, c, v] = await Promise.all([
        api<{ products: Product[] }>("/api/products?all=1&take=5000"),
        api<{ categories: Category[] }>("/api/categories"),
        api<{ vendors: { name: string }[] }>("/api/vendors"),
      ]);
      setProducts(p.products);
      setCategories(c.categories);
      setVendorNames(v.vendors.map((x) => x.name));
      // Drop any selected ids that no longer exist.
      setSelected((cur) => {
        const live = new Set(p.products.map((x) => x.id));
        return new Set([...cur].filter((id) => live.has(id)));
      });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  const reloadVendors = useCallback(async () => {
    const v = await api<{ vendors: { name: string }[] }>("/api/vendors");
    setVendorNames(v.vendors.map((x) => x.name));
  }, []);

  async function saveNewVendor() {
    const name = newVendor.name.trim();
    if (!name) return;
    setSavingVendor(true);
    setError(null);
    try {
      await api("/api/vendors", {
        method: "POST",
        body: JSON.stringify({ name, email: newVendor.email.trim(), phone: newVendor.phone.trim() }),
      });
      await reloadVendors();
      setDraft((d) => (d ? { ...d, vendor: name } : d));
      setAddingVendor(false);
      setNewVendor({ name: "", email: "", phone: "" });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add vendor");
    } finally {
      setSavingVendor(false);
    }
  }

  async function saveNewCategory() {
    const name = newCategoryName.trim();
    if (!name) return;
    setSavingCategory(true);
    setError(null);
    try {
      const { category } = await api<{ category: Category }>("/api/categories", {
        method: "POST",
        body: JSON.stringify({ name }),
      });
      setCategories((cur) =>
        [...cur, category].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setDraft((d) => (d ? { ...d, categoryId: category.id } : d));
      setAddingCategory(false);
      setNewCategoryName("");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add category");
    } finally {
      setSavingCategory(false);
    }
  }

  useEffect(() => {
    load();
  }, [load]);

  // Deep link from a related record (e.g. the header's global search):
  // /products?open=<id> opens that product's edit drawer once the list is in.
  const [pendingOpenId, setPendingOpenId] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("open");
    if (id) {
      setPendingOpenId(id);
      window.history.replaceState(null, "", "/products");
    }
  }, []);
  useEffect(() => {
    if (!pendingOpenId) return;
    const p = products.find((x) => x.id === pendingOpenId);
    if (!p) return;
    startEdit(p);
    setPendingOpenId(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, pendingOpenId]);

  const filtered = useMemo(() => {
    const s = q.trim();
    const vq = vendorFilter.trim().toLowerCase();
    const byVendor = vq
      ? products.filter((p) => (p.vendor ?? "").toLowerCase().includes(vq))
      : products;
    const list = s
      ? byVendor.filter((p) =>
          matchesSearch(s, [p.name, p.description, p.sku, p.modelNumber, p.vendor, p.barcode]),
        )
      : byVendor;
    // In-stock first, then name. (Out-of-stock = tracked with stock <= 0.)
    const rank = (p: Product) => (p.trackStock && p.stock <= 0 ? 1 : 0);
    return [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [products, q, vendorFilter]);

  type ProductSortKey = "name" | "sku" | "vendor" | "category" | "price" | "minPrice" | "stock";
  const { sorted, sortKey, sortDir, sortBy } = useSort<Product, ProductSortKey>(
    filtered,
    (p, key) => {
      switch (key) {
        case "name":
          return p.name;
        case "sku":
          return modelOf(p);
        case "vendor":
          return p.vendor;
        case "category":
          return p.category?.name ?? "";
        case "price":
          return p.priceCents;
        case "minPrice":
          return p.umrpCents;
        case "stock":
          return p.stock;
      }
    },
  );
  const pg = usePaged(sorted);
  const filteredIds = useMemo(() => filtered.map((p) => p.id), [filtered]);
  const allFilteredSelected =
    filteredIds.length > 0 && filteredIds.every((id) => selected.has(id));
  const someFilteredSelected = filteredIds.some((id) => selected.has(id));

  function toggleOne(id: string) {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAllFiltered() {
    setSelected((cur) => {
      if (filteredIds.every((id) => cur.has(id))) {
        const next = new Set(cur);
        filteredIds.forEach((id) => next.delete(id));
        return next;
      }
      return new Set([...cur, ...filteredIds]);
    });
  }

  function clearSelection() {
    setSelected(new Set());
    setBulkCategoryId("");
  }

  async function bulkSetBuyingGroup() {
    if (selected.size === 0 || !bulkGroup) return;
    setBulkBusy(true);
    setError(null);
    try {
      await api("/api/products", {
        method: "PATCH",
        body: JSON.stringify({
          ids: [...selected],
          buyingGroup: bulkGroup === "__vendor__" ? "" : bulkGroup,
        }),
      });
      setBulkGroup("");
      clearSelection();
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not set the buying group");
    } finally {
      setBulkBusy(false);
    }
  }

  async function bulkMoveCategory() {
    if (selected.size === 0 || !bulkCategoryId) return;
    setBulkBusy(true);
    setError(null);
    try {
      await api("/api/products", {
        method: "PATCH",
        body: JSON.stringify({
          ids: [...selected],
          categoryId: bulkCategoryId === "__none__" ? null : bulkCategoryId,
        }),
      });
      clearSelection();
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not move products");
    } finally {
      setBulkBusy(false);
    }
  }

  async function bulkSetActive(active: boolean) {
    if (selected.size === 0) return;
    setBulkBusy(true);
    setError(null);
    try {
      await api("/api/products", {
        method: "PATCH",
        body: JSON.stringify({ ids: [...selected], active }),
      });
      clearSelection();
      load();
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : `Could not ${active ? "activate" : "deactivate"} products`,
      );
    } finally {
      setBulkBusy(false);
    }
  }

  async function bulkDelete() {
    if (selected.size === 0) return;
    if (
      !confirm(
        `Permanently delete ${selected.size} product(s)?\n\n` +
          `This can't be undone. Any product that appears on a past sale is ` +
          `archived instead so invoices stay intact.`,
      )
    )
      return;
    setBulkBusy(true);
    setError(null);
    try {
      const res = await api<{ deleted: number; archived: number }>("/api/products", {
        method: "DELETE",
        body: JSON.stringify({ ids: [...selected], hard: true }),
      });
      clearSelection();
      load();
      if (res.archived > 0) {
        setError(
          `${res.deleted} deleted. ${res.archived} kept as archived because they ` +
            `appear on past sales.`,
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete products");
    } finally {
      setBulkBusy(false);
    }
  }

  // Collapse the inline "add vendor" / "add category" sub-forms in the drawer.
  function resetVendorAdd() {
    setAddingVendor(false);
    setNewVendor({ name: "", email: "", phone: "" });
    setAddingCategory(false);
    setNewCategoryName("");
  }

  function closeDraft() {
    setDraft(null);
    setEditStock(null);
    setEditStockLoading(false);
    setEditableStoreIds([]);
    setStockDraft({});
    setHistory(null);
    setHistoryLoading(false);
    resetVendorAdd();
  }

  function startCreate() {
    setError(null);
    setEditStock(null);
    setEditableStoreIds([]);
    setStockDraft({});
    setHistory(null);
    setHistoryLoading(false);
    resetVendorAdd();
    setDraft({ ...emptyDraft });
  }

  function startEdit(p: Product) {
    setError(null);
    resetVendorAdd();
    setDraft({
      id: p.id,
      name: p.name,
      sku: p.sku,
      barcode: p.barcode ?? "",
      description: p.description ?? "",
      modelNumber: p.modelNumber ?? "",
      priceCents: p.priceCents,
      costCents: p.costCents,
      umrpCents: p.umrpCents,
      trackStock: p.trackStock,
      categoryId: p.categoryId ?? "",
      active: p.active,
      favorite: p.favorite,
      vendor: p.vendor ?? "",
      excludeFromRebate: p.excludeFromRebate ?? false,
      buyingGroup: p.buyingGroup ?? "",
      reorderPoint: p.reorderPoint ?? 0,
      reorderQty: p.reorderQty ?? 0,
    });
    // Pull the per-store on-hand for this product in the background.
    setEditStock(null);
    setEditableStoreIds([]);
    setStockDraft({});
    setEditStockLoading(true);
    api<{
      product: { description: string | null };
      storeStock: { storeId: string; storeName: string; quantity: number }[];
      editableStoreIds: string[];
    }>(`/api/products/${p.id}`)
      .then((res) => {
        // The list omits description to stay small — fill it in now.
        setDraft((d) => (d && d.id === p.id ? { ...d, description: res.product.description ?? "" } : d));
        setEditStock(res.storeStock);
        setEditableStoreIds(res.editableStoreIds ?? []);
        setStockDraft(
          Object.fromEntries(res.storeStock.map((s) => [s.storeId, String(s.quantity)])),
        );
      })
      .catch(() => setEditStock([]))
      .finally(() => setEditStockLoading(false));

    // Pull the sales/purchase-order history for this product too.
    setHistory(null);
    setHistoryLoading(true);
    api<{ sales: ProductSaleHistory[]; purchaseOrders: ProductPoHistory[] }>(
      `/api/products/${p.id}/history`,
    )
      .then((res) => setHistory(res))
      .catch(() => setHistory({ sales: [], purchaseOrders: [] }))
      .finally(() => setHistoryLoading(false));
  }

  // Open the edit drawer as a *new* product pre-filled from an existing one:
  // same details, fresh name and SKU, no id — "Save product" creates the copy.
  function startDuplicate(p: Product) {
    setError(null);
    resetVendorAdd();
    setEditStock(null);
    setEditStockLoading(false);
    setEditableStoreIds([]);
    setStockDraft({});
    setHistory(null);
    setHistoryLoading(false);
    setDraft({
      name: `${p.name} (copy)`,
      sku: p.sku ? `${p.sku}-COPY` : "",
      barcode: "", // barcodes are unique — don't copy
      description: p.description ?? "",
      modelNumber: "", // follows the new SKU
      priceCents: p.priceCents,
      costCents: p.costCents,
      umrpCents: p.umrpCents,
      trackStock: p.trackStock,
      categoryId: p.categoryId ?? "",
      active: p.active,
      favorite: p.favorite,
      vendor: p.vendor ?? "",
      excludeFromRebate: p.excludeFromRebate ?? false,
      buyingGroup: p.buyingGroup ?? "",
      reorderPoint: p.reorderPoint ?? 0,
      reorderQty: p.reorderQty ?? 0,
    });
    // The list omits description to stay small — fetch the full one.
    api<{ product: { description: string | null } }>(`/api/products/${p.id}`)
      .then((res) =>
        setDraft((d) =>
          d && !d.id ? { ...d, description: res.product.description ?? d.description } : d,
        ),
      )
      .catch(() => {});
  }

  async function saveStock(storeId: string) {
    if (!draft?.id) return;
    const raw = stockDraft[storeId] ?? "";
    const qty = Number(raw);
    if (raw.trim() === "" || !Number.isInteger(qty)) {
      setError("Enter a whole number for the store quantity.");
      return;
    }
    setSavingStoreId(storeId);
    setError(null);
    try {
      await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({ productId: draft.id, storeId, quantity: qty }),
      });
      setEditStock((cur) =>
        cur ? cur.map((s) => (s.storeId === storeId ? { ...s, quantity: qty } : s)) : cur,
      );
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update stock");
    } finally {
      setSavingStoreId(null);
    }
  }

  async function save() {
    if (!draft) return;
    if (!draft.name.trim()) {
      setError("Enter a product name.");
      return;
    }
    if (!draft.sku.trim()) {
      setError("Enter a SKU.");
      return;
    }
    if (isAdmin && draft.umrpCents > 0 && draft.priceCents < draft.umrpCents) {
      setError("Price can't be below the minimum resale price (UMRP).");
      return;
    }
    setSaving(true);
    setError(null);
    const payload = {
      name: draft.name,
      sku: draft.sku,
      barcode: draft.barcode || undefined,
      description: draft.description || undefined,
      modelNumber: draft.modelNumber.trim() || modelFromSku(draft.sku),
      priceCents: draft.priceCents,
      costCents: draft.costCents,
      // Only an admin may set/change the resale floor.
      ...(isAdmin ? { umrpCents: draft.umrpCents } : {}),
      trackStock: draft.trackStock,
      categoryId: draft.categoryId || undefined,
      active: draft.active,
      favorite: draft.favorite,
      vendor: draft.vendor.trim(),
      excludeFromRebate: draft.excludeFromRebate,
      buyingGroup: draft.buyingGroup,
      reorderPoint: draft.reorderPoint,
      reorderQty: draft.reorderQty,
    };
    try {
      if (draft.id) {
        await api(`/api/products/${draft.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await api("/api/products", { method: "POST", body: JSON.stringify(payload) });
      }
      closeDraft();
      load();
    } catch (err) {
      setError(describeApiError(err, "Could not save"));
    } finally {
      setSaving(false);
    }
  }

  async function toggleFavorite(p: Product) {
    const next = !p.favorite;
    setProducts((cur) => cur.map((x) => (x.id === p.id ? { ...x, favorite: next } : x)));
    try {
      await api(`/api/products/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({ favorite: next }),
      });
    } catch (err) {
      setProducts((cur) => cur.map((x) => (x.id === p.id ? { ...x, favorite: !next } : x)));
      setError(err instanceof ApiError ? err.message : "Could not update favorite");
    }
  }

  async function archive(p: Product) {
    if (!confirm(`Archive "${p.name}"? It will no longer appear on the register.`)) return;
    try {
      await api(`/api/products/${p.id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not archive");
    }
  }


  return (
    <div className="w-full flex-1 p-4">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Products</h1>
        <input
          className="input max-w-xs"
          placeholder="Search…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <input
          className="input max-w-52"
          list="products-vendor-filter"
          placeholder="Vendor — type or pick…"
          value={vendorFilter}
          onChange={(e) => setVendorFilter(e.target.value)}
          aria-label="Filter by vendor"
        />
        <datalist id="products-vendor-filter">
          {[...new Set([...vendorNames, ...products.map((p) => (p.vendor ?? "").trim())].filter(Boolean))]
            .sort((a, b) => a.localeCompare(b))
            .map((v) => (
              <option key={v} value={v} />
            ))}
        </datalist>
        {canManage ? (
          <button onClick={startCreate} className="btn-primary ml-auto">
            + New product
          </button>
        ) : (
          <span className="ml-auto text-xs text-zinc-400">View only</span>
        )}
      </div>

      {error && !draft && (
        <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      {canManage && q.trim().length >= 2 && (
        <div className="mb-4">
          <WebsiteCatalogResults
            query={q}
            onAdded={(product) => {
              setQ(product.sku);
              load();
            }}
          />
        </div>
      )}

      {canManage && selected.size > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-zinc-200 bg-zinc-50 px-3 py-2 text-sm">
          <span className="font-medium">{selected.size} selected</span>
          <button onClick={clearSelection} className="btn-ghost h-8 text-xs">
            Clear
          </button>
          <span className="mx-1 h-4 w-px bg-zinc-300" />
          <select
            className="input h-8 w-auto min-w-52"
            value={bulkCategoryId}
            onChange={(e) => setBulkCategoryId(e.target.value)}
            disabled={bulkBusy}
          >
            <option value="">Move to category…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
            <option value="__none__">— Remove category —</option>
          </select>
          <button
            onClick={bulkMoveCategory}
            disabled={bulkBusy || !bulkCategoryId}
            className="btn-secondary h-8"
          >
            Apply
          </button>
          <span className="mx-1 h-4 w-px bg-zinc-300" />
          <select
            className="input h-8 w-auto min-w-44"
            value={bulkGroup}
            onChange={(e) => setBulkGroup(e.target.value)}
            disabled={bulkBusy}
          >
            <option value="">Set buying group…</option>
            <option value="STRATA">Strata</option>
            <option value="USAFED">USA-FED</option>
            <option value="__vendor__">Follow the vendor</option>
          </select>
          <button
            onClick={bulkSetBuyingGroup}
            disabled={bulkBusy || !bulkGroup}
            className="btn-secondary h-8"
          >
            Apply
          </button>
          <span className="mx-1 h-4 w-px bg-zinc-300" />
          <button
            onClick={() => setLabelsOpen(true)}
            disabled={bulkBusy}
            className="btn-secondary h-8"
          >
            Print labels
          </button>
          <span className="mx-1 h-4 w-px bg-zinc-300" />
          <button
            onClick={() => bulkSetActive(true)}
            disabled={bulkBusy}
            className="btn-ghost h-8 text-xs"
          >
            Activate
          </button>
          <button
            onClick={() => bulkSetActive(false)}
            disabled={bulkBusy}
            className="btn-ghost h-8 text-xs"
            title="Set inactive — hides from the register, keeps the record"
          >
            Archive
          </button>
          <button
            onClick={bulkDelete}
            disabled={bulkBusy}
            className="btn-ghost ml-auto h-8 text-xs text-red-600"
          >
            Delete
          </button>
        </div>
      )}

      <Pager {...pg} className="mb-2 justify-end" />

      {/* Mobile: stacked cards (the wide table doesn't fit a phone). */}
      <div className="space-y-2 sm:hidden">
        {loading ? (
          <p className="text-sm text-zinc-400">Loading…</p>
        ) : pg.total === 0 ? (
          <p className="text-sm text-zinc-400">No products.</p>
        ) : (
          pg.pageItems.map((p) => (
            <div key={p.id} className={`card p-3 text-sm ${p.active ? "" : "opacity-50"}`}>
              <div className="flex items-start gap-2">
                {canManage && (
                  <input
                    type="checkbox"
                    aria-label={`Select ${p.name}`}
                    checked={selected.has(p.id)}
                    onChange={() => toggleOne(p.id)}
                    className="mt-1"
                  />
                )}
                <button
                  onClick={() => canManage && toggleFavorite(p)}
                  disabled={!canManage}
                  aria-label={p.favorite ? "Remove from register" : "Show on register"}
                  className={`shrink-0 text-lg leading-none ${
                    p.favorite ? "text-amber-500" : "text-zinc-300"
                  }`}
                >
                  {p.favorite ? "★" : "☆"}
                </button>
                <button
                  onClick={() => canManage && startEdit(p)}
                  disabled={!canManage}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="break-all font-semibold">{modelOf(p)}</p>
                  <p className="text-sm">
                    {p.name}
                    {!p.active && <span className="ml-1 text-xs text-zinc-400">(archived)</span>}
                  </p>
                  <p className="text-xs text-zinc-400">
                    {p.vendor || "—"}
                    {p.category?.name ? ` · ${p.category.name}` : ""}
                  </p>
                </button>
                <div className="shrink-0 text-right">
                  <p className="font-semibold">{formatMoney(p.priceCents)}</p>
                  <p className="text-xs text-zinc-400">
                    {p.trackStock ? (
                      <span className={p.stock <= 0 ? "text-red-500" : ""}>{p.stock} in stock</span>
                    ) : (
                      "∞"
                    )}
                  </p>
                </div>
              </div>
              {canManage && (
                <div className="mt-2 flex gap-2 border-t border-zinc-100 pt-2">
                  <button
                    onClick={() => startDuplicate(p)}
                    className="btn-ghost px-2 py-0.5 text-xs"
                  >
                    Duplicate
                  </button>
                  {p.active && (
                    <button
                      onClick={() => archive(p)}
                      className="btn-ghost px-2 py-0.5 text-xs text-red-500"
                    >
                      Archive
                    </button>
                  )}
                </div>
              )}
            </div>
          ))
        )}
      </div>

      {/* Desktop / tablet: full table. */}
      <div className="card hidden overflow-x-auto sm:block">
        <table className="w-full min-w-[820px] text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
            <tr>
              {canManage && (
                <th className="w-10 px-3 py-2.5">
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    checked={allFilteredSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = !allFilteredSelected && someFilteredSelected;
                    }}
                    onChange={toggleAllFiltered}
                  />
                </th>
              )}
              <th className="w-10 px-3 py-2.5" title="Show on register">★</th>
              <SortTh sortKey="sku" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Model #
              </SortTh>
              <SortTh sortKey="name" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Description
              </SortTh>
              <SortTh sortKey="vendor" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Vendor
              </SortTh>
              <SortTh sortKey="category" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Category
              </SortTh>
              <SortTh
                sortKey="price"
                activeKey={sortKey}
                dir={sortDir}
                onSort={sortBy}
                align="right"
                className="px-4 py-2.5 text-right"
              >
                Price
              </SortTh>
              <SortTh
                sortKey="minPrice"
                activeKey={sortKey}
                dir={sortDir}
                onSort={sortBy}
                align="right"
                className="px-4 py-2.5 text-right"
                title="Minimum resale price"
              >
                Min price
              </SortTh>
              <SortTh
                sortKey="stock"
                activeKey={sortKey}
                dir={sortDir}
                onSort={sortBy}
                align="right"
                className="px-4 py-2.5 text-right"
                title="On-hand at your store (total for admins)"
              >
                In stock
              </SortTh>
              <th className="px-4 py-2.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {loading ? (
              <tr>
                <td
                  colSpan={canManage ? 10 : 9}
                  className="px-4 py-8 text-center text-zinc-400"
                >
                  Loading…
                </td>
              </tr>
            ) : pg.total === 0 ? (
              <tr>
                <td
                  colSpan={canManage ? 10 : 9}
                  className="px-4 py-8 text-center text-zinc-400"
                >
                  No products.
                </td>
              </tr>
            ) : (
              pg.pageItems.map((p) => (
                <tr
                  key={p.id}
                  onClick={() => canManage && startEdit(p)}
                  className={`${p.active ? "" : "opacity-50"} ${canManage ? "cursor-pointer hover:bg-zinc-50" : ""}`}
                >
                  {canManage && (
                    <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`Select ${p.name}`}
                        checked={selected.has(p.id)}
                        onChange={() => toggleOne(p.id)}
                      />
                    </td>
                  )}
                  <td className="px-3 py-2.5" onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => canManage && toggleFavorite(p)}
                      disabled={!canManage}
                      aria-label={p.favorite ? "Remove from register" : "Show on register"}
                      title={p.favorite ? "Showing on register" : "Show on register home"}
                      className={`text-lg leading-none transition-colors ${
                        p.favorite ? "text-amber-500" : "text-zinc-300"
                      } ${canManage ? "hover:text-zinc-400" : "cursor-default"}`}
                    >
                      {p.favorite ? "★" : "☆"}
                    </button>
                  </td>
                  <td className="px-4 py-2.5 font-semibold">
                    {modelOf(p)}
                  </td>
                  <td className="px-4 py-2.5">
                    {p.name}
                    {!p.active && <span className="ml-2 text-xs text-zinc-400">(archived)</span>}
                  </td>
                  <td className="px-4 py-2.5 text-zinc-500">
                    {p.vendor || "—"}
                    {p.vendor && p.excludeFromRebate && (
                      <span
                        className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700"
                        title="Excluded from this vendor's rebate program"
                      >
                        no rebate
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-zinc-500">{p.category?.name ?? "—"}</td>
                  <td className="px-4 py-2.5 text-right">{formatMoney(p.priceCents)}</td>
                  <td className="px-4 py-2.5 text-right text-zinc-500">
                    {p.umrpCents > 0 ? formatMoney(p.umrpCents) : "—"}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {p.trackStock ? (
                      <span className={p.stock <= 0 ? "text-red-500" : ""}>{p.stock}</span>
                    ) : (
                      <span className="text-zinc-300">∞</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                    {canManage ? (
                      <>
                        <button onClick={() => startDuplicate(p)} className="btn-ghost text-xs">
                          Duplicate
                        </button>
                        {p.active && (
                          <button
                            onClick={() => archive(p)}
                            className="btn-ghost text-xs text-red-500"
                          >
                            Archive
                          </button>
                        )}
                      </>
                    ) : (
                      <span className="text-xs text-zinc-300">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {draft && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="card max-h-[90vh] w-full max-w-lg overflow-y-auto p-6">
            <h2 className="mb-4 text-lg font-semibold">
              {draft.id ? "Edit product" : "New product"}
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="col-span-2">
                <label className="label">Name</label>
                <input
                  className="input"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
              </div>
              <div>
                <label className="label">SKU</label>
                <input
                  className="input"
                  value={draft.sku}
                  onChange={(e) => setDraft({ ...draft, sku: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Model #</label>
                <input
                  className="input"
                  placeholder={modelFromSku(draft.sku) || "From the SKU"}
                  value={draft.modelNumber}
                  onChange={(e) => setDraft({ ...draft, modelNumber: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Barcode</label>
                <input
                  className="input"
                  value={draft.barcode}
                  onChange={(e) => setDraft({ ...draft, barcode: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Price</label>
                <MoneyInput
                  cents={draft.priceCents}
                  onCentsChange={(c) => setDraft({ ...draft, priceCents: c })}
                />
              </div>
              <div>
                <label className="label">Cost</label>
                <MoneyInput
                  cents={draft.costCents}
                  onCentsChange={(c) => setDraft({ ...draft, costCents: c })}
                />
              </div>
              <div className="col-span-2">
                <label className="label">Minimum price (UMRP)</label>
                <MoneyInput
                  cents={draft.umrpCents}
                  onCentsChange={(c) => setDraft({ ...draft, umrpCents: c })}
                  disabled={!isAdmin}
                  className={`input ${isAdmin ? "" : "bg-zinc-50 text-zinc-400"}`}
                />
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  {isAdmin
                    ? "The register blocks any sale below this after discounts. Leave 0 for no floor."
                    : "Only an admin can change the minimum resale price."}
                </p>
                {draft.umrpCents > 0 && draft.priceCents < draft.umrpCents && (
                  <p className="mt-0.5 text-[11px] text-red-600">
                    Price is below the minimum — raise the price or lower the UMRP.
                  </p>
                )}
              </div>
              <div className={addingCategory ? "col-span-2" : undefined}>
                <label className="label">Category</label>
                {!addingCategory ? (
                  <select
                    className="input"
                    value={draft.categoryId}
                    onChange={(e) => {
                      if (e.target.value === "__add__") {
                        setNewCategoryName("");
                        setAddingCategory(true);
                      } else {
                        setDraft({ ...draft, categoryId: e.target.value });
                      }
                    }}
                  >
                    <option value="">— None —</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    <option value="__add__">＋ Add new category…</option>
                  </select>
                ) : (
                  <div className="rounded-md border border-zinc-200 p-3">
                    <p className="mb-2 text-xs font-medium text-zinc-600">New category</p>
                    <input
                      className="input"
                      placeholder="Category name *"
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          saveNewCategory();
                        }
                      }}
                      autoFocus
                    />
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={saveNewCategory}
                        disabled={savingCategory || !newCategoryName.trim()}
                        className="btn-primary h-8 text-xs"
                      >
                        {savingCategory ? "Adding…" : "Add category"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddingCategory(false);
                          setNewCategoryName("");
                        }}
                        className="btn-ghost h-8 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400">
                      Saved to Categories and selected for this product.
                    </p>
                  </div>
                )}
              </div>
              <div className="col-span-2">
                <label className="label">Vendor</label>
                {!addingVendor ? (
                  <div className="flex gap-2">
                    <select
                      className="input"
                      value={draft.vendor}
                      onChange={(e) => {
                        if (e.target.value === "__add__") {
                          setNewVendor({ name: "", email: "", phone: "" });
                          setAddingVendor(true);
                        } else {
                          setDraft({ ...draft, vendor: e.target.value });
                        }
                      }}
                    >
                      <option value="">— None —</option>
                      {[...new Set([...vendorNames, draft.vendor].filter(Boolean))]
                        .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
                        .map((v) => (
                          <option key={v} value={v}>
                            {v}
                          </option>
                        ))}
                      <option value="__add__">＋ Add new vendor…</option>
                    </select>
                  </div>
                ) : (
                  <div className="rounded-md border border-zinc-200 p-3">
                    <p className="mb-2 text-xs font-medium text-zinc-600">New vendor</p>
                    <div className="grid gap-2 sm:grid-cols-3">
                      <input
                        className="input"
                        placeholder="Name *"
                        value={newVendor.name}
                        onChange={(e) => setNewVendor({ ...newVendor, name: e.target.value })}
                        autoFocus
                      />
                      <input
                        className="input"
                        placeholder="Email"
                        value={newVendor.email}
                        onChange={(e) => setNewVendor({ ...newVendor, email: e.target.value })}
                      />
                      <input
                        className="input"
                        placeholder="Phone"
                        value={newVendor.phone}
                        onChange={(e) => setNewVendor({ ...newVendor, phone: e.target.value })}
                      />
                    </div>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={saveNewVendor}
                        disabled={savingVendor || !newVendor.name.trim()}
                        className="btn-primary h-8 text-xs"
                      >
                        {savingVendor ? "Adding…" : "Add vendor"}
                      </button>
                      <button
                        type="button"
                        onClick={resetVendorAdd}
                        className="btn-ghost h-8 text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                    <p className="mt-1 text-[11px] text-zinc-400">
                      Saved to Vendors and selected for this product.
                    </p>
                  </div>
                )}
              </div>
              <div className="col-span-2 flex items-center gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.trackStock}
                    onChange={(e) => setDraft({ ...draft, trackStock: e.target.checked })}
                  />
                  Track stock
                </label>
                {draft.trackStock && (
                  <span className="text-xs text-zinc-400">
                    Quantities are managed per store on the Inventory page and by receiving POs.
                  </span>
                )}
                <label className="ml-auto flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.active}
                    onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
                  />
                  Active
                </label>
              </div>
              {draft.trackStock && (
                <>
                  <div>
                    <label className="label">Reorder point</label>
                    <input
                      className="input"
                      inputMode="numeric"
                      placeholder="0"
                      value={draft.reorderPoint ? String(draft.reorderPoint) : ""}
                      onChange={(e) =>
                        setDraft({ ...draft, reorderPoint: parseInt(e.target.value.replace(/[^0-9]/g, ""), 10) || 0 })
                      }
                    />
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      Reorder when stock is at or below this (0 = when it runs out). Fill in Keep in stock to turn it on.
                    </p>
                  </div>
                  <div>
                    <label className="label">Keep in stock</label>
                    <input
                      className="input"
                      inputMode="numeric"
                      placeholder="0"
                      value={draft.reorderQty ? String(draft.reorderQty) : ""}
                      onChange={(e) =>
                        setDraft({ ...draft, reorderQty: parseInt(e.target.value.replace(/[^0-9]/g, ""), 10) || 0 })
                      }
                    />
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      How many you want on hand — reorders enough to get back up to this.
                    </p>
                  </div>
                </>
              )}
              <label className="col-span-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={draft.favorite}
                  onChange={(e) => setDraft({ ...draft, favorite: e.target.checked })}
                />
                Show on register home <span className="text-zinc-400">(favorite)</span>
              </label>
              {draft.vendor && (
                <div className="col-span-2">
                  <label className="label">Buying group</label>
                  <select
                    className="input"
                    value={draft.buyingGroup}
                    onChange={(e) =>
                      setDraft({ ...draft, buyingGroup: e.target.value as Draft["buyingGroup"] })
                    }
                  >
                    <option value="">Follow the vendor</option>
                    <option value="STRATA">Strata</option>
                    <option value="USAFED">USA-FED</option>
                  </select>
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    Which buying group you buy this item through — its purchases and rebate are
                    tracked under that group on Reports → Purchases by vendor.
                  </p>
                </div>
              )}
              {draft.vendor && (
                <div className="col-span-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={draft.excludeFromRebate}
                      onChange={(e) => setDraft({ ...draft, excludeFromRebate: e.target.checked })}
                    />
                    Exclude from {draft.vendor}&rsquo;s rebate program
                  </label>
                  <p className="mt-0.5 pl-6 text-[11px] text-zinc-400">
                    This item won&rsquo;t count toward the vendor&rsquo;s rebate on Reports → Sales
                    by vendor, even though the vendor otherwise pays one.
                  </p>
                </div>
              )}
              <ProductAddonsEditor productId={draft.id} products={products} />
              <div className="col-span-2">
                <label className="label">Description</label>
                <textarea
                  className="input"
                  rows={2}
                  value={draft.description}
                  onChange={(e) => setDraft({ ...draft, description: e.target.value })}
                />
              </div>

              {draft.id && (
                <div className="col-span-2">
                  <label className="label">Stock by store</label>
                  {editStockLoading ? (
                    <p className="text-xs text-zinc-400">Loading…</p>
                  ) : !draft.trackStock ? (
                    <p className="text-xs text-zinc-400">
                      Stock isn&rsquo;t tracked for this product.
                    </p>
                  ) : editStock && editStock.length > 0 ? (
                    <div className="overflow-hidden rounded-md border border-zinc-200">
                      <table className="w-full text-sm">
                        <tbody className="divide-y divide-zinc-100">
                          {editStock.map((s) => {
                            const canEditStore = editableStoreIds.includes(s.storeId);
                            const dirty =
                              canEditStore &&
                              (stockDraft[s.storeId] ?? String(s.quantity)) !==
                                String(s.quantity);
                            return (
                              <tr key={s.storeId}>
                                <td className="px-3 py-1.5 text-zinc-600">{s.storeName}</td>
                                <td className="px-3 py-1 text-right">
                                  {canEditStore ? (
                                    <span className="inline-flex items-center gap-1.5">
                                      <input
                                        type="number"
                                        step={1}
                                        className="input h-8 w-20 py-1 text-right tabular-nums"
                                        value={stockDraft[s.storeId] ?? String(s.quantity)}
                                        onChange={(e) =>
                                          setStockDraft((d) => ({
                                            ...d,
                                            [s.storeId]: e.target.value,
                                          }))
                                        }
                                      />
                                      <button
                                        type="button"
                                        onClick={() => saveStock(s.storeId)}
                                        disabled={!dirty || savingStoreId === s.storeId}
                                        className="btn-secondary h-8 px-2 text-xs"
                                      >
                                        {savingStoreId === s.storeId ? "…" : "Save"}
                                      </button>
                                    </span>
                                  ) : (
                                    <span
                                      className={`tabular-nums ${s.quantity <= 0 ? "text-red-500" : ""}`}
                                    >
                                      {s.quantity}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                          <tr className="bg-zinc-50 font-medium">
                            <td className="px-3 py-1.5">Total</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">
                              {editStock.reduce((a, b) => a + b.quantity, 0)}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <p className="text-xs text-zinc-400">No stores set up yet.</p>
                  )}
                  <p className="mt-1 text-[11px] text-zinc-400">
                    {editableStoreIds.length > 0
                      ? "Set the on-hand count for your store here. Other stores are read-only; receiving a PO also updates stock."
                      : "Read-only — adjust counts on the Inventory page or by receiving a purchase order."}
                  </p>
                </div>
              )}
            </div>

            {draft.id && (
              <div className="mt-5 border-t border-zinc-100 pt-4">
                <h3 className="mb-2 text-sm font-semibold text-zinc-700">History</h3>
                {historyLoading ? (
                  <p className="text-xs text-zinc-400">Loading…</p>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <p className="mb-1 text-xs font-medium text-zinc-500">Sold on</p>
                      {!history || history.sales.length === 0 ? (
                        <p className="text-xs text-zinc-400">Never sold.</p>
                      ) : (
                        <div className="max-h-48 overflow-y-auto rounded-md border border-zinc-200">
                          <table className="w-full text-xs">
                            <tbody className="divide-y divide-zinc-100">
                              {history.sales.map((s, i) => (
                                <tr
                                  key={`${s.saleId}-${i}`}
                                  onClick={() => setHistorySaleId(s.saleId)}
                                  className="cursor-pointer hover:bg-zinc-50"
                                >
                                  <td className="px-2 py-1.5 text-zinc-500">
                                    {new Date(s.date).toLocaleDateString()}
                                  </td>
                                  <td className="px-2 py-1.5 font-medium text-indigo-600">
                                    {s.websiteOrderNumber || `#${s.number}`}
                                  </td>
                                  <td className="px-2 py-1.5 text-zinc-600">
                                    {s.customer || "—"}
                                  </td>
                                  <td className="px-2 py-1.5 text-right text-zinc-500">
                                    {s.quantity}×
                                  </td>
                                  <td className="px-2 py-1.5 text-right font-medium">
                                    {formatMoney(s.lineTotalCents)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>

                    <div>
                      <p className="mb-1 text-xs font-medium text-zinc-500">Ordered on</p>
                      {!history || history.purchaseOrders.length === 0 ? (
                        <p className="text-xs text-zinc-400">Never ordered.</p>
                      ) : (
                        <div className="max-h-48 overflow-y-auto rounded-md border border-zinc-200">
                          <table className="w-full text-xs">
                            <tbody className="divide-y divide-zinc-100">
                              {history.purchaseOrders.map((po, i) => (
                                <tr key={`${po.poId}-${i}`} className="hover:bg-zinc-50">
                                  <td className="px-2 py-1.5 text-zinc-500">
                                    {new Date(po.date).toLocaleDateString()}
                                  </td>
                                  <td className="px-2 py-1.5 font-medium">
                                    <a
                                      href={`/purchase-orders/${po.poId}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-indigo-600 underline"
                                    >
                                      {po.poNumber}
                                    </a>
                                  </td>
                                  <td className="px-2 py-1.5 text-zinc-600">{po.vendor}</td>
                                  <td className="px-2 py-1.5 text-right text-zinc-500">
                                    {po.receivedQuantity}/{po.quantity}
                                  </td>
                                  <td className="px-2 py-1.5 text-right font-medium">
                                    {formatMoney(po.lineCostCents)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {error && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

            <div className="mt-5 flex gap-2">
              <button onClick={closeDraft} className="btn-secondary flex-1">
                Cancel
              </button>
              <button onClick={save} disabled={saving} className="btn-primary flex-1">
                {saving ? "Saving…" : "Save product"}
              </button>
            </div>
          </div>
        </div>
      )}

      {labelsOpen && (
        <LabelSheetModal
          products={products
            .filter((p) => selected.has(p.id))
            .map((p) => ({
              id: p.id,
              name: p.name,
              sku: p.sku,
              barcode: p.barcode,
              priceCents: p.priceCents,
            }))}
          onClose={() => setLabelsOpen(false)}
        />
      )}

      {historySaleId && (
        <InvoiceModal
          saleId={historySaleId}
          onClose={() => setHistorySaleId(null)}
          canManage={false}
          isAdmin={isAdmin}
        />
      )}
    </div>
  );
}
