"use client";

import { useState } from "react";
import { CUSTOMER_TYPES } from "@/lib/customerLists";
import { US_STATE_CODES } from "@/lib/usStates";
import { formatPhone } from "@/lib/phone";

const empty = {
  name: "", company: "", customerType: "", email: "", phone: "",
  street: "", city: "", state: "", zip: "", notes: "", taxExemptClaim: false, website: "",
};

export function CustomerSignupForm({ storeId }: { storeId: string }) {
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const set = <K extends keyof typeof empty>(k: K, v: (typeof empty)[K]) => setF((c) => ({ ...c, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch("/api/customer-form", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...f, storeId }),
      });
      if (!res.ok) {
        const j = await res.json().catch(() => ({}));
        const first = j?.details?.fieldErrors && Object.values(j.details.fieldErrors as Record<string, string[]>)[0]?.[0];
        setError(first || j?.error || "Something went wrong. Please try again.");
        return;
      }
      setDone(true);
    } catch {
      setError("Couldn't connect. Check your internet and try again.");
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <div className="mb-5 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-email.png" alt="Chef and Beyond" className="mx-auto mb-3 h-14 w-auto" />
    </div>
  );

  if (done) {
    return (
      <div className="mx-auto w-full max-w-md p-5">
        {header}
        <div className="card p-8 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-green-100 text-2xl text-green-700">✓</div>
          <h1 className="text-xl font-semibold">Thank you!</h1>
          <p className="mt-2 text-sm text-zinc-600">Your information was saved. You&apos;re all set.</p>
          <button
            onClick={() => { setF(empty); setDone(false); }}
            className="btn-secondary mt-6"
          >
            Enter another customer
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-md p-5">
      {header}
      <form onSubmit={submit} className="card space-y-4 p-5">
        <div>
          <h1 className="text-xl font-semibold">Customer information</h1>
          <p className="mt-1 text-sm text-zinc-500">Please fill this out so we can set up your account.</p>
        </div>

        <div>
          <label className="label">Your name *</label>
          <input className="input" required autoComplete="name" value={f.name} onChange={(e) => set("name", e.target.value)} />
        </div>
        <div>
          <label className="label">Business name</label>
          <input className="input" autoComplete="organization" value={f.company} onChange={(e) => set("company", e.target.value)} />
        </div>
        <div>
          <label className="label">Type of business</label>
          <select className="input" value={f.customerType} onChange={(e) => set("customerType", e.target.value)}>
            <option value="">Select…</option>
            {CUSTOMER_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </div>
        <div>
          <label className="label">Phone *</label>
          <input
            className="input" type="tel" inputMode="tel" autoComplete="tel"
            value={f.phone} onChange={(e) => set("phone", formatPhone(e.target.value))}
          />
        </div>
        <div>
          <label className="label">Email</label>
          <input className="input" type="email" autoComplete="email" value={f.email} onChange={(e) => set("email", e.target.value)} />
        </div>

        <div>
          <label className="label">Street address</label>
          <input className="input" autoComplete="street-address" value={f.street} onChange={(e) => set("street", e.target.value)} />
        </div>
        <div className="grid grid-cols-6 gap-2">
          <div className="col-span-3">
            <label className="label">City</label>
            <input className="input" autoComplete="address-level2" value={f.city} onChange={(e) => set("city", e.target.value)} />
          </div>
          <div className="col-span-1">
            <label className="label">State</label>
            <select className="input px-1" autoComplete="address-level1" value={f.state} onChange={(e) => set("state", e.target.value)}>
              <option value="">—</option>
              {US_STATE_CODES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="col-span-2">
            <label className="label">ZIP</label>
            <input className="input" inputMode="numeric" autoComplete="postal-code" value={f.zip} onChange={(e) => set("zip", e.target.value)} />
          </div>
        </div>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox" className="mt-0.5 h-4 w-4"
            checked={f.taxExemptClaim} onChange={(e) => set("taxExemptClaim", e.target.checked)}
          />
          <span>My business is sales-tax exempt (we&apos;ll ask for your certificate).</span>
        </label>

        <div>
          <label className="label">Anything else we should know?</label>
          <textarea className="input min-h-20" value={f.notes} onChange={(e) => set("notes", e.target.value)} />
        </div>

        {/* Hidden from people; bots tend to fill it in. */}
        <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => set("website", e.target.value)} /></label>
        </div>

        {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className="btn-primary h-11 w-full text-base disabled:opacity-60">
          {busy ? "Saving…" : "Save"}
        </button>
      </form>
    </div>
  );
}
