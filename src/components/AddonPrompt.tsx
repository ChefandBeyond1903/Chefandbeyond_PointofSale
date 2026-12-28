"use client";

import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import type { Product } from "@/lib/types";

export type AddonOffer = { productId: string; priceCents: number; product: Product };

/** Every "sell this with that" pairing, loaded once: equipment productId → its add-on offers. */
export function useProductAddons(): Map<string, AddonOffer[]> {
  const [map, setMap] = useState<Map<string, AddonOffer[]>>(new Map());
  useEffect(() => {
    let alive = true;
    api<{ addons: AddonOffer[] }>("/api/product-addons")
      .then((r) => {
        if (!alive) return;
        const m = new Map<string, AddonOffer[]>();
        for (const a of r.addons) m.set(a.productId, [...(m.get(a.productId) ?? []), a]);
        setMap(m);
      })
      .catch(() => {
        /* add-on offers are optional — selling works without them */
      });
    return () => {
      alive = false;
    };
  }, []);
  return map;
}

/** "Also sell the gas hose?" — one checkbox per suggested add-on, Yes adds the checked ones. */
export function AddonPrompt({
  equipmentName,
  offers,
  onConfirm,
  onSkip,
}: {
  equipmentName: string;
  offers: AddonOffer[];
  onConfirm: (picked: AddonOffer[]) => void;
  onSkip: () => void;
}) {
  const [checked, setChecked] = useState<Set<string>>(() => new Set(offers.map((o) => o.product.id)));
  const toggle = (id: string) =>
    setChecked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const picked = offers.filter((o) => checked.has(o.product.id));

  return (
    <div className="fixed inset-0 z-[80] grid place-items-center bg-black/40 p-4">
      <div className="card w-full max-w-md p-5">
        <h2 className="text-lg font-semibold">Also sell with {equipmentName}?</h2>
        <p className="mt-1 text-sm text-zinc-500">Suggested add-on{offers.length > 1 ? "s" : ""} at a special price:</p>
        <ul className="mt-3 divide-y divide-zinc-100 rounded-lg border border-zinc-200">
          {offers.map((o) => {
            const save = o.product.priceCents - o.priceCents;
            return (
              <li key={o.product.id}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5">
                  <input
                    type="checkbox"
                    className="h-4 w-4"
                    checked={checked.has(o.product.id)}
                    onChange={() => toggle(o.product.id)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{o.product.name}</span>
                    {o.product.modelNumber && <span className="text-xs text-zinc-500">{o.product.modelNumber}</span>}
                  </span>
                  <span className="text-right">
                    <span className="block text-sm font-semibold text-emerald-700">{formatMoney(o.priceCents)}</span>
                    {save > 0 && (
                      <span className="text-xs text-zinc-400 line-through">{formatMoney(o.product.priceCents)}</span>
                    )}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
        <div className="mt-4 flex gap-2">
          <button className="btn-secondary flex-1" onClick={onSkip}>
            No
          </button>
          <button className="btn-primary flex-1" disabled={picked.length === 0} onClick={() => onConfirm(picked)}>
            Yes, add{picked.length > 1 ? ` ${picked.length} items` : ""}
          </button>
        </div>
      </div>
    </div>
  );
}
