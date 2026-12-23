"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { DateRangePicker } from "@/components/DateRangePicker";
import { resolvePreset, type DateRange } from "@/lib/dateRange";

type Row = {
  consignorId: string;
  consignor: string;
  agreements: number;
  qtySold: number;
  salesCents: number;
  commissionCents: number;
  consignorShareCents: number;
  balanceOwedCents: number;
  paidAllTimeCents: number;
  onHandUnits: number;
  onHandAskingCents: number;
};
type Report = {
  totals: {
    qtySold: number;
    salesCents: number;
    commissionCents: number;
    consignorShareCents: number;
    balanceOwedCents: number;
    onHandUnits: number;
    onHandAskingCents: number;
  };
  rows: Row[];
  onHandItems: {
    agreementNumber: number;
    consignor: string;
    modelNumber: string;
    description: string;
    quantity: number;
    askingCents: number;
    daysListed: number;
  }[];
  stores: { id: string; name: string }[];
};

export function ConsignmentReport({ isAdmin }: { isAdmin: boolean }) {
  const [range, setRange] = useState<DateRange>(() => resolvePreset("this_month"));
  const [storeId, setStoreId] = useState("");
  const [data, setData] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (from: Date, to: Date, store: string) => {
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() });
    if (store) qs.set("storeId", store);
    try {
      setData(await api<Report>(`/api/reports/consignment?${qs.toString()}`));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load report");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(range.from, range.to, storeId);
  }, [load, range, storeId]);

  const t = data?.totals;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {isAdmin && data && (
          <select className="input h-8 w-auto min-w-56" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
            <option value="">All stores (combined)</option>
            {data.stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        <DateRangePicker defaultPreset="this_month" onChange={(r) => setRange(r)} />
      </div>
      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading || !data || !t ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            {[
              ["Consignment sales", formatMoney(t.salesCents), `${t.qtySold} sold`],
              ["Our commission", formatMoney(t.commissionCents), ""],
              ["Consignors' share", formatMoney(t.consignorShareCents), "for this period"],
              ["Balance owed (all time)", formatMoney(t.balanceOwedCents), "after payments made"],
              ["Consigned stock", `${t.onHandUnits} pcs`, `${formatMoney(t.onHandAskingCents)} asking`],
            ].map(([label, value, sub]) => (
              <div key={label} className="card p-3">
                <div className="text-xs uppercase text-zinc-500">{label}</div>
                <div className="text-lg font-semibold">{value}</div>
                {sub && <div className="text-xs text-zinc-400">{sub}</div>}
              </div>
            ))}
          </div>

          <div className="card overflow-x-auto">
            <div className="border-b border-zinc-100 px-4 py-3 font-semibold">By consignor</div>
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="px-4 py-2">Consignor</th>
                  <th className="px-4 py-2 text-right">Sold</th>
                  <th className="px-4 py-2 text-right">Sales</th>
                  <th className="px-4 py-2 text-right">Our commission</th>
                  <th className="px-4 py-2 text-right">Consignor share</th>
                  <th className="px-4 py-2 text-right">Paid (all time)</th>
                  <th className="px-4 py-2 text-right">Balance owed</th>
                  <th className="px-4 py-2 text-right">On hand</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {data.rows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-6 text-center text-zinc-400">
                      No consignments yet
                    </td>
                  </tr>
                ) : (
                  data.rows.map((r) => (
                    <tr key={r.consignorId}>
                      <td className="px-4 py-2 font-medium">{r.consignor}</td>
                      <td className="px-4 py-2 text-right">{r.qtySold}</td>
                      <td className="px-4 py-2 text-right">{formatMoney(r.salesCents)}</td>
                      <td className="px-4 py-2 text-right">{formatMoney(r.commissionCents)}</td>
                      <td className="px-4 py-2 text-right">{formatMoney(r.consignorShareCents)}</td>
                      <td className="px-4 py-2 text-right">{formatMoney(r.paidAllTimeCents)}</td>
                      <td className="px-4 py-2 text-right font-medium text-emerald-700">{formatMoney(r.balanceOwedCents)}</td>
                      <td className="px-4 py-2 text-right">{r.onHandUnits}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="card overflow-x-auto">
            <div className="border-b border-zinc-100 px-4 py-3 font-semibold">Consigned stock on hand</div>
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="px-4 py-2">Agreement</th>
                  <th className="px-4 py-2">Consignor</th>
                  <th className="px-4 py-2">Model #</th>
                  <th className="px-4 py-2">Description</th>
                  <th className="px-4 py-2 text-right">Qty</th>
                  <th className="px-4 py-2 text-right">Asking</th>
                  <th className="px-4 py-2 text-right">Days listed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {data.onHandItems.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-6 text-center text-zinc-400">
                      No consigned stock on hand
                    </td>
                  </tr>
                ) : (
                  data.onHandItems.map((i, k) => (
                    <tr key={k}>
                      <td className="px-4 py-2">CON-{i.agreementNumber}</td>
                      <td className="px-4 py-2">{i.consignor}</td>
                      <td className="px-4 py-2 font-medium">{i.modelNumber || "—"}</td>
                      <td className="px-4 py-2">{i.description}</td>
                      <td className="px-4 py-2 text-right">{i.quantity}</td>
                      <td className="px-4 py-2 text-right">{formatMoney(i.askingCents)}</td>
                      <td className="px-4 py-2 text-right">{i.daysListed}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
