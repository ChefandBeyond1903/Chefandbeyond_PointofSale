"use client";

import { modelFromSku } from "@/lib/modelNumber";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { api, ApiError } from "@/lib/client";
import { formatMoney } from "@/lib/money";
import { MoneyInput } from "@/components/MoneyInput";
import { BillAdjustments, type BillAdjustmentValues } from "@/components/BillAdjustments";
import { earlyPayDiscountCents } from "@/lib/billFees";
import { Badge } from "@/components/Badge";
import { QuickAddProductModal } from "@/components/QuickAddProductModal";
import { NewVendorModal } from "@/components/NewVendorModal";
import { SendPurchaseOrderModal } from "@/components/SendPurchaseOrderModal";
import { PaidStamp } from "@/components/PaidStamp";
import { usePaymentMethods } from "@/components/PaymentMethodPicker";
import { methodLabel } from "@/lib/payments";
import { formatPhone } from "@/lib/phone";
import { PO_TERMS, dueDateFromTerms } from "@/lib/terms";
import type {
  Category,
  Customer,
  Product,
  PurchaseOrder,
  PurchaseOrderStatus,
  Store,
  Vendor,
} from "@/lib/types";

const STATUSES: PurchaseOrderStatus[] = ["OPEN", "CLOSED", "SENT", "RECEIVED", "CANCELLED"];

// Every PO is mailed from Chef and Beyond, so the mailing address is fixed.
const COMPANY_MAILING_ADDRESS =
  "Chef and Beyond\n1010 Foster Ave.\nNashville, TN 37210\nPhone: 615-891-7110";

type ItemRow = {
  key: string;
  productId: string | null;
  productService: string;
  sku: string;
  description: string;
  quantity: number;
  rateCents: number;
  customerProject: string;
  klass: string;
};

type ProductLite = {
  id: string;
  name: string;
  sku: string;
  modelNumber?: string;
  costCents: number;
  description: string | null;
  vendor: string;
};

const modelOf = (p: ProductLite) => p.modelNumber || modelFromSku(p.sku);

const uid = () =>
  typeof crypto !== "undefined" && crypto.randomUUID ? crypto.randomUUID() : String(Math.random());

// Keeps an in-progress new PO across an accidental sign-out (the idle timer,
// a dropped session) — nothing entered is lost logging back in. One slot per
// browser, keyed to the signed-in user so a different person on the same
// device doesn't inherit it. Only for a brand-new PO, never while editing an
// existing one (that's server state, not something to silently overwrite).
const DRAFT_KEY = "cbpos.poDraft";

type PoDraft = {
  userId: string;
  vendor: string;
  status: PurchaseOrderStatus;
  poNumber: string;
  email: string;
  ccBcc: string;
  showCcBcc: boolean;
  mailingAddress: string;
  shipTo: string;
  shippingAddress: string;
  poDate: string;
  dueDate: string;
  terms: string;
  shipVia: string;
  storeName: string;
  permitNumber: string;
  messageToVendor: string;
  memo: string;
  adj: BillAdjustmentValues;
  taxCents: number;
  taxState?: string;
  itemLines: ItemRow[];
};

const NO_ADJ: BillAdjustmentValues = {
  shippingCents: 0,
  minOrderFeeCents: 0,
  dropShipFeeCents: 0,
  processingFeeBps: 0,
  processingFeeCents: 0,
  earlyPayDiscountBps: 0,
  vendorCreditCents: 0,
};

const blankItem = (): ItemRow => ({
  key: uid(),
  productId: null,
  productService: "",
  sku: "",
  description: "",
  quantity: 0,
  rateCents: 0,
  customerProject: "",
  klass: "",
});

function todayISO() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function defaultPoNumber() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `CB-${mm}${dd}${String(d.getFullYear()).slice(-2)}`;
}

function toDateInput(iso: string | null | undefined) {
  if (!iso) return "";
  return iso.slice(0, 10);
}

function move<T>(arr: T[], from: number, to: number): T[] {
  const next = arr.slice();
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}

