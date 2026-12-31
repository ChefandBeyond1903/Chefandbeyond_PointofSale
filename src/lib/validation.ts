import { cleanWebsiteOrderNumber } from "@/lib/websiteOrderNumber";
import { z } from "zod";

// A payment method code: one of the built-in four (CASH/CARD/CHECK/CREDIT) or
// a custom one added in Settings (ZELLE, …). Not checked against the custom
// list here — the pickers only ever offer real ones, and any value that
// isn't CARD/CREDIT/CHECK is handled as plain tender.
export const paymentMethodSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .transform((s) => s.toUpperCase());

export const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
  remember: z.boolean().optional().default(false),
});

export const productCreateSchema = z.object({
  // 500, not 200: vendor-imported catalog names run long (full spec text
  // crammed into the name field) — real rows up to ~250 chars exist today.
  name: z.string().trim().min(1).max(500),
  sku: z.string().trim().min(1).max(64),
  barcode: z.string().trim().max(64).optional().or(z.literal("")).transform((v) => (v ? v : undefined)),
  description: z.string().trim().optional().or(z.literal("")).transform((v) => (v ? v : undefined)),
  modelNumber: z.string().trim().max(120).optional(),
  priceCents: z.number().int().min(0),
  costCents: z.number().int().min(0).default(0),
  umrpCents: z.number().int().min(0).default(0),
  trackStock: z.boolean().default(true),
  categoryId: z.string().trim().min(1).optional().or(z.literal("")).transform((v) => (v ? v : undefined)),
  active: z.boolean().default(true),
  favorite: z.boolean().default(false),
  vendor: z.string().trim().max(120).default(""),
  excludeFromRebate: z.boolean().default(false),
  // Which buying group this product is bought through: "STRATA", "USAFED", or
  // "" to follow its vendor.
  buyingGroup: z.enum(["", "STRATA", "USAFED"]).default(""),
  reorderPoint: z.number().int().min(0).max(1_000_000).default(0),
  reorderQty: z.number().int().min(0).max(1_000_000).default(0),
});

// Every field optional and — crucially — NO defaults, so a partial update
// only touches the keys actually sent. (productCreateSchema.partial() would
// still apply .default() to omitted fields and silently reset them.)
export const productUpdateSchema = z.object({
  name: z.string().trim().min(1).max(500).optional(),
  sku: z.string().trim().min(1).max(64).optional(),
  barcode: z.string().trim().max(64).optional(),
  description: z.string().trim().optional(),
  modelNumber: z.string().trim().max(120).optional(),
  priceCents: z.number().int().min(0).optional(),
  costCents: z.number().int().min(0).optional(),
  umrpCents: z.number().int().min(0).optional(),
  trackStock: z.boolean().optional(),
  categoryId: z.string().trim().min(1).optional(),
  active: z.boolean().optional(),
  favorite: z.boolean().optional(),
  vendor: z.string().trim().max(120).optional(),
  excludeFromRebate: z.boolean().optional(),
  buyingGroup: z.enum(["", "STRATA", "USAFED"]).optional(),
  reorderPoint: z.number().int().min(0).max(1_000_000).optional(),
  reorderQty: z.number().int().min(0).max(1_000_000).optional(),
});

// Bulk operations on the Products page: act on a set of product ids at once.
// `categoryId` may be a string (move), null (clear the category), or omitted
// (leave it). At least one mutating field must be present.
export const productBulkUpdateSchema = z
  .object({
    ids: z.array(z.string().min(1)).min(1).max(1000),
    categoryId: z.string().trim().min(1).nullable().optional(),
    active: z.boolean().optional(),
    buyingGroup: z.enum(["", "STRATA", "USAFED"]).optional(),
  })
  .refine((v) => v.categoryId !== undefined || v.active !== undefined || v.buyingGroup !== undefined, {
    message: "Nothing to update",
  });

export const productBulkDeleteSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(1000),
  // hard:true permanently removes rows that no sale references (sale-referenced
  // ones fall back to archive). Default is archive-only (active:false).
  hard: z.boolean().optional().default(false),
});

export const categoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(100),
});

// Every field optional — a favorite/icon toggle from the list shouldn't have
// to resend the name.
export const categoryUpdateSchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  // Shows this category as an icon tile on the register.
  favorite: z.boolean().optional(),
  // Image for the register tile; "" clears it back to the fallback initial.
  iconUrl: z.string().trim().max(2000).optional().or(z.literal("")),
});

// Accepts an ISO datetime or a plain "YYYY-MM-DD".
const dateInput = z
  .string()
  .trim()
  .refine((s) => !s || !Number.isNaN(Date.parse(s)), "Invalid date");

