"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { MoneyInput } from "@/components/MoneyInput";

/** Emails one invoice to a customer through the server (Brevo). */
export function SendInvoiceEmailModal({
  saleId,
  label,
  defaultTo = "",
  onClose,
  kind = "invoice",
  specSheets = false,
  reminder = false,
}: {
  /** The sale's id — or the quote's id when kind is "quote". */
  saleId: string;
  label: string;
  defaultTo?: string;
  onClose: () => void;
  kind?: "invoice" | "quote";
  /** Quote only: append each item's spec sheet from chefandbeyond.com. */
  specSheets?: boolean;
  /** Invoice only: send it worded as a payment reminder. */
  reminder?: boolean;
}) {
  const endpoint = kind === "quote" ? `/api/quotes/${saleId}/email` : `/api/sales/${saleId}/email`;
  const [to, setTo] = useState(defaultTo);
  const [message, setMessage] = useState("");
  const [balance, setBalance] = useState(0);
  const [deposit, setDeposit] = useState(0); // 0 = ask for the whole balance
  const [card, setCard] = useState(true);
  const [bank, setBank] = useState(true);
  const payMethods = card && bank ? "any" : card ? "card" : bank ? "bank" : "none";
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [specNote, setSpecNote] = useState<string | null>(null);

  useEffect(() => {
    api<{ configured: boolean; balanceCents?: number }>(endpoint)
      .then((r) => {
        setConfigured(r.configured);
        setBalance(r.balanceCents ?? 0);
      })
      .catch(() => setConfigured(null));
  }, [endpoint]);

  async function send() {
    setError(null);
    setSending(true);
    try {
      const res = await api<{
        specSheets?: { included: number; missing: string[]; asLinks: boolean };
      }>(endpoint, {
        method: "POST",
        body: JSON.stringify({
          to: to.trim(),
          message: message.trim() || undefined,
          ...(reminder ? { reminder: true } : {}),
          ...(balance > 0 ? { payMethods } : {}),
          ...(deposit && payMethods !== "none" ? { depositCents: deposit } : {}),
          ...(kind === "quote" && specSheets ? { specSheets: true } : {}),
        }),
      });
      const sp = res.specSheets;
      if (sp) {
        const parts = [
          sp.included
            ? `${sp.included} spec sheet${sp.included === 1 ? "" : "s"} ${sp.asLinks ? "sent as links (too large to attach)" : "attached"}.`
            : "No spec sheets were found for these items.",
        ];
        if (sp.included && sp.missing.length) parts.push(`No spec sheet found for: ${sp.missing.join(", ")}.`);
        setSpecNote(parts.join(" "));
      }
      setSent(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not send the email");
    } finally {
      setSending(false);
    }
  }

  return createPortal(
    <div
      className="no-print fixed inset-0 z-[70] grid place-items-center bg-black/40 p-4"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="card w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-3 text-base font-semibold">
          {reminder ? "Payment reminder for" : "Email"} {kind} {label}
        </h2>
        {sent ? (
          <>
            <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">
              ✓ Sent to {to.trim()}.
            </p>
            {specNote && <p className="mt-2 text-xs text-zinc-600">{specNote}</p>}
            <button onClick={onClose} className="btn-primary mt-4 w-full">
              Done
            </button>
          </>
        ) : (
          <>
            {configured === false && (
              <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Email isn&rsquo;t set up on the server yet (BREVO_API_KEY / BREVO_SENDER_EMAIL).
              </p>
            )}
            {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <label className="label">To</label>
            <input
              className="input"
              type="email"
              autoFocus
              placeholder="customer@example.com"
              value={to}
              onChange={(e) => setTo(e.target.value)}
            />
            {balance > 0 && (
              <>
                <p className="label mt-3">Customer can pay by</p>
                <div className="flex gap-4 text-sm">
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={card} onChange={(e) => setCard(e.target.checked)} />
                    Credit / debit card
                  </label>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={bank} onChange={(e) => setBank(e.target.checked)} />
                    Bank (ACH)
                  </label>
                </div>
                <label className="label mt-3">Deposit amount (optional)</label>
                <MoneyInput cents={deposit} onCentsChange={setDeposit} placeholder="Leave blank for full balance" />
                <p className="mt-1 text-xs text-zinc-500">
                  {payMethods === "none"
                    ? "No Pay button will be in the email."
                    : deposit > balance
                    ? `That's more than the ${formatMoney(balance)} owed.`
                    : `The Pay button will charge ${formatMoney(deposit || balance)} of ${formatMoney(balance)} owed.`}
                </p>
              </>
            )}
            <label className="label mt-3">Message (optional)</label>
            <textarea
              className="input min-h-20"
              placeholder={kind === "quote" ? "Added above the quote, e.g. “Here’s the quote we discussed.”" : "Added above the invoice, e.g. “Thanks for your order!”"}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
            />
            <div className="mt-4 flex gap-2">
              <button onClick={onClose} className="btn-secondary flex-1">
                Cancel
              </button>
              <button
                onClick={send}
                disabled={sending || !to.trim() || configured === false || (balance > 0 && deposit > balance)}
                className="btn-primary flex-1"
              >
                {sending ? "Sending…" : reminder ? "Send reminder" : "Send"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
