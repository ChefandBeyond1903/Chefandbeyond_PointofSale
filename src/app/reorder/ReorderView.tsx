"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";

type Row = {
  id: string;
  name: string;
  sku: string;
  vendor: string;
  costCents: number;
  reorderPoint: number;
  reorderQty: number;
  onHand: number;
};

const PO_DRAFT_KEY = "cbpos.poDraft";
const NO_VENDOR = "(No vendor)";

/**
 * How many to order: enough to bring stock up to "keep in stock"
 * (keep 3, on hand -1 → order 4; at 0 → order 3). Without a keep-in-stock
 * number, just enough to get back above the reorder point.
 * (reorderQty holds the keep-in-stock number.)
 */
function suggestedQty(r: Row): number {
  if (r.reorderQty > 0) return Math.max(1, r.reorderQty - r.onHand);
  return Math.max(1, r.reorderPoint - r.onHand + 1);
}
/** Tracked once a keep-in-stock number (or a reorder point) is set; low when on-hand is at or below the point (0 = when it runs out). */
const isTracked = (r: Row) => r.reorderPoint > 0 || r.reorderQty > 0;
const isLow = (r: Row) => isTracked(r) && r.onHand <= r.reorderPoint;

export function ReorderView({ userId }: { userId: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [vendor, setVendor] = useState("");
  const [lowOnly, setLowOnly] = useState(true);
  const [q, setQ] = useState("");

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
      if (lowOnly && !isLow(r)) continue;
      if (term && !`${r.name} ${r.sku}`.toLowerCase().includes(term)) continue;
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

  function createPo(v: string, list: Row[]) {
    const low = list.filter(isLow);
    if (low.length === 0) return;
    try {
      if (
        localStorage.getItem(PO_DRAFT_KEY) &&
        !confirm("You have an unfinished purchase order draft. Replace it with this reorder?")
      ) {
        return;
      }
      const itemLines = low.map((r) => ({
        key: typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Math.random()),
        productId: r.id,
        productService: r.name,
        sku: r.sku,
        description: "",
        quantity: suggestedQty(r),
        rateCents: r.costCents,
        customerProject: "",
        klass: "",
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
          placeholder="Search name or SKU"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={lowOnly} onChange={(e) => setLowOnly(e.target.checked)} />
          Low stock only
        </label>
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
        const lowN = list.filter(isLow).length;
        return (
          <section key={v} className="card mb-4 overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 bg-zinc-50 px-4 py-2.5">
              <h2 className="font-semibold">{v}</h2>
              <span className="text-xs text-zinc-500">
                {list.length} product{list.length === 1 ? "" : "s"}
                {lowN ? ` · ${lowN} low` : ""}
              </span>
              <button
                className="btn-primary ml-auto text-sm"
                disabled={lowN === 0}
                onClick={() => createPo(v, list)}
                title={lowN === 0 ? "Nothing low for this vendor" : "Start a purchase order with the low items"}
              >
                Create purchase order{lowN ? ` (${lowN})` : ""}
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-zinc-500">
                  <tr>
                    <th className="px-4 py-2">Product</th>
                    <th className="px-2 py-2 text-right">On hand</th>
                    <th className="px-2 py-2 text-right">Reorder point</th>
                    <th className="px-2 py-2 text-right">Keep in stock</th>
                    <th className="px-2 py-2 text-right">Cost</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {list.map((r) => (
                    <tr key={r.id} className={`border-t border-zinc-100 ${isLow(r) ? "bg-amber-50/60" : ""}`}>
                      <td className="px-4 py-2">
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
                      <td className="px-2 py-2 text-right tabular-nums text-zinc-500">{formatMoney(r.costCents)}</td>
                      <td className="px-4 py-2 text-right">
                        {isLow(r) ? (
                          <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
                            Reorder {suggestedQty(r)}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        );
      })}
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