// Receive items against a purchase order and record a vendor bill.
export const billCreateSchema = z
  .object({
    billNumber: z.string().trim().max(120).default(""),
    billDate: dateInput.optional(),
    dueDate: dateInput.optional().nullable(),
    terms: z.string().trim().max(40).default(""),
    memo: z.string().trim().max(2000).default(""),
    // Admin only: which store the received stock lands in. Others receive into
    // the PO's own store.
    storeId: z.string().min(1).optional(),
    // A vendor sometimes invoices (and wants paying) before the goods arrive —
    // these can happen independently: record the bill now with items received
    // later, or receive items now against a bill already recorded earlier.
    recordBill: z.boolean().default(true),
    receiveItems: z.boolean().default(true),
    shippingCents: z.number().int().min(0).default(0),
    minOrderFeeCents: z.number().int().min(0).default(0),
    dropShipFeeCents: z.number().int().min(0).default(0),
    processingFeeBps: z.number().int().min(0).max(10_000).default(0),
    processingFeeCents: z.number().int().min(0).default(0),
    earlyPayDiscountBps: z.number().int().min(0).max(10_000).default(0),
    vendorCreditCents: z.number().int().min(0).default(0),
    lines: z
      .array(
        z.object({
          itemId: z.string().min(1),
          receiveQty: z.number().int(), // may be negative to correct an over-receipt
          unitCostCents: z.number().int().min(0),
        }),
      )
      .min(1),
  })
  .refine((v) => v.recordBill || v.receiveItems, {
    message: "Choose to record a bill, receive items, or both.",
  });

// An operating expense (rent, utilities, …) recorded for the P&L.
export const expenseCreateSchema = z.object({
  category: z.string().trim().min(1).max(120),
  payee: z.string().trim().max(160).default(""),
  amountCents: z.number().int().min(1).max(100_000_000_00),
  expenseDate: dateInput.optional(),
  memo: z.string().trim().max(2000).default(""),
  status: z.enum(["PAID", "UNPAID"]).default("PAID"),
  // How this bill was paid — one of the built-in three (Cash/Card/Check) or a
  // custom method added in Settings. Defaults to Cash when not given.
  paymentMethod: paymentMethodSchema.default("CASH"),
  // Admin only: which store the expense belongs to. A manager's expenses are
  // pinned to their own store.
  storeId: z.string().trim().min(1).optional().or(z.literal("")).transform((v) => (v ? v : undefined)),
  // Set when this expense was logged from a purchase order's "other cost"
  // form, so it still shows up on that PO.
  poId: z.string().trim().min(1).optional(),
});

export const expenseUpdateSchema = z.object({
  category: z.string().trim().min(1).max(120).optional(),
  payee: z.string().trim().max(160).optional(),
  amountCents: z.number().int().min(1).max(100_000_000_00).optional(),
  expenseDate: dateInput.optional(),
  memo: z.string().trim().max(2000).optional(),
  status: z.enum(["PAID", "UNPAID"]).optional(),
  paymentMethod: paymentMethodSchema.optional(),
  storeId: z.string().trim().max(64).nullable().optional(),
});

export const expenseCategoryCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
});

