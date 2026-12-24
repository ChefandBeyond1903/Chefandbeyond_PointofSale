"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import { api, ApiError } from "@/lib/client";
import { formatMoney, formatBps, taxOn } from "@/lib/money";
import { MoneyInput } from "@/components/MoneyInput";
import { CardReaderPanel, type ReaderOption, type CardPaid } from "@/components/CardReaderPanel";
import { ManualCardPanel, manualCardAvailable } from "@/components/ManualCardPanel";
import { PercentInput } from "@/components/PercentInput";
import { ReceiptModal } from "@/components/ReceiptModal";
import { QuickAddProductModal } from "@/components/QuickAddProductModal";
import { CategoryIcon } from "@/components/CategoryIcon";
import { dueDateFromTerms } from "@/lib/terms";
import { phoneDigits, formatPhone } from "@/lib/phone";
import { PhoneInput } from "@/components/PhoneInput";
import { matchesSearch } from "@/lib/search";
import { tracksSerials } from "@/lib/serials";
import { AddressFields, stateToDraft, resolveState } from "@/components/AddressFields";
import { formatAddress } from "@/lib/address";
import {
  storeHomeJurisdiction,
  autoJurisdiction as autoTaxJurisdiction,
  jurisdictionRateBps,
  jurisdictionLabel,
  type TaxJurisdictionCode,
} from "@/lib/taxJurisdiction";
import type {
  Category,
  Company,
  Customer,
  CustomerLocation,
  HeldSaleDetail,
  HeldSaleSummary,
  Product,
  Quote,
  Role,
  Sale,
  Shift,
  ShiftStats,
  Store,
} from "@/lib/types";

// Camera scanner pulls in @zxing — load it only when actually opened.
const ScannerModal = dynamic(
  () => import("@/components/ScannerModal").then((m) => m.ScannerModal),
  { ssr: false },
);

type DiscMode = "AMOUNT" | "PERCENT";

// Persist the in-progress ticket so a page refresh (or an auto-reload on a new
// deploy) doesn't wipe what the salesperson has rung up. Cleared as soon as the
// cart is emptied — completed, held, or cleared by hand.
const TICKET_KEY = "cb-pos-register-ticket-v1";

interface TicketSnapshot {
  // Whoever was signed in when this was saved — a different cashier logging
  // in on the same device should never inherit their in-progress sale.
  userId: string | null;
  cart: CartLine[];
  shippingCents: number;
  custId: string | null;
  custName: string;
  custEmail: string;
  custPhone: string;
  custStreet: string;
  custCity: string;
  custState: string;
  custStateOther: string;
  custZip: string;
  custCompany: string;
  custLocationId: string;
  salespersonId: string;
  deliveryMethod: "PICKUP" | "DELIVERY";
  deliveryStreet: string;
  deliveryCity: string;
  deliveryState: string;
  deliveryStateOther: string;
  deliveryZip: string;
  taxOverrideCode: "" | TaxJurisdictionCode;
  taxOverrideReason: string;
}

interface CartLine {
  product: Product;
  quantity: number;
  // Per-unit price actually charged. Starts at the catalog price and can be
  // edited up or down at the register.
  unitPriceCents: number;
  // Line discount in dollars (AMOUNT mode) — a total for the line, not per unit.
  discountCents: number;
  // Line discount as a percent of the priced line value (PERCENT mode).
  discPercent: number;
  discMode: DiscMode;
  // Optional serial number(s) for a serialised item.
  serialNumber?: string;
}

/** Catalog list value of the line (before any manual price change). */
function lineListCents(l: CartLine): number {
  return l.product.priceCents * l.quantity;
}

/** The line value the discount applies to: charged unit price × qty. */
function linePricedCents(l: CartLine): number {
  return l.unitPriceCents * l.quantity;
}

/** Effective line discount in cents, from whichever mode is active, clamped. */
function resolveLineDiscount(l: CartLine): number {
  const base = linePricedCents(l);
  const raw =
    l.discMode === "PERCENT" ? Math.round((base * l.discPercent) / 100) : l.discountCents;
  return Math.max(0, Math.min(base, raw));
}

/** What the customer pays for this line, before order-level discount. */
function lineNetCents(l: CartLine): number {
  return Math.max(0, linePricedCents(l) - resolveLineDiscount(l));
}

/** Any store has some on hand — untracked items (services, etc.) always pass. */
function hasStockSomewhere(p: Product): boolean {
  if (!p.trackStock) return true;
  if (p.storeStock && p.storeStock.length > 0) return p.storeStock.some((s) => s.quantity > 0);
  return p.stock > 0;
}

