"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { useLockBodyScroll } from "@/lib/phonePrint";
import { formatMoney, formatBps } from "@/lib/money";
import { formatCentral, formatDateOnly, todayInputValue } from "@/lib/date";
import { splitSerials, joinSerials, tracksSerials } from "@/lib/serials";
import { MoneyInput } from "@/components/MoneyInput";
import { CardReaderPanel, type ReaderOption, type CardPaid } from "@/components/CardReaderPanel";
import { ManualCardPanel, manualCardAvailable } from "@/components/ManualCardPanel";
import { ReceiptModal } from "@/components/ReceiptModal";
import { SendInvoiceEmailModal } from "@/components/SendInvoiceEmailModal";
import { TechSupportModal } from "@/components/TechSupportModal";
import { RefundReceiptModal } from "@/components/RefundReceiptModal";
import { DeliverySignature } from "@/components/DeliverySignature";
import { WebsiteAddModal } from "@/components/WebsiteAddModal";
import type { InvoiceDetail, PurchaseOrder, Sale, Vendor } from "@/lib/types";

type Person = { id: string; name: string };
type ProductLite = {
  id: string;
  name: string;
  sku: string;
  priceCents: number;
  umrpCents: number;
  category: { id: string; name: string } | null;
};
type EditLine = {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
  serialNumber: string;
};

const PO_STATUSES: PurchaseOrder["status"][] = ["OPEN", "SENT", "RECEIVED", "CANCELLED"];

type Pick = {
  name: string;
  sku: string;
  max: number;
  qty: number;
  checked: boolean;
  unitCostCents: number;
};

/**
 * Shows one invoice (a completed sale) and lets a manager raise a purchase
 * order per vendor, choosing which line items and quantities go on it.
 * `onChanged` fires whenever a PO is created / updated / deleted here.
 */
// The invoice date as the YYYY-MM-DD it shows in Central time (matches how it is displayed).
function invoiceDateInput(d: string | Date): string {
  return new Date(d).toLocaleDateString("en-CA", { timeZone: "America/Chicago" });
}

type OpenPoLite = {
  id: string;
  poNumber: string;
  vendor: string;
  status: string;
  subtotalCents: number;
  poDate: string;
  items: { quantity: number; receivedQuantity: number }[];
  _count: { items: number; bills: number };
};

