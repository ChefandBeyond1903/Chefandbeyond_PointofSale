"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { todayInputValue } from "@/lib/date";
import { matchesSearch } from "@/lib/search";
import { parseOneLineAddress } from "@/lib/address";
import { phoneDigits } from "@/lib/phone";
import { splitSerials, joinSerials, tracksSerials } from "@/lib/serials";
import { MoneyInput } from "@/components/MoneyInput";
import { PercentInput } from "@/components/PercentInput";
import { QuickAddProductModal } from "@/components/QuickAddProductModal";
import { AddonPrompt, useProductAddons, useUsedWarrantyProduct, usedWarrantyOffer, type AddonOffer } from "@/components/AddonPrompt";
import { WebsiteAddModal } from "@/components/WebsiteAddModal";
import { WebsiteHitList } from "@/components/WebsiteHitList";
import { ReceiptModal } from "@/components/ReceiptModal";
import { QuoteReceiptModal } from "@/components/QuoteReceiptModal";
import { computeSale } from "@/lib/sale";
import { SendInvoiceEmailModal } from "@/components/SendInvoiceEmailModal";
import { PaymentMethodSelect, usePaymentMethods } from "@/components/PaymentMethodPicker";
import type { Category, Customer, CustomerLocation, Product, Sale, Store } from "@/lib/types";

type ProductLite = {
  id: string;
  name: string;
  sku: string;
  priceCents: number;
  umrpCents: number;
  description: string | null;
  vendor: string;
  category: { id: string; name: string } | null;
};

type DiscMode = "AMOUNT" | "PERCENT";

type Line = {
  key: string;
  productId: string | null;
  productName: string;
  sku: string;
  // Negative = an item coming back (a return): takes its value off the total
  // and puts it back in stock. Managers/admins only.
  quantity: number;
  // True while a "-" has been typed but no digits yet, so the field can show it.
  negative?: boolean;
  unitPriceCents: number;
  // Resolved $ discount when discMode is AMOUNT; derived from discPercent
  // (via resolveLineDiscount) when PERCENT — same split as the register.
  discountCents: number;
  discPercent: number;
  discMode: DiscMode;
  serialNumber: string;
};

const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Math.random());

const blankLine = (): Line => ({
  key: uid(),
  productId: null,
  productName: "",
  sku: "",
  quantity: 1,
  unitPriceCents: 0,
  discountCents: 0,
  discPercent: 0,
  discMode: "AMOUNT",
  serialNumber: "",
});

/** The line's $ discount, resolved from whichever of $/% is active. */
function resolveLineDiscount(l: Line): number {
  const base = l.quantity * l.unitPriceCents;
  const raw = l.discMode === "PERCENT" ? Math.round((base * l.discPercent) / 100) : l.discountCents;
  return Math.max(0, Math.min(base, raw));
}

function lineNetCents(l: Line): number {
  return l.quantity * l.unitPriceCents - resolveLineDiscount(l);
}

// Keeps an in-progress invoice across an accidental sign-out (the idle
// timer, a dropped session) — nothing typed in is lost when logging back in.
// One slot per browser; keyed to the signed-in user so a different person
// logging in on the same device doesn't inherit it.
const DRAFT_KEY = "cbpos.invoiceDraft";

type InvoiceDraft = {
  userId: string;
  storeId: string;
  salespersonId?: string;
  manualNumber: string;
  manualDate: string;
  custId: string | null;
  custName: string;
  custEmail: string;
  custPhone: string;
  custCompany: string;
  custAddress: string;
  custLocationId: string;
  shipDifferent?: boolean;
  shipAddress?: string;
  lines: Line[];
  shippingCents: number;
  ccFeeBps: number;
  manualTaxOpen: boolean;
  manualTaxState: string;
  manualTaxCents: number;
  leaveUnpaid: boolean;
  paymentMethod: string;
  amountReceived: number | null;
  tenderedCents: number;
  checkNumber: string;
  paymentNote: string;
  tradeInDescription: string;
};

/**
 * A full-page invoice entry form — for the back office, not the register:
 * pick/add a customer, pick/add products (with cost/vendor via the usual
 * quick-add), line + order discounts, shipping, and a payment (or leave it
 * unpaid). Admins can also set the real invoice # and backdate it, for
 * entering an invoice that's being migrated from another system.
 *
 * With kind="quote" the same layout builds a quote: no payment, nothing is
 * charged and no stock moves.
 */