// A template for an operating expense that repeats (rent, utilities, …).
export const recurringExpenseCreateSchema = z.object({
  category: z.string().trim().min(1).max(120),
  payee: z.string().trim().max(160).default(""),
  amountCents: z.number().int().min(1).max(100_000_000_00),
  memo: z.string().trim().max(2000).default(""),
  status: z.enum(["PAID", "UNPAID"]).default("PAID"),
  paymentMethod: paymentMethodSchema.default("CASH"),
  frequency: z.enum(["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]).default("MONTHLY"),
  // The first date to post it for (and every `frequency` thereafter).
  nextDate: dateInput.refine((s) => !!s, "Pick a start date"),
  storeId: z.string().trim().min(1).optional().or(z.literal("")).transform((v) => (v ? v : undefined)),
});

export const recurringExpenseUpdateSchema = z.object({
  category: z.string().trim().min(1).max(120).optional(),
  payee: z.string().trim().max(160).optional(),
  amountCents: z.number().int().min(1).max(100_000_000_00).optional(),
  memo: z.string().trim().max(2000).optional(),
  status: z.enum(["PAID", "UNPAID"]).optional(),
  paymentMethod: paymentMethodSchema.optional(),
  frequency: z.enum(["WEEKLY", "MONTHLY", "QUARTERLY", "YEARLY"]).optional(),
  nextDate: dateInput.optional(),
  active: z.boolean().optional(),
  storeId: z.string().trim().max(64).nullable().optional(),
});

export const billUpdateSchema = z.object({
  billNumber: z.string().trim().max(120).optional(),
  vendor: z.string().trim().min(1).max(160).optional(),
  billDate: dateInput.optional(),
  dueDate: dateInput.optional().nullable(),
  terms: z.string().trim().max(40).optional(),
  memo: z.string().trim().max(2000).optional(),
  status: z.enum(["OPEN", "PAID"]).optional(),
  // The day the bill was actually paid — set when marking PAID (default: now),
  // or to correct it afterward (e.g. backdating a bill migrated from another
  // POS well after the real payment date). Ignored while the bill stays OPEN.
  paidAt: dateInput.optional(),
  paymentMethod: paymentMethodSchema.optional(),
  shippingCents: z.number().int().min(0).optional(),
  minOrderFeeCents: z.number().int().min(0).optional(),
  dropShipFeeCents: z.number().int().min(0).optional(),
  processingFeeBps: z.number().int().min(0).max(10_000).optional(),
  processingFeeCents: z.number().int().min(0).optional(),
  earlyPayDiscountBps: z.number().int().min(0).max(10_000).optional(),
  vendorCreditCents: z.number().int().min(0).optional(),
  // Correct a mis-entered line: new quantity / unit cost per existing bill item.
  // A quantity change also adjusts stock and the linked PO's received amount.
  lines: z
    .array(
      z.object({
        id: z.string().min(1),
        quantity: z.number().int(),
        unitCostCents: z.number().int().min(0),
      }),
    )
    .optional(),
});

// Set the on-hand quantity of a product at a store (absolute value).
export const inventoryAdjustSchema = z.object({
  productId: z.string().min(1),
  storeId: z.string().min(1),
  quantity: z.number().int(),
});

export const vendorCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  contact: z.string().trim().max(120).default(""),
  email: z.string().trim().max(160).default(""),
  ccEmail: z.string().trim().max(500).default(""),
  repGroup: z.string().trim().max(120).default(""),
  techSupportPhone: z.string().trim().max(60).default(""),
  techSupportEmail: z.string().trim().max(160).default(""),
  phone: z.string().trim().max(60).default(""),
  address: z.string().trim().max(400).default(""),
  notes: z.string().trim().max(1000).default(""),
  freightMinimumCents: z.number().int().min(0).max(1_000_000_00).default(0),
  // Rebate this vendor pays back, in basis points (250 = 2.50%).
  rebateBps: z.number().int().min(0).max(10_000).default(0),
  strataBuyingGroup: z.boolean().default(false),
  usaFedBuyingGroup: z.boolean().default(false),
  usaFedRebateBps: z.number().int().min(0).max(10_000).default(0),
  hasOpenAccount: z.boolean().default(false),
});

export const vendorUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  contact: z.string().trim().max(120).optional(),
  email: z.string().trim().max(160).optional(),
  ccEmail: z.string().trim().max(500).optional(),
  repGroup: z.string().trim().max(120).optional(),
  techSupportPhone: z.string().trim().max(60).optional(),
  techSupportEmail: z.string().trim().max(160).optional(),
  phone: z.string().trim().max(60).optional(),
  address: z.string().trim().max(400).optional(),
  notes: z.string().trim().max(1000).optional(),
  freightMinimumCents: z.number().int().min(0).max(1_000_000_00).optional(),
  rebateBps: z.number().int().min(0).max(10_000).optional(),
  strataBuyingGroup: z.boolean().optional(),
  usaFedBuyingGroup: z.boolean().optional(),
  usaFedRebateBps: z.number().int().min(0).max(10_000).optional(),
  hasOpenAccount: z.boolean().optional(),
});

export const saleItemSchema = z.object({
  productId: z.string().min(1),
  quantity: z.number().int().min(1).max(9999),
  serialNumber: z.string().trim().max(200).default(""),
  discountCents: z.number().int().min(0).default(0),
  // Manual per-unit price set at the register (up or down). Omit to use the
  // product's catalog price.
  unitPriceCents: z.number().int().min(0).max(100_000_00).optional(),
});

// Street/city/state/zip, shared by anywhere the app collects a structured
// address (a customer's billing address, a ship-to location, an inline
// customer typed at the register). `address` — a single-line string — is
// composed from these server-side and kept only for consumers that still
// want plain text (invoice/receipt snapshots, search).
export const structuredAddressFields = {
  street: z.string().trim().max(200).default(""),
  city: z.string().trim().max(120).default(""),
  state: z.string().trim().max(2).default(""),
  zip: z.string().trim().max(12).default(""),
};
// Same, but for a partial-update schema: an omitted field is left untouched
// rather than reset to "" (see the note on productUpdateSchema above).
export const structuredAddressFieldsOptional = {
  street: z.string().trim().max(200).optional(),
  city: z.string().trim().max(120).optional(),
  state: z.string().trim().max(2).optional(),
  zip: z.string().trim().max(12).optional(),
};

