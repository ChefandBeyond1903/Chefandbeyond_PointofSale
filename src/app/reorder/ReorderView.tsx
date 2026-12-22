"use client";

import { modelFromSku } from "@/lib/modelNumber";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { SortTh } from "@/components/SortTh";
import type { SortDir } from "@/lib/useSort";

type Row = {
  id: string;
  name: string;
  sku: string;
  vendor: string;
  costCents: number;
  reorderPoint: number;
  reorderQty: number;
  onHand: number;
  /** Units already on an open purchase order, not yet received. */
  onOrder: number;
};

type PoItem = {
  productId: string | null;
  nameSnapshot: string;
  skuSnapshot: string;
  description: string;
  quantity: number;
  unitCostCents: number;
  customerProject: string;
  klass: string;
};
type OpenPo = {
  id: string;
  poNumber: string;
  vendor: string;
  status: string;
  subtotalCents: number;
  poDate: string;
  items: { quantity: number; receivedQuantity: number }[];
  _count: { items: number; bills: number };
};

type SortKey = "name" | "onHand" | "point" | "keep" | "onOrder" | "cost" | "order" | "total";

const PO_DRAFT_KEY = "cbpos.poDraft";
const NO_VENDOR = "(No vendor)";

/**
 * How many to order: enough to bring stock up to "keep in stock"
 * (keep 3, on hand -1 → order 4; at 0 → order 3). Without a keep-in-stock
 * number, just enough to get back above the reorder point.
 * (reorderQty holds the keep-in-stock number.)
 */
function suggestedQty(r: Row): number {
  // Units already on an open PO count toward the target, so nothing is ordered twice.
  const have = r.onHand + r.onOrder;
  if (r.reorderQty > 0) return Math.max(0, r.reorderQty - have);
  return Math.max(0, r.reorderPoint - have + 1);
}
/** Tracked once a keep-in-stock number (or a reorder point) is set; low when on-hand is at or below the point (0 = when it runs out). */
const isTracked = (r: Row) => r.reorderPoint > 0 || r.reorderQty > 0;
const isLow = (r: Row) => isTracked(r) && r.onHand <= r.reorderPoint && suggestedQty(r) > 0;
/** At/below the point, but open purchase orders already cover what's needed. */
const isCovered = (r: Row) => isTracked(r) && r.onHand <= r.reorderPoint && r.onOrder > 0 && suggestedQty(r) === 0;

