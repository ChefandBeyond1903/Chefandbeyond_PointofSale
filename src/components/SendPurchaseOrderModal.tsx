"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, ApiError } from "@/lib/client";

type Defaults = {
  configured: boolean;
  to: string;
  cc: string;
  subject: string;
  body: string;
  attachmentName: string;
};

/**
 * Preview of the purchase order email before it goes out: the PDF the vendor
 * will receive, plus the recipients, subject and body — all editable — and a
 * Send button.
 */
export function SendPurchaseOrderModal({
  poId,
  poNumber,
  onClose,
}: {
  poId: string;
  poNumber: string;
  /** `sent` is true when the email went out. */
  onClose: (sent: boolean) => void;
}) {
  const [d, setD] = useState<Defaults | null>(null);
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfError, setPdfError] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api<Defaults>(`/api/purchase-orders/${poId}/email`)
      .then((r) => {
        if (cancelled) return;
        setD(r);
        setTo(r.to);
        setCc(r.cc);
        setSubject(r.subject);
        setBody(r.body);
      })
      .catch((e) => !cancelled && setError(e instanceof ApiError ? e.message : "Could not load the email"));
    return () => {
      cancelled = true;
    };
  }, [poId]);

  useEffect(() => {
    let url: string | null = null;
    let cancelled = false;
    fetch(`/api/purchase-orders/${poId}/pdf`)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("pdf"))))
      .then((blob) => {
        if (cancelled) return;
        url = URL.createObjectURL(blob);
        setPdfUrl(url);
      })
      .catch(() => !cancelled && setPdfError(true));
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [poId]);

  async function send() {
    setError(null);
    setSending(true);
    try {
      await api(`/api/purchase-orders/${poId}/email`, {
        method: "POST",
        body: JSON.stringify({ to, cc, subject, body }),
      });
      setSent(true);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not send the email");
    } finally {
      setSending(false);
    }
  }

  return createPortal(
    <div className="no-print fixed inset-0 z-[70] grid place-items-center bg-black/40 p-4">
      <div className="card flex max-h-[94vh] w-full max-w-6xl flex-col p-5">
        <h2 className="mb-3 text-base font-semibold">
          {sent ? "Purchase order sent" : `Preview and send ${poNumber}`}
        </h2>
        {sent ? (
          <>
            <p className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">
              ✓ Sent to {to.trim()}. The purchase order is stamped as sent.
            </p>
            <button onClick={() => onClose(true)} className="btn-primary mt-4 w-full">
              Done
            </button>
          </>
        ) : (
          <>
            {d?.configured === false && (
              <p className="mb-3 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
                Email isn&rsquo;t set up on the server yet (BREVO_API_KEY / BREVO_SENDER_EMAIL).
              </p>
            )}
            {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="grid min-h-0 flex-1 gap-4 overflow-y-auto lg:grid-cols-2">
              <div className="flex min-h-[420px] flex-col">
                <div className="label">Attachment{d ? ` — ${d.attachmentName}` : ""}</div>
                {pdfError ? (
                  <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">Could not build the PDF preview.</p>
                ) : pdfUrl ? (
                  <iframe src={pdfUrl} title="Purchase order PDF" className="min-h-[420px] w-full flex-1 rounded border border-zinc-200" />
                ) : (
                  <p className="text-sm text-zinc-500">Building the PDF…</p>
                )}
              </div>
              <div className="flex flex-col">
                <label className="label">To</label>
                <input
                  className="input"
                  placeholder="vendor@example.com"
                  value={to}
                  onChange={(e) => setTo(e.target.value)}
                  disabled={!d}
                />
                <label className="label mt-3">CC</label>
                <input className="input" value={cc} onChange={(e) => setCc(e.target.value)} disabled={!d} />
                <label className="label mt-3">Subject</label>
                <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} disabled={!d} />
                <label className="label mt-3">Message</label>
                <textarea
                  className="input min-h-72 flex-1 font-mono text-[13px] leading-snug"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  disabled={!d}
                />
              </div>
            </div>
            <div className="mt-4 flex gap-2">
              <button onClick={() => onClose(false)} className="btn-secondary flex-1">
                Cancel
              </button>
              <button
                onClick={send}
                disabled={sending || !d || !to.trim() || !subject.trim() || !body.trim() || d.configured === false}
                className="btn-primary flex-1"
              >
                {sending ? "Sending…" : "Send"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
