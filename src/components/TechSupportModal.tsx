"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, describeApiError } from "@/lib/client";

type Item = {
  id: string;
  model: string;
  serialNumber: string;
  description: string;
  vendor: string;
  supportEmail: string;
  supportPhone: string;
};

const subjectFor = (item: Item, serial: string) =>
  `Technical support request — ${item.vendor ? `${item.vendor} ` : ""}Model ${item.model}${serial ? ` (S/N ${serial})` : ""}`;

/** Pick a unit on the invoice and email its brand's tech support about it. */
export function TechSupportModal({ saleId, onClose }: { saleId: string; onClose: () => void }) {
  const endpoint = `/api/sales/${saleId}/tech-support`;
  const [items, setItems] = useState<Item[] | null>(null);
  const [configured, setConfigured] = useState(true);
  const [itemId, setItemId] = useState("");
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [serial, setSerial] = useState("");
  const [subject, setSubject] = useState("");
  const [issue, setIssue] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function choose(item: Item) {
    setItemId(item.id);
    setTo(item.supportEmail);
    setSerial(item.serialNumber);
    setSubject(subjectFor(item, item.serialNumber));
  }

  useEffect(() => {
    api<{ configured: boolean; customerEmail: string; items: Item[] }>(endpoint)
      .then((r) => {
        setItems(r.items);
        setConfigured(r.configured);
        setCc(r.customerEmail);
        if (r.items.length === 1) choose(r.items[0]);
      })
      .catch((e) => setError(describeApiError(e, "Could not load the items")));
  }, [endpoint]);

  const item = items?.find((i) => i.id === itemId);

  async function send() {
    setError(null);
    setSending(true);
    try {
      await api(endpoint, {
        method: "POST",
        body: JSON.stringify({ itemId, to, cc, subject, serialNumber: serial, issue }),
      });
      setSent(true);
    } catch (e) {
      setError(describeApiError(e, "Could not send the email"));
    } finally {
      setSending(false);
    }
  }

  // Clicking outside doesn't close it, so a typed issue isn't lost.
  return createPortal(
    <div
      className="no-print fixed inset-0 z-[70] grid place-items-center overflow-y-auto bg-black/40 p-4"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="card max-h-[92vh] w-full max-w-lg overflow-y-auto p-5">
        <h2 className="mb-3 text-base font-semibold">Email tech support</h2>
        {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        {sent ? (
          <>
            <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">✓ Sent to {to}.</p>
            <button onClick={onClose} className="btn-primary mt-4 w-full">
              Done
            </button>
          </>
        ) : (
          <>
            {!configured && (
              <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Email isn&rsquo;t set up on the server yet.
              </p>
            )}
            <label className="label">Item</label>
            <select
              className="input"
              value={itemId}
              disabled={!items}
              onChange={(e) => {
                const next = items?.find((i) => i.id === e.target.value);
                if (next) choose(next);
              }}
            >
              <option value="" disabled>
                {items ? "Choose the unit…" : "Loading…"}
              </option>
              {items?.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.model} — {i.description}
                </option>
              ))}
            </select>

            {item && (
              <>
                <p className="mt-2 rounded-md bg-zinc-50 px-3 py-2 text-xs text-zinc-600">
                  <strong>Model # {item.model}</strong> · {item.vendor || "No brand on file"}
                  <br />
                  {item.description}
                  {item.supportPhone ? (
                    <>
                      <br />
                      Tech support phone: {item.supportPhone}
                    </>
                  ) : null}
                </p>

                <label className="label mt-3">Serial #</label>
                <input
                  className="input"
                  value={serial}
                  placeholder="Not on the invoice — type it if you have it"
                  onChange={(e) => {
                    setSerial(e.target.value);
                    setSubject(subjectFor(item, e.target.value.trim()));
                  }}
                />

                <label className="label mt-3">To (tech support)</label>
                <input className="input" value={to} onChange={(e) => setTo(e.target.value)} />
                {!item.supportEmail && (
                  <p className="mt-1 text-xs text-amber-700">
                    No tech support email is saved for {item.vendor || "this brand"}. Type it here, and add it under
                    Vendors so it fills in next time.
                  </p>
                )}

                <label className="label mt-3">CC (customer)</label>
                <input className="input" value={cc} onChange={(e) => setCc(e.target.value)} />
                <p className="mt-1 text-xs text-zinc-500">BCC: purchase@chefandbeyond.com</p>

                <label className="label mt-3">Subject</label>
                <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} />

                <label className="label mt-3">Issue</label>
                <textarea
                  className="input min-h-28"
                  value={issue}
                  onChange={(e) => setIssue(e.target.value)}
                  placeholder="Type what the customer says is wrong"
                />
                <p className="mt-1 text-xs text-zinc-500">
                  The email also includes the invoice number and date, and the customer&rsquo;s name, address and phone.
                </p>
              </>
            )}

            <div className="mt-4 flex gap-2">
              <button onClick={onClose} className="btn-secondary flex-1">
                Cancel
              </button>
              <button
                onClick={send}
                disabled={sending || !configured || !item || !to.trim() || !issue.trim() || !subject.trim()}
                className="btn-primary flex-1"
              >
                {sending ? "Sending…" : "Send email"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
