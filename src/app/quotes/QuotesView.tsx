"use client";

import { formatCentral } from "@/lib/date";
import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { usePaged } from "@/lib/usePaged";
import { Pager } from "@/components/Pager";
import { QuoteModal } from "@/components/QuoteModal";
import { QuoteStatusPill } from "@/components/QuoteStatusPill";
import { ListHeader, SearchBox, FilterChips } from "@/components/ListToolbar";
import { LoadingRow, EmptyRow } from "@/components/TableState";
import type { Quote, QuoteStatus, Store } from "@/lib/types";

type Filter = QuoteStatus | "ALL";

const FILTERS: { key: Filter; label: string }[] = [
  { key: "OPEN", label: "Open" },
  { key: "APPROVED", label: "Approved" },
  { key: "CONVERTED", label: "Converted" },
  { key: "REJECTED", label: "Rejected" },
  { key: "ALL", label: "All" },
];

export function QuotesView({
  canManage = true,
  isAdmin = false,
}: {
  canManage?: boolean;
  isAdmin?: boolean;
}) {
  const [term, setTerm] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("OPEN");
  const [storeId, setStoreId] = useState(""); // "" = every store (admin only)
  const [stores, setStores] = useState<Store[]>([]);
  const [quotes, setQuotes] = useState<Quote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openQuoteId, setOpenQuoteId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ take: "500" });
      if (filter !== "ALL") qs.set("status", filter);
      if (query.trim()) qs.set("q", query.trim());
      if (storeId) qs.set("storeId", storeId);
      const res = await api<{ quotes: Quote[] }>(`/api/quotes?${qs.toString()}`);
      setQuotes(res.quotes);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load quotes");
    } finally {
      setLoading(false);
    }
  }, [filter, query, storeId]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (!isAdmin) return;
    api<{ stores: Store[] }>("/api/stores?all=1")
      .then((r) => setStores(r.stores))
      .catch(() => {});
  }, [isAdmin]);

  // Deep link from a related record (e.g. the header's global search):
  // /quotes?open=<id> opens that quote straight away.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("open");
    if (id) {
      setOpenQuoteId(id);
      window.history.replaceState(null, "", "/quotes");
    }
  }, []);

  const pg = usePaged(quotes);
  const showStore = isAdmin && !storeId;
  const cols = showStore ? 6 : 5;

  return (
    <div className="w-full flex-1 p-4">
      <ListHeader title="Quotes">
        <Link href="/quotes/new" className="btn-secondary">
          Build a quote
        </Link>
        <SearchBox
          mode="submit"
          value={term}
          onChange={setTerm}
          onSubmit={setQuery}
          placeholder="Search quote # or customer…"
        />
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {isAdmin && stores.length > 0 && (
            <select
              className="input mr-1 h-8 w-auto min-w-44 text-sm"
              value={storeId}
              onChange={(e) => setStoreId(e.target.value)}
              aria-label="Filter quotes by store"
            >
              <option value="">All stores</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          <FilterChips options={FILTERS} value={filter} onChange={setFilter} />
        </div>
      </ListHeader>

      {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
      {query && !loading && (
        <p className="mb-2 text-sm text-zinc-500">
          {pg.total} result{pg.total === 1 ? "" : "s"} for &ldquo;{query}&rdquo;
        </p>
      )}

      <Pager {...pg} className="mb-2 justify-end" />

      <div className="card overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500">
            <tr>
              <th className="px-4 py-2.5">#</th>
              <th className="px-4 py-2.5">Date</th>
              <th className="px-4 py-2.5">Customer</th>
              {showStore && <th className="px-4 py-2.5">Store</th>}
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Total</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-100">
            {loading ? (
              <LoadingRow colSpan={cols} />
            ) : pg.total === 0 ? (
              <EmptyRow colSpan={cols}>No quotes.</EmptyRow>
            ) : (
              pg.pageItems.map((q) => {
                const customer =
                  q.customerCompanySnapshot ||
                  q.customerNameSnapshot ||
                  (q.customer && "name" in q.customer ? q.customer.name : "") ||
                  "—";
                return (
                  <tr
                    key={q.id}
                    onClick={() => setOpenQuoteId(q.id)}
                    className="cursor-pointer hover:bg-zinc-50"
                  >
                    <td className="px-4 py-2.5 font-medium">Q-{q.number}</td>
                    <td className="px-4 py-2.5 text-zinc-500">
                      {new Date(q.createdAt).toLocaleDateString([], {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-600">{customer}</td>
                    {showStore && (
                      <td className="px-4 py-2.5 text-zinc-400">
                        {(q.storeNameSnapshot || "").replace(/^Chef and Beyond - /, "") || "—"}
                      </td>
                    )}
                    <td className="px-4 py-2.5">
                      <QuoteStatusPill status={q.status} />
                      {q.emailLogs?.[0] && (
                        <span
                          className="ml-1.5 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700"
                          title="Last emailed to the customer"
                        >
                          Emailed {formatCentral(q.emailLogs[0].createdAt)}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-medium tabular-nums">
                      {formatMoney(q.totalCents)}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {openQuoteId && (
        <QuoteModal
          quoteId={openQuoteId}
          onClose={() => setOpenQuoteId(null)}
          onChanged={load}
          canManage={canManage}
          isAdmin={isAdmin}
        />
      )}
    </div>
  );
}
