"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { formatMoney, formatBps } from "@/lib/money";
import { MoneyInput } from "@/components/MoneyInput";
import { PercentInput } from "@/components/PercentInput";
import { PhoneInput } from "@/components/PhoneInput";
import { ListHeader, SearchBox } from "@/components/ListToolbar";
import { LoadingRow, EmptyRow } from "@/components/TableState";
import { consignmentTerms } from "@/lib/consignment";

type Consignor = {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  notes: string;
  _count?: { agreements: number };
};
type AgreementRow = {
  id: string;
  number: number;
  status: string;
  agreementDate: string;
  commissionBps: number;
  consignor: { id: string; name: string };
  items: { quantity: number; priceCents: number }[];
  actionCount?: number;
};
type DetailItem = {
  id: string;
  modelNumber: string;
  description: string;
  quantity: number;
  priceCents: number;
  qtySold: number;
  onHand: number;
  saleCents: number;
  payoutCents: number;
  payAfter: string | null;
  currentPriceCents: number;
  suggestedPct: number;
  suggestedPriceCents: number;
  reductionDue: boolean;
  needsDecision: boolean;
  daysListed: number;
};
type Payout = { id: string; amountCents: number; paidAt: string; method: string; note: string };
type Detail = {
  id: string;
  number: number;
  status: string;
  agreementDate: string;
  commissionBps: number;
  notes: string;
  consignor: Consignor;
  items: DetailItem[];
  payouts: Payout[];
  paidCents: number;
};
type Line = { modelNumber: string; description: string; quantity: number; priceCents: number };
type Store = { id: string; name: string };

const blankLine = (): Line => ({ modelNumber: "", description: "", quantity: 1, priceCents: 0 });
const blankConsignor = { name: "", phone: "", email: "", address: "", notes: "" };
const today = () => new Date().toISOString().slice(0, 10);
const fmtDate = (d: string | Date) =>
  new Date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

