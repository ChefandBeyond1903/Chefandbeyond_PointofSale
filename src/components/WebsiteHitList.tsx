"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { formatMoney } from "@/lib/money";

type Hit = { slug: string; sku: string; name: string; priceCents: number };

/**
 * chefandbeyond.com matches listed inside a product dropdown, for items the POS
 * doesn't carry yet. Picking one hands back its SKU so the caller can open
 * WebsiteAddModal, which asks for the cost and adds it.
 */
export function WebsiteHitList({ query, onPick }: { query: string; onPick: (sku: string) => void }) {
  const q = query.trim();
  // Results are tagged with the text they answer, so stale ones never show.
  const [result, setResult] = useState<{ q: string; hits: Hit[]; failed: boolean } | null>(null);

  useEffect(() => {
    if (q.length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      try {
        const r = await api<{ hits: Hit[] }>(`/api/website-catalog?q=${encodeURIComponent(q)}`, {
          signal: ctl.signal,
        });
        setResult({ q, hits: r.hits, failed: false });
      } catch {
        if (!ctl.signal.aborted) setResult({ q, hits: [], failed: true });
      }
    }, 450);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [q]);

  if (q.length < 2) return null;
  const current = result?.q === q ? result : null;
  const note = !current
    ? "Searching chefandbeyond.com…"
    : current.failed
      ? "Couldn't search chefandbeyond.com — try again."
      : current.hits.length === 0
        ? "Nothing more on chefandbeyond.com."
        : null;

  return (
    <div className="border-t border-zinc-100 bg-indigo-50/40">
      <p className="px-3 pt-1.5 text-[11px] font-semibold uppercase tracking-wide text-indigo-700">
        {note ?? "From chefandbeyond.com — tap to add"}
      </p>
      {current?.hits.map((h) => (
        <button
          key={h.slug}
          type="button"
          // mousedown, not click: some pickers close as soon as the input blurs.
          onMouseDown={(e) => {
            e.preventDefault();
            onPick(h.sku);
          }}
          className="block w-full px-3 py-1.5 text-left hover:bg-indigo-50"
        >
          <span className="font-medium">{h.name}</span>
          <span className="ml-2 text-xs text-zinc-400">
            {h.sku} · {formatMoney(h.priceCents)}
          </span>
        </button>
      ))}
    </div>
  );
}
