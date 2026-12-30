"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { formatPhone } from "@/lib/phone";
import { formatDateOnly } from "@/lib/date";
import { MoneyInput } from "@/components/MoneyInput";
import { PhoneInput } from "@/components/PhoneInput";
import { InvoiceModal } from "@/components/InvoiceModal";
import { CUSTOMER_TYPES, TAX_EXEMPT_REASONS } from "@/lib/customerLists";
import { SaleStatusPill } from "@/components/SaleStatusPill";
import { ListHeader, SearchBox, FilterToggle } from "@/components/ListToolbar";
import { LoadingRow, EmptyRow } from "@/components/TableState";
import { useSort } from "@/lib/useSort";
import { SortTh } from "@/components/SortTh";
import { AddressFields, stateToDraft, resolveState } from "@/components/AddressFields";
import type { Customer, CustomerLocation, StoreCreditEntry } from "@/lib/types";

const TERMS = ["Net 15", "Net 30", "Net 45", "Net 60", "Net 90"] as const;

// Sentinel for "billed to the customer's own address" in the sales-history
// location filter — a blank customerLocationSnapshot, distinct from "" which
// means "no filter, show every location" there.
const MAIN_LOC = "__main__";

type Draft = {
  id?: string;
  name: string;
  email: string;
  phone: string;
  company: string;
  street: string;
  city: string;
  state: string; // "" | "KY" | "TN" | "OTHER"
  stateOther: string; // free-text code when state === "OTHER"
  zip: string;
  notes: string;
  taxExempt: boolean;
  taxExemptCertNumber: string;
  taxExemptState: string;
  taxExemptReason: string;
  customerType: string;
  taxExemptExpiresAt: string; // yyyy-mm-dd or ""
  paymentTerms: string; // "" = due on receipt
  taxExemptDocName: string; // display only; managed by the upload endpoint
};

const emptyDraft: Draft = {
  name: "",
  email: "",
  phone: "",
  company: "",
  street: "",
  city: "",
  state: "",
  stateOther: "",
  zip: "",
  notes: "",
  taxExempt: false,
  taxExemptCertNumber: "",
  taxExemptState: "",
  taxExemptReason: "",
  customerType: "",
  taxExemptExpiresAt: "",
  paymentTerms: "",
  taxExemptDocName: "",
};

function certExpired(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  return !Number.isNaN(d.getTime()) && d < new Date(new Date().toDateString());
}