export default function RegisterPage() {
  const router = useRouter();
  const [favorites, setFavorites] = useState<Product[]>([]);
  const [allProducts, setAllProducts] = useState<Product[] | null>(null);
  const [searchHits, setSearchHits] = useState<Product[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [activeCategory, setActiveCategory] = useState<string | null>(null);
  // Vendor filter — type or pick; narrows search results, or browses a vendor on its own.
  const [activeVendor, setActiveVendor] = useState("");
  // Products found on chefandbeyond.com that the POS doesn't carry yet.
  const [webHits, setWebHits] = useState<
    { slug: string; sku: string; name: string; priceCents: number }[]
  >([]);
  const [webLoading, setWebLoading] = useState(false);
  const [webError, setWebError] = useState("");
  const [webAdding, setWebAdding] = useState<string | null>(null);
  // Favorite category tiles show by default; the cashier can hide/reshow
  // them with the "Catalog"/"Hide" button.
  const [catalogOpen, setCatalogOpen] = useState(true);
  // Brief "Added ✓" flash on the last-tapped catalog card.
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [shippingCents, setShippingCents] = useState(0);

  // KY/TN delivery-based sales tax — only shown once a home jurisdiction is
  // known (see homeJurisdiction below). Pickup keeps the store's own
  // jurisdiction; the delivery state dropdown drives the tax deterministically.
  const [deliveryMethod, setDeliveryMethod] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [deliveryStreet, setDeliveryStreet] = useState("");
  const [deliveryCity, setDeliveryCity] = useState("");
  const [deliveryState, setDeliveryState] = useState("");
  const [deliveryStateOther, setDeliveryStateOther] = useState("");
  const [deliveryZip, setDeliveryZip] = useState("");
  const [taxOverrideCode, setTaxOverrideCode] = useState<"" | TaxJurisdictionCode>("");
  const [taxOverrideReason, setTaxOverrideReason] = useState("");
  const [taxOverrideOpen, setTaxOverrideOpen] = useState(false);

  // A sale already taxed for a state we have no rate profile for (a website
  // order, taxed by the site's own checkout) — the cashier types the exact
  // amount collected instead of it being calculated from a rate.
  const [manualTaxOpen, setManualTaxOpen] = useState(false);
  const [manualTaxState, setManualTaxState] = useState("");
  const [manualTaxCents, setManualTaxCents] = useState(0);

  // Website store only: paste the website's own order number (often starts
  // with letters, so free text) and/or backdate it — entered days/weeks late.
  const [manualWebsiteOrderNumber, setManualWebsiteOrderNumber] = useState("");
  const [manualSaleDate, setManualSaleDate] = useState("");

  const [customers, setCustomers] = useState<Customer[]>([]);
  const [custId, setCustId] = useState<string | null>(null);
  const [custName, setCustName] = useState("");
  const [custEmail, setCustEmail] = useState("");
  const [custPhone, setCustPhone] = useState("");
  const [custStreet, setCustStreet] = useState("");
  const [custCity, setCustCity] = useState("");
  const [custState, setCustState] = useState("");
  const [custStateOther, setCustStateOther] = useState("");
  const [custZip, setCustZip] = useState("");
  const [custCompany, setCustCompany] = useState("");
  // "" = the customer's own address; otherwise one of their ship-to locations.
  const [custLocationId, setCustLocationId] = useState("");
  const [custOpen, setCustOpen] = useState(false);
  const [custMenuOpen, setCustMenuOpen] = useState(false);

  const [shift, setShift] = useState<Shift | null>(null);
  const [shiftStats, setShiftStats] = useState<ShiftStats | null>(null);

  const [payOpen, setPayOpen] = useState(false);
  const [held, setHeld] = useState<HeldSaleSummary[]>([]);
  const [heldOpen, setHeldOpen] = useState(false);
  const [holding, setHolding] = useState(false);
  const [savingQuote, setSavingQuote] = useState(false);
  // Set while converting an approved quote — the cart came from it, so once
  // the resulting sale saves, the quote gets marked CONVERTED and linked to it.
  const [fromQuoteId, setFromQuoteId] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<Sale | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [meId, setMeId] = useState<string | null>(null);
  // True once /api/auth/me has answered — the saved-ticket rehydrate waits on
  // this so it knows who's actually signed in before deciding whose cart it is.
  const [authChecked, setAuthChecked] = useState(false);
  const [meName, setMeName] = useState<string | null>(null);
  const [storeName, setStoreName] = useState<string | null>(null);
  const [storeTaxRateBps, setStoreTaxRateBps] = useState<number | null>(null);
  // Admin only: the store to ring sales from (admins have no assigned store).
  const [stores, setStores] = useState<Store[]>([]);
  const [sellStoreId, setSellStoreId] = useState<string>("");
  const sellStoreLoaded = useRef(false);
  const [company, setCompany] = useState<Company | null>(null);
  const [salespeople, setSalespeople] = useState<{ id: string; name: string; role?: string }[]>([]);
  const [salespersonId, setSalespersonId] = useState<string>(""); // "" = signed-in operator
  // Override rights: a cashier/manager picks an admin or store manager as the
  // salesperson and types that person's password. The server hands back a
  // short-lived signed token, sent with the sale so it can bypass the
  // minimum-price rule. Held in memory only — a reload asks again.
  const [override, setOverride] = useState<{
    token: string;
    personId: string;
    name: string;
    expiresAt: number;
  } | null>(null);
  const [pwTarget, setPwTarget] = useState<{ id: string; name: string } | null>(null);
  const [pwValue, setPwValue] = useState("");
  const [pwShow, setPwShow] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwBusy, setPwBusy] = useState(false);
  // Paired Stripe Terminal card readers (empty = record card sales by hand).
  const [readers, setReaders] = useState<ReaderOption[]>([]);
  const [readerTestMode, setReaderTestMode] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  // Guards the persist effect so it can't overwrite saved state before the
  // first load has read it back in.
  const ticketHydrated = useRef(false);

  // An admin has no assigned store, so on-hand counts follow whichever store
  // they've picked to sell from — everyone else's are pinned to their own.
  const storeQs = role === "ADMIN" && sellStoreId ? `&storeId=${encodeURIComponent(sellStoreId)}` : "";

  const loadCatalog = useCallback(async () => {
    setLoading(true);
    try {
      const [p, c] = await Promise.all([
        api<{ products: Product[] }>(`/api/products?favorite=1&take=5000${storeQs}`),
        api<{ categories: Category[] }>("/api/categories"),
      ]);
      setFavorites(p.products);
      setCategories(c.categories);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load catalog");
    } finally {
      setLoading(false);
    }
  }, [storeQs]);

  const loadAllProducts = useCallback(async () => {
    try {
      const r = await api<{ products: Product[] }>(`/api/products?take=5000${storeQs}`);
      setAllProducts(r.products);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load products");
    }
  }, [storeQs]);

  const loadShift = useCallback(async () => {
    try {
      const res = await api<{ shift: Shift | null; stats?: ShiftStats }>("/api/shifts/current");
      setShift(res.shift);
      setShiftStats(res.stats ?? null);
    } catch {
      /* non-fatal */
    }
  }, []);

  const loadCustomers = useCallback(async () => {
    try {
      const res = await api<{ customers: Customer[] }>("/api/customers");
      setCustomers(res.customers);
    } catch {
      /* non-fatal */
    }
  }, []);

  const loadHeld = useCallback(async () => {
    try {
      const res = await api<{ heldSales: HeldSaleSummary[] }>("/api/held-sales");
      setHeld(res.heldSales);
    } catch {
      /* non-fatal */
    }
  }, []);

  useEffect(() => {
    loadCatalog();
    loadShift();
    loadCustomers();
    loadHeld();
    api<{
      user: {
        id: string;
        name?: string | null;
        role: Role;
        storeName?: string | null;
        storeTaxRateBps?: number | null;
      } | null;
    }>("/api/auth/me")
      .then((r) => {
        setRole(r.user?.role ?? null);
        setMeId(r.user?.id ?? null);
        setMeName(r.user?.name ?? null);
        setStoreName(r.user?.storeName ?? null);
        setStoreTaxRateBps(r.user?.storeTaxRateBps ?? null);
        if (r.user?.role === "ADMIN") {
          api<{ stores: Store[] }>("/api/stores")
            .then((s) => setStores(s.stores))
            .catch(() => {});
        }
        setAuthChecked(true);
      })
      .catch(() => setAuthChecked(true));
    api<{ company: Company }>("/api/company")
      .then((r) => setCompany(r.company))
      .catch(() => {});
    api<{ people: { id: string; name: string; role?: string }[] }>("/api/salespeople")
      .then((r) => setSalespeople(r.people))
      .catch(() => {});
    api<{ readers: ReaderOption[]; testMode: boolean }>("/api/terminal/readers")
      .then((r) => {
        setReaders(r.readers);
        setReaderTestMode(r.testMode);
      })
      .catch(() => {});
  }, [loadCatalog, loadShift, loadCustomers, loadHeld]);

  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);

  // Arriving from "Convert to invoice" on an approved quote (/?fromQuote=id):
  // load its items into the cart, then drop the param from the URL.
  useEffect(() => {
    const qid = new URLSearchParams(window.location.search).get("fromQuote");
    if (qid) {
      loadQuoteIntoCart(qid);
      window.history.replaceState(null, "", "/");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rehydrate the in-progress ticket from the last visit — but only once we
  // know who's signed in, and only if it was this same cashier's. A different
  // cashier logging in on the same device gets a fresh register instead of
  // inheriting whatever was left in the cart.
  useEffect(() => {
    if (!authChecked || ticketHydrated.current) return;
    /* eslint-disable react-hooks/set-state-in-effect */
    try {
      const raw = localStorage.getItem(TICKET_KEY);
      if (raw) {
        const s = JSON.parse(raw) as Partial<TicketSnapshot>;
        if (s.userId !== meId) {
          localStorage.removeItem(TICKET_KEY);
        } else if (Array.isArray(s.cart) && s.cart.length > 0) {
          setCart(s.cart as CartLine[]);
          setShippingCents(s.shippingCents ?? 0);
          setCustId(s.custId ?? null);
          setCustName(s.custName ?? "");
          setCustEmail(s.custEmail ?? "");
          setCustPhone(s.custPhone ?? "");
          setCustStreet(s.custStreet ?? "");
          setCustCity(s.custCity ?? "");
          setCustState(s.custState ?? "");
          setCustStateOther(s.custStateOther ?? "");
          setCustZip(s.custZip ?? "");
          setCustCompany(s.custCompany ?? "");
          setCustLocationId(s.custLocationId ?? "");
          setSalespersonId(s.salespersonId ?? "");
          setDeliveryMethod(s.deliveryMethod ?? "PICKUP");
          setDeliveryStreet(s.deliveryStreet ?? "");
          setDeliveryCity(s.deliveryCity ?? "");
          setDeliveryState(s.deliveryState ?? "");
          setDeliveryStateOther(s.deliveryStateOther ?? "");
          setDeliveryZip(s.deliveryZip ?? "");
          setTaxOverrideCode(s.taxOverrideCode ?? "");
          setTaxOverrideReason(s.taxOverrideReason ?? "");
        }
      }
    } catch {
      /* ignore malformed/unavailable storage */
    }
    ticketHydrated.current = true;
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [authChecked, meId]);

  // Arriving from a customer's "New invoice" button (/?customer=id): select
  // that customer once the customer list is in. An in-progress cart is kept
  // — only the customer is switched — so no ticket is ever lost.
  const customerParam = useRef<string | null>(null);
  useEffect(() => {
    if (customerParam.current === null) {
      customerParam.current = new URLSearchParams(window.location.search).get("customer") ?? "";
      if (customerParam.current) window.history.replaceState(null, "", "/");
    }
    if (!customerParam.current || !authChecked || !ticketHydrated.current) return;
    const match = customers.find((c) => c.id === customerParam.current);
    if (!match) return;
    customerParam.current = "";
    selectCustomer(match);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, authChecked]);

  // Save the ticket on every change; drop it once the cart is empty.
  useEffect(() => {
    if (!ticketHydrated.current) return;
    try {
      if (cart.length === 0) {
        localStorage.removeItem(TICKET_KEY);
        return;
      }
      const snap: TicketSnapshot = {
        userId: meId,
        cart,
        shippingCents,
        custId,
        custName,
        custEmail,
        custPhone,
        custStreet,
        custCity,
        custState,
        custStateOther,
        custZip,
        custCompany,
        custLocationId,
        salespersonId,
        deliveryMethod,
        deliveryStreet,
        deliveryCity,
        deliveryState,
        deliveryStateOther,
        deliveryZip,
        taxOverrideCode,
        taxOverrideReason,
      };
      localStorage.setItem(TICKET_KEY, JSON.stringify(snap));
    } catch {
      /* storage full or unavailable — non-fatal */
    }
  }, [
    meId,
    cart,
    shippingCents,
    custId,
    custName,
    custEmail,
    custPhone,
    custStreet,
    custCity,
    custState,
    custStateOther,
    custZip,
    custCompany,
    custLocationId,
    salespersonId,
    deliveryMethod,
    deliveryStreet,
    deliveryCity,
    deliveryState,
    deliveryStateOther,
    deliveryZip,
    taxOverrideCode,
    taxOverrideReason,
  ]);

  // A line may never be priced below its minimum (UMRP) — except an admin,
  // who's only warned (see totals.umrpViolations below) and may knowingly
  // override it. Rather than snapping on every keystroke (which makes the
  // field impossible to edit), this runs only when the user commits an edit —
  // see snapLineToUmrp, wired to the price/discount inputs' onCommit.
  function snapLineToUmrp(productId: string) {
    if (umrpOverride) return;
    setCart((cur) =>
      cur.map((l) => {
        if (l.product.id !== productId) return l;
        const umrp = l.product.umrpCents ?? 0;
        if (umrp <= 0 || l.quantity <= 0) return l;
        if (lineNetCents(l) >= umrp * l.quantity) return l;
        // Below the floor — pin the unit price to the minimum, drop the discount.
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

  // Fills the customer bill-to fields from a source address, splitting the
  // state into the dropdown + "Add state…" free text as needed.
  function applyCustAddress(street: string, city: string, state: string, zip: string) {
    setCustStreet(street);
    setCustCity(city);
    const st = stateToDraft(state);
    setCustState(st.state);
    setCustStateOther(st.stateOther);
    setCustZip(zip);
  }

  // Fills the register's delivery-address fields the same way — used to
  // auto-suggest a saved customer/location address for "Deliver to Customer".
  function applyDeliveryAddress(street: string, city: string, state: string, zip: string) {
    setDeliveryStreet(street);
    setDeliveryCity(city);
    const st = stateToDraft(state);
    setDeliveryState(st.state);
    setDeliveryStateOther(st.stateOther);
    setDeliveryZip(zip);
  }

  // The delivery fields are still all blank — so picking a customer can
  // suggest their saved address without overwriting anything staff already
  // typed for this specific sale.
  function deliveryAddressBlank() {
    return !deliveryStreet.trim() && !deliveryCity.trim() && !deliveryZip.trim();
  }

  // Free-text typing in the customer box — just updates what's typed and
  // drives the suggestion dropdown (custMatches) below. It must NEVER
  // auto-select a customer on its own: a short real name (e.g. a customer
  // literally named "Joe") would otherwise exact-match while someone is
  // still typing a longer one ("Joe Akers"), locking in the wrong customer
  // and swapping the box for a read-only display mid-keystroke. Only an
  // explicit dropdown click (selectCustomer) may set custId.
  function pickCustomer(name: string) {
    setCustName(name);
    setCustLocationId("");
    setCustId(null);
  }

  // Picking an admin or manager asks for their password before it takes
  // effect; anyone else is selected straight away.
  function chooseSalesperson(v: string) {
    const target =
      v === "__self"
        ? { id: meId ?? "", name: meName ?? "you" }
        : (() => {
            const p = salespeople.find((x) => x.id === v);
            return p && !isAdmin && (p.role === "ADMIN" || p.role === "MANAGER") && p.id !== meId
              ? { id: p.id, name: p.name }
              : null;
          })();
    if (target && target.id) {
      setPwTarget(target);
      setPwValue("");
      setPwShow(false);
      setPwError(null);
      return;
    }
    if (v !== "__self") {
      setSalespersonId(v);
      setOverride(null);
    }
  }

  async function submitOverridePassword() {
    if (!pwTarget || pwBusy) return;
    setPwBusy(true);
    setPwError(null);
    try {
      const res = await api<{ token: string; expiresAt: number; adminName: string }>(
        "/api/auth/admin-override",
        { method: "POST", body: JSON.stringify({ adminId: pwTarget.id, password: pwValue }) },
      );
      setOverride({
        token: res.token,
        personId: pwTarget.id,
        name: res.adminName,
        expiresAt: res.expiresAt,
      });
      setSalespersonId(pwTarget.id === meId ? "" : pwTarget.id);
      setPwTarget(null);
      setPwValue("");
    } catch (err) {
      setPwError(err instanceof ApiError ? err.message : "Could not verify the password");
    } finally {
      setPwBusy(false);
    }
  }

  // The token is only good for a while — drop the override when it lapses so
  // the register never shows "on" for a token the server would reject.
  useEffect(() => {
    if (!override) return;
    const t = setTimeout(() => setOverride(null), Math.max(0, override.expiresAt - Date.now()));
    return () => clearTimeout(t);
  }, [override]);

  // Register customer search — matches any field, not just the name, PLUS
  // each customer's other ship-to locations by label/address/contact (e.g.
  // typing "J Bruner" finds "Joe Akers" via his "J Bruner" location) —
  // location carries which one, so selecting the row can pick that exact
  // location, not just the customer.
  const custMatches = useMemo(() => {
    const q = custName.trim().toLowerCase();
    if (!q || custId) return [];
    const qd = phoneDigits(q);
    const hit = (fields: (string | null | undefined)[], phone: string) =>
      fields.some((v) => (v ?? "").toLowerCase().includes(q)) ||
      (qd.length >= 2 && phoneDigits(phone).includes(qd));
    const out: { customer: Customer; location: CustomerLocation | null }[] = [];
    for (const c of customers) {
      if (hit([c.name, c.company, c.phone, c.email, c.address], c.phone)) {
        out.push({ customer: c, location: null });
        continue;
      }
      const loc = c.locations?.find((l) => hit([l.label, l.address, l.contact, l.email], l.phone));
      if (loc) out.push({ customer: c, location: loc });
    }
    return out.slice(0, 8);
  }, [customers, custName, custId]);

  function selectCustomer(c: Customer) {
    setCustName(c.name);
    setCustId(c.id);
    setCustEmail(c.email);
    setCustPhone(formatPhone(c.phone));
    applyCustAddress(c.street ?? "", c.city ?? "", c.state ?? "", c.zip ?? "");
    setCustCompany(c.company);
    setCustLocationId("");
    setCustMenuOpen(false);
    if (deliveryAddressBlank() && (c.street || c.city || c.zip)) {
      applyDeliveryAddress(c.street ?? "", c.city ?? "", c.state ?? "", c.zip ?? "");
    }
  }

  // Like selectCustomer, but also applies a specific matched location (found
  // directly here, not re-looked-up by custId — still stale at this point
  // since selectCustomer's setCustId hasn't committed yet).
  function selectCustomerMatch(m: { customer: Customer; location: CustomerLocation | null }) {
    selectCustomer(m.customer);
    const loc = m.location;
    if (loc) {
      setCustLocationId(loc.id);
      if (loc.street || loc.city || loc.zip) {
        applyCustAddress(loc.street ?? "", loc.city ?? "", loc.state ?? "", loc.zip ?? "");
      }
      if (loc.phone) setCustPhone(formatPhone(loc.phone));
      if (loc.email) setCustEmail(loc.email);
      if (deliveryAddressBlank() && (loc.street || loc.city || loc.zip)) {
        applyDeliveryAddress(loc.street ?? "", loc.city ?? "", loc.state ?? "", loc.zip ?? "");
      }
    }
  }

  // Charge to one of the customer's ship-to locations (or "" = their own
  // address). The location's contact details fill the bill-to fields.
  // custLocationId: "" = not chosen yet (checkout is blocked for a customer
  // that has locations), "MAIN" = the customer's own address, else a location id.
  function pickLocation(locId: string) {
    setCustLocationId(locId);
    const c = customers.find((x) => x.id === custId);
    const loc = c?.locations?.find((l) => l.id === locId);
    if (loc) {
      if (loc.street || loc.city || loc.zip) {
        applyCustAddress(loc.street ?? "", loc.city ?? "", loc.state ?? "", loc.zip ?? "");
      }
      if (loc.phone) setCustPhone(formatPhone(loc.phone));
      if (loc.email) setCustEmail(loc.email);
      if (deliveryAddressBlank() && (loc.street || loc.city || loc.zip)) {
        applyDeliveryAddress(loc.street ?? "", loc.city ?? "", loc.state ?? "", loc.zip ?? "");
      }
    } else if (c) {
      applyCustAddress(c.street ?? "", c.city ?? "", c.state ?? "", c.zip ?? "");
      setCustPhone(formatPhone(c.phone));
      setCustEmail(c.email);
      if (deliveryAddressBlank() && (c.street || c.city || c.zip)) {
        applyDeliveryAddress(c.street ?? "", c.city ?? "", c.state ?? "", c.zip ?? "");
      }
    }
  }

  function clearCustomer() {
    setCustId(null);
    setCustName("");
    setCustEmail("");
    setCustPhone("");
    applyCustAddress("", "", "", "");
    setCustCompany("");
    setCustLocationId("");
    setCustOpen(false);
  }

  const isManager = role === "MANAGER";

  async function toggleFavorite(p: Product, next: boolean) {
    // Optimistic update across whichever lists hold this product.
    const apply = (list: Product[]) =>
      list.map((x) => (x.id === p.id ? { ...x, favorite: next } : x));
    setFavorites((cur) => (next ? [...apply(cur), { ...p, favorite: true }].filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i) : cur.filter((x) => x.id !== p.id)));
    setAllProducts((cur) => (cur ? apply(cur) : cur));
    setSearchHits((cur) => (cur ? apply(cur) : cur));
    try {
      await api(`/api/products/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({ favorite: next }),
      });
      loadCatalog();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not update favorite");
      loadCatalog();
    }
  }

  // Search runs against the whole catalog, client-side, so it can be fuzzy
  // (ignores spaces/punctuation — "chefbase" finds "Chef Base" — and falls
  // back to a plural's singular — "40 lbs" finds "40 lb"), which a plain DB
  // substring match can't do. Loads the full catalog once, then filters
  // instantly on every keystroke.
  useEffect(() => {
    const q = query.trim();
    if (!q) {
      setSearchHits(null);
      setSearching(false);
      return;
    }
    if (!allProducts) {
      setSearching(true);
      loadAllProducts();
      return;
    }
    // allProducts never carries description (kept lean for the register) —
    // search covers name/SKU/barcode, which is what a model-number or name
    // lookup needs.
    setSearchHits(allProducts.filter((p) => matchesSearch(q, [p.name, p.sku, p.modelNumber, p.barcode])));
    setSearching(false);
  }, [query, allProducts, loadAllProducts]);

  const isSearching = query.trim().length > 0;

  // Look the search up on chefandbeyond.com too (debounced) so a product the POS
  // doesn't carry yet can be added on the spot.
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(async () => {
      setWebLoading(true);
      setWebError("");
      try {
        const r = await api<{ hits: { slug: string; sku: string; name: string; priceCents: number }[] }>(
          `/api/website-catalog?q=${encodeURIComponent(q)}`,
          { signal: ctl.signal },
        );
        setWebHits(r.hits);
      } catch (err) {
        if (ctl.signal.aborted) return;
        setWebHits([]);
        setWebError(err instanceof ApiError ? err.message : "Couldn't search the website");
      } finally {
        if (!ctl.signal.aborted) setWebLoading(false);
      }
    }, 450);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [query]);

  async function addFromWebsite(slug: string) {
    setWebAdding(slug);
    setWebError("");
    try {
      const r = await api<{ product: Product }>("/api/website-catalog", {
        method: "POST",
        body: JSON.stringify({ slug }),
      });
      addToCart(r.product);
      setQuery("");
      loadCatalog();
      if (allProducts) loadAllProducts();
    } catch (err) {
      setWebError(err instanceof ApiError ? err.message : "Could not add that product");
    } finally {
      setWebAdding(null);
    }
  }

  // Vendor names for the dropdown, taken from the full catalog.
  const vendorOptions = useMemo(
    () =>
      [...new Set((allProducts ?? []).map((p) => (p.vendor ?? "").trim()).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b),
      ),
    [allProducts],
  );
  const vendorQ = activeVendor.trim().toLowerCase();
  const hasVendorFilter = vendorQ !== "";

  const filtered = useMemo(() => {
    // Picking a category browses everything in stock somewhere, not just
    // favorites — favorites only govern the no-category default view.
    const source = isSearching
      ? (searchHits ?? [])
      : activeCategory || hasVendorFilter
        ? (allProducts ?? [])
        : favorites;
    const byCategory = source.filter(
      (p) =>
        (!activeCategory || p.categoryId === activeCategory) &&
        (!hasVendorFilter || (p.vendor ?? "").toLowerCase().includes(vendorQ)),
    );
    // Out-of-stock items are still listed and sellable (stock may go negative);
    // in-stock ones just come first, keeping relevance/name order within each
    // group (sort is stable).
    return isSearching || activeCategory || hasVendorFilter
      ? [...byCategory].sort((a, b) => Number(!hasStockSomewhere(a)) - Number(!hasStockSomewhere(b)))
      : byCategory;
  }, [isSearching, searchHits, allProducts, favorites, activeCategory, vendorQ, hasVendorFilter]);

  // Categories starred to show as icon tiles on the register's home view.
  const favoriteCategories = useMemo(() => categories.filter((c) => c.favorite), [categories]);

  // Picking a category (tile or chip) browses every in-stock item in it,
  // across every store — not just favorites. Loads the full catalog on
  // first use since favorites alone aren't enough to filter from.
  function pickCategory(id: string | null) {
    setActiveCategory(id);
    if (id && !allProducts) loadAllProducts();
  }
  function tapFavoriteCategory(id: string) {
    pickCategory(activeCategory === id ? null : id);
  }

  // An admin has no assigned store and picks one to sell from; everyone else
  // sells from their own store. The picked store's name and tax rate drive the
  // register.
  const isAdmin = role === "ADMIN";
  // Admins always may; anyone else only once the password of the admin/manager
  // credited on this sale has been entered.
  const umrpOverride =
    isAdmin || (!!override && override.personId === (salespersonId || meId));
  const sellStore = isAdmin ? (stores.find((s) => s.id === sellStoreId) ?? null) : null;
  const sellStoreTaxRateBps = isAdmin ? (sellStore?.taxRateBps ?? null) : storeTaxRateBps;
  // Matching the website's own order number/date is only offered when
  // actually selling from that store.
  const isWebsiteStore = (isAdmin ? sellStore?.name : storeName) === "Chef and Beyond - Website";

  // KY/TN delivery-based tax jurisdiction — only engages when the selling
  // store's rate matches a known profile; every other store keeps its flat
  // rate exactly as before. See src/lib/taxJurisdiction.ts.
  const homeJurisdiction = storeHomeJurisdiction(sellStoreTaxRateBps);
  // The dropdown's chosen 2-letter code — "Other" resolves to its free-text field.
  const deliveryStateCode = deliveryState === "OTHER" ? deliveryStateOther.trim() : deliveryState;
  const suggestedJurisdiction = autoTaxJurisdiction(homeJurisdiction, deliveryMethod, deliveryStateCode);
  const activeJurisdiction = taxOverrideCode || suggestedJurisdiction;
  const baseTaxRateBps = homeJurisdiction
    ? (activeJurisdiction ? jurisdictionRateBps(activeJurisdiction) : sellStoreTaxRateBps)
    : sellStoreTaxRateBps;

  useEffect(() => {
    try {
      const saved = localStorage.getItem("cbpos.sellStoreId");
      if (saved) setSellStoreId(saved);
    } catch {
      /* private mode / storage disabled — fine */
    }
    sellStoreLoaded.current = true;
  }, []);
  useEffect(() => {
    if (!sellStoreLoaded.current) return;
    try {
      localStorage.setItem("cbpos.sellStoreId", sellStoreId);
    } catch {
      /* ignore */
    }
  }, [sellStoreId]);

  // An admin switching which store they're selling from changes both the tax
  // rate (handled above via `sellStore`) and on-hand counts — refresh whatever
  // product lists are currently in view so stock isn't shown from the wrong store.
  useEffect(() => {
    if (!isAdmin) return;
    loadCatalog();
    // allProducts also backs category browsing and search — keep it in step
    // with the newly picked store whenever it's already loaded. Deliberately
    // not a dependency: reloading it here changes it, which would re-fire
    // this effect in a loop.
    if (allProducts) loadAllProducts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin, sellStoreId, loadCatalog, loadAllProducts]);

  // A selected tax-exempt customer (cert not past its expiry) zeroes the tax
  // and gives the invoice a due date from their payment terms.
  const selectedCustomer = custId ? (customers.find((c) => c.id === custId) ?? null) : null;
  // A multi-location customer must have a location picked before checkout.
  const locationNeeded = !!selectedCustomer?.locations?.length && !custLocationId;
  // Every sale needs a customer on file — no more anonymous walk-ins.
  const customerMissing = !custId && custName.trim().length === 0;
  // A customer with payment terms is invoiced (billed later), not charged now.
  const invoiceCustomer = !!selectedCustomer?.paymentTerms;
  const invoiceDueLabel = (() => {
    if (!invoiceCustomer) return "";
    const d = dueDateFromTerms(new Date(), selectedCustomer!.paymentTerms);
    return d ? d.toLocaleDateString() : "";
  })();
  const taxExemptActive =
    !!selectedCustomer?.taxExempt &&
    (!selectedCustomer.taxExemptExpiresAt ||
      new Date(selectedCustomer.taxExemptExpiresAt) >= new Date(new Date().toDateString()));
  const effectiveTaxRateBps = taxExemptActive ? 0 : (baseTaxRateBps ?? 0);

  const totals = useMemo(() => {
    let subtotal = 0; // catalog list value
    let lineAdjust = 0; // list − charged, per line (negative = priced above list)
    const perLineAfter: number[] = [];
    for (const line of cart) {
      const list = lineListCents(line);
      const net = lineNetCents(line);
      subtotal += list;
      lineAdjust += list - net;
      perLineAfter.push(net);
    }
    const sumAfterLine = perLineAfter.reduce((a, b) => a + b, 0);
    const rateBps = effectiveTaxRateBps;

    let tax = 0;
    const umrpViolations: {
      productId: string;
      name: string;
      minEachCents: number;
      eachCents: number;
    }[] = [];
    cart.forEach((line, idx) => {
      const net = perLineAfter[idx];
      // A manually-entered tax (website order taxed elsewhere) replaces the
      // rate-based calculation entirely.
      tax += manualTaxOpen ? 0 : taxOn(net, rateBps);

      const umrp = line.product.umrpCents ?? 0;
      if (umrp > 0 && line.quantity > 0 && net < umrp * line.quantity) {
        umrpViolations.push({
          productId: line.product.id,
          name: line.product.name,
          minEachCents: umrp,
          eachCents: Math.floor(net / line.quantity),
        });
      }
    });

    // Products with no cost set can't be sold — surfaced here and blocked on
    // the server.
    const noCostItems = cart
      .filter((l) => (l.product.costCents ?? 0) <= 0)
      .map((l) => ({ productId: l.product.id, name: l.product.name }));

    const shipping = Math.max(0, shippingCents);
    // Shipping is taxed like an item (see computeSale) — skipped under a
    // manual tax override, same as every line's own tax.
    if (!manualTaxOpen) tax += taxOn(shipping, rateBps);
    if (manualTaxOpen) tax = manualTaxCents;
    const discount = lineAdjust;
    const total = subtotal - discount + tax + shipping;
    // "Customer total saving" vs. catalog list — only when it's actually a saving.
    // A ticket priced above list is never surfaced as such.
    const savedCents = Math.max(0, discount);
    const savedPct = subtotal > 0 ? (savedCents / subtotal) * 100 : 0;
    return {
      subtotal,
      discount,
      tax,
      shipping,
      total,
      umrpViolations,
      noCostItems,
      sumAfterLine,
      orderDiscountResolved: 0,
      savedCents,
      savedPct,
    };
  }, [cart, effectiveTaxRateBps, shippingCents, manualTaxOpen, manualTaxCents]);

  function addToCart(product: Product) {
    setError(null);
    // Clear the search so the results grid collapses and the ticket is right
    // there — no scrolling past a long list of hits.
    setQuery("");
    setFlashId(product.id);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlashId(null), 800);
    setCart((cur) => {
      const idx = cur.findIndex((l) => l.product.id === product.id);
      if (idx >= 0) {
        const next = [...cur];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...cur,
        {
          product,
          quantity: 1,
          unitPriceCents: product.priceCents,
          discountCents: 0,
          discPercent: 0,
          discMode: "AMOUNT" as const,
        },
      ];
    });
  }

  function setQty(productId: string, quantity: number) {
    setCart((cur) =>
      quantity <= 0
        ? cur.filter((l) => l.product.id !== productId)
        : cur.map((l) => (l.product.id === productId ? { ...l, quantity } : l)),
    );
  }

  function updateLine(productId: string, patch: Partial<CartLine>) {
    setCart((cur) => cur.map((l) => (l.product.id === productId ? { ...l, ...patch } : l)));
  }

  // Switch a line between $ and % without losing the value: carry the current
  // resolved discount across into the other unit.
  function setLineDiscMode(productId: string, mode: DiscMode) {
    setCart((cur) =>
      cur.map((l) => {
        if (l.product.id !== productId || l.discMode === mode) return l;
        const base = linePricedCents(l);
        const cents = resolveLineDiscount(l);
        return mode === "PERCENT"
          ? { ...l, discMode: mode, discPercent: base > 0 ? (cents / base) * 100 : 0 }
          : { ...l, discMode: mode, discountCents: cents };
      }),
    );
  }

  function setLineDiscAmount(productId: string, cents: number) {
    updateLine(productId, { discMode: "AMOUNT", discountCents: Math.max(0, cents) });
  }

  function setLineDiscPercent(productId: string, pct: number) {
    updateLine(productId, {
      discMode: "PERCENT",
      discPercent: Math.max(0, Math.min(100, pct)),
    });
  }

  // Edit the line's total directly — sets the per-unit price (up or down) and
  // clears any separate discount so the field shows exactly what's charged.
  function setLineTotal(productId: string, totalCents: number) {
    setCart((cur) =>
      cur.map((l) => {
        if (l.product.id !== productId || l.quantity <= 0) return l;
        const unit = Math.max(0, Math.round(Math.max(0, totalCents) / l.quantity));
        return {
          ...l,
          unitPriceCents: unit,
          discMode: "AMOUNT",
          discountCents: 0,
          discPercent: 0,
        };
      }),
    );
  }

  // Reset a line's price back to the catalog price.
  function resetLinePrice(productId: string) {
    setCart((cur) =>
      cur.map((l) =>
        l.product.id === productId ? { ...l, unitPriceCents: l.product.priceCents } : l,
      ),
    );
  }

  function clearCart() {
    setCart([]);
    setShippingCents(0);
    clearCustomer();
    setDeliveryMethod("PICKUP");
    setDeliveryStreet("");
    setDeliveryCity("");
    setDeliveryState("");
    setDeliveryStateOther("");
    setDeliveryZip("");
    setTaxOverrideCode("");
    setTaxOverrideReason("");
    setTaxOverrideOpen(false);
    setManualTaxOpen(false);
    setManualTaxState("");
    setManualTaxCents(0);
    setManualWebsiteOrderNumber("");
    setManualSaleDate("");
    // Override rights end with the sale, and so does crediting another admin/
    // manager who needed a password to select.
    setOverride(null);
    const credited = salespeople.find((p) => p.id === salespersonId);
    if (credited && (credited.role === "ADMIN" || credited.role === "MANAGER") && !isAdmin) {
      setSalespersonId("");
    }
  }

  function customerPayload() {
    if (custId)
      return {
        customerId: custId,
        ...(custLocationId && custLocationId !== "MAIN"
          ? { customerLocationId: custLocationId }
          : {}),
      };
    if (custName.trim()) {
      const state = resolveState(custState, custStateOther);
      return {
        customer: {
          name: custName.trim(),
          email: custEmail.trim(),
          phone: custPhone.trim(),
          address: formatAddress({ street: custStreet, city: custCity, state, zip: custZip }),
          street: custStreet.trim(),
          city: custCity.trim(),
          state,
          zip: custZip.trim(),
          company: custCompany.trim(),
        },
      };
    }
    return {};
  }

  // Park the current cart so it can be recalled later on another device.
  async function holdSale() {
    if (cart.length === 0 || holding) return;
    setHolding(true);
    setError(null);
    try {
      await api("/api/held-sales", {
        method: "POST",
        body: JSON.stringify({
          items: cart.map((l) => ({
            productId: l.product.id,
            quantity: l.quantity,
            discountCents: resolveLineDiscount(l),
            unitPriceCents: l.unitPriceCents,
          })),
          label: custName.trim() || cart[0]?.product.name || "",
          orderDiscountCents: totals.orderDiscountResolved,
          shippingCents: totals.shipping,
          ...(salespersonId && salespersonId !== meId ? { salespersonId } : {}),
      ...(override && umrpOverride && !isAdmin ? { adminOverrideToken: override.token } : {}),
          ...customerPayload(),
        }),
      });
      clearCart();
      loadHeld();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not hold the sale");
    } finally {
      setHolding(false);
    }
  }

  // Pull a held sale back into the register (and off the queue).
  async function recallHeld(id: string) {
    if (cart.length > 0 && !confirm("Replace the current sale with the held one?")) return;
    setError(null);
    try {
      const res = await api<HeldSaleDetail>(`/api/held-sales/${id}`);
      const byId = new Map(res.products.map((p) => [p.id, p]));
      const lines: CartLine[] = [];
      for (const l of res.heldSale.items) {
        const product = byId.get(l.productId);
        if (!product) continue; // product was removed after it was held
        lines.push({
          product,
          quantity: l.quantity,
          unitPriceCents: l.unitPriceCents,
          discountCents: l.discountCents,
          discPercent: 0,
          discMode: "AMOUNT",
        });
      }
      if (lines.length === 0) {
        setError("None of the held items are still available.");
        await api(`/api/held-sales/${id}`, { method: "DELETE" }).catch(() => {});
        setHeldOpen(false);
        loadHeld();
        return;
      }
      setCart(lines);
      setShippingCents(res.heldSale.shippingCents);
      setCustId(res.heldSale.customerId);
      setCustName(res.heldSale.customerName);
      setCustEmail(res.heldSale.customerEmail);
      setCustPhone(res.heldSale.customerPhone);
      // Held sales only ever snapshot a single-line address (no structured
      // fields on that model) — put it in Street and leave city/state/zip for
      // staff to split out if this sale needs delivery tax handling.
      applyCustAddress(res.heldSale.customerAddress ?? "", "", "", "");
      setCustCompany(res.heldSale.customerCompany);
      setCustOpen(false);
      setSalespersonId(
        res.heldSale.salespersonId && res.heldSale.salespersonId !== meId
          ? res.heldSale.salespersonId
          : "",
      );
      await api(`/api/held-sales/${id}`, { method: "DELETE" }).catch(() => {});
      setHeldOpen(false);
      loadHeld();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not recall the held sale");
    }
  }

  async function discardHeld(id: string) {
    if (!confirm("Discard this held sale?")) return;
    try {
      await api(`/api/held-sales/${id}`, { method: "DELETE" });
      loadHeld();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not discard the held sale");
    }
  }

  // Load an approved quote's items into the cart to finish it as an invoice.
  // The quote itself isn't touched yet — it's marked CONVERTED (and linked to
  // the resulting sale) once that sale actually saves, in afterSaleSaved.
  async function loadQuoteIntoCart(id: string) {
    if (cart.length > 0 && !confirm("Replace the current sale with this quote?")) return;
    setError(null);
    try {
      const res = await api<{ quote: Quote; products: Product[] }>(`/api/quotes/${id}`);
      if (res.quote.status !== "APPROVED") {
        setError("Approve the quote before converting it to an invoice.");
        return;
      }
      const byId = new Map(res.products.map((p) => [p.id, p]));
      const lines: CartLine[] = [];
      for (const l of res.quote.items) {
        const product = byId.get(l.productId);
        if (!product) continue; // product was removed since the quote was made
        lines.push({
          product,
          quantity: l.quantity,
          unitPriceCents: l.unitPriceCents,
          discountCents: l.discountCents,
          discPercent: 0,
          discMode: "AMOUNT",
        });
      }
      if (lines.length === 0) {
        setError("None of the quoted items are still available.");
        return;
      }
      setCart(lines);
      setShippingCents(res.quote.shippingCents);
      setCustId(res.quote.customerId ?? null);
      setCustName(res.quote.customerNameSnapshot ?? "");
      setCustEmail(res.quote.customerEmailSnapshot ?? "");
      setCustPhone(res.quote.customerPhoneSnapshot ?? "");
      // Quotes only ever snapshot a single-line address — same as held sales
      // above.
      applyCustAddress(res.quote.customerAddressSnapshot ?? "", "", "", "");
      setCustCompany(res.quote.customerCompanySnapshot ?? "");
      setCustOpen(false);
      setFromQuoteId(id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not load the quote");
    }
  }

  function onSearchKeyDown(e: React.KeyboardEvent) {
    if (e.key !== "Enter") return;
    if (filtered.length === 1) {
      addToCart(filtered[0]);
      setQuery("");
    } else {
      const exact = filtered.find(
        (p) => p.barcode === query.trim() || p.sku.toLowerCase() === query.trim().toLowerCase(),
      );
      if (exact) {
        addToCart(exact);
        setQuery("");
      }
    }
  }

  // A scanned (or typed) barcode / SKU -> add that product to the cart.
  // Checks what's already loaded, then asks the server.
  async function resolveScan(code: string): Promise<{ ok: boolean; message: string }> {
    const c = code.trim();
    if (!c) return { ok: false, message: "Nothing scanned." };
    const match = (p: Product) =>
      p.barcode === c || p.sku.toLowerCase() === c.toLowerCase();
    let hit =
      favorites.find(match) ??
      (allProducts ?? []).find(match) ??
      (searchHits ?? []).find(match) ??
      null;
    if (!hit) {
      try {
        const r = await api<{ products: Product[] }>(
          `/api/products?q=${encodeURIComponent(c)}&take=10`,
        );
        hit = r.products.find(match) ?? null;
      } catch {
        return { ok: false, message: "Lookup failed — try again." };
      }
    }
    if (!hit) return { ok: false, message: `No product for "${c}".` };
    if (!hit.active) return { ok: false, message: `"${hit.name}" is archived.` };
    addToCart(hit);
    return { ok: true, message: hit.name };
  }

  function setLineSerial(productId: string, serialNumber: string) {
    setCart((cur) => cur.map((l) => (l.product.id === productId ? { ...l, serialNumber } : l)));
  }

  function salePayloadBase() {
    return {
      items: cart.map((l) => ({
        productId: l.product.id,
        quantity: l.quantity,
        discountCents: resolveLineDiscount(l),
        unitPriceCents: l.unitPriceCents,
        ...(l.serialNumber?.trim() ? { serialNumber: l.serialNumber.trim() } : {}),
      })),
      orderDiscountCents: totals.orderDiscountResolved,
      shippingCents: totals.shipping,
      ...(isAdmin && sellStoreId ? { storeId: sellStoreId } : {}),
      ...(salespersonId && salespersonId !== meId ? { salespersonId } : {}),
      ...(homeJurisdiction
        ? {
            deliveryMethod,
            deliveryStreet: deliveryMethod === "DELIVERY" ? deliveryStreet.trim() : "",
            deliveryCity: deliveryMethod === "DELIVERY" ? deliveryCity.trim() : "",
            deliveryState: deliveryMethod === "DELIVERY" ? deliveryStateCode : "",
            deliveryZip: deliveryMethod === "DELIVERY" ? deliveryZip.trim() : "",
            ...(taxOverrideCode
              ? { taxOverride: { jurisdiction: taxOverrideCode, reason: taxOverrideReason.trim() } }
              : {}),
          }
        : {}),
      ...(manualTaxOpen
        ? { manualTaxCents: totals.tax, taxState: manualTaxState.trim().toUpperCase() }
        : {}),
      ...(isWebsiteStore && manualWebsiteOrderNumber.trim()
        ? { websiteOrderNumber: manualWebsiteOrderNumber.trim() }
        : {}),
      ...(isWebsiteStore && manualSaleDate ? { saleDate: manualSaleDate } : {}),
      ...customerPayload(),
    };
  }

  // Checked before completing/invoicing/holding a sale — a delivery needs a
  // full address, a Tennessee-jurisdiction delivery needs a county, and a
  // manual tax override needs a reason (it's logged with it).
  function deliveryValidationError(): string | null {
    if (manualTaxOpen && manualTaxState.trim().length !== 2) {
      return "Enter the 2-letter state this tax was collected for.";
    }
    if (!homeJurisdiction) return null;
    if (deliveryMethod === "DELIVERY") {
      if (!deliveryStreet.trim() || !deliveryCity.trim() || !deliveryZip.trim()) {
        return "Enter the full delivery address.";
      }
      if (!deliveryStateCode) {
        return deliveryState === "OTHER" ? "Enter the delivery state." : "Choose a delivery state.";
      }
    }
    if (taxOverrideCode && !taxOverrideReason.trim()) {
      return "Enter a reason for overriding the tax jurisdiction.";
    }
    return null;
  }

  function afterSaleSaved(sale: Sale) {
    setReceipt(sale);
    setPayOpen(false);
    clearCart();
    loadCatalog();
    if (allProducts) loadAllProducts();
    loadShift();
    loadCustomers();
    // This sale came from converting a quote — mark it converted and linked.
    if (fromQuoteId) {
      const qid = fromQuoteId;
      setFromQuoteId(null);
      api(`/api/quotes/${qid}`, {
        method: "PATCH",
        body: JSON.stringify({ status: "CONVERTED", convertedSaleId: sale.id }),
      }).catch(() => {});
    }
  }

  // Save the current cart as a quote instead of a sale — no payment, no
  // inventory movement. Same UMRP / cost rules as a sale apply server-side.
  async function saveQuote() {
    if (cart.length === 0 || savingQuote) return;
    setError(null);
    if (isAdmin && !sellStoreId) {
      setError("Choose a store to sell from.");
      return;
    }
    if (locationNeeded) {
      setError("Pick which of the customer's locations this is for.");
      return;
    }
    setSavingQuote(true);
    try {
      await api("/api/quotes", { method: "POST", body: JSON.stringify(salePayloadBase()) });
      clearCart();
      router.push("/quotes");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save the quote");
    } finally {
      setSavingQuote(false);
    }
  }

  // Terms customer: save the sale as an unpaid invoice — no payment taken now.
  async function saveInvoice() {
    setError(null);
    if (isAdmin && !sellStoreId) {
      setError("Choose a store to sell from.");
      return;
    }
    if (locationNeeded) {
      setError("Pick which of the customer's locations this is for.");
      return;
    }
    const deliveryError = deliveryValidationError();
    if (deliveryError) {
      setError(deliveryError);
      return;
    }
    try {
      const res = await api<{ sale: Sale }>("/api/sales", {
        method: "POST",
        body: JSON.stringify(salePayloadBase()),
      });
      afterSaleSaved(res.sale);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save the invoice");
    }
  }

  // Take a deposit / part-payment now; the rest is billed as an invoice.
  // Validation-only pass of a sale (the server stops before writing). Run
  // before a card reader is charged, so the card is never charged for a sale
  // the server would then reject.
  async function validateSale(extra: Record<string, unknown>) {
    if (isAdmin && !sellStoreId) throw new ApiError(400, "Choose a store to sell from.");
    if (locationNeeded) throw new ApiError(400, "Pick which of the customer's locations this is for.");
    await api("/api/sales", {
      method: "POST",
      body: JSON.stringify({ ...salePayloadBase(), ...extra, dryRun: true }),
    });
  }

  async function takeDeposit(
    method: string,
    depositCents: number,
    tenderedCents: number,
    checkNumber?: string,
    stripePaymentIntentId?: string,
    note?: string,
  ) {
    setError(null);
    if (isAdmin && !sellStoreId) {
      setError("Choose a store to sell from.");
      return;
    }
    const deliveryError = deliveryValidationError();
    if (deliveryError) {
      setError(deliveryError);
      return;
    }
    try {
      const res = await api<{ sale: Sale }>("/api/sales", {
        method: "POST",
        body: JSON.stringify({
          ...salePayloadBase(),
          depositCents,
          depositMethod: method,
          tenderedCents,
          ...(method === "CHECK" ? { checkNumber } : {}),
          ...(stripePaymentIntentId ? { stripePaymentIntentId } : {}),
          ...(note ? { note } : {}),
        }),
      });
      afterSaleSaved(res.sale);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not take the deposit");
    }
  }

  // Split tender — e.g. store credit + card for the rest — in one completed sale.
  async function completeSaleSplit(
    payments: {
      method: string;
      amountCents: number;
      tenderedCents: number;
      checkNumber?: string;
      stripePaymentIntentId?: string;
    }[],
  ) {
    setError(null);
    if (isAdmin && !sellStoreId) {
      setError("Choose a store to sell from.");
      return;
    }
    const deliveryError = deliveryValidationError();
    if (deliveryError) {
      setError(deliveryError);
      return;
    }
    try {
      const res = await api<{ sale: Sale }>("/api/sales", {
        method: "POST",
        body: JSON.stringify({ ...salePayloadBase(), payments }),
      });
      afterSaleSaved(res.sale);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not complete the sale");
    }
  }

  async function completeSale(
    paymentMethod: string,
    tenderedCents: number,
    checkNumber?: string,
    stripePaymentIntentId?: string,
    note?: string,
  ) {
    setError(null);
    if (isAdmin && !sellStoreId) {
      setError("Choose a store to sell from.");
      return;
    }
    const deliveryError = deliveryValidationError();
    if (deliveryError) {
      setError(deliveryError);
      return;
    }
    try {
      const res = await api<{ sale: Sale }>("/api/sales", {
        method: "POST",
        body: JSON.stringify({
          ...salePayloadBase(),
          paymentMethod,
          tenderedCents,
          ...(paymentMethod === "CHECK" ? { checkNumber } : {}),
          ...(stripePaymentIntentId ? { stripePaymentIntentId } : {}),
          ...(note ? { note } : {}),
        }),
      });
      afterSaleSaved(res.sale);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not complete the sale");
    }
  }

  return (
    <div className="grid w-full flex-1 gap-3 p-3 pb-20 sm:p-4 lg:grid-cols-[minmax(0,1fr)_460px] lg:gap-4 lg:pb-4">
      {/* Catalog */}
      <section className="flex min-h-0 min-w-0 flex-col">
        <div className="mb-3 flex gap-2">
          <input
            ref={searchRef}
            className="input min-w-0"
            placeholder="Search name or SKU…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onSearchKeyDown}
            autoFocus
          />
          <input
            className="input w-36 shrink-0 sm:w-44"
            list="register-vendor-list"
            placeholder="Vendor…"
            value={activeVendor}
            onFocus={() => {
              if (!allProducts) loadAllProducts();
            }}
            onChange={(e) => {
              setActiveVendor(e.target.value);
              if (e.target.value && !allProducts) loadAllProducts();
            }}
            aria-label="Filter by vendor"
            title="Filter by vendor — type or pick"
          />
          <datalist id="register-vendor-list">
            {vendorOptions.map((v) => (
              <option key={v} value={v} />
            ))}
          </datalist>
          <button
            type="button"
            onClick={() => setScanOpen(true)}
            className="btn-secondary shrink-0"
            title="Scan a barcode with the camera"
            aria-label="Scan barcode"
          >
            <svg
              width="18"
              height="18"
              viewBox="0 0 18 18"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M2 5V3.5A1.5 1.5 0 0 1 3.5 2H5M13 2h1.5A1.5 1.5 0 0 1 16 3.5V5M16 13v1.5a1.5 1.5 0 0 1-1.5 1.5H13M5 16H3.5A1.5 1.5 0 0 1 2 14.5V13M5 5.5v7M8 5.5v7M11 5.5v7M13.5 5.5v7" />
            </svg>
          </button>
          <button
            type="button"
            onClick={() => setCatalogOpen((o) => !o)}
            aria-expanded={catalogOpen}
            className="btn-secondary shrink-0"
          >
            {catalogOpen ? "Hide" : "Catalog"}
          </button>
        </div>

        {/* Favorite-category icon tiles — behind the same "Catalog"/"Hide"
           toggle as the full category list, so the register stays uncrowded
           by default. Tapping one filters the favorite-products view down to
           it. Hidden while searching so it doesn't compete with the results. */}
        {catalogOpen && !isSearching && favoriteCategories.length > 0 && (
          <div className="mb-3 grid grid-cols-3 gap-2 sm:grid-cols-4 md:grid-cols-5">
            {favoriteCategories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => tapFavoriteCategory(c.id)}
                className={`flex flex-col items-center gap-1.5 rounded-lg border p-3 transition-colors ${
                  activeCategory === c.id
                    ? "border-indigo-500 bg-indigo-50"
                    : "border-zinc-200 bg-white hover:bg-zinc-50"
                }`}
              >
                <CategoryIcon category={c} size={56} />
                <span className="line-clamp-2 w-full text-center text-xs font-medium leading-tight text-zinc-600">
                  {c.name}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* A category is active — every item in it (in stock first), not just favorites. */}
        {activeCategory && !isSearching && (
          <div className="mb-3 flex items-center justify-between text-sm">
            <span className="text-zinc-500">
              Showing{" "}
              <span className="font-medium text-zinc-800">
                {categories.find((c) => c.id === activeCategory)?.name ?? ""}
              </span>
            </span>
            <button
              type="button"
              onClick={() => pickCategory(null)}
              className="btn-ghost text-xs"
            >
              Clear
            </button>
          </div>
        )}

        {(isSearching || !!activeCategory || hasVendorFilter) &&
          (loading ? (
            <p className="text-sm text-zinc-500">Loading catalog…</p>
          ) : (
            <div className="grid grid-cols-2 gap-2 overflow-y-auto pb-4 sm:grid-cols-3 xl:grid-cols-4">
              {filtered.map((p) => {
                const low = p.trackStock && p.stock <= 0;
                const inCart = cart.find((l) => l.product.id === p.id)?.quantity ?? 0;
                return (
                  <button
                    key={p.id}
                    onClick={() => addToCart(p)}
                    className={`card relative flex min-w-0 flex-col items-start gap-1 p-3 text-left transition-transform hover:-translate-y-0.5 hover:shadow-md ${
                      inCart > 0 ? "ring-2 ring-green-500" : ""
                    }`}
                  >
                    {inCart > 0 && (
                      <span className="absolute right-1.5 top-1.5 grid h-5 min-w-[1.25rem] place-items-center rounded-full bg-green-600 px-1 text-[11px] font-bold text-white">
                        {inCart}
                      </span>
                    )}
                    {flashId === p.id && (
                      <span className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-lg bg-green-600/90 text-sm font-semibold text-white">
                        Added ✓
                      </span>
                    )}
                    <span className="line-clamp-2 w-full break-words text-sm font-medium">
                      {p.name}
                    </span>
                    <span className="w-full break-all text-xs text-zinc-400">{p.sku}</span>
                    <span className="mt-auto text-sm font-semibold text-indigo-600">
                      {formatMoney(p.priceCents)}
                    </span>
                    {p.trackStock && (!p.storeStock || p.storeStock.length === 0) && (
                      <span className={`text-[11px] ${low ? "text-red-500" : "text-zinc-400"}`}>
                        {p.stock} in stock
                      </span>
                    )}
                    {p.trackStock && p.storeStock && p.storeStock.length > 0 && (
                      <span className="w-full text-[11px] text-zinc-400">
                        {p.storeStock
                          .map((s) => `${s.storeName.replace(/^Chef and Beyond - /, "")}: ${s.quantity}`)
                          .join(" · ")}
                      </span>
                    )}
                  </button>
                );
              })}
              {query.trim().length >= 2 && !searching && (webLoading || webHits.length > 0 || webError) && (
                <div className="col-span-full mt-1 rounded-lg border border-indigo-200 bg-indigo-50/50 p-3">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-indigo-700">
                    From chefandbeyond.com — not in your POS yet
                  </p>
                  {webLoading && webHits.length === 0 && (
                    <p className="text-sm text-zinc-500">Searching the website…</p>
                  )}
                  {webError && <p className="text-sm text-red-600">{webError}</p>}
                  <ul className="divide-y divide-indigo-100">
                    {webHits.map((h) => (
                      <li key={h.slug} className="flex items-center gap-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="line-clamp-2 break-words text-sm font-medium">{h.name}</p>
                          <p className="break-all text-xs text-zinc-400">{h.sku}</p>
                        </div>
                        <span className="shrink-0 text-sm font-semibold text-indigo-600">
                          {formatMoney(h.priceCents)}
                        </span>
                        <button
                          type="button"
                          onClick={() => addFromWebsite(h.slug)}
                          disabled={webAdding !== null}
                          className="btn-primary h-8 shrink-0 text-xs"
                        >
                          {webAdding === h.slug ? "Adding…" : "Add"}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {filtered.length === 0 && (
                <div className="col-span-full flex flex-col items-start gap-2 text-sm text-zinc-500">
                  <p>No matching products.</p>
                  {isSearching && !searching && (
                    <button
                      type="button"
                      onClick={() => setQuickAddOpen(true)}
                      className="btn-secondary"
                    >
                      Add &ldquo;{query.trim()}&rdquo; as a new product
                    </button>
                  )}
                </div>
              )}
            </div>
          ))}
      </section>

      {/* Ticket */}
      <section
        id="current-sale"
        className="flex min-h-0 min-w-0 flex-col gap-3 lg:sticky lg:top-3 lg:max-h-[calc(100dvh-1.5rem)] lg:self-start lg:overflow-y-auto"
      >
        <ShiftWidget shift={shift} stats={shiftStats} onChanged={loadShift} />

        <div className="card flex min-h-0 flex-1 flex-col">
          <div className="flex items-center justify-between border-b border-zinc-100 px-4 py-3">
            <div className="min-w-0">
              <h2 className="font-semibold">Current sale</h2>
              {isAdmin ? (
                <div className="mt-0.5 flex items-center gap-1.5">
                  <select
                    className={`input h-7 w-auto min-w-44 text-xs ${
                      sellStoreId ? "" : "border-amber-400 text-amber-700"
                    }`}
                    value={sellStoreId}
                    onChange={(e) => setSellStoreId(e.target.value)}
                  >
                    <option value="">Choose store to sell from…</option>
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  {sellStore && (
                    <span className="whitespace-nowrap text-[11px] text-zinc-400">
                      tax {formatBps(sellStore.taxRateBps)}
                    </span>
                  )}
                </div>
              ) : (
                <p className="truncate text-xs text-zinc-400">
                  {storeName ? (
                    <>
                      {storeName}
                      {storeTaxRateBps != null && ` · tax ${formatBps(storeTaxRateBps)}`}
                    </>
                  ) : (
                    <span className="text-amber-600">
                      No store assigned — sales ring at 0% tax
                    </span>
                  )}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {held.length > 0 && (
                <button onClick={() => setHeldOpen(true)} className="btn-ghost text-xs">
                  Held ({held.length})
                </button>
              )}
              {cart.length > 0 && (
                <button onClick={clearCart} className="btn-ghost text-xs">
                  Clear
                </button>
              )}
            </div>
          </div>

          {/* Salesperson — always available to a manager/admin; for a plain
             cashier only when there's actually someone else to pick. */}
          {(salespeople.length > 1 || role === "MANAGER" || role === "ADMIN") && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-zinc-100 px-4 py-2 text-xs">
              <span className="shrink-0 whitespace-nowrap text-zinc-400">Salesperson</span>
              <select
                className="input h-8 min-w-40 flex-1"
                value={salespersonId}
                onChange={(e) => chooseSalesperson(e.target.value)}
              >
                <option value="">
                  {meName ?? salespeople.find((p) => p.id === meId)?.name ?? "Me"}
                </option>
                {role === "MANAGER" && (
                  <option value="__self">Me — unlock override (password)</option>
                )}
                {salespeople
                  .filter((p) => p.id !== meId)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {!isAdmin && (p.role === "ADMIN" || p.role === "MANAGER")
                        ? p.role === "ADMIN"
                          ? " (Admin — password)"
                          : " (Manager — password)"
                        : ""}
                    </option>
                  ))}
              </select>
              {!isAdmin && umrpOverride && (
                <span className="shrink-0 whitespace-nowrap font-medium text-green-700">
                  Override on
                </span>
              )}
              {!isAdmin && !umrpOverride && salespersonId && salespersonId !== meId && (
                <span className="shrink-0 whitespace-nowrap text-amber-600">credited to another</span>
              )}
            </div>
          )}

          {/* Customer */}
          <div className="border-b border-zinc-100 px-4 py-3">
            <div className="flex items-center gap-2">
              <div className="relative flex-1">
                {selectedCustomer ? (
                  <div className="flex h-8 w-full items-center overflow-hidden rounded-md border border-zinc-200 bg-zinc-50 px-3 text-sm">
                    <span className="truncate font-medium">
                      {selectedCustomer.company || selectedCustomer.name}
                    </span>
                    {selectedCustomer.company && selectedCustomer.name && (
                      <span className="ml-1.5 truncate text-xs text-zinc-400">
                        · {selectedCustomer.name}
                      </span>
                    )}
                  </div>
                ) : (
                  <input
                    className="input h-8 w-full"
                    placeholder="Search customer — business name, contact, phone, email…"
                    value={custName}
                    onChange={(e) => {
                      pickCustomer(e.target.value);
                      setCustMenuOpen(true);
                    }}
                    onFocus={() => setCustMenuOpen(true)}
                    onBlur={() => setTimeout(() => setCustMenuOpen(false), 150)}
                  />
                )}
                {custMenuOpen && custMatches.length > 0 && (
                  <ul className="absolute z-40 mt-1 max-h-60 w-80 overflow-auto rounded-md border border-zinc-200 bg-white text-sm shadow-lg">
                    {custMatches.map((m) => {
                      const c = m.customer;
                      return (
                        <li key={`${c.id}-${m.location?.id ?? ""}`}>
                          <button
                            type="button"
                            onMouseDown={(e) => {
                              e.preventDefault();
                              selectCustomerMatch(m);
                            }}
                            className="block w-full px-3 py-1.5 text-left hover:bg-indigo-50"
                          >
                            <span className="font-medium">{c.company || c.name}</span>
                            {c.company && c.name && (
                              <span className="text-zinc-400"> · {c.name}</span>
                            )}
                            {m.location && (
                              <span className="text-indigo-500"> — {m.location.label} (location)</span>
                            )}
                            {[
                              m.location?.phone || c.phone,
                              m.location?.email || c.email,
                              m.location?.address || c.address,
                            ].filter(Boolean).length > 0 && (
                              <span className="block truncate text-[11px] text-zinc-400">
                                {[
                                  formatPhone(m.location?.phone || c.phone),
                                  m.location?.email || c.email,
                                  m.location?.address || c.address,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            )}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
              {custName ? (
                <button onClick={clearCustomer} className="btn-ghost px-2 py-0.5 text-xs">
                  ✕
                </button>
              ) : null}
              <button
                onClick={() => setCustOpen((v) => !v)}
                className="btn-ghost whitespace-nowrap px-2 py-0.5 text-xs"
              >
                {custOpen ? "Hide" : "Details"}
              </button>
            </div>
            {!!selectedCustomer?.locations?.length && (
              <>
                <select
                  className={`input mt-2 h-8 text-sm ${
                    custLocationId ? "" : "border-amber-400 text-amber-700"
                  }`}
                  value={custLocationId}
                  onChange={(e) => pickLocation(e.target.value)}
                  aria-label="Ship-to location"
                >
                  <option value="" disabled>
                    Which location is this for?
                  </option>
                  <option value="MAIN">
                    Main — {selectedCustomer.address || "no address on file"}
                  </option>
                  {selectedCustomer.locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                      {l.address ? ` — ${l.address}` : ""}
                    </option>
                  ))}
                </select>
                {!custLocationId && (
                  <p className="mt-1 text-[11px] text-amber-700">
                    This customer has {selectedCustomer.locations.length} locations — pick which one
                    to bill.
                  </p>
                )}
              </>
            )}
            {custId && (
              <p className="mt-1 text-[11px] text-green-600">
                Existing customer — details on file
                {custLocationId && custLocationId !== "MAIN" && selectedCustomer?.locations
                  ? ` · billing to ${
                      selectedCustomer.locations.find((l) => l.id === custLocationId)?.label ?? ""
                    }`
                  : ""}
              </p>
            )}
            {!!selectedCustomer && selectedCustomer.storeCreditCents > 0 && (
              <p className="mt-1 text-[11px] text-indigo-600">
                Store credit available: {formatMoney(selectedCustomer.storeCreditCents)}
              </p>
            )}
            {selectedCustomer?.taxExempt && (
              <p
                className={`mt-1 text-[11px] ${taxExemptActive ? "text-emerald-600" : "text-red-600"}`}
              >
                {taxExemptActive
                  ? "Tax-exempt — no sales tax on this invoice"
                  : "Tax-exempt certificate has expired — sales tax applies"}
              </p>
            )}
            {selectedCustomer?.paymentTerms && (
              <p className="mt-0.5 text-[11px] text-zinc-500">
                Terms: {selectedCustomer.paymentTerms} · invoice due{" "}
                {(() => {
                  const d = dueDateFromTerms(new Date(), selectedCustomer.paymentTerms);
                  return d ? d.toLocaleDateString() : "on receipt";
                })()}
              </p>
            )}
            {custOpen && (
              <div className="mt-2 grid gap-2">
                <input
                  className="input h-8"
                  placeholder="Email"
                  value={custEmail}
                  onChange={(e) => setCustEmail(e.target.value)}
                />
                <div className="grid grid-cols-2 gap-2">
                  <PhoneInput
                    className="input h-8"
                    value={custPhone}
                    onChange={setCustPhone}
                  />
                  <input
                    className="input h-8"
                    placeholder="Company"
                    value={custCompany}
                    onChange={(e) => setCustCompany(e.target.value)}
                  />
                </div>
                <AddressFields
                  street={custStreet}
                  city={custCity}
                  state={custState}
                  stateOther={custStateOther}
                  zip={custZip}
                  onStreet={setCustStreet}
                  onCity={setCustCity}
                  onState={setCustState}
                  onStateOther={setCustStateOther}
                  onZip={setCustZip}
                />
                {!custId && custName.trim() && (
                  <p className="text-[11px] text-zinc-400">
                    New customer — added to Customers when the sale completes.
                  </p>
                )}
              </div>
            )}
          </div>

          <div className="max-h-[45dvh] min-h-0 flex-1 overflow-y-auto lg:max-h-none lg:min-h-32">
            {cart.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-zinc-400">
                Tap a product to start a sale.
              </p>
            ) : (
              <ul className="divide-y divide-zinc-100">
                {cart.map((line) => {
                  const violation = totals.umrpViolations.find(
                    (v) => v.productId === line.product.id,
                  );
                  const listCents = lineListCents(line);
                  const lineDisc = resolveLineDiscount(line);
                  const lineTotal = lineNetCents(line);
                  const unitNow = line.quantity > 0 ? Math.round(lineTotal / line.quantity) : 0;
                  const lineSaved = listCents - lineTotal;
                  const changePct =
                    listCents > 0 ? Math.round((Math.abs(lineSaved) / listCents) * 100) : 0;
                  const priceChanged = line.unitPriceCents !== line.product.priceCents;
                  return (
                  <li key={line.product.id} className="px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{line.product.name}</p>
                        <p className="text-xs text-zinc-400">
                          List {formatMoney(line.product.priceCents)} ea
                          {(priceChanged || lineDisc > 0) && (
                            <>
                              {" · "}
                              {/* Only ever surface a saving — a line priced above
                                  list shows nothing about being over list. */}
                              {lineSaved > 0 && (
                                <span className="text-green-600">
                                  now {formatMoney(unitNow)} ea · save {formatMoney(lineSaved)} (
                                  {changePct}%)
                                </span>
                              )}
                              {priceChanged && (
                                <button
                                  type="button"
                                  onClick={() => resetLinePrice(line.product.id)}
                                  className="ml-1 text-indigo-600 hover:underline"
                                >
                                  reset
                                </button>
                              )}
                            </>
                          )}
                        </p>
                      </div>
                      <button
                        onClick={() => setQty(line.product.id, 0)}
                        className="btn-ghost px-1.5 py-0.5 text-xs text-red-500"
                        aria-label="Remove"
                      >
                        ✕
                      </button>
                    </div>

                    <div className="mt-2 flex items-center gap-1.5">
                      <button
                        onClick={() => setQty(line.product.id, line.quantity - 1)}
                        className="btn-secondary h-7 w-7 shrink-0 !px-0"
                      >
                        −
                      </button>
                      <input
                        className="input h-7 w-9 shrink-0 px-1 text-center"
                        value={line.quantity}
                        onChange={(e) => {
                          const n = parseInt(e.target.value.replace(/\D/g, ""), 10);
                          setQty(line.product.id, Number.isFinite(n) ? n : 0);
                        }}
                      />
                      <button
                        onClick={() => setQty(line.product.id, line.quantity + 1)}
                        className="btn-secondary h-7 w-7 shrink-0 !px-0"
                      >
                        +
                      </button>

                      <div className="ml-1 flex shrink-0 overflow-hidden rounded-md border border-zinc-300 text-xs">
                        <button
                          type="button"
                          onClick={() => setLineDiscMode(line.product.id, "AMOUNT")}
                          className={`px-1.5 py-1 ${line.discMode === "AMOUNT" ? "bg-indigo-600 text-white" : "text-zinc-500"}`}
                        >
                          $
                        </button>
                        <button
                          type="button"
                          onClick={() => setLineDiscMode(line.product.id, "PERCENT")}
                          className={`px-1.5 py-1 ${line.discMode === "PERCENT" ? "bg-indigo-600 text-white" : "text-zinc-500"}`}
                        >
                          %
                        </button>
                      </div>
                      {line.discMode === "PERCENT" ? (
                        <PercentInput
                          value={line.discPercent}
                          onValueChange={(n) => setLineDiscPercent(line.product.id, n)}
                          onCommit={() => snapLineToUmrp(line.product.id)}
                          className="input h-7 w-14 shrink-0 px-2 text-right text-xs"
                          aria-label="Discount percent"
                        />
                      ) : (
                        <MoneyInput
                          cents={lineDisc}
                          onCentsChange={(c) => setLineDiscAmount(line.product.id, c)}
                          onCommit={() => snapLineToUmrp(line.product.id)}
                          className="input h-7 w-20 shrink-0 px-2 text-right text-xs"
                        />
                      )}

                      <MoneyInput
                        cents={lineTotal}
                        onCentsChange={(c) => setLineTotal(line.product.id, c)}
                        onCommit={() => snapLineToUmrp(line.product.id)}
                        className="input h-7 w-24 ml-auto shrink-0 px-2 text-right text-sm font-semibold"
                      />
                    </div>
                    {violation && (
                      <p className="mt-2 whitespace-pre-line rounded bg-red-50 px-2 py-1.5 text-xs text-red-700">
                        {`Below minimum price — reduce the discount:\n\n${violation.name}: min ${formatMoney(
                          violation.minEachCents,
                        )} each (now ${formatMoney(violation.eachCents)})`}
                      </p>
                    )}
                    {(line.product.costCents ?? 0) <= 0 && (
                      <p className="mt-2 rounded bg-red-50 px-2 py-1.5 text-xs text-red-700">
                        No cost set — enter a cost for this product before it can be sold.
                      </p>
                    )}
                    {tracksSerials(line.product.category?.name) && (
                      <input
                        className="input mt-1.5 h-7 w-full text-xs"
                        placeholder="Serial # (optional)"
                        value={line.serialNumber ?? ""}
                        onChange={(e) => setLineSerial(line.product.id, e.target.value)}
                      />
                    )}
                  </li>
                  );
                })}
              </ul>
            )}
          </div>

          {homeJurisdiction && (
            <div className="space-y-2 border-t border-zinc-100 px-4 py-3 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium text-zinc-700">Delivery &amp; tax</span>
                <span className="text-xs text-zinc-400">
                  {activeJurisdiction
                    ? `${jurisdictionLabel(activeJurisdiction)} (${formatBps(jurisdictionRateBps(activeJurisdiction))})`
                    : ""}
                </span>
              </div>
              <div className="flex gap-1 rounded-md bg-zinc-100 p-1 text-xs">
                <button
                  type="button"
                  onClick={() => setDeliveryMethod("PICKUP")}
                  className={`flex-1 rounded px-2 py-1 font-medium ${
                    deliveryMethod === "PICKUP" ? "bg-white shadow-sm" : "text-zinc-500"
                  }`}
                >
                  Pickup
                </button>
                <button
                  type="button"
                  onClick={() => setDeliveryMethod("DELIVERY")}
                  className={`flex-1 rounded px-2 py-1 font-medium ${
                    deliveryMethod === "DELIVERY" ? "bg-white shadow-sm" : "text-zinc-500"
                  }`}
                >
                  Deliver to Customer
                </button>
              </div>
              {deliveryMethod === "DELIVERY" && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] text-zinc-400">
                      Tax is charged for the state delivered to. Saved to the customer on checkout.
                    </span>
                    {(custStreet.trim() || custCity.trim() || custZip.trim()) && (
                      <button
                        type="button"
                        onClick={() =>
                          applyDeliveryAddress(
                            custStreet,
                            custCity,
                            resolveState(custState, custStateOther),
                            custZip,
                          )
                        }
                        className="text-[11px] text-indigo-600 underline"
                      >
                        Use customer&apos;s address
                      </button>
                    )}
                  </div>
                  <AddressFields
                    street={deliveryStreet}
                    city={deliveryCity}
                    state={deliveryState}
                    stateOther={deliveryStateOther}
                    zip={deliveryZip}
                    onStreet={setDeliveryStreet}
                    onCity={setDeliveryCity}
                    onState={setDeliveryState}
                    onStateOther={setDeliveryStateOther}
                    onZip={setDeliveryZip}
                  />
                </div>
              )}
              <button
                type="button"
                onClick={() => setTaxOverrideOpen((o) => !o)}
                className="text-xs text-indigo-600 underline"
              >
                {taxOverrideCode
                  ? `Manually set to ${jurisdictionLabel(taxOverrideCode)} — change`
                  : "Override tax jurisdiction"}
              </button>
              {taxOverrideOpen && (
                <div className="space-y-1.5 rounded-md bg-amber-50 p-2">
                  <div className="flex gap-1">
                    {(["KY", "TN"] as const).map((code) => (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setTaxOverrideCode(code)}
                        className={`flex-1 rounded px-2 py-1 text-xs font-medium ${
                          taxOverrideCode === code
                            ? "bg-amber-600 text-white"
                            : "bg-white text-zinc-600"
                        }`}
                      >
                        {jurisdictionLabel(code)}
                      </button>
                    ))}
                    {taxOverrideCode && (
                      <button
                        type="button"
                        onClick={() => {
                          setTaxOverrideCode("");
                          setTaxOverrideReason("");
                        }}
                        className="rounded px-2 py-1 text-xs text-zinc-500 underline"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                  <input
                    className="input h-7 w-full text-xs"
                    placeholder="Reason (required)"
                    value={taxOverrideReason}
                    onChange={(e) => setTaxOverrideReason(e.target.value)}
                  />
                  <p className="text-[10px] text-zinc-400">
                    Logged with your name, the time, and this reason.
                  </p>
                </div>
              )}
            </div>
          )}

          {isWebsiteStore && (
            <div className="space-y-2 border-t border-zinc-100 px-4 py-3 text-sm">
              <span className="font-medium text-zinc-700">Match the website order</span>
              <p className="text-[11px] text-zinc-500">
                Optional — paste the order number/id the website already assigned (letters and all),
                and/or set the date it actually happened (useful when this is entered days or weeks
                later). Leave either blank to skip it.
              </p>
              <div className="flex gap-2">
                <div className="flex-1">
                  <label className="label">Website order #</label>
                  <input
                    className="input h-8"
                    placeholder="e.g. WEB-30412"
                    value={manualWebsiteOrderNumber}
                    onChange={(e) => setManualWebsiteOrderNumber(e.target.value)}
                  />
                </div>
                <div className="flex-1">
                  <label className="label">Invoice date</label>
                  <input
                    type="date"
                    className="input h-8"
                    value={manualSaleDate}
                    onChange={(e) => setManualSaleDate(e.target.value)}
                  />
                </div>
              </div>
            </div>
          )}

          <div className="space-y-2 border-t border-zinc-100 px-4 py-3 text-sm">
            <button
              type="button"
              onClick={() => {
                if (!manualTaxOpen) setManualTaxState(resolveState(custState, custStateOther));
                setManualTaxOpen((v) => !v);
              }}
              className="flex w-full items-center justify-between text-left"
            >
              <span className="font-medium text-zinc-700">Tax collected for another state</span>
              <span className="text-xs text-indigo-600 underline">
                {manualTaxOpen ? "Cancel" : "Enter manually"}
              </span>
            </button>
            {manualTaxOpen && (
              <div className="space-y-1.5 rounded-md bg-amber-50 p-2">
                <p className="text-[11px] text-zinc-500">
                  For a website order already taxed elsewhere — enter the state and the exact tax
                  collected; it replaces the calculated tax on this sale and is broken out by state
                  under Reports → Tax by state.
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

          <div className="space-y-2 border-t border-zinc-100 px-4 py-3 text-sm">
            <Row label="Subtotal (list)" value={formatMoney(totals.subtotal)} />
            {/* Show a discount line only when there's an actual discount — never
                flag a ticket priced above list. */}
            {totals.discount > 0 && (
              <Row label="Discount" value={`− ${formatMoney(totals.discount)}`} />
            )}
            <Row
              label={`Tax${
                taxExemptActive
                  ? " (exempt)"
                  : baseTaxRateBps != null
                    ? ` (${formatBps(baseTaxRateBps)})`
                    : ""
              }`}
              value={formatMoney(totals.tax)}
            />
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">Shipping</span>
              <MoneyInput
                cents={shippingCents}
                onCentsChange={setShippingCents}
                className="input h-8 w-24 px-2 text-right"
              />
            </div>
            <div className="flex items-center justify-between border-t border-zinc-100 pt-2 text-base font-bold">
              <span>Total</span>
              <span>{formatMoney(totals.total)}</span>
            </div>
            {totals.savedCents > 0 && (
              <div className="flex items-center justify-between rounded bg-green-50 px-2 py-1.5 font-medium text-green-700">
                <span>You saved</span>
                <span>
                  {formatMoney(totals.savedCents)} ({Math.round(totals.savedPct)}% off)
                </span>
              </div>
            )}
            {error && <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

            {totals.umrpViolations.length > 0 && (
              <p className="text-xs text-red-700">
                One or more items are below their minimum price — see the flagged lines above.
                {umrpOverride
                  ? " Admin override is on — you can still complete this sale."
                  : " To override, choose an admin or your store manager as Salesperson and enter their password."}
              </p>
            )}

            {totals.noCostItems.length > 0 && (
              <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">
                No cost set for {totals.noCostItems.map((i) => i.name).join(", ")}. You can still
                save a quote, but it can&apos;t be charged or turned into an invoice until a cost
                is entered on the product.
              </p>
            )}

            <div className="mt-1 flex gap-2">
              <button
                onClick={holdSale}
                disabled={cart.length === 0 || holding}
                className="btn-secondary flex-1"
              >
                {holding ? "Holding…" : "Hold sale"}
              </button>
              <button
                onClick={saveQuote}
                disabled={
                  cart.length === 0 ||
                  savingQuote ||
                  (!umrpOverride && totals.umrpViolations.length > 0) ||
                  locationNeeded ||
                  (isAdmin && !sellStoreId)
                }
                className="btn-secondary flex-1"
                title="Save this cart as a quote for the customer to approve later"
              >
                {savingQuote ? "Saving…" : "Save as quote"}
              </button>
            </div>
            {isAdmin && !sellStoreId && cart.length > 0 && (
              <p className="text-xs text-amber-700">Choose a store to sell from (top of the ticket).</p>
            )}
            {locationNeeded && cart.length > 0 && (
              <p className="text-xs text-amber-700">
                Pick which of {selectedCustomer!.name}&apos;s locations this is for (above the cart).
              </p>
            )}
            {invoiceCustomer && cart.length > 0 && (
              <p className="text-xs text-zinc-500">
                {selectedCustomer!.name} is on {selectedCustomer!.paymentTerms} terms — this saves
                as an unpaid invoice{invoiceDueLabel ? `, due ${invoiceDueLabel}` : ""}. Record the
                payment from the invoice when the money comes in.
              </p>
            )}
            {customerMissing && cart.length > 0 && (
              <p className="text-xs font-medium text-amber-700">
                Enter the customer&apos;s information above before completing this sale.
              </p>
            )}
            <button
              onClick={() => setPayOpen(true)}
              disabled={
                cart.length === 0 ||
                (!umrpOverride && totals.umrpViolations.length > 0) ||
                totals.noCostItems.length > 0 ||
                locationNeeded ||
                customerMissing ||
                (isAdmin && !sellStoreId)
              }
              className="btn-primary w-full py-3 text-base"
            >
              {invoiceCustomer
                ? `Invoice / deposit — ${formatMoney(totals.total)}`
                : `Charge ${formatMoney(totals.total)}`}
            </button>
          </div>
        </div>
      </section>

      {/* Mobile only (the cart sits beside the catalog at lg+, so there's
         nothing to scroll past there). Keeps the current sale one tap away
         while browsing/adding items, instead of scrolling past the catalog. */}
      {cart.length > 0 && (
        <button
          type="button"
          onClick={() =>
            document.getElementById("current-sale")?.scrollIntoView({ behavior: "smooth", block: "start" })
          }
          className="fixed inset-x-3 bottom-3 z-30 flex items-center justify-between rounded-lg bg-zinc-900 px-4 py-3 text-sm font-medium text-white shadow-lg lg:hidden"
        >
          <span>
            {cart.reduce((n, l) => n + l.quantity, 0)} item{cart.reduce((n, l) => n + l.quantity, 0) === 1 ? "" : "s"}
            {" — "}
            {formatMoney(totals.total)}
          </span>
          <span className="flex items-center gap-1 text-zinc-300">
            View sale
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 2.5 9.5 7 4 11.5" />
            </svg>
          </span>
        </button>
      )}

      {heldOpen && (
        <HeldSalesModal
          held={held}
          onRecall={recallHeld}
          onDiscard={discardHeld}
          onClose={() => setHeldOpen(false)}
        />
      )}

      {payOpen && (
        <PaymentModal
          total={totals.total}
          canDeposit={!!custId || custName.trim().length > 0}
          creditCents={selectedCustomer?.storeCreditCents ?? 0}
          readers={isAdmin ? readers.filter((r) => r.storeId === sellStoreId) : readers}
          readerTestMode={readerTestMode}
          startOnStripeCard={isWebsiteStore}
          chargeDescription={`Sale at ${(isAdmin ? sellStore?.name : null) ?? company?.name ?? "Chef and Beyond"}`}
          onValidate={validateSale}
          onClose={() => setPayOpen(false)}
          onConfirm={completeSale}
          onDeposit={takeDeposit}
          onSplit={completeSaleSplit}
          onSaveInvoice={invoiceCustomer ? saveInvoice : undefined}
          error={error}
        />
      )}

      {receipt && (
        <ReceiptModal
          sale={receipt}
          company={company}
          onClose={() => setReceipt(null)}
          closeLabel="New sale"
        />
      )}

      {pwTarget && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4"
          onClick={() => setPwTarget(null)}
        >
          <form
            className="card w-full max-w-sm space-y-3 p-5"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => {
              e.preventDefault();
              submitOverridePassword();
            }}
          >
            <h2 className="text-lg font-semibold">Enter {pwTarget.name}&rsquo;s password</h2>
            <p className="text-xs text-zinc-500">
              Needed to use admin rights (like selling below a minimum price) on this sale.
            </p>
            <div className="relative">
              <input
                type={pwShow ? "text" : "password"}
                name="override-password"
                autoComplete="off"
                autoFocus
                className="input pr-16"
                value={pwValue}
                onChange={(e) => setPwValue(e.target.value)}
                aria-label="Password"
              />
              <button
                type="button"
                onClick={() => setPwShow((v) => !v)}
                className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-indigo-600"
              >
                {pwShow ? "Hide" : "Show"}
              </button>
            </div>
            {pwError && <p className="rounded bg-red-50 px-3 py-2 text-xs text-red-700">{pwError}</p>}
            <div className="flex gap-2">
              <button type="button" onClick={() => setPwTarget(null)} className="btn-secondary flex-1">
                Cancel
              </button>
              <button type="submit" disabled={pwBusy || !pwValue} className="btn-primary flex-1">
                {pwBusy ? "Checking…" : "Unlock"}
              </button>
            </div>
          </form>
        </div>
      )}

      {scanOpen && <ScannerModal onScan={resolveScan} onClose={() => setScanOpen(false)} />}

      {quickAddOpen && (
        <QuickAddProductModal
          initialName={query.trim()}
          categories={categories}
          isAdmin={isAdmin}
          onClose={() => setQuickAddOpen(false)}
          onCreated={(product) => {
            addToCart(product);
            setQuery("");
            loadCatalog();
            if (allProducts) loadAllProducts();
          }}
        />
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-zinc-500">{label}</span>
      <span>{value}</span>
    </div>
  );
}

function ShiftWidget({
  shift,
  stats,
  onChanged,
}: {
  shift: Shift | null;
  stats: ShiftStats | null;
  onChanged: () => void;
}) {
  const [countCents, setCountCents] = useState(0);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function close() {
    if (!shift) return;
    setBusy(true);
    setErr(null);
    try {
      await api(`/api/shifts/${shift.id}`, {
        method: "PATCH",
        body: JSON.stringify({ closingCountCents: countCents }),
      });
      onChanged();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  }

  if (!shift) return null;

  return (
    <div className="card p-3 text-sm">
      <div className="mb-2 flex items-center justify-between">
        <p className="font-medium text-green-700">Till open</p>
        <span className="text-xs text-zinc-400">
          since {new Date(shift.openedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </span>
      </div>
      {stats && (
        <dl className="grid grid-cols-3 gap-2 text-center text-xs">
          <div>
            <dt className="text-zinc-400">Sales</dt>
            <dd className="font-semibold">{stats.saleCount}</dd>
          </div>
          <div>
            <dt className="text-zinc-400">Taken</dt>
            <dd className="font-semibold">{formatMoney(stats.totalCents)}</dd>
          </div>
          <div>
            <dt className="text-zinc-400">Drawer</dt>
            <dd className="font-semibold">{formatMoney(stats.expectedDrawerCents)}</dd>
          </div>
        </dl>
      )}
      <div className="mt-2 flex items-center gap-2">
        <MoneyInput
          cents={countCents}
          onCentsChange={setCountCents}
          className="input h-8"
          placeholder="Counted cash"
        />
        <button onClick={close} disabled={busy} className="btn-secondary h-8 whitespace-nowrap">
          Close till
        </button>
      </div>
      {err && <p className="mt-1 text-xs text-red-600">{err}</p>}
    </div>
  );
}

function PaymentModal({
  total,
  canDeposit,
  creditCents,
  readers = [],
  readerTestMode = false,
  chargeDescription = "Chef and Beyond POS sale",
  startOnStripeCard = false,
  onValidate,
  onClose,
  onConfirm,
  onDeposit,
  onSplit,
  onSaveInvoice,
  error,
}: {
  total: number;
  canDeposit: boolean;
  creditCents?: number;
  readers?: ReaderOption[];
  readerTestMode?: boolean;
  chargeDescription?: string;
  startOnStripeCard?: boolean;
  onValidate?: (extra: Record<string, unknown>) => Promise<void>;
  onClose: () => void;
  onConfirm: (
    method: string,
    tenderedCents: number,
    checkNumber?: string,
    stripePaymentIntentId?: string,
    note?: string,
  ) => Promise<void>;
  onDeposit: (
    method: string,
    depositCents: number,
    tenderedCents: number,
    checkNumber?: string,
    stripePaymentIntentId?: string,
    note?: string,
  ) => Promise<void>;
  onSplit: (
    payments: {
      method: string;
      amountCents: number;
      tenderedCents: number;
      checkNumber?: string;
      stripePaymentIntentId?: string;
    }[],
  ) => Promise<void>;
  onSaveInvoice?: () => Promise<void>;
  error: string | null;
}) {
  const credit = creditCents ?? 0;
  // The register takes Card (the default), Cash and Check — plus Store credit
  // when the customer has some. Methods added for bills (Zelle, …) aren't
  // register tenders.
  const methods: string[] = ["CARD", "CASH", "CHECK", ...(credit > 0 ? ["CREDIT"] : [])];
  const methodLabel = (code: string) =>
    code === "CASH"
      ? "Cash"
      : code === "CARD"
        ? "Card"
        : code === "CHECK"
          ? "Check"
          : code === "CREDIT"
            ? "Store credit"
            : code;
  const [tab, setTab] = useState<string>("CARD");
  const [checkNo, setCheckNo] = useState("");
  const [mode, setMode] = useState<"FULL" | "DEPOSIT">("FULL");
  const [deposit, setDeposit] = useState(total);
  const [tendered, setTendered] = useState(total);
  // How much store credit to apply — defaults to whatever it can cover, editable
  // down for a partial redemption.
  const [creditApply, setCreditApply] = useState(Math.min(credit, total));
  // How the rest of a store-credit split is collected.
  const [restTab, setRestTab] = useState<"CASH" | "CARD">("CARD");
  const [restTendered, setRestTendered] = useState(0);
  const [busy, setBusy] = useState(false);
  // Card-reader flow: the approved charge, and a "record by hand" escape hatch
  // for a card run on the old standalone terminal.
  const [cardPaid, setCardPaid] = useState<CardPaid | null>(null);
  const [manualCard, setManualCard] = useState(startOnStripeCard);
  // A charge already collected elsewhere (the website's own checkout) — no
  // card is run here at all, just the receipt/reference pasted in for the
  // record. Only offered on the plain Card tab.
  const [websiteCharged, setWebsiteCharged] = useState(false);
  const [websiteRef, setWebsiteRef] = useState("");

  const collectNow = mode === "DEPOSIT" ? deposit : total;
  const quick = [collectNow, 2000, 5000, 10000, 20000, 50000];
  const change = Math.max(0, tendered - collectNow);
  const depositValid = deposit >= 1 && deposit <= total;
  // Amount of store credit that will actually be applied on submit.
  const creditNow = Math.min(creditApply, credit, total);
  const creditRemaining = Math.max(0, total - creditNow);

  // The part of this payment that goes on a card, and whether a paired reader
  // collects it (vs. the cashier recording a card run elsewhere by hand).
  const cardAmount = tab === "CREDIT" ? creditRemaining : collectNow;
  const cardTab = tab === "CARD" || (tab === "CREDIT" && restTab === "CARD" && creditRemaining > 0);
  const useReader = cardTab && readers.length > 0 && !manualCard;
  // Website store: the Card tab opens on typing a card into Stripe, not the reader.
  const stripeEntry = cardTab && startOnStripeCard && manualCard && manualCardAvailable();
  // A real Stripe charge (reader or typed-card) is pending — don't let the
  // cashier complete the sale until it's actually gone through.
  const cardAlreadyCharged = tab === "CARD" && websiteCharged;
  const cardVerificationPending =
    cardTab &&
    !cardPaid &&
    !cardAlreadyCharged &&
    (useReader || stripeEntry || (readers.length === 0 && manualCardAvailable()));
  async function go(intentOverride?: string) {
    // The reader flow passes the intent straight in (state isn't updated yet).
    const intentId = intentOverride ?? cardPaid?.paymentIntentId;
    setBusy(true);
    try {
      if (tab === "CREDIT") {
        // Store credit + (if it doesn't cover the order) another tender for the
        // rest — all in one completed transaction.
        const payments: {
          method: string;
          amountCents: number;
          tenderedCents: number;
          stripePaymentIntentId?: string;
        }[] = [{ method: "CREDIT", amountCents: creditNow, tenderedCents: creditNow }];
        if (creditRemaining > 0) {
          payments.push({
            method: restTab,
            amountCents: creditRemaining,
            tenderedCents: restTab === "CASH" ? Math.max(restTendered, creditRemaining) : creditRemaining,
            ...(restTab === "CARD" && intentId ? { stripePaymentIntentId: intentId } : {}),
          });
        }
        await onSplit(payments);
      } else if (mode === "DEPOSIT") {
        await onDeposit(
          tab,
          deposit,
          tab === "CASH" ? tendered : deposit,
          tab === "CHECK" ? checkNo.trim() : undefined,
          tab === "CARD" && !cardAlreadyCharged ? intentId : undefined,
          cardAlreadyCharged ? websiteRef.trim() : undefined,
        );
      } else {
        await onConfirm(
          tab,
          tab === "CASH" ? tendered : total,
          tab === "CHECK" ? checkNo.trim() : undefined,
          tab === "CARD" && !cardAlreadyCharged ? intentId : undefined,
          cardAlreadyCharged ? websiteRef.trim() : undefined,
        );
      }
    } finally {
      setBusy(false);
    }
  }

  // The same payments, without the intent — what the dry-run validates before
  // the reader is charged.
  function validationExtra(): Record<string, unknown> {
    if (tab === "CREDIT") {
      const payments = [{ method: "CREDIT", amountCents: creditNow, tenderedCents: creditNow }];
      if (creditRemaining > 0) payments.push({ method: "CARD", amountCents: creditRemaining, tenderedCents: creditRemaining });
      return { payments };
    }
    if (mode === "DEPOSIT") return { depositCents: deposit, depositMethod: "CARD", tenderedCents: deposit };
    return { paymentMethod: "CARD", tenderedCents: total };
  }

  // Card approved on the reader → the sale completes on its own.
  function cardApproved(card: CardPaid) {
    setCardPaid(card);
    void go(card.paymentIntentId);
  }

  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md">
        <h3 className="mb-1 text-lg font-semibold">Take payment</h3>
        <p className="mb-3 text-sm text-zinc-500">
          Order total <span className="font-semibold text-zinc-900">{formatMoney(total)}</span>
        </p>

        {canDeposit && tab !== "CREDIT" && (
          <div className="mb-4 flex gap-1 rounded-md bg-zinc-100 p-1 text-sm">
            {(["FULL", "DEPOSIT"] as const).map((m) => (
              <button
                key={m}
                disabled={!!cardPaid}
                onClick={() => setMode(m)}
                className={`flex-1 rounded px-3 py-1.5 font-medium ${
                  mode === m ? "bg-white shadow-sm" : "text-zinc-500"
                }`}
              >
                {m === "FULL" ? "Pay in full" : "Take a deposit"}
              </button>
            ))}
          </div>
        )}

        {mode === "DEPOSIT" && tab !== "CREDIT" && (
          <div className="mb-4 space-y-1">
            <label className="label">Deposit amount</label>
            <MoneyInput cents={deposit} onCentsChange={setDeposit} autoFocus />
            <p className="text-xs text-zinc-500">
              Balance billed as an invoice:{" "}
              <span className="font-medium">{formatMoney(Math.max(0, total - deposit))}</span>
            </p>
          </div>
        )}

        <div className="mb-4 flex gap-1 rounded-md bg-zinc-100 p-1">
          {methods.map((m) => (
            <button
              key={m}
              disabled={!!cardPaid}
              onClick={() => setTab(m)}
              className={`flex-1 rounded px-3 py-1.5 text-sm font-medium ${
                tab === m ? "bg-white shadow-sm" : "text-zinc-500"
              }`}
            >
              {methodLabel(m)}
            </button>
          ))}
        </div>

        {tab === "CASH" ? (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-2">
              {quick.map((c, i) => (
                <button key={i} onClick={() => setTendered(c)} className="btn-secondary">
                  {i === 0 ? "Exact" : formatMoney(c)}
                </button>
              ))}
            </div>
            <div>
              <label className="label">Cash received</label>
              <MoneyInput cents={tendered} onCentsChange={setTendered} />
            </div>
            <div className="flex items-center justify-between rounded-md bg-zinc-50 px-3 py-2 text-sm">
              <span className="text-zinc-500">Change due</span>
              <span className="text-lg font-bold">{formatMoney(change)}</span>
            </div>
          </div>
        ) : tab === "CREDIT" ? (
          <div className="space-y-3">
            <div className="flex items-center justify-between rounded-md bg-zinc-50 px-3 py-2 text-sm">
              <span className="text-zinc-500">Store credit available</span>
              <span className="font-semibold">{formatMoney(credit)}</span>
            </div>
            <div>
              <label className="label">Apply from store credit</label>
              <div className="flex gap-2">
                <MoneyInput cents={creditApply} onCentsChange={setCreditApply} />
                <button
                  type="button"
                  onClick={() => setCreditApply(Math.min(credit, total))}
                  className="btn-secondary shrink-0 text-xs"
                >
                  Max
                </button>
              </div>
            </div>
            {creditRemaining > 0 && (
              <div className="rounded-md border border-zinc-200 p-3">
                <p className="mb-2 text-sm">
                  Remaining balance{" "}
                  <span className="font-semibold">{formatMoney(creditRemaining)}</span> — pay it now
                  with:
                </p>
                <div className="mb-2 flex gap-1 rounded-md bg-zinc-100 p-1 text-sm">
                  {(["CASH", "CARD"] as const).map((m) => (
                    <button
                      key={m}
                      onClick={() => setRestTab(m)}
                      className={`flex-1 rounded px-3 py-1 font-medium ${
                        restTab === m ? "bg-white shadow-sm" : "text-zinc-500"
                      }`}
                    >
                      {m === "CASH" ? "Cash" : "Card"}
                    </button>
                  ))}
                </div>
                {restTab === "CASH" ? (
                  <div className="space-y-2">
                    <MoneyInput
                      cents={restTendered}
                      onCentsChange={setRestTendered}
                      placeholder={(creditRemaining / 100).toFixed(2)}
                    />
                    <div className="flex justify-between text-xs text-zinc-500">
                      <span>Change due</span>
                      <span className="font-semibold">
                        {formatMoney(Math.max(0, restTendered - creditRemaining))}
                      </span>
                    </div>
                  </div>
                ) : useReader ? (
                  <CardReaderPanel
                    amountCents={cardAmount}
                    readers={readers}
                    testMode={readerTestMode}
                    description={chargeDescription}
                    beforeCharge={onValidate ? () => onValidate(validationExtra()) : undefined}
                    onPaid={cardApproved}
                    paid={cardPaid}
                  />
                ) : manualCardAvailable() ? (
                  <ManualCardPanel
                    amountCents={cardAmount}
                    beforeCharge={onValidate ? () => onValidate(validationExtra()) : undefined}
                    onPaid={cardApproved}
                    paid={cardPaid}
                  />
                ) : (
                  <p className="text-xs text-zinc-500">Run the card, then confirm below.</p>
                )}
                <button
                  type="button"
                  onClick={() => onDeposit("CREDIT", creditNow, creditNow)}
                  className="btn-ghost mt-2 w-full text-[11px]"
                >
                  or bill the {formatMoney(creditRemaining)} balance as an invoice
                </button>
              </div>
            )}
          </div>
        ) : tab === "CHECK" ? (
          <div className="space-y-1">
            <label className="label">Check number</label>
            <input
              className="input"
              value={checkNo}
              onChange={(e) => setCheckNo(e.target.value)}
              placeholder="e.g. 1042"
              autoFocus
              inputMode="numeric"
            />
            <p className="text-xs text-zinc-500">
              Record the customer&apos;s check number, then confirm.
            </p>
          </div>
        ) : tab === "CARD" ? (
          <div>
            {websiteCharged ? (
              <div className="space-y-1">
                <label className="label">Reference / receipt details</label>
                <textarea
                  className="input min-h-[90px]"
                  value={websiteRef}
                  onChange={(e) => setWebsiteRef(e.target.value)}
                  placeholder="Paste the card details from the website's payment receipt (last 4, transaction id, name on card, etc.)"
                  autoFocus
                />
                <p className="text-xs text-zinc-500">
                  No card is charged here — this just records that the customer already paid by
                  card on the website.
                </p>
              </div>
            ) : useReader ? (
              <CardReaderPanel
                amountCents={cardAmount}
                readers={readers}
                testMode={readerTestMode}
                description={chargeDescription}
                beforeCharge={onValidate ? () => onValidate(validationExtra()) : undefined}
                onPaid={cardApproved}
                paid={cardPaid}
              />
            ) : readers.length > 0 && !stripeEntry ? (
              <p className="rounded-md bg-zinc-50 px-3 py-6 text-center text-sm text-zinc-500">
                Run the card on your terminal, then confirm below.
              </p>
            ) : manualCardAvailable() ? (
              <ManualCardPanel
                amountCents={cardAmount}
                beforeCharge={onValidate ? () => onValidate(validationExtra()) : undefined}
                onPaid={cardApproved}
                paid={cardPaid}
              />
            ) : (
              <p className="rounded-md bg-zinc-50 px-3 py-6 text-center text-sm text-zinc-500">
                Run the card on your terminal, then confirm below.
              </p>
            )}
            {!cardPaid && !websiteCharged && readers.length > 0 && (
              <button type="button" onClick={() => setManualCard((v) => !v)} className="btn-ghost mt-1 w-full text-[11px]">
                {useReader ? "Card was run on another terminal — record it by hand" : "Use the card reader instead"}
              </button>
            )}
            {!cardPaid && (
              <button
                type="button"
                onClick={() => setWebsiteCharged((v) => !v)}
                className="btn-ghost mt-1 w-full text-[11px]"
              >
                {websiteCharged
                  ? "Actually, charge a card here instead"
                  : "Already charged on the website — just record it"}
              </button>
            )}
          </div>
        ) : (
          <p className="rounded-md bg-zinc-50 px-3 py-6 text-center text-sm text-zinc-500">
            {`Record the ${methodLabel(tab)} payment, then confirm below.`}
          </p>
        )}

        {error && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}

        <div className="mt-5 flex gap-2">
          <button onClick={onClose} className="btn-secondary flex-1">
            Cancel
          </button>
          <button
            onClick={() => go()}
            disabled={
              busy ||
              cardVerificationPending ||
              (tab === "CREDIT" &&
                (creditNow < 1 ||
                  (creditRemaining > 0 && restTab === "CASH" && restTendered < creditRemaining))) ||
              (tab !== "CREDIT" && mode === "DEPOSIT" && !depositValid) ||
              (tab === "CASH" && tendered < collectNow) ||
              (tab === "CHECK" && !checkNo.trim()) ||
              (cardAlreadyCharged && !websiteRef.trim())
            }
            className="btn-primary flex-1"
          >
            {busy
              ? "Processing…"
              : tab === "CREDIT"
                ? creditRemaining > 0
                  ? `Complete sale — ${formatMoney(total)}`
                  : `Pay ${formatMoney(creditNow)} with credit`
                : mode === "DEPOSIT"
                  ? `Take deposit ${formatMoney(deposit)}`
                  : "Complete sale"}
          </button>
        </div>

        {onSaveInvoice && (
          <button
            onClick={async () => {
              setBusy(true);
              try {
                await onSaveInvoice();
              } finally {
                setBusy(false);
              }
            }}
            disabled={busy}
            className="btn-ghost mt-2 w-full text-xs"
          >
            Save as invoice — bill later, no payment now
          </button>
        )}
      </div>
    </Overlay>
  );
}

function HeldSalesModal({
  held,
  onRecall,
  onDiscard,
  onClose,
}: {
  held: HeldSaleSummary[];
  onRecall: (id: string) => void;
  onDiscard: (id: string) => void;
  onClose: () => void;
}) {
  return (
    <Overlay onClose={onClose}>
      <div className="w-full max-w-md">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-lg font-semibold">Held sales</h3>
          <button onClick={onClose} className="btn-ghost px-2 py-1 text-sm">
            ✕
          </button>
        </div>
        {held.length === 0 ? (
          <p className="py-6 text-center text-sm text-zinc-500">No held sales.</p>
        ) : (
          <ul className="space-y-2">
            {held.map((h) => (
              <li key={h.id} className="rounded-md border border-zinc-200 p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate font-medium">
                      {h.label || h.customerName || "Untitled sale"}
                    </p>
                    <p className="text-xs text-zinc-500">
                      {h.itemCount} item{h.itemCount === 1 ? "" : "s"} ·{" "}
                      {formatMoney(h.approxTotalCents)}
                    </p>
                    <p className="text-xs text-zinc-400">
                      {h.salespersonName ?? h.createdByName} ·{" "}
                      {new Date(h.createdAt).toLocaleString([], {
                        month: "short",
                        day: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col gap-1">
                    <button onClick={() => onRecall(h.id)} className="btn-primary h-8 text-xs">
                      Recall
                    </button>
                    <button
                      onClick={() => onDiscard(h.id)}
                      className="btn-ghost h-8 text-xs text-red-500"
                    >
                      Discard
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Overlay>
  );
}

function Overlay({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <div
      className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="card max-h-[90vh] w-full max-w-md overflow-y-auto p-4 sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
