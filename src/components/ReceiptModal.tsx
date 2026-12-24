"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "@/lib/client";
import { formatBps, formatMoney } from "@/lib/money";
import { formatDateOnly } from "@/lib/date";
import { printThermalRoll } from "@/lib/printThermal";
import { fetchInvoicePdfFile, isTouchDevice, sharePdfToPrint, useLockBodyScroll } from "@/lib/phonePrint";
import { PrintPaperToggle, usePrintPaper } from "@/components/PrintPaperToggle";
import type { Company, Quote, Sale } from "@/lib/types";
import { invoiceParties, type PartyBlock } from "@/lib/invoiceParties";

import { INVOICE_FINE_PRINT } from "@/lib/invoiceFinePrint";
import { QuoteTerms } from "@/components/QuoteTerms";
import { SendInvoiceEmailModal } from "@/components/SendInvoiceEmailModal";
import { modelFromSku } from "@/lib/modelNumber";

export { INVOICE_FINE_PRINT };

/**
 * The printable receipt / invoice for one completed sale. Pass a loaded `sale`,
 * or a `saleId` to have it fetched (used for re-printing from an invoice list).
 * Print CSS keys off `#receipt`, so `window.print()` prints only this.
 */
export function ReceiptModal({
  sale: saleProp,
  saleId,
  company: companyProp,
  onClose,
  closeLabel = "Close",
}: {
  sale?: Sale;
  saleId?: string;
  company?: Company | null;
  onClose: () => void;
  closeLabel?: string;
}) {
  const [sale, setSale] = useState<Sale | null>(saleProp ?? null);
  const [company, setCompany] = useState<Company | null>(companyProp ?? null);
  const [error, setError] = useState<string | null>(null);
  const [paper, setPaper] = usePrintPaper();
  const [emailOpen, setEmailOpen] = useState(false);
  useLockBodyScroll();
  // On a phone the PDF is fetched ahead of time so Print can open the share sheet
  // straight from the tap (iOS only allows that inside the tap itself).
  const [phonePdf, setPhonePdf] = useState<File | null>(null);
  const saleKey = sale?.id;
  const saleLabel = sale ? String(sale.websiteOrderNumber || sale.number) : "";
  useEffect(() => {
    if (!saleKey || !isTouchDevice()) return;
    let alive = true;
    fetchInvoicePdfFile(saleKey, `Invoice-${saleLabel.replace(/[^A-Za-z0-9-]/g, "")}.pdf`)
      .then((f) => alive && setPhonePdf(f))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [saleKey, saleLabel]);

  useEffect(() => {
    if (saleProp || !saleId) return;
    let alive = true;
    api<{ sale: Sale }>(`/api/sales/${saleId}`)
      .then((r) => alive && setSale(r.sale))
      .catch(() => alive && setError("Could not load this invoice."));
    return () => {
      alive = false;
    };
  }, [saleId, saleProp]);

  useEffect(() => {
    if (companyProp !== undefined) return;
    let alive = true;
    api<{ company: Company }>("/api/company")
      .then((r) => alive && setCompany(r.company))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [companyProp]);

  // Portal straight onto <body> (see globals.css) so printing isn't fighting
  // the rest of the page's layout for space; this is only ever rendered
  // client-side in response to a user action (never part of SSR output).
  return createPortal(
    <div
      className="receipt-modal-overlay fixed inset-0 z-[60] grid place-items-center overflow-y-auto overscroll-contain bg-black/40 p-4"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        className={`receipt-modal-card card mx-auto max-h-[92dvh] w-full overflow-x-hidden overflow-y-auto overscroll-contain p-3 sm:p-6 ${
          paper === "full" ? "max-w-xl" : "max-w-sm"
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="receipt-modal-inner w-full">
          {!sale ? (
            <p className="py-8 text-center text-sm text-zinc-500">
              {error ?? "Loading invoice…"}
            </p>
          ) : (
            <div
              id="receipt"
              className={`mx-auto rounded-md border border-zinc-200 p-3 font-mono text-xs sm:p-4 receipt-${paper}`}
            >
              <ReceiptBody sale={sale} company={company} paper={paper} />
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <PrintPaperToggle value={paper} onChange={setPaper} />
            <div className="ml-auto flex flex-1 gap-2">
              <button
                onClick={() => {
                  if (isTouchDevice() && sale) {
                    void sharePdfToPrint(phonePdf, `/api/sales/${sale.id}/pdf`);
                  } else if (paper === "thermal") {
                    printThermalRoll(document.getElementById("receipt"));
                  } else if (sale) {
                    // Full page: open the PDF (same design) and print from its viewer —
                    // the browser's own page-print preview could hang on this layout.
                    window.open(`/api/sales/${sale.id}/pdf`, "_blank", "noopener");
                  } else {
                    window.print();
                  }
                }}
                disabled={!sale}
                className="btn-secondary flex-1"
              >
                Print
              </button>
              <a
                href={sale ? `/api/sales/${sale.id}/pdf` : undefined}
                target="_blank"
                rel="noopener noreferrer"
                className={`btn-secondary flex-1 text-center ${sale ? "" : "pointer-events-none opacity-50"}`}
              >
                PDF
              </a>
              <button
                onClick={() => setEmailOpen(true)}
                disabled={!sale}
                className="btn-secondary flex-1"
              >
                Email
              </button>
              <button onClick={onClose} className="btn-primary flex-1">
                {closeLabel}
              </button>
            </div>
          </div>
        </div>
      </div>
      {emailOpen && sale && (
        <SendInvoiceEmailModal
          saleId={sale.id}
          label={sale.websiteOrderNumber || `#${sale.number}`}
          defaultTo={sale.customerEmailSnapshot ?? ""}
          onClose={() => setEmailOpen(false)}
        />
      )}
    </div>,
    document.body
  );
}

/** "Visa •••• 4242" when the sale was paid on a card reader, else null. */
function cardLabel(sale: { paymentMethod: string; payments?: { method: string; cardBrand?: string; cardLast4?: string }[] }): string | null {
  if (sale.paymentMethod !== "CARD") return null;
  const p = sale.payments?.find((x) => x.method === "CARD" && x.cardLast4);
  if (!p) return null;
  return `${p.cardBrand || "Card"} •••• ${p.cardLast4}`;
}


type SignatureInfo = { url: string; signedAt: string; signedByName: string };

function PartyLines({ title, p }: { title: string; p: PartyBlock }) {
  return (
    <div className="min-w-0 break-words">
      <div className="mb-1 text-[11px] font-bold tracking-wide">{title}</div>
      {p.business ? <div className="font-semibold">{p.business}</div> : null}
      {p.label ? <div>{p.label}</div> : null}
      {p.contact ? <div>Attn: {p.contact}</div> : null}
      {p.phone ? <div>{p.phone}</div> : null}
      {p.address ? <div>{p.address}</div> : null}
    </div>
  );
}

/** Full-page invoice: red QuickBooks-style layout with Bill To / Ship To. */
export function FullInvoice({
  sale: saleProp,
  quote,
  company,
  signature = null,
  finePrint = INVOICE_FINE_PRINT,
}: {
  sale: Sale | null;
  /** Render a quote instead of an invoice (same layout, no payment/due info). */
  quote?: Quote;
  company: Company | null;
  signature?: SignatureInfo | null;
  finePrint?: string;
}) {
  const isQuote = !!quote;
  const sale = (quote ?? saleProp) as Sale;
  const { bill, ship } = invoiceParties(sale);
  const red = "bg-[#3d8b2f] text-white";
  const cols = "grid-cols-[minmax(0,4rem)_minmax(0,1fr)_1.5rem_3.75rem_4.25rem] sm:grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)_2.5rem_5rem_6rem]";
  const created = new Date(sale.createdAt).toLocaleDateString("en-US", { timeZone: "America/Chicago" });
  const owing = !isQuote && sale.status === "INVOICED" && (sale.amountPaidCents ?? 0) < sale.totalCents;
  const balance = sale.totalCents - (sale.amountPaidCents ?? 0);
  const listSub = sale.listSubtotalCents || sale.subtotalCents;
  const saved = listSub - (sale.subtotalCents - sale.discountCents);
  return (
    <div className="inv-full font-sans text-[11px] leading-snug text-zinc-900">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-semibold">{sale.storeNameSnapshot || company?.name || "Chef and Beyond"}</div>
          {(sale.storeAddressSnapshot || company?.address) && <div>{sale.storeAddressSnapshot || company?.address}</div>}
          {(sale.storePhoneSnapshot || company?.phone) && <div>{sale.storePhoneSnapshot || company?.phone}</div>}
          {(sale.storeEmailSnapshot || company?.email) && <div>{sale.storeEmailSnapshot || company?.email}</div>}
        </div>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/logo-header.webp"
          alt="Chef and Beyond"
          style={{ height: 56, width: "auto" }}
          onError={(e) => {
            e.currentTarget.style.display = "none";
          }}
        />
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-[1fr_13.5rem]">
        <div className="grid grid-cols-2 gap-3">
          <PartyLines title="BILL TO" p={bill} />
          <PartyLines title="SHIP TO" p={ship} />
        </div>
        <div className="space-y-1.5 text-[11px]">
          <div className={`${red} px-2 py-1.5 text-sm font-bold`}>
            {isQuote ? `QUOTE Q-${sale.number}` : `INVOICE ${sale.websiteOrderNumber || sale.number}`}
          </div>
          <div className={`${red} px-2 py-1.5`}>
            <b>DATE</b> {created}
            {isQuote ? (
              <>
                {"  "}
                <b>VALID UNTIL</b>{" "}
                {new Date(new Date(sale.createdAt).getTime() + 30 * 86400000).toLocaleDateString("en-US", { timeZone: "America/Chicago" })}
              </>
            ) : sale.termsSnapshot || !sale.dueDate ? (
              <>
                {"  "}
                <b>TERMS</b> {sale.termsSnapshot || "Due on receipt"}
              </>
            ) : null}
          </div>
          {!isQuote && (
            <div className={`${red} px-2 py-1.5`}>
              <b>DUE DATE</b> {sale.dueDate ? formatDateOnly(sale.dueDate) : created}
            </div>
          )}
          {sale.customerTaxExemptSnapshot ? <div className="text-zinc-500">Tax-exempt sale</div> : null}
        </div>
      </div>
      <div className="mt-3 h-1 bg-[#3d8b2f] sm:w-[calc(100%-14.5rem)]" />
      {sale.note ? <p className="mt-2 whitespace-pre-line text-zinc-600">{sale.note}</p> : null}

      <div className="mt-5">
        <div className={`grid ${cols} gap-x-1.5 px-2 sm:gap-x-2 py-1.5 text-[10px] font-bold uppercase ${red}`}>
          <span>Model #</span>
          <span>Description</span>
          <span className="text-right">Qty</span>
          <span className="text-right">Rate</span>
          <span className="text-right">Amount</span>
        </div>
        {sale.items.map((it) => {
          const net = it.unitPriceCents * it.quantity - it.discountCents;
          return (
            <div key={it.id} className="receipt-line border-b border-zinc-300 px-2 py-1.5">
              <div className={`grid ${cols} items-start gap-x-1.5 sm:gap-x-2`}>
                <span className="break-words font-semibold">{modelFromSku(it.skuSnapshot)}</span>
                <span className="break-words">{it.nameSnapshot}</span>
                <span className="text-right">{it.quantity}</span>
                <span className="whitespace-nowrap text-right">{formatMoney(it.unitPriceCents)}</span>
                <span className="whitespace-nowrap text-right">{formatMoney(net)}</span>
              </div>
              {it.discountCents > 0 && (
                <div className="text-[10px] text-zinc-500">Discount on this line: − {formatMoney(it.discountCents)}</div>
              )}
              {it.serialNumber ? <div className="text-[10px] text-zinc-500">S/N: {it.serialNumber}</div> : null}
            </div>
          );
        })}
      </div>

      <div className="receipt-line mt-4 grid items-start gap-4 sm:grid-cols-2">
        <p className="order-2 text-[10px] leading-snug sm:order-1">{finePrint}</p>
        <div className="order-1 sm:order-2">
          <div className="space-y-0.5 px-2">
            <div className="flex justify-between"><span>SUBTOTAL</span><span>{formatMoney(sale.subtotalCents)}</span></div>
            {sale.discountCents !== 0 && (
              <div className="flex justify-between"><span>DISCOUNT</span><span>−{formatMoney(sale.discountCents)}</span></div>
            )}
            <div className="flex justify-between">
              <span>TAX{sale.taxRateBps ? ` (${formatBps(sale.taxRateBps)}${isQuote ? " est." : ""})` : isQuote ? " (est.)" : ""}</span>
              <span>{formatMoney(sale.taxCents)}</span>
            </div>
            {sale.shippingCents > 0 && (
              <div className="flex justify-between"><span>SHIPPING</span><span>{formatMoney(sale.shippingCents)}</span></div>
            )}
            <div className="flex justify-between"><span>TOTAL</span><span>{formatMoney(sale.totalCents)}</span></div>
            {owing && (sale.amountPaidCents ?? 0) > 0 && (
              <div className="flex justify-between"><span>PAID</span><span>−{formatMoney(sale.amountPaidCents ?? 0)}</span></div>
            )}
            {!owing && !isQuote && (
              <div className="flex justify-between text-zinc-600">
                <span>
                  {sale.paymentMethod === "CHECK" && sale.checkNumber
                    ? `Check #${sale.checkNumber}`
                    : (cardLabel(sale) ?? sale.paymentMethod)}
                </span>
                <span>{formatMoney(sale.tenderedCents)}</span>
              </div>
            )}
          </div>
          <div className={`mt-1.5 flex items-center justify-between px-2 py-2 ${owing || isQuote ? red : "bg-[#3d8b2f] text-white"}`}>
            <span>{isQuote ? "ESTIMATED TOTAL" : owing ? "TOTAL DUE" : "PAID IN FULL"}</span>
            <span className="text-base font-bold">{formatMoney(owing ? balance : sale.totalCents)}</span>
          </div>
          {saved > 0 && (
            <p className="mt-1 text-right font-semibold">
              You saved {formatMoney(saved)}
              {listSub > 0 ? ` (${Math.round((saved / listSub) * 100)}% off)` : ""}
            </p>
          )}
        </div>
      </div>

      {signature && (
        <div className="receipt-line mt-4">
          <p className="text-zinc-500">Customer received the item(s):</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={signature.url} alt="Customer signature" style={{ height: 56, width: "auto" }} />
          <p className="text-[10px] text-zinc-500">
            {signature.signedByName ? `Signed by ${signature.signedByName} — ` : "Signed — "}
            {new Date(signature.signedAt).toLocaleString()}
          </p>
        </div>
      )}
      <p className="mt-4 font-bold text-[#3d8b2f]">{isQuote ? "Thank you for your interest!" : "Thank you for your business!"}</p>
      {isQuote && <QuoteTerms />}
    </div>
  );
}

/**
 * The receipt/invoice content, without the outer printable wrapper — shared
 * by the single-sale ReceiptModal (which wraps it in #receipt) and
 * BulkReceiptModal (which prints several at once, one per page).
 */
export function ReceiptBody({
  sale,
  company,
  paper = "thermal",
}: {
  sale: Sale;
  company: Company | null;
  paper?: "thermal" | "full";
}) {
  // Pulled in once per print target so a delivered invoice shows proof the
  // customer received the item(s) right on the printed copy. A short-lived
  // signed URL (private storage) — fetched here so it's already resolved by
  // the time someone actually clicks Print from the on-screen preview.
  const [signature, setSignature] = useState<{
    url: string;
    signedAt: string;
    signedByName: string;
  } | null>(null);
  useEffect(() => {
    let alive = true;
    api<{ signatureUrl: string | null; signedAt: string | null; signedByName: string }>(
      `/api/sales/${sale.id}/signature`,
    )
      .then((r) => {
        if (alive && r.signatureUrl && r.signedAt) {
          setSignature({ url: r.signatureUrl, signedAt: r.signedAt, signedByName: r.signedByName });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sale.id]);

  if (paper === "full") return <FullInvoice sale={sale} company={company} signature={signature} />;

  return (
    <>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/logo-header.webp"
        alt="Chef and Beyond"
        className="mx-auto mb-2 h-10 w-auto"
        onError={(e) => {
          e.currentTarget.style.display = "none";
        }}
      />
      {sale.storeNameSnapshot ? (
        <p className="text-center text-zinc-500">{sale.storeNameSnapshot}</p>
      ) : null}
      {(sale.storeAddressSnapshot || company?.address) && (
        <p className="text-center text-zinc-500">
          {sale.storeAddressSnapshot || company?.address}
        </p>
      )}
      {(sale.storePhoneSnapshot || company?.phone) && (
        <p className="text-center text-zinc-500">
          {sale.storePhoneSnapshot || company?.phone}
        </p>
      )}
      <p className="text-center text-zinc-500">
        Sale {sale.websiteOrderNumber || `#${sale.number}`}
      </p>
      <p className="text-center text-zinc-500">{new Date(sale.createdAt).toLocaleString()}</p>
      {sale.salesperson?.name ? (
        <p className="text-center text-zinc-500">Served by: {sale.salesperson.name}</p>
      ) : null}
      {sale.customerCompanySnapshot || sale.customerNameSnapshot ? (
        <p className="text-center text-zinc-500">
          Customer: {sale.customerCompanySnapshot || sale.customerNameSnapshot}
          {sale.customerCompanySnapshot &&
          sale.customerNameSnapshot &&
          sale.customerNameSnapshot !== sale.customerCompanySnapshot
            ? ` (${sale.customerNameSnapshot})`
            : ""}
          {sale.customerLocationSnapshot ? ` — ${sale.customerLocationSnapshot}` : ""}
        </p>
      ) : null}
      {sale.customerLocationSnapshot && sale.customerAddressSnapshot ? (
        <p className="text-center text-zinc-500">{sale.customerAddressSnapshot}</p>
      ) : null}
      {sale.dueDate ? (
        <p className="text-center text-zinc-500">
          {sale.termsSnapshot ? `${sale.termsSnapshot} — ` : ""}Due {formatDateOnly(sale.dueDate)}
        </p>
      ) : null}
      {sale.customerTaxExemptSnapshot ? (
        <p className="text-center text-zinc-500">Tax-exempt sale</p>
      ) : null}
      {sale.note ? (
        <p className="mt-1 whitespace-pre-line text-center text-zinc-600">{sale.note}</p>
      ) : null}
      <hr className="my-2 border-dashed" />
      {/* Line items as columns. Full page: Qty | Model # | Description | Rate |
          Amount. Narrow receipt: Qty | Description (model # and rate underneath) | Amount, so
          the amount column is as wide as its number needs. */}
      {(() => {
        const full = false as boolean;
        const cols = full
          ? "grid-cols-[1.75rem_minmax(0,4.5rem)_minmax(0,1fr)_4rem_4.75rem] sm:grid-cols-[2.5rem_minmax(5rem,9rem)_minmax(0,1fr)_6rem_7rem]"
          : "grid-cols-[1.5rem_minmax(0,1fr)_auto]";
        const head = "text-[10px] font-semibold uppercase tracking-wide text-zinc-500";
        return (
          <div>
            <div className={`grid ${cols} gap-x-2 pb-1 ${head} ${full ? "border-b border-zinc-300" : "border-b-2 border-solid border-black"}`}>
              <span>Qty</span>
              {full && <span>Model #</span>}
              <span>Description</span>
              {full && <span className="text-right">Rate</span>}
              <span className="text-right">Amount</span>
            </div>
            {sale.items.map((it) => {
              // What the customer is actually charged for this line, before tax
              // (tax is its own line below, same as the totals) — not
              // lineTotalCents, which has that line's share of tax folded in and
              // can read as "more than the discounted price" once it is.
              const netCents = it.unitPriceCents * it.quantity - it.discountCents;
              return (
                <div key={it.id} className={`receipt-line py-1 ${full ? "border-b border-dotted border-zinc-200" : "border-b border-dashed border-black py-1.5"}`}>
                  <div className={`grid ${cols} items-start gap-x-2`}>
                    <span>{it.quantity}</span>
                    {full && <span className="break-words">{modelFromSku(it.skuSnapshot) || "—"}</span>}
                    <span className="break-words">
                      {it.nameSnapshot}
                      {!full && it.skuSnapshot ? (
                        <span className="block text-[10px] text-zinc-500">Model: {modelFromSku(it.skuSnapshot)}</span>
                      ) : null}
                      {!full && (
                        <span className="block text-[10px] text-zinc-500">
                          Rate {formatMoney(it.unitPriceCents)}
                        </span>
                      )}
                    </span>
                    {full && <span className="whitespace-nowrap text-right">{formatMoney(it.unitPriceCents)}</span>}
                    <span className="whitespace-nowrap text-right">{formatMoney(netCents)}</span>
                  </div>
                  {it.discountCents > 0 && (
                    <div className="flex justify-between text-[10px] text-zinc-500">
                      <span>Discount on this line</span>
                      <span>− {formatMoney(it.discountCents)}</span>
                    </div>
                  )}
                  {it.serialNumber ? (
                    <div className="text-[10px] text-zinc-500">S/N: {it.serialNumber}</div>
                  ) : null}
                </div>
              );
            })}
          </div>
        );
      })()}
      <hr className="my-2 border-dashed" />
      <div className="flex justify-between">
        <span>Subtotal</span>
        <span>{formatMoney(sale.subtotalCents)}</span>
      </div>
      {sale.discountCents !== 0 && (
        <div className="flex justify-between">
          <span>Discount</span>
          <span>− {formatMoney(sale.discountCents)}</span>
        </div>
      )}
      <div className="flex justify-between">
        <span>Tax{sale.taxRateBps ? ` (${formatBps(sale.taxRateBps)})` : ""}</span>
        <span>{formatMoney(sale.taxCents)}</span>
      </div>
      {sale.shippingCents > 0 && (
        <div className="flex justify-between">
          <span>Shipping</span>
          <span>{formatMoney(sale.shippingCents)}</span>
        </div>
      )}
      <div className="flex justify-between font-bold">
        <span>Total</span>
        <span>{formatMoney(sale.totalCents)}</span>
      </div>
      {sale.status === "INVOICED" && (sale.amountPaidCents ?? 0) < sale.totalCents ? (
        <>
          <div className="flex justify-between">
            <span>{(sale.amountPaidCents ?? 0) > 0 ? "Deposit paid" : "Paid"}</span>
            <span>{formatMoney(sale.amountPaidCents ?? 0)}</span>
          </div>
          <div className="flex justify-between font-bold">
            <span>Balance due</span>
            <span>{formatMoney(sale.totalCents - (sale.amountPaidCents ?? 0))}</span>
          </div>
          {sale.dueDate ? (
            <div className="flex justify-between">
              <span>Due by</span>
              <span>{formatDateOnly(sale.dueDate)}</span>
            </div>
          ) : null}
        </>
      ) : (
        <div className="flex justify-between">
          <span>
            {sale.paymentMethod === "CHECK" && sale.checkNumber
              ? `Check #${sale.checkNumber}`
              : (cardLabel(sale) ?? sale.paymentMethod)}
          </span>
          <span>{formatMoney(sale.tenderedCents)}</span>
        </div>
      )}
      {sale.changeCents > 0 && (
        <div className="flex justify-between">
          <span>Change</span>
          <span>{formatMoney(sale.changeCents)}</span>
        </div>
      )}
      <p className="mt-3 text-center text-zinc-500">Thank you!</p>
      {(() => {
        const listSub = sale.listSubtotalCents || sale.subtotalCents;
        const saved = listSub - (sale.subtotalCents - sale.discountCents);
        if (saved <= 0) return null;
        return (
          <p className="mt-1 text-center font-bold">
            You saved {formatMoney(saved)}
            {listSub > 0 ? ` (${Math.round((saved / listSub) * 100)}% off)` : ""}
          </p>
        );
      })()}
      {signature && (
        <>
          <hr className="my-2 border-dashed" />
          <p className="text-center text-zinc-500">Customer received the item(s):</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={signature.url}
            alt="Customer signature"
            className="mx-auto mt-1 h-14 w-auto"
          />
          <p className="text-center text-[10px] text-zinc-500">
            {signature.signedByName ? `Signed by ${signature.signedByName} — ` : "Signed — "}
            {new Date(signature.signedAt).toLocaleString()}
          </p>
        </>
      )}
      <hr className="my-2 border-dashed" />
      <p className="text-[10px] leading-snug text-zinc-500">{INVOICE_FINE_PRINT}</p>
    </>
  );
}