export const saleCustomerSchema = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.string().trim().max(200).default(""),
  phone: z.string().trim().max(60).default(""),
  // `address` is a composed single-line fallback (used as-is by quotes/held
  // sales, which only ever snapshot text); the sales route — the only place
  // that actually creates/updates a Customer row from this — prefers the
  // structured fields below when present.
  address: z.string().trim().max(400).default(""),
  ...structuredAddressFields,
  company: z.string().trim().max(160).default(""),
});

// KY/TN delivery-based tax jurisdiction, sent by the register only for a
// store whose rate matches a known profile (see src/lib/taxJurisdiction.ts) —
// ignored server-side for every other store.
export const taxOverrideSchema = z.object({
  jurisdiction: z.enum(["KY", "TN"]),
  reason: z.string().trim().max(300).default(""),
});

// A line on a new sale/invoice. Unlike a quote or held cart, a negative quantity
// is allowed: it's an item coming back (takes its value off the total and puts
// it back in stock). Only managers/admins may use it — enforced in the route.
const saleCreateItemSchema = saleItemSchema.extend({
  quantity: z
    .number()
    .int()
    .min(-9999)
    .max(9999)
    .refine((n) => n !== 0, "Quantity can't be zero"),
});

export const saleCreateSchema = z.object({
  // Validate everything (stock, prices, UMRP, payments…) and stop before
  // writing — the register runs this before charging a card reader so a card
  // is never charged for a sale that would then be rejected.
  dryRun: z.boolean().default(false),
  items: z.array(saleCreateItemSchema).min(1),
  orderDiscountCents: z.number().int().min(0).default(0),
  shippingCents: z.number().int().min(0).default(0),
  // Card-processing surcharge, as a % (basis points) of the total — not
  // taxed, added on top. Invoice-only; the register doesn't offer it.
  ccFeeBps: z.number().int().min(0).max(10_000).default(0),
  deliveryMethod: z.enum(["PICKUP", "DELIVERY"]).default("PICKUP"),
  deliveryStreet: z.string().trim().max(200).default(""),
  deliveryCity: z.string().trim().max(120).default(""),
  deliveryState: z.string().trim().max(2).default(""),
  deliveryZip: z.string().trim().max(12).default(""),
  // Staff-initiated override of the auto-selected tax jurisdiction. Present
  // only when the operator explicitly changed it; logged with a reason.
  taxOverride: taxOverrideSchema.optional(),
  // A sale already taxed for a state this store has no rate profile for (e.g.
  // a website order taxed by the site's own checkout) — the cashier types the
  // exact amount collected and the state it belongs to; it replaces the
  // computed tax entirely rather than being calculated from a rate.
  manualTaxCents: z.number().int().min(0).optional(),
  taxState: z.string().trim().max(2).optional(),
  // Website-store only: the order number/id the website's own checkout
  // already assigned — free text, since these often start with letters — and/
  // or backdate it to when that website order actually happened (these are
  // often entered days or weeks later).
  websiteOrderNumber: z.string().trim().max(120).transform(cleanWebsiteOrderNumber).optional(),
  saleDate: z.string().trim().optional(),
  // ADMIN only: set this invoice's number directly instead of auto-numbering
  // the next one — for entering a historical invoice (e.g. migrated from
  // another POS) under its real original number. Must not collide with an
  // existing one.
  number: z.number().int().positive().optional(),
  // Omitted when saving an unpaid invoice for a terms customer.
  paymentMethod: paymentMethodSchema.optional(),
  tenderedCents: z.number().int().min(0).default(0),
  // Customer's check number, when paymentMethod / depositMethod is CHECK.
  checkNumber: z.string().trim().max(40).optional(),
  // The Stripe PaymentIntent a CARD payment was collected on (card reader).
  // Absent = card run on a standalone terminal and recorded by hand.
  stripePaymentIntentId: z.string().trim().max(80).optional(),
  // A deposit / part-payment taken at the register. The sale is saved as an
  // invoice with this recorded and a balance still due (unless it covers the
  // full total, in which case it settles the sale).
  depositCents: z.number().int().min(0).default(0),
  depositMethod: paymentMethodSchema.optional(),
  // Invoice form: nothing received yet — save as an unpaid invoice (needs a customer).
  leaveUnpaid: z.boolean().optional(),
  // Split tender — one or more payments taken at the register in a single
  // transaction (e.g. store credit + card for the rest). Overrides
  // paymentMethod / depositCents when present.
  payments: z
    .array(
      z.object({
        method: paymentMethodSchema,
        amountCents: z.number().int().min(1),
        tenderedCents: z.number().int().min(0).default(0),
        checkNumber: z.string().trim().max(40).optional(),
        stripePaymentIntentId: z.string().trim().max(80).optional(),
      }),
    )
    .max(4)
    .optional(),
  // Required when any payment (paymentMethod / depositMethod / a payments[]
  // entry) uses method "TRADE" — what's being traded in. Its value is
  // whatever that payment's amountCents resolves to; saving the sale creates
  // it as a new product and receives one unit into the selling store's
  // inventory.
  tradeIn: z
    .object({
      description: z.string().trim().min(1).max(300),
    })
    .optional(),
  // Staff credited with the sale. Omit to credit the signed-in operator.
  salespersonId: z.string().min(1).optional(),
  // Proof an admin's password was entered at this register (see
  // /api/auth/admin-override) — lets a non-admin operator use admin rights.
  adminOverrideToken: z.string().max(600).optional(),
  // ADMIN only: the store to ring the sale at (tax rate, snapshots, inventory).
  // Ignored for everyone else — they always sell from their assigned store.
  storeId: z.string().min(1).optional(),
  note: z.string().trim().max(500).optional().or(z.literal("")).transform((v) => (v ? v : undefined)),
  // Bill the invoice to a customer: either an existing id, or details to
  // match/auto-create by name.
  customerId: z.string().min(1).optional(),
  // One of that customer's ship-to locations, when they have several.
  customerLocationId: z.string().min(1).optional(),
  // A one-off ship-to address for this invoice only (typed in by hand). Shown on
  // the invoice as the ship-to location; the customer record is left alone.
  shipToAddress: z.string().trim().max(400).optional(),
  customer: saleCustomerSchema.optional(),
  // Edits made to an existing customer's details on the invoice form — saved
  // back onto the customer record when the invoice is saved.
  customerUpdates: z
    .object({
      company: z.string().trim().max(160),
      email: z.string().trim().max(200),
      phone: z.string().trim().max(60),
      address: z.string().trim().max(400),
    })
    .partial()
    .optional(),
});

