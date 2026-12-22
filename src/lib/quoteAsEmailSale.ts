import type { EmailSale } from "@/lib/invoiceEmail";

type QuoteLike = {
  number: number;
  createdAt: Date;
  note: string;
  storeNameSnapshot: string;
  customerNameSnapshot: string;
  customerCompanySnapshot: string;
  customerPhoneSnapshot: string;
  customerAddressSnapshot: string;
  customerLocationSnapshot: string;
  subtotalCents: number;
  listSubtotalCents?: number;
  discountCents: number;
  taxCents: number;
  taxRateBps: number;
  shippingCents: number;
  totalCents: number;
  createdBy?: { name: string } | null;
  customer?: { name?: string | null; company?: string | null; phone?: string | null; address?: string | null } | null;
  items: {
    quantity: number;
    skuSnapshot: string;
    nameSnapshot: string;
    unitPriceCents: number;
    discountCents: number;
  }[];
};

/** Adapts a quote to the invoice shape so the invoice email/PDF builders can render it. */
export function quoteAsEmailSale(q: QuoteLike): EmailSale {
  return {
    number: q.number,
    websiteOrderNumber: `Q-${q.number}`,
    createdAt: q.createdAt,
    status: "QUOTE",
    storeNameSnapshot: q.storeNameSnapshot,
    storeAddressSnapshot: "",
    storePhoneSnapshot: "",
    customerNameSnapshot: q.customerNameSnapshot,
    customerCompanySnapshot: q.customerCompanySnapshot,
    customerPhoneSnapshot: q.customerPhoneSnapshot,
    customerLocationSnapshot: q.customerLocationSnapshot,
    customerAddressSnapshot: q.customerAddressSnapshot,
    customer: q.customer ?? null,
    customerTaxExemptSnapshot: false,
    termsSnapshot: null,
    dueDate: null,
    note: q.note || null,
    subtotalCents: q.subtotalCents,
    listSubtotalCents: q.listSubtotalCents,
    discountCents: q.discountCents,
    taxCents: q.taxCents,
    taxRateBps: q.taxRateBps,
    shippingCents: q.shippingCents,
    totalCents: q.totalCents,
    amountPaidCents: 0,
    paymentMethod: "",
    checkNumber: null,
    items: q.items.map((i) => ({
      quantity: i.quantity,
      skuSnapshot: i.skuSnapshot,
      nameSnapshot: i.nameSnapshot,
      unitPriceCents: i.unitPriceCents,
      discountCents: i.discountCents,
      serialNumber: null,
    })),
    salesperson: q.createdBy ? { name: q.createdBy.name } : null,
  };
}

/** Quotes are good for 30 days from the quote date (matches the printed fine print). */
export function quoteValidUntil(createdAt: Date): Date {
  return new Date(createdAt.getTime() + 30 * 86_400_000);
}
