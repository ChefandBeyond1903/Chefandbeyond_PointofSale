"use client";

import { WebsiteCatalogResults } from "@/components/WebsiteCatalogResults";
import type { Product } from "@/lib/types";

/**
 * Pop-up that searches chefandbeyond.com for `query` and lets the user add a
 * product to the POS (asking for its cost), so a quote/invoice line can use it.
 */
export function WebsiteAddModal({
  query,
  onAdded,
  onClose,
}: {
  query: string;
  onAdded: (product: Product) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[70] flex items-start justify-center overflow-y-auto bg-black/40 p-4 pt-16"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-2xl rounded-xl bg-white p-4 shadow-xl">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-base font-semibold">Add a product from chefandbeyond.com</h2>
          <button type="button" onClick={onClose} className="btn-ghost h-8 px-2 text-sm">
            Close
          </button>
        </div>
        <p className="mb-2 text-xs text-zinc-500">
          Showing website results for <span className="font-medium">&ldquo;{query.trim()}&rdquo;</span>
          . Products already in your POS aren&rsquo;t listed.
        </p>
        <WebsiteCatalogResults query={query} onAdded={onAdded} />
        {query.trim().length < 2 && (
          <p className="text-sm text-zinc-500">Type at least 2 characters to search.</p>
        )}
      </div>
    </div>
  );
}