export function ConsignmentView({ canManage, isAdmin = false, storeId }: { canManage: boolean; isAdmin?: boolean; storeId?: string }) {
  const [tab, setTab] = useState<"agreements" | "consignors">("agreements");
  const [q, setQ] = useState("");
  const [agreements, setAgreements] = useState<AgreementRow[]>([]);
  const [consignors, setConsignors] = useState<Consignor[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editingConsignor, setEditingConsignor] = useState<(typeof blankConsignor & { id?: string }) | null>(null);
  const [newAgreement, setNewAgreement] = useState(false);
  const [detail, setDetail] = useState<Detail | null>(null);

  const load = useCallback(async () => {
    try {
      const [a, c, s] = await Promise.all([
        api<{ agreements: AgreementRow[] }>("/api/consignments"),
        api<{ consignors: Consignor[] }>("/api/consignors"),
        api<{ stores: Store[] }>("/api/stores"),
      ]);
      setAgreements(a.agreements);
      setConsignors(c.consignors);
      setStores(s.stores);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load consignments");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    load();
  }, [load]);

  const term = q.trim().toLowerCase();
  const shownAgreements = useMemo(
    () =>
      agreements.filter((a) => !term || a.consignor.name.toLowerCase().includes(term) || `con-${a.number}`.includes(term)),
    [agreements, term],
  );
  const shownConsignors = useMemo(
    () =>
      consignors.filter(
        (c) => !term || [c.name, c.phone, c.email].some((v) => v.toLowerCase().includes(term)),
      ),
    [consignors, term],
  );

  async function openAgreement(id: string) {
    try {
      const r = await api<{ agreement: Detail }>(`/api/consignments/${id}`);
      setDetail(r.agreement);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not open the agreement");
    }
  }

  return (
    <div className="w-full flex-1 p-4">
      <ListHeader title="Consignment">
        <div className="flex rounded-lg border border-zinc-200 bg-white p-0.5 text-sm">
          {(["agreements", "consignors"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={`rounded-md px-3 py-1 ${tab === t ? "bg-zinc-900 text-white" : "text-zinc-600"}`}
            >
              {t === "agreements" ? "Agreements" : "Consignors"}
            </button>
          ))}
        </div>
        <SearchBox value={q} onChange={setQ} placeholder={tab === "agreements" ? "Search consignor or CON-#…" : "Search consignors…"} />
        <button
          onClick={() => (tab === "agreements" ? setNewAgreement(true) : setEditingConsignor({ ...blankConsignor }))}
          className="btn-primary ml-auto"
        >
          {tab === "agreements" ? "+ New consignment" : "+ New consignor"}
        </button>
      </ListHeader>

      {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {tab === "agreements" ? (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-4 py-2.5">Agreement</th>
                <th className="px-4 py-2.5">Date</th>
                <th className="px-4 py-2.5">Consignor</th>
                <th className="px-4 py-2.5 text-right">Pieces</th>
                <th className="px-4 py-2.5 text-right">Asking total</th>
                <th className="px-4 py-2.5 text-right">Commission</th>
                <th className="px-4 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {loading ? (
                <LoadingRow colSpan={7} />
              ) : shownAgreements.length === 0 ? (
                <EmptyRow colSpan={7}>No consignment agreements yet</EmptyRow>
              ) : (
                shownAgreements.map((a) => (
                  <tr key={a.id} onClick={() => openAgreement(a.id)} className="cursor-pointer hover:bg-zinc-50">
                    <td className="px-4 py-2.5 font-medium">CON-{a.number}</td>
                    <td className="px-4 py-2.5 text-zinc-500">{fmtDate(a.agreementDate)}</td>
                    <td className="px-4 py-2.5">{a.consignor.name}</td>
                    <td className="px-4 py-2.5 text-right">{a.items.reduce((n, i) => n + i.quantity, 0)}</td>
                    <td className="px-4 py-2.5 text-right">
                      {formatMoney(a.items.reduce((n, i) => n + i.quantity * i.priceCents, 0))}
                    </td>
                    <td className="px-4 py-2.5 text-right">{formatBps(a.commissionBps)}</td>
                    <td className="px-4 py-2.5">
                      {!!a.actionCount && a.status === "ACTIVE" && (
                        <span className="mr-1.5 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700">
                          {a.actionCount} need attention
                        </span>
                      )}
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs ${a.status === "ACTIVE" ? "bg-emerald-100 text-emerald-700" : "bg-zinc-200 text-zinc-600"}`}
                      >
                        {a.status === "ACTIVE" ? "Active" : "Closed"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="card overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-4 py-2.5">Name</th>
                <th className="px-4 py-2.5">Phone</th>
                <th className="px-4 py-2.5">Email</th>
                <th className="px-4 py-2.5 text-right">Agreements</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {loading ? (
                <LoadingRow colSpan={4} />
              ) : shownConsignors.length === 0 ? (
                <EmptyRow colSpan={4}>No consignors yet</EmptyRow>
              ) : (
                shownConsignors.map((c) => (
                  <tr key={c.id} onClick={() => setEditingConsignor({ ...c })} className="cursor-pointer hover:bg-zinc-50">
                    <td className="px-4 py-2.5 font-medium">{c.name}</td>
                    <td className="px-4 py-2.5 text-zinc-500">{c.phone || "—"}</td>
                    <td className="px-4 py-2.5 text-zinc-500">{c.email || "—"}</td>
                    <td className="px-4 py-2.5 text-right">{c._count?.agreements ?? 0}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {editingConsignor && (
        <ConsignorModal
          draft={editingConsignor}
          canDelete={canManage}
          onClose={() => setEditingConsignor(null)}
          onSaved={() => {
            setEditingConsignor(null);
            load();
          }}
        />
      )}

      {newAgreement && (
        <AgreementForm
          consignors={consignors}
          stores={stores}
          storeId={storeId}
          onClose={() => setNewAgreement(false)}
          onConsignorAdded={load}
          onCreated={async (id) => {
            setNewAgreement(false);
            setTab("agreements");
            await load();
            openAgreement(id);
          }}
        />
      )}

      {detail && (
        <DetailModal
          d={detail}
          canManage={canManage}
          isAdmin={isAdmin}
          onClose={() => setDetail(null)}
          onDeleted={async () => {
            setDetail(null);
            await load();
          }}
          onChanged={async () => {
            await load();
            openAgreement(detail.id);
          }}
        />
      )}
    </div>
  );
}

function ConsignorModal({
  draft,
  canDelete,
  onClose,
  onSaved,
}: {
  draft: typeof blankConsignor & { id?: string };
  canDelete: boolean;
  onClose: () => void;
  onSaved: (c?: Consignor) => void;
}) {
  const [d, setD] = useState(draft);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    setErr(null);
    try {
      const body = JSON.stringify({ name: d.name, phone: d.phone, email: d.email, address: d.address, notes: d.notes });
      const r = d.id
        ? await api<{ consignor: Consignor }>(`/api/consignors/${d.id}`, { method: "PUT", body })
        : await api<{ consignor: Consignor }>("/api/consignors", { method: "POST", body });
      onSaved(r.consignor);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not save");
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (!d.id || !confirm("Delete this consignor?")) return;
    try {
      await api(`/api/consignors/${d.id}`, { method: "DELETE" });
      onSaved();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not delete");
    }
  }

  return (
    <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4">
      <div className="card max-h-[90vh] w-full max-w-md overflow-y-auto p-6">
        <h2 className="mb-4 text-lg font-semibold">{d.id ? "Edit consignor" : "New consignor"}</h2>
        <div className="space-y-3">
          <div>
            <label className="label">Name</label>
            <input className="input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} autoFocus />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Phone</label>
              <PhoneInput value={d.phone} onChange={(v) => setD({ ...d, phone: v })} />
            </div>
            <div>
              <label className="label">Email</label>
              <input className="input" value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} />
            </div>
          </div>
          <div>
            <label className="label">Address</label>
            <textarea className="input" rows={2} value={d.address} onChange={(e) => setD({ ...d, address: e.target.value })} />
          </div>
          <div>
            <label className="label">Notes</label>
            <textarea className="input" rows={2} value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} />
          </div>
        </div>
        {err && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}
        <div className="mt-5 flex items-center gap-2">
          {d.id && canDelete && (
            <button onClick={remove} className="text-sm text-red-600">
              Delete
            </button>
          )}
          <button onClick={onClose} className="btn-secondary ml-auto">
            Cancel
          </button>
          <button onClick={save} disabled={busy} className="btn-primary">
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

function AgreementForm({
  consignors,
  stores,
  storeId,
  onClose,
  onConsignorAdded,
  onCreated,
}: {
  consignors: Consignor[];
  stores: Store[];
  storeId?: string;
  onClose: () => void;
  onConsignorAdded: () => void;
  onCreated: (id: string) => void;
}) {
  const [consignorId, setConsignorId] = useState("");
  const [newConsignor, setNewConsignor] = useState(false);
  const [commission, setCommission] = useState(30);
  const [date, setDate] = useState(today());
  const [store, setStore] = useState(storeId ?? "");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([blankLine()]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const setLine = (i: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((n, l) => n + l.quantity * l.priceCents, 0);

  async function submit() {
    setErr(null);
    const items = lines.filter((l) => l.description.trim() || l.priceCents);
    if (!consignorId) return setErr("Pick a consignor");
    if (!storeId && !store) return setErr("Pick the store receiving these pieces");
    setBusy(true);
    try {
      const r = await api<{ agreement: { id: string } }>("/api/consignments", {
        method: "POST",
        body: JSON.stringify({
          consignorId,
          commissionBps: Math.round(commission * 100),
          agreementDate: date,
          notes,
          storeId: store || undefined,
          items,
        }),
      });
      onCreated(r.agreement.id);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not save the agreement");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-50">
      <div className="mx-auto max-w-4xl p-4">
        <div className="mb-4 flex items-center gap-3">
          <h2 className="text-xl font-semibold">New consignment</h2>
          <button onClick={onClose} className="btn-secondary ml-auto">
            Cancel
          </button>
          <button onClick={submit} disabled={busy} className="btn-primary">
            {busy ? "Saving…" : "Save agreement"}
          </button>
        </div>
        {err && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}

        <div className="card mb-4 grid gap-3 p-4 sm:grid-cols-2">
          <div>
            <label className="label">Consignor</label>
            <div className="flex gap-2">
              <select className="input" value={consignorId} onChange={(e) => setConsignorId(e.target.value)}>
                <option value="">Select consignor…</option>
                {consignors.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => setNewConsignor(true)} className="btn-secondary whitespace-nowrap">
                + New
              </button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Our commission %</label>
              <PercentInput value={commission} onValueChange={setCommission} />
            </div>
            <div>
              <label className="label">Date</label>
              <input type="date" className="input" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          {!storeId && (
            <div>
              <label className="label">Received at store</label>
              <select className="input" value={store} onChange={(e) => setStore(e.target.value)}>
                <option value="">Select store…</option>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="card mb-4 overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-3 py-2">Model #</th>
                <th className="px-3 py-2">Description</th>
                <th className="w-20 px-3 py-2">Qty</th>
                <th className="w-32 px-3 py-2">Asking price</th>
                <th className="w-28 px-3 py-2 text-right">Consignor gets</th>
                <th className="w-8"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="px-3 py-2">
                    <input className="input" value={l.modelNumber} onChange={(e) => setLine(i, { modelNumber: e.target.value })} />
                  </td>
                  <td className="px-3 py-2">
                    <input className="input" value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      className="input"
                      inputMode="numeric"
                      value={l.quantity}
                      onChange={(e) => setLine(i, { quantity: Math.max(1, parseInt(e.target.value, 10) || 1) })}
                    />
                  </td>
                  <td className="px-3 py-2">
                    <MoneyInput cents={l.priceCents} onCentsChange={(c) => setLine(i, { priceCents: c })} />
                  </td>
                  <td className="px-3 py-2 text-right text-zinc-500">
                    {formatMoney(Math.round((l.priceCents * l.quantity * (10000 - Math.round(commission * 100))) / 10000))}
                  </td>
                  <td className="px-1">
                    {lines.length > 1 && (
                      <button onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))} className="text-zinc-400 hover:text-red-600" aria-label="Remove line">
                        ✕
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex items-center border-t border-zinc-100 px-3 py-2">
            <button onClick={() => setLines((ls) => [...ls, blankLine()])} className="text-sm font-medium text-emerald-700">
              + Add item
            </button>
            <span className="ml-auto text-sm">
              Total asking <b>{formatMoney(total)}</b>
            </span>
          </div>
        </div>

        <div className="card p-4">
          <label className="label">Notes (printed on the agreement)</label>
          <textarea className="input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          <p className="mt-3 text-xs text-zinc-500">
            Saving adds each piece to the register under the <b>Consignment</b> category with its stock at the receiving
            store. The standard terms print on the agreement automatically.
          </p>
        </div>
      </div>

      {newConsignor && (
        <ConsignorModal
          draft={{ ...blankConsignor }}
          canDelete={false}
          onClose={() => setNewConsignor(false)}
          onSaved={(c) => {
            setNewConsignor(false);
            onConsignorAdded();
            if (c) setConsignorId(c.id);
          }}
        />
      )}
    </div>
  );
}

function DetailModal({
  d,
  canManage,
  isAdmin,
  onClose,
  onDeleted,
  onChanged,
}: {
  d: Detail;
  canManage: boolean;
  isAdmin: boolean;
  onClose: () => void;
  onDeleted: () => void;
  onChanged: () => void;
}) {
  const [err, setErr] = useState<string | null>(null);
  const [commission, setCommission] = useState(d.commissionBps / 100);
  const earned = d.items.reduce((n, i) => n + i.payoutCents, 0);
  const owed = earned - d.paidCents;
  const [payAmt, setPayAmt] = useState(0);
  const [payMethod, setPayMethod] = useState("");
  const [payNote, setPayNote] = useState("");
  const [paying, setPaying] = useState(false);

  async function recordPayout() {
    const amountCents = payAmt || Math.max(0, owed);
    if (amountCents <= 0) return setErr("Enter the amount you paid");
    setPaying(true);
    try {
      await api(`/api/consignments/${d.id}/payouts`, {
        method: "POST",
        body: JSON.stringify({ amountCents, method: payMethod, note: payNote }),
      });
      setPayAmt(0);
      setPayMethod("");
      setPayNote("");
      onChanged();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not record the payment");
    } finally {
      setPaying(false);
    }
  }
  async function deletePayout(id: string) {
    if (!confirm("Remove this payment record?")) return;
    try {
      await api(`/api/consignments/${d.id}/payouts?payoutId=${id}`, { method: "DELETE" });
      onChanged();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not remove it");
    }
  }
  async function deleteAgreement() {
    const sold = d.items.some((i) => i.qtySold > 0);
    const msg =
      `Delete agreement CON-${d.number} for ${d.consignor.name}?\n\n` +
      `This removes the agreement and its payment records. Pieces that were never sold are removed from the register; ` +
      `pieces that were sold are archived so past sales stay intact.` +
      (sold ? `\n\nWARNING: some of these pieces have already sold.` : "");
    if (!confirm(msg)) return;
    try {
      await api(`/api/consignments/${d.id}`, { method: "DELETE" });
      onDeleted();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not delete the agreement");
    }
  }
  async function applyReduction(itemId: string) {
    try {
      await api(`/api/consignments/${d.id}/reduce`, { method: "POST", body: JSON.stringify({ itemId }) });
      onChanged();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not reduce the price");
    }
  }
  const soldTotal = d.items.reduce((n, i) => n + i.saleCents, 0);

  async function patch(body: object) {
    try {
      await api(`/api/consignments/${d.id}`, { method: "PUT", body: JSON.stringify(body) });
      onChanged();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not save");
    }
  }

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-zinc-50">
      <div className="mx-auto max-w-4xl p-4">
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <h2 className="text-xl font-semibold">
            CON-{d.number} · {d.consignor.name}
          </h2>
          <span className="text-sm text-zinc-500">{fmtDate(d.agreementDate)}</span>
          <button onClick={onClose} className="btn-secondary ml-auto">
            Close
          </button>
          <button onClick={() => window.open(`/api/consignments/${d.id}/pdf`, "_blank", "noopener")} className="btn-primary">
            Print agreement
          </button>
        </div>
        {err && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}

        <div className="card mb-4 grid gap-3 p-4 sm:grid-cols-4">
          <div>
            <div className="text-xs uppercase text-zinc-500">Sold so far</div>
            <div className="text-lg font-semibold">{formatMoney(soldTotal)}</div>
          </div>
          <div>
            <div className="text-xs uppercase text-zinc-500">Paid to consignor</div>
            <div className="text-lg font-semibold">{formatMoney(d.paidCents)}</div>
          </div>
          <div>
            <div className="text-xs uppercase text-zinc-500">Balance owed</div>
            <div className="text-lg font-semibold text-emerald-700">{formatMoney(owed)}</div>
          </div>
          <div>
            <div className="text-xs uppercase text-zinc-500">Our commission</div>
            {canManage ? (
              <div className="flex items-center gap-2">
                <div className="w-20">
                  <PercentInput value={commission} onValueChange={setCommission} />
                </div>
                {Math.round(commission * 100) !== d.commissionBps && (
                  <button className="btn-secondary" onClick={() => patch({ commissionBps: Math.round(commission * 100) })}>
                    Save
                  </button>
                )}
              </div>
            ) : (
              <div className="text-lg font-semibold">{formatBps(d.commissionBps)}</div>
            )}
          </div>
        </div>

        <div className="card mb-4 overflow-x-auto">
          <table className="w-full min-w-[680px] text-sm">
            <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th className="px-3 py-2">Model #</th>
                <th className="px-3 py-2">Description</th>
                <th className="px-3 py-2 text-right">Asking</th>
                <th className="px-3 py-2 text-right">Sold</th>
                <th className="px-3 py-2 text-right">On hand</th>
                <th className="px-3 py-2 text-right">Owed</th>
                <th className="px-3 py-2">Pay on/after</th>
                <th className="px-3 py-2">Price</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-100">
              {d.items.map((i) => (
                <tr key={i.id}>
                  <td className="px-3 py-2 font-medium">{i.modelNumber || "—"}</td>
                  <td className="px-3 py-2">{i.description}</td>
                  <td className="px-3 py-2 text-right">{formatMoney(i.priceCents)}</td>
                  <td className="px-3 py-2 text-right">
                    {i.qtySold}/{i.quantity}
                  </td>
                  <td className="px-3 py-2 text-right">{i.onHand}</td>
                  <td className="px-3 py-2 text-right">{i.payoutCents ? formatMoney(i.payoutCents) : "—"}</td>
                  <td className="px-3 py-2 text-zinc-500">{i.payAfter ? fmtDate(i.payAfter) : "—"}</td>
                  <td className="px-3 py-2">
                    {i.needsDecision ? (
                      <span className="rounded bg-red-100 px-1.5 py-0.5 text-xs text-red-700">
                        Call consignor: take back or reduce more
                      </span>
                    ) : i.reductionDue ? (
                      <div className="flex items-center gap-2 whitespace-nowrap">
                        <span className="text-xs text-amber-700">
                          {i.suggestedPct}% off → {formatMoney(i.suggestedPriceCents)}
                        </span>
                        {canManage && (
                          <button className="btn-secondary !px-2 !py-0.5 text-xs" onClick={() => applyReduction(i.id)}>
                            Apply
                          </button>
                        )}
                      </div>
                    ) : (
                      <span className="text-xs text-zinc-500">{formatMoney(i.currentPriceCents)}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="card mb-4 p-4">
          <b className="mb-2 block text-sm">Payments to consignor</b>
          {d.payouts.length === 0 ? (
            <p className="text-sm text-zinc-500">Nothing paid yet.</p>
          ) : (
            <ul className="mb-3 divide-y divide-zinc-100 text-sm">
              {d.payouts.map((p) => (
                <li key={p.id} className="flex items-center gap-3 py-1.5">
                  <span className="w-28 text-zinc-500">{fmtDate(p.paidAt)}</span>
                  <b>{formatMoney(p.amountCents)}</b>
                  <span className="text-zinc-500">{[p.method, p.note].filter(Boolean).join(" · ")}</span>
                  {canManage && (
                    <button onClick={() => deletePayout(p.id)} className="ml-auto text-xs text-zinc-400 hover:text-red-600">
                      Remove
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {canManage && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="w-32">
                <label className="label">Amount</label>
                <MoneyInput cents={payAmt} onCentsChange={setPayAmt} placeholder={owed > 0 ? (owed / 100).toFixed(2) : "0.00"} />
              </div>
              <div className="w-32">
                <label className="label">Method</label>
                <input className="input" placeholder="Check, Zelle…" value={payMethod} onChange={(e) => setPayMethod(e.target.value)} />
              </div>
              <div className="min-w-40 flex-1">
                <label className="label">Note</label>
                <input className="input" value={payNote} onChange={(e) => setPayNote(e.target.value)} />
              </div>
              <button className="btn-primary" disabled={paying} onClick={recordPayout}>
                Record payment
              </button>
            </div>
          )}
        </div>

        <div className="card p-4 text-xs text-zinc-600">
          <b className="mb-1 block text-sm text-zinc-800">Terms on the agreement</b>
          <ol className="list-decimal space-y-1 pl-5">
            {consignmentTerms(formatBps(d.commissionBps)).map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ol>
          {canManage && (
            <button
              className="mt-3 text-sm text-zinc-700 underline"
              onClick={() => patch({ status: d.status === "ACTIVE" ? "CLOSED" : "ACTIVE" })}
            >
              {d.status === "ACTIVE" ? "Mark agreement closed" : "Reopen agreement"}
            </button>
          )}
          {isAdmin && (
            <button className="ml-4 mt-3 text-sm text-red-600 underline" onClick={deleteAgreement}>
              Delete agreement
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