export function InvoiceForm({
  role,
  userId,
  kind = "invoice",
}: {
  kind?: "invoice" | "quote";
  role: "CASHIER" | "MANAGER" | "ADMIN";
  userId: string;
}) {
  const router = useRouter();
  const isAdmin = role === "ADMIN";
  const isQuote = kind === "quote";
  const draftKey = isQuote ? "cbpos.quoteDraft" : DRAFT_KEY;

  const [products, setProducts] = useState<ProductLite[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Admin-only: which store this invoice is rung at, and manual overrides for
  // entering a historical invoice under its real number/date.
  const [storeId, setStoreId] = useState("");
  // "" = credit the signed-in admin.
  const [salespersonId, setSalespersonId] = useState("");
  const [salespeople, setSalespeople] = useState<{ id: string; name: string }[]>([]);
  const [manualNumber, setManualNumber] = useState("");
  const [manualDate, setManualDate] = useState("");
  const [manualNumberConflict, setManualNumberConflict] = useState<{ number: number; name: string } | null>(
    null,
  );

  // Bill-to customer — pick an existing one, or type a new name/details and
  // it's created automatically (same as the register).
  const [custId, setCustId] = useState<string | null>(null);
  const [custName, setCustName] = useState("");
  const [custEmail, setCustEmail] = useState("");
  const [custPhone, setCustPhone] = useState("");
  const [custCompany, setCustCompany] = useState("");
  const [custAddress, setCustAddress] = useState("");
  // A specific ship-to location, for a customer with more than one on file
  // (e.g. a district with several school sites) — its address/contact win
  // over the customer's own when picked.
  const [custLocationId, setCustLocationId] = useState("");
  // "Same email/phone as an existing customer — is this a different location?"
  const [dupMatch, setDupMatch] = useState<Customer | null>(null);
  // "Also sell the gas hose?" — add-ons suggested when equipment is picked onto a line.
  const addonMap = useProductAddons();
  const usedWarranty = useUsedWarrantyProduct();
  const [addonPrompt, setAddonPrompt] = useState<{ name: string; offers: AddonOffer[] } | null>(null);
  const dupResolver = useRef<((c: "location" | "separate" | "cancel") => void) | null>(null);
  const separateOkKey = useRef("");
  // This invoice ships somewhere other than the customer's address — typed in
  // by hand, for this invoice only.
  const [shipDifferent, setShipDifferent] = useState(false);
  const [shipAddress, setShipAddress] = useState("");
  const [custOpen, setCustOpen] = useState(false);
  const custInputRef = useRef<HTMLInputElement>(null);

  const [lines, setLines] = useState<Line[]>([blankLine(), blankLine(), blankLine()]);
  const [quickAddRowKey, setQuickAddRowKey] = useState<string | null>(null);
  const [webAdd, setWebAdd] = useState<{ rowKey: string; query: string } | null>(null);

  const [shippingCents, setShippingCents] = useState(0);
  // Card-processing surcharge, as a % of the total — not taxed, added on
  // top, only when actually needed for this invoice.
  const [ccFeeBps, setCcFeeBps] = useState(0);
  const [ccFeeCentsPreview, setCcFeeCentsPreview] = useState(0);
  // For an invoice already taxed elsewhere (e.g. a website order taxed for
  // another state) — replaces the calculated tax with the exact amount
  // collected, broken out by state under Reports → Tax by state.
  const [manualTaxOpen, setManualTaxOpen] = useState(false);
  const [manualTaxState, setManualTaxState] = useState("");
  const [manualTaxCents, setManualTaxCents] = useState(0);

  const [leaveUnpaid, setLeaveUnpaid] = useState(false);
  const [paymentPick, setPaymentMethod] = useState<string | null>(null);
  const [paymentMethods, setPaymentMethods] = usePaymentMethods();
  // null = "the full amount" — kept in sync with the live total until typed in.
  const [amountReceived, setAmountReceived] = useState<number | null>(null);
  const [tenderedCents, setTenderedCents] = useState(0);
  const [checkNumber, setCheckNumber] = useState("");
  // No card reader on this back-office form — a Card payment here is always
  // just a record of a charge taken elsewhere (the website's own checkout,
  // a standalone terminal, …), never a live Stripe charge. This is where
  // that reference/confirmation # goes.
  const [paymentNote, setPaymentNote] = useState("");
  // What's being traded in, when paymentMethod is TRADE — becomes a new
  // product received into inventory when the invoice saves.
  const [tradeInDescription, setTradeInDescription] = useState("");

  // Non-admin: the operator's own store (name + tax rate), shown for parity
  // with the register. An admin instead picks one below — required, since
  // it's what sets the tax rate (same rule as the register).
  const [myStoreName, setMyStoreName] = useState<string | null>(null);
  const [myStoreTaxRateBps, setMyStoreTaxRateBps] = useState<number | null>(null);

  const [previewTotalCents, setPreviewTotalCents] = useState<number | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [savedSale, setSavedSale] = useState<{ id: string; number: number } | null>(null);
  const [savedQuote, setSavedQuote] = useState<{ id: string; number: number } | null>(null);
  const [withSpecs, setWithSpecs] = useState(false);
  const saved = isQuote ? savedQuote : savedSale;
  const [printOpen, setPrintOpen] = useState(false);
  const [emailOpen, setEmailOpen] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const [p, c, cu] = await Promise.all([
          api<{ products: ProductLite[] }>("/api/products?take=5000"),
          api<{ categories: Category[] }>("/api/categories"),
          api<{ customers: Customer[] }>("/api/customers"),
        ]);
        setProducts(p.products);
        setCategories(c.categories);
        setCustomers(cu.customers);
        if (isAdmin) {
          const s = await api<{ stores: Store[] }>("/api/stores");
          setStores(s.stores);
          const sp = await api<{ people: { id: string; name: string }[] }>("/api/salespeople");
          setSalespeople(sp.people);
        } else {
          const me = await api<{
            user: { storeName?: string | null; storeTaxRateBps?: number | null } | null;
          }>("/api/auth/me");
          setMyStoreName(me.user?.storeName ?? null);
          setMyStoreTaxRateBps(me.user?.storeTaxRateBps ?? null);
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Failed to load");
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Warn as soon as a manually-typed invoice # collides with an existing
  // one, instead of only finding out after Save — debounced, admin only
  // (manual numbering is admin-only to begin with).
  useEffect(() => {
    if (!isAdmin) return;
    const trimmed = manualNumber.trim();
    const t = setTimeout(() => {
      if (!trimmed) {
        setManualNumberConflict(null);
        return;
      }
      api<{ conflict: { id: string; number: number; name: string } | null }>(
        `/api/sales/check-number?number=${encodeURIComponent(trimmed)}`,
      )
        .then((r) => setManualNumberConflict(r.conflict))
        .catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [isAdmin, manualNumber]);

  // Scroll the error banner into view whenever one appears — Save is way up
  // top, so after scrolling down to fill in payment/items a validation error
  // (e.g. "Add a customer before saving") was easy to miss entirely, making
  // repeated clicks on Save look like they weren't doing anything.
  useEffect(() => {
    if (error) window.scrollTo({ top: 0, behavior: "smooth" });
  }, [error]);

  // Restore an in-progress draft left from before a sign-out/reload — once,
  // on mount, before the save effect below starts overwriting it.
  const draftHydrated = useRef(false);
  useEffect(() => {
    if (draftHydrated.current) return;
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const d = JSON.parse(raw) as Partial<InvoiceDraft>;
        if (d.userId !== userId) {
          localStorage.removeItem(draftKey);
        } else {
          if (d.storeId !== undefined) setStoreId(d.storeId);
          if (d.salespersonId !== undefined) setSalespersonId(d.salespersonId);
          if (d.manualNumber !== undefined) setManualNumber(d.manualNumber);
          if (d.manualDate !== undefined) setManualDate(d.manualDate);
          if (d.custId !== undefined) setCustId(d.custId);
          if (d.custName !== undefined) setCustName(d.custName);
          if (d.custEmail !== undefined) setCustEmail(d.custEmail);
          if (d.custPhone !== undefined) setCustPhone(d.custPhone);
          if (d.custCompany !== undefined) setCustCompany(d.custCompany);
          if (d.custAddress !== undefined) setCustAddress(d.custAddress);
          if (d.custLocationId !== undefined) setCustLocationId(d.custLocationId);
          if (d.shipDifferent !== undefined) setShipDifferent(d.shipDifferent);
          if (d.shipAddress !== undefined) setShipAddress(d.shipAddress);
          if (Array.isArray(d.lines) && d.lines.length > 0) setLines(d.lines);
          if (d.shippingCents !== undefined) setShippingCents(d.shippingCents);
          if (d.ccFeeBps !== undefined) setCcFeeBps(d.ccFeeBps);
          if (d.manualTaxOpen !== undefined) setManualTaxOpen(d.manualTaxOpen);
          if (d.manualTaxState !== undefined) setManualTaxState(d.manualTaxState);
          if (d.manualTaxCents !== undefined) setManualTaxCents(d.manualTaxCents);
          if (d.leaveUnpaid !== undefined) setLeaveUnpaid(d.leaveUnpaid);
          if (d.paymentMethod !== undefined) setPaymentMethod(d.paymentMethod);
          if (d.amountReceived !== undefined) setAmountReceived(d.amountReceived);
          if (d.tenderedCents !== undefined) setTenderedCents(d.tenderedCents);
          if (d.checkNumber !== undefined) setCheckNumber(d.checkNumber);
          if (d.paymentNote !== undefined) setPaymentNote(d.paymentNote);
          if (d.tradeInDescription !== undefined) setTradeInDescription(d.tradeInDescription);
        }
      }
    } catch {
      /* ignore malformed/unavailable storage */
    }
    draftHydrated.current = true;
  }, [userId, draftKey]);

  function pickCustomer(c: Customer) {
    setCustId(c.id);
    setCustName(c.name);
    setCustEmail(c.email);
    setCustPhone(c.phone);
    setCustCompany(c.company);
    setCustAddress(c.address);
    setCustLocationId("");
    setCustOpen(false);
    // Switching to a customer with no payment terms — "leave unpaid" no
    // longer applies to this invoice.
    if (!c.paymentTerms) setLeaveUnpaid(false);
  }

  /**
   * A new customer whose email or phone matches an existing customer (but with a
   * different name) is probably another location of that customer — ask before
   * saving rather than silently merging or duplicating. Returns false to stop the save.
   */
  async function resolveSharedContact(): Promise<boolean> {
    if (custId || !custName.trim()) return true;
    const key = `${custName.trim().toLowerCase()}|${custEmail.trim().toLowerCase()}|${phoneDigits(custPhone)}`;
    if (separateOkKey.current === key) return true;
    const email = custEmail.trim().toLowerCase();
    const phone = phoneDigits(custPhone);
    const match = customers.find(
      (c) =>
        c.name.trim().toLowerCase() !== custName.trim().toLowerCase() &&
        ((email && c.email.trim().toLowerCase() === email) || (phone.length >= 7 && phoneDigits(c.phone) === phone)),
    );
    if (!match) return true;
    const choice = await new Promise<"location" | "separate" | "cancel">((resolve) => {
      dupResolver.current = resolve;
      setDupMatch(match);
    });
    setDupMatch(null);
    if (choice === "cancel") return false;
    if (choice === "separate") {
      separateOkKey.current = key;
      return true;
    }
    try {
      const addr = parseOneLineAddress(custAddress);
      const r = await api<{ location: CustomerLocation }>(`/api/customers/${match.id}/locations`, {
        method: "POST",
        body: JSON.stringify({
          label: custCompany.trim() || custName.trim(),
          street: addr.street,
          city: addr.city,
          state: addr.state,
          zip: addr.zip,
          contact: custName.trim(),
          phone: custPhone.trim(),
          email: custEmail.trim(),
        }),
      });
      setCustomers((cur) =>
        cur.map((c) => (c.id === match.id ? { ...c, locations: [...(c.locations ?? []), r.location] } : c)),
      );
      // Switch the invoice to the existing customer, shipping to the new location.
      setCustId(match.id);
      setCustName(match.name);
      setCustCompany(match.company);
      setCustLocationId(r.location.id);
      setError(`Added as a location of ${match.company || match.name}. Click Save again to finish.`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not add the location");
    }
    return false;
  }

  function pickCustomerLocation(locId: string) {
    setCustLocationId(locId);
    const c = customers.find((x) => x.id === custId);
    const loc = c?.locations?.find((l) => l.id === locId);
    if (loc) {
      if (loc.address) setCustAddress(loc.address);
      if (loc.phone) setCustPhone(loc.phone);
      if (loc.email) setCustEmail(loc.email);
    } else if (c) {
      setCustAddress(c.address);
      setCustPhone(c.phone);
      setCustEmail(c.email);
    }
  }

  // Matches a customer's own details, OR one of their other ship-to
  // locations by label/address/contact (e.g. typing "J Bruner" finds "Joe
  // Akers" via his "J Bruner" location) — location carries which one, so
  // selecting the row can pick that exact location, not just the customer.
  const custMatches = useMemo(() => {
    const s = custName.trim();
    if (!s || custId) return [];
    const out: { customer: Customer; location: CustomerLocation | null }[] = [];
    for (const c of customers) {
      if (matchesSearch(s, [c.name, c.email, c.phone, c.company])) {
        out.push({ customer: c, location: null });
        continue;
      }
      const loc = c.locations?.find((l) => matchesSearch(s, [l.label, l.address, l.contact]));
      if (loc) out.push({ customer: c, location: loc });
    }
    return out.slice(0, 8);
  }, [customers, custName, custId]);

  function selectCustomerMatch(m: { customer: Customer; location: CustomerLocation | null }) {
    pickCustomer(m.customer);
    // Apply the matched location directly (not via pickCustomerLocation,
    // which re-looks-up the customer by custId — still stale here since
    // pickCustomer's setCustId above hasn't committed yet).
    const loc = m.location;
    if (loc) {
      setCustLocationId(loc.id);
      if (loc.address) setCustAddress(loc.address);
      if (loc.phone) setCustPhone(loc.phone);
      if (loc.email) setCustEmail(loc.email);
    }
  }

  /** Offer a just-picked product's add-ons (skipping ones already on the invoice). */
  function offerAddons(productId: string, name: string) {
    const offers = (addonMap.get(productId) ?? []).filter((o) => !lines.some((l) => l.productId === o.product.id));
    // Used / consignment equipment: also offer the 30-day warranty (6% of its price).
    const item = products.find((p) => p.id === productId);
    const w = item ? usedWarrantyOffer(usedWarranty, item, item.priceCents) : null;
    if (w) offers.push(w);
    if (offers.length) setAddonPrompt({ name, offers });
  }

  function addAddonLines(picked: AddonOffer[]) {
    setLines((rows) => {
      const next = [...rows];
      for (const o of picked) {
        const at = next.findIndex((l) => l.productId === o.product.id);
        if (at >= 0) {
          // A second used item's warranty adds to the one warranty line.
          if (o.warranty) next[at] = { ...next[at], unitPriceCents: next[at].unitPriceCents + o.priceCents };
          continue;
        }
        const fresh: Line = {
          ...blankLine(),
          productId: o.product.id,
          productName: o.product.name,
          sku: o.product.sku,
          unitPriceCents: o.priceCents,
        };
        const blank = next.findIndex((l) => !l.productId && !l.productName.trim());
        if (blank >= 0) next[blank] = { ...fresh, key: next[blank].key };
        else next.push(fresh);
      }
      return next;
    });
    setAddonPrompt(null);
  }

  function onProductPick(rowKey: string, name: string) {
    const match = products.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
    if (match && lines.find((r) => r.key === rowKey)?.productId !== match.id) offerAddons(match.id, match.name);
    setLines((rows) =>
      rows.map((r) =>
        r.key !== rowKey
          ? r
          : {
              ...r,
              productName: name,
              productId: match?.id ?? null,
              sku: match ? match.sku : r.productId ? "" : r.sku,
              unitPriceCents: match ? match.priceCents : r.unitPriceCents,
            },
      ),
    );
  }

  function onProductSelect(rowKey: string, p: ProductLite) {
    if (lines.find((r) => r.key === rowKey)?.productId !== p.id) offerAddons(p.id, p.name);
    setLines((rows) =>
      rows.map((r) =>
        r.key !== rowKey
          ? r
          : { ...r, productName: p.name, productId: p.id, sku: p.sku, unitPriceCents: p.priceCents },
      ),
    );
  }

  // Typing in the Model # box: an exact model number fills in the line.
  function onModelPick(rowKey: string, sku: string) {
    const match = products.find((p) => p.sku.toLowerCase() === sku.trim().toLowerCase());
    if (match) return onProductSelect(rowKey, match);
    setLines((rows) =>
      rows.map((r) =>
        r.key !== rowKey
          ? r
          : { ...r, sku, productId: null, productName: r.productId ? "" : r.productName },
      ),
    );
  }

  function updateLine(key: string, patch: Partial<Line>) {
    setLines((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }

  // A line may never be priced below its minimum (UMRP) — except an admin,
  // who's only warned (see umrpViolations below) and may knowingly override
  // it. Same rule, and the same "snap on commit, not every keystroke"
  // approach, as the register (see snapLineToUmrp there).
  function snapLineToUmrp(key: string) {
    if (isAdmin) return;
    setLines((rows) =>
      rows.map((l) => {
        if (l.key !== key || !l.productId) return l;
        const umrp = products.find((p) => p.id === l.productId)?.umrpCents ?? 0;
        if (umrp <= 0 || l.quantity <= 0) return l;
        if (lineNetCents(l) >= umrp * l.quantity) return l;
        return {
          ...l,
          unitPriceCents: umrp,
          discountCents: 0,
          discPercent: 0,
          discMode: "AMOUNT" as const,
        };
      }),
    );
  }

  function addLine() {
    setLines((rows) => [...rows, blankLine(), blankLine(), blankLine(), blankLine(), blankLine()]);
  }
  function removeLine(key: string) {
    // Removing the only line leaves one blank row instead of none, so
    // there's always a row to add the next product to.
    setLines((rows) => {
      const next = rows.filter((r) => r.key !== key);
      return next.length > 0 ? next : [blankLine()];
    });
  }

  // Switch a line between $ and % without losing the value — same as the
  // register: carry the current resolved discount across into the other unit.
  function setLineDiscMode(key: string, mode: DiscMode) {
    setLines((rows) =>
      rows.map((r) => {
        if (r.key !== key || r.discMode === mode) return r;
        const base = r.quantity * r.unitPriceCents;
        const cents = resolveLineDiscount(r);
        return mode === "PERCENT"
          ? { ...r, discMode: mode, discPercent: base > 0 ? (cents / base) * 100 : 0 }
          : { ...r, discMode: mode, discountCents: cents };
      }),
    );
  }
  function setLineDiscAmount(key: string, cents: number) {
    updateLine(key, { discMode: "AMOUNT", discountCents: Math.max(0, cents) });
  }
  function setLineDiscPercent(key: string, pct: number) {
    updateLine(key, { discMode: "PERCENT", discPercent: Math.max(0, Math.min(100, pct)) });
  }
  function setLineSerial(key: string, serialNumber: string) {
    updateLine(key, { serialNumber });
  }

  const itemsSubtotalCents = lines.reduce((s, l) => s + l.quantity * l.unitPriceCents, 0);
  const lineDiscountsCents = lines.reduce((s, l) => s + resolveLineDiscount(l), 0);
  const netBeforeTaxCents = itemsSubtotalCents - lineDiscountsCents + shippingCents;
  const validLines = lines.filter((l) => l.productId && l.quantity !== 0);
  // Flags any line still below its minimum price — for a non-admin this
  // shouldn't normally happen (snapLineToUmrp corrects it on commit), but is
  // checked again at save time as a hard stop; for an admin it's a warning
  // only, since they're allowed to knowingly override it.
  const umrpViolations = validLines.flatMap((l) => {
    const p = products.find((pp) => pp.id === l.productId);
    const umrp = p?.umrpCents ?? 0;
    // A returned item (negative quantity) has no minimum price.
    if (umrp <= 0 || l.quantity < 0) return [];
    const net = lineNetCents(l);
    if (net >= umrp * l.quantity) return [];
    return [
      {
        key: l.key,
        name: p?.name ?? l.productName,
        minEachCents: umrp,
        eachCents: Math.floor(net / l.quantity),
      },
    ];
  });
  const hasCustomer = !!custId || custName.trim().length > 0;
  // Same rule as the register: only a customer set up with payment terms can
  // be left unpaid (billed later). Anyone else must have a payment recorded.
  const selectedCustomerTerms = custId ? (customers.find((c) => c.id === custId)?.paymentTerms ?? "") : "";
  const canLeaveUnpaid = !!selectedCustomerTerms;
  // An admin has no store of their own — same as the register, they must
  // pick one here, since it's what the tax rate (and inventory) comes from.
  const storeMissing = isAdmin && stores.length > 0 && !storeId;
  const selectedStore = stores.find((s) => s.id === storeId) ?? null;
  // Website store invoices are card payments taken on the website — default to Card.
  const paymentMethod = paymentPick ?? ((isAdmin ? selectedStore?.name : myStoreName) === "Chef and Beyond - Website" ? "CARD" : "CASH");
  const taxRateBps = isAdmin ? (selectedStore?.taxRateBps ?? null) : myStoreTaxRateBps;
  // A manually-entered tax replaces the calculated tax, so total it right here
  // as it's typed instead of waiting on the server preview.
  const manualBaseCents = netBeforeTaxCents + manualTaxCents;
  const manualCcFeeCents = Math.round((manualBaseCents * ccFeeBps) / 10_000);
  const estTaxCents = manualTaxOpen
    ? manualTaxCents
    : previewTotalCents !== null
      ? previewTotalCents - netBeforeTaxCents - ccFeeCentsPreview
      : null;
  // A quote is totalled right here, with the same math the server uses.
  const pickedCustomer = custId ? customers.find((c) => c.id === custId) : undefined;
  const taxExemptNow =
    !!pickedCustomer?.taxExempt &&
    (!pickedCustomer.taxExemptExpiresAt || new Date(pickedCustomer.taxExemptExpiresAt) >= new Date());
  const quoteTotals = computeSale(
    validLines.map((l) => ({
      productId: l.productId!,
      name: l.productName,
      unitPriceCents: l.unitPriceCents,
      quantity: l.quantity,
      lineDiscountCents: resolveLineDiscount(l),
    })),
    0,
    taxExemptNow ? 0 : (taxRateBps ?? 0),
    shippingCents,
  );
  const displayTotalCents = isQuote
    ? quoteTotals.totalCents
    : manualTaxOpen
      ? manualBaseCents + manualCcFeeCents
      : (previewTotalCents ?? netBeforeTaxCents);
  // Nothing typed in "Amount received" = nothing received yet (unpaid invoice).
  const noAmount = !leaveUnpaid && (amountReceived ?? 0) <= 0;
  const dueNowCents = leaveUnpaid ? 0 : Math.max(0, Math.min(amountReceived ?? 0, displayTotalCents));

  // Save the draft on every change; drop it once there's nothing worth
  // keeping (a fresh/empty form).
  useEffect(() => {
    if (!draftHydrated.current) return;
    try {
      const hasContent = hasCustomer || lines.some((l) => l.productId);
      if (!hasContent) {
        localStorage.removeItem(draftKey);
        return;
      }
      const draft: InvoiceDraft = {
        userId,
        storeId,
        salespersonId,
        manualNumber,
        manualDate,
        custId,
        custName,
        custEmail,
        custPhone,
        custCompany,
        custAddress,
        custLocationId,
        shipDifferent,
        shipAddress,
        lines,
        shippingCents,
        ccFeeBps,
        manualTaxOpen,
        manualTaxState,
        manualTaxCents,
        leaveUnpaid,
        paymentMethod,
        amountReceived,
        tenderedCents,
        checkNumber,
        paymentNote,
        tradeInDescription,
      };
      localStorage.setItem(draftKey, JSON.stringify(draft));
    } catch {
      /* storage full or unavailable — non-fatal */
    }
  }, [
    userId,
    storeId,
    salespersonId,
    manualNumber,
    manualDate,
    custId,
    custName,
    custEmail,
    custPhone,
    custCompany,
    custAddress,
    custLocationId,
    shipDifferent,
    shipAddress,
    lines,
    shippingCents,
    ccFeeBps,
    manualTaxOpen,
    manualTaxState,
    manualTaxCents,
    leaveUnpaid,
    paymentMethod,
    amountReceived,
    tenderedCents,
    checkNumber,
    paymentNote,
    tradeInDescription,
    hasCustomer,
    draftKey,
  ]);

  function customerPayload() {
    if (custId) {
      // Anything changed here on an existing customer is saved back onto
      // their record. With a ship-to location picked, the email/phone/address
      // fields hold that location's details, so only the company is synced.
      const cur = customers.find((c) => c.id === custId);
      const updates: { company?: string; email?: string; phone?: string; address?: string } = {};
      if (cur) {
        if (custCompany.trim() !== cur.company) updates.company = custCompany.trim();
        if (!custLocationId) {
          if (custEmail.trim() !== cur.email) updates.email = custEmail.trim();
          if (custPhone.trim() !== cur.phone) updates.phone = custPhone.trim();
          if (custAddress.trim() !== cur.address) updates.address = custAddress.trim();
        }
      }
      return {
        customerId: custId,
        ...(custLocationId ? { customerLocationId: custLocationId } : {}),
        ...(Object.keys(updates).length ? { customerUpdates: updates } : {}),
      };
    }
    if (custName.trim()) {
      return {
        customer: {
          name: custName.trim(),
          email: custEmail.trim(),
          phone: custPhone.trim(),
          company: custCompany.trim(),
          address: custAddress.trim(),
        },
      };
    }
    return {};
  }

  function buildPayload(dryRun: boolean) {
    return {
      dryRun,
      items: validLines.map((l) => ({
        productId: l.productId!,
        quantity: l.quantity,
        discountCents: resolveLineDiscount(l),
        unitPriceCents: l.unitPriceCents,
        ...(l.serialNumber.trim() ? { serialNumber: l.serialNumber.trim() } : {}),
      })),
      shippingCents,
      ccFeeBps,
      ...(isAdmin && storeId ? { storeId } : {}),
      ...(isAdmin && salespersonId && salespersonId !== userId ? { salespersonId } : {}),
      ...(isAdmin && manualNumber.trim() ? { number: parseInt(manualNumber.trim(), 10) } : {}),
      ...(isAdmin && manualDate ? { saleDate: manualDate } : {}),
      ...(paymentNote.trim() ? { note: paymentNote.trim() } : {}),
      ...(shipDifferent && shipAddress.trim() ? { shipToAddress: shipAddress.trim() } : {}),
      // The server requires a payment method up front for any customer who
      // isn't on terms (same rule as the register) — even to just total up a
      // dry run — and, for Check, a check number too (it validates that
      // before ever looking at dryRun). Send whatever's currently picked so
      // totaling/previewing doesn't itself get rejected before the real save
      // (with the real amount/tender) replaces this.
      // Nothing received yet: tell the server it's an unpaid invoice (otherwise it
      // wants a payment method and the live total/tax preview fails).
      ...(noAmount ? { leaveUnpaid: true } : {}),
      ...(!leaveUnpaid && !noAmount ? { paymentMethod } : {}),
      ...(!leaveUnpaid && !noAmount && paymentMethod === "CHECK" ? { checkNumber: checkNumber.trim() } : {}),
      ...(manualTaxOpen && manualTaxState.trim().length === 2
        ? { manualTaxCents, taxState: manualTaxState.trim().toUpperCase() }
        : {}),
      ...customerPayload(),
    };
  }

  function paymentPayload(totalCents: number) {
    if (leaveUnpaid) return {};
    const amt = Math.max(0, Math.min(amountReceived ?? 0, totalCents));
    if (amt <= 0) return { leaveUnpaid: true };
    const tradeInField =
      paymentMethod === "TRADE" ? { tradeIn: { description: tradeInDescription.trim() } } : {};
    if (amt >= totalCents) {
      return {
        paymentMethod,
        ...(paymentMethod === "CASH" ? { tenderedCents: Math.max(tenderedCents, amt) } : {}),
        ...(paymentMethod === "CHECK" ? { checkNumber: checkNumber.trim() } : {}),
        ...tradeInField,
      };
    }
    return {
      depositCents: amt,
      depositMethod: paymentMethod,
      ...(paymentMethod === "CASH" ? { tenderedCents: Math.max(tenderedCents, amt) } : {}),
      ...(paymentMethod === "CHECK" ? { checkNumber: checkNumber.trim() } : {}),
      ...tradeInField,
    };
  }

  // Live total/tax preview — recalculated server-side (so tax-exempt
  // customers, rounding, etc. all match exactly) a moment after each edit.
  useEffect(() => {
    if (isQuote || validLines.length === 0 || !hasCustomer) {
      setPreviewTotalCents(null);
      setCcFeeCentsPreview(0);
      setPreviewError(null);
      return;
    }
    if (storeMissing) {
      setPreviewTotalCents(null);
      setCcFeeCentsPreview(0);
      setPreviewError("Choose a store above — tax is charged at that store's rate.");
      return;
    }
    if (manualTaxOpen && manualTaxState.trim().length !== 2) {
      setPreviewTotalCents(null);
      setCcFeeCentsPreview(0);
      setPreviewError("Enter the 2-letter state this tax was collected for.");
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await api<{ ok: true; totalCents: number; ccFeeCents: number }>("/api/sales", {
          method: "POST",
          body: JSON.stringify(buildPayload(true)),
        });
        setPreviewTotalCents(res.totalCents);
        setCcFeeCentsPreview(res.ccFeeCents);
        setPreviewError(null);
      } catch (e) {
        setPreviewTotalCents(null);
        setCcFeeCentsPreview(0);
        setPreviewError(e instanceof ApiError ? e.message : "Could not calculate totals");
      }
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    lines,
    shippingCents,
    ccFeeBps,
    manualTaxOpen,
    manualTaxState,
    manualTaxCents,
    custId,
    custName,
    storeId,
    manualDate,
    manualNumber,
    leaveUnpaid,
    paymentMethod,
    checkNumber,
  ]);

  async function doSave(): Promise<{ id: string; number: number } | null> {
    setError(null);
    if (!(await resolveSharedContact())) return null;
    if (storeMissing) {
      setError("Choose a store before saving — it sets the tax rate (same as the register).");
      return null;
    }
    if (!hasCustomer) {
      setError("Add a customer before saving.");
      return null;
    }
    if (leaveUnpaid && !canLeaveUnpaid) {
      setError("This customer isn't set up with payment terms — record a payment instead.");
      return null;
    }
    if (manualNumberConflict) {
      setError(`Invoice #${manualNumberConflict.number} is already in use — pick a different number.`);
      return null;
    }
    if (manualTaxOpen && manualTaxState.trim().length !== 2) {
      setError("Enter the 2-letter state this tax was collected for.");
      return null;
    }
    if (validLines.length === 0) {
      setError("Add at least one product.");
      return null;
    }
    if (!isAdmin && umrpViolations.length > 0) {
      const v = umrpViolations[0];
      setError(
        `"${v.name}" is below its minimum price of ${formatMoney(v.minEachCents)} each — only an admin can sell below minimum.`,
      );
      return null;
    }
    if (
      !leaveUnpaid &&
      paymentMethod === "CHECK" &&
      !checkNumber.trim() &&
      (amountReceived ?? 0) > 0
    ) {
      setError("Enter the check number.");
      return null;
    }
    if (
      !leaveUnpaid &&
      paymentMethod === "TRADE" &&
      !tradeInDescription.trim() &&
      (amountReceived ?? 0) > 0
    ) {
      setError("Describe what's being traded in.");
      return null;
    }
    setSaving(true);
    try {
      const dry = await api<{ ok: true; totalCents: number }>("/api/sales", {
        method: "POST",
        body: JSON.stringify(buildPayload(true)),
      });
      const payload = { ...buildPayload(false), ...paymentPayload(dry.totalCents) };
      const res = await api<{ sale: Sale }>("/api/sales", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      const saved = { id: res.sale.id, number: res.sale.number };
      // Mirror the details just saved onto the customer, so picking them
      // again (e.g. after Save and new) shows the updated info.
      const sentUpdates = (payload as { customerUpdates?: Partial<Customer> }).customerUpdates;
      if (custId && sentUpdates) {
        setCustomers((cur) => cur.map((c) => (c.id === custId ? { ...c, ...sentUpdates } : c)));
      }
      setSavedSale(saved);
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* ignore */
      }
      return saved;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save the invoice");
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function saveQuoteForm(): Promise<{ id: string; number: number } | null> {
    setError(null);
    if (!(await resolveSharedContact())) return null;
    if (storeMissing) {
      setError("Choose a store before saving — it sets the tax rate.");
      return null;
    }
    if (validLines.length === 0) {
      setError("Add at least one product.");
      return null;
    }
    if (!isAdmin && umrpViolations.length > 0) {
      const v = umrpViolations[0];
      setError(
        `"${v.name}" is below its minimum price of ${formatMoney(v.minEachCents)} each — only an admin can quote below minimum.`,
      );
      return null;
    }
    setSaving(true);
    try {
      const res = await api<{ quote: { id: string; number: number } }>("/api/quotes", {
        method: "POST",
        body: JSON.stringify({
          items: buildPayload(true).items,
          shippingCents,
          ...(paymentNote.trim() ? { note: paymentNote.trim() } : {}),
          ...(isAdmin && storeId ? { storeId } : {}),
          ...customerPayload(),
        }),
      });
      const done = { id: res.quote.id, number: res.quote.number };
      setSavedQuote(done);
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* ignore */
      }
      return done;
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save the quote");
      return null;
    } finally {
      setSaving(false);
    }
  }
  const save = () => (isQuote ? saveQuoteForm() : doSave());

  function resetForm() {
    setLines([blankLine(), blankLine(), blankLine()]);
    setCustId(null);
    setCustName("");
    setCustEmail("");
    setCustPhone("");
    setCustCompany("");
    setCustAddress("");
    setCustLocationId("");
    setShipDifferent(false);
    setShipAddress("");
    setShippingCents(0);
    setCcFeeBps(0);
    setCcFeeCentsPreview(0);
    setManualTaxOpen(false);
    setManualTaxState("");
    setManualTaxCents(0);
    setLeaveUnpaid(false);
    setPaymentMethod(null);
    setAmountReceived(null);
    setTenderedCents(0);
    setCheckNumber("");
    setSalespersonId("");
    setManualNumber("");
    setManualDate("");
    setPaymentNote("");
    setTradeInDescription("");
    setPreviewTotalCents(null);
    setPreviewError(null);
    setSavedSale(null);
    setSavedQuote(null);
    setError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // Leaving on purpose (not an interrupted session) — drop any draft so the
  // form comes back clear next time instead of restoring this one.
  function leaveWithoutSaving() {
    try {
      localStorage.removeItem(draftKey);
    } catch {
      /* ignore */
    }
    router.push(isQuote ? "/quotes" : "/invoices");
  }

  // Save what's on the form as a quote instead of an invoice — nothing is
  // charged, no stock moves, and it can be converted to an invoice later.
  async function handleSaveAsQuote() {
    setError(null);
    if (validLines.length === 0) {
      setError("Add at least one item before saving a quote.");
      return;
    }
    setSaving(true);
    try {
      const b = buildPayload(true);
      const cust = customerPayload() as {
        customerId?: string;
        customerLocationId?: string;
        customer?: Record<string, string>;
      };
      await api<{ quote: { id: string; number: number } }>("/api/quotes", {
        method: "POST",
        body: JSON.stringify({
          items: b.items,
          shippingCents,
          ...(paymentNote.trim() ? { note: paymentNote.trim() } : {}),
          ...(isAdmin && storeId ? { storeId } : {}),
          ...(cust.customerId ? { customerId: cust.customerId } : {}),
          ...(cust.customerLocationId ? { customerLocationId: cust.customerLocationId } : {}),
          ...(cust.customer ? { customer: cust.customer } : {}),
        }),
      });
      try {
        localStorage.removeItem(draftKey);
      } catch {
        /* ignore */
      }
      router.push("/quotes");
    } catch (e) {
      setError(e instanceof ApiError ? e.message : "Could not save the quote");
    } finally {
      setSaving(false);
    }
  }
  async function handleSaveAndClose() {
    const s = await save();
    if (s) router.push(isQuote ? "/quotes" : "/invoices");
  }
  async function handleSaveAndNew() {
    const s = await save();
    if (s) resetForm();
  }
  async function handlePrint() {
    const s = saved ?? (await save());
    if (s) setPrintOpen(true);
  }
  async function handleSaveAndSend() {
    const s = saved ?? (await save());
    if (s) setEmailOpen(true);
  }

  if (loading) {
    return <div className="w-full flex-1 p-4 text-sm text-zinc-400">Loading…</div>;
  }

  return (
    <div className="w-full flex-1 p-4 pb-28">
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-semibold">
          {isQuote
            ? savedQuote
              ? `Quote Q-${savedQuote.number}`
              : "Create quote"
            : savedSale
              ? `Invoice #${savedSale.number}`
              : "Create invoice"}
        </h1>
        <button onClick={leaveWithoutSaving} className="btn-ghost text-sm">
          ← Back to {isQuote ? "quotes" : "invoices"}
        </button>
      </div>

      {error && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {savedQuote && (
        <p className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">
          ✓ Saved. Print it, send it, or start a new one below.
        </p>
      )}
      {savedSale && (
        <p className="mb-4 rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">
          ✓ Saved. This invoice&rsquo;s items are locked in — print it, send it, or start a new
          one below.
        </p>
      )}

      <fieldset disabled={!!saved} className="contents">
        {isAdmin && (
          <section className="card mb-4 p-4">
            <h2 className="mb-3 text-sm font-semibold text-zinc-700">
              {isQuote ? "Store" : "Manual entry"}{" "}
              <span className="text-xs font-normal text-zinc-400">(admin only)</span>
            </h2>
            <div className="grid gap-3 sm:grid-cols-4">
              {!isQuote && (
              <>
              <div>
                <label className="label">Invoice #</label>
                <input
                  className={`input ${manualNumberConflict ? "border-red-400" : ""}`}
                  inputMode="numeric"
                  placeholder="auto"
                  value={manualNumber}
                  onChange={(e) => setManualNumber(e.target.value.replace(/[^0-9]/g, ""))}
                />
                {manualNumberConflict && (
                  <p className="mt-0.5 text-[11px] text-red-600">
                    Already used{manualNumberConflict.name ? ` by ${manualNumberConflict.name}` : ""} —
                    pick a different number.
                  </p>
                )}
              </div>
              <div>
                <label className="label">Invoice date</label>
                <input
                  type="date"
                  className="input"
                  placeholder={todayInputValue()}
                  value={manualDate}
                  onChange={(e) => setManualDate(e.target.value)}
                />
              </div>
              {salespeople.length > 0 && (
                <div>
                  <label className="label">Salesperson</label>
                  <select
                    className="input"
                    value={salespersonId}
                    onChange={(e) => setSalespersonId(e.target.value)}
                  >
                    <option value="">Me</option>
                    {salespeople
                      .filter((p) => p.id !== userId)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                  </select>
                </div>
              )}
              </>
              )}
              {stores.length > 0 && (
                <div>
                  <label className="label">
                    Store <span className="text-red-500">*</span>
                  </label>
                  <select
                    className={`input ${storeMissing ? "border-amber-400" : ""}`}
                    value={storeId}
                    onChange={(e) => setStoreId(e.target.value)}
                  >
                    <option value="">Choose a store…</option>
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} — tax {(s.taxRateBps / 100).toFixed(2)}%
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
            {!isQuote && (
              <p className="mt-1.5 text-[11px] text-zinc-400">
                Leave invoice # / date blank to auto-number it and date it today. Set both when
                entering a historical invoice under its real number.
              </p>
            )}
            {storeMissing && (
              <p className="mt-1.5 text-xs font-medium text-amber-700">
                Choose a store above — same as the register, that&rsquo;s what sets the tax rate
                {isQuote ? "." : "(and which inventory this invoice draws from)."}
              </p>
            )}
          </section>
        )}

        <section className="card mb-4 p-4">
          <h2 className="mb-3 text-sm font-semibold text-zinc-700">Customer</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="relative sm:col-span-2">
              <label className="label">{isQuote ? "Name" : "Name *"}</label>
              <input
                ref={custInputRef}
                className="input"
                value={custName}
                onChange={(e) => {
                  setCustName(e.target.value);
                  setCustId(null);
                  setLeaveUnpaid(false);
                  setCustOpen(true);
                }}
                onFocus={() => setCustOpen(true)}
                onBlur={() => setTimeout(() => setCustOpen(false), 150)}
                placeholder="Type to search, or enter a new customer's name"
              />
              {custOpen && custMatches.length > 0 && (
                <ul className="absolute z-40 mt-1 max-h-56 w-full overflow-auto rounded-md border border-zinc-200 bg-white text-sm shadow-lg">
                  {custMatches.map((m) => (
                    <li key={`${m.customer.id}-${m.location?.id ?? ""}`}>
                      <button
                        type="button"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          selectCustomerMatch(m);
                        }}
                        className="block w-full px-3 py-1.5 text-left hover:bg-indigo-50"
                      >
                        <span className="font-medium">{m.customer.name}</span>
                        {m.customer.company && (
                          <span className="ml-2 text-xs text-zinc-400">{m.customer.company}</span>
                        )}
                        {m.location && (
                          <span className="ml-2 text-xs text-indigo-500">
                            — {m.location.label} (location)
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {!!customers.find((c) => c.id === custId)?.locations?.length && (
              <div className="sm:col-span-2">
                <label className="label">Location</label>
                <select
                  className="input"
                  value={custLocationId}
                  onChange={(e) => pickCustomerLocation(e.target.value)}
                >
                  <option value="">Use {custName}&apos;s main address…</option>
                  {customers
                    .find((c) => c.id === custId)
                    ?.locations?.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.label}
                      </option>
                    ))}
                </select>
              </div>
            )}
            <div>
              <label className="label">Company</label>
              <input
                className="input"
                value={custCompany}
                onChange={(e) => setCustCompany(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Email</label>
              <input
                className="input"
                type="email"
                value={custEmail}
                onChange={(e) => setCustEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Phone</label>
              <input className="input" value={custPhone} onChange={(e) => setCustPhone(e.target.value)} />
            </div>
            <div>
              <label className="label">Address</label>
              <input
                className="input"
                value={custAddress}
                onChange={(e) => setCustAddress(e.target.value)}
              />
            </div>
            <div className={isQuote ? "hidden" : "sm:col-span-2"}>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={shipDifferent}
                  onChange={(e) => setShipDifferent(e.target.checked)}
                />
                Shipping address is different
              </label>
              {shipDifferent && (
                <div className="mt-2">
                  <input
                    className="input"
                    placeholder="Ship-to address — street, city, state, zip"
                    value={shipAddress}
                    onChange={(e) => setShipAddress(e.target.value)}
                    autoFocus
                  />
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    For this invoice only — shown on it as the ship-to address; the customer&rsquo;s own
                    address isn&rsquo;t changed.
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>

        <section className="card mb-4 p-4">
          <h2 className="mb-3 text-sm font-semibold text-zinc-700">Items</h2>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-zinc-400">
                <tr>
                  <th className="w-28 py-1.5 lg:w-48">Model #</th>
                  <th className="py-1.5">Description</th>
                  <th className="w-16 py-1.5 text-right lg:w-20">Qty</th>
                  <th className="w-28 py-1.5 text-right">Price</th>
                  <th className="w-36 py-1.5 text-right lg:w-40">Discount</th>
                  <th className="w-24 py-1.5 text-right lg:w-28">Amount</th>
                  <th className="w-8 py-1.5"></th>
                </tr>
              </thead>
              <tbody>
                {lines.map((row) => {
                  const lineDisc = resolveLineDiscount(row);
                  const amount = row.quantity * row.unitPriceCents - lineDisc;
                  const violation = umrpViolations.find((v) => v.key === row.key);
                  const rowProduct = products.find((p) => p.id === row.productId);
                  return (
                    <tr key={row.key} className="border-t border-zinc-100 align-top">
                      <td className="py-1 pr-2">
                        <ProductPicker
                          value={row.sku}
                          placeholder="Model #"
                          products={products}
                          onText={(t) => onModelPick(row.key, t)}
                          onSelect={(p) => onProductSelect(row.key, p)}
                          onWebsite={(query) => setWebAdd({ rowKey: row.key, query })}
                        />
                      </td>
                      <td className="py-1 pr-2">
                        <ProductPicker
                          value={row.productName}
                          products={products}
                          onText={(t) => onProductPick(row.key, t)}
                          onSelect={(p) => onProductSelect(row.key, p)}
                          onAddNew={() => setQuickAddRowKey(row.key)}
                          onWebsite={(query) => setWebAdd({ rowKey: row.key, query })}
                        />
                        {!isQuote &&
                          !!row.productId &&
                          tracksSerials(rowProduct?.category?.name) &&
                          (row.quantity > 1 ? (
                            <div className="mt-1 space-y-1">
                              {splitSerials(row.serialNumber, row.quantity).map((sn, i, arr) => (
                                <input
                                  key={i}
                                  className="input h-7 w-full text-xs"
                                  placeholder={`Serial # ${i + 1} of ${row.quantity} (optional)`}
                                  value={sn}
                                  onChange={(e) => {
                                    const next = [...arr];
                                    next[i] = e.target.value;
                                    setLineSerial(row.key, joinSerials(next));
                                  }}
                                />
                              ))}
                            </div>
                          ) : (
                            <input
                              className="input mt-1 h-7 w-full text-xs"
                              placeholder="Serial # (optional)"
                              value={row.serialNumber}
                              onChange={(e) => setLineSerial(row.key, e.target.value)}
                            />
                          ))}
                      </td>
                      <td className="py-1 pr-2">
                        <input
                          className="input h-8 text-right"
                          inputMode="numeric"
                          value={
                            row.negative ? `-${Math.abs(row.quantity) || ""}` : row.quantity || ""
                          }
                          onChange={(e) => {
                            // A leading "-" marks a return (managers/admins only).
                            const neg = !isQuote && role !== "CASHIER" && e.target.value.trim().startsWith("-");
                            const n = parseInt(e.target.value.replace(/[^0-9]/g, ""), 10) || 0;
                            updateLine(row.key, { quantity: neg ? -n : n, negative: neg });
                          }}
                        />
                      </td>
                      <td className="py-1 pr-2">
                        <MoneyInput
                          cents={row.unitPriceCents}
                          onCentsChange={(c) => updateLine(row.key, { unitPriceCents: c })}
                          onCommit={() => snapLineToUmrp(row.key)}
                          className={`input h-8 text-right ${violation ? "border-red-400" : ""}`}
                        />
                      </td>
                      <td className="py-1 pr-2">
                        <div className="flex items-center justify-end gap-1">
                          <div className="flex shrink-0 overflow-hidden rounded-md border border-zinc-300 text-xs">
                            <button
                              type="button"
                              onClick={() => setLineDiscMode(row.key, "AMOUNT")}
                              className={`px-1.5 py-1 ${row.discMode === "AMOUNT" ? "bg-indigo-600 text-white" : "text-zinc-500"}`}
                            >
                              $
                            </button>
                            <button
                              type="button"
                              onClick={() => setLineDiscMode(row.key, "PERCENT")}
                              className={`px-1.5 py-1 ${row.discMode === "PERCENT" ? "bg-indigo-600 text-white" : "text-zinc-500"}`}
                            >
                              %
                            </button>
                          </div>
                          {row.discMode === "PERCENT" ? (
                            <PercentInput
                              value={row.discPercent}
                              onValueChange={(n) => setLineDiscPercent(row.key, n)}
                              onCommit={() => snapLineToUmrp(row.key)}
                              className={`input h-8 w-16 text-right ${violation ? "border-red-400" : ""}`}
                              aria-label="Discount percent"
                            />
                          ) : (
                            <MoneyInput
                              cents={lineDisc}
                              onCentsChange={(c) => setLineDiscAmount(row.key, c)}
                              onCommit={() => snapLineToUmrp(row.key)}
                              className={`input h-8 w-20 text-right ${violation ? "border-red-400" : ""}`}
                            />
                          )}
                        </div>
                        {violation && (
                          <p className="mt-0.5 text-right text-[11px] text-red-600">
                            Below min {formatMoney(violation.minEachCents)} each
                          </p>
                        )}
                      </td>
                      <td className="py-1 pr-2 text-right font-medium tabular-nums">
                        {formatMoney(amount)}
                      </td>
                      <td className="py-1 text-right">
                        <button
                          type="button"
                          onClick={() => removeLine(row.key)}
                          className="btn-ghost h-8 px-2 text-xs text-red-500"
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <button type="button" onClick={addLine} className="btn-secondary mt-2 h-8 text-xs">
            + Add 5 lines
          </button>
          {role !== "CASHIER" && (
            <p className="mt-2 text-[11px] text-zinc-400">
              Item coming back? Enter a <strong>negative quantity</strong> (e.g. -1) — its value comes
              off the total and the item goes back into inventory.
            </p>
          )}
        </section>

        <section className="card mb-4 p-4">
          <h2 className="mb-3 text-sm font-semibold text-zinc-700">Shipping &amp; tax</h2>
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="label">Shipping</label>
              <MoneyInput cents={shippingCents} onCentsChange={(c) => setShippingCents(Math.max(0, c))} />
            </div>
            <div className={isQuote ? "hidden" : ""}>
              <label className="label">CC processing fee %</label>
              <PercentInput
                value={ccFeeBps / 100}
                onValueChange={(n) => setCcFeeBps(Math.round(n * 100))}
                aria-label="Card processing fee percent"
              />
              <p className="mt-0.5 text-[11px] text-zinc-400">
                Only if necessary — a % of the total, not taxed
                {ccFeeBps > 0 && ccFeeCentsPreview > 0 ? ` — adds ${formatMoney(ccFeeCentsPreview)}` : ""}.
              </p>
            </div>
          </div>

          <div className={isQuote ? "hidden" : "mt-3 border-t border-zinc-100 pt-3"}>
            <button
              type="button"
              onClick={() => setManualTaxOpen((v) => !v)}
              className="flex w-full items-center justify-between text-left text-sm"
            >
              <span className="font-medium text-zinc-700">Tax collected for another state</span>
              <span className="text-xs text-indigo-600 underline">
                {manualTaxOpen ? "Cancel" : "Enter manually"}
              </span>
            </button>
            {manualTaxOpen && (
              <div className="mt-2 space-y-1.5 rounded-md bg-amber-50 p-2">
                <p className="text-[11px] text-zinc-500">
                  For an invoice already taxed elsewhere — enter the state and the exact tax
                  collected; it replaces the calculated tax on this invoice and is broken out by
                  state under Reports → Tax by state.
                </p>
                <div className="flex gap-2">
                  <input
                    className="input h-8 w-16 text-center text-xs uppercase"
                    maxLength={2}
                    placeholder="NY"
                    value={manualTaxState}
                    onChange={(e) => setManualTaxState(e.target.value.toUpperCase())}
                  />
                  <MoneyInput
                    cents={manualTaxCents}
                    onCentsChange={setManualTaxCents}
                    className="input h-8 flex-1 text-right"
                    placeholder="Tax collected"
                  />
                </div>
              </div>
            )}
          </div>

          {umrpViolations.length > 0 && (
            <p
              className={`mt-3 rounded px-3 py-2 text-xs ${
                isAdmin ? "bg-amber-50 text-amber-800" : "bg-red-50 text-red-700"
              }`}
            >
              {isAdmin
                ? "One or more items are below their minimum price — see the flagged lines above. Saving will override it."
                : "One or more items are below their minimum price — see the flagged lines above. Only an admin can sell below minimum."}
            </p>
          )}
          <div className="mt-4 space-y-1 border-t border-zinc-100 pt-3 text-sm">
            <Row label="Items" value={formatMoney(itemsSubtotalCents)} />
            {lineDiscountsCents > 0 && (
              <Row label="Line discounts" value={`− ${formatMoney(lineDiscountsCents)}`} />
            )}
            {shippingCents > 0 && <Row label="Shipping" value={formatMoney(shippingCents)} />}
            {ccFeeBps > 0 && (
              <Row
                label={`CC processing fee (${(ccFeeBps / 100).toFixed(2)}%)`}
                value={formatMoney(ccFeeCentsPreview)}
              />
            )}
            <Row
              label={
                manualTaxOpen
                  ? `Tax (manual${manualTaxState.trim() ? ` — ${manualTaxState.trim()}` : ""})`
                  : `Tax${taxRateBps != null ? ` (${(taxRateBps / 100).toFixed(2)}%)` : ""}`
              }
              value={
                isQuote
                  ? formatMoney(quoteTotals.taxCents)
                  : estTaxCents !== null
                    ? formatMoney(Math.max(0, estTaxCents))
                    : "—"
              }
            />
            {!isAdmin && myStoreName && (
              <p className="text-[11px] text-zinc-400">
                Selling from {myStoreName}
                {myStoreTaxRateBps != null ? ` (tax ${(myStoreTaxRateBps / 100).toFixed(2)}%)` : ""}.
              </p>
            )}
            {previewError && (
              <p
                className={`text-xs ${
                  storeMissing || (manualTaxOpen && manualTaxState.trim().length !== 2)
                    ? "font-medium text-amber-700"
                    : "text-red-600"
                }`}
              >
                {previewError}
              </p>
            )}
            <Row
              label="Total"
              value={formatMoney(displayTotalCents)}
              bold
            />
          </div>
        </section>

        {isQuote && (
          <section className="card mb-4 p-4">
            <h2 className="mb-3 text-sm font-semibold text-zinc-700">Note</h2>
            <textarea
              className="input"
              rows={3}
              placeholder="Note (prints on the quote)"
              value={paymentNote}
              onChange={(e) => setPaymentNote(e.target.value)}
            />
          </section>
        )}
        <section className={isQuote ? "hidden" : "card mb-4 p-4"}>
          <h2 className="mb-3 text-sm font-semibold text-zinc-700">Payment</h2>
          <label
            className={`mb-1 flex items-center gap-2 text-sm ${canLeaveUnpaid ? "" : "text-zinc-400"}`}
          >
            <input
              type="checkbox"
              checked={leaveUnpaid}
              disabled={!canLeaveUnpaid}
              onChange={(e) => setLeaveUnpaid(e.target.checked)}
            />
            Leave unpaid (invoice the customer — they owe the balance)
          </label>
          {!canLeaveUnpaid && (
            <p className="mb-3 text-[11px] text-zinc-400">
              Only available for a customer set up with payment terms (set that on the Customers
              page) — everyone else needs a payment recorded now.
            </p>
          )}
          {!leaveUnpaid && (
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="label">Method</label>
                <PaymentMethodSelect
                  value={paymentMethod}
                  onChange={setPaymentMethod}
                  methods={paymentMethods}
                  onAdded={(m) => setPaymentMethods((cur) => [...cur, m])}
                  excludeCodes={["CREDIT"]}
                />
              </div>
              <div>
                <label className="label">
                  {paymentMethod === "TRADE" ? "Trade-in value" : "Amount received"}
                </label>
                <MoneyInput
                  cents={amountReceived ?? 0}
                  onCentsChange={(c) => setAmountReceived(Math.max(0, c))}
                />
                <p className="mt-0.5 text-[11px] text-zinc-400">
                  {paymentMethod === "TRADE"
                    ? "What the traded item is worth — less than the total leaves a balance due."
                    : "Leave blank if nothing was received (unpaid). Less than the total leaves a balance due."}
                </p>
              </div>
              {paymentMethod === "CASH" && (
                <div>
                  <label className="label">Cash tendered</label>
                  <MoneyInput cents={tenderedCents} onCentsChange={setTenderedCents} />
                </div>
              )}
              {paymentMethod === "CHECK" && (
                <div>
                  <label className="label">Check #</label>
                  <input
                    className="input"
                    value={checkNumber}
                    onChange={(e) => setCheckNumber(e.target.value)}
                  />
                </div>
              )}
              {paymentMethod === "CARD" && (
                <div className="sm:col-span-3">
                  <label className="label">Reference / confirmation # (optional)</label>
                  <input
                    className="input"
                    placeholder="e.g. charged on the website, order #12345"
                    value={paymentNote}
                    onChange={(e) => setPaymentNote(e.target.value)}
                  />
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    This form doesn&rsquo;t run a card itself — choosing Card just records that the
                    customer paid by card (e.g. already charged on the website or a standalone
                    terminal). Note what it refers to here.
                  </p>
                </div>
              )}
              {paymentMethod === "TRADE" && (
                <div className="sm:col-span-3">
                  <label className="label">What&rsquo;s being traded in</label>
                  <input
                    className="input"
                    placeholder="e.g. True T-49 Reach-In Refrigerator, used"
                    value={tradeInDescription}
                    onChange={(e) => setTradeInDescription(e.target.value)}
                  />
                  <p className="mt-0.5 text-[11px] text-zinc-400">
                    Saving this invoice adds it to the catalog (under Used) and receives 1 unit into
                    inventory at the trade-in value above — review its price afterward.
                  </p>
                </div>
              )}
            </div>
          )}
          {!leaveUnpaid && (
            <p className="mt-2 text-sm text-zinc-500">
              Due now: <span className="font-medium text-zinc-800">{formatMoney(dueNowCents)}</span>
            </p>
          )}
        </section>
      </fieldset>

      {isQuote && (
        <label className="card flex items-center gap-2 p-4 text-sm">
          <input type="checkbox" checked={withSpecs} onChange={(e) => setWithSpecs(e.target.checked)} />
          Add spec sheets when printing or sending
        </label>
      )}

      <div className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white/95 p-3 backdrop-blur">
        <div className="flex flex-wrap items-center gap-2 px-1">
          {!saved ? (
            <>
              <button onClick={save} disabled={saving || storeMissing} className="btn-secondary">
                {saving ? "Saving…" : "Save"}
              </button>
              <button
                onClick={handleSaveAndClose}
                disabled={saving || storeMissing}
                className="btn-secondary"
              >
                Save and close
              </button>
              <button
                onClick={handleSaveAndNew}
                disabled={saving || storeMissing}
                className="btn-secondary"
              >
                Save and new
              </button>
              <button onClick={handlePrint} disabled={saving || storeMissing} className="btn-secondary">
                Print or download
              </button>
              {!isQuote && (
                <button
                  onClick={handleSaveAsQuote}
                  disabled={saving || storeMissing}
                  className="btn-secondary"
                  title="Save this as a quote instead of an invoice — nothing is charged"
                >
                  Save as quote
                </button>
              )}
              <button
                onClick={handleSaveAndSend}
                disabled={saving || storeMissing}
                className="btn-primary ml-auto"
              >
                Save and send
              </button>
            </>
          ) : (
            <>
              <button onClick={() => setPrintOpen(true)} className="btn-secondary">
                Print or download
              </button>
              <button onClick={handleSaveAndSend} className="btn-secondary">
                Send
              </button>
              <button onClick={resetForm} className="btn-secondary">
                + Start a new {isQuote ? "quote" : "invoice"}
              </button>
              <button
                onClick={() => router.push(isQuote ? "/quotes" : "/invoices")}
                className="btn-primary ml-auto"
              >
                Back to {isQuote ? "quotes" : "invoices"}
              </button>
            </>
          )}
        </div>
      </div>

      {webAdd &&
        (() => {
          const rowKey = webAdd.rowKey;
          return (
            <WebsiteAddModal
              query={webAdd.query}
              onClose={() => setWebAdd(null)}
              onAdded={(product: Product) => {
                const lite: ProductLite = {
                  id: product.id,
                  name: product.name,
                  sku: product.sku,
                  priceCents: product.priceCents,
                  umrpCents: product.umrpCents,
                  description: product.description ?? null,
                  vendor: product.vendor ?? "",
                  category: product.category ?? null,
                };
                setProducts((cur) => [...cur, lite]);
                onProductSelect(rowKey, lite);
                setWebAdd(null);
              }}
            />
          );
        })()}

      {quickAddRowKey &&
        (() => {
          const rowKey = quickAddRowKey;
          return (
            <QuickAddProductModal
              initialName={lines.find((r) => r.key === rowKey)?.productName ?? ""}
              categories={categories}
              isAdmin={isAdmin}
              onClose={() => setQuickAddRowKey(null)}
              onCreated={(product: Product) => {
                const lite: ProductLite = {
                  id: product.id,
                  name: product.name,
                  sku: product.sku,
                  priceCents: product.priceCents,
                  umrpCents: product.umrpCents,
                  description: product.description ?? null,
                  vendor: product.vendor ?? "",
                  category: product.category ?? null,
                };
                setProducts((cur) => [...cur, lite]);
                onProductSelect(rowKey, lite);
                setQuickAddRowKey(null);
              }}
            />
          );
        })()}

      {addonPrompt && (
        <AddonPrompt
          equipmentName={addonPrompt.name}
          offers={addonPrompt.offers}
          onConfirm={addAddonLines}
          onSkip={() => setAddonPrompt(null)}
        />
      )}

      {dupMatch && (
        <div className="fixed inset-0 z-[70] grid place-items-center bg-black/40 p-4">
          <div className="card w-full max-w-md p-6">
            <h2 className="mb-2 text-lg font-semibold">Same contact info as an existing customer</h2>
            <p className="mb-4 text-sm text-zinc-600">
              The email or phone you entered matches <b>{dupMatch.company || dupMatch.name}</b>
              {dupMatch.company ? ` (${dupMatch.name})` : ""}. Is <b>{custCompany.trim() || custName.trim()}</b> a different
              location of that customer?
            </p>
            <div className="flex flex-col gap-2">
              <button className="btn-primary" onClick={() => dupResolver.current?.("location")}>
                Yes — add as a location of {dupMatch.company || dupMatch.name}
              </button>
              <button className="btn-secondary" onClick={() => dupResolver.current?.("separate")}>
                No — create a separate customer
              </button>
              <button className="text-sm text-zinc-500" onClick={() => dupResolver.current?.("cancel")}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {emailOpen && savedSale && (
        <SendInvoiceEmailModal
          saleId={savedSale.id}
          label={`#${savedSale.number}`}
          defaultTo={custEmail.trim() || customers.find((c) => c.id === custId)?.email || ""}
          onClose={() => setEmailOpen(false)}
        />
      )}

      {emailOpen && savedQuote && (
        <SendInvoiceEmailModal
          kind="quote"
          specSheets={withSpecs}
          saleId={savedQuote.id}
          label={`Q-${savedQuote.number}`}
          defaultTo={custEmail.trim() || customers.find((c) => c.id === custId)?.email || ""}
          onClose={() => setEmailOpen(false)}
        />
      )}

      {printOpen && savedQuote && (
        <QuoteReceiptModal
          quoteId={savedQuote.id}
          includeSpecSheets={withSpecs}
          onClose={() => setPrintOpen(false)}
        />
      )}

      {printOpen && savedSale && (
        <ReceiptModal saleId={savedSale.id} onClose={() => setPrintOpen(false)} />
      )}
    </div>
  );
}

function Row({ label, value, bold = false }: { label: string; value: string; bold?: boolean }) {
  return (
    <div
      className={`flex items-center justify-between ${
        bold ? "border-t border-zinc-200 pt-1.5 font-semibold" : "text-zinc-500"
      }`}
    >
      <span>{label}</span>
      <span className={bold ? "text-zinc-900" : ""}>{value}</span>
    </div>
  );
}

// Free-typed text matches an exact product name if there is one; otherwise an
// "Add new product" option offers to create it (with the usual vendor/
// category quick-add) without leaving the page.
function ProductPicker({
  value,
  products,
  onText,
  onSelect,
  onAddNew,
  onWebsite,
  placeholder = "Search products…",
}: {
  value: string;
  products: ProductLite[];
  onText: (text: string) => void;
  onSelect: (p: ProductLite) => void;
  onAddNew?: () => void;
  onWebsite?: (query: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [rect, setRect] = useState<{ left: number; top: number; width: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  const matches = useMemo(() => {
    const terms = value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    return products
      .filter((p) => {
        const hay = `${p.name} ${p.sku}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 30);
  }, [products, value]);

  const exactMatch = products.some((p) => p.name.toLowerCase() === value.trim().toLowerCase());
  const showAddNew = !!onAddNew && !!value.trim() && !exactMatch;
  const showWebsite = !!onWebsite && value.trim().length >= 2;

  useEffect(() => {
    if (!open) return;
    const place = () => {
      const r = inputRef.current?.getBoundingClientRect();
      if (r) setRect({ left: r.left, top: r.bottom + 2, width: r.width });
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (
        !inputRef.current?.contains(e.target as Node) &&
        !boxRef.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <>
      <input
        ref={inputRef}
        className="input h-8"
        placeholder={placeholder}
        value={value}
        onChange={(e) => {
          onText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && rect && (matches.length > 0 || showAddNew || showWebsite) && (
        <div
          ref={boxRef}
          className="fixed z-50 max-h-64 overflow-auto rounded-md border border-zinc-200 bg-white text-sm shadow-lg"
          style={{ left: rect.left, top: rect.top, width: Math.max(rect.width, 280) }}
        >
          {matches.map((p) => (
            <button
              key={p.id}
              type="button"
              className="block w-full px-3 py-1.5 text-left hover:bg-indigo-50"
              onClick={() => {
                onSelect(p);
                setOpen(false);
              }}
            >
              <span className="font-medium">{p.name}</span>
              <span className="ml-2 text-xs text-zinc-400">{p.sku}</span>
            </button>
          ))}
          {showWebsite && (
            <WebsiteHitList
              query={value}
              onPick={(sku) => {
                onWebsite?.(sku);
                setOpen(false);
              }}
            />
          )}
          {showAddNew && (
            <button
              type="button"
              onClick={() => {
                onAddNew?.();
                setOpen(false);
              }}
              className={`block w-full px-3 py-1.5 text-left font-medium text-indigo-600 hover:bg-indigo-50 ${
                matches.length > 0 ? "border-t border-zinc-100" : ""
              }`}
            >
              {`+ Add “${value.trim()}” as a new product`}
            </button>
          )}
        </div>
      )}
    </>
  );
}