// Record a payment (deposit, partial, or final) against an INVOICED sale.
// A price quote — same line-item shape as a sale, minus payment. items reuse
// saleItemSchema; serialNumber is simply ignored server-side for a quote.
export const quoteCreateSchema = z.object({
  adminOverrideToken: z.string().max(600).optional(),
  items: z.array(saleItemSchema).min(1),
  orderDiscountCents: z.number().int().min(0).default(0),
  shippingCents: z.number().int().min(0).default(0),
  note: z.string().trim().max(2000).default(""),
  storeId: z.string().min(1).optional(),
  customerId: z.string().min(1).optional(),
  customerLocationId: z.string().min(1).optional(),
  customer: saleCustomerSchema.partial().optional(),
  // Edits made to an existing customer on the quote form, saved back to them.
  customerUpdates: z
    .object({
      company: z.string().trim().max(160),
      email: z.string().trim().max(200),
      phone: z.string().trim().max(60),
      address: z.string().trim().max(400),
    })
    .partial()
    .optional(),
});

// A customer's ship-to / billing location.
export const customerLocationSchema = z.object({
  label: z.string().trim().min(1).max(120),
  ...structuredAddressFields,
  contact: z.string().trim().max(160).default(""),
  phone: z.string().trim().max(60).default(""),
  email: z.string().trim().max(200).default(""),
  active: z.boolean().default(true),
});
export const customerLocationUpdateSchema = customerLocationSchema.partial();

// Approve / reject / reopen a quote, or (set internally once the register
// finishes the resulting sale) mark it converted.
export const quoteStatusSchema = z.object({
  status: z.enum(["OPEN", "APPROVED", "REJECTED", "CONVERTED"]),
  convertedSaleId: z.string().min(1).optional(),
});

// Edit an open/approved/rejected quote's note, line items, and/or bill-to.
// Omit a field entirely to leave it untouched.
export const quoteEditSchema = z.object({
  note: z.string().trim().max(2000).optional(),
  // Swap a product, change quantity/price — same shape as saleEditSchema's
  // item editing.
  items: z.array(saleItemSchema).min(1).optional(),
  // Bill-to: send customerId (+ optional customerLocationId) to link an
  // existing customer, customerId: null to detach it, or `customer` for a
  // free-text one not in the directory yet.
  customerId: z.string().min(1).nullable().optional(),
  customerLocationId: z.string().min(1).nullable().optional(),
  customer: saleCustomerSchema.partial().optional(),
});

