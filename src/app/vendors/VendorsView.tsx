"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { MoneyInput } from "@/components/MoneyInput";
import { matchesSearch } from "@/lib/search";
import { VendorHistoryModal } from "@/components/VendorHistoryModal";
import { usePaged } from "@/lib/usePaged";
import { useSort } from "@/lib/useSort";
import { SortTh } from "@/components/SortTh";
import { Pager } from "@/components/Pager";
import { ListHeader, SearchBox } from "@/components/ListToolbar";
import { LoadingRow, EmptyRow } from "@/components/TableState";
import type { Vendor } from "@/lib/types";

type Draft = {
  id?: string;
  name: string;
  contact: string;
  email: string;
  ccEmail: string;
  repGroup: string;
  techSupportPhone: string;
  techSupportEmail: string;
  phone: string;
  address: string;
  notes: string;
  freightMinimumCents: number;
  rebatePct: string;
  usaFedRebatePct: string;
  strataBuyingGroup: boolean;
  usaFedBuyingGroup: boolean;
  hasOpenAccount: boolean;
};

const emptyDraft: Draft = {
  name: "",
  contact: "",
  email: "",
  ccEmail: "",
  repGroup: "",
  techSupportPhone: "",
  techSupportEmail: "",
  phone: "",
  address: "",
  notes: "",
  freightMinimumCents: 0,
  rebatePct: "",
  usaFedRebatePct: "",
  strataBuyingGroup: false,
  usaFedBuyingGroup: false,
  hasOpenAccount: false,
};

