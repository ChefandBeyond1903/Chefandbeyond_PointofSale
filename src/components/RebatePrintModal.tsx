"use client";

import { Fragment, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { formatDateOnly } from "@/lib/date";
import type { Company, PurchasesByVendorRow, PurchasesByVendorTotals } from "@/lib/types";

function fmtDay(d: Date): string {
  return d.toLocaleDateString(undefined, { year: "numeric", month: "long", day: "numeric" });
}

/**
 * Print preview for one buying-group section of the Purchases-by-vendor
 * report (Strata, USA-FED or Other). Opens with every vendor's bills shown;
 * click a vendor to hide or show just its bills. What's open on screen is
 * what prints.
 */
export function RebatePrintModal({
  title,
  rows,
  totals,
  range,
  scopeLabel,
  onClose,
}: {
  title: string;
  rows: PurchasesByVendorRow[];
  totals: PurchasesByVendorTotals;
  range: { from: Date; to: Date };
  scopeLabel: string;
  onClose: () => void;
}) {
  const [open, setOpen] = useState<Set<string>>(() => new Set(rows.map((r) => r.vendor)));
  const [company, setCompany] = useState<Company | null>(null);

  useEffect(() => {
    api<{ company: Company }>("/api/company")
      .then((r) => setCompany(r.company))
      .catch(() => {});
  }, []);

  function toggle(vendor: string) {
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(vendor)) next.delete(vendor);
      else next.add(vendor);
      return next;
    });
  }

  const allOpen = rows.length > 0 && open.size === rows.length;
  const companyName = company?.name || company?.legalName || "Chef and Beyond";

  return createPortal(
    <div
      className="rebate-print-overlay fixed inset-0 z-[60] grid place-items-start justify-center overflow-y-auto bg-black/40 p-4"
      onClick={onClose}
    >
      <div className="rebate-print-inner w-full max-w-4xl" onClick={(e) => e.stopPropagation()}>
        <div className="no-print mb-3 flex flex-wrap items-center gap-3 rounded-lg bg-white p-3 shadow-lg">
          <span className="text-sm font-semibold">Print rebates — {title}</span>
          <span className="text-xs text-zinc-500">
            Click a vendor to show or hide its bills. What&apos;s open prints.
          </span>
          <div className="ml-auto flex gap-2">
            <button
              onClick={() => setOpen(allOpen ? new Set() : new Set(rows.map((r) => r.vendor)))}
              className="btn-secondary"
            >
              {allOpen ? "Hide all bills" : "Show all bills"}
            </button>
            <button onClick={() => window.print()} className="btn-primary">
              Print
            </button>
            <button onClick={onClose} className="btn-secondary">
              Close
            </button>
          </div>
        </div>

        <div
          id="rebate-print"
          className="rounded-lg bg-white p-8 text-[12px] leading-relaxed text-zinc-800 shadow-lg"
        >
          <header className="flex items-start justify-between gap-6 border-b-2 border-zinc-900 pb-3">
            <div>
              <h1 className="text-xl font-bold tracking-tight text-zinc-900">{companyName}</h1>
              {scopeLabel ? <p className="text-xs text-zinc-500">{scopeLabel}</p> : null}
            </div>
            <div className="text-right">
              <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-zinc-400">
                Rebates
              </p>
              <p className="mt-1 text-base font-semibold text-zinc-900">{title}</p>
              <p className="text-xs text-zinc-500">
                {fmtDay(range.from)} – {fmtDay(range.to)}
              </p>
              <p className="text-xs text-zinc-400">By purchase order date</p>
            </div>
          </header>

          {rows.length === 0 ? (
            <p className="py-10 text-center text-sm text-zinc-400">
              Nothing to print for this period.
            </p>
          ) : (
            <table className="mt-4 w-full text-[12px]">
              <thead className="border-b border-zinc-300 text-left text-[10px] uppercase tracking-wide text-zinc-500">
                <tr>
                  <th className="py-1.5">Vendor</th>
                  <th className="py-1.5 text-right">Bills</th>
                  <th className="py-1.5 text-right">Total paid</th>
                  <th className="py-1.5 text-right">Rebate %</th>
                  <th className="py-1.5 text-right">Rebate</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const isOpen = open.has(r.vendor);
                  return (
                    <Fragment key={r.vendor}>
                      <tr
                        onClick={() => toggle(r.vendor)}
                        className="cursor-pointer border-t border-zinc-200 font-semibold hover:bg-zinc-50"
                      >
                        <td className="py-1.5">
                          <span className="no-print mr-1.5 inline-block w-3 text-zinc-400">
                            {isOpen ? "▾" : "▸"}
                          </span>
                          {r.vendor}
                        </td>
                        <td className="py-1.5 text-right">{r.billCount}</td>
                        <td className="py-1.5 text-right">{formatMoney(r.paidCents)}</td>
                        <td className="py-1.5 text-right">{(r.rebateBps / 100).toFixed(2)}%</td>
                        <td className="py-1.5 text-right">{formatMoney(r.rebateCents)}</td>
                      </tr>
                      {isOpen && (
                        <tr>
                          <td colSpan={5} className="pb-2 pl-5">
                            <table className="w-full text-[11px] text-zinc-600">
                              <thead className="text-left text-[10px] uppercase tracking-wide text-zinc-400">
                                <tr>
                                  <th className="py-0.5">PO #</th>
                                  <th className="py-0.5">PO date</th>
                                  <th className="py-0.5">Bill #</th>
                                  <th className="py-0.5">Paid</th>
                                  <th className="py-0.5 text-right">Amount</th>
                                </tr>
                              </thead>
                              <tbody>
                                {r.bills.map((b) => (
                                  <tr key={b.id} className="border-t border-zinc-100">
                                    <td className="py-0.5 font-mono">{b.poNumber ?? "No PO"}</td>
                                    <td className="py-0.5">{formatDateOnly(b.poDate)}</td>
                                    <td className="py-0.5">
                                      {b.billNumber || "—"}
                                      {b.hasRebateAdjustment ? " (partial rebate)" : ""}
                                    </td>
                                    <td className="py-0.5">
                                      {b.paidAt ? new Date(b.paidAt).toLocaleDateString() : "—"}
                                    </td>
                                    <td className="py-0.5 text-right">
                                      {formatMoney(b.amountCents)}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-zinc-900 font-bold">
                  <td className="py-2">Total</td>
                  <td className="py-2 text-right">{totals.billCount}</td>
                  <td className="py-2 text-right">{formatMoney(totals.paidCents)}</td>
                  <td></td>
                  <td className="py-2 text-right">{formatMoney(totals.rebateCents)}</td>
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
