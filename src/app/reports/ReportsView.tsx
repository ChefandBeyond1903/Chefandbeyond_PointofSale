"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { InvoiceModal } from "@/components/InvoiceModal";
import { ReceiptModal } from "@/components/ReceiptModal";
import { DateRangePicker } from "@/components/DateRangePicker";
import { PnlPrintModal } from "@/components/PnlPrintModal";
import { SalesByVendorReport } from "./SalesByVendorReport";
import { PurchasesByVendorReport } from "./PurchasesByVendorReport";
import { TaxByStateReport } from "./TaxByStateReport";
import { ConsignmentReport } from "./ConsignmentReport";
import { resolvePreset, type DateRange, type DateRangePresetKey } from "@/lib/dateRange";
import type {
  Bill,
  HeldSaleSummary,
  InventoryValuation,
  ProfitRow,
  PurchaseOrder,
  ReportSummary,
  TaxByStateReport as TaxByStateReportData,
} from "@/lib/types";

export function ReportsView({
  isAdmin = false,
  limited = false,
}: {
  isAdmin?: boolean;
  limited?: boolean;
}) {
  const [tab, setTab] = useState<"overview" | "vendor" | "purchases" | "tax" | "consignment">("overview");
  const [range, setRange] = useState<DateRange>(() => resolvePreset("this_month"));
  const [rangeLabel, setRangeLabel] = useState("This month");
  const [rangeKey, setRangeKey] = useState<DateRangePresetKey | "custom">("this_month");
  const [pnlPrintOpen, setPnlPrintOpen] = useState(false);
  const [storeId, setStoreId] = useState<string>(""); // "" = all stores (admin only)
  const [data, setData] = useState<ReportSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openInvoiceId, setOpenInvoiceId] = useState<string | null>(null);
  const [printSaleId, setPrintSaleId] = useState<string | null>(null);
  // Local filter for just the Invoices list ("" = every store).
  const [invoiceStore, setInvoiceStore] = useState<string>("");
  const [pos, setPos] = useState<PurchaseOrder[]>([]);
  const [bills, setBills] = useState<Bill[]>([]);
  const [heldTickets, setHeldTickets] = useState<HeldSaleSummary[]>([]);
  const [inv, setInv] = useState<InventoryValuation | null>(null);
  const [taxByState, setTaxByState] = useState<TaxByStateReportData | null>(null);

  const load = useCallback(
    async (from: Date, to: Date, store: string) => {
      setLoading(true);
      setError(null);
      const qs = new URLSearchParams({ from: from.toISOString(), to: to.toISOString() });
      if (store) qs.set("storeId", store);
      try {
        const res = await api<ReportSummary>(`/api/reports/summary?${qs.toString()}`);
        setData(res);
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Failed to load report");
      } finally {
        setLoading(false);
      }
      if (isAdmin) {
        api<{ purchaseOrders: PurchaseOrder[] }>(`/api/purchase-orders?take=100&${qs.toString()}`)
          .then((r) => setPos(r.purchaseOrders))
          .catch(() => setPos([]));
        api<{ bills: Bill[] }>(`/api/bills?${qs.toString()}`)
          .then((r) => setBills(r.bills))
          .catch(() => setBills([]));
        api<{ heldSales: HeldSaleSummary[] }>(`/api/held-sales`)
          .then((r) => setHeldTickets(r.heldSales))
          .catch(() => setHeldTickets([]));
      }
      if (!limited) {
        // Inventory valuation is a live snapshot — no date range, store only.
        const invQs = store ? `?storeId=${encodeURIComponent(store)}` : "";
        api<InventoryValuation>(`/api/reports/inventory${invQs}`)
          .then((r) => setInv(r))
          .catch(() => setInv(null));
        // KY/TN split of the same "sales tax collected" figure shown on the
        // P&L below — how much is owed to each state.
        api<TaxByStateReportData>(`/api/reports/tax-by-state?${qs.toString()}`)
          .then((r) => setTaxByState(r))
          .catch(() => setTaxByState(null));
      }
    },
    [isAdmin, limited],
  );

  const reload = useCallback(
    () => load(range.from, range.to, storeId),
    [load, range, storeId],
  );

  useEffect(() => {
    reload();
  }, [reload]);

  // The page-level store filter, when set, already narrows the data — the local
  // per-list filter only applies on top of an all-stores view.
  const effInvoiceStore = storeId ? "" : invoiceStore;
  const shownSales = useMemo(
    () =>
      (data?.recentSales ?? []).filter(
        (s) => !effInvoiceStore || s.storeId === effInvoiceStore,
      ),
    [data, effInvoiceStore],
  );

  async function del(
    kind: "invoice" | "purchase order" | "bill" | "held ticket",
    url: string,
  ) {
    if (!confirm(`Delete this ${kind}? This can't be undone.`)) return;
    try {
      await api(url, { method: "DELETE" });
      reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : `Could not delete the ${kind}`);
    }
  }

  return (
    <div className="w-full flex-1 p-4">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Reports</h1>
        {!limited && (
          <div className="flex max-w-full flex-wrap gap-1 rounded-md bg-zinc-100 p-1 text-sm">
            <button
              onClick={() => setTab("overview")}
              className={`rounded px-2.5 py-1 font-medium ${
                tab === "overview" ? "bg-white shadow-sm" : "text-zinc-500"
              }`}
            >
              Overview
            </button>
            {isAdmin && (
              <>
                <button
                  onClick={() => setTab("vendor")}
                  className={`rounded px-2.5 py-1 font-medium ${
                    tab === "vendor" ? "bg-white shadow-sm" : "text-zinc-500"
                  }`}
                >
                  Sales by vendor
                </button>
                <button
                  onClick={() => setTab("purchases")}
                  className={`rounded px-2.5 py-1 font-medium ${
                    tab === "purchases" ? "bg-white shadow-sm" : "text-zinc-500"
                  }`}
                >
                  Purchases by vendor
                </button>
              </>
            )}
            <button
              onClick={() => setTab("tax")}
              className={`rounded px-2.5 py-1 font-medium ${
                tab === "tax" ? "bg-white shadow-sm" : "text-zinc-500"
              }`}
            >
              Sales tax by state
            </button>
            <button
              onClick={() => setTab("consignment")}
              className={`rounded px-2.5 py-1 font-medium ${
                tab === "consignment" ? "bg-white shadow-sm" : "text-zinc-500"
              }`}
            >
              Consignment
            </button>
          </div>
        )}
        {tab === "overview" && (
          <>
            <span className="text-sm text-zinc-400">
              {data?.scope.allStores ? "All stores" : (data?.scope.storeName ?? "")}
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-2">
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
                defaultPreset="this_month"
                onChange={(r, l, k) => {
                  setRange(r);
                  setRangeLabel(l);
                  setRangeKey(k);
                }}
              />
              {!limited && (
                <button
                  onClick={() => setPnlPrintOpen(true)}
                  className="btn-secondary h-8 whitespace-nowrap"
                >
                  Print P&amp;L
                </button>
              )}
            </div>
          </>
        )}
      </div>

      {isAdmin && tab === "vendor" ? (
        <SalesByVendorReport isAdmin={isAdmin} />
      ) : isAdmin && tab === "purchases" ? (
        <PurchasesByVendorReport isAdmin={isAdmin} />
      ) : tab === "tax" ? (
        <TaxByStateReport isAdmin={isAdmin} />
      ) : tab === "consignment" ? (
        <ConsignmentReport isAdmin={isAdmin} />
      ) : (
      <>
      {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {loading || !data ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : data.scope.noStoreAssigned ? (
        <p className="rounded bg-amber-50 px-4 py-3 text-sm text-amber-800">
          You&apos;re not assigned to a store yet. Reports are limited to your own
          store — ask an admin to assign you.
        </p>
      ) : (
        <div className="space-y-4">
          {!isAdmin && data.scope.storeName && (
            <p className="text-sm text-zinc-500">
              Showing <span className="font-medium text-zinc-700">{data.scope.storeName}</span>
              {" only — your assigned store."}
            </p>
          )}
          {!limited && (
            <>
              <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                <Stat label="Gross sales" value={formatMoney(data.totals.grossCents)} />
                <Stat
                  label="Net (pre-tax)"
                  value={formatMoney(data.totals.subtotalCents - data.totals.discountCents)}
                />
                <Stat label="Cost of goods" value={formatMoney(data.totals.costCents)} />
                <Stat
                  label="Gross profit"
                  value={formatMoney(data.totals.profitCents)}
                  sub={`${data.totals.marginPct}% margin`}
                />
                <Stat
                  label="Refunded profit"
                  value={formatMoney(data.totals.refundedProfitCents)}
                  sub="deducted from gross profit"
                />
                <Stat label="Operating expenses" value={formatMoney(data.totals.expensesCents)} />
                <Stat
                  label="Card processing fees"
                  value={formatMoney(data.totals.cardFeeCents)}
                  sub={
                    data.totals.cardSalesCents > 0
                      ? `3% of ${formatMoney(data.totals.cardSalesCents)} card sales`
                      : "3% of card sales"
                  }
                />
                <Stat
                  label="Net profit"
                  value={formatMoney(data.totals.netProfitCents)}
                  sub="after expenses"
                  accent
                />
                <Stat label="Transactions" value={String(data.totals.saleCount)} />
                <Stat label="Items sold" value={String(data.totals.itemsSold)} />
                <Stat label="Tax collected" value={formatMoney(data.totals.taxCents)} />
                <Stat label="Avg. sale" value={formatMoney(data.totals.averageSaleCents)} />
              </div>

              {data.byStore.length > 1 && (
                <ProfitTable title="By store" rows={data.byStore} firstCol="Store" />
              )}
            </>
          )}

          {/* Admin/manager get every staff member; a cashier's own API response
              only ever includes their own row (never anyone else's, never a
              store/company total) — see /api/reports/summary. */}
          {(!limited || data.byStaff.length > 0) && (
            <ProfitTable
              title={limited ? "Your net profit" : "Net profit by sales staff"}
              rows={data.byStaff}
              firstCol="Sales staff"
            />
          )}

          {!limited && inv && <InventorySection inv={inv} />}

          <TopCategoriesCard rows={data.topCategories} />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="card p-4">
              <h2 className="mb-3 font-semibold">Top products</h2>
              {data.topProducts.length === 0 ? (
                <p className="text-sm text-zinc-400">No sales in this period.</p>
              ) : (
                <table className="w-full text-sm">
                  <tbody className="divide-y divide-zinc-100">
                    {data.topProducts.map((p) => (
                      <tr key={p.productId}>
                        <td className="py-2 font-mono">{p.sku || p.name}</td>
                        <td className="py-2 text-right text-zinc-500">{p.quantity} sold</td>
                        <td className="py-2 text-right font-medium">{formatMoney(p.revenueCents)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="card p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-semibold">Invoices</h2>
                {isAdmin && !storeId && data.stores.length > 0 && (
                  <select
                    className="input h-8 w-auto min-w-44 text-sm"
                    value={invoiceStore}
                    onChange={(e) => setInvoiceStore(e.target.value)}
                    aria-label="Filter invoices by store"
                  >
                    <option value="">All stores</option>
                    {data.stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
              <p className="mb-2 text-xs text-zinc-400">
                Every completed sale is an invoice. Open one to raise purchase orders by vendor.
              </p>
              {shownSales.length === 0 ? (
                <p className="text-sm text-zinc-400">No sales in this period.</p>
              ) : (
                <div className="max-h-96 overflow-y-auto">
                  <table className="w-full text-sm">
                    <tbody className="divide-y divide-zinc-100">
                      {shownSales.map((s) => (
                        <tr
                          key={s.id}
                          onClick={() => setOpenInvoiceId(s.id)}
                          className="cursor-pointer hover:bg-zinc-50"
                        >
                          <td className="py-2 font-medium">#{s.number}</td>
                          <td className="py-2 text-zinc-500">
                            {new Date(s.createdAt).toLocaleString([], {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </td>
                          {data.scope.allStores && !effInvoiceStore && (
                            <td className="py-2 text-zinc-400">{s.store}</td>
                          )}
                          <td className="py-2 text-zinc-500">{s.customer || s.salesperson}</td>
                          {!limited && (
                            <td className="py-2 text-right text-green-600">
                              {formatMoney(s.profitCents)}
                            </td>
                          )}
                          <td className="py-2 text-right font-medium">{formatMoney(s.totalCents)}</td>
                          <td className="py-2 pl-2 text-right whitespace-nowrap">
                            <button
                              onClick={(e) => {
                                e.stopPropagation();
                                setPrintSaleId(s.id);
                              }}
                              className="btn-ghost px-2 py-0.5 text-xs text-indigo-600"
                              title="Re-print this invoice"
                            >
                              Print
                            </button>
                            {isAdmin && (
                              <button
                                onClick={(e) => {
                                  e.stopPropagation();
                                  del("invoice", `/api/sales/${s.id}`);
                                }}
                                className="btn-ghost px-2 py-0.5 text-xs text-red-500"
                                title="Delete this invoice"
                              >
                                Delete
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>

          {isAdmin && (
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <RecordList
                title="Purchase orders"
                empty="No purchase orders in this period."
                rows={pos.map((p) => ({
                  id: p.id,
                  head: p.poNumber,
                  sub: `${p.vendor} · ${p.status}`,
                  date: p.poDate,
                  amountCents: p.subtotalCents,
                  onDelete: () => del("purchase order", `/api/purchase-orders/${p.id}`),
                }))}
              />
              <RecordList
                title="Bills"
                empty="No bills in this period."
                rows={bills.map((b) => ({
                  id: b.id,
                  head: b.billNumber || `Bill ${b.po?.poNumber ?? ""}`.trim(),
                  sub: `${b.vendor} · ${b.status}`,
                  date: b.billDate,
                  amountCents: b.subtotalCents,
                  onDelete: () => del("bill", `/api/bills/${b.id}`),
                }))}
              />
              <RecordList
                title="Held tickets"
                empty="No held tickets."
                rows={heldTickets.map((h) => ({
                  id: h.id,
                  head: h.label || h.customerName || "Untitled ticket",
                  sub: `${h.itemCount} item${h.itemCount === 1 ? "" : "s"} · ${
                    h.salespersonName ?? h.createdByName
                  }`,
                  date: h.createdAt,
                  amountCents: h.approxTotalCents,
                  onDelete: () => del("held ticket", `/api/held-sales/${h.id}`),
                }))}
              />
            </div>
          )}

          {!limited && <ProfitLoss data={data} taxByState={taxByState} />}
        </div>
      )}
      </>
      )}

      {openInvoiceId && (
        <InvoiceModal
          saleId={openInvoiceId}
          onClose={() => setOpenInvoiceId(null)}
          onChanged={reload}
          canManage={!limited}
          isAdmin={isAdmin}
        />
      )}

      {printSaleId && (
        <ReceiptModal saleId={printSaleId} onClose={() => setPrintSaleId(null)} />
      )}

      {pnlPrintOpen && (
        <PnlPrintModal
          initialRange={range}
          initialLabel={rangeLabel}
          initialPreset={rangeKey === "custom" ? "this_month" : rangeKey}
          storeId={storeId}
          storeName={data?.scope.storeName ?? null}
          onClose={() => setPnlPrintOpen(false)}
        />
      )}
    </div>
  );
}

function RecordList({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: {
    id: string;
    head: string;
    sub: string;
    date: string;
    amountCents: number;
    onDelete: () => void;
  }[];
}) {
  return (
    <div className="card p-4">
      <h2 className="mb-3 font-semibold">{title}</h2>
      {rows.length === 0 ? (
        <p className="text-sm text-zinc-400">{empty}</p>
      ) : (
        <div className="max-h-96 overflow-y-auto">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-zinc-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="py-2">
                    <span className="font-medium">{r.head || "—"}</span>
                    <span className="block text-xs text-zinc-400">{r.sub}</span>
                  </td>
                  <td className="py-2 text-xs text-zinc-500">
                    {new Date(r.date).toLocaleDateString([], {
                      month: "short",
                      day: "numeric",
                      year: "2-digit",
                    })}
                  </td>
                  <td className="py-2 text-right font-medium">{formatMoney(r.amountCents)}</td>
                  <td className="py-2 pl-2 text-right">
                    <button
                      onClick={r.onDelete}
                      className="btn-ghost px-2 py-0.5 text-xs text-red-500"
                      title={`Delete this ${title.replace(/s$/, "").toLowerCase()}`}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function PLRow({
  label,
  value,
  indent,
  strong,
  border,
  negative,
}: {
  label: string;
  value: string;
  indent?: boolean;
  strong?: boolean;
  border?: boolean;
  negative?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between py-1.5 ${
        border ? "border-t border-zinc-200" : ""
      } ${strong ? "font-semibold" : ""}`}
    >
      <span className={indent ? "pl-4 text-zinc-500" : "text-zinc-600"}>{label}</span>
      <span className={`tabular-nums ${negative ? "text-red-600" : ""}`}>{value}</span>
    </div>
  );
}

function ProfitLoss({
  data,
  taxByState,
}: {
  data: ReportSummary;
  taxByState: TaxByStateReportData | null;
}) {
  const t = data.totals;
  const grossSales = t.subtotalCents - t.discountCents;
  return (
    <div className="card p-4">
      <div className="mb-2 flex items-center justify-between">
        <h2 className="font-semibold">Profit &amp; loss</h2>
        <span className="text-xs text-zinc-400">
          {new Date(data.range.from).toLocaleDateString()} –{" "}
          {new Date(data.range.to).toLocaleDateString()}
        </span>
      </div>
      <div className="text-sm">
        <PLRow label="Gross sales (ex-tax)" value={formatMoney(grossSales)} />
        <PLRow
          label="Cost of goods sold"
          value={`(${formatMoney(t.costCents)})`}
          negative
        />
        <PLRow
          label="Gross profit"
          value={formatMoney(t.profitCents)}
          strong
          border
        />
        <PLRow
          label="Refunded profit"
          value={
            t.refundedProfitCents === 0
              ? formatMoney(0)
              : `(${formatMoney(t.refundedProfitCents)})`
          }
          indent
          negative={t.refundedProfitCents !== 0}
        />
        <PLRow
          label="Gross profit after refunds"
          value={formatMoney(t.profitCents - t.refundedProfitCents)}
          strong
          border
        />
        {t.refundsCents > 0 && (
          <p className="mt-0.5 pl-4 text-[11px] text-zinc-400">
            {formatMoney(t.refundsCents)} in cash was refunded; the rest was sales tax and
            the cost of restocked goods.
          </p>
        )}

        {t.rebatesCents > 0 && (
          <>
            <div className="mt-3 pt-1 text-xs font-medium uppercase tracking-wide text-zinc-400">
              Other income
            </div>
            {data.rebatesByVendor
              .filter((r) => r.source !== "VENDOR")
              .map((r) => (
                <PLRow key={r.vendor} label={`Buying group rebate — ${r.vendor}`} value={formatMoney(r.amountCents)} indent />
              ))}
            {data.rebatesByVendor
              .filter((r) => r.source === "VENDOR")
              .map((r) => (
                <PLRow key={r.vendor} label={`Vendor rebate — ${r.vendor}`} value={formatMoney(r.amountCents)} indent />
              ))}
            <PLRow label="Total vendor rebates" value={formatMoney(t.rebatesCents)} border />
          </>
        )}

        <div className="mt-3 pt-1 text-xs font-medium uppercase tracking-wide text-zinc-400">
          Operating expenses
        </div>
        {data.expensesByCategory.length === 0 ? (
          <PLRow label="None recorded" value={formatMoney(0)} indent />
        ) : (
          data.expensesByCategory.map((e) => (
            <PLRow
              key={e.category}
              label={e.category}
              value={`(${formatMoney(e.amountCents)})`}
              indent
              negative
            />
          ))
        )}
        <PLRow
          label="Total operating expenses"
          value={`(${formatMoney(t.expensesCents)})`}
          border
          negative
        />

        <div className="mt-3 pt-1 text-xs font-medium uppercase tracking-wide text-zinc-400">
          Card processing
        </div>
        <PLRow
          label="Credit card fees (3% of card sales)"
          value={`(${formatMoney(t.cardFeeCents)})`}
          indent
          negative
        />

        <PLRow
          label="Net profit"
          value={formatMoney(t.netProfitCents)}
          strong
          border
        />
        {t.storeCreditOutstandingCents > 0 && (
          <p className="mt-2 text-xs text-zinc-400">
            Customers hold {formatMoney(t.storeCreditOutstandingCents)} in store credit (a
            liability, not counted above).
          </p>
        )}
      </div>
      {taxByState ? (
        <div className="mt-3 border-t border-zinc-200 pt-2 text-sm">
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-zinc-400">
            Sales tax collected — excluded from profit above, owed to each state
          </p>
          <PLRow label="Kentucky" value={formatMoney(taxByState.ky.taxCollectedCents)} indent />
          <PLRow label="Tennessee" value={formatMoney(taxByState.tn.taxCollectedCents)} indent />
          {taxByState.unassigned.taxCollectedCents > 0 && (
            <PLRow
              label="Other / unassigned"
              value={formatMoney(taxByState.unassigned.taxCollectedCents)}
              indent
            />
          )}
          <PLRow label="Total sales tax" value={formatMoney(t.taxCents)} border />
        </div>
      ) : (
        <p className="mt-2 text-xs text-zinc-400">
          Sales tax collected ({formatMoney(t.taxCents)}) is excluded — it isn&apos;t revenue.
        </p>
      )}
    </div>
  );
}

function TopCategoriesCard({ rows }: { rows: ReportSummary["topCategories"] }) {
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (category: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });

  return (
    <div className="card overflow-hidden">
      <h2 className="border-b border-zinc-100 px-4 py-3 font-semibold">
        Top selling products by category
      </h2>
      {rows.length > 0 && (
        <p className="px-4 pt-2 text-xs text-zinc-400">Click a category to see its products.</p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[420px] text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
            <tr>
              <th className="px-4 py-2">Category</th>
              <th className="px-4 py-2 text-right">Qty sold</th>
              <th className="px-4 py-2 text-right">Revenue</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {rows.length === 0 ? (
              <tr>
                <td colSpan={3} className="px-4 py-6 text-center text-zinc-400">
                  No sales in this period.
                </td>
              </tr>
            ) : (
              rows.map((c) => {
                const expanded = open.has(c.category);
                return (
                  <Fragment key={c.category}>
                    <tr
                      onClick={() => toggle(c.category)}
                      className="cursor-pointer hover:bg-zinc-50"
                    >
                      <td className="px-4 py-2 font-medium">
                        <span className="mr-1 inline-block w-3 text-zinc-400">
                          {expanded ? "▾" : "▸"}
                        </span>
                        {c.category}
                      </td>
                      <td className="px-4 py-2 text-right text-zinc-500">
                        {c.quantity.toLocaleString()}
                      </td>
                      <td className="px-4 py-2 text-right font-medium">
                        {formatMoney(c.revenueCents)}
                      </td>
                    </tr>
                    {expanded &&
                      c.items.map((p) => (
                        <tr key={p.productId} className="bg-zinc-50/60 text-xs">
                          <td className="py-1.5 pl-10 pr-4 font-mono text-zinc-600">
                            {p.sku || p.name}
                          </td>
                          <td className="px-4 py-1.5 text-right text-zinc-500">
                            {p.quantity.toLocaleString()} sold
                          </td>
                          <td className="px-4 py-1.5 text-right text-zinc-600">
                            {formatMoney(p.revenueCents)}
                          </td>
                        </tr>
                      ))}
                  </Fragment>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function InventorySection({ inv }: { inv: InventoryValuation }) {
  const t = inv.totals;
  const [open, setOpen] = useState<Set<string>>(new Set());
  const toggle = (vendor: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(vendor)) next.delete(vendor);
      else next.add(vendor);
      return next;
    });
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat
          label="Inventory value (at cost)"
          value={formatMoney(t.costCents)}
          sub="total on-hand"
          accent
        />
        <Stat label="Retail value" value={formatMoney(t.retailCents)} sub="at selling price" />
        <Stat label="Units on hand" value={t.quantity.toLocaleString()} />
        <Stat label="Products stocked" value={String(t.productCount)} />
      </div>

      <div className="card overflow-hidden">
        <h2 className="border-b border-zinc-100 px-4 py-3 font-semibold">
          Inventory by vendor
          {!inv.scope.allStores && inv.scope.storeName ? ` — ${inv.scope.storeName}` : ""}
        </h2>
        <p className="px-4 pt-2 text-xs text-zinc-400">Click a vendor to see its products.</p>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-4 py-2">Vendor</th>
                <th className="px-4 py-2 text-right">Products</th>
                <th className="px-4 py-2 text-right">Units</th>
                <th className="px-4 py-2 text-right">Cost value</th>
                <th className="px-4 py-2 text-right">Retail value</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {inv.byVendor.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-zinc-400">
                    No stock on hand.
                  </td>
                </tr>
              ) : (
                inv.byVendor.map((r) => {
                  const expanded = open.has(r.vendor);
                  return (
                    <Fragment key={r.vendor}>
                      <tr
                        onClick={() => toggle(r.vendor)}
                        className="cursor-pointer hover:bg-zinc-50"
                      >
                        <td className="px-4 py-2 font-medium">
                          <span className="mr-1 inline-block w-3 text-zinc-400">
                            {expanded ? "▾" : "▸"}
                          </span>
                          {r.vendor}
                        </td>
                        <td className="px-4 py-2 text-right text-zinc-500">{r.productCount}</td>
                        <td className="px-4 py-2 text-right text-zinc-500">
                          {r.quantity.toLocaleString()}
                        </td>
                        <td className="px-4 py-2 text-right font-medium">
                          {formatMoney(r.costCents)}
                        </td>
                        <td className="px-4 py-2 text-right text-zinc-500">
                          {formatMoney(r.retailCents)}
                        </td>
                      </tr>
                      {expanded &&
                        r.items.map((p) => (
                          <tr key={p.productId} className="bg-zinc-50/60 text-xs">
                            <td className="py-1.5 pl-10 pr-4 text-zinc-600">
                              {p.name}
                              <span className="ml-2 text-zinc-400">{p.sku}</span>
                            </td>
                            <td className="px-4 py-1.5"></td>
                            <td className="px-4 py-1.5 text-right text-zinc-500">
                              {p.quantity.toLocaleString()}
                            </td>
                            <td className="px-4 py-1.5 text-right text-zinc-600">
                              {formatMoney(p.costCents)}
                            </td>
                            <td className="px-4 py-1.5 text-right text-zinc-400">
                              {formatMoney(p.retailCents)}
                            </td>
                          </tr>
                        ))}
                    </Fragment>
                  );
                })
              )}
            </tbody>
            {inv.byVendor.length > 0 && (
              <tfoot>
                <tr className="border-t border-zinc-200 bg-zinc-50 font-semibold">
                  <td className="px-4 py-2">Total</td>
                  <td className="px-4 py-2 text-right">{t.productCount}</td>
                  <td className="px-4 py-2 text-right">{t.quantity.toLocaleString()}</td>
                  <td className="px-4 py-2 text-right">{formatMoney(t.costCents)}</td>
                  <td className="px-4 py-2 text-right">{formatMoney(t.retailCents)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  sub,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
}) {
  return (
    <div className={`card p-4 ${accent ? "ring-1 ring-indigo-200" : ""}`}>
      <p className="text-xs uppercase tracking-wide text-zinc-400">{label}</p>
      <p className={`mt-1 text-xl font-bold ${accent ? "text-indigo-700" : ""}`}>{value}</p>
      {sub && <p className="text-xs text-zinc-400">{sub}</p>}
    </div>
  );
}

function ProfitTable({
  title,
  rows,
  firstCol,
}: {
  title: string;
  rows: ProfitRow[];
  firstCol: string;
}) {
  return (
    <div className="card overflow-hidden">
      <h2 className="border-b border-zinc-100 px-4 py-3 font-semibold">{title}</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[560px] text-sm">
        <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
          <tr>
            <th className="px-4 py-2">{firstCol}</th>
            <th className="px-4 py-2 text-right">Sales</th>
            <th className="px-4 py-2 text-right">Net (pre-tax)</th>
            <th className="px-4 py-2 text-right">Cost</th>
            <th className="px-4 py-2 text-right">Profit</th>
            <th className="px-4 py-2 text-right">Margin</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-100">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-4 py-6 text-center text-zinc-400">
                No sales in this period.
              </td>
            </tr>
          ) : (
            rows.map((r) => (
              <tr key={r.key}>
                <td className="px-4 py-2 font-medium">{r.label}</td>
                <td className="px-4 py-2 text-right text-zinc-500">{r.saleCount}</td>
                <td className="px-4 py-2 text-right">{formatMoney(r.netCents)}</td>
                <td className="px-4 py-2 text-right text-zinc-500">{formatMoney(r.costCents)}</td>
                <td className="px-4 py-2 text-right font-semibold text-green-700">
                  {formatMoney(r.profitCents)}
                </td>
                <td className="px-4 py-2 text-right text-zinc-500">{r.marginPct}%</td>
              </tr>
            ))
          )}
        </tbody>
        </table>
      </div>
    </div>
  );
}