export function PurchaseOrderForm({
  id,
  readOnly = false,
  role,
  userId,
  userName,
  storeId,
}: {
  id?: string;
  readOnly?: boolean;
  role?: "CASHIER" | "MANAGER" | "ADMIN";
  userId?: string;
  userName?: string;
  /** The signed-in user's own store — a new PO ships there by default. */
  storeId?: string;
}) {
  const router = useRouter();
  const isEdit = !!id;
  const isAdmin = role === "ADMIN";
  // Cashiers can raise a PO but don't manage the vendor directory (matches the
  // Vendors page's own canManage rule).
  const canAddVendor = role === "ADMIN" || role === "MANAGER";

  const [vendors, setVendors] = useState<Vendor[]>([]);
  const [products, setProducts] = useState<ProductLite[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  // The item row that opened "Add new product" (null = closed).
  const [quickAddRowKey, setQuickAddRowKey] = useState<string | null>(null);
  const [newVendorOpen, setNewVendorOpen] = useState(false);
  const [loggedExpenses, setLoggedExpenses] = useState<
    { id: string; category: string; amountCents: number }[]
  >([]);
  const [loading, setLoading] = useState(isEdit);
  const [saving, setSaving] = useState(false);
  // The saved PO whose email is being previewed before sending.
  const [previewPo, setPreviewPo] = useState<{ id: string; poNumber: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // ---- form state ----
  const [vendor, setVendor] = useState("");
  const [status, setStatus] = useState<PurchaseOrderStatus>("OPEN");
  const [createdByName, setCreatedByName] = useState(userName ?? "");
  const [poNumber, setPoNumber] = useState(defaultPoNumber());
  const [poNumberConflict, setPoNumberConflict] = useState<{ poNumber: string; vendor: string } | null>(
    null,
  );
  const [email, setEmail] = useState("");
  const [ccBcc, setCcBcc] = useState("");
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [mailingAddress, setMailingAddress] = useState(COMPANY_MAILING_ADDRESS);
  const [shipTo, setShipTo] = useState("");
  const [shipToLocationId, setShipToLocationId] = useState("");
  const [shippingAddress, setShippingAddress] = useState("");
  const [poDate, setPoDate] = useState(todayISO());
  const [dueDate, setDueDate] = useState("");
  const [terms, setTerms] = useState("");
  const [shipVia, setShipVia] = useState("");
  const [storeName, setStoreName] = useState("");
  const [permitNumber, setPermitNumber] = useState("");
  const [messageToVendor, setMessageToVendor] = useState("");
  const [memo, setMemo] = useState("");
  // Shipping / fees / early-pay discount / vendor credit — the same fields as a
  // vendor bill; they carry onto the first bill made from this PO.
  const [adj, setAdj] = useState<BillAdjustmentValues>(NO_ADJ);
  const [taxCents, setTaxCents] = useState(0);
  const [taxState, setTaxState] = useState("");
  const [itemLines, setItemLines] = useState<ItemRow[]>([blankItem(), blankItem()]);
  const [draftRestored, setDraftRestored] = useState(false);

  const [itemOpen, setItemOpen] = useState(true);
  // Related records, one click apart: the invoice this PO was raised from
  // (if any), and any vendor bill(s) created from receiving it.
  const [sourceSale, setSourceSale] = useState<PurchaseOrder["sale"]>(null);
  const [bills, setBills] = useState<NonNullable<PurchaseOrder["bills"]>>([]);
  const [paymentMethods] = usePaymentMethods();

  const prevVendorRef = useRef<Vendor | null>(null);

  // PAID once every bill against this PO has been paid. Show how (and when)
  // — usually just one bill, but a few payment methods if it was split.
  const paidBills = bills.filter((b) => b.status === "PAID");
  const fullyPaid = bills.length > 0 && paidBills.length === bills.length;
  const paidDetail = fullyPaid
    ? [...new Set(paidBills.map((b) => methodLabel(b.paymentMethod, paymentMethods)))].join(", ") +
      (paidBills.length === 1 && paidBills[0].paidAt
        ? ` · paid ${new Date(paidBills[0].paidAt).toLocaleDateString()}`
        : "")
    : "";

  const applyPo = useCallback((po: PurchaseOrder) => {
    setSourceSale(po.sale ?? null);
    setBills(po.bills ?? []);
    setVendor(po.vendor);
    setStatus(po.status);
    setPoNumber(po.poNumber);
    setCreatedByName(po.createdBy?.name ?? "");
    setEmail(po.email);
    setCcBcc(po.ccBcc);
    setShowCcBcc(!!po.ccBcc);
    setMailingAddress(po.mailingAddress || COMPANY_MAILING_ADDRESS);
    setShipTo(po.shipTo);
    setShippingAddress(po.shippingAddress);
    setPoDate(toDateInput(po.poDate) || todayISO());
    setDueDate(toDateInput(po.dueDate));
    setTerms(po.terms ?? "");
    setShipVia(po.shipVia);
    setStoreName(po.storeName);
    setPermitNumber(po.permitNumber);
    setMessageToVendor(po.messageToVendor);
    setMemo(po.memo);
    setAdj({
      shippingCents: po.shippingCents ?? 0,
      minOrderFeeCents: po.minOrderFeeCents ?? 0,
      dropShipFeeCents: po.dropShipFeeCents ?? 0,
      processingFeeBps: po.processingFeeBps ?? 0,
      processingFeeCents: po.processingFeeCents ?? 0,
      earlyPayDiscountBps: po.earlyPayDiscountBps ?? 0,
      vendorCreditCents: po.vendorCreditCents ?? 0,
    });
    setTaxCents(po.taxCents ?? 0);
    setTaxState(po.taxState ?? "");
    setLoggedExpenses(
      (po.expenses ?? []).map((e) => ({ id: e.id, category: e.category, amountCents: e.amountCents })),
    );
    setItemLines(
      (po.items ?? []).map((l) => ({
        key: uid(),
        productId: l.productId,
        productService: l.nameSnapshot,
        sku: l.skuSnapshot,
        description: l.description,
        quantity: l.quantity,
        rateCents: l.unitCostCents,
        customerProject: l.customerProject,
        klass: l.klass,
      })),
    );
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const [v, p, s, c, cat] = await Promise.all([
          api<{ vendors: Vendor[] }>("/api/vendors"),
          api<{ products: ProductLite[] }>("/api/products?take=5000"),
          api<{ stores: Store[] }>("/api/stores"),
          api<{ customers: Customer[] }>("/api/customers"),
          api<{ categories: Category[] }>("/api/categories"),
        ]);
        setVendors(v.vendors);
        setProducts(p.products);
        setStores(s.stores);
        // New PO: ship to the user's own store unless a draft / reorder already chose a place.
        const own = !isEdit && storeId ? s.stores.find((x) => x.id === storeId) : undefined;
        if (own) {
          setShipTo((cur) => cur || own.name);
          setShippingAddress((cur) => cur || own.address || "");
        }
        setCustomers(c.customers);
        setCategories(cat.categories);
        if (isEdit) {
          const res = await api<{ purchaseOrder: PurchaseOrder }>(`/api/purchase-orders/${id}`);
          applyPo(res.purchaseOrder);
        }
      } catch (err) {
        setError(err instanceof ApiError ? err.message : "Failed to load");
      } finally {
        setLoading(false);
      }
    })();
  }, [id, isEdit, applyPo, storeId]);

  // Restore an in-progress draft left from before a sign-out/reload — once,
  // on mount, before the save effect below starts overwriting it. Only for a
  // brand-new PO; editing an existing one always reflects the server copy.
  const draftHydrated = useRef(false);
  useEffect(() => {
    if (isEdit || draftHydrated.current) return;
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw) as Partial<PoDraft>;
        if (d.userId !== userId) {
          localStorage.removeItem(DRAFT_KEY);
        } else {
          setDraftRestored(true);
          if (d.vendor !== undefined) setVendor(d.vendor);
          if (d.status !== undefined) setStatus(d.status);
          if (d.poNumber !== undefined) setPoNumber(d.poNumber);
          if (d.email !== undefined) setEmail(d.email);
          if (d.ccBcc !== undefined) setCcBcc(d.ccBcc);
          if (d.showCcBcc !== undefined) setShowCcBcc(d.showCcBcc);
          if (d.mailingAddress !== undefined) setMailingAddress(d.mailingAddress);
          if (d.shipTo !== undefined) setShipTo(d.shipTo);
          if (d.shippingAddress !== undefined) setShippingAddress(d.shippingAddress);
          if (d.poDate !== undefined) setPoDate(d.poDate);
          if (d.dueDate !== undefined) setDueDate(d.dueDate);
          if (d.terms !== undefined) setTerms(d.terms);
          if (d.shipVia !== undefined) setShipVia(d.shipVia);
          if (d.storeName !== undefined) setStoreName(d.storeName);
          if (d.permitNumber !== undefined) setPermitNumber(d.permitNumber);
          if (d.messageToVendor !== undefined) setMessageToVendor(d.messageToVendor);
          if (d.memo !== undefined) setMemo(d.memo);
          if (d.adj) setAdj({ ...NO_ADJ, ...d.adj });
          if (d.taxCents !== undefined) setTaxCents(d.taxCents);
          if (d.taxState !== undefined) setTaxState(d.taxState);
          if (Array.isArray(d.itemLines) && d.itemLines.length > 0) setItemLines(d.itemLines);
        }
      }
    } catch {
      /* ignore malformed/unavailable storage */
    }
    draftHydrated.current = true;
  }, [isEdit, userId]);

  // Save the draft on every change; drop it once there's nothing worth
  // keeping (a fresh/empty form). Only while creating a new PO.
  useEffect(() => {
    if (isEdit || !draftHydrated.current) return;
    try {
      const hasContent =
        vendor.trim() !== "" || itemLines.some((l) => l.productService || l.description || l.quantity);
      if (!hasContent) {
        localStorage.removeItem(DRAFT_KEY);
        return;
      }
      const draft: PoDraft = {
        userId: userId ?? "",
        vendor,
        status,
        poNumber,
        email,
        ccBcc,
        showCcBcc,
        mailingAddress,
        shipTo,
        shippingAddress,
        poDate,
        dueDate,
        terms,
        shipVia,
        storeName,
        permitNumber,
        messageToVendor,
        memo,
        adj,
        taxCents,
        taxState,
        itemLines,
      };
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {
      /* storage full or unavailable — non-fatal */
    }
  }, [
    isEdit,
    userId,
    vendor,
    status,
    poNumber,
    email,
    ccBcc,
    showCcBcc,
    mailingAddress,
    shipTo,
    shippingAddress,
    poDate,
    dueDate,
    terms,
    shipVia,
    storeName,
    permitNumber,
    messageToVendor,
    memo,
    adj,
    taxCents,
    taxState,
    itemLines,
  ]);

  // Warn as soon as a typed PO number collides with an existing one, instead
  // of only finding out after Save — debounced so it doesn't fire on every
  // keystroke.
  useEffect(() => {
    const trimmed = poNumber.trim();
    const t = setTimeout(() => {
      if (!trimmed) {
        setPoNumberConflict(null);
        return;
      }
      const qs = new URLSearchParams({ number: trimmed });
      if (id) qs.set("excludeId", id);
      api<{ conflict: { poNumber: string; vendor: string } | null }>(
        `/api/purchase-orders/check-number?${qs.toString()}`,
      )
        .then((r) => setPoNumberConflict(r.conflict))
        .catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [poNumber, id]);

  // Vendor selection auto-fills the email. The mailing address is always
  // Chef and Beyond's, so it is left untouched here.
  function onVendorChange(name: string) {
    setVendor(name);
    const match = vendors.find((v) => v.name === name);
    const prev = prevVendorRef.current;
    if (match && (!email || (prev && email === prev.email))) setEmail(match.email);
    prevVendorRef.current = match ?? null;
  }

  // Free-typed text in the Product/Service box: match an exact product name if
  // there is one, otherwise keep the typed text as a plain line.
  function onProductPick(rowKey: string, name: string) {
    const t = name.trim().toLowerCase();
    const match = products.find(
      (p) => modelOf(p).toLowerCase() === t || p.sku.toLowerCase() === t || p.name.toLowerCase() === t,
    );
    setItemLines((rows) =>
      rows.map((r) =>
        r.key !== rowKey
          ? r
          : {
              ...r,
              productService: name,
              productId: match?.id ?? null,
              sku: match ? match.sku : r.sku,
              description: match ? match.name : r.description,
              rateCents: match ? match.costCents : r.rateCents,
              quantity: r.quantity || (match ? 1 : 0),
            },
      ),
    );
  }

  // A product chosen from the search dropdown (by name or model number / SKU).
  function onProductSelect(rowKey: string, p: ProductLite) {
    setItemLines((rows) =>
      rows.map((r) =>
        r.key !== rowKey
          ? r
          : {
              ...r,
              productService: modelOf(p),
              productId: p.id,
              sku: p.sku,
              description: p.name,
              rateCents: p.costCents,
              quantity: r.quantity || 1,
            },
      ),
    );
  }

  const itemTotal = useMemo(
    () => itemLines.reduce((s, l) => s + Math.round(l.quantity * l.rateCents), 0),
    [itemLines],
  );
  const loggedExpensesTotal = useMemo(
    () => loggedExpenses.reduce((s, e) => s + e.amountCents, 0),
    [loggedExpenses],
  );
  const discountCents = earlyPayDiscountCents(itemTotal, adj.earlyPayDiscountBps, adj.vendorCreditCents);
  const feesTotal = adj.shippingCents + adj.minOrderFeeCents + adj.dropShipFeeCents + adj.processingFeeCents;
  const grandTotal =
    itemTotal + feesTotal + taxCents + loggedExpensesTotal - discountCents - adj.vendorCreditCents;

  // Net terms set the due date from the PO date; Custom leaves it to be typed.
  function applyTerms(t: string, date: string) {
    const [y, m, day] = (date || todayISO()).split("-").map(Number);
    const d = dueDateFromTerms(new Date(y, m - 1, day), t);
    if (d) {
      setDueDate(
        `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`,
      );
    }
  }

  // Business name, contact, phone, then address — one per line — so the PO
  // tells the vendor/carrier exactly who to ask for, not just a bare address.
  function buildShipToBlock(opts: {
    business?: string;
    contact?: string;
    phone?: string;
    address?: string;
  }): string {
    const business = opts.business?.trim() ?? "";
    const contact = opts.contact?.trim() ?? "";
    const lines: string[] = [];
    if (business) lines.push(business);
    // Skip a redundant second line when there's no separate business name.
    if (contact && contact !== business) lines.push(contact);
    if (opts.phone?.trim()) lines.push(formatPhone(opts.phone));
    if (opts.address?.trim()) lines.push(opts.address.trim());
    return lines.join("\n");
  }

  // Pick a store or customer for "Ship to". A store just fills its address; a
  // customer fills the full business/contact/phone/address block (still
  // editable) — and if they have specific ship-to locations on file, the
  // location picker below lets you narrow to one of those instead.
  function onShipToPick(name: string) {
    setShipTo(name);
    setShipToLocationId("");
    const store = stores.find((s) => s.name === name);
    if (store) {
      if (store.address) setShippingAddress(store.address);
      return;
    }
    const customer = customers.find((c) => c.name === name);
    if (customer) {
      setShippingAddress(
        buildShipToBlock({
          business: customer.company || customer.name,
          contact: customer.name,
          phone: customer.phone,
          address: customer.address,
        }),
      );
    }
  }

  function onShipToLocationPick(locId: string) {
    setShipToLocationId(locId);
    const customer = customers.find((c) => c.name === shipTo);
    if (!customer) return;
    const loc = customer.locations?.find((l) => l.id === locId);
    if (!loc) {
      setShippingAddress(
        buildShipToBlock({
          business: customer.company || customer.name,
          contact: customer.name,
          phone: customer.phone,
          address: customer.address,
        }),
      );
      return;
    }
    setShippingAddress(
      buildShipToBlock({
        business: loc.label || customer.company || customer.name,
        contact: loc.contact || customer.name,
        phone: loc.phone || customer.phone,
        address: loc.address || customer.address,
      }),
    );
  }

  // Free-freight minimum for the chosen vendor. Ordering below it warns only.
  const selectedVendor = useMemo(
    () => vendors.find((v) => v.name.trim().toLowerCase() === vendor.trim().toLowerCase()) ?? null,
    [vendors, vendor],
  );
  const freightMinCents = selectedVendor?.freightMinimumCents ?? 0;
  const freightShortfallCents =
    freightMinCents > 0 && grandTotal < freightMinCents ? freightMinCents - grandTotal : 0;

  function buildPayload(overrideStatus?: PurchaseOrderStatus) {
    return {
      vendor: vendor.trim(),
      status: overrideStatus ?? status,
      poNumber: poNumber.trim() || undefined,
      email,
      ccBcc: showCcBcc ? ccBcc : "",
      mailingAddress,
      shipTo,
      shippingAddress,
      poDate: poDate || undefined,
      dueDate: dueDate || null,
      terms,
      shipVia,
      storeName,
      permitNumber,
      messageToVendor,
      memo,
      shippingCents: adj.shippingCents,
      dropShipFeeCents: adj.dropShipFeeCents,
      minOrderFeeCents: adj.minOrderFeeCents,
      processingFeeBps: adj.processingFeeBps,
      processingFeeCents: adj.processingFeeCents,
      earlyPayDiscountBps: adj.earlyPayDiscountBps,
      vendorCreditCents: adj.vendorCreditCents,
      taxCents,
      taxState,
      // These header fields and the category-line section were removed from the
      // form; send empties so a save clears any legacy values.
      messageToCustomer: "",
      poRef: "",
      salesRep: "",
      mobileNumber: "",
      tags: [],
      categoryLines: [],
      itemLines: itemLines
        .filter((l) => l.productService || l.description || l.quantity || l.rateCents)
        .map((l) => ({
          productId: l.productId,
          productService: l.productService,
          sku: l.sku,
          description: l.description,
          quantity: l.quantity,
          rateCents: l.rateCents,
          customerProject: l.customerProject,
          klass: l.klass,
        })),
    };
  }

  async function save(send: boolean) {
    if (!vendor.trim()) {
      setError("Choose a vendor.");
      return;
    }
    if (poNumberConflict) {
      setError(`PO number "${poNumber.trim()}" is already in use — pick a different number.`);
      return;
    }
    if (
      freightShortfallCents > 0 &&
      !confirm(
        `This order is ${formatMoney(freightShortfallCents)} below ${selectedVendor?.name ?? "this vendor"}'s ` +
          `free-freight minimum of ${formatMoney(freightMinCents)}. Freight charges may apply.\n\n` +
          `Save the purchase order anyway?`,
      )
    ) {
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // "Preview and send" saves as-is; the PO only becomes SENT once the email actually goes out.
      const payload = buildPayload(undefined);
      let saved: { id: string; poNumber: string };
      if (isEdit) {
        const r = await api<{ purchaseOrder: { id: string; poNumber: string } }>(`/api/purchase-orders/${id}`, {
          method: "PATCH",
          body: JSON.stringify(payload),
        });
        saved = r.purchaseOrder;
      } else {
        const r = await api<{ purchaseOrder: { id: string; poNumber: string } }>("/api/purchase-orders", {
          method: "POST",
          body: JSON.stringify(payload),
        });
        saved = r.purchaseOrder;
        try {
          localStorage.removeItem(DRAFT_KEY);
        } catch {
          /* ignore */
        }
      }
      if (send) {
        setPreviewPo(saved);
        setSaving(false);
        return;
      }
      router.push("/purchase-orders");
      router.refresh();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not save");
      setSaving(false);
    }
  }

  function clearForm() {
    if (!confirm("Clear the form?")) return;
    if (isEdit) {
      setLoading(true);
      api<{ purchaseOrder: PurchaseOrder }>(`/api/purchase-orders/${id}`)
        .then((r) => applyPo(r.purchaseOrder))
        .catch(() => {})
        .finally(() => setLoading(false));
      return;
    }
    setVendor("");
    setStatus("OPEN");
    setPoNumber(defaultPoNumber());
    setEmail("");
    setCcBcc("");
    setMailingAddress(COMPANY_MAILING_ADDRESS);
    setShipTo("");
    setShippingAddress("");
    setPoDate(todayISO());
    setDueDate("");
    setShipVia("");
    setStoreName("");
    setPermitNumber("");
    setMessageToVendor("");
    setMemo("");
    setAdj(NO_ADJ);
    setTaxCents(0);
    setTaxState("");
    setItemLines([blankItem(), blankItem()]);
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch {
      /* ignore */
    }
  }

  if (loading) {
    return <p className="p-6 text-sm text-zinc-500">Loading…</p>;
  }

  return (
    <div className="w-full flex-1 p-4 pb-24">
      <div className="mb-1 flex items-center gap-3">
        <h1 className="text-xl font-semibold">
          {isEdit ? `Purchase order ${poNumber}` : "New purchase order"}
        </h1>
        {fullyPaid && <PaidStamp detail={paidDetail} />}
        {readOnly && (
          <span className="rounded-full bg-zinc-100 px-2.5 py-1 text-xs text-zinc-500">
            View only
          </span>
        )}
      </div>

      {draftRestored && !isEdit && (
        <p className="mb-3 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">
          Restored your unsaved purchase order from before — nothing was lost.{" "}
          <button
            type="button"
            onClick={() => {
              setDraftRestored(false);
              clearForm();
            }}
            className="font-medium underline"
          >
            Discard it and start over
          </button>
          .
        </p>
      )}

      {/* Related records, one click apart. */}
      {(sourceSale || bills.length > 0) && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-zinc-500">
          {sourceSale && (
            <span>
              Raised from{" "}
              <Link href={`/invoices?open=${sourceSale.id}`} className="text-indigo-600 hover:underline">
                invoice #{sourceSale.number}
              </Link>
            </span>
          )}
          {bills.length > 0 && (
            <span className="flex items-center gap-1.5">
              Bill{bills.length > 1 ? "s" : ""}:
              {bills.map((b) => (
                <Link
                  key={b.id}
                  href={`/bills?open=${b.id}`}
                  className="text-indigo-600 hover:underline"
                >
                  {b.billNumber || formatMoney(b.subtotalCents)}
                </Link>
              ))}
            </span>
          )}
        </div>
      )}

      {error && (
        <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}

      <fieldset disabled={readOnly} className="contents">
      {/* fieldset[disabled] makes the whole PO read-only for cashiers */}

      {/* ============ HEADER ============ */}
      <section className="card mb-4 p-4">
        <div className="grid gap-4 md:grid-cols-[2fr_1fr] md:items-start">
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="label">Vendor *</label>
                <select
                  className="input"
                  value={vendor}
                  onChange={(e) => {
                    if (e.target.value === "__add__") {
                      setNewVendorOpen(true);
                      return;
                    }
                    onVendorChange(e.target.value);
                  }}
                >
                  <option value="">Choose a vendor…</option>
                  {vendor && !vendors.some((v) => v.name === vendor) && (
                    <option value={vendor}>{vendor}</option>
                  )}
                  {vendors.map((v) => (
                    <option key={v.id} value={v.name}>
                      {v.name}
                    </option>
                  ))}
                  {canAddVendor && <option value="__add__">＋ Add new vendor…</option>}
                </select>
              </div>
              <div>
                <label className="label">Email</label>
                <input
                  className="input"
                  placeholder="Email (Separate emails with a comma)"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setShowCcBcc((v) => !v)}
                  className="mt-1 text-xs text-indigo-600"
                >
                  {showCcBcc ? "Hide Cc/Bcc" : "Cc/Bcc"}
                </button>
              </div>
            </div>

            {showCcBcc && (
              <div>
                <label className="label">Cc / Bcc</label>
                <input
                  className="input"
                  placeholder="Cc/Bcc (comma separated)"
                  value={ccBcc}
                  onChange={(e) => setCcBcc(e.target.value)}
                />
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <label className="label mb-0 shrink-0 whitespace-nowrap">Purchase Order status</label>
              <select
                className="input h-8 w-auto min-w-40"
                value={status}
                onChange={(e) => setStatus(e.target.value as PurchaseOrderStatus)}
              >
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="text-right">
            <p className="text-xs uppercase tracking-wide text-zinc-400">Amount</p>
            <p className="text-3xl font-bold">{formatMoney(grandTotal)}</p>
          </div>
        </div>

        {freightShortfallCents > 0 && (
          <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <span className="font-medium">{formatMoney(freightShortfallCents)} under</span>{" "}
            {selectedVendor?.name}&rsquo;s free-freight minimum of{" "}
            {formatMoney(freightMinCents)}. Freight charges may apply — you can still save this
            order.
          </div>
        )}

        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          <div>
            <label className="label">Mailing address</label>
            <textarea
              className="input"
              rows={4}
              value={mailingAddress}
              onChange={(e) => setMailingAddress(e.target.value)}
            />
            <p className="mt-0.5 text-[11px] text-zinc-400">
              Defaults to Chef and Beyond&apos;s address on every PO.
            </p>
          </div>
          <div>
            <label className="label">Ship to</label>
            <select
              className="input mb-2"
              value={shipTo}
              onChange={(e) => onShipToPick(e.target.value)}
            >
              <option value="">Select a store or customer…</option>
              {shipTo &&
                !stores.some((s) => s.name === shipTo) &&
                !customers.some((c) => c.name === shipTo) && (
                  <option value={shipTo}>{shipTo}</option>
                )}
              {stores.length > 0 && (
                <optgroup label="Stores">
                  {stores.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {customers.length > 0 && (
                <optgroup label="Customers">
                  {customers.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {!!customers.find((c) => c.name === shipTo)?.locations?.length && (
              <select
                className="input mb-2"
                value={shipToLocationId}
                onChange={(e) => onShipToLocationPick(e.target.value)}
                aria-label="Ship-to location"
              >
                <option value="">Use {shipTo}&apos;s main address…</option>
                {customers
                  .find((c) => c.name === shipTo)
                  ?.locations?.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.label}
                    </option>
                  ))}
              </select>
            )}
            <textarea
              className="input"
              rows={4}
              placeholder="Business name, contact, phone, address"
              value={shippingAddress}
              onChange={(e) => setShippingAddress(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label">Purchase Order date</label>
              <input
                type="date"
                className="input"
                value={poDate}
                onChange={(e) => {
                  setPoDate(e.target.value);
                  applyTerms(terms, e.target.value);
                }}
              />
            </div>
            <div>
              <label className="label">Terms</label>
              <select
                className="input"
                value={terms}
                onChange={(e) => {
                  setTerms(e.target.value);
                  applyTerms(e.target.value, poDate);
                }}
              >
                <option value="">— None —</option>
                {PO_TERMS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">Due date</label>
              <input
                type="date"
                className="input"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Ship Via</label>
              <input className="input" value={shipVia} onChange={(e) => setShipVia(e.target.value)} />
            </div>
            <div>
              <label className="label">PO no.</label>
              <input
                className={`input ${poNumberConflict ? "border-red-400" : ""}`}
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
                onBlur={() => {
                  const t = poNumber.trim();
                  if (t) setPoNumber(`CB-${t.replace(/^cb[-\s]*/i, "")}`);
                }}
              />
              {poNumberConflict && (
                <p className="mt-0.5 text-[11px] text-red-600">
                  Already used by a PO for {poNumberConflict.vendor || "another vendor"} — pick a
                  different number.
                </p>
              )}
            </div>
            {createdByName && (
              <div>
                <label className="label">Created by</label>
                <input className="input bg-zinc-50" value={createdByName} readOnly />
              </div>
            )}
            <div>
              <label className="label">Store</label>
              <input
                className="input"
                value={storeName}
                onChange={(e) => setStoreName(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Permit no.</label>
              <input
                className="input"
                value={permitNumber}
                onChange={(e) => setPermitNumber(e.target.value)}
              />
            </div>
          </div>
        </div>
      </section>

      {/* ============ ITEM DETAILS ============ */}
      <LineSection
        title="Item details"
        open={itemOpen}
        onToggle={() => setItemOpen((v) => !v)}
        onAdd={() => setItemLines((r) => [...r, blankItem()])}
        onClear={() => setItemLines([])}
        footer={
          <div className="ml-auto w-full max-w-xs space-y-1.5 border-t border-zinc-200 pt-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-zinc-500">Items</span>
              <span>{formatMoney(itemTotal)}</span>
            </div>
            {(
              [
                ["Shipping cost", adj.shippingCents],
                ["Minimum order fee", adj.minOrderFeeCents],
                ["Drop ship fee", adj.dropShipFeeCents],
                ["Processing fee", adj.processingFeeCents],
              ] as [string, number][]
            )
              .filter(([, c]) => c > 0)
              .map(([label, c]) => (
                <div key={label} className="flex items-center justify-between">
                  <span className="text-zinc-500">{label}</span>
                  <span>{formatMoney(c)}</span>
                </div>
              ))}
            {taxCents > 0 && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-500">Tax{taxState ? ` (${taxState})` : ""}</span>
              <MoneyInput
                cents={taxCents}
                onCentsChange={setTaxCents}
                className="input h-8 w-28 text-right"
              />
            </div>
            )}
            {loggedExpensesTotal > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Other cost</span>
                <span>{formatMoney(loggedExpensesTotal)}</span>
              </div>
            )}
            {discountCents > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Early-pay discount</span>
                <span>-{formatMoney(discountCents)}</span>
              </div>
            )}
            {adj.vendorCreditCents > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-zinc-500">Vendor credit</span>
                <span>-{formatMoney(adj.vendorCreditCents)}</span>
              </div>
            )}
            <div className="flex items-center justify-between border-t border-zinc-200 pt-1.5 font-semibold">
              <span>Total</span>
              <span>{formatMoney(grandTotal)}</span>
            </div>
          </div>
        }
      >
        <datalist id="po-customer-list">
          {customers.map((c) => (
            <option key={c.id} value={c.name} />
          ))}
        </datalist>
        <table className="w-full min-w-[900px] text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-zinc-400">
            <tr>
              <th className="w-8 py-1.5"></th>
              <th className="w-8 py-1.5">#</th>
              <th className="w-44 py-1.5">Model #</th>
              <th className="py-1.5">Description</th>
              <th className="w-20 py-1.5 text-right">Qty</th>
              <th className="w-28 py-1.5 text-right">Rate</th>
              <th className="w-28 py-1.5 text-right">Amount</th>
              <th className="w-48 py-1.5">Customer/Project</th>
              <th className="w-16 py-1.5"></th>
            </tr>
          </thead>
          <tbody>
            {itemLines.map((row, i) => {
              const amount = Math.round(row.quantity * row.rateCents);
              return (
                <tr
                  key={row.key}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    const from = Number(e.dataTransfer.getData("text/plain"));
                    if (!Number.isNaN(from) && from !== i) setItemLines((r) => move(r, from, i));
                  }}
                  className="border-t border-zinc-100"
                >
                  <td
                    className="cursor-grab py-1 text-center text-zinc-300"
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", String(i))}
                    title="Drag to reorder"
                  >
                    ⠿
                  </td>
                  <td className="py-1 text-zinc-400">{i + 1}</td>
                  <td className="py-1 pr-2">
                    <ProductPicker
                      value={row.productService}
                      products={products}
                      onText={(t) => onProductPick(row.key, t)}
                      onSelect={(p) => onProductSelect(row.key, p)}
                      onAddNew={() => setQuickAddRowKey(row.key)}
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <input
                      className="input h-8"
                      value={row.description}
                      onChange={(e) =>
                        setItemLines((r) =>
                          r.map((x) => (x.key === row.key ? { ...x, description: e.target.value } : x)),
                        )
                      }
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <input
                      className="input h-8 text-right"
                      inputMode="numeric"
                      value={row.quantity || ""}
                      onChange={(e) =>
                        setItemLines((r) =>
                          r.map((x) =>
                            x.key === row.key
                              ? { ...x, quantity: parseInt(e.target.value.replace(/[^0-9]/g, ""), 10) || 0 }
                              : x,
                          ),
                        )
                      }
                    />
                  </td>
                  <td className="py-1 pr-2">
                    <MoneyInput
                      cents={row.rateCents}
                      onCentsChange={(c) =>
                        setItemLines((r) => r.map((x) => (x.key === row.key ? { ...x, rateCents: c } : x)))
                      }
                      className="input h-8 text-right"
                    />
                  </td>
                  <td className="py-1 pr-2 text-right font-medium">{formatMoney(amount)}</td>
                  <td className="py-1 pr-2">
                    <input
                      className="input h-8"
                      list="po-customer-list"
                      placeholder="Search customers…"
                      value={row.customerProject}
                      onChange={(e) =>
                        setItemLines((r) =>
                          r.map((x) => (x.key === row.key ? { ...x, customerProject: e.target.value } : x)),
                        )
                      }
                    />
                  </td>
                  <td className="py-1 text-right whitespace-nowrap">
                    <button
                      type="button"
                      title="Copy row"
                      onClick={() =>
                        setItemLines((r) => [...r.slice(0, i + 1), { ...row, key: uid() }, ...r.slice(i + 1)])
                      }
                      className="px-1 text-zinc-400 hover:text-zinc-700"
                    >
                      ⧉
                    </button>
                    <button
                      type="button"
                      title="Delete row"
                      onClick={() => setItemLines((r) => r.filter((x) => x.key !== row.key))}
                      className="px-1 text-zinc-400 hover:text-red-600"
                    >
                      🗑
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </LineSection>

      {/* ============ SHIPPING, FEES & CREDITS (same as a bill) ============ */}
      {!readOnly && (
        <section className="no-print card mt-4 p-4">
          <h3 className="mb-1 font-semibold">Shipping, fees &amp; credits</h3>
          <p className="text-xs text-zinc-400">
            What the vendor charges on top of the items. These carry onto the bill when you
            receive this order.
          </p>
          <BillAdjustments
            values={adj}
            onChange={setAdj}
            itemsCents={itemTotal}
            tax={{ state: taxState, cents: taxCents, onState: setTaxState, onCents: setTaxCents }}
          />
        </section>
      )}

      {/* ============ FOOTER ============ */}
      <section className="card mt-4 grid gap-4 p-4 md:grid-cols-3">
        <div>
          <label className="label">Your message to vendor</label>
          <textarea
            className="input"
            rows={4}
            value={messageToVendor}
            onChange={(e) => setMessageToVendor(e.target.value)}
          />
        </div>
        <div className="no-print">
          <label className="label">Memo</label>
          <textarea className="input" rows={4} value={memo} onChange={(e) => setMemo(e.target.value)} />
          <p className="mt-0.5 text-[11px] text-zinc-400">Internal only — not printed</p>
        </div>
        <div>
          <label className="label">Attachments</label>
          <div className="grid place-items-center rounded-md border border-dashed border-zinc-300 p-6 text-center text-xs text-zinc-400">
            File attachments aren&apos;t enabled yet.
            <br />
            Max file size: 20 MB
          </div>
        </div>
      </section>

      <p className="mt-3 text-center text-xs text-zinc-400">Privacy</p>
      </fieldset>

      {/* ============ ACTION BAR ============ */}
      {!readOnly && (
      <div className="no-print fixed inset-x-0 bottom-0 z-40 border-t border-zinc-200 bg-white/95 backdrop-blur">
        <div className="flex w-full flex-wrap items-center gap-2 px-4 py-2.5">
          <button onClick={() => router.push("/purchase-orders")} className="btn-secondary">
            Cancel
          </button>
          <button onClick={clearForm} className="btn-ghost">
            Clear
          </button>
          <div className="mx-2 flex items-center gap-4 text-sm text-zinc-500">
            <button onClick={() => window.print()} className="hover:text-zinc-800">
              Print
            </button>
            <span className="cursor-not-allowed text-zinc-300" title="Not available">
              Make recurring
            </span>
          </div>
          <span className="ml-auto mr-2 text-sm text-zinc-500">
            Total <span className="font-semibold text-zinc-900">{formatMoney(grandTotal)}</span>
          </span>
          <button onClick={() => save(false)} disabled={saving} className="btn-secondary">
            {saving ? "Saving…" : "Save"}
          </button>
          <button onClick={() => save(true)} disabled={saving} className="btn-primary">
            Preview and send
          </button>
        </div>
      </div>
      )}

      {previewPo && (
        <SendPurchaseOrderModal
          poId={previewPo.id}
          poNumber={previewPo.poNumber}
          onClose={(sent) => {
            const po = previewPo;
            setPreviewPo(null);
            if (sent) {
              router.push("/purchase-orders");
              router.refresh();
            } else if (!isEdit) {
              // The new PO is saved now — keep editing it, not creating another.
              router.replace(`/purchase-orders/${po.id}`);
            }
          }}
        />
      )}

      {quickAddRowKey &&
        (() => {
          const rowKey = quickAddRowKey;
          return (
            <QuickAddProductModal
              initialName={itemLines.find((r) => r.key === rowKey)?.productService ?? ""}
              categories={categories}
              isAdmin={isAdmin}
              onClose={() => setQuickAddRowKey(null)}
              onCreated={(product: Product) => {
                const lite: ProductLite = {
                  id: product.id,
                  name: product.name,
                  sku: product.sku,
                  costCents: product.costCents,
                  description: product.description ?? null,
                  vendor: product.vendor ?? "",
                };
                setProducts((cur) => [...cur, lite]);
                onProductSelect(rowKey, lite);
                setQuickAddRowKey(null);
              }}
            />
          );
        })()}

      {newVendorOpen && (
        <NewVendorModal
          initialName={vendor && !vendors.some((v) => v.name === vendor) ? vendor : ""}
          isAdmin={isAdmin}
          onClose={() => setNewVendorOpen(false)}
          onCreated={(created) => {
            setVendors((cur) => [...cur, created].sort((a, b) => a.name.localeCompare(b.name)));
            setVendor(created.name);
            if (!email || (prevVendorRef.current && email === prevVendorRef.current.email)) {
              setEmail(created.email);
            }
            prevVendorRef.current = created;
            setNewVendorOpen(false);
          }}
        />
      )}
    </div>
  );
}

function LineSection({
  title,
  open,
  onToggle,
  onAdd,
  onClear,
  footer,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  onAdd: () => void;
  onClear: () => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="card mb-4 p-4">
      <button
        type="button"
        onClick={onToggle}
        className="mb-2 flex w-full items-center gap-2 text-left font-semibold"
      >
        <span className="text-zinc-400">{open ? "▾" : "▸"}</span>
        {title}
      </button>
      {open && (
        <>
          <div className="overflow-x-auto">{children}</div>
          <div className="mt-2 flex gap-2">
            <button type="button" onClick={onAdd} className="btn-secondary h-8 text-xs">
              Add lines
            </button>
            <button type="button" onClick={onClear} className="btn-ghost h-8 text-xs">
              Clear all lines
            </button>
          </div>
          {footer}
        </>
      )}
    </section>
  );
}

/**
 * Product/Service cell: type a product name OR a model number (matched against
 * the SKU) and pick from the results. The dropdown is fixed-positioned so it is
 * not clipped by the line table's horizontal scroll container.
 */
function ProductPicker({
  value,
  products,
  onText,
  onSelect,
  onAddNew,
}: {
  value: string;
  products: ProductLite[];
  onText: (text: string) => void;
  onSelect: (p: ProductLite) => void;
  onAddNew?: () => void;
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
        const hay = `${p.name} ${p.sku} ${modelOf(p)}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 30);
  }, [products, value]);

  const exactMatch = products.some(
    (p) => p.name.toLowerCase() === value.trim().toLowerCase() || modelOf(p).toLowerCase() === value.trim().toLowerCase(),
  );
  const showAddNew = !!onAddNew && !!value.trim() && !exactMatch;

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
        placeholder="Model # or name"
        value={value}
        onChange={(e) => {
          onText(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
      />
      {open && rect && (matches.length > 0 || showAddNew) && (
        <div
          ref={boxRef}
          className="fixed z-50 max-h-64 overflow-auto rounded-md border border-zinc-200 bg-white text-sm shadow-lg"
          style={{ left: rect.left, top: rect.top, width: Math.max(rect.width, 340) }}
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
              <span className="font-medium">{modelOf(p)}</span>
              <span className="ml-2 text-xs text-zinc-400">{p.name}</span>
            </button>
          ))}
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