export function CustomersView({
  canManage = true,
  isAdmin = false,
  storeId = "",
}: {
  canManage?: boolean;
  isAdmin?: boolean;
  storeId?: string;
}) {
  const [formLinkCopied, setFormLinkCopied] = useState(false);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [q, setQ] = useState("");
  const [owesOnly, setOwesOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [saving, setSaving] = useState(false);
  const [docBusy, setDocBusy] = useState(false);
  const [openInvoiceId, setOpenInvoiceId] = useState<string | null>(null);

  // Store credit for the customer open in the drawer.
  const [credit, setCredit] = useState<number | null>(null);
  const [ledger, setLedger] = useState<StoreCreditEntry[]>([]);
  const [creditAmt, setCreditAmt] = useState(0);
  const [creditReason, setCreditReason] = useState("");
  const [creditBusy, setCreditBusy] = useState(false);

  // The open customer's sales / invoice history and ship-to locations.
  const [custSales, setCustSales] = useState<NonNullable<Customer["sales"]>>([]);
  const [custLocations, setCustLocations] = useState<CustomerLocation[]>([]);
  // "" = every location; otherwise MAIN_LOC (the customer's own address, no
  // location snapshot) or a location's label as it was at sale time.
  const [salesLocationFilter, setSalesLocationFilter] = useState("");
  const salesLocationOptions = useMemo(() => {
    const labels = new Set<string>();
    for (const s of custSales) labels.add(s.customerLocationSnapshot?.trim() || MAIN_LOC);
    return [...labels].sort((a, b) =>
      a === MAIN_LOC ? -1 : b === MAIN_LOC ? 1 : a.localeCompare(b),
    );
  }, [custSales]);
  // Self-correcting rather than reset via an effect: a filter picked for a
  // previous customer that doesn't apply to whoever's open now (e.g. they
  // have no "J Bruner" location) just falls back to "All" on its own.
  const effectiveLocationFilter = salesLocationOptions.includes(salesLocationFilter)
    ? salesLocationFilter
    : "";
  const shownCustSales = useMemo(() => {
    if (!effectiveLocationFilter) return custSales;
    return custSales.filter(
      (s) => (s.customerLocationSnapshot?.trim() || MAIN_LOC) === effectiveLocationFilter,
    );
  }, [custSales, effectiveLocationFilter]);
  const emptyLocForm = {
    label: "",
    street: "",
    city: "",
    state: "",
    stateOther: "",
    zip: "",
    contact: "",
    phone: "",
  };
  const [locForm, setLocForm] = useState(emptyLocForm);
  const [locBusy, setLocBusy] = useState(false);

  const loadCustSales = useCallback(async (id: string) => {
    try {
      const r = await api<{ customer: Customer }>(`/api/customers/${id}`);
      setCustSales(r.customer.sales ?? []);
      setCustLocations(r.customer.locations ?? []);
    } catch {
      setCustSales([]);
      setCustLocations([]);
    }
  }, []);

  async function addLocation() {
    if (!draft?.id || !locForm.label.trim()) return;
    setLocBusy(true);
    setError(null);
    try {
      await api(`/api/customers/${draft.id}/locations`, {
        method: "POST",
        body: JSON.stringify({
          label: locForm.label.trim(),
          street: locForm.street.trim(),
          city: locForm.city.trim(),
          state: resolveState(locForm.state, locForm.stateOther),
          zip: locForm.zip.trim(),
          contact: locForm.contact.trim(),
          phone: locForm.phone.trim(),
        }),
      });
      setLocForm(emptyLocForm);
      loadCustSales(draft.id);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not add the location");
    } finally {
      setLocBusy(false);
    }
  }

  async function removeLocation(locId: string) {
    if (!draft?.id || !confirm("Remove this location?")) return;
    try {
      await api(`/api/customers/${draft.id}/locations/${locId}`, { method: "DELETE" });
      loadCustSales(draft.id);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not remove the location");
    }
  }

  useEffect(() => {
    if (!draft?.id || !canManage) {
      setCredit(null);
      setLedger([]);
      setCustSales([]);
      setCustLocations([]);
      return;
    }
    api<{ storeCreditCents: number; ledger: StoreCreditEntry[] }>(
      `/api/customers/${draft.id}/store-credit`,
    )
      .then((r) => {
        setCredit(r.storeCreditCents);
        setLedger(r.ledger);
      })
      .catch(() => {});
    loadCustSales(draft.id);
  }, [draft?.id, canManage, loadCustSales]);

  async function adjustCredit(sign: 1 | -1) {
    if (!draft?.id || creditAmt <= 0) return;
    setCreditBusy(true);
    setError(null);
    try {
      const r = await api<{ storeCreditCents: number; ledger: StoreCreditEntry[] }>(
        `/api/customers/${draft.id}/store-credit`,
        {
          method: "POST",
          body: JSON.stringify({ amountCents: sign * creditAmt, reason: creditReason.trim() }),
        },
      );
      setCredit(r.storeCreditCents);
      setLedger(r.ledger);
      setCreditAmt(0);
      setCreditReason("");
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not adjust store credit");
    } finally {
      setCreditBusy(false);
    }
  }

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api<{ customers: Customer[] }>(
        `/api/customers${q.trim() ? `?q=${encodeURIComponent(q.trim())}` : ""}`,
      );
      setCustomers(res.customers);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load customers");
    } finally {
      setLoading(false);
    }
  }, [q]);

  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);

  // Deep link from a related record (e.g. the header's global search):
  // /customers?open=<id> opens that customer's drawer straight away.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("open");
    if (!id) return;
    window.history.replaceState(null, "", "/customers");
    api<{ customer: Customer }>(`/api/customers/${id}`)
      .then((r) => openEdit(r.customer))
      .catch(() => setError("That customer couldn't be found."));
  }, []);

  async function save() {
    if (!draft) return;
    setSaving(true);
    setError(null);
    const payload = {
      name: draft.name,
      email: draft.email,
      phone: draft.phone,
      company: draft.company,
      street: draft.street.trim(),
      city: draft.city.trim(),
      state: resolveState(draft.state, draft.stateOther),
      zip: draft.zip.trim(),
      notes: draft.notes,
      taxExempt: draft.taxExempt,
      taxExemptCertNumber: draft.taxExemptCertNumber,
      taxExemptState: draft.taxExemptState,
      taxExemptReason: draft.taxExempt ? draft.taxExemptReason : "",
      customerType: draft.customerType,
      taxExemptExpiresAt: draft.taxExemptExpiresAt || null,
      paymentTerms: draft.paymentTerms,
    };
    try {
      if (draft.id) {
        await api(`/api/customers/${draft.id}`, { method: "PATCH", body: JSON.stringify(payload) });
      } else {
        await api("/api/customers", { method: "POST", body: JSON.stringify(payload) });
      }
      setDraft(null);
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save customer");
    } finally {
      setSaving(false);
    }
  }

  async function uploadDoc(file: File) {
    if (!draft?.id) return;
    setDocBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch(`/api/customers/${draft.id}/tax-exempt-doc`, {
        method: "POST",
        body: fd,
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.error ?? "Upload failed");
      setDraft((d) => (d ? { ...d, taxExemptDocName: body.customer.taxExemptDocName } : d));
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not upload the certificate");
    } finally {
      setDocBusy(false);
    }
  }

  async function viewDoc() {
    if (!draft?.id) return;
    try {
      const { url } = await api<{ url: string }>(`/api/customers/${draft.id}/tax-exempt-doc`);
      window.open(url, "_blank", "noopener");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not open the certificate");
    }
  }

  async function removeDoc() {
    if (!draft?.id || !confirm("Remove the uploaded certificate?")) return;
    setDocBusy(true);
    setError(null);
    try {
      await api(`/api/customers/${draft.id}/tax-exempt-doc`, { method: "DELETE" });
      setDraft((d) => (d ? { ...d, taxExemptDocName: "" } : d));
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not remove the certificate");
    } finally {
      setDocBusy(false);
    }
  }

  const owingCount = customers.filter((c) => (c.openBalanceCents ?? 0) > 0).length;
  const shownCustomers = owesOnly
    ? customers.filter((c) => (c.openBalanceCents ?? 0) > 0)
    : customers;

  type CustomerSortKey = "name" | "company" | "email" | "phone" | "invoices" | "balance";
  const {
    sorted: sortedCustomers,
    sortKey: custSortKey,
    sortDir: custSortDir,
    sortBy: custSortBy,
  } = useSort<Customer, CustomerSortKey>(shownCustomers, (c, key) => {
    switch (key) {
      case "name":
        return c.name;
      case "company":
        return c.company;
      case "email":
        return c.email;
      case "phone":
        return c.phone;
      case "invoices":
        return c._count?.sales ?? 0;
      case "balance":
        return c.openBalanceCents ?? 0;
    }
  }, (a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));

  function openEdit(c: Customer) {
    setDraft({
      id: c.id,
      name: c.name,
      email: c.email,
      phone: formatPhone(c.phone),
      company: c.company,
      street: c.street ?? "",
      city: c.city ?? "",
      ...stateToDraft(c.state),
      zip: c.zip ?? "",
      notes: c.notes,
      taxExempt: c.taxExempt,
      taxExemptCertNumber: c.taxExemptCertNumber ?? "",
      taxExemptState: c.taxExemptState ?? "",
      taxExemptReason: c.taxExemptReason ?? "",
      customerType: c.customerType ?? "",
      taxExemptExpiresAt: c.taxExemptExpiresAt ? c.taxExemptExpiresAt.slice(0, 10) : "",
      paymentTerms: c.paymentTerms ?? "",
      taxExemptDocName: c.taxExemptDocName ?? "",
    });
  }

  async function remove(c: Customer) {
    const warn =
      c._count && c._count.sales > 0
        ? `\n\n${c._count.sales} invoice(s) reference this customer — they keep the billing details, only the directory record is removed.`
        : "";
    if (!confirm(`Delete customer "${c.name}"?${warn}`)) return;
    try {
      await api(`/api/customers/${c.id}`, { method: "DELETE" });
      load();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not delete customer");
    }
  }

  return (
    <div className="w-full flex-1 p-4">
      <ListHeader title="Customers">
        <SearchBox
          value={q}
          onChange={setQ}
          placeholder="Search name, email, phone, company, address, notes…"
        />
        <FilterToggle
          active={owesOnly}
          onClick={() => setOwesOnly((v) => !v)}
          title="Show only customers with an unpaid invoice"
        >
          Owes money{owingCount > 0 ? ` (${owingCount})` : ""}
        </FilterToggle>
        <button
          type="button"
          className="btn-secondary ml-auto"
          title="A page with just the customer information form — no menus. Copy the link, or open it to hand a customer your phone or tablet."
          onClick={async () => {
            const url = `${window.location.origin}/customer-form${storeId ? `?store=${encodeURIComponent(storeId)}` : ""}`;
            try { await navigator.clipboard.writeText(url); } catch { /* clipboard blocked — the form still opens */ }
            setFormLinkCopied(true);
            setTimeout(() => setFormLinkCopied(false), 2500);
            window.open(url, "_blank", "noopener");
          }}
        >
          {formLinkCopied ? "Link copied ✓" : "Customer form"}
        </button>
        {canManage ? (
          <button onClick={() => setDraft({ ...emptyDraft })} className="btn-primary">
            + New customer
          </button>
        ) : (
          <span className="ml-auto text-xs text-zinc-400">View only</span>
        )}
      </ListHeader>

      <p className="mb-3 text-xs text-zinc-400">
        Customers are added automatically the first time you invoice them on the register.
      </p>

      {error && !draft && (
        <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
            <tr>
              <SortTh sortKey="name" activeKey={custSortKey} dir={custSortDir} onSort={custSortBy} className="px-4 py-2.5">
                Name
              </SortTh>
              <SortTh sortKey="company" activeKey={custSortKey} dir={custSortDir} onSort={custSortBy} className="px-4 py-2.5">
                Company
              </SortTh>
              <SortTh sortKey="email" activeKey={custSortKey} dir={custSortDir} onSort={custSortBy} className="px-4 py-2.5">
                Email
              </SortTh>
              <SortTh sortKey="phone" activeKey={custSortKey} dir={custSortDir} onSort={custSortBy} className="px-4 py-2.5">
                Phone
              </SortTh>
              <SortTh
                sortKey="invoices"
                activeKey={custSortKey}
                dir={custSortDir}
                onSort={custSortBy}
                align="right"
                className="px-4 py-2.5 text-right"
              >
                Invoices
              </SortTh>
              <SortTh
                sortKey="balance"
                activeKey={custSortKey}
                dir={custSortDir}
                onSort={custSortBy}
                align="right"
                className="px-4 py-2.5 text-right"
              >
                Balance due
              </SortTh>
              <th className="px-4 py-2.5"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {loading ? (
              <LoadingRow colSpan={7} />
            ) : shownCustomers.length === 0 ? (
              <EmptyRow colSpan={7}>
                {owesOnly
                  ? "No customer owes anything right now."
                  : `No customers${q.trim() ? " match your search" : " yet"}.`}
              </EmptyRow>
            ) : (
              sortedCustomers.map((c) => (
                <tr
                  key={c.id}
                  onClick={canManage ? () => openEdit(c) : undefined}
                  className={canManage ? "cursor-pointer hover:bg-zinc-50" : undefined}
                >
                  <td className="px-4 py-2.5 font-medium">
                    {c.name}
                    {c.taxExempt && (
                      <span
                        className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-normal ${
                          certExpired(c.taxExemptExpiresAt)
                            ? "bg-red-100 text-red-700"
                            : "bg-emerald-100 text-emerald-700"
                        }`}
                        title={
                          c.taxExemptExpiresAt
                            ? `Certificate ${certExpired(c.taxExemptExpiresAt) ? "expired" : "valid to"} ${new Date(
                                c.taxExemptExpiresAt,
                              ).toLocaleDateString()}`
                            : "Tax-exempt"
                        }
                      >
                        Tax-exempt{c.taxExemptReason ? ` — ${c.taxExemptReason}` : ""}{certExpired(c.taxExemptExpiresAt) ? " (expired)" : ""}
                      </span>
                    )}
                    {c.customerType && (
                      <span className="ml-2 text-[11px] font-normal text-zinc-500">{c.customerType}</span>
                    )}
                    {c.paymentTerms && (
                      <span className="ml-2 text-[11px] font-normal text-zinc-400">
                        {c.paymentTerms}
                      </span>
                    )}
                    {c.storeCreditCents > 0 && (
                      <span className="ml-2 rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-normal text-indigo-700">
                        {formatMoney(c.storeCreditCents)} credit
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-zinc-500">{c.company || "—"}</td>
                  <td className="px-4 py-2.5 text-zinc-500">{c.email || "—"}</td>
                  <td className="px-4 py-2.5 text-zinc-500">{formatPhone(c.phone) || "—"}</td>
                  <td className="px-4 py-2.5 text-right text-zinc-500">{c._count?.sales ?? 0}</td>
                  <td className="px-4 py-2.5 text-right whitespace-nowrap">
                    {(c.openBalanceCents ?? 0) > 0 ? (
                      <span className="font-medium text-amber-700">
                        {formatMoney(c.openBalanceCents!)}
                        {(c.openInvoiceCount ?? 0) > 1 && (
                          <span className="ml-1 text-xs font-normal text-amber-500">
                            ({c.openInvoiceCount})
                          </span>
                        )}
                      </span>
                    ) : (
                      <span className="text-zinc-300">—</span>
                    )}
                  </td>
                  <td
                    className="px-4 py-2.5 text-right whitespace-nowrap"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <Link href={`/?customer=${c.id}`} className="btn-ghost text-xs text-indigo-600">
                      New invoice
                    </Link>
                    {canManage && (
                      <button
                        onClick={() => remove(c)}
                        className="btn-ghost text-xs text-red-500"
                      >
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {draft && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
          onClick={() => setDraft(null)}
        >
          <div
            className="card max-h-[90vh] w-full max-w-md overflow-y-auto p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="mb-4 text-lg font-semibold">
              {draft.id ? "Edit customer" : "New customer"}
            </h2>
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
                  <label className="label">Company</label>
                  <input
                    className="input"
                    value={draft.company}
                    onChange={(e) => setDraft({ ...draft, company: e.target.value })}
                  />
                </div>
                <div>
                  <label className="label">Phone</label>
                  <PhoneInput
                    value={draft.phone}
                    onChange={(v) => setDraft({ ...draft, phone: v })}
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
                <label className="label">Billing address</label>
                <AddressFields
                  street={draft.street}
                  city={draft.city}
                  state={draft.state}
                  stateOther={draft.stateOther}
                  zip={draft.zip}
                  onStreet={(v) => setDraft({ ...draft, street: v })}
                  onCity={(v) => setDraft({ ...draft, city: v })}
                  onState={(v) => setDraft({ ...draft, state: v })}
                  onStateOther={(v) => setDraft({ ...draft, stateOther: v })}
                  onZip={(v) => setDraft({ ...draft, zip: v })}
                />
              </div>
              <div>
                <label className="label">Customer type</label>
                <select
                  className="input"
                  value={draft.customerType}
                  onChange={(e) => setDraft({ ...draft, customerType: e.target.value })}
                >
                  <option value="">— Not set —</option>
                  {CUSTOMER_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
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

              <div>
                <label className="label">Payment terms</label>
                <select
                  className="input"
                  value={draft.paymentTerms}
                  onChange={(e) => setDraft({ ...draft, paymentTerms: e.target.value })}
                >
                  <option value="">Due on receipt (no due date)</option>
                  {TERMS.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  Invoices for this customer get a due date of the sale date plus the term.
                </p>
              </div>

              <div className="rounded-md border border-zinc-200 p-3">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input
                    type="checkbox"
                    checked={draft.taxExempt}
                    onChange={(e) => setDraft({ ...draft, taxExempt: e.target.checked })}
                  />
                  Sales-tax exempt
                </label>
                {draft.taxExempt && (
                  <div className="mt-3 space-y-3">
                    <div>
                      <label className="label">Reason for exemption</label>
                      <select
                        className="input"
                        value={draft.taxExemptReason}
                        onChange={(e) => setDraft({ ...draft, taxExemptReason: e.target.value })}
                      >
                        <option value="">— Select a reason —</option>
                        {TAX_EXEMPT_REASONS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                      <p className="mt-0.5 text-[11px] text-zinc-400">Used to total exempt sales by reason on the Sales Tax report.</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="label">Certificate no.</label>
                        <input
                          className="input"
                          value={draft.taxExemptCertNumber}
                          onChange={(e) =>
                            setDraft({ ...draft, taxExemptCertNumber: e.target.value })
                          }
                        />
                      </div>
                      <div>
                        <label className="label">Issuing state</label>
                        <input
                          className="input"
                          placeholder="e.g. TN"
                          value={draft.taxExemptState}
                          onChange={(e) => setDraft({ ...draft, taxExemptState: e.target.value })}
                        />
                      </div>
                    </div>
                    <div>
                      <label className="label">Expires</label>
                      <input
                        type="date"
                        className="input"
                        value={draft.taxExemptExpiresAt}
                        onChange={(e) =>
                          setDraft({ ...draft, taxExemptExpiresAt: e.target.value })
                        }
                      />
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        After this date, sales to this customer are taxed again. Leave blank for
                        no expiry.
                      </p>
                    </div>
                    <div>
                      <label className="label">Exemption certificate</label>
                      {!draft.id ? (
                        <p className="text-[11px] text-zinc-400">
                          Save the customer first, then re-open to attach the certificate file.
                        </p>
                      ) : draft.taxExemptDocName ? (
                        <div className="flex flex-wrap items-center gap-2 text-sm">
                          <span className="truncate text-zinc-600">📄 {draft.taxExemptDocName}</span>
                          <button
                            type="button"
                            onClick={viewDoc}
                            className="btn-ghost h-7 px-2 text-xs text-indigo-600"
                          >
                            View
                          </button>
                          <button
                            type="button"
                            onClick={removeDoc}
                            disabled={docBusy}
                            className="btn-ghost h-7 px-2 text-xs text-red-500"
                          >
                            Remove
                          </button>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <input
                            type="file"
                            accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                            disabled={docBusy}
                            onChange={(e) => {
                              const f = e.target.files?.[0];
                              if (f) uploadDoc(f);
                              e.target.value = "";
                            }}
                            className="text-xs"
                          />
                          {docBusy && <span className="text-xs text-zinc-400">Uploading…</span>}
                        </div>
                      )}
                      <p className="mt-0.5 text-[11px] text-zinc-400">
                        PDF, PNG, JPG or WEBP, up to 10 MB. Stored privately.
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {draft.id && (
                <div className="rounded-md border border-zinc-200 p-3">
                  <div className="flex items-baseline justify-between">
                    <span className="text-sm font-medium">Store credit</span>
                    <span className="text-sm font-semibold">
                      {credit === null ? "…" : formatMoney(credit)}
                    </span>
                  </div>
                  <div className="mt-2 flex flex-wrap items-end gap-2">
                    <div>
                      <label className="label">Amount</label>
                      <MoneyInput
                        cents={creditAmt}
                        onCentsChange={setCreditAmt}
                        className="input h-8 w-28 text-right"
                      />
                    </div>
                    <input
                      className="input h-8 flex-1"
                      placeholder="Reason (e.g. goodwill, price match)"
                      value={creditReason}
                      onChange={(e) => setCreditReason(e.target.value)}
                    />
                    <button
                      type="button"
                      onClick={() => adjustCredit(1)}
                      disabled={creditBusy || creditAmt <= 0}
                      className="btn-primary h-8 text-xs"
                    >
                      Add
                    </button>
                    <button
                      type="button"
                      onClick={() => adjustCredit(-1)}
                      disabled={creditBusy || creditAmt <= 0}
                      className="btn-secondary h-8 text-xs"
                    >
                      Remove
                    </button>
                  </div>
                  {ledger.length > 0 && (
                    <ul className="mt-2 max-h-32 space-y-0.5 overflow-y-auto text-[11px] text-zinc-500">
                      {ledger.map((e) => (
                        <li key={e.id}>
                          {e.amountCents >= 0 ? "+" : "−"}
                          {formatMoney(Math.abs(e.amountCents))} · {e.kind}
                          {e.reason ? ` · ${e.reason}` : ""}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {draft.id && (
                <div className="rounded-md border border-zinc-200 p-3">
                  <p className="mb-2 text-sm font-medium">
                    Locations
                    <span className="ml-2 font-normal text-zinc-400">{custLocations.length}</span>
                  </p>
                  <p className="mb-2 text-[11px] text-zinc-400">
                    For a business with more than one site. When charging on the register you pick
                    which one — its address goes on the invoice.
                  </p>
                  {custLocations.length > 0 && (
                    <ul className="mb-2 divide-y divide-zinc-100 text-sm">
                      {custLocations.map((l) => (
                        <li key={l.id} className="flex items-start justify-between gap-2 py-1.5">
                          <span className="min-w-0">
                            <span className="font-medium">{l.label}</span>
                            {(l.address || l.contact || l.phone) && (
                              <span className="block truncate text-xs text-zinc-400">
                                {[l.contact, formatPhone(l.phone), l.address]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            )}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeLocation(l.id)}
                            className="btn-ghost shrink-0 px-1.5 py-0 text-[11px] text-red-500"
                          >
                            Remove
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="grid gap-2 sm:grid-cols-2">
                    <input
                      className="input h-8"
                      placeholder="Label (e.g. Downtown)"
                      value={locForm.label}
                      onChange={(e) => setLocForm({ ...locForm, label: e.target.value })}
                    />
                    <input
                      className="input h-8"
                      placeholder="Contact (optional)"
                      value={locForm.contact}
                      onChange={(e) => setLocForm({ ...locForm, contact: e.target.value })}
                    />
                    <input
                      className="input h-8"
                      placeholder="Phone (optional)"
                      value={locForm.phone}
                      onChange={(e) => setLocForm({ ...locForm, phone: e.target.value })}
                    />
                  </div>
                  <div className="mt-2 flex items-center justify-between">
                    <span className="label mb-0">Address</span>
                    <button
                      type="button"
                      onClick={() =>
                        setLocForm({
                          ...locForm,
                          street: draft.street,
                          city: draft.city,
                          state: draft.state,
                          stateOther: draft.stateOther,
                          zip: draft.zip,
                        })
                      }
                      className="text-[11px] text-indigo-600 underline"
                    >
                      Same as billing address
                    </button>
                  </div>
                  <AddressFields
                    street={locForm.street}
                    city={locForm.city}
                    state={locForm.state}
                    stateOther={locForm.stateOther}
                    zip={locForm.zip}
                    onStreet={(v) => setLocForm({ ...locForm, street: v })}
                    onCity={(v) => setLocForm({ ...locForm, city: v })}
                    onState={(v) => setLocForm({ ...locForm, state: v })}
                    onStateOther={(v) => setLocForm({ ...locForm, stateOther: v })}
                    onZip={(v) => setLocForm({ ...locForm, zip: v })}
                  />
                  <button
                    type="button"
                    onClick={addLocation}
                    disabled={locBusy || !locForm.label.trim()}
                    className="btn-secondary mt-2 h-8 text-xs"
                  >
                    {locBusy ? "Adding…" : "Add location"}
                  </button>
                </div>
              )}

              {draft.id && (
                <div className="rounded-md border border-zinc-200 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium">
                      Sales &amp; invoices
                      <span className="ml-2 font-normal text-zinc-400">
                        {shownCustSales.length}
                        {effectiveLocationFilter ? ` of ${custSales.length}` : ""}
                      </span>
                    </p>
                    {salesLocationOptions.length > 1 && (
                      <select
                        className="input h-7 w-auto text-xs"
                        value={effectiveLocationFilter}
                        onChange={(e) => setSalesLocationFilter(e.target.value)}
                        aria-label="Filter sales by location"
                      >
                        <option value="">All locations</option>
                        {salesLocationOptions.map((loc) => (
                          <option key={loc} value={loc}>
                            {loc === MAIN_LOC ? "Main address" : loc}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                  {custSales.length === 0 ? (
                    <p className="text-xs text-zinc-400">No sales yet.</p>
                  ) : shownCustSales.length === 0 ? (
                    <p className="text-xs text-zinc-400">No sales for this location.</p>
                  ) : (
                    <ul className="max-h-56 divide-y divide-zinc-100 overflow-y-auto text-sm">
                      {shownCustSales.map((s) => {
                        const overdue =
                          s.status === "INVOICED" && !!s.dueDate && new Date(s.dueDate) < new Date();
                        return (
                        <li key={s.id}>
                          <button
                            type="button"
                            onClick={() => setOpenInvoiceId(s.id)}
                            className="flex w-full items-center justify-between gap-2 py-1.5 text-left hover:bg-zinc-50"
                          >
                            <span>
                              <span className="font-medium">#{s.number}</span>
                              <span className="ml-2 text-xs text-zinc-400">
                                {formatDateOnly(s.createdAt)}
                              </span>
                              {s.customerLocationSnapshot && (
                                <span className="ml-2 text-xs text-indigo-500">
                                  {s.customerLocationSnapshot}
                                </span>
                              )}
                              {s.dueDate && (
                                <span
                                  className={`ml-2 text-xs ${overdue ? "font-medium text-red-600" : "text-zinc-400"}`}
                                >
                                  due {formatDateOnly(s.dueDate)}
                                </span>
                              )}
                            </span>
                            <span className="flex items-center gap-2">
                              <SaleStatusPill
                                status={s.status ?? ""}
                                totalCents={s.totalCents}
                                amountPaidCents={s.amountPaidCents}
                                refundedCents={s.refundedCents}
                              />
                              <span className="font-medium tabular-nums">
                                {formatMoney(s.totalCents)}
                              </span>
                            </span>
                          </button>
                        </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>

            {error && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

            <div className="mt-5 flex gap-2">
              <button onClick={() => setDraft(null)} className="btn-secondary flex-1">
                Cancel
              </button>
              <button
                onClick={save}
                disabled={saving || !draft.name.trim()}
                className="btn-primary flex-1"
              >
                {saving ? "Saving…" : "Save customer"}
              </button>
            </div>
          </div>
        </div>
      )}

      {openInvoiceId && (
        <InvoiceModal
          saleId={openInvoiceId}
          onClose={() => setOpenInvoiceId(null)}
          onChanged={() => {
            if (draft?.id) loadCustSales(draft.id);
            load();
          }}
          canManage={canManage}
          isAdmin={isAdmin}
        />
      )}
    </div>
  );
}