export const salePaymentSchema = z.object({
  paymentMethod: paymentMethodSchema,
  // The customer's check number, when paymentMethod is CHECK.
  checkNumber: z.string().trim().max(40).optional(),
  // Stripe PaymentIntent id when the balance was collected on a card reader.
  stripePaymentIntentId: z.string().trim().max(80).optional(),
  // Amount to apply. Omit to pay the whole remaining balance.
  amountCents: z.number().int().min(1).optional(),
  // The day the money was received. The sale only counts as revenue once it is
  // fully paid — on the date of the payment that clears the balance.
  paidAt: dateInput.optional(),
  tenderedCents: z.number().int().min(0).default(0),
  // A card charged elsewhere (the website's own checkout) — the pasted
  // receipt/reference, kept on the payment record instead of running a card here.
  note: z.string().trim().max(500).optional(),
});

// Edit an invoice's note, bill-to details and credited salesperson (does not
// touch line items / money).
export const saleEditSchema = z.object({
  // Admin only: renumber the invoice (must be unused — Sale.number is unique).
  number: z.number().int().min(1).max(2_000_000_000).optional(),
  // Admin only: the invoice date (YYYY-MM-DD).
  saleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  // Admin only: move the invoice to another store.
  storeId: z.string().min(1).optional(),
  note: z.string().trim().max(2000).optional(),
  customerNameSnapshot: z.string().trim().max(200).optional(),
  customerCompanySnapshot: z.string().trim().max(200).optional(),
  customerEmailSnapshot: z.string().trim().max(200).optional(),
  customerPhoneSnapshot: z.string().trim().max(60).optional(),
  customerAddressSnapshot: z.string().trim().max(500).optional(),
  // Reassign the sale's credited salesperson.
  salespersonId: z.string().min(1).optional(),
  // Replace the line items — swap a product, change quantity/price. Omit to
  // leave items untouched. Same shape as a sale's items (serialNumber is kept).
  items: z.array(saleItemSchema).min(1).optional(),
  // Flat shipping/delivery charge — not taxed, added straight to the total.
  shippingCents: z.number().int().min(0).optional(),
});

// Manager grants / adjusts a customer's store credit. amountCents is signed
// (+ adds credit, - removes it); the balance can never go below zero.
export const storeCreditAdjustSchema = z.object({
  amountCents: z.number().int().refine((n) => n !== 0, "Enter a non-zero amount"),
  reason: z.string().trim().max(500).default(""),
});

// Refund a sale (manager only). Omit amountCents to refund everything still
// refundable. method is where the money goes.
export const saleRefundSchema = z.object({
  amountCents: z.number().int().min(1).optional(),
  method: paymentMethodSchema,
  // The check number, when the refund is paid out by check.
  checkNumber: z.string().trim().max(40).optional(),
  restock: z.boolean().default(false),
  reason: z.string().trim().max(500).default(""),
  refundedAt: dateInput.optional(),
});

// A parked cart. Same shape as a sale minus payment; recalled later on another
// device to finish the sale.
export const heldSaleCreateSchema = z.object({
  items: z.array(saleItemSchema).min(1),
  label: z.string().trim().max(200).default(""),
  note: z.string().trim().max(500).default(""),
  orderDiscountCents: z.number().int().min(0).default(0),
  shippingCents: z.number().int().min(0).default(0),
  salespersonId: z.string().min(1).optional(),
  customerId: z.string().min(1).optional(),
  customer: saleCustomerSchema.partial().optional(),
});

// Payment terms a customer can be given; "" means due on receipt.
export const PAYMENT_TERMS = ["", "Due on receipt", "Net 15", "Net 30", "Net 45", "Net 60", "Net 90"] as const;
const paymentTermsSchema = z.enum(PAYMENT_TERMS);

const customerTaxFields = {
  taxExempt: z.boolean(),
  taxExemptCertNumber: z.string().trim().max(120),
  taxExemptState: z.string().trim().max(60),
  taxExemptReason: z.string().trim().max(60),
  customerType: z.string().trim().max(80),
  // ISO date or ""/null; the route converts to a Date. null/"" clears it.
  taxExemptExpiresAt: dateInput.nullable(),
  paymentTerms: paymentTermsSchema,
};