export function ReorderView({ userId }: { userId: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [vendor, setVendor] = useState("");
  const [lowOnly, setLowOnly] = useState(true);
  const [q, setQ] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [qtyOverride, setQtyOverride] = useState<Record<string, number>>({});
  const [freightByVendor, setFreightByVendor] = useState<Map<string, number>>(new Map());
  const [dialog, setDialog] = useState<{ vendor: string; rows: Row[]; pos: OpenPo[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey | null>(null);
  const [sortDir, setSortDir] = useState<SortDir>("asc");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [openPos, setOpenPos] = useState<OpenPo[]>([]);

  useEffect(() => {
    // Open purchase orders — shown per vendor so you can see what an order stands at as you select items.
    api<{ purchaseOrders: OpenPo[] }>("/api/purchase-orders?take=500")
      .then((res) =>
        // Only orders nothing has been received/billed on — adding lines to a
        // partly received order would lose its received counts.
        setOpenPos(
          res.purchaseOrders.filter(
            (po) =>
              (po.status === "OPEN" || po.status === "SENT") &&
              po._count.bills === 0 &&
              po.items.every((i) => i.receivedQuantity === 0),
          ),
        ),
      )
      .catch(() => {});
  }, []);

  useEffect(() => {
    api<{ vendors: { name: string; freightMinimumCents: number }[] }>("/api/vendors")
      .then((res) =>
        setFreightByVendor(new Map(res.vendors.map((v) => [v.name.trim().toLowerCase(), v.freightMinimumCents ?? 0]))),
      )
      .catch(() => {});
  }, []);

  useEffect(() => {
    let alive = true;
    api<{ rows: Row[]; canEdit: boolean }>("/api/reorder")
      .then((res) => {
        if (!alive) return;
        setRows(res.rows);
        setCanEdit(res.canEdit);
      })
      .catch((e) => alive && setError(e instanceof ApiError ? e.message : "Could not load products"))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, []);

  const vendors = useMemo(
    () => [...new Set(rows.map((r) => r.vendor.trim() || NO_VENDOR))].sort((a, b) => a.localeCompare(b)),
    [rows],
  );
  const lowCountByVendor = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of rows) if (isLow(r)) m.set(r.vendor.trim() || NO_VENDOR, (m.get(r.vendor.trim() || NO_VENDOR) ?? 0) + 1);
    return m;
  }, [rows]);
  const totalLow = useMemo(() => rows.filter(isLow).length, [rows]);

  const groups = useMemo(() => {
    const term = q.trim().toLowerCase();
    const m = new Map<string, Row[]>();
    for (const r of rows) {
      const v = r.vendor.trim() || NO_VENDOR;
      if (vendor && v !== vendor) continue;
      // Searching only finds items you keep in stock AND that need ordering —
      // anything you already have enough of stays out of the results.
      if ((lowOnly || term) && !isLow(r)) continue;
      if (term && !`${r.name} ${r.sku} ${modelFromSku(r.sku)}`.toLowerCase().includes(term)) continue;
      m.set(v, [...(m.get(v) ?? []), r]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [rows, vendor, lowOnly, q]);

  async function save(id: string, patch: { reorderPoint?: number; reorderQty?: number }) {
    setError(null);
    const prev = rows;
    setRows((cur) => cur.map((r) => (r.id === id ? { ...r, ...patch } : r)));
    try {
      await api(`/api/products/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
    } catch (e) {
      setRows(prev);
      setError(e instanceof ApiError ? e.message : "Could not save");
    }
  }

  function sortBy(k: SortKey) {
    if (k === sortKey) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(k);
      setSortDir("asc");
    }
  }
  function sortRows(list: Row[]): Row[] {
    if (!sortKey) return list;
    const val = (r: Row): string | number => {
      switch (sortKey) {
        case "name": return r.name.toLowerCase();
        case "onHand": return r.onHand;
        case "point": return r.reorderPoint;
        case "keep": return r.reorderQty;
        case "onOrder": return r.onOrder;
        case "cost": return r.costCents;
        case "order": return effectiveQty(r);
        case "total": return effectiveQty(r) * r.costCents;
      }
    };
    const mul = sortDir === "asc" ? 1 : -1;
    return [...list].sort((a, b) => {
      const x = val(a), y = val(b);
      return (typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * mul;
    });
  }

  function toggleCollapsed(v: string) {
    setCollapsed((cur) => {
      const n = new Set(cur);
      if (n.has(v)) n.delete(v);
      else n.add(v);
      return n;
    });
  }

  const effectiveQty = (r: Row) => qtyOverride[r.id] ?? suggestedQty(r);
  const posFor = (v: string) =>
    v === NO_VENDOR ? [] : openPos.filter((po) => po.vendor.trim().toLowerCase() === v.trim().toLowerCase());
  // Everything ticked for this vendor — including items a search or the
  // low-stock filter is currently hiding — so totals never reset while you search.
  const selectedFor = (v: string) =>
    rows.filter((r) => (r.vendor.trim() || NO_VENDOR) === v && selected.has(r.id));
  const freightMin = (v: string) => freightByVendor.get(v.trim().toLowerCase()) ?? 0;

  function toggle(id: string) {
    setSelected((cur) => {
      const n = new Set(cur);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }
  function setMany(list: Row[], on: boolean) {
    setSelected((cur) => {
      const n = new Set(cur);
      for (const r of list) {
        if (on) n.add(r.id);
        else n.delete(r.id);
      }
      return n;
    });
  }

  function lineFor(r: Row) {
    return {
      productId: r.id,
      productService: modelFromSku(r.sku),
      sku: r.sku,
      description: r.name,
      quantity: effectiveQty(r),
      rateCents: r.costCents,
      customerProject: "",
      klass: "",
    };
  }

  /** Start a PO from the selected items — asks first if an open order for this vendor exists. */
  function startPo(v: string) {
    const chosen = selectedFor(v);
    if (chosen.length === 0) return;
    setError(null);
    const open = posFor(v);
    if (open.length > 0) {
      setDialog({ vendor: v, rows: chosen, pos: open });
      return;
    }
    createNewPo(v, chosen);
  }

  function createNewPo(v: string, chosen: Row[]) {
    try {
      if (
        localStorage.getItem(PO_DRAFT_KEY) &&
        !confirm("You have an unfinished purchase order draft. Replace it with this reorder?")
      ) {
        return;
      }
      const itemLines = chosen.map((r) => ({
        key: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()),
        ...lineFor(r),
      }));
      localStorage.setItem(
        PO_DRAFT_KEY,
        JSON.stringify({ userId, vendor: v === NO_VENDOR ? "" : v, itemLines }),
      );
    } catch {
      setError("Could not start the purchase order.");
      return;
    }
    router.push("/purchase-orders/new");
  }

  async function addToPo(po: OpenPo, chosen: Row[]) {
    setBusy(true);
    setError(null);
    try {
      const { purchaseOrder } = await api<{ purchaseOrder: { items: PoItem[] } }>(`/api/purchase-orders/${po.id}`);
      const lines = purchaseOrder.items.map((i) => ({
        productId: i.productId,
        productService: i.nameSnapshot,
        sku: i.skuSnapshot,
        description: i.description,
        quantity: i.quantity,
        rateCents: i.unitCostCents,
        customerProject: i.customerProject,
        klass: i.klass,
      }));
      for (const r of chosen) {
        const add = lineFor(r);
        const hit = lines.find((l) => l.productId === r.id);
        if (hit) hit.quantity += add.quantity;
        else lines.push(add);
      }
      await api(`/api/purchase-orders/${po.id}`, { method: "PATCH", body: JSON.stringify({ itemLines: lines }) });
      router.push(`/purchase-orders/${po.id}`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not add to that order");
      setDialog(null);
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl flex-1 p-4">
      <div className="mb-3">
        <h1 className="text-xl font-semibold">Reorder</h1>
        <p className="text-sm text-zinc-500">
          Enter how many you want to keep in stock per product, grouped by vendor. When total stock (all
          stores) falls to the reorder point or below (0 = when it runs out), it shows up here, and the
          order is enough to bring stock back up to what you keep — then start a purchase order for the
          vendor in one click.
        </p>
      </div>

      <div className="card mb-3 flex flex-wrap items-center gap-3 p-3">
        <select
          className="input w-64"
          value={vendor}
          onChange={(e) => {
            setVendor(e.target.value);
            // Picking a vendor is usually to set its reorder points — show all its products.
            setLowOnly(e.target.value === "");
          }}
        >
          <option value="">All vendors{totalLow ? ` (${totalLow} low)` : ""}</option>
          {vendors.map((v) => (
            <option key={v} value={v}>
              {v}
              {lowCountByVendor.get(v) ? ` (${lowCountByVendor.get(v)} low)` : ""}
            </option>
          ))}
        </select>
        <input
          className="input w-56"
          placeholder="Search name, model or SKU"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
          Low stock only
        </label>
        {groups.length > 1 && (
          <span className="flex gap-3 text-xs">
            <button className="text-indigo-600 underline" onClick={() => setCollapsed(new Set(groups.map(([v]) => v)))}>
              Collapse all
            </button>
            <button className="text-indigo-600 underline" onClick={() => setCollapsed(new Set())}>
              Expand all
            </button>
          </span>
        )}
        {!canEdit && <span className="text-xs text-zinc-400">Only managers and admins can change reorder points.</span>}
      </div>

      {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading && <p className="text-sm text-zinc-400">Loading…</p>}

      {!loading && groups.length === 0 && (
        <div className="card p-6 text-center text-sm text-zinc-500">
          {lowOnly
            ? totalLow === 0 && rows.every((r) => !isTracked(r))
              ? "No reorder points set yet. Pick a vendor above, then enter a reorder point for each product."
              : "Nothing is low on stock."
            : "No products match."}
        </div>
      )}

      {groups.map(([v, list]) => {
        const lowRows = list.filter(isLow);
        const lowN = lowRows.length;
        const sel = selectedFor(v);
        const totalCents = sel.reduce((sum, r) => sum + effectiveQty(r) * r.costCents, 0);
        const min = freightMin(v);
        const allLowSelected = lowN > 0 && lowRows.every((r) => selected.has(r.id));
        return (
          <section key={v} className="card mb-4 overflow-hidden">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-zinc-100 bg-zinc-50 px-4 py-2.5">
              <button
                type="button"
                className="flex items-center gap-1.5 text-left font-semibold"
                onClick={() => toggleCollapsed(v)}
                aria-expanded={!collapsed.has(v)}
                title={collapsed.has(v) ? "Expand" : "Collapse"}
              >
                <span className="inline-block w-3 text-xs text-zinc-500">{collapsed.has(v) ? "▶" : "▼"}</span>
                <h2>{v}</h2>
              </button>
              <span className="text-xs text-zinc-500">
                {list.length} product{list.length === 1 ? "" : "s"}
                {lowN ? ` · ${lowN} low` : ""}
              </span>
              {lowN > 0 && (
                <button className="text-xs text-indigo-600 underline" onClick={() => setMany(lowRows, !allLowSelected)}>
                  {allLowSelected ? "Unselect low items" : "Select all low items"}
                </button>
              )}
              <div className="ml-auto flex flex-wrap items-center gap-3">
                {sel.length > 0 && (
                  <span className="text-sm">
                    <span className="text-zinc-500">{sel.length} selected: </span>
                    <span className="font-semibold">{formatMoney(totalCents)}</span>
                    {min > 0 && (
                      <span className={totalCents >= min ? "ml-2 text-xs text-green-700" : "ml-2 text-xs text-amber-700"}>
                        {totalCents >= min
                          ? `✓ free freight (min ${formatMoney(min)})`
                          : `${formatMoney(min - totalCents)} more for free freight (min ${formatMoney(min)})`}
                      </span>
                    )}
                  </span>
                )}
                <button
                  className="btn-primary text-sm"
                  disabled={sel.length === 0 || busy}
                  onClick={() => startPo(v)}
                >
                  {busy ? "Checking…" : `Create purchase order${sel.length ? ` (${sel.length})` : ""}`}
                </button>
              </div>
            </div>
            {posFor(v).length > 0 && (
              <div className="space-y-1 border-b border-zinc-100 bg-sky-50/50 px-4 py-2 text-sm">
                <div className="text-[11px] font-medium uppercase tracking-wide text-sky-800">Open purchase orders</div>
                {posFor(v).map((po) => {
                  const combined = po.subtotalCents + totalCents;
                  return (
                    <div key={po.id} className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <a className="font-medium text-indigo-600 underline" href={`/purchase-orders/${po.id}`}>
                        {po.poNumber}
                      </a>
                      <span className="tabular-nums">{formatMoney(po.subtotalCents)}</span>
                      {sel.length > 0 && (
                        <>
                          <span className="tabular-nums text-zinc-500">
                            + {formatMoney(totalCents)} = <span className="font-semibold text-zinc-800">{formatMoney(combined)}</span>
                          </span>
                          {min > 0 && (
                            <span className={combined >= min ? "text-xs text-green-700" : "text-xs text-amber-700"}>
                              {combined >= min
                                ? "✓ free freight"
                                : `${formatMoney(min - combined)} more for free freight`}
                            </span>
                          )}
                          <button
                            className="btn-secondary ml-auto text-xs"
                            disabled={busy}
                            onClick={() => addToPo(po, sel)}
                          >
                            Add selected to this order
                          </button>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            <div className={`overflow-x-auto ${collapsed.has(v) ? "hidden" : ""}`}>
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-zinc-500">
                  <tr>
                    <th className="w-8 px-4 py-2" />
                    <SortTh sortKey="name" activeKey={sortKey} dir={sortDir} onSort={sortBy} align="left" className="px-2 py-2">
                      Product
                    </SortTh>
                    <SortTh sortKey="onHand" activeKey={sortKey} dir={sortDir} onSort={sortBy} align="right" className="px-2 py-2 text-right">
                      On hand
                    </SortTh>
                    <SortTh sortKey="point" activeKey={sortKey} dir={sortDir} onSort={sortBy} align="right" className="px-2 py-2 text-right">
                      Reorder point
                    </SortTh>
                    <SortTh sortKey="keep" activeKey={sortKey} dir={sortDir} onSort={sortBy} align="right" className="px-2 py-2 text-right">
                      Keep in stock
                    </SortTh>
                    <SortTh sortKey="onOrder" activeKey={sortKey} dir={sortDir} onSort={sortBy} align="right" className="px-2 py-2 text-right">
                      On order
                    </SortTh>
                    <SortTh sortKey="cost" activeKey={sortKey} dir={sortDir} onSort={sortBy} align="right" className="px-2 py-2 text-right">
                      Cost
                    </SortTh>
                    <SortTh sortKey="order" activeKey={sortKey} dir={sortDir} onSort={sortBy} align="right" className="px-2 py-2 text-right">
                      Order
                    </SortTh>
                    <SortTh sortKey="total" activeKey={sortKey} dir={sortDir} onSort={sortBy} align="right" className="px-4 py-2 text-right">
                      Line total
                    </SortTh>
                  </tr>
                </thead>
                <tbody>
                  {sortRows(list).map((r) => (
                    <tr key={r.id} className={`border-t border-zinc-100 ${isLow(r) ? "bg-amber-50/60" : ""}`}>
                      <td className="px-4 py-2">
                        <input
                          type="checkbox"
                          checked={selected.has(r.id)}
                          onChange={() => toggle(r.id)}
                          aria-label={`Select ${r.name}`}
                        />
                      </td>
                      <td className="px-2 py-2">
                        <div className="font-medium">{r.name}</div>
                        <div className="text-xs text-zinc-500">{r.sku}</div>
                      </td>
                      <td className={`px-2 py-2 text-right tabular-nums ${r.onHand < 0 ? "text-red-600" : ""}`}>
                        {r.onHand}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <NumField
                          key={`p-${r.id}-${r.reorderPoint}`}
                          value={r.reorderPoint}
                          disabled={!canEdit}
                          onCommit={(n) => n !== r.reorderPoint && save(r.id, { reorderPoint: n })}
                        />
                      </td>
                      <td className="px-2 py-2 text-right">
                        <NumField
                          key={`q-${r.id}-${r.reorderQty}`}
                          value={r.reorderQty}
                          disabled={!canEdit}
                          placeholder={isTracked(r) ? String(suggestedQty(r)) : "—"}
                          onCommit={(n) => n !== r.reorderQty && save(r.id, { reorderQty: n })}
                        />
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums">
                        {r.onOrder > 0 ? (
                          <span className="rounded bg-sky-100 px-1.5 py-0.5 text-xs font-medium text-sky-800" title="Already on an open purchase order">
                            {r.onOrder}
                          </span>
                        ) : (
                          <span className="text-zinc-300">—</span>
                        )}
                      </td>
                      <td className="px-2 py-2 text-right tabular-nums text-zinc-500">{formatMoney(r.costCents)}</td>
                      <td className="px-2 py-2 text-right">
                        <NumField
                          key={`o-${r.id}-${effectiveQty(r)}`}
                          value={effectiveQty(r)}
                          onCommit={(n) => setQtyOverride((cur) => ({ ...cur, [r.id]: n }))}
                        />
                      </td>
                      <td className="px-4 py-2 text-right tabular-nums">
                        {formatMoney(effectiveQty(r) * r.costCents)}
                        {isLow(r) && (
                          <div className="mt-0.5 text-[10px] font-medium uppercase text-amber-700">Low</div>
                        )}
                        {isCovered(r) && (
                          <div className="mt-0.5 text-[10px] font-medium uppercase text-sky-700">In order</div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}

      {dialog && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
          onClick={() => !busy && setDialog(null)}
        >
          <div className="card w-full max-w-lg p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-1 text-base font-semibold">
              {dialog.vendor} already has {dialog.pos.length === 1 ? "an open order" : "open orders"}
            </h3>
            <p className="mb-3 text-sm text-zinc-500">
              Add the {dialog.rows.length} selected item{dialog.rows.length === 1 ? "" : "s"} (
              {formatMoney(dialog.rows.reduce((sum, r) => sum + effectiveQty(r) * r.costCents, 0))}) to one of
              these, or start a separate order — your call.
            </p>
            <div className="mb-3 space-y-2">
              {dialog.pos.map((po) => {
                const combined =
                  po.subtotalCents + dialog.rows.reduce((sum, r) => sum + effectiveQty(r) * r.costCents, 0);
                const min = freightMin(dialog.vendor);
                return (
                  <div key={po.id} className="flex items-center gap-3 rounded border border-zinc-200 p-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{po.poNumber}</div>
                      <div className="text-xs text-zinc-500">
                        {po.status} · {new Date(po.poDate).toLocaleDateString()} · {po._count.items} item
                        {po._count.items === 1 ? "" : "s"} · {formatMoney(po.subtotalCents)}
                      </div>
                      <div className="text-xs text-zinc-500">
                        With these: {formatMoney(combined)}
                        {min > 0 && (
                          <span className={combined >= min ? " text-green-700" : " text-amber-700"}>
                            {combined >= min ? " — free freight ✓" : ` — ${formatMoney(min - combined)} short of free freight`}
                          </span>
                        )}
                      </div>
                    </div>
                    <button className="btn-secondary text-sm" disabled={busy} onClick={() => addToPo(po, dialog.rows)}>
                      Add to this order
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="flex gap-2">
              <button
                className="btn-secondary flex-1"
                disabled={busy}
                onClick={() => {
                  const d = dialog;
                  setDialog(null);
                  createNewPo(d.vendor, d.rows);
                }}
              >
                Create a new order instead
              </button>
              <button className="btn-ghost flex-1" disabled={busy} onClick={() => setDialog(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Whole-number input that saves when you leave the field. */
function NumField({
  value,
  onCommit,
  disabled,
  placeholder,
}: {
  value: number;
  onCommit: (n: number) => void;
  disabled?: boolean;
  placeholder?: string;
}) {
  const [text, setText] = useState(value ? String(value) : "");
  return (
    <input
      className="input h-8 w-20 text-right"
      inputMode="numeric"
      disabled={disabled}
      placeholder={placeholder ?? "0"}
      value={text}
      onChange={(e) => setText(e.target.value.replace(/[^0-9]/g, ""))}
      onBlur={() => onCommit(text ? parseInt(text, 10) : 0)}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}
