"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { MoneyInput } from "@/components/MoneyInput";
import { matchesSearch } from "@/lib/search";
import { modelFromSku } from "@/lib/modelNumber";

type Candidate = { id: string; name: string; sku: string; modelNumber?: string; priceCents: number; active: boolean };
type Row = {
  id: string;
  priceCents: number;
  addon: { id: string; name: string; sku: string; modelNumber: string; priceCents: number };
};

/** "Sell with this" — add-ons offered whenever this product is sold, each at a special price. */
export function ProductAddonsEditor({ productId, products }: { productId?: string; products: Candidate[] }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<Candidate | null>(null);
  const [price, setPrice] = useState(0);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!productId) return;
    try {
      setRows((await api<{ addons: Row[] }>(`/api/products/${productId}/addons`)).addons);
    } catch {
      /* shown empty */
    }
  }, [productId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const hits = useMemo(() => {
    const s = q.trim();
    if (!s || picked) return [];
    const have = new Set(rows.map((r) => r.addon.id));
    return products
      .filter((p) => p.active && p.id !== productId && !have.has(p.id))
      .filter((p) => matchesSearch(s, [p.name, p.sku, p.modelNumber ?? "", modelFromSku(p.sku)]))
      .slice(0, 6);
  }, [q, picked, products, rows, productId]);

  async function save(addonId: string, priceCents: number) {
    if (!productId) return;
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ addons: Row[] }>(`/api/products/${productId}/addons`, {
        method: "POST",
        body: JSON.stringify({ addonId, priceCents }),
      });
      setRows(r.addons);
      setPicked(null);
      setQ("");
      setPrice(0);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not save the add-on");
    } finally {
      setBusy(false);
    }
  }

  async function remove(addonId: string) {
    if (!productId) return;
    try {
      const r = await api<{ addons: Row[] }>(`/api/products/${productId}/addons?addonId=${addonId}`, { method: "DELETE" });
      setRows(r.addons);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not remove it");
    }
  }

  return (
    <div className="col-span-2 rounded-lg border border-zinc-200 p-3">
      <label className="label">Sell with this (add-ons)</label>
      <p className="mb-2 text-[11px] text-zinc-400">
        When this item is added to a sale or invoice, you&rsquo;re asked whether to also add these, at the special price.
      </p>
      {!productId ? (
        <p className="text-xs text-zinc-500">Save the product first, then come back to add add-ons.</p>
      ) : (
        <>
          {rows.length > 0 && (
            <ul className="mb-2 divide-y divide-zinc-100 rounded border border-zinc-100">
              {rows.map((r) => (
                <li key={r.id} className="flex items-center gap-2 px-2 py-1.5 text-sm">
                  <span className="min-w-0 flex-1 truncate">
                    {r.addon.name}
                    <span className="ml-1 text-xs text-zinc-400">{r.addon.modelNumber || modelFromSku(r.addon.sku)}</span>
                  </span>
                  <span className="text-xs text-zinc-400 line-through">{formatMoney(r.addon.priceCents)}</span>
                  <div className="w-24">
                    <MoneyInput cents={r.priceCents} onCentsChange={() => {}} onCommit={(c) => save(r.addon.id, c)} />
                  </div>
                  <button type="button" onClick={() => remove(r.addon.id)} className="text-zinc-400 hover:text-red-600" aria-label="Remove add-on">
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
          {picked ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-0 flex-1 truncate font-medium">{picked.name}</span>
              <span className="text-xs text-zinc-400">regular {formatMoney(picked.priceCents)}</span>
              <div className="w-24">
                <MoneyInput cents={price} onCentsChange={setPrice} />
              </div>
              <button type="button" className="btn-primary h-8 text-xs" disabled={busy} onClick={() => save(picked.id, price)}>
                Add
              </button>
              <button type="button" className="text-xs text-zinc-500" onClick={() => setPicked(null)}>
                Cancel
              </button>
            </div>
          ) : (
            <div className="relative">
              <input
                className="input"
                placeholder="Search a product to add (e.g. gas hose)…"
                value={q}
                onChange={(e) => setQ(e.target.value)}
              />
              {hits.length > 0 && (
                <ul className="absolute z-10 mt-1 max-h-56 w-full overflow-y-auto rounded-lg border border-zinc-200 bg-white shadow-lg">
                  {hits.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-zinc-50"
                        onClick={() => {
                          setPicked(p);
                          setPrice(p.priceCents);
                        }}
                      >
                        <span className="min-w-0 flex-1 truncate">{p.name}</span>
                        <span className="text-xs text-zinc-400">{formatMoney(p.priceCents)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
      {err && <p className="mt-2 rounded bg-red-50 px-2 py-1 text-xs text-red-700">{err}</p>}
    </div>
  );
}