export const customerCreateSchema = z.object({
  name: z.string().trim().min(1).max(160),
  email: z.string().trim().max(200).default(""),
  phone: z.string().trim().max(60).default(""),
  ...structuredAddressFields,
  company: z.string().trim().max(160).default(""),
  notes: z.string().trim().max(1000).default(""),
  taxExempt: customerTaxFields.taxExempt.default(false),
  taxExemptCertNumber: customerTaxFields.taxExemptCertNumber.default(""),
  taxExemptState: customerTaxFields.taxExemptState.default(""),
  taxExemptReason: customerTaxFields.taxExemptReason.default(""),
  customerType: customerTaxFields.customerType.default(""),
  taxExemptExpiresAt: customerTaxFields.taxExemptExpiresAt.optional(),
  paymentTerms: customerTaxFields.paymentTerms.default(""),
});

export const customerUpdateSchema = z.object({
  name: z.string().trim().min(1).max(160).optional(),
  email: z.string().trim().max(200).optional(),
  phone: z.string().trim().max(60).optional(),
  ...structuredAddressFieldsOptional,
  company: z.string().trim().max(160).optional(),
  notes: z.string().trim().max(1000).optional(),
  taxExempt: customerTaxFields.taxExempt.optional(),
  taxExemptCertNumber: customerTaxFields.taxExemptCertNumber.optional(),
  taxExemptState: customerTaxFields.taxExemptState.optional(),
  taxExemptReason: customerTaxFields.taxExemptReason.optional(),
  customerType: customerTaxFields.customerType.optional(),
  taxExemptExpiresAt: customerTaxFields.taxExemptExpiresAt.optional(),
  paymentTerms: customerTaxFields.paymentTerms.optional(),
});

export const userCreateSchema = z.object({
  email: z.string().email(),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(8).max(200),
  role: z.enum(["CASHIER", "MANAGER", "ADMIN"]),
  // The store this employee is assigned to. Its tax rate applies to their sales.
  storeId: z.string().trim().min(1).optional().or(z.literal("")).transform((v) => (v ? v : undefined)),
});

export const userUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  password: z.string().min(8).max(200).optional(),
  role: z.enum(["CASHIER", "MANAGER", "ADMIN"]).optional(),
  active: z.boolean().optional(),
  // "" clears the assignment; a non-empty id sets it.
  storeId: z.string().trim().max(64).nullable().optional(),
});

export const storeCreateSchema = z.object({
  name: z.string().trim().min(1).max(120),
  taxRateBps: z.number().int().min(0).max(100000).default(0),
  address: z.string().trim().max(400).default(""),
  phone: z.string().trim().max(60).default(""),
  email: z.string().trim().max(160).default(""),
  active: z.boolean().default(true),
});

export const storeUpdateSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  taxRateBps: z.number().int().min(0).max(100000).optional(),
  address: z.string().trim().max(400).optional(),
  phone: z.string().trim().max(60).optional(),
  email: z.string().trim().max(160).optional(),
  active: z.boolean().optional(),
});

export const companyUpdateSchema = z.object({
  name: z.string().trim().max(160).default(""),
  legalName: z.string().trim().max(160).default(""),
  taxId: z.string().trim().max(60).default(""),
  address: z.string().trim().max(400).default(""),
  phone: z.string().trim().max(60).default(""),
  email: z.string().trim().max(160).default(""),
  website: z.string().trim().max(160).default(""),
});

export const shiftOpenSchema = z.object({
  openingFloatCents: z.number().int().min(0).default(0),
});

export const shiftCloseSchema = z.object({
  closingCountCents: z.number().int().min(0),
});

export const purchaseOrderCreateSchema = z.object({
  vendor: z.string().trim().min(1).max(120),
  note: z.string().trim().max(500).optional().or(z.literal("")).transform((v) => (v ? v : undefined)),
  // Optional: pick specific products (and quantities) for this PO.
  // Omit to include every item from this vendor on the invoice.
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        quantity: z.number().int().min(1).max(999999),
      }),
    )
    .min(1)
    .optional(),
});

export const purchaseOrderUpdateSchema = z.object({
  status: z.enum(["OPEN", "SENT", "PARTIAL", "RECEIVED", "CANCELLED"]).optional(),
  note: z.string().trim().max(500).optional(),
});

// ---- Full purchase-order form (standalone entry / edit) ----

const PO_STATUS = z.enum([
  "OPEN", "CLOSED", "SENT", "NOT_RECEIVED", "PARTIAL", "RECEIVED", "CANCELLED",
]);

const poCategoryLineSchema = z.object({
  category: z.string().trim().max(200).default(""),
  description: z.string().trim().max(1000).default(""),
  amountCents: z.number().int().default(0),
  customerProject: z.string().trim().max(200).default(""),
  klass: z.string().trim().max(200).default(""),
});

