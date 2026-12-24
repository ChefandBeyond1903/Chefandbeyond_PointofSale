"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { MoneyInput } from "@/components/MoneyInput";
import type { Product } from "@/lib/types";

type Hit = { slug: string; sku: string; name: string; priceCents: number };

/**
 * "Not in your POS yet" results from chefandbeyond.com for a search string.
 * Tapping Add asks for the cost (and lets the price be adjusted), then saves
 * just that one product to the POS catalog.
 */
export function WebsiteCatalogResults({
  query,
  onAdded,
}: {
  query: string;
  onAdded: (product: Product) => void;
}) {
  const [hits, setHits] = useState<Hit[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState<Hit | null>(null);
  const [costCents, setCostCents] = useState(0);
  const [priceCents, setPriceCents] = useState(0);
  const [adding, setAdding] = useState(false);

  const q = query.trim();

  useEffect(() => {
    if (q.length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      setError("");
      try {
        const r = await api<{ hits: Hit[] }>(`/api/website-catalog?q=${encodeURIComponent(q)}`, {
          signal: ctl.signal,
        });
        setHits(r.hits);
      } catch (err) {
        if (ctl.signal.aborted) return;
        setHits([]);
        setError(err instanceof ApiError ? err.message : "Couldn't search the website");
      } finally {
        if (!ctl.signal.aborted) setLoading(false);
      }
    }, 450);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q]);

  function startAdd(h: Hit) {
    setPending(h);
    setCostCents(0);
    setPriceCents(h.priceCents);
    setError("");
  }

  async function confirmAdd() {
    if (!pending) return;
    setAdding(true);
    setError("");
    try {
      const r = await api<{ product: Product }>("/api/website-catalog", {
        method: "POST",
        body: JSON.stringify({ slug: pending.slug, costCents, priceCents }),
      });
      setPending(null);
      setHits((cur) => cur.filter((h) => h.slug !== pending.slug));
      onAdded(r.product);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add that product");
    } finally {
      setAdding(false);
    }
  }

  if (q.length < 2 || (!loading && hits.length === 0 && !error)) return null;

  return (
    <div className="mt-1 rounded-lg border border-indigo-200 bg-indigo-50/50 p-3">
      <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-indigo-700">
        From chefandbeyond.com — not in your POS yet
      </p>
      {loading && hits.length === 0 && <p className="text-sm text-zinc-500">Searching the website…</p>}
      {error && <p className="mb-1 text-sm text-red-600">{error}</p>}
      <ul className="divide-y divide-indigo-100">
        {hits.map((h) => (
          <li key={h.slug} className="py-2">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <p className="line-clamp-2 break-words text-sm font-medium">{h.name}</p>
                <p className="break-all text-xs text-zinc-400">{h.sku}</p>
              </div>
              <span className="shrink-0 text-sm font-semibold text-indigo-600">
                {formatMoney(h.priceCents)}
              </span>
              {pending?.slug !== h.slug && (
                <button
                  type="button"
                  onClick={() => startAdd(h)}
                  disabled={adding}
                  className="btn-primary h-8 shrink-0 text-xs"
                >
                  Add
                </button>
              )}
            </div>
            {pending?.slug === h.slug && (
              <div className="mt-2 flex flex-wrap items-end gap-3 rounded-md bg-white p-2 ring-1 ring-indigo-100">
                <label className="text-xs text-zinc-600">
                  Your cost
                  <MoneyInput
                    className="input mt-0.5 h-9 w-28"
                    cents={costCents}
                    onCentsChange={setCostCents}
                    autoFocus
                  />
                </label>
                <label className="text-xs text-zinc-600">
                  Price
                  <MoneyInput
                    className="input mt-0.5 h-9 w-28"
                    cents={priceCents}
                    onCentsChange={setPriceCents}
                  />
                </label>
                <button
                  type="button"
                  onClick={confirmAdd}
                  disabled={adding || costCents <= 0 || priceCents <= 0}
                  className="btn-primary h-9 text-xs"
                >
                  {adding ? "Adding…" : "Add to POS"}
                </button>
                <button
                  type="button"
                  onClick={() => setPending(null)}
                  disabled={adding}
                  className="btn-ghost h-9 text-xs"
                >
                  Cancel
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
