"use client";

import { modelFromSku } from "@/lib/modelNumber";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { usePaged } from "@/lib/usePaged";
import { useSort } from "@/lib/useSort";
import { SortTh } from "@/components/SortTh";
import { Pager } from "@/components/Pager";
import type { InventoryRow, InventorySnapshot } from "@/lib/types";

const modelOf = (r: { sku: string; modelNumber?: string }) => r.modelNumber || modelFromSku(r.sku);

export function InventoryView() {
  const [data, setData] = useState<InventorySnapshot | null>(null);
  const [q, setQ] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (q.trim()) qs.set("q", q.trim());
      if (showInactive) qs.set("all", "1");
      const res = await api<InventorySnapshot>(`/api/inventory?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load inventory");
    } finally {
      setLoading(false);
    }
  }, [q, showInactive]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  const canEditStore = useCallback(
    (storeId: string) =>
      !!data?.canAdjust && (data.editableStoreId === null || data.editableStoreId === storeId),
    [data],
  );

  // Count dialog: − / + buttons (or type) set the new on-hand, then Save.
  const [counting, setCounting] = useState<{
    productId: string;
    storeId: string;
    name: string;
    storeName: string;
    cur: number;
    qty: number;
  } | null>(null);
  const [savingCount, setSavingCount] = useState(false);

  function adjust(productId: string, storeId: string, name: string, storeName: string, cur: number) {
    setError(null);
    setCounting({ productId, storeId, name, storeName, cur, qty: cur });
  }

  async function saveCount() {
    if (!counting) return;
    setSavingCount(true);
    setError(null);
    try {
      await api("/api/inventory", {
        method: "POST",
        body: JSON.stringify({ productId: counting.productId, storeId: counting.storeId, quantity: counting.qty }),
      });
      setCounting(null);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not adjust");
    } finally {
      setSavingCount(false);
    }
  }

  const stores = useMemo(() => data?.stores ?? [], [data]);

  // In-stock first, then name. (Out-of-stock = tracked with total <= 0.)
  const rows = useMemo(() => {
    const rank = (r: { trackStock: boolean; total: number }) =>
      r.trackStock && r.total <= 0 ? 1 : 0;
    return [...(data?.rows ?? [])].sort(
      (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
    );
  }, [data]);

  // "store:<id>" sorts that store's on-hand; everything else is a plain column.
  const { sorted, sortKey, sortDir, sortBy } = useSort<InventoryRow, string>(rows, (r, key) => {
    if (key === "name") return r.name;
    if (key === "model") return modelOf(r);
    if (key === "vendor") return r.vendor;
    if (key === "total") return r.total;
    if (key.startsWith("store:")) return r.byStore[key.slice(6)] ?? 0;
    return "";
  });
  const pg = usePaged(sorted);

  return (
    <div className="w-full flex-1 p-4">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Inventory</h1>
        <div className="relative w-full max-w-xs">
          <input
            className="input w-full pr-9"
            placeholder="Search model #…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          {q && (
            <button
              type="button"
              aria-label="Clear search"
              title="Clear search"
              onClick={() => setQ("")}
              className="absolute right-1.5 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full text-lg leading-none text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700"
            >
              ×
            </button>
          )}
        </div>
        <label className="flex items-center gap-1.5 text-sm text-zinc-500">
          <input
            type="checkbox"
            checked={showInactive}
            onChange={(e) => setShowInactive(e.target.checked)}
          />
          Include archived
        </label>
        {data?.canAdjust && (
          <span className="text-xs text-zinc-400">
            {data.editableStoreId === null
              ? "Click any quantity to set it."
              : "Click your store's quantity to set it."}
          </span>
        )}
      </div>

      {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <Pager {...pg} className="mb-2 justify-end" />

      {/* Mobile: stacked cards (the wide table doesn't fit a phone). */}
      <div className="space-y-2 sm:hidden">
        {loading ? (
          <p className="text-sm text-zinc-400">Loading…</p>
        ) : pg.total === 0 ? (
          <p className="text-sm text-zinc-400">No products.</p>
        ) : (
          pg.pageItems.map((r) => (
            <div
              key={r.productId}
              className={`card p-3 text-sm ${r.active ? "" : "opacity-50"}`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-all font-semibold">{modelOf(r)}</p>
                  <p className="text-sm">
                    {r.name}
                    {!r.trackStock && (
                      <span className="ml-1 text-xs text-zinc-400">(not tracked)</span>
                    )}
                  </p>
                  {r.vendor ? <p className="text-xs text-zinc-400">{r.vendor}</p> : null}
                </div>
                <div className="shrink-0 text-right">
                  <p className="text-[10px] uppercase tracking-wide text-zinc-400">Total</p>
                  <p className="font-semibold tabular-nums">{r.total}</p>
                </div>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {stores.map((s) => {
                  const qty = r.byStore[s.id] ?? 0;
                  const label = s.name.replace(/^Chef and Beyond - /, "");
                  const cls = `rounded-md border px-2 py-1 text-xs tabular-nums ${
                    qty < 0 ? "border-red-200 text-red-500" : "border-zinc-200 text-zinc-600"
                  }`;
                  return canEditStore(s.id) ? (
                    <button
                      key={s.id}
                      onClick={() => adjust(r.productId, s.id, r.name, s.name, qty)}
                      className={`${cls} hover:bg-zinc-50`}
                    >
                      {label}: {qty}
                    </button>
                  ) : (
                    <span key={s.id} className={cls}>
                      {label}: {qty}
                    </span>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Desktop / tablet: full table. */}
      <div className="card hidden overflow-x-auto sm:block">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
            <tr>
              <SortTh sortKey="model" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Model #
              </SortTh>
              <SortTh sortKey="name" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Description
              </SortTh>
              <SortTh sortKey="vendor" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Vendor
              </SortTh>
              {stores.map((s) => (
                <SortTh
                  key={s.id}
                  sortKey={`store:${s.id}`}
                  activeKey={sortKey}
                  dir={sortDir}
                  onSort={sortBy}
                  align="right"
                  className="px-4 py-2.5 text-right"
                >
                  {s.name.replace(/^Chef and Beyond - /, "")}
                  {!s.active ? " (inactive)" : ""}
                </SortTh>
              ))}
              <SortTh
                sortKey="total"
                activeKey={sortKey}
                dir={sortDir}
                onSort={sortBy}
                align="right"
                className="px-4 py-2.5 text-right"
              >
                Total
              </SortTh>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {loading ? (
              <tr>
                <td colSpan={4 + stores.length} className="px-4 py-8 text-center text-zinc-400">
                  Loading…
                </td>
              </tr>
            ) : pg.total === 0 ? (
              <tr>
                <td colSpan={4 + stores.length} className="px-4 py-8 text-center text-zinc-400">
                  No products.
                </td>
              </tr>
            ) : (
              pg.pageItems.map((r) => (
                <tr key={r.productId} className={r.active ? "" : "opacity-50"}>
                  <td className="px-4 py-2.5 font-semibold">{modelOf(r)}</td>
                  <td className="px-4 py-2.5">
                    {r.name}
                    {!r.trackStock && (
                      <span className="ml-2 text-xs text-zinc-400">(not tracked)</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-zinc-500">{r.vendor || "—"}</td>
                  {stores.map((s) => {
                    const qty = r.byStore[s.id] ?? 0;
                    const editable = canEditStore(s.id);
                    return (
                      <td key={s.id} className="px-4 py-2.5 text-right">
                        {editable ? (
                          <button
                            onClick={() => adjust(r.productId, s.id, r.name, s.name, qty)}
                            className={`rounded px-1.5 py-0.5 tabular-nums hover:bg-zinc-100 ${
                              qty < 0 ? "text-red-500" : ""
                            }`}
                          >
                            {qty}
                          </button>
                        ) : (
                          <span className={`tabular-nums ${qty < 0 ? "text-red-500" : ""}`}>
                            {qty}
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{r.total}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      {counting && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
          onClick={() => !savingCount && setCounting(null)}
        >
          <div className="card w-full max-w-sm p-5" onClick={(e) => e.stopPropagation()}>
            <p className="text-xs uppercase tracking-wide text-zinc-400">{counting.storeName}</p>
            <h2 className="mb-1 text-base font-semibold">{counting.name}</h2>
            <p className="mb-4 text-sm text-zinc-500">Currently {counting.cur}</p>
            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                aria-label="Subtract one"
                onClick={() => setCounting((c) => c && { ...c, qty: c.qty - 1 })}
                className="btn-secondary h-14 w-14 text-3xl leading-none"
              >
                −
              </button>
              <input
                className="input h-14 w-28 text-center text-2xl font-semibold tabular-nums"
                inputMode="numeric"
                value={counting.qty}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => {
                  const n = parseInt(e.target.value.replace(/[^0-9-]/g, ""), 10);
                  setCounting((c) => c && { ...c, qty: Number.isFinite(n) ? n : 0 });
                }}
              />
              <button
                type="button"
                aria-label="Add one"
                onClick={() => setCounting((c) => c && { ...c, qty: c.qty + 1 })}
                className="btn-secondary h-14 w-14 text-3xl leading-none"
              >
                +
              </button>
            </div>
            <div className="mt-3 flex justify-center gap-2">
              {[5, 10].map((n) => (
                <span key={n} className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setCounting((c) => c && { ...c, qty: c.qty - n })}
                    className="btn-ghost px-2 py-0.5 text-xs"
                  >
                    −{n}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCounting((c) => c && { ...c, qty: c.qty + n })}
                    className="btn-ghost px-2 py-0.5 text-xs"
                  >
                    +{n}
                  </button>
                </span>
              ))}
            </div>
            {counting.qty !== counting.cur && (
              <p className="mt-3 text-center text-xs text-zinc-500">
                {counting.qty - counting.cur > 0 ? "+" : "−"}
                {Math.abs(counting.qty - counting.cur)} from current
              </p>
            )}
            <div className="mt-4 flex gap-2">
              <button onClick={() => setCounting(null)} disabled={savingCount} className="btn-secondary flex-1">
                Cancel
              </button>
              <button onClick={saveCount} disabled={savingCount} className="btn-primary flex-1">
                {savingCount ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
