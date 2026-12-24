"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { formatDateOnly } from "@/lib/date";
import { methodLabel } from "@/lib/payments";
import { usePaymentMethods } from "@/components/PaymentMethodPicker";
import type { AdminOverview, OverviewWindow } from "@/lib/types";

function fmtDateTime(s: string) {
  return new Date(s).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/** "2 invoices · plus $500.00 past due" under a next-7-days figure. */
function dueNote(count: number, noun: string, past: { count: number; amountCents: number }) {
  const soon = `${count} ${noun}${count === 1 ? "" : "s"}`;
  return past.count > 0 ? `${soon} · plus ${formatMoney(past.amountCents)} past due` : soon;
}

export function OverviewView() {
  const [data, setData] = useState<AdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [customPaymentMethods] = usePaymentMethods();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<AdminOverview>("/api/overview");
      setData(res);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load the overview");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="w-full flex-1 p-3 sm:p-4">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">Overview</h1>
        {data && (
          <span className="text-xs text-zinc-400">
            as of {fmtDateTime(data.generatedAt)}
          </span>
        )}
        <button onClick={load} className="btn-ghost ml-auto text-xs" disabled={loading}>
          {loading ? "Refreshing…" : "Refresh"}
        </button>
      </div>

      {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {!data ? (
        <p className="text-sm text-zinc-500">Loading…</p>
      ) : (
        <div className="space-y-4">
          {/* Headline numbers */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3 md:grid-cols-3 xl:grid-cols-6">
            <Kpi label="Sales today" value={formatMoney(data.sales.today.grossCents)}
              sub={`${data.sales.today.count} sale${data.sales.today.count === 1 ? "" : "s"}`} />
            <Kpi label="Sales this week" value={formatMoney(data.sales.week.grossCents)}
              sub={`${data.sales.week.count} sale${data.sales.week.count === 1 ? "" : "s"}`} />
            <Kpi label="Sales this month" value={formatMoney(data.sales.month.grossCents)}
              sub={`${data.sales.month.count} sale${data.sales.month.count === 1 ? "" : "s"}`} />
            <Kpi
              label="Net profit (month)"
              value={formatMoney(data.month.netProfitCents)}
              sub="after expenses"
              accent
            />
            <Kpi
              label="Open bills · next 7 days"
              value={formatMoney(data.billsDue.soon.amountCents)}
              sub={dueNote(data.billsDue.soon.count, "bill", data.billsDue.past)}
              href="/bills"
            />
            <Kpi
              label="Owed to us · next 7 days"
              value={formatMoney(data.owedToUs.soon.amountCents)}
              sub={dueNote(data.owedToUs.soon.count, "invoice", data.owedToUs.past)}
              href="/invoices?status=OPEN"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Sales windows */}
            <Card title="Sales" href="/reports" hrefLabel="Reports">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs uppercase tracking-wide text-zinc-400">
                    <tr>
                      <th className="py-1.5">Period</th>
                      <th className="py-1.5 text-right">Sales</th>
                      <th className="py-1.5 text-right">Gross</th>
                      <th className="py-1.5 text-right sm:table-cell hidden">Gross profit</th>
                      <th className="py-1.5 text-right sm:table-cell hidden">Items</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100">
                    <SalesRow label="Today" w={data.sales.today} />
                    <SalesRow label="This week" w={data.sales.week} />
                    <SalesRow label="This month" w={data.sales.month} />
                  </tbody>
                </table>
              </div>
              <div className="mt-3 space-y-1 border-t border-zinc-100 pt-2 text-sm">
                <Line label="Gross profit (month)" value={formatMoney(data.month.grossProfitCents)} />
                {data.month.refundedProfitCents !== 0 && (
                  <Line
                    label="Refunded profit"
                    value={`(${formatMoney(data.month.refundedProfitCents)})`}
                    negative
                  />
                )}
                <Line label="Operating expenses (month)" value={`(${formatMoney(data.month.expensesCents)})`} negative />
                {data.month.expensesByPaymentMethod.map((e) => (
                  <Line
                    key={e.method}
                    label={`  ${methodLabel(e.method, customPaymentMethods)} (${e.count})`}
                    value={`(${formatMoney(e.amountCents)})`}
                    negative
                  />
                ))}
                {data.month.rebatesCents > 0 && (
                  <Line label="Vendor rebates (month)" value={formatMoney(data.month.rebatesCents)} />
                )}
                <Line label="Card processing fees (3%)" value={`(${formatMoney(data.month.cardFeeCents)})`} negative />
                <Line label="Net profit (month)" value={formatMoney(data.month.netProfitCents)} strong />
              </div>
            </Card>

            {/* By store */}
            <Card title="By store — this month">
              {data.byStore.length === 0 ? (
                <p className="text-sm text-zinc-400">No sales this month.</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-xs uppercase tracking-wide text-zinc-400">
                      <tr>
                        <th className="py-1.5">Store</th>
                        <th className="py-1.5 text-right">Gross</th>
                        <th className="py-1.5 text-right">Gross profit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {data.byStore.map((s) => (
                        <tr key={s.label}>
                          <td className="py-1.5">{s.label}</td>
                          <td className="py-1.5 text-right whitespace-nowrap">
                            {formatMoney(s.grossCents)}
                          </td>
                          <td className="py-1.5 text-right font-medium whitespace-nowrap text-green-700">
                            {formatMoney(s.profitCents)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>

            {/* Top products */}
            <Card title="Top products — this month">
              {data.topProducts.length === 0 ? (
                <p className="text-sm text-zinc-400">No sales this month.</p>
              ) : (
                <div className="overflow-x-auto">
                <table className="w-full min-w-[360px] text-sm">
                  <tbody className="divide-y divide-zinc-100">
                    {data.topProducts.map((p) => (
                      <tr key={p.productId}>
                        <td className="py-1.5 pr-2 font-mono whitespace-nowrap">{p.sku || p.name}</td>
                        <td className="py-1.5 pr-2 text-right whitespace-nowrap text-zinc-500">
                          {p.quantity} sold
                        </td>
                        <td className="py-1.5 text-right font-medium whitespace-nowrap">
                          {formatMoney(p.revenueCents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              )}
            </Card>

            {/* Recent sales */}
            <Card title="Recent sales" href="/reports" hrefLabel="All">
              {data.recentSales.length === 0 ? (
                <p className="text-sm text-zinc-400">No sales yet.</p>
              ) : (
                <ul className="divide-y divide-zinc-100 text-sm">
                  {data.recentSales.map((s) => (
                    <li key={s.id} className="flex items-start justify-between gap-2 py-1.5">
                      <span className="min-w-0 truncate">
                        <span className="font-medium">#{s.number}</span>{" "}
                        <span className="text-zinc-400">{s.who}</span>
                        {s.store && <span className="text-zinc-400"> · {s.store}</span>}
                      </span>
                      <span className="flex shrink-0 flex-col items-end leading-tight">
                        <span className="font-medium whitespace-nowrap">
                          {formatMoney(s.totalCents)}
                        </span>
                        <span className="text-xs text-zinc-400 whitespace-nowrap">
                          {fmtDateTime(s.createdAt)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            {/* Recent expenses */}
            <Card title="Recent expenses" href="/bills" hrefLabel="All">
              {data.recentExpenses.length === 0 ? (
                <p className="text-sm text-zinc-400">No expenses recorded.</p>
              ) : (
                <ul className="divide-y divide-zinc-100 text-sm">
                  {data.recentExpenses.map((e) => (
                    <li key={e.id} className="flex items-start justify-between gap-2 py-1.5">
                      <span className="min-w-0 truncate">
                        <span className="font-medium">{e.category}</span>
                        {e.payee && <span className="text-zinc-400"> · {e.payee}</span>}
                        <span className="text-zinc-400"> · {e.store}</span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end leading-tight">
                        <span className="font-medium whitespace-nowrap">
                          {formatMoney(e.amountCents)}
                        </span>
                        <span className="text-xs text-zinc-400 whitespace-nowrap">
                          {formatDateOnly(e.expenseDate)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>

          {/* Kept at the very bottom. */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Operations */}
            <Card title="Operations">
              <dl className="grid grid-cols-3 gap-2 text-center sm:gap-3">
                <LinkMetric href="/" label="Held tickets" value={String(data.operations.heldTickets)} />
                <LinkMetric href="/inventory" label="Out of stock" value={String(data.operations.outOfStock)}
                  danger={data.operations.outOfStock > 0} />
                <LinkMetric href="/products" label="Active products"
                  value={String(data.operations.activeProducts)}
                  sub={`${data.operations.totalProducts} total`} />
              </dl>
            </Card>

            {/* Directory */}
            <Card title="Directory">
              <dl className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4 sm:gap-3">
                <LinkMetric href="/vendors" label="Vendors" value={String(data.directory.vendors)} />
                <LinkMetric href="/customers" label="Customers" value={String(data.directory.customers)} />
                <LinkMetric href="/users" label="Staff" value={String(data.directory.staff)} />
                <LinkMetric href="/settings" label="Stores" value={String(data.directory.stores)} />
              </dl>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}

function Kpi({
  label,
  value,
  sub,
  accent,
  href,
}: {
  label: string;
  value: string;
  sub?: string;
  accent?: boolean;
  href?: string;
}) {
  const box = (
    <div className={`card h-full p-3 sm:p-4 ${accent ? "ring-1 ring-indigo-200" : ""}`}>
      <p className="text-xs uppercase tracking-wide text-zinc-400">{label}</p>
      <p
        className={`mt-1 text-lg font-bold tabular-nums break-words sm:text-xl ${
          accent ? "text-indigo-700" : ""
        }`}
      >
        {value}
      </p>
      {sub && <p className="text-xs text-zinc-400">{sub}</p>}
    </div>
  );
  return href ? (
    <Link href={href} className="block hover:opacity-80">
      {box}
    </Link>
  ) : (
    box
  );
}

function Card({
  title,
  href,
  hrefLabel,
  children,
}: {
  title: string;
  href?: string;
  hrefLabel?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="card p-3 sm:p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="font-semibold">{title}</h2>
        {href && (
          <Link href={href} className="text-xs font-medium text-indigo-600 hover:underline">
            {hrefLabel ?? "Open"} →
          </Link>
        )}
      </div>
      {children}
    </div>
  );
}

function SalesRow({ label, w }: { label: string; w: OverviewWindow }) {
  return (
    <tr>
      <td className="py-1.5 pr-2">{label}</td>
      <td className="py-1.5 pr-2 text-right text-zinc-500">{w.count}</td>
      <td className="py-1.5 text-right whitespace-nowrap">{formatMoney(w.grossCents)}</td>
      <td className="py-1.5 pl-2 text-right font-medium whitespace-nowrap text-green-700 sm:table-cell hidden">
        {formatMoney(w.profitCents)}
      </td>
      <td className="py-1.5 pl-2 text-right text-zinc-500 sm:table-cell hidden">{w.itemsSold}</td>
    </tr>
  );
}

function Line({
  label,
  value,
  strong,
  negative,
}: {
  label: string;
  value: string;
  strong?: boolean;
  negative?: boolean;
}) {
  return (
    <div className={`flex items-center justify-between ${strong ? "font-semibold" : ""}`}>
      <span className="text-zinc-500">{label}</span>
      <span className={negative ? "text-red-600" : ""}>{value}</span>
    </div>
  );
}

function LinkMetric({
  href,
  label,
  value,
  sub,
  danger,
}: {
  href: string;
  label: string;
  value: string;
  sub?: string;
  danger?: boolean;
}) {
  return (
    <Link href={href} className="min-w-0 rounded-md p-1 hover:bg-zinc-50">
      <dt className="text-xs text-zinc-400">{label}</dt>
      <dd className={`text-base font-bold sm:text-lg ${danger ? "text-red-600" : ""}`}>{value}</dd>
      {sub && <dd className="text-xs break-words text-zinc-400">{sub}</dd>}
    </Link>
  );
}