const poItemLineSchema = z.object({
  productId: z.string().min(1).nullish(),
  productService: z.string().trim().max(300).default(""),
  sku: z.string().trim().max(120).default(""),
  description: z.string().trim().max(1000).default(""),
  quantity: z.number().int().min(0).default(0),
  rateCents: z.number().int().min(0).default(0),
  customerProject: z.string().trim().max(200).default(""),
  klass: z.string().trim().max(200).default(""),
});

// Accepts an ISO datetime or a plain "YYYY-MM-DD".
const dateish = z
  .string()
  .trim()
  .refine((s) => !s || !Number.isNaN(Date.parse(s)), "Invalid date");

export const purchaseOrderFormSchema = z.object({
  vendor: z.string().trim().min(1).max(120),
  status: PO_STATUS.default("OPEN"),
  poNumber: z.string().trim().min(1).max(60).optional(),
  email: z.string().trim().max(300).default(""),
  ccBcc: z.string().trim().max(300).default(""),
  mailingAddress: z.string().trim().max(1000).default(""),
  shipTo: z.string().trim().max(200).default(""),
  shippingAddress: z.string().trim().max(1000).default(""),
  poDate: dateish.optional(),
  dueDate: dateish.optional().nullable(),
  terms: z.string().trim().max(40).default(""),
  shipVia: z.string().trim().max(200).default(""),
  storeName: z.string().trim().max(200).default(""),
  permitNumber: z.string().trim().max(120).default(""),
  messageToCustomer: z.string().trim().max(1000).default(""),
  poRef: z.string().trim().max(200).default(""),
  salesRep: z.string().trim().max(200).default(""),
  mobileNumber: z.string().trim().max(60).default(""),
  tags: z.array(z.string().trim().max(60)).max(50).default([]),
  messageToVendor: z.string().trim().max(2000).default(""),
  memo: z.string().trim().max(2000).default(""),
  shippingCents: z.number().int().min(0).default(0),
  dropShipFeeCents: z.number().int().min(0).default(0),
  taxCents: z.number().int().min(0).default(0),
  taxState: z.string().trim().toUpperCase().max(2).default(""),
  minOrderFeeCents: z.number().int().min(0).default(0),
  processingFeeBps: z.number().int().min(0).max(10_000).default(0),
  processingFeeCents: z.number().int().min(0).default(0),
  earlyPayDiscountBps: z.number().int().min(0).max(10_000).default(0),
  vendorCreditCents: z.number().int().min(0).default(0),
  categoryLines: z.array(poCategoryLineSchema).default([]),
  itemLines: z.array(poItemLineSchema).default([]),
});

// PATCH: every field optional, no defaults — a `{ status }`-only call and a
// full-form save both go through here.
export const purchaseOrderPatchSchema = z.object({
  vendor: z.string().trim().min(1).max(120).optional(),
  status: PO_STATUS.optional(),
  poNumber: z.string().trim().min(1).max(60).optional(),
  note: z.string().trim().max(500).optional(),
  email: z.string().trim().max(300).optional(),
  ccBcc: z.string().trim().max(300).optional(),
  mailingAddress: z.string().trim().max(1000).optional(),
  shipTo: z.string().trim().max(200).optional(),
  shippingAddress: z.string().trim().max(1000).optional(),
  poDate: dateish.optional(),
  dueDate: dateish.optional().nullable(),
  terms: z.string().trim().max(40).optional(),
  shipVia: z.string().trim().max(200).optional(),
  storeName: z.string().trim().max(200).optional(),
  permitNumber: z.string().trim().max(120).optional(),
  messageToCustomer: z.string().trim().max(1000).optional(),
  poRef: z.string().trim().max(200).optional(),
  salesRep: z.string().trim().max(200).optional(),
  mobileNumber: z.string().trim().max(60).optional(),
  tags: z.array(z.string().trim().max(60)).max(50).optional(),
  messageToVendor: z.string().trim().max(2000).optional(),
  memo: z.string().trim().max(2000).optional(),
  shippingCents: z.number().int().min(0).optional(),
  dropShipFeeCents: z.number().int().min(0).optional(),
  taxCents: z.number().int().min(0).optional(),
  taxState: z.string().trim().toUpperCase().max(2).optional(),
  minOrderFeeCents: z.number().int().min(0).optional(),
  processingFeeBps: z.number().int().min(0).max(10_000).optional(),
  processingFeeCents: z.number().int().min(0).optional(),
  earlyPayDiscountBps: z.number().int().min(0).max(10_000).optional(),
  vendorCreditCents: z.number().int().min(0).optional(),
  categoryLines: z.array(poCategoryLineSchema).optional(),
  itemLines: z.array(poItemLineSchema).optional(),
});

export const purchaseOrderBulkDeleteSchema = z.object({
  ids: z.array(z.string().min(1)).min(1).max(500),
});
