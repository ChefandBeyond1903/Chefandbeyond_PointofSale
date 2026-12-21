"use client";

import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { DateRangePicker } from "@/components/DateRangePicker";
import { resolvePreset, type DateRange } from "@/lib/dateRange";
import { BulkReceiptModal } from "@/components/BulkReceiptModal";
import type { Sale, TaxByStateReport as TaxByStateReportData } from "@/lib/types";

const fmtCentralDay = (s: string | null) =>
  s ? new Date(s).toLocaleDateString("en-US", { timeZone: "America/Chicago" }) : "—";

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const csv = rows
    .map((r) =>
      r
        .map((cell) => {
          const s = String(cell);
          return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
        })
        .join(","),
    )
    .join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function money(cents: number) {
  return (cents / 100).toFixed(2);
}

export function TaxByStateReport({ isAdmin }: { isAdmin: boolean }) {
  const [range, setRange] = useState<DateRange>(() => resolvePreset("last_month"));
  const [rangeLabel, setRangeLabel] = useState("Last month");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [printSales, setPrintSales] = useState<Sale[] | null>(null);
  const [printBusy, setPrintBusy] = useState(false);
  const [storeId, setStoreId] = useState("");
  const [data, setData] = useState<TaxByStateReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (from: Date, to: Date, store: string) => {
    setLoading(true);
    setError(null);
    const qs = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() });
    if (store) qs.set("storeId", store);
    try {
      const res = await api<TaxByStateReportData>(`/api/reports/tax-by-state?${qs.toString()}`);
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load report");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(range.from, range.to, storeId);
  }, [load, range, storeId]);

  async function printPicked() {
    if (!data || picked.size === 0) return;
    setPrintBusy(true);
    try {
      const ids = data.sales.filter((s) => picked.has(s.id)).map((s) => s.id);
      const full = await Promise.all(ids.map((id) => api<{ sale: Sale }>(`/api/sales/${id}`).then((r) => r.sale)));
      setPrintSales(full);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load those invoices");
    } finally {
      setPrintBusy(false);
    }
  }

  function exportKy() {
    if (!data) return;
    const period = `${new Date(data.range.from).toLocaleDateString()} - ${new Date(data.range.to).toLocaleDateString()}`;
    downloadCsv(`kentucky-dor-report-${range.from.toISOString().slice(0, 10)}.csv`, [
      ["Kentucky DOR sales & use tax report"],
      ["Period", period],
      ["Store", data.scope.allStores ? "All stores" : (data.scope.storeName ?? "")],
      [],
      ["Gross sales", "Taxable sales", "Tax collected (6%)", "Transactions"],
      [money(data.ky.grossSalesCents), money(data.ky.taxableSalesCents), money(data.ky.taxCollectedCents), data.ky.saleCount],
      [],
      ["This is a working report for filing — not an official DOR upload file."],
    ]);
  }

  function exportTn() {
    if (!data) return;
    const period = `${new Date(data.range.from).toLocaleDateString()} - ${new Date(data.range.to).toLocaleDateString()}`;
    downloadCsv(`tennessee-tntap-report-${range.from.toISOString().slice(0, 10)}.csv`, [
      ["Tennessee TNTAP sales & use tax report"],
      ["Period", period],
      ["Store", data.scope.allStores ? "All stores" : (data.scope.storeName ?? "")],
      [],
      ["Gross sales", "Taxable sales", "Tax collected (9.75%)", "Transactions"],
      [money(data.tn.grossSalesCents), money(data.tn.taxableSalesCents), money(data.tn.taxCollectedCents), data.tn.saleCount],
      [],
      ["This is a working report for filing — not an official TNTAP upload file."],
    ]);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {isAdmin && data && (
          <select
            className="input h-8 w-auto min-w-56"
            value={storeId}
            onChange={(e) => setStoreId(e.target.value)}
          >
            <option value="">All stores (combined)</option>
            {data.stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        )}
        <DateRangePicker
          defaultPreset="last_month"
          onChange={(r, l) => {
            setRange(r);
            setRangeLabel(l);
          }}
        />
      </div>

      {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {loading || !data ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : data.scope.noStoreAssigned ? (
        <p className="rounded bg-amber-50 px-4 py-3 text-sm text-amber-800">
          You&apos;re not assigned to a store yet. Reports are limited to your own store — ask an
          admin to assign you.
        </p>
      ) : (
        <>
          <p className="text-xs text-zinc-400">
            Jurisdiction is tagged on each sale at the register — Kentucky by default, Tennessee
            when a seller delivery goes there, or whatever staff manually set. {rangeLabel}.
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="card overflow-hidden">
              <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
                <h2 className="font-semibold">Kentucky (6%)</h2>
                <button onClick={exportKy} className="btn-secondary h-7 px-2 text-xs">
                  Export DOR report (CSV)
                </button>
              </div>
              <dl className="grid grid-cols-2 gap-3 p-4 text-sm">
                <Stat label="Gross sales" value={formatMoney(data.ky.grossSalesCents)} />
                <Stat label="Taxable sales" value={formatMoney(data.ky.taxableSalesCents)} />
                <Stat label="Tax collected" value={formatMoney(data.ky.taxCollectedCents)} />
                <Stat label="Transactions" value={String(data.ky.saleCount)} />
              </dl>
            </div>
            <div className="card overflow-hidden">
              <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
                <h2 className="font-semibold">Tennessee (9.75%)</h2>
                <button onClick={exportTn} className="btn-secondary h-7 px-2 text-xs">
                  Export TNTAP report (CSV)
                </button>
              </div>
              <dl className="grid grid-cols-2 gap-3 p-4 text-sm">
                <Stat label="Gross sales" value={formatMoney(data.tn.grossSalesCents)} />
                <Stat label="Taxable sales" value={formatMoney(data.tn.taxableSalesCents)} />
                <Stat label="Tax collected" value={formatMoney(data.tn.taxCollectedCents)} />
                <Stat label="Transactions" value={String(data.tn.saleCount)} />
              </dl>
            </div>
          </div>

          {data.otherStates.length > 0 && (
            <div className="card overflow-hidden">
              <h2 className="border-b border-zinc-100 px-4 py-3 font-semibold">
                Other states (manually taxed)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-sm">
                  <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                    <tr>
                      <th className="px-4 py-2">State</th>
                      <th className="px-4 py-2 text-right">Gross sales</th>
                      <th className="px-4 py-2 text-right">Taxable sales</th>
                      <th className="px-4 py-2 text-right">Tax collected</th>
                      <th className="px-4 py-2 text-right">Transactions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    {data.otherStates.map((s) => (
                      <tr key={s.state}>
                        <td className="px-4 py-2 font-medium">{s.state}</td>
                        <td className="px-4 py-2 text-right">{formatMoney(s.grossSalesCents)}</td>
                        <td className="px-4 py-2 text-right">{formatMoney(s.taxableSalesCents)}</td>
                        <td className="px-4 py-2 text-right">{formatMoney(s.taxCollectedCents)}</td>
                        <td className="px-4 py-2 text-right">{s.saleCount}</td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-zinc-900 font-bold">
                    <tr>
                      <td className="px-4 py-2">Total — other states</td>
                      <td className="px-4 py-2 text-right">
                        {formatMoney(data.otherStates.reduce((t, s) => t + s.grossSalesCents, 0))}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {formatMoney(data.otherStates.reduce((t, s) => t + s.taxableSalesCents, 0))}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {formatMoney(data.otherStates.reduce((t, s) => t + s.taxCollectedCents, 0))}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {data.otherStates.reduce((t, s) => t + s.saleCount, 0)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {data.unassigned.saleCount > 0 && (
            <p className="rounded bg-zinc-50 px-3 py-2 text-xs text-zinc-500">
              {data.unassigned.saleCount} sale(s) totaling {formatMoney(data.unassigned.grossSalesCents)}{" "}
              in this period carry no jurisdiction tag (rung at a store outside the KY/TN scheme with
              no manual tax entered, or before this feature existed) and are included only in the
              total below.
            </p>
          )}

          <div className="card overflow-hidden border-2 border-zinc-900">
            <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
              <h2 className="font-semibold">Total — every state combined</h2>
            </div>
            <dl className="grid grid-cols-2 gap-3 p-4 text-sm md:grid-cols-4">
              <Stat label="Gross sales" value={formatMoney(data.total.grossSalesCents)} />
              <Stat label="Taxable sales" value={formatMoney(data.total.taxableSalesCents)} />
              <Stat label="Tax collected" value={formatMoney(data.total.taxCollectedCents)} />
              <Stat label="Transactions" value={String(data.total.saleCount)} />
            </dl>
          </div>

          <div className="card overflow-hidden">
            <h2 className="border-b border-zinc-100 px-4 py-3 font-semibold">
              Tax-exempt sales by reason
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[420px] text-sm">
                <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                  <tr>
                    <th className="px-4 py-2">Reason</th>
                    <th className="px-4 py-2 text-right">Sales</th>
                    <th className="px-4 py-2 text-right">Exempt sales</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {data.exemptByReason.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-6 text-center text-zinc-400">
                        No tax-exempt sales in this period.
                      </td>
                    </tr>
                  ) : (
                    data.exemptByReason.map((r) => (
                      <tr key={r.reason}>
                        <td className="px-4 py-2 font-medium">{r.reason}</td>
                        <td className="px-4 py-2 text-right">{r.saleCount}</td>
                        <td className="px-4 py-2 text-right">{formatMoney(r.grossSalesCents)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
                {data.exemptByReason.length > 0 && (
                  <tfoot className="border-t-2 border-zinc-900 font-bold">
                    <tr>
                      <td className="px-4 py-2">Total exempt</td>
                      <td className="px-4 py-2 text-right">
                        {data.exemptByReason.reduce((t, r) => t + r.saleCount, 0)}
                      </td>
                      <td className="px-4 py-2 text-right">
                        {formatMoney(data.exemptByReason.reduce((t, r) => t + r.grossSalesCents, 0))}
                      </td>
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </div>

          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center gap-2 border-b border-zinc-100 px-4 py-3">
              <h2 className="font-semibold">Sales in this period ({data.sales.length})</h2>
              <span className="text-xs text-zinc-400">By invoice #. Counted in the month they were paid.</span>
              <div className="ml-auto flex gap-2">
                <button
                  className="btn-secondary h-7 px-2 text-xs"
                  onClick={() =>
                    setPicked(picked.size === data.sales.length ? new Set() : new Set(data.sales.map((s) => s.id)))
                  }
                >
                  {picked.size === data.sales.length && data.sales.length > 0 ? "Clear" : "Select all"}
                </button>
                <button
                  className="btn-primary h-7 px-2 text-xs"
                  disabled={picked.size === 0 || printBusy}
                  onClick={printPicked}
                >
                  {printBusy ? "Loading…" : `Print selected (${picked.size})`}
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                  <tr>
                    <th className="w-8 px-4 py-2"></th>
                    <th className="px-4 py-2">Invoice #</th>
                    <th className="px-4 py-2">Invoice date</th>
                    <th className="px-4 py-2">Paid</th>
                    <th className="px-4 py-2">Customer</th>
                    <th className="px-4 py-2">State</th>
                    <th className="px-4 py-2">Exempt reason</th>
                    <th className="px-4 py-2 text-right">Gross</th>
                    <th className="px-4 py-2 text-right">Tax</th>
                    <th className="px-4 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {data.sales.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="px-4 py-6 text-center text-zinc-400">
                        No sales in this period.
                      </td>
                    </tr>
                  ) : (
                    data.sales.map((s) => (
                      <tr key={s.id}>
                        <td className="px-4 py-2">
                          <input
                            type="checkbox"
                            checked={picked.has(s.id)}
                            onChange={() =>
                              setPicked((cur) => {
                                const next = new Set(cur);
                                if (next.has(s.id)) next.delete(s.id);
                                else next.add(s.id);
                                return next;
                              })
                            }
                          />
                        </td>
                        <td className="px-4 py-2 font-medium">{s.websiteOrderNumber || `#${s.number}`}</td>
                        <td className="px-4 py-2 text-zinc-500">{fmtCentralDay(s.invoiceDate)}</td>
                        <td className="px-4 py-2 text-zinc-500">{fmtCentralDay(s.paidAt)}</td>
                        <td className="px-4 py-2">{s.customer || "—"}</td>
                        <td className="px-4 py-2">{s.jurisdiction || "—"}</td>
                        <td className="px-4 py-2 text-zinc-500">{s.exemptReason || "—"}</td>
                        <td className="px-4 py-2 text-right">{formatMoney(s.grossCents)}</td>
                        <td className="px-4 py-2 text-right">{formatMoney(s.taxCents)}</td>
                        <td className="px-4 py-2 text-right">{formatMoney(s.totalCents)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          <div className="card overflow-hidden">
            <h2 className="border-b border-zinc-100 px-4 py-3 font-semibold">
              Manual tax jurisdiction overrides
            </h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
                  <tr>
                    <th className="px-4 py-2">Sale</th>
                    <th className="px-4 py-2">When</th>
                    <th className="px-4 py-2">Changed by</th>
                    <th className="px-4 py-2">From → To</th>
                    <th className="px-4 py-2">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100">
                  {data.overrides.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-zinc-400">
                        No manual overrides in this period.
                      </td>
                    </tr>
                  ) : (
                    data.overrides.map((o) => (
                      <tr key={o.id}>
                        <td className="px-4 py-2 font-medium">
                          {o.sale ? `#${o.sale.number}` : "—"}
                        </td>
                        <td className="px-4 py-2 text-zinc-500">
                          {new Date(o.createdAt).toLocaleString()}
                        </td>
                        <td className="px-4 py-2 text-zinc-500">{o.changedBy?.name ?? "—"}</td>
                        <td className="px-4 py-2">
                          {o.fromJurisdiction || "—"} → {o.toJurisdiction}
                        </td>
                        <td className="px-4 py-2 text-zinc-500">{o.reason || "—"}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
      {printSales && <BulkReceiptModal sales={printSales} onClose={() => setPrintSales(null)} />}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs uppercase tracking-wide text-zinc-400">{label}</dt>
      <dd className="text-lg font-bold">{value}</dd>
    </div>
  );
}
