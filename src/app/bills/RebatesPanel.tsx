"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { MoneyInput } from "@/components/MoneyInput";
import type { DateRange } from "@/lib/dateRange";
import type { Store, VendorRebate } from "@/lib/types";

function todayInput() {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 10);
}

// Received dates are whole calendar days — read them in UTC so a date picked as
// 9/1 doesn't display as 8/31 west of UTC.
const fmtDate = (s: string) => new Date(s).toLocaleDateString(undefined, { timeZone: "UTC" });

type VendorOption = { name: string; strataBuyingGroup?: boolean; usaFedBuyingGroup?: boolean };

/**
 * Record money a vendor paid back to us (a rebate). It's income: it shows on the
 * Profit & Loss under "Vendor rebates" and adds to net profit.
 */
export function RebatesPanel({
  isAdmin,
  storeId = "",
  dateRange = null,
}: {
  isAdmin: boolean;
  // The store selected in the Bills store filter ("" = all stores).
  storeId?: string;
  // The date range picked in the Bills header (null = no filter).
  dateRange?: DateRange | null;
}) {
  const [rows, setRows] = useState<VendorRebate[]>([]);
  const [vendors, setVendors] = useState<VendorOption[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState(() => ({
    source: "VENDOR" as "VENDOR" | "STRATA" | "USAFED",
    vendor: "",
    amountCents: 0,
    receivedDate: todayInput(),
    memo: "",
    storeId: "",
  }));

  const load = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (storeId) params.set("storeId", storeId);
      if (dateRange) {
        params.set("from", dateRange.from.toISOString());
        params.set("to", dateRange.to.toISOString());
      }
      const qs = params.toString() ? `?${params.toString()}` : "";
      const r = await api<{ rebates: VendorRebate[] }>(`/api/rebates${qs}`);
      setRows(r.rebates);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load rebates");
    }
  }, [storeId, dateRange]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    api<{ vendors: VendorOption[] }>("/api/vendors")
      .then((r) => setVendors(r.vendors))
      .catch(() => {});
    if (isAdmin) {
      api<{ stores: Store[] }>("/api/stores?all=1")
        .then((r) => setStores(r.stores))
        .catch(() => {});
    }
  }, [isAdmin]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (form.source === "VENDOR" && !form.vendor.trim()) {
      setError("Choose or type the vendor");
      return;
    }
    if (form.amountCents <= 0) {
      setError("Enter the rebate amount");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api("/api/rebates", {
        method: "POST",
        body: JSON.stringify({
          source: form.source,
          vendor: form.source === "VENDOR" ? form.vendor.trim() : "",
          amountCents: form.amountCents,
          receivedDate: form.receivedDate,
          memo: form.memo.trim(),
          ...(isAdmin && form.storeId ? { storeId: form.storeId } : {}),
        }),
      });
      setForm({ source: "VENDOR", vendor: "", amountCents: 0, receivedDate: todayInput(), memo: "", storeId: "" });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save the rebate");
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Delete this rebate? It will come off the Profit & Loss.")) return;
    try {
      await api(`/api/rebates/${id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete the rebate");
    }
  }

  const total = rows.reduce((s, r) => s + r.amountCents, 0);

  // A vendor that belongs to a buying group has its rebates listed under the group.
  const typed = form.source === "VENDOR" ? vendors.find((v) => v.name.toLowerCase() === form.vendor.trim().toLowerCase()) : undefined;
  const groupHint =
    typed?.strataBuyingGroup && typed.usaFedBuyingGroup
      ? `${typed.name} is in both buying groups — choose which group paid this rebate.`
      : typed?.strataBuyingGroup
        ? `${typed.name} belongs to the Strata buying group — this will be recorded under Strata buying group.`
        : typed?.usaFedBuyingGroup
          ? `${typed.name} belongs to the USA-FED buying group — this will be recorded under USA-FED buying group.`
          : null;

  return (
    <div className="mt-10">
      <datalist id="rebate-vendor-options">
        {vendors.map((v) => (
          <option key={v.name} value={v.name} />
        ))}
      </datalist>
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <h2 className="text-lg font-semibold">Vendor rebates</h2>
        <span className="text-sm text-zinc-400">
          {rows.length} shown · {formatMoney(total)} total
        </span>
      </div>
      <p className="mb-3 text-xs text-zinc-400">
        Money a vendor paid back to you (volume rebates, buying-group payouts…). It counts as income
        on the Profit &amp; Loss under Reports.
      </p>

      {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      <form onSubmit={submit} className="card mb-4 grid gap-3 p-4 sm:grid-cols-6">
        <div className="sm:col-span-2">
          <label className="label">Received from</label>
          <select
            className="input"
            value={form.source}
            onChange={(e) => setForm({ ...form, source: e.target.value as typeof form.source })}
          >
            <option value="VENDOR">A vendor, directly</option>
            <option value="STRATA">Strata buying group</option>
            <option value="USAFED">USA-FED buying group</option>
          </select>
          {form.source === "VENDOR" && (
            <input
              className="input mt-2"
              list="rebate-vendor-options"
              placeholder="Type or pick the vendor"
              value={form.vendor}
              onChange={(e) => setForm({ ...form, vendor: e.target.value })}
            />
          )}
          {groupHint && <p className="mt-1 text-xs text-amber-700">{groupHint}</p>}
        </div>
        <div>
          <label className="label">Amount received</label>
          <MoneyInput cents={form.amountCents} onCentsChange={(c) => setForm({ ...form, amountCents: c })} />
        </div>
        <div>
          <label className="label">Date received</label>
          <input
            type="date"
            className="input"
            value={form.receivedDate}
            onChange={(e) => setForm({ ...form, receivedDate: e.target.value })}
          />
        </div>
        <div className={isAdmin ? "" : "sm:col-span-2"}>
          <label className="label">Memo (optional)</label>
          <input
            className="input"
            placeholder="e.g. Check #1042, Q3 rebate"
            value={form.memo}
            onChange={(e) => setForm({ ...form, memo: e.target.value })}
          />
        </div>
        {isAdmin && (
          <div>
            <label className="label">Store</label>
            <select
              className="input"
              value={form.storeId}
              onChange={(e) => setForm({ ...form, storeId: e.target.value })}
            >
              <option value="">Company-wide</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="flex items-end sm:col-span-6">
          <button className="btn-primary whitespace-nowrap" disabled={busy}>
            {busy ? "Saving…" : "Add rebate"}
          </button>
        </div>
      </form>

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[620px] text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
            <tr>
              <th className="px-3 py-2">Date</th>
              <th className="px-3 py-2">Vendor</th>
              <th className="px-3 py-2">Memo</th>
              {isAdmin && <th className="px-3 py-2">Store</th>}
              <th className="px-3 py-2 text-right">Amount</th>
              <th className="px-3 py-2" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={isAdmin ? 6 : 5} className="px-3 py-6 text-center text-zinc-400">
                  No vendor rebates recorded for this period.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr key={r.id} className="border-t border-zinc-100">
                  <td className="px-3 py-2 whitespace-nowrap">{fmtDate(r.receivedDate)}</td>
                  <td className="px-3 py-2 font-medium">
                    {r.vendor}
                    {r.source !== "VENDOR" && (
                      <span className="ml-2 rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-normal uppercase tracking-wide text-zinc-500">
                        Buying group
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-zinc-500">{r.memo}</td>
                  {isAdmin && <td className="px-3 py-2 text-zinc-500">{r.store?.name ?? "Company-wide"}</td>}
                  <td className="px-3 py-2 text-right font-medium tabular-nums text-green-700">
                    {formatMoney(r.amountCents)}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => remove(r.id)} className="text-xs text-red-600 hover:underline">
                      Delete
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