export function VendorsView({
  canManage = true,
  isAdmin = false,
}: {
  canManage?: boolean;
  isAdmin?: boolean;
}) {
  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [q, setQ] = useState("");
  // Every rep group already used on a vendor — the dropdown choices.
  const repGroups = useMemo(
    () => [...new Set(vendors.map((v) => (v.repGroup ?? "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [vendors],
  );
  const [historyVendor, setHistoryVendor] = useState<Vendor | null>(null);
  // Merge mergeFrom's products/bills/POs/history into another vendor, then
  // delete mergeFrom from the directory.
  const [mergeFrom, setMergeFrom] = useState<Vendor | null>(null);
  const [mergeTargetId, setMergeTargetId] = useState("");
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const s = q.trim();
    if (!s) return vendors;
    return vendors.filter((v) =>
      matchesSearch(s, [v.name, v.contact, v.email, v.phone, v.address, v.notes]),
    );
  }, [vendors, q]);

  type VendorSortKey = "name" | "contact" | "email" | "phone" | "freight" | "rebate" | "inStock" | "products";
  const { sorted, sortKey, sortDir, sortBy } = useSort<Vendor, VendorSortKey>(filtered, (v, key) => {
    switch (key) {
      case "name":
        return v.name;
      case "contact":
        return v.contact;
      case "email":
        return v.email;
      case "phone":
        return v.phone;
      case "freight":
        return v.freightMinimumCents;
      case "rebate":
        return v.rebateBps;
      case "inStock":
        return v.inStockProductCount ?? 0;
      case "products":
        return v.productCount ?? 0;
    }
  });
  const pg = usePaged(sorted);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ vendors: Vendor[] }>("/api/vendors");
      setVendors(res.vendors);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load vendors");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Deep link from a related record (e.g. the header's global search):
  // /vendors?open=<id> opens that vendor's edit drawer once the list is in.
  const [pendingOpenId, setPendingOpenId] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("open");
    if (id) {
      setPendingOpenId(id);
      window.history.replaceState(null, "", "/vendors");
    }
  }, []);
  useEffect(() => {
    if (!pendingOpenId) return;
    const v = vendors.find((x) => x.id === pendingOpenId);
    if (!v) return;
    setDraft({
      id: v.id,
      name: v.name,
      contact: v.contact,
      email: v.email,
      ccEmail: v.ccEmail ?? "",
      repGroup: v.repGroup ?? "",
      techSupportPhone: v.techSupportPhone ?? "",
      techSupportEmail: v.techSupportEmail ?? "",
      phone: v.phone,
      address: v.address,
      notes: v.notes,
      freightMinimumCents: v.freightMinimumCents,
      rebatePct: v.rebateBps ? String(v.rebateBps / 100) : "",
      usaFedRebatePct: v.usaFedRebateBps ? String(v.usaFedRebateBps / 100) : "",
      strataBuyingGroup: v.strataBuyingGroup,
      usaFedBuyingGroup: v.usaFedBuyingGroup,
      hasOpenAccount: v.hasOpenAccount,
    });
    setPendingOpenId(null);
  }, [vendors, pendingOpenId]);

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    const payload = {
      name: draft.name,
      contact: draft.contact,
      email: draft.email,
      ccEmail: draft.ccEmail,
      repGroup: draft.repGroup,
      techSupportPhone: draft.techSupportPhone,
      techSupportEmail: draft.techSupportEmail,
      phone: draft.phone,
      address: draft.address,
      notes: draft.notes,
      freightMinimumCents: draft.freightMinimumCents,
      rebateBps: Math.round((parseFloat(draft.rebatePct) || 0) * 100),
      usaFedRebateBps: Math.round((parseFloat(draft.usaFedRebatePct) || 0) * 100),
      strataBuyingGroup: draft.strataBuyingGroup,
      usaFedBuyingGroup: draft.usaFedBuyingGroup,
      hasOpenAccount: draft.hasOpenAccount,
    };
    try {
      if (draft.id) {
        await api(`/api/vendors/${draft.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await api("/api/vendors", { method: "POST", body: JSON.stringify(payload) });
      }
      setDraft(null);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save vendor");
    } finally {
      setSaving(false);
    }
  }

  async function remove(v: Vendor) {
    const warn =
      v.productCount && v.productCount > 0
        ? `\n\n${v.productCount} product(s) use this vendor name — they keep the name, only the contact record is removed.`
        : "";
    if (!confirm(`Delete vendor "${v.name}"?${warn}`)) return;
    try {
      await api(`/api/vendors/${v.id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete vendor");
    }
  }

  async function doMerge() {
    if (!mergeFrom || !mergeTargetId) return;
    const target = vendors.find((v) => v.id === mergeTargetId);
    if (!target) return;
    if (
      !confirm(
        `Merge "${mergeFrom.name}" into "${target.name}"?\n\nEvery product, purchase order, ` +
          `bill, and past sale line recorded under "${mergeFrom.name}" will be renamed to ` +
          `"${target.name}". "${mergeFrom.name}" will then be removed from the vendor ` +
          `directory. This can't be undone.`,
      )
    ) {
      return;
    }
    setMerging(true);
    setMergeError(null);
    try {
      const res = await api<{
        counts: {
          products: number;
          purchaseOrders: number;
          bills: number;
          saleItems: number;
          expenses: number;
        };
      }>("/api/vendors/merge", {
        method: "POST",
        body: JSON.stringify({ sourceId: mergeFrom.id, targetId: mergeTargetId }),
      });
      const { counts } = res;
      const parts = [
        counts.products > 0 ? `${counts.products} product(s)` : "",
        counts.purchaseOrders > 0 ? `${counts.purchaseOrders} purchase order(s)` : "",
        counts.bills > 0 ? `${counts.bills} bill(s)` : "",
        counts.saleItems > 0 ? `${counts.saleItems} past sale line(s)` : "",
        counts.expenses > 0 ? `${counts.expenses} expense(s)` : "",
      ].filter(Boolean);
      alert(
        parts.length > 0
          ? `Merged. Moved to "${target.name}": ${parts.join(", ")}.`
          : `Merged "${mergeFrom.name}" into "${target.name}" (no records needed renaming).`,
      );
      setMergeFrom(null);
      setMergeTargetId("");
      load();
    } catch (err) {
      setMergeError(err instanceof ApiError ? err.message : "Could not merge vendors");
    } finally {
      setMerging(false);
    }
  }

  return (
    <div className="w-full flex-1 p-4">
      <ListHeader title="Vendors">
        <SearchBox value={q} onChange={setQ} placeholder="Search vendors…" />
        {canManage ? (
          <button onClick={() => setDraft({ ...emptyDraft })} className="btn-primary ml-auto">
            + New vendor
          </button>
        ) : (
          <span className="ml-auto text-xs text-zinc-400">View only</span>
        )}
      </ListHeader>

      {error && !draft && (
        <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      <Pager {...pg} className="mb-2 justify-end" />

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
            <tr>
              <SortTh sortKey="name" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Name
              </SortTh>
              <SortTh sortKey="contact" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Contact
              </SortTh>
              <SortTh sortKey="email" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Email
              </SortTh>
              <SortTh sortKey="phone" activeKey={sortKey} dir={sortDir} onSort={sortBy} className="px-4 py-2.5">
                Phone
              </SortTh>
              <SortTh
                sortKey="freight"
                activeKey={sortKey}
                dir={sortDir}
                onSort={sortBy}
                align="right"
                className="px-4 py-2.5 text-right"
              >
                Free-freight min.
              </SortTh>
              {isAdmin && (
                <SortTh
                  sortKey="rebate"
                  activeKey={sortKey}
                  dir={sortDir}
                  onSort={sortBy}
                  align="right"
                  className="px-4 py-2.5 text-right"
                >
                  Rebate
                </SortTh>
              )}
              <SortTh
                sortKey="inStock"
                activeKey={sortKey}
                dir={sortDir}
                onSort={sortBy}
                align="right"
                className="px-4 py-2.5 text-right"
              >
                In stock
              </SortTh>
              <SortTh
                sortKey="products"
                activeKey={sortKey}
                dir={sortDir}
                onSort={sortBy}
                align="right"
                className="px-4 py-2.5 text-right"
              >
                Products
              </SortTh>
              <th className="px-4 py-2.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {loading ? (
              <LoadingRow colSpan={isAdmin ? 9 : 8} />
            ) : pg.total === 0 ? (
              <EmptyRow colSpan={isAdmin ? 9 : 8}>
                {vendors.length === 0
                  ? "No vendors yet. Add one to start."
                  : "No vendors match your search."}
              </EmptyRow>
            ) : (
              pg.pageItems.map((v) => (
                <tr key={v.id}>
                  <td className="px-4 py-2.5 font-medium">
                    {v.name}
                    {v.strataBuyingGroup && (
                      <span
                        className="ml-1.5 rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700"
                        title="Member of the Strata buying group"
                      >
                        Strata
                      </span>
                    )}
                    {v.usaFedBuyingGroup && (
                      <span
                        className="ml-1.5 rounded-full bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-700"
                        title="Member of the USA-FED buying group"
                      >
                        USA-FED
                      </span>
                    )}
                    {v.hasOpenAccount && (
                      <span
                        className="ml-1.5 rounded-full bg-emerald-100 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700"
                        title="We have an active open account with this vendor"
                      >
                        Open account
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-zinc-500">{v.contact || "—"}</td>
                  <td className="px-4 py-2.5 text-zinc-500">{v.email || "—"}</td>
                  <td className="px-4 py-2.5 text-zinc-500">{v.phone || "—"}</td>
                  <td className="px-4 py-2.5 text-right text-zinc-500">
                    {v.freightMinimumCents > 0 ? formatMoney(v.freightMinimumCents) : "—"}
                  </td>
                  {isAdmin && (
                    <td className="px-4 py-2.5 text-right text-zinc-500">
                      {v.rebateBps > 0 ? `${(v.rebateBps / 100).toString()}%` : "—"}
                    </td>
                  )}
                  <td className="px-4 py-2.5 text-right font-medium">
                    {v.inStockProductCount ?? 0}
                  </td>
                  <td className="px-4 py-2.5 text-right text-zinc-400">{v.productCount ?? 0}</td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    <button
                      onClick={() => setHistoryVendor(v)}
                      className="btn-ghost text-xs"
                    >
                      History
                    </button>
                    {canManage && (
                      <>
                        <button
                          onClick={() =>
                            setDraft({
                              id: v.id,
                              name: v.name,
                              contact: v.contact,
                              email: v.email,
                              ccEmail: v.ccEmail ?? "",
                              repGroup: v.repGroup ?? "",
                              techSupportPhone: v.techSupportPhone ?? "",
                              techSupportEmail: v.techSupportEmail ?? "",
                              phone: v.phone,
                              address: v.address,
                              notes: v.notes,
                              freightMinimumCents: v.freightMinimumCents,
                              rebatePct: v.rebateBps ? String(v.rebateBps / 100) : "",
                              usaFedRebatePct: v.usaFedRebateBps ? String(v.usaFedRebateBps / 100) : "",
                              strataBuyingGroup: v.strataBuyingGroup,
                              usaFedBuyingGroup: v.usaFedBuyingGroup,
                              hasOpenAccount: v.hasOpenAccount,
                            })
                          }
                          className="btn-ghost text-xs"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => {
                            setMergeFrom(v);
                            setMergeTargetId("");
                            setMergeError(null);
                          }}
                          className="btn-ghost text-xs"
                        >
                          Merge
                        </button>
                        <button
                          onClick={() => remove(v)}
                          className="btn-ghost text-xs text-red-500"
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {historyVendor && (
        <VendorHistoryModal
          vendorName={historyVendor.name}
          onClose={() => setHistoryVendor(null)}
        />
      )}

      {mergeFrom && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
          onClick={() => !merging && setMergeFrom(null)}
        >
          <div className="card w-full max-w-sm p-6" onClick={(e) => e.stopPropagation()}>
            <h2 className="mb-1 text-lg font-semibold">Merge vendor</h2>
            <p className="mb-4 text-sm text-zinc-500">
              Merge <span className="font-medium text-zinc-700">{mergeFrom.name}</span> into
              another vendor. Every product, purchase order, bill, and past sale line under{" "}
              {mergeFrom.name} moves to the vendor you pick; {mergeFrom.name} is then removed
              from the directory.
            </p>
            <label className="label">Merge into</label>
            <select
              className="input"
              value={mergeTargetId}
              onChange={(e) => setMergeTargetId(e.target.value)}
              autoFocus
            >
              <option value="">Choose a vendor…</option>
              {vendors
                .filter((v) => v.id !== mergeFrom.id)
                .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()))
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
            </select>
            {mergeError && (
              <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{mergeError}</p>
            )}
            <div className="mt-5 flex gap-2">
              <button
                onClick={() => setMergeFrom(null)}
                disabled={merging}
                className="btn-secondary flex-1"
              >
                Cancel
              </button>
              <button
                onClick={doMerge}
                disabled={merging || !mergeTargetId}
                className="btn-primary flex-1"
              >
                {merging ? "Merging…" : "Merge"}
              </button>
            </div>
          </div>
        </div>
      )}

      {draft && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="card max-h-[90vh] w-full max-w-md overflow-y-auto p-6">
            <h2 className="mb-4 text-lg font-semibold">{draft.id ? "Edit vendor" : "New vendor"}</h2>
            <div className="space-y-3">
              <div>
                <label className="label">Name</label>
                <input
                  className="input"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  autoFocus
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="label">Contact person</label>
                  <input
                    className="input"
                    value={draft.contact}
                    onChange={(e) => setDraft({ ...draft, contact: e.target.value })}
                  />
                </div>
                <div>
                  <label className="label">Phone</label>
                  <input
                    className="input"
                    value={draft.phone}
                    onChange={(e) => setDraft({ ...draft, phone: e.target.value })}
                  />
                </div>
              </div>
              <div>
                <label className="label">Email</label>
                <input
                  className="input"
                  type="email"
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                />
              </div>
              <div>
                <label className="label">CC email</label>
                <input
                  className="input"
                  placeholder="Copied on every PO email — separate several with commas"
                  value={draft.ccEmail}
                  onChange={(e) => setDraft({ ...draft, ccEmail: e.target.value })}
                />
              </div>
              <div>
                <label className="label">Rep group</label>
                <RepGroupField
                  value={draft.repGroup}
                  groups={repGroups}
                  onChange={(v) => setDraft({ ...draft, repGroup: v })}
                />
              </div>
              <div className="rounded-md border border-zinc-200 p-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-zinc-500">
                  Technical support
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <label className="label">Support phone</label>
                    <input
                      className="input"
                      inputMode="tel"
                      value={draft.techSupportPhone}
                      onChange={(e) => setDraft({ ...draft, techSupportPhone: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="label">Support email</label>
                    <input
                      className="input"
                      type="email"
                      value={draft.techSupportEmail}
                      onChange={(e) => setDraft({ ...draft, techSupportEmail: e.target.value })}
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="label">Address</label>
                <textarea
                  className="input"
                  rows={2}
                  value={draft.address}
                  onChange={(e) => setDraft({ ...draft, address: e.target.value })}
                />
              </div>
              <div className={`grid gap-3 ${isAdmin ? "grid-cols-2" : "grid-cols-1"}`}>
                <div>
                  <label className="label">Free-freight minimum</label>
                  <MoneyInput
                    cents={draft.freightMinimumCents}
                    onCentsChange={(c) => setDraft({ ...draft, freightMinimumCents: c })}
                  />
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    Order total needed for free freight. Leave 0 if none — ordering below it only
                    warns, it never blocks the PO.
                  </p>
                </div>
                {isAdmin && (
                  <div>
                    <label className="label">Rebate % (Strata / other)</label>
                    <input
                      className="input"
                      inputMode="decimal"
                      placeholder="0"
                      value={draft.rebatePct}
                      onChange={(e) =>
                        setDraft({ ...draft, rebatePct: e.target.value.replace(/[^0-9.]/g, "") })
                      }
                    />
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      Rebate this vendor pays back, e.g. 2.5 for 2.5%. Shown on Reports &gt; Sales
                      by vendor. Used for Strata purchases and for vendors in no buying group.
                    </p>
                  </div>
                )}
                {isAdmin && draft.usaFedBuyingGroup && (
                  <div>
                    <label className="label">USA-FED rebate %</label>
                    <input
                      className="input"
                      inputMode="decimal"
                      placeholder="0"
                      value={draft.usaFedRebatePct}
                      onChange={(e) =>
                        setDraft({ ...draft, usaFedRebatePct: e.target.value.replace(/[^0-9.]/g, "") })
                      }
                    />
                    <p className="mt-0.5 text-[11px] text-zinc-400">
                      The rebate on what you buy from this vendor through USA-FED — tracked
                      separately from Strata.
                    </p>
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.strataBuyingGroup}
                    onChange={(e) => setDraft({ ...draft, strataBuyingGroup: e.target.checked })}
                  />
                  Member of the Strata buying group
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.usaFedBuyingGroup}
                    onChange={(e) => setDraft({ ...draft, usaFedBuyingGroup: e.target.checked })}
                  />
                  Member of the USA-FED buying group
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.hasOpenAccount}
                    onChange={(e) => setDraft({ ...draft, hasOpenAccount: e.target.checked })}
                  />
                  We have an active open account with this vendor
                </label>
              </div>
              <div>
                <label className="label">Notes</label>
                <textarea
                  className="input"
                  rows={2}
                  value={draft.notes}
                  onChange={(e) => setDraft({ ...draft, notes: e.target.value })}
                />
              </div>
            </div>

            {error && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

            <div className="mt-5 flex gap-2">
              <button onClick={() => setDraft(null)} className="btn-secondary flex-1">
                Cancel
              </button>
              <button onClick={save} disabled={saving || !draft.name.trim()} className="btn-primary flex-1">
                {saving ? "Saving…" : "Save vendor"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}


/** Dropdown of the rep groups already in use, plus "+ Add new…" to type one in manually. */
function RepGroupField({
  value,
  groups,
  onChange,
}: {
  value: string;
  groups: string[];
  onChange: (v: string) => void;
}) {
  const known = !value || groups.includes(value);
  const [adding, setAdding] = useState(false);
  if (adding || !known) {
    return (
      <div className="flex gap-2">
        <input
          className="input"
          autoFocus={adding}
          placeholder="Type the rep group name"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <button
          type="button"
          className="btn-secondary shrink-0"
          onClick={() => {
            setAdding(false);
            if (!groups.includes(value)) onChange("");
          }}
        >
          Cancel
        </button>
      </div>
    );
  }
  return (
    <select
      className="input"
      value={value}
      onChange={(e) => {
        if (e.target.value === "__new") {
          setAdding(true);
          onChange("");
        } else onChange(e.target.value);
      }}
    >
      <option value="">— None —</option>
      {groups.map((g) => (
        <option key={g} value={g}>
          {g}
        </option>
      ))}
      <option value="__new">+ Add new rep group…</option>
    </select>
  );
}