export function InvoiceModal({
  saleId,
  onClose,
  onChanged,
  canManage = true,
  isAdmin = false,
}: {
  saleId: string;
  onClose: () => void;
  onChanged?: () => void;
  canManage?: boolean;
  isAdmin?: boolean;
}) {
  const [detail, setDetail] = useState<InvoiceDetail | null>(null);
  const [busyVendor, setBusyVendor] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pickerVendor, setPickerVendor] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  // An open PO for the same vendor already exists — ask before making a new one.
  const [mergeDialog, setMergeDialog] = useState<{
    vendor: string;
    items: { productId: string; quantity: number }[];
    pos: OpenPoLite[];
  } | null>(null);
  const [printing, setPrinting] = useState(false);
  const [emailing, setEmailing] = useState(false);
  const [reminding, setReminding] = useState(false);
  const [supporting, setSupporting] = useState(false);
  // vendor name -> free-freight minimum (cents); 0 / missing means none.
  const [freightMins, setFreightMins] = useState<Record<string, number>>({});

  // Custom payment methods (Zelle, …) added in Settings — plain tender.
  const [customMethods, setCustomMethods] = useState<{ code: string; label: string }[]>([]);
  useEffect(() => {
    api<{ methods: { code: string; label: string }[] }>("/api/payment-methods")
      .then((r) => setCustomMethods(r.methods))
      .catch(() => {});
  }, []);

  // Paired card readers (for taking the balance on a card at pickup).
  const [readers, setReaders] = useState<ReaderOption[]>([]);
  const [readerTestMode, setReaderTestMode] = useState(false);
  const [manualCard, setManualCard] = useState(false);
  useEffect(() => {
    api<{ readers: ReaderOption[]; testMode: boolean }>("/api/terminal/readers")
      .then((r) => {
        setReaders(r.readers);
        setReaderTestMode(r.testMode);
      })
      .catch(() => {});
  }, []);

  // Recording a payment (deposit / partial / final) against an open invoice.
  const [payMethod, setPayMethod] = useState<string>("CASH");
  const [payCheckNo, setPayCheckNo] = useState("");
  const [payDate, setPayDate] = useState(todayInputValue);
  const [payAmount, setPayAmount] = useState(0);
  const [payBusy, setPayBusy] = useState(false);
  // A charge already collected on the website — no card is run here, just
  // the receipt/reference pasted in for the record.
  const [payWebsiteCharged, setPayWebsiteCharged] = useState(false);
  const [payWebsiteRef, setPayWebsiteRef] = useState("");

  // Editing the invoice's note / bill-to details / salesperson / items (managers).
  useLockBodyScroll();
  const [editOpen, setEditOpen] = useState(false);
  const [editBusy, setEditBusy] = useState(false);
  const [salespeople, setSalespeople] = useState<Person[]>([]);
  const [stores, setStores] = useState<{ id: string; name: string }[]>([]);
  const [edit, setEdit] = useState({
    number: "",
    saleDate: "",
    storeId: "",
    customerCompanySnapshot: "",
    customerNameSnapshot: "",
    customerEmailSnapshot: "",
    customerPhoneSnapshot: "",
    customerAddressSnapshot: "",
    note: "",
    salespersonId: "",
    shippingCents: 0,
  });
  // Line-item editing: replace a product, change qty/price/serial. Only sent
  // back to the server if actually touched, so a plain note edit doesn't
  // re-trigger cost/UMRP validation or an inventory re-square for nothing.
  const [products, setProducts] = useState<ProductLite[]>([]);
  const [editItems, setEditItems] = useState<EditLine[]>([]);
  const [itemsTouched, setItemsTouched] = useState(false);
  const [itemMenuIdx, setItemMenuIdx] = useState<number | null>(null);
  const [webAddIdx, setWebAddIdx] = useState<number | null>(null);

  function openEdit(withBlank = false) {
    if (!detail) return;
    const s = detail.sale;
    setEdit({
      number: String(s.number ?? ""),
      saleDate: invoiceDateInput(s.createdAt),
      storeId: s.storeId ?? "",
      customerCompanySnapshot: s.customerCompanySnapshot ?? "",
      customerNameSnapshot: s.customerNameSnapshot ?? "",
      customerEmailSnapshot: s.customerEmailSnapshot ?? "",
      customerPhoneSnapshot: s.customerPhoneSnapshot ?? "",
      customerAddressSnapshot: s.customerAddressSnapshot ?? "",
      note: s.note ?? "",
      salespersonId: s.salesperson?.id ?? s.salespersonId ?? "",
      shippingCents: s.shippingCents ?? 0,
    });
    setEditItems(
      s.items.map((it) => ({
        productId: it.productId,
        name: it.nameSnapshot,
        sku: it.skuSnapshot,
        quantity: it.quantity,
        unitPriceCents: it.unitPriceCents,
        discountCents: it.discountCents,
        serialNumber: it.serialNumber ?? "",
      })),
    );
    if (withBlank) {
      setEditItems((cur) => [
        ...cur,
        { productId: "", name: "", sku: "", quantity: 1, unitPriceCents: 0, discountCents: 0, serialNumber: "" },
      ]);
      setItemsTouched(true);
      setItemMenuIdx(s.items.length);
    } else {
      setItemsTouched(false);
      setItemMenuIdx(null);
    }
    if (isAdmin && stores.length === 0) {
      api<{ stores: { id: string; name: string }[] }>("/api/stores")
        .then((r) => setStores(r.stores))
        .catch(() => {});
    }
    if (salespeople.length === 0) {
      api<{ people: Person[] }>("/api/salespeople")
        .then((r) => setSalespeople(r.people))
        .catch(() => {});
    }
    if (products.length === 0) {
      api<{ products: ProductLite[] }>("/api/products?take=5000")
        .then((r) => setProducts(r.products))
        .catch(() => {});
    }
    setEditOpen(true);
  }

  function itemMatches(text: string): ProductLite[] {
    const terms = text.trim().toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length) return [];
    return products
      .filter((p) => {
        const hay = `${p.name} ${p.sku}`.toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .slice(0, 30);
  }

  function updateItemText(idx: number, text: string) {
    setItemsTouched(true);
    setEditItems((cur) =>
      cur.map((l, i) => (i === idx ? { ...l, name: text, productId: "" } : l)),
    );
  }

  function replaceItemProduct(idx: number, p: ProductLite) {
    setItemsTouched(true);
    setEditItems((cur) =>
      cur.map((l, i) =>
        i === idx ? { ...l, productId: p.id, name: p.name, sku: p.sku, unitPriceCents: p.priceCents } : l,
      ),
    );
    setItemMenuIdx(null);
  }

  function setItemField<K extends "quantity" | "unitPriceCents" | "discountCents" | "serialNumber">(
    idx: number,
    field: K,
    value: EditLine[K],
  ) {
    setItemsTouched(true);
    setEditItems((cur) => cur.map((l, i) => (i === idx ? { ...l, [field]: value } : l)));
  }

  function lineNetCents(l: EditLine): number {
    return Math.max(0, l.quantity * l.unitPriceCents - l.discountCents);
  }

  // A line may never be priced below its minimum (UMRP) after its discount —
  // except an admin, who's only warned (see umrpViolations below) and may
  // knowingly override it. Same "snap on commit, not every keystroke" rule
  // as the register and the Create invoice form.
  function snapItemToUmrp(idx: number) {
    if (isAdmin) return;
    setEditItems((cur) =>
      cur.map((l, i) => {
        if (i !== idx || !l.productId) return l;
        const umrp = products.find((p) => p.id === l.productId)?.umrpCents ?? 0;
        if (umrp <= 0 || l.quantity <= 0) return l;
        if (lineNetCents(l) >= umrp * l.quantity) return l;
        return { ...l, unitPriceCents: umrp, discountCents: 0 };
      }),
    );
  }

  function removeItem(idx: number) {
    setItemsTouched(true);
    setEditItems((cur) => cur.filter((_, i) => i !== idx));
  }

  function addBlankItem() {
    setItemsTouched(true);
    const blank = () => ({
      productId: "",
      name: "",
      sku: "",
      quantity: 1,
      unitPriceCents: 0,
      discountCents: 0,
      serialNumber: "",
    });
    setEditItems((cur) => [...cur, blank(), blank(), blank(), blank(), blank()]);
    setItemMenuIdx(editItems.length);
  }

  // Flags any edited line still below its minimum price — for a non-admin
  // this shouldn't normally happen (snapItemToUmrp corrects it on commit),
  // but is checked again at save time as a hard stop; for an admin it's a
  // warning only, since they're allowed to knowingly override it.
  const umrpViolations = editItems.flatMap((l, idx) => {
    if (!l.productId) return [];
    const p = products.find((pp) => pp.id === l.productId);
    const umrp = p?.umrpCents ?? 0;
    if (umrp <= 0) return [];
    const net = lineNetCents(l);
    if (net >= umrp * l.quantity) return [];
    return [{ idx, name: p?.name ?? l.name, minEachCents: umrp }];
  });

  async function saveEdit() {
    if (itemsTouched) {
      if (editItems.length === 0) {
        setErr("An invoice needs at least one item.");
        return;
      }
      if (editItems.some((l) => !l.productId)) {
        setErr("Pick a product from the list for every item.");
        return;
      }
      if (!isAdmin && umrpViolations.length > 0) {
        const v = umrpViolations[0];
        setErr(
          `"${v.name}" is below its minimum price of ${formatMoney(v.minEachCents)} each — only an admin can sell below minimum.`,
        );
        return;
      }
    }
    setEditBusy(true);
    setErr(null);
    try {
      const { salespersonId, number: numberText, saleDate, storeId: editStoreId, ...rest } = edit;
      const payload: Record<string, unknown> = salespersonId ? { ...rest, salespersonId } : rest;
      const newNumber = parseInt(numberText.trim(), 10);
      if (isAdmin && Number.isInteger(newNumber) && newNumber > 0 && newNumber !== sale?.number) {
        payload.number = newNumber;
      }
      if (isAdmin && saleDate && sale && saleDate !== invoiceDateInput(sale.createdAt)) {
        payload.saleDate = saleDate;
      }
      if (isAdmin && editStoreId && editStoreId !== (sale?.storeId ?? "")) {
        payload.storeId = editStoreId;
      }
      if (itemsTouched) {
        payload.items = editItems.map((l) => ({
          productId: l.productId,
          quantity: l.quantity,
          unitPriceCents: l.unitPriceCents,
          discountCents: l.discountCents,
          ...(l.serialNumber.trim() ? { serialNumber: l.serialNumber.trim() } : {}),
        }));
      }
      await api(`/api/sales/${saleId}`, { method: "PATCH", body: JSON.stringify(payload) });
      setEditOpen(false);
      await load();
      onChanged?.();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not save the invoice");
    } finally {
      setEditBusy(false);
    }
  }

  // Refunding the sale (managers).
  const [refundOpen, setRefundOpen] = useState(false);
  const [refundMethod, setRefundMethod] = useState<string>("CASH");
  const [refundCheckNo, setRefundCheckNo] = useState("");
  const [refundAmount, setRefundAmount] = useState(0);
  const [refundRestock, setRefundRestock] = useState(true);
  const [refundReason, setRefundReason] = useState("");
  const [refundDate, setRefundDate] = useState(todayInputValue);
  const [refundBusy, setRefundBusy] = useState(false);
  // Printable refund slip (opened after issuing a refund, or from the history).
  const [refundSlip, setRefundSlip] = useState<{ sale: Sale; refundId: string } | null>(null);

  async function doRefund() {
    if (!detail) return;
    setRefundBusy(true);
    setErr(null);
    try {
      const res = await api<{ sale: Sale; refundId: string }>(
        `/api/sales/${saleId}/refund`,
        {
          method: "POST",
          body: JSON.stringify({
            method: refundMethod,
            ...(refundMethod === "CHECK" ? { checkNumber: refundCheckNo.trim() } : {}),
            restock: refundRestock,
            reason: refundReason.trim(),
            refundedAt: refundDate,
            ...(refundAmount ? { amountCents: refundAmount } : {}),
          }),
        },
      );
      setRefundOpen(false);
      setRefundAmount(0);
      setRefundReason("");
      setRefundCheckNo("");
      // Pop the printable refund slip straight away.
      setRefundSlip({ sale: res.sale, refundId: res.refundId });
      await load();
      onChanged?.();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not refund");
    } finally {
      setRefundBusy(false);
    }
  }

  const load = useCallback(async () => {
    try {
      setDetail(await api<InvoiceDetail>(`/api/sales/${saleId}`));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Failed to load invoice");
    }
  }, [saleId]);

  async function recordPayment(amountCents?: number, card?: CardPaid) {
    if (!detail) return;
    const websiteNote =
      payMethod === "CARD" && payWebsiteCharged && payWebsiteRef.trim() ? payWebsiteRef.trim() : undefined;
    setPayBusy(true);
    setErr(null);
    try {
      await api(`/api/sales/${saleId}`, {
        method: "PATCH",
        body: JSON.stringify({
          paymentMethod: payMethod,
          ...(payMethod === "CHECK" ? { checkNumber: payCheckNo.trim() } : {}),
          ...(card ? { stripePaymentIntentId: card.paymentIntentId } : {}),
          paidAt: payDate,
          ...(amountCents ? { amountCents } : {}),
          ...(websiteNote ? { note: websiteNote } : {}),
        }),
      });
      setPayAmount(0);
      setPayWebsiteCharged(false);
      setPayWebsiteRef("");
      await load();
      onChanged?.();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not record the payment");
    } finally {
      setPayBusy(false);
    }
  }

  // Undo a payment recorded by mistake — the balance comes back and the
  // invoice re-opens if it's no longer fully paid.
  async function deletePayment(paymentId: string) {
    if (
      !confirm(
        "Remove this payment? The invoice balance comes back and it re-opens if it's " +
          "no longer paid in full. Store-credit payments are returned to the customer.",
      )
    )
      return;
    setPayBusy(true);
    setErr(null);
    try {
      await api(`/api/sales/${saleId}/payments/${paymentId}`, { method: "DELETE" });
      await load();
      onChanged?.();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not remove the payment");
    } finally {
      setPayBusy(false);
    }
  }

  useEffect(() => {
    load();
    api<{ vendors: Vendor[] }>("/api/vendors")
      .then((r) =>
        setFreightMins(Object.fromEntries(r.vendors.map((v) => [v.name, v.freightMinimumCents]))),
      )
      .catch(() => {});
  }, [load]);

  function changed() {
    load();
    onChanged?.();
  }

  // This vendor's invoice lines, merged by product.
  function vendorLines(vendor: string) {
    const byProduct = new Map<
      string,
      { productId: string; name: string; sku: string; available: number; unitCostCents: number }
    >();
    for (const it of detail?.sale.items ?? []) {
      if ((it.vendorSnapshot || it.product?.vendor || "") !== vendor) continue;
      const g = byProduct.get(it.productId) ?? {
        productId: it.productId,
        name: it.nameSnapshot,
        sku: it.skuSnapshot,
        available: 0,
        unitCostCents: it.unitCostCents,
      };
      g.available += it.quantity;
      byProduct.set(it.productId, g);
    }
    return [...byProduct.values()];
  }

  function openPicker(vendor: string) {
    setErr(null);
    const next: Record<string, Pick> = {};
    for (const l of vendorLines(vendor)) {
      next[l.productId] = {
        name: l.name,
        sku: l.sku,
        max: l.available,
        qty: l.available,
        checked: true,
        unitCostCents: l.unitCostCents,
      };
    }
    setPicks(next);
    setPickerVendor(vendor);
  }

  async function confirmPo() {
    if (!pickerVendor) return;
    const chosen = Object.entries(picks).filter(([, p]) => p.checked && p.qty > 0);
    const items = chosen.map(([productId, p]) => ({ productId, quantity: p.qty }));
    if (items.length === 0) {
      setErr("Select at least one item.");
      return;
    }

    const min = freightMins[pickerVendor] ?? 0;
    const poCostCents = chosen.reduce((s, [, p]) => s + p.qty * p.unitCostCents, 0);
    if (
      min > 0 &&
      poCostCents < min &&
      !confirm(
        `This purchase order is ${formatMoney(min - poCostCents)} below ${pickerVendor}'s ` +
          `free-freight minimum of ${formatMoney(min)}. Freight charges may apply.\n\n` +
          `Create the purchase order anyway?`,
      )
    ) {
      return;
    }

    setBusyVendor(pickerVendor);
    setErr(null);
    // Any open PO for this vendor (nothing received or billed yet)? Let the
    // user decide whether to add these items to it.
    try {
      const res = await api<{ purchaseOrders: OpenPoLite[] }>(
        `/api/purchase-orders?vendor=${encodeURIComponent(pickerVendor)}&take=100`,
      );
      const open = res.purchaseOrders.filter(
        (po) =>
          (po.status === "OPEN" || po.status === "SENT") &&
          po._count.bills === 0 &&
          po.items.every((i) => i.receivedQuantity === 0),
      );
      if (open.length > 0) {
        setMergeDialog({ vendor: pickerVendor, items, pos: open });
        setBusyVendor(null);
        return;
      }
    } catch {
      // Couldn't check — carry on and create a new PO rather than block.
    }
    await createNewPo(pickerVendor, items);
  }

  async function createNewPo(vendor: string, items: { productId: string; quantity: number }[]) {
    setBusyVendor(vendor);
    setErr(null);
    try {
      await api(`/api/sales/${saleId}/purchase-orders`, {
        method: "POST",
        body: JSON.stringify({ vendor, items }),
      });
      setPickerVendor(null);
      setPicks({});
      setMergeDialog(null);
      changed();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not create purchase order");
    } finally {
      setBusyVendor(null);
    }
  }

  /** Add the chosen invoice items onto an existing open PO instead of creating a new one. */
  async function addToExistingPo(po: OpenPoLite, items: { productId: string; quantity: number }[]) {
    setBusyVendor(po.vendor);
    setErr(null);
    try {
      const { purchaseOrder } = await api<{
        purchaseOrder: {
          items: {
            productId: string | null;
            nameSnapshot: string;
            skuSnapshot: string;
            description: string;
            quantity: number;
            unitCostCents: number;
            customerProject: string;
            klass: string;
          }[];
        };
      }>(`/api/purchase-orders/${po.id}`);
      const tag = `Invoice ${detail?.sale.number ?? ""}`.trim();
      const lines = purchaseOrder.items.map((i) => ({
        productId: i.productId,
        productService: i.nameSnapshot,
        sku: i.skuSnapshot,
        description: i.description,
        quantity: i.quantity,
        rateCents: i.unitCostCents,
        customerProject: i.customerProject,
        klass: i.klass,
      }));
      for (const it of items) {
        const pk = picks[it.productId];
        const hit = lines.find((l) => l.productId === it.productId);
        if (hit) {
          hit.quantity += it.quantity;
          if (!hit.customerProject) hit.customerProject = tag;
        } else {
          lines.push({
            productId: it.productId,
            productService: pk?.name ?? "",
            sku: pk?.sku ?? "",
            description: "",
            quantity: it.quantity,
            rateCents: pk?.unitCostCents ?? 0,
            customerProject: tag,
            klass: "",
          });
        }
      }
      await api(`/api/purchase-orders/${po.id}`, { method: "PATCH", body: JSON.stringify({ itemLines: lines }) });
      setPickerVendor(null);
      setPicks({});
      setMergeDialog(null);
      changed();
      alert(`Added to ${po.poNumber}.`);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not add to that purchase order");
      setMergeDialog(null);
    } finally {
      setBusyVendor(null);
    }
  }

  async function setPoStatus(id: string, status: string) {
    try {
      await api(`/api/purchase-orders/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      changed();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not update status");
    }
  }

  async function deletePo(id: string) {
    if (!confirm("Delete this purchase order? You can re-create it afterward.")) return;
    try {
      await api(`/api/purchase-orders/${id}`, { method: "DELETE" });
      changed();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : "Could not delete");
    }
  }

  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (editOpen || err) scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
  }, [editOpen, err]);

  const sale = detail?.sale;
  const custCreditCents =
    sale?.customer && "storeCreditCents" in sale.customer
      ? sale.customer.storeCreditCents
      : 0;
  const refundedCents = sale?.refundedCents ?? 0;
  const refundableCents = sale ? (sale.amountPaidCents ?? 0) - refundedCents : 0;
  // An item edit that swapped in something cheaper can leave more collected
  // than the invoice now totals — the difference is owed back to the customer.
  const creditOwedCents = sale ? Math.max(0, refundableCents - sale.totalCents) : 0;

  function openRefundFor(amountCents: number, method: string) {
    setRefundAmount(amountCents);
    setRefundMethod(method);
    setRefundRestock(false);
    setRefundReason("Price adjustment");
    setRefundOpen(true);
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[var(--background)]" onClick={(e) => e.stopPropagation()}>
      <div
        ref={scrollRef}
        className="w-full flex-1 overflow-x-hidden overflow-y-auto overscroll-contain p-4 pt-[max(1rem,env(safe-area-inset-top))]"
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <h1 className="min-w-0 text-xl font-semibold [overflow-wrap:anywhere]">
            {!sale ? (
              "Invoice"
            ) : sale.websiteOrderNumber ? (
              <>
                Invoice {sale.websiteOrderNumber}
                <span className="ml-2 text-sm font-normal text-zinc-400">(internal #{sale.number})</span>
              </>
            ) : (
              `Invoice #${sale.number}`
            )}
          </h1>
          <button onClick={onClose} className="btn-ghost shrink-0 text-sm">
            ← Back
          </button>
        </div>

        {!detail || !sale ? (
          <p className="text-sm text-zinc-500">{err ?? "Loading invoice…"}</p>
        ) : (
          <>
            {err && <p className="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{err}</p>}

            {editOpen && (
              <div className="card mb-4 p-4">
                <p className="mb-2 text-sm font-medium">Edit invoice</p>
                <div className="grid gap-2 sm:grid-cols-2">
                  {isAdmin && (
                    <input
                      className="input h-8 sm:col-span-2"
                      inputMode="numeric"
                      placeholder="Invoice #"
                      title="Invoice number (admin only) — must not be used by another invoice"
                      value={edit.number}
                      onChange={(e) => setEdit({ ...edit, number: e.target.value.replace(/\D/g, "") })}
                    />
                  )}
                  {isAdmin && (
                    <input
                      type="date"
                      className="input h-8 sm:col-span-2"
                      title="Invoice date (admin only)"
                      value={edit.saleDate}
                      onChange={(e) => setEdit({ ...edit, saleDate: e.target.value })}
                    />
                  )}
                  {isAdmin && stores.length > 0 && (
                    <select
                      className="input h-8 sm:col-span-2"
                      title="Store (admin only) — stock for tracked items moves with the invoice"
                      value={edit.storeId}
                      onChange={(e) => setEdit({ ...edit, storeId: e.target.value })}
                    >
                      {!edit.storeId && <option value="">No store</option>}
                      {stores.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  )}
                  <input
                    className="input h-8"
                    placeholder="Company"
                    value={edit.customerCompanySnapshot}
                    onChange={(e) =>
                      setEdit({ ...edit, customerCompanySnapshot: e.target.value })
                    }
                  />
                  <input
                    className="input h-8"
                    placeholder="Contact name"
                    value={edit.customerNameSnapshot}
                    onChange={(e) => setEdit({ ...edit, customerNameSnapshot: e.target.value })}
                  />
                  <input
                    className="input h-8"
                    placeholder="Email"
                    value={edit.customerEmailSnapshot}
                    onChange={(e) => setEdit({ ...edit, customerEmailSnapshot: e.target.value })}
                  />
                  <input
                    className="input h-8"
                    placeholder="Phone"
                    value={edit.customerPhoneSnapshot}
                    onChange={(e) => setEdit({ ...edit, customerPhoneSnapshot: e.target.value })}
                  />
                  <input
                    className="input h-8 sm:col-span-2"
                    placeholder="Address"
                    value={edit.customerAddressSnapshot}
                    onChange={(e) =>
                      setEdit({ ...edit, customerAddressSnapshot: e.target.value })
                    }
                  />
                  <label className="sm:col-span-2">
                    <span className="mb-1 block text-xs text-zinc-500">Salesperson</span>
                    <select
                      className="input h-8"
                      value={edit.salespersonId}
                      onChange={(e) => setEdit({ ...edit, salespersonId: e.target.value })}
                    >
                      {/* Keep the current person selectable even if they're not
                          in the scoped list (e.g. moved store). */}
                      {edit.salespersonId &&
                        !salespeople.some((p) => p.id === edit.salespersonId) && (
                          <option value={edit.salespersonId}>
                            {detail?.sale.salesperson?.name ?? "Current"}
                          </option>
                        )}
                      {salespeople.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="mb-1 block text-xs text-zinc-500">Shipping</span>
                    <MoneyInput
                      className="input h-8"
                      cents={edit.shippingCents}
                      onCentsChange={(c) => setEdit({ ...edit, shippingCents: Math.max(0, c) })}
                    />
                  </label>
                  <textarea
                    className="input sm:col-span-2"
                    rows={2}
                    placeholder="Note (prints on the invoice)"
                    value={edit.note}
                    onChange={(e) => setEdit({ ...edit, note: e.target.value })}
                  />
                </div>

                <div className="mt-3">
                  <p className="mb-1.5 text-xs font-medium text-zinc-500">
                    Items — replace a product or change its price/quantity/discount
                  </p>
                  <div className="space-y-2">
                    {editItems.map((it, idx) => {
                      const violation = umrpViolations.find((v) => v.idx === idx);
                      const itProduct = products.find((p) => p.id === it.productId);
                      const showSerial = !!it.productId && tracksSerials(itProduct?.category?.name);
                      return (
                      <div key={idx} className="rounded-md border border-zinc-200 bg-white p-2">
                        <div className="relative">
                          <input
                            className="input h-8"
                            placeholder="Name or model no."
                            value={it.name}
                            onChange={(e) => updateItemText(idx, e.target.value)}
                            onFocus={() => setItemMenuIdx(idx)}
                            onBlur={() =>
                              setTimeout(
                                () => setItemMenuIdx((cur) => (cur === idx ? null : cur)),
                                150,
                              )
                            }
                          />
                          {itemMenuIdx === idx && it.name.trim().length >= 2 && (
                            <ul className="absolute z-40 mt-1 max-h-48 w-full overflow-auto rounded-md border border-zinc-200 bg-white text-sm shadow-lg">
                              {itemMatches(it.name).map((p) => (
                                <li key={p.id}>
                                  <button
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      replaceItemProduct(idx, p);
                                    }}
                                    className="block w-full px-3 py-1.5 text-left hover:bg-indigo-50"
                                  >
                                    <span className="font-medium">{p.name}</span>
                                    <span className="ml-2 text-xs text-zinc-400">{p.sku}</span>
                                  </button>
                                </li>
                              ))}
                            <li className="border-t border-zinc-100">
                                <button
                                  type="button"
                                  onMouseDown={(e) => {
                                    e.preventDefault();
                                    setWebAddIdx(idx);
                                  }}
                                  className="block w-full px-3 py-1.5 text-left font-medium text-indigo-600 hover:bg-indigo-50"
                                >
                                  {`🔍 Search chefandbeyond.com for “${it.name.trim()}”`}
                                </button>
                              </li>
                            </ul>
                          )}
                            {webAddIdx === idx && (
                              <WebsiteAddModal
                                query={it.name}
                                onClose={() => setWebAddIdx(null)}
                                onAdded={(product) => {
                                  const lite = {
        id: product.id,
        name: product.name,
        sku: product.sku,
        priceCents: product.priceCents,
        umrpCents: product.umrpCents,
        category: product.category ?? null,
      };
                                  setProducts((cur) => [...cur, lite]);
                                  replaceItemProduct(idx, lite);
                                  setWebAddIdx(null);
                                }}
                              />
                            )}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[10px] text-zinc-400">
                          <span className="w-16 text-center">Qty</span>
                          <span className="w-24 text-center">Price</span>
                          <span className="w-24 text-center">Discount</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <input
                            type="number"
                            min={1}
                            className="input h-8 w-16 text-right"
                            value={it.quantity}
                            onChange={(e) =>
                              setItemField(idx, "quantity", Math.max(1, parseInt(e.target.value, 10) || 1))
                            }
                          />
                          <MoneyInput
                            cents={it.unitPriceCents}
                            onCentsChange={(c) => setItemField(idx, "unitPriceCents", c)}
                            onCommit={() => snapItemToUmrp(idx)}
                            className={`input h-8 w-24 text-right ${violation ? "border-red-400" : ""}`}
                          />
                          <MoneyInput
                            cents={it.discountCents}
                            onCentsChange={(c) => setItemField(idx, "discountCents", Math.max(0, c))}
                            onCommit={() => snapItemToUmrp(idx)}
                            className={`input h-8 w-24 text-right ${violation ? "border-red-400" : ""}`}
                          />
                          {showSerial && it.quantity === 1 && (
                            <input
                              className="input h-8 flex-1"
                              placeholder="Serial # (optional)"
                              value={it.serialNumber}
                              onChange={(e) => setItemField(idx, "serialNumber", e.target.value)}
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => removeItem(idx)}
                            className="btn-ghost h-8 px-2 text-xs text-red-500"
                            title="Remove this item"
                          >
                            ✕
                          </button>
                        </div>
                        {showSerial && it.quantity > 1 && (
                          <div className="mt-1 space-y-1">
                            {splitSerials(it.serialNumber, it.quantity).map((sn, i, arr) => (
                              <input
                                key={i}
                                className="input h-7 w-full text-xs"
                                placeholder={`Serial # ${i + 1} of ${it.quantity} (optional)`}
                                value={sn}
                                onChange={(e) => {
                                  const next = [...arr];
                                  next[i] = e.target.value;
                                  setItemField(idx, "serialNumber", joinSerials(next));
                                }}
                              />
                            ))}
                          </div>
                        )}
                        {!it.productId && it.name && (
                          <p className="mt-1 text-[11px] text-amber-600">
                            Pick a match from the list above.
                          </p>
                        )}
                        {violation && (
                          <p className="mt-1 text-[11px] text-red-600">
                            Below minimum price of {formatMoney(violation.minEachCents)} each.
                          </p>
                        )}
                      </div>
                      );
                    })}
                  </div>
                  <button type="button" onClick={addBlankItem} className="btn-ghost mt-2 h-8 text-xs">
                    + Add 5 items
                  </button>
                  {umrpViolations.length > 0 && (
                    <p
                      className={`mt-1.5 rounded px-2 py-1.5 text-[11px] ${
                        isAdmin ? "bg-amber-50 text-amber-800" : "bg-red-50 text-red-700"
                      }`}
                    >
                      {isAdmin
                        ? "One or more items are below their minimum price — see the flagged lines above. Saving will override it."
                        : "One or more items are below their minimum price — see the flagged lines above. Only an admin can sell below minimum."}
                    </p>
                  )}
                  <p className="mt-1 text-[11px] text-zinc-400">
                    Same rules as ringing a sale apply — no item may go below its minimum resale
                    price (after its discount), and every item needs a cost on file.
                  </p>
                </div>

                <div className="mt-2 flex gap-2">
                  <button onClick={() => setEditOpen(false)} className="btn-ghost h-8 text-xs">
                    Cancel
                  </button>
                  <button
                    onClick={saveEdit}
                    disabled={editBusy}
                    className="btn-primary h-8 text-xs"
                  >
                    {editBusy ? "Saving…" : "Save"}
                  </button>
                </div>
              </div>
            )}

            <section className="card mb-4 p-4 [overflow-wrap:anywhere]">
              <h2 className="mb-3 text-sm font-semibold text-zinc-700">Customer</h2>
                <p className="text-sm text-zinc-500">
                  {new Date(sale.createdAt).toLocaleString()} ·{" "}
                  {sale.salesperson?.name ?? sale.cashier?.name ?? "—"}
                  {sale.salesperson && sale.cashier && sale.salesperson.id !== sale.cashier.id
                    ? ` (rung by ${sale.cashier.name})`
                    : ""}
                  {" · "}
                  {sale.paymentMethod === "CHECK" && sale.checkNumber
                    ? `Check #${sale.checkNumber}`
                    : sale.paymentMethod}
                  {sale.storeNameSnapshot ? ` · ${sale.storeNameSnapshot}` : ""}
                </p>
                {(sale.storeAddressSnapshot || sale.storePhoneSnapshot) && (
                  <p className="text-xs text-zinc-400">
                    {[sale.storeAddressSnapshot, sale.storePhoneSnapshot].filter(Boolean).join(" · ")}
                  </p>
                )}
                {sale.customerCompanySnapshot || sale.customerNameSnapshot ? (
                  <p className="mt-1 text-sm">
                    <span className="text-zinc-400">Bill to </span>
                    <span className="font-medium">
                      {sale.customerCompanySnapshot || sale.customerNameSnapshot}
                    </span>
                    {sale.customerLocationSnapshot ? (
                      <span className="ml-1 rounded-full bg-zinc-100 px-2 py-0.5 text-xs text-zinc-600">
                        {sale.customerLocationSnapshot}
                      </span>
                    ) : null}
                    {sale.customerCompanySnapshot && sale.customerNameSnapshot ? (
                      <span className="text-zinc-400"> · {sale.customerNameSnapshot}</span>
                    ) : null}
                    {sale.customerEmailSnapshot ? (
                      <span className="text-zinc-400"> · {sale.customerEmailSnapshot}</span>
                    ) : null}
                    {sale.customerPhoneSnapshot ? (
                      <span className="text-zinc-400"> · {sale.customerPhoneSnapshot}</span>
                    ) : null}
                    {sale.customerAddressSnapshot ? (
                      <span className="block text-xs text-zinc-400">
                        {sale.customerAddressSnapshot}
                      </span>
                    ) : null}
                  </p>
                ) : null}
                {(sale.dueDate || sale.termsSnapshot || sale.customerTaxExemptSnapshot) && (
                  <p className="mt-1 text-sm">
                    {sale.termsSnapshot ? (
                      <span className="text-zinc-400">Terms {sale.termsSnapshot} · </span>
                    ) : null}
                    {sale.dueDate ? (
                      <span className="font-medium">
                        Due {formatDateOnly(sale.dueDate)}
                      </span>
                    ) : null}
                    {sale.customerTaxExemptSnapshot ? (
                      <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-700">
                        Tax-exempt
                      </span>
                    ) : null}
                  </p>
                )}
            </section>

            {sale.note ? (
              <p className="mb-3 whitespace-pre-line rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
                {sale.note}
              </p>
            ) : null}

            <section className="card mb-4 p-4">
              <h2 className="mb-3 text-sm font-semibold text-zinc-700">Items</h2>
              <table data-no-stack className="w-full table-fixed text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-zinc-400">
                  <tr>
                    <th className="hidden w-28 py-1.5 md:table-cell lg:w-48">Model #</th>
                    <th className="py-1.5">Description</th>
                    <th className="hidden w-40 py-1.5 lg:table-cell">Vendor</th>
                    <th className="w-10 py-1.5 text-right sm:w-16">Qty</th>
                    <th className="w-20 py-1.5 text-right sm:w-28">Price</th>
                    <th className="hidden w-28 py-1.5 text-right md:table-cell lg:w-36">Discount</th>
                    <th className="w-20 py-1.5 text-right sm:w-28">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {sale.items.map((it) => (
                    <tr key={it.id} className="border-t border-zinc-100 align-top">
                      <td className="hidden break-words py-2 pr-2 md:table-cell">{it.skuSnapshot}</td>
                      <td className="break-words py-2 pr-2">
                        {it.nameSnapshot}
                        <span className="block text-xs text-zinc-400 md:hidden">{it.skuSnapshot}</span>
                        <span className="block text-xs text-zinc-400 lg:hidden">
                          {it.vendorSnapshot || it.product?.vendor || ""}
                        </span>
                        {it.discountCents > 0 && (
                          <span className="block text-xs text-zinc-500 md:hidden">
                            Discount − {formatMoney(it.discountCents)}
                          </span>
                        )}
                        {it.serialNumber ? (
                          <span className="block text-xs text-zinc-500">S/N: {it.serialNumber}</span>
                        ) : null}
                      </td>
                      <td className="hidden break-words py-2 pr-2 text-zinc-500 lg:table-cell">
                        {it.vendorSnapshot || it.product?.vendor || "—"}
                      </td>
                      <td className="py-2 text-right">{it.quantity}</td>
                      <td className="py-2 text-right tabular-nums">{formatMoney(it.unitPriceCents)}</td>
                      <td className="hidden py-2 text-right tabular-nums md:table-cell">
                        {it.discountCents > 0 ? `− ${formatMoney(it.discountCents)}` : "—"}
                      </td>
                      <td className="py-2 text-right font-medium tabular-nums">
                        {formatMoney(it.unitPriceCents * it.quantity - it.discountCents)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <section className="card mb-4 p-4">
              <h2 className="mb-3 text-sm font-semibold text-zinc-700">Shipping &amp; tax</h2>
              <div className="space-y-1 text-sm">
                <TotalRow label="Subtotal" value={formatMoney(sale.subtotalCents)} />
                {sale.discountCents !== 0 && (
                  <TotalRow label="Discount" value={`− ${formatMoney(sale.discountCents)}`} />
                )}
                <TotalRow
                  label={`Tax${sale.taxRateBps ? ` (${formatBps(sale.taxRateBps)})` : ""}`}
                  value={formatMoney(sale.taxCents)}
                />
                {sale.shippingCents > 0 && (
                  <TotalRow label="Shipping" value={formatMoney(sale.shippingCents)} />
                )}
                <div className="flex items-center justify-between border-t border-zinc-200 pt-1.5 font-semibold">
                  <span>Total</span>
                  <span>{formatMoney(sale.totalCents)}</span>
                </div>
              </div>
            </section>

            {(() => {
              const paid = sale.amountPaidCents ?? 0;
              const balance = sale.totalCents - paid;
              const invoiceReaders = readers.filter((r) => !sale.storeId || r.storeId === sale.storeId);
              const payCardAlreadyCharged = payMethod === "CARD" && payWebsiteCharged;
              const useInvoiceReader =
                payMethod === "CARD" && !payCardAlreadyCharged && invoiceReaders.length > 0 && !manualCard;
              // No paired reader — fall back to typed-card entry via Stripe.
              const showInvoiceManualCard =
                payMethod === "CARD" &&
                !payCardAlreadyCharged &&
                invoiceReaders.length === 0 &&
                manualCardAvailable();
              const payments = sale.payments ?? [];
              if (sale.status === "INVOICED") {
                return (
                  <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3">
                    <div className="flex flex-wrap items-baseline gap-x-4 text-sm">
                      <span className="font-medium text-amber-800">
                        {paid > 0 ? "Open invoice" : "Unpaid invoice"} —{" "}
                        {formatMoney(balance)} balance
                      </span>
                      <span className="text-amber-700">
                        of {formatMoney(sale.totalCents)}
                        {paid > 0 ? ` · ${formatMoney(paid)} paid` : ""}
                        {sale.dueDate ? ` · due ${formatDateOnly(sale.dueDate)}` : ""}
                        {sale.termsSnapshot ? ` (${sale.termsSnapshot})` : ""}
                      </span>
                    </div>

                    {payments.length > 0 && (
                      <ul className="mt-2 space-y-0.5 text-xs text-amber-800">
                        {payments.map((p) => (
                          <li key={p.id} className="flex flex-wrap items-center gap-x-2">
                            <span>
                              {p.isDeposit ? "Deposit" : "Payment"} {formatMoney(p.amountCents)} ·{" "}
                              {p.method === "CHECK" && p.checkNumber
                                ? `Check #${p.checkNumber}`
                                : p.method === "CARD" && p.cardLast4
                                  ? `${p.cardBrand || "Card"} •••• ${p.cardLast4}`
                                  : p.method}{" "}
                              · {formatDateOnly(p.paidAt)}
                            </span>
                            {isAdmin && (
                              <button
                                onClick={() => deletePayment(p.id)}
                                disabled={payBusy}
                                className="btn-ghost shrink-0 px-1.5 py-0 text-[11px] text-red-500"
                                title="Remove this payment (recorded by mistake)"
                              >
                                Remove
                              </button>
                            )}
                            {p.note && (
                              <span className="w-full whitespace-pre-line text-amber-700/80">
                                {p.note}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}

                    {canManage && (
                      <div className="mt-3 flex flex-wrap items-end gap-3">
                        <div>
                          <label className="label">Method</label>
                          <select
                            className="input h-8"
                            value={payMethod}
                            onChange={(e) => setPayMethod(e.target.value)}
                          >
                            <option value="CASH">Cash</option>
                            <option value="CARD">Card</option>
                            <option value="CHECK">Check</option>
                            {customMethods.map((m) => (
                              <option key={m.code} value={m.code}>
                                {m.label}
                              </option>
                            ))}
                            {custCreditCents > 0 && (
                              <option value="CREDIT">
                                Store credit ({formatMoney(custCreditCents)})
                              </option>
                            )}
                          </select>
                        </div>
                        {payMethod === "CHECK" && (
                          <div>
                            <label className="label">Check #</label>
                            <input
                              className="input h-8 w-28"
                              value={payCheckNo}
                              onChange={(e) => setPayCheckNo(e.target.value)}
                              placeholder="1042"
                              inputMode="numeric"
                            />
                          </div>
                        )}
                        <div>
                          <label className="label">Received on</label>
                          <input
                            type="date"
                            className="input h-8"
                            value={payDate}
                            onChange={(e) => setPayDate(e.target.value)}
                          />
                        </div>
                        <div>
                          <label className="label">Amount</label>
                          <MoneyInput
                            cents={payAmount}
                            onCentsChange={setPayAmount}
                            className="input h-8 w-28 text-right"
                            placeholder={(balance / 100).toFixed(2)}
                          />
                        </div>
                        {(!useInvoiceReader && !showInvoiceManualCard) || payCardAlreadyCharged ? (
                          <button
                            onClick={() => recordPayment(payAmount || undefined)}
                            disabled={
                              payBusy ||
                              (payAmount > 0 && payAmount > balance) ||
                              (payMethod === "CHECK" && !payCheckNo.trim()) ||
                              (payCardAlreadyCharged && !payWebsiteRef.trim())
                            }
                            className="btn-primary h-8"
                          >
                            {payBusy
                              ? "Saving…"
                              : payAmount > 0 && payAmount < balance
                                ? `Record ${formatMoney(payAmount)}`
                                : "Pay balance"}
                          </button>
                        ) : null}
                      </div>
                    )}
                    {canManage && payMethod === "CARD" && payCardAlreadyCharged && (
                      <div className="mt-2 max-w-md space-y-1">
                        <label className="label">Reference / receipt details</label>
                        <textarea
                          className="input min-h-[80px]"
                          value={payWebsiteRef}
                          onChange={(e) => setPayWebsiteRef(e.target.value)}
                          placeholder="Paste the card details from the website's payment receipt (last 4, transaction id, name on card, etc.)"
                          autoFocus
                        />
                        <p className="text-[11px] text-amber-700">
                          No card is charged here — this just records that the customer already
                          paid by card on the website.
                        </p>
                        <button
                          type="button"
                          onClick={() => setPayWebsiteCharged(false)}
                          className="btn-ghost px-1 text-[11px]"
                        >
                          Actually, charge a card here instead
                        </button>
                      </div>
                    )}
                    {canManage &&
                      payMethod === "CARD" &&
                      !payCardAlreadyCharged &&
                      (invoiceReaders.length > 0 || showInvoiceManualCard) && (
                        <div className="mt-2 max-w-md">
                          {useInvoiceReader ? (
                            <CardReaderPanel
                              amountCents={payAmount > 0 ? Math.min(payAmount, balance) : balance}
                              readers={invoiceReaders}
                              testMode={readerTestMode}
                              description={`Invoice ${sale.websiteOrderNumber || `#${sale.number}`} — ${sale.customerCompanySnapshot || sale.customerNameSnapshot || "customer"}`}
                              paid={null}
                              onPaid={(card) => recordPayment(payAmount > 0 ? Math.min(payAmount, balance) : undefined, card)}
                            />
                          ) : showInvoiceManualCard ? (
                            <ManualCardPanel
                              amountCents={payAmount > 0 ? Math.min(payAmount, balance) : balance}
                              paid={null}
                              onPaid={(card) => recordPayment(payAmount > 0 ? Math.min(payAmount, balance) : undefined, card)}
                            />
                          ) : null}
                          <div className="mt-1 flex flex-wrap gap-2">
                            {invoiceReaders.length > 0 && (
                              <button
                                type="button"
                                onClick={() => setManualCard((v) => !v)}
                                className="btn-ghost px-1 text-[11px]"
                              >
                                {useInvoiceReader
                                  ? "Card was run on another terminal — record it by hand"
                                  : "Use the card reader instead"}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setPayWebsiteCharged(true)}
                              className="btn-ghost px-1 text-[11px]"
                            >
                              Already charged on the website — just record it
                            </button>
                          </div>
                        </div>
                      )}
                    <p className="mt-1 text-[11px] text-amber-700">
                      Deposits are held; the sale counts as revenue on the day the balance is
                      cleared. Leave Amount blank to pay the whole balance.
                    </p>
                  </div>
                );
              }
              if (sale.paidAt && (payments.length > 0 || sale.termsSnapshot)) {
                return (
                  <div className="mb-3 rounded-md border border-green-200 bg-green-50 p-3">
                    <p className="text-sm font-medium text-green-800">
                      Paid in full {formatDateOnly(sale.paidAt)}
                    </p>
                    {payments.length > 0 && (
                      <ul className="mt-1.5 space-y-0.5 text-xs text-green-800">
                        {payments.map((p) => (
                          <li key={p.id} className="flex items-center gap-2">
                            <span>
                              {p.isDeposit ? "Deposit" : "Payment"} {formatMoney(p.amountCents)} ·{" "}
                              {p.method === "CHECK" && p.checkNumber
                                ? `Check #${p.checkNumber}`
                                : p.method === "CARD" && p.cardLast4
                                  ? `${p.cardBrand || "Card"} •••• ${p.cardLast4}`
                                  : p.method}{" "}
                              · {formatDateOnly(p.paidAt)}
                            </span>
                            {isAdmin && (
                              <button
                                onClick={() => deletePayment(p.id)}
                                disabled={payBusy}
                                className="btn-ghost shrink-0 px-1.5 py-0 text-[11px] text-red-500"
                                title="Remove this payment (recorded by mistake) — the invoice re-opens"
                              >
                                Remove
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                    {canManage && payments.length > 0 && (
                      <p className="mt-1 text-[11px] text-green-700">
                        Removing a payment re-opens the invoice with the balance owed again.
                      </p>
                    )}
                  </div>
                );
              }
              return null;
            })()}

            {canManage && creditOwedCents > 0 && !refundOpen && (
              <div className="mb-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm">
                <p className="font-medium text-amber-800">
                  This invoice now totals less than what was collected — {formatMoney(creditOwedCents)}{" "}
                  is owed back to the customer.
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button
                    onClick={() => openRefundFor(creditOwedCents, "CASH")}
                    className="btn-secondary h-8 text-xs"
                  >
                    Refund {formatMoney(creditOwedCents)}
                  </button>
                  {sale.customerId && (
                    <button
                      onClick={() => openRefundFor(creditOwedCents, "CREDIT")}
                      className="btn-secondary h-8 text-xs"
                    >
                      Issue as store credit
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Refunds */}
            {(refundedCents > 0 || (canManage && refundableCents > 0)) && (
              <div className="mb-4 rounded-md border border-zinc-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">
                    {refundedCents > 0
                      ? `Refunded ${formatMoney(refundedCents)}`
                      : "Refund"}
                    {refundedCents >= sale.totalCents && refundedCents > 0
                      ? " · fully refunded"
                      : ""}
                  </span>
                  {canManage && refundableCents > 0 && !refundOpen && (
                    <button
                      onClick={() => {
                        setRefundAmount(0);
                        setRefundOpen(true);
                      }}
                      className="btn-secondary h-8 text-xs"
                    >
                      Issue refund
                    </button>
                  )}
                </div>

                {(sale.refunds ?? []).length > 0 && (
                  <ul className="mt-2 space-y-0.5 text-xs text-zinc-500">
                    {(sale.refunds ?? []).map((r) => (
                      <li key={r.id} className="flex items-center gap-2">
                        <span>
                          {formatMoney(r.amountCents)} →{" "}
                          {r.method === "CHECK" && r.checkNumber
                            ? `Check #${r.checkNumber}`
                            : r.method}{" "}
                          · {formatDateOnly(r.refundedAt)}
                          {r.restocked ? " · items restocked" : ""}
                          {r.reason ? ` · ${r.reason}` : ""}
                        </span>
                        <button
                          onClick={() => setRefundSlip({ sale: sale as Sale, refundId: r.id })}
                          className="btn-ghost shrink-0 px-1.5 py-0.5 text-[11px] text-indigo-600"
                          title="Print the refund slip"
                        >
                          Slip
                        </button>
                      </li>
                    ))}
                  </ul>
                )}

                {canManage && refundOpen && (
                  <div className="mt-3 space-y-2">
                    <div className="flex flex-wrap items-end gap-3">
                      <div>
                        <label className="label">Amount</label>
                        <MoneyInput
                          cents={refundAmount}
                          onCentsChange={setRefundAmount}
                          className="input h-8 w-28 text-right"
                          placeholder={(refundableCents / 100).toFixed(2)}
                        />
                      </div>
                      <div>
                        <label className="label">Refund to</label>
                        <select
                          className="input h-8"
                          value={refundMethod}
                          onChange={(e) => setRefundMethod(e.target.value)}
                        >
                          <option value="CASH">Cash</option>
                          <option value="CARD">Card</option>
                          <option value="CHECK">Check</option>
                          {customMethods.map((m) => (
                            <option key={m.code} value={m.code}>
                              {m.label}
                            </option>
                          ))}
                          <option value="CREDIT" disabled={!sale.customerId}>
                            Store credit
                          </option>
                        </select>
                      </div>
                      {refundMethod === "CHECK" && (
                        <div>
                          <label className="label">Check #</label>
                          <input
                            className="input h-8 w-28"
                            value={refundCheckNo}
                            onChange={(e) => setRefundCheckNo(e.target.value)}
                            placeholder="1042"
                            inputMode="numeric"
                          />
                        </div>
                      )}
                      <div>
                        <label className="label">Date</label>
                        <input
                          type="date"
                          className="input h-8"
                          value={refundDate}
                          onChange={(e) => setRefundDate(e.target.value)}
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={refundRestock}
                        onChange={(e) => setRefundRestock(e.target.checked)}
                      />
                      Return the order&rsquo;s items to stock
                    </label>
                    <input
                      className="input h-8"
                      placeholder="Reason (optional)"
                      value={refundReason}
                      onChange={(e) => setRefundReason(e.target.value)}
                    />
                    <div className="flex gap-2">
                      <button
                        onClick={() => setRefundOpen(false)}
                        className="btn-ghost h-8 text-xs"
                      >
                        Cancel
                      </button>
                      <button
                        onClick={doRefund}
                        disabled={
                          refundBusy ||
                          (refundAmount > 0 && refundAmount > refundableCents) ||
                          (refundMethod === "CHECK" && !refundCheckNo.trim())
                        }
                        className="btn-primary h-8 text-xs"
                      >
                        {refundBusy
                          ? "Refunding…"
                          : refundAmount > 0 && refundAmount < refundableCents
                            ? `Refund ${formatMoney(refundAmount)}`
                            : `Refund ${formatMoney(refundableCents)}`}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <DeliverySignature
              saleId={sale.id}
              signedAt={sale.deliverySignedAt}
              signedByName={sale.deliverySignedName}
              onSigned={load}
              canClear={isAdmin}
            />

            {!!sale.emailLogs?.length && (
              <div className="mb-3 rounded-md border border-zinc-200 p-3">
                <p className="text-sm font-medium text-zinc-700">Emails</p>
                <ul className="mt-1.5 space-y-0.5 text-xs text-zinc-600">
                  {sale.emailLogs.map((l) => (
                    <li key={l.id}>
                      <span className={l.status === "FAILED" ? "font-medium text-red-600" : ""}>
                        {l.status === "FAILED" ? "Failed to send" : "Sent"}
                      </span>{" "}
                      to {l.toEmail} · {formatCentral(l.createdAt)}
                      {l.sentBy?.name ? ` · by ${l.sentBy.name}` : ""}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <section className="card mb-4 p-4">
              <h2 className="mb-3 text-sm font-semibold text-zinc-700">Purchase orders</h2>

              {detail.vendors.length === 0 && (
                <p className="text-sm text-zinc-400">
                  No vendors on this invoice. Set a vendor on these products to raise a PO.
                </p>
              )}

              <div className="space-y-2">
                {detail.vendors.map((v) => {
                  const po = sale.purchaseOrders.find((p) => p.vendor === v.vendor);
                  const picking = pickerVendor === v.vendor;
                  return (
                    <div key={v.vendor} className="rounded-md border border-zinc-200 text-sm">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                        {po ? (
                          <Link
                            href={`/purchase-orders/${po.id}`}
                            className="font-mono font-semibold text-indigo-600 hover:underline"
                            title="Open this purchase order"
                          >
                            {po.poNumber}
                          </Link>
                        ) : (
                          <span className="font-mono font-semibold">{v.poNumber}</span>
                        )}
                        <span className="font-medium">{v.vendor}</span>
                        <span className="text-zinc-400">
                          {v.quantity} item{v.quantity === 1 ? "" : "s"} · cost{" "}
                          {formatMoney(po?.subtotalCents ?? v.costCents)}
                        </span>

                        {po ? (
                          <div className="ml-auto flex items-center gap-2">
                            <Link
                              href={`/purchase-orders/${po.id}`}
                              className="btn-ghost px-2 py-0.5 text-xs text-indigo-600"
                            >
                              Open
                            </Link>
                            <select
                              value={po.status}
                              onChange={(e) => setPoStatus(po.id, e.target.value)}
                              disabled={!canManage}
                              className="input h-7 w-32 text-xs"
                            >
                              {PO_STATUSES.map((s) => (
                                <option key={s} value={s}>
                                  {s}
                                </option>
                              ))}
                            </select>
                            {canManage && (
                              <button
                                onClick={() => deletePo(po.id)}
                                className="btn-ghost px-2 py-0.5 text-xs text-red-500"
                              >
                                Delete
                              </button>
                            )}
                          </div>
                        ) : !canManage ? (
                          <span className="ml-auto text-xs text-zinc-400">No PO yet</span>
                        ) : picking ? (
                          <button
                            onClick={() => setPickerVendor(null)}
                            className="btn-ghost ml-auto h-7 px-2 text-xs"
                          >
                            Cancel
                          </button>
                        ) : (
                          <button
                            onClick={() => openPicker(v.vendor)}
                            className="btn-primary ml-auto h-7 text-xs"
                          >
                            Create PO…
                          </button>
                        )}
                      </div>

                      {!po &&
                        (freightMins[v.vendor] ?? 0) > 0 &&
                        v.costCents < (freightMins[v.vendor] ?? 0) && (
                          <div className="border-t border-amber-100 bg-amber-50 px-3 py-1.5 text-xs text-amber-700">
                            {formatMoney((freightMins[v.vendor] ?? 0) - v.costCents)} under this
                            vendor&rsquo;s {formatMoney(freightMins[v.vendor] ?? 0)} free-freight
                            minimum — freight may be charged.
                          </div>
                        )}

                      {picking && !po && (
                        <div className="border-t border-zinc-100 px-3 py-2">
                          <p className="mb-1.5 text-xs text-zinc-400">
                            Choose the items and quantities for PO {v.poNumber}.
                          </p>
                          <ul className="space-y-1.5">
                            {Object.entries(picks).map(([pid, p]) => (
                              <li key={pid} className="flex items-center gap-2">
                                <input
                                  type="checkbox"
                                  checked={p.checked}
                                  onChange={(e) =>
                                    setPicks((cur) => ({
                                      ...cur,
                                      [pid]: { ...cur[pid], checked: e.target.checked },
                                    }))
                                  }
                                />
                                <span className="min-w-0 flex-1 truncate">
                                  {p.name}
                                  <span className="ml-1 text-xs text-zinc-400">{p.sku}</span>
                                </span>
                                <input
                                  type="number"
                                  min={1}
                                  max={p.max}
                                  value={p.qty}
                                  disabled={!p.checked}
                                  onChange={(e) => {
                                    const n = Math.max(1, Math.min(p.max, parseInt(e.target.value, 10) || 1));
                                    setPicks((cur) => ({ ...cur, [pid]: { ...cur[pid], qty: n } }));
                                  }}
                                  className="input h-7 w-16 text-right text-xs"
                                />
                                <span className="w-10 text-right text-xs text-zinc-400">/ {p.max}</span>
                              </li>
                            ))}
                          </ul>
                          <button
                            onClick={confirmPo}
                            disabled={busyVendor === v.vendor}
                            className="btn-primary mt-2 h-7 text-xs"
                          >
                            {busyVendor === v.vendor ? "Creating…" : `Create purchase order ${v.poNumber}`}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {detail.unassignedQty > 0 && (
                <p className="mt-2 text-xs text-amber-600">
                  {detail.unassignedQty} item(s) have no vendor and are not included in any PO.
                </p>
              )}
            </section>
          </>
        )}
      </div>

      {sale && (
        <div className="no-print border-t border-zinc-200 bg-white p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          <div className="flex flex-wrap items-center gap-2 px-1">
                {canManage && (
                  <>
                    <button onClick={() => openEdit(true)} className="btn-secondary">
                      + Add items
                    </button>
                    <button onClick={() => openEdit()} className="btn-ghost">
                      Edit
                    </button>
                  </>
                )}
                <button
                  onClick={() => setPrinting(true)}
                  className="btn-secondary"
                >
                  Print receipt
                </button>
                <button
                  onClick={() => setEmailing(true)}
                  className="btn-secondary"
                >
                  Email
                </button>
                {sale.status === "INVOICED" && sale.totalCents > (sale.amountPaidCents ?? 0) && (
                  <button onClick={() => setReminding(true)} className="btn-secondary">
                    Send reminder
                  </button>
                )}
                <button onClick={() => setSupporting(true)} className="btn-secondary">
                  Tech support
                </button>
                {isAdmin && (
                  <button
                    onClick={async () => {
                      if (
                        !confirm(
                          `Delete invoice ${sale.websiteOrderNumber || `#${sale.number}`}? This can't ` +
                            `be undone — items go back into stock and any store credit used is returned.`,
                        )
                      )
                        return;
                      try {
                        await api(`/api/sales/${saleId}`, { method: "DELETE" });
                        onChanged?.();
                        onClose();
                      } catch (e) {
                        setErr(e instanceof ApiError ? e.message : "Could not delete");
                      }
                    }}
                    className="btn-ghost text-red-500"
                  >
                    Delete
                  </button>
                )}
            <button onClick={onClose} className="btn-primary ml-auto">
              Close
            </button>
          </div>
        </div>
      )}

      {mergeDialog && (
        <div
          className="fixed inset-0 z-[70] grid place-items-center bg-black/40 p-4"
          onClick={() => setMergeDialog(null)}
        >
          <div className="card w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="mb-1 text-base font-semibold">
              {mergeDialog.vendor} already has {mergeDialog.pos.length === 1 ? "an open order" : "open orders"}
            </h3>
            <p className="mb-3 text-sm text-zinc-500">
              Add these items to one of them, or create a new purchase order from this invoice — your call.
            </p>
            <div className="mb-3 space-y-2">
              {mergeDialog.pos.map((po) => (
                <div key={po.id} className="flex items-center gap-3 rounded border border-zinc-200 p-2.5 text-sm">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{po.poNumber}</div>
                    <div className="text-xs text-zinc-500">
                      {po.status} · {new Date(po.poDate).toLocaleDateString()} · {po._count.items} item
                      {po._count.items === 1 ? "" : "s"} · {formatMoney(po.subtotalCents)}
                    </div>
                  </div>
                  <button
                    className="btn-secondary text-sm"
                    disabled={!!busyVendor}
                    onClick={() => addToExistingPo(po, mergeDialog.items)}
                  >
                    Add to this order
                  </button>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <button
                className="btn-secondary flex-1"
                disabled={!!busyVendor}
                onClick={() => createNewPo(mergeDialog.vendor, mergeDialog.items)}
              >
                Create a new order
              </button>
              <button className="btn-ghost flex-1" disabled={!!busyVendor} onClick={() => setMergeDialog(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {emailing && sale && (
        <SendInvoiceEmailModal
          saleId={sale.id}
          label={sale.websiteOrderNumber || `#${sale.number}`}
          defaultTo={sale.customerEmailSnapshot ?? ""}
          onClose={() => setEmailing(false)}
        />
      )}

      {reminding && sale && (
        <SendInvoiceEmailModal
          saleId={sale.id}
          label={sale.websiteOrderNumber || `#${sale.number}`}
          defaultTo={sale.customerEmailSnapshot ?? ""}
          reminder
          onClose={() => setReminding(false)}
        />
      )}

      {supporting && sale && <TechSupportModal saleId={sale.id} onClose={() => setSupporting(false)} />}

      {printing && sale && (
        <ReceiptModal sale={sale} onClose={() => setPrinting(false)} />
      )}

      {refundSlip && (
        <RefundReceiptModal
          sale={refundSlip.sale}
          refundId={refundSlip.refundId}
          onClose={() => setRefundSlip(null)}
        />
      )}
    </div>
  );
}

function TotalRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between text-zinc-500">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}
