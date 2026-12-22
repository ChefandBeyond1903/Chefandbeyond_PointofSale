// Shared shapes for API responses used by client components.

export type Role = "CASHIER" | "MANAGER" | "ADMIN";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  storeId?: string | null;
  storeName?: string | null;
  storeTaxRateBps?: number | null;
}

export interface Store {
  id: string;
  name: string;
  taxRateBps: number;
  address: string;
  phone: string;
  email: string;
  active: boolean;
  createdAt?: string;
  _count?: { users: number; sales: number };
}

export interface Company {
  name: string;
  legalName: string;
  taxId: string;
  address: string;
  phone: string;
  email: string;
  website: string;
}

export interface Category {
  id: string;
  name: string;
  /** Shows as an icon tile on the register's home view. */
  favorite: boolean;
  /** Image for the register tile; "" falls back to the category's initial. */
  iconUrl: string;
  createdAt?: string;
  _count?: { products: number };
}

export interface Vendor {
  id: string;
  name: string;
  contact: string;
  email: string;
  ccEmail?: string;
  repGroup?: string;
  techSupportPhone?: string;
  techSupportEmail?: string;
  phone: string;
  address: string;
  notes: string;
  freightMinimumCents: number;
  rebateBps: number;
  /** Member of the Strata buying group. */
  strataBuyingGroup: boolean;
  /** Member of the USA-FED buying group (its rebate % is usaFedRebateBps). */
  usaFedBuyingGroup: boolean;
  usaFedRebateBps: number;
  /** We currently have an active open (net-terms) account with this vendor. */
  hasOpenAccount: boolean;
  createdAt?: string;
  productCount?: number;
  /** Distinct products from this vendor with on-hand stock > 0 (caller's store scope). */
  inStockProductCount?: number;
}

export interface Customer {
  id: string;
  name: string;
  email: string;
  phone: string;
  // address is composed server-side from street/city/state/zip — edit those,
  // not this.
  address: string;
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  company: string;
  notes: string;
  taxExempt: boolean;
  taxExemptCertNumber: string;
  taxExemptState: string;
  taxExemptReason?: string;
  customerType?: string;
  taxExemptExpiresAt: string | null;
  taxExemptDocPath: string;
  taxExemptDocName: string;
  paymentTerms: string;
  storeCreditCents: number;
  /** The store that created this customer (null = shared / legacy). */
  storeId?: string | null;
  createdAt?: string;
  _count?: { sales: number };
  /** Sum of unpaid invoices' balance (net of deposits). 0 = owes nothing. */
  openBalanceCents?: number;
  openInvoiceCount?: number;
  sales?: {
    id: string;
    number: number;
    totalCents: number;
    amountPaidCents?: number;
    refundedCents?: number;
    status?: string;
    paidAt?: string | null;
    dueDate?: string | null;
    createdAt: string;
    /** Which ship-to location this sale was billed to ("" = the customer's main address). */
    customerLocationSnapshot?: string;
  }[];
  storeCreditLedger?: StoreCreditEntry[];
  /** Extra ship-to / billing locations, when this customer has more than one. */
  locations?: CustomerLocation[];
}

export interface CustomerLocation {
  id: string;
  label: string;
  address: string;
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  contact: string;
  phone: string;
  email: string;
  active?: boolean;
}

export interface StoreCreditEntry {
  id: string;
  amountCents: number;
  kind: "ISSUE" | "ADJUST" | "REFUND" | "SPEND";
  reason: string;
  saleId: string | null;
  createdAt: string;
  createdBy?: { id: string; name: string } | null;
}

export interface Product {
  id: string;
  name: string;
  sku: string;
  barcode: string | null;
  /** Omitted by the product list endpoint unless it's called with detail=1. */
  description?: string | null;
  modelNumber?: string;
  priceCents: number;
  costCents: number;
  umrpCents: number;
  trackStock: boolean;
  /** On-hand at the requesting user's store (total across stores for an admin). */
  stock: number;
  /** Every physical store's on-hand (Website excluded) — informational only,
   *  shown on the register next to the item. */
  storeStock?: { storeId: string; storeName: string; quantity: number }[];
  active: boolean;
  favorite: boolean;
  vendor: string;
  /** Doesn't count toward its vendor's rebate, even though the vendor otherwise pays one. */
  excludeFromRebate: boolean;
  /** Buying group this product is bought through: "STRATA", "USAFED", or "" to follow its vendor. */
  buyingGroup: "" | "STRATA" | "USAFED";
  /** Flag as low when total on-hand is at or below this (0 = off). */
  reorderPoint?: number;
  /** How many to order when low (0 = suggest enough to get back above the point). */
  reorderQty?: number;
  categoryId: string | null;
  category: { id: string; name: string } | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface InventoryRow {
  productId: string;
  name: string;
  sku: string;
  modelNumber?: string;
  vendor: string;
  trackStock: boolean;
  active: boolean;
  byStore: Record<string, number>; // storeId -> quantity
  total: number;
}

export interface InventorySnapshot {
  stores: { id: string; name: string; active: boolean }[];
  rows: InventoryRow[];
  /** Store the caller may adjust ("" / null = admin, any store). */
  editableStoreId: string | null;
  canAdjust: boolean;
}

export interface HeldSaleLine {
  productId: string;
  quantity: number;
  unitPriceCents: number;
  discountCents: number;
}

export interface HeldSaleSummary {
  id: string;
  label: string;
  note: string;
  customerName: string;
  itemCount: number;
  approxTotalCents: number;
  salespersonName: string | null;
  createdByName: string;
  createdAt: string;
}

export interface HeldSaleDetail {
  heldSale: {
    id: string;
    label: string;
    note: string;
    orderDiscountCents: number;
    shippingCents: number;
    salespersonId: string | null;
    customerId: string | null;
    customerName: string;
    customerEmail: string;
    customerPhone: string;
    customerAddress: string;
    customerCompany: string;
    items: HeldSaleLine[];
  };
  /** The still-existing products referenced by the held lines, for rebuilding the cart. */
  products: Product[];
}

export interface SaleItem {
  id: string;
  productId: string;
  nameSnapshot: string;
  skuSnapshot: string;
  vendorSnapshot: string;
  serialNumber?: string;
  unitPriceCents: number;
  unitCostCents: number;
  quantity: number;
  discountCents: number;
  taxRateBps: number;
  lineTotalCents: number;
  // Only present on the single-invoice GET — the product's current vendor,
  // used as a fallback when this item's snapshot predates the product having
  // one (so setting a vendor after the sale still unblocks raising a PO).
  product?: { vendor: string };
}

export type PurchaseOrderStatus =
  | "OPEN"
  | "CLOSED"
  | "SENT"
  | "NOT_RECEIVED"
  | "PARTIAL"
  | "RECEIVED"
  | "CANCELLED";

export interface PurchaseOrderItem {
  id: string;
  productId: string | null;
  nameSnapshot: string;
  skuSnapshot: string;
  description: string;
  quantity: number;
  receivedQuantity: number;
  unitCostCents: number;
  lineCostCents: number;
  customerProject: string;
  klass: string;
  sortOrder: number;
}

export type BillStatus = "OPEN" | "PAID";

export interface BillItem {
  id: string;
  poItemId: string | null;
  productId: string | null;
  nameSnapshot: string;
  skuSnapshot: string;
  quantity: number;
  unitCostCents: number;
  lineCostCents: number;
}

export interface Bill {
  id: string;
  billNumber: string;
  vendor: string;
  billDate: string;
  dueDate: string | null;
  terms: string;
  memo: string;
  status: BillStatus;
  paidAt: string | null;
  paymentMethod: string;
  subtotalCents: number;
  shippingCents: number;
  minOrderFeeCents: number;
  dropShipFeeCents: number;
  processingFeeBps: number;
  processingFeeCents: number;
  earlyPayDiscountBps: number;
  vendorCreditCents: number;
  storeId: string | null;
  poId: string | null;
  createdAt: string;
  po?: { id: string; poNumber: string } | null;
  store?: { id: string; name: string } | null;
  createdBy?: { id: string; name: string } | null;
  items?: BillItem[];
  _count?: { items: number };
}

export type ExpenseStatus = "PAID" | "UNPAID";

export interface Expense {
  id: string;
  category: string;
  payee: string;
  amountCents: number;
  expenseDate: string;
  memo: string;
  status: ExpenseStatus;
  paymentMethod: string;
  storeId: string | null;
  store?: { id: string; name: string } | null;
  poId?: string | null;
  createdBy?: { id: string; name: string } | null;
  createdAt: string;
}

export type RecurFrequency = "WEEKLY" | "MONTHLY" | "QUARTERLY" | "YEARLY";

export interface RecurringExpense {
  id: string;
  category: string;
  payee: string;
  amountCents: number;
  memo: string;
  status: ExpenseStatus;
  paymentMethod: string;
  frequency: RecurFrequency;
  nextDate: string;
  active: boolean;
  storeId: string | null;
  store?: { id: string; name: string } | null;
  createdAt: string;
}

export interface PurchaseOrderCategoryLine {
  id: string;
  category: string;
  description: string;
  amountCents: number;
  customerProject: string;
  klass: string;
  sortOrder: number;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  vendor: string;
  status: PurchaseOrderStatus;
  subtotalCents: number;
  shippingCents: number;
  dropShipFeeCents: number;
  taxCents: number;
  /** State (2-letter) the vendor's tax was charged for. */
  taxState?: string;
  minOrderFeeCents: number;
  processingFeeBps: number;
  processingFeeCents: number;
  earlyPayDiscountBps: number;
  vendorCreditCents: number;
  note: string | null;
  storeId?: string | null;

  email: string;
  ccBcc: string;
  mailingAddress: string;
  shipTo: string;
  shippingAddress: string;
  poDate: string;
  dueDate: string | null;
  terms?: string;
  shipVia: string;
  storeName: string;
  permitNumber: string;
  messageToCustomer: string;
  poRef: string;
  salesRep: string;
  mobileNumber: string;
  tags: string; // JSON array string
  messageToVendor: string;
  memo: string;

  saleId: string | null;
  createdAt: string;
  createdBy?: { id: string; name: string };
  sale?: { id: string; number: number; createdAt?: string } | null;
  items?: PurchaseOrderItem[];
  categoryLines?: PurchaseOrderCategoryLine[];
  bills?: {
    id: string;
    billNumber: string;
    status: string;
    subtotalCents: number;
    paidAt: string | null;
    paymentMethod: string;
  }[];
  expenses?: { id: string; category: string; amountCents: number; memo: string; status: ExpenseStatus }[];
  _count?: { items: number; bills?: number };
}

/** One vendor's slice of an invoice, ready to become a PO. */
export interface InvoiceVendor {
  vendor: string;
  quantity: number;
  costCents: number;
  letter: string;
  poNumber: string;
  hasPo: boolean;
}

export interface InvoiceDetail {
  sale: Sale & { purchaseOrders: PurchaseOrder[] };
  vendors: InvoiceVendor[];
  unassignedQty: number;
}

export interface SalePayment {
  id: string;
  amountCents: number;
  method: string; // CASH / CARD / CHECK / CREDIT, or a custom method
  checkNumber: string;
  paidAt: string;
  isDeposit: boolean;
  note: string;
  createdAt: string;
  createdBy?: { id: string; name: string } | null;
  // Set when collected on a Stripe Terminal card reader.
  stripePaymentIntentId?: string | null;
  cardBrand?: string;
  cardLast4?: string;
}

export interface SaleRefund {
  id: string;
  amountCents: number;
  method: string; // CASH / CARD / CHECK / CREDIT, or a custom method
  checkNumber: string;
  restocked: boolean;
  reason: string;
  refundedAt: string;
  createdAt: string;
  createdBy?: { id: string; name: string } | null;
}

export interface Sale {
  id: string;
  number: number;
  // Website store only: the order number/id the website's own checkout assigned.
  websiteOrderNumber?: string;
  status: string;
  subtotalCents: number;
  listSubtotalCents: number;
  discountCents: number;
  taxCents: number;
  taxRateBps: number;
  shippingCents: number;
  ccFeeBps: number;
  ccFeeCents: number;
  totalCents: number;
  paymentMethod: string; // a method code, "SPLIT", or ""
  checkNumber?: string;
  tenderedCents: number;
  changeCents: number;
  note: string | null;
  termsSnapshot?: string;
  dueDate?: string | null;
  paidAt?: string | null;
  amountPaidCents?: number;
  payments?: SalePayment[];
  emailLogs?: {
    id: string;
    toEmail: string;
    status: "SENT" | "FAILED";
    error: string;
    createdAt: string;
    sentBy: { name: string } | null;
  }[];
  refundedCents?: number;
  refunds?: SaleRefund[];
  customerTaxExemptSnapshot?: boolean;
  createdAt: string;
  storeId?: string | null;
  storeNameSnapshot?: string;
  storeAddressSnapshot?: string;
  storePhoneSnapshot?: string;
  storeEmailSnapshot?: string;
  cashier?: { id: string; name: string };
  salespersonId?: string | null;
  salesperson?: { id: string; name: string } | null;
  customer?: { id: string; name: string } | Customer | null;
  customerId?: string | null;
  customerNameSnapshot?: string;
  customerCompanySnapshot?: string;
  customerEmailSnapshot?: string;
  customerPhoneSnapshot?: string;
  customerAddressSnapshot?: string;
  customerBillingAddressSnapshot?: string;
  customerLocationSnapshot?: string;
  // KY/TN delivery-based tax jurisdiction. Blank on sales rung at a store
  // outside that scheme (see src/lib/taxJurisdiction.ts).
  deliveryMethod?: string; // "PICKUP" | "DELIVERY"
  deliveryStreet?: string;
  deliveryCity?: string;
  deliveryState?: string;
  deliveryZip?: string;
  taxJurisdiction?: string; // "KY" | "TN" | ""
  taxOverridden?: boolean;
  // Customer's delivery-receipt signature. The actual image is fetched
  // separately (private storage) via /api/sales/[id]/signature — these
  // fields just say whether one's on file and who/when.
  deliverySignedAt?: string | null;
  deliverySignedName?: string;
  items: SaleItem[];
}

export interface TaxOverrideLog {
  id: string;
  saleId: string;
  sale?: { id: string; number: number } | null;
  fromJurisdiction: string;
  toJurisdiction: string;
  reason: string;
  changedById: string;
  changedBy?: { id: string; name: string } | null;
  createdAt: string;
}

export interface TaxByStateJurisdiction {
  grossSalesCents: number;
  taxableSalesCents: number;
  taxCollectedCents: number;
  saleCount: number;
}

export interface TaxByStateReport {
  range: { from: string; to: string };
  scope: { allStores: boolean; storeName: string | null; noStoreAssigned: boolean };
  stores: { id: string; name: string }[];
  ky: TaxByStateJurisdiction;
  tn: TaxByStateJurisdiction;
  unassigned: TaxByStateJurisdiction;
  // Every other state a sale was manually tagged with (a website order taxed
  // elsewhere), one entry per state, sorted alphabetically.
  otherStates: (TaxByStateJurisdiction & { state: string })[];
  // KY + TN + every other state + unassigned, combined.
  total: TaxByStateJurisdiction;
  // Tax-exempt sales grouped by the customer's exemption reason.
  exemptByReason: { reason: string; saleCount: number; grossSalesCents: number }[];
  // Every counted sale, by invoice number.
  sales: {
    id: string;
    number: number;
    websiteOrderNumber: string;
    invoiceDate: string;
    paidAt: string | null;
    customer: string;
    store: string;
    jurisdiction: string;
    exemptReason: string;
    grossCents: number;
    taxCents: number;
    totalCents: number;
  }[];
  overrides: TaxOverrideLog[];
}

export interface QuoteItem {
  id: string;
  productId: string;
  nameSnapshot: string;
  skuSnapshot: string;
  unitPriceCents: number;
  quantity: number;
  discountCents: number;
  taxRateBps: number;
  lineTotalCents: number;
}

export type QuoteStatus = "OPEN" | "APPROVED" | "REJECTED" | "CONVERTED";

export interface Quote {
  id: string;
  number: number;
  status: QuoteStatus;
  subtotalCents: number;
  listSubtotalCents: number;
  discountCents: number;
  taxCents: number;
  taxRateBps: number;
  shippingCents: number;
  totalCents: number;
  note: string;
  storeId?: string | null;
  storeNameSnapshot?: string;
  customerId?: string | null;
  customer?: { id: string; name: string } | null;
  customerNameSnapshot?: string;
  customerCompanySnapshot?: string;
  customerEmailSnapshot?: string;
  customerPhoneSnapshot?: string;
  customerAddressSnapshot?: string;
  customerLocationSnapshot?: string;
  createdById?: string;
  createdBy?: { id: string; name: string };
  convertedSaleId?: string | null;
  convertedSale?: { id: string; number: number; status: string } | null;
  convertedAt?: string | null;
  createdAt: string;
  items: QuoteItem[];
}

export interface QuoteDetail {
  quote: Quote;
  products: Product[];
}

export interface Shift {
  id: string;
  openingFloatCents: number;
  closingCountCents: number | null;
  status: "OPEN" | "CLOSED";
  openedAt: string;
  closedAt: string | null;
}

export interface ShiftStats {
  saleCount: number;
  totalCents: number;
  cashSalesCents: number;
  expectedDrawerCents: number;
}

export interface ManagedUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  active: boolean;
  createdAt: string;
  storeId: string | null;
  store?: { id: string; name: string; taxRateBps: number } | null;
  createdById?: string | null;
  createdBy?: { id: string; name: string } | null;
  _count?: { sales: number };
  /** Whether the requesting user is allowed to edit this row. */
  editable?: boolean;
}

export interface OverviewWindow {
  count: number;
  grossCents: number;
  profitCents: number;
  itemsSold: number;
}

export interface AdminOverview {
  generatedAt: string;
  sales: { today: OverviewWindow; week: OverviewWindow; month: OverviewWindow };
  month: {
    /** Gross profit incl. the profit of sales later refunded this month. */
    grossProfitCents: number;
    expensesCents: number;
    /** Vendor rebates received this month — income, added to net profit. */
    rebatesCents: number;
    cardFeeCents: number;
    /** Margin taken back out by refunds — deducted from gross profit. */
    refundedProfitCents: number;
    netProfitCents: number;
    /** This month's operating expenses grouped by how they were paid. */
    expensesByPaymentMethod: { method: string; amountCents: number; count: number }[];
  };
  payables: {
    openBills: { count: number; amountCents: number };
    overdueBills: { count: number; amountCents: number };
    openPurchaseOrders: number;
    overduePurchaseOrders: { count: number; amountCents: number };
  };
  receivables: {
    unpaidInvoices: { count: number; amountCents: number };
    overdueInvoices: { count: number; amountCents: number };
    depositsHeldCents: number;
  };
  purchaseOrdersDue: {
    id: string;
    poNumber: string;
    vendor: string;
    dueDate: string;
    totalCents: number;
    overdue: boolean;
  }[];
  operations: {
    heldTickets: number;
    outOfStock: number;
    activeProducts: number;
    totalProducts: number;
  };
  directory: { vendors: number; customers: number; staff: number; stores: number };
  byStore: { label: string; grossCents: number; profitCents: number }[];
  topProducts: { productId: string; name: string; sku: string; quantity: number; revenueCents: number }[];
  recentSales: {
    id: string;
    number: number;
    createdAt: string;
    totalCents: number;
    store: string;
    who: string;
  }[];
  recentExpenses: {
    id: string;
    category: string;
    payee: string;
    amountCents: number;
    expenseDate: string;
    store: string;
  }[];
}

export interface ProfitRow {
  key: string;
  label: string;
  saleCount: number;
  netCents: number; // ex-tax revenue after discounts
  costCents: number;
  profitCents: number;
  marginPct: number;
}

export interface ReportSummary {
  range: { from: string; to: string };
  scope: {
    allStores: boolean;
    storeId: string | null;
    storeName: string | null;
    /** Non-admin caller isn't assigned to a store — nothing to report. */
    noStoreAssigned?: boolean;
  };
  stores: { id: string; name: string }[];
  /** Cashier view: money figures stripped, only top products + invoices. */
  limited: boolean;
  totals: {
    saleCount: number;
    grossCents: number;
    subtotalCents: number;
    taxCents: number;
    discountCents: number;
    costCents: number;
    profitCents: number;
    marginPct: number;
    itemsSold: number;
    averageSaleCents: number;
    /** Operating expenses in the period (0 for the cashier view). Excludes card fees. */
    expensesCents: number;
    /** Vendor rebates received in the period — income (0 for the cashier view). */
    rebatesCents: number;
    /** Total of card-paid sales in the period. */
    cardSalesCents: number;
    /** 3% card-processing fee on those card sales — tracked on its own. */
    cardFeeCents: number;
    /** Total cash refunded in the period (any method) — informational. */
    refundsCents: number;
    /**
     * Profit taken back out by refunds: the margin given back, plus the cost of
     * any goods not restocked. Shown as its own line and deducted from gross
     * profit. `profitCents` already includes fully-refunded sales so this nets.
     */
    refundedProfitCents: number;
    /** Store credit customers currently hold — a liability (not date-scoped). */
    storeCreditOutstandingCents: number;
    /** Gross profit minus refunded profit, operating expenses and card fees, plus vendor rebates. */
    netProfitCents: number;
  };
  /** Operating expenses grouped by category, largest first. */
  expensesByCategory: { category: string; amountCents: number }[];
  /** Vendor rebates received, grouped by vendor, largest first. */
  rebatesByVendor: { source: string; vendor: string; amountCents: number }[];
  /** Operating expenses grouped by how they were paid, largest first. */
  expensesByPaymentMethod: { method: string; amountCents: number; count: number }[];
  byStore: ProfitRow[];
  byStaff: ProfitRow[];
  byPaymentMethod: { method: string; count: number; totalCents: number }[];
  topProducts: { productId: string; name: string; sku: string; quantity: number; revenueCents: number }[];
  /** Every product sold in the period, grouped by its category, largest first. */
  topCategories: {
    category: string;
    quantity: number;
    revenueCents: number;
    items: { productId: string; name: string; sku: string; quantity: number; revenueCents: number }[];
  }[];
  recentSales: {
    id: string;
    number: number;
    createdAt: string;
    cashier: string;
    salesperson: string;
    store: string;
    storeId: string | null;
    customer: string;
    paymentMethod: string;
    itemCount: number;
    totalCents: number;
    profitCents: number;
  }[];
  receivables: {
    count: number;
    amountCents: number;
    depositsHeldCents: number;
    overdueCount: number;
  };
  unpaidInvoices: {
    id: string;
    number: number;
    invoicedAt: string;
    dueDate: string | null;
    terms: string;
    customer: string;
    totalCents: number;
    paidCents: number;
    balanceCents: number;
    overdue: boolean;
  }[];
}

export interface SalesByVendorReport {
  range: { from: string; to: string };
  scope: {
    allStores: boolean;
    storeName: string | null;
    noStoreAssigned: boolean;
  };
  stores: { id: string; name: string }[];
  rows: {
    vendor: string;
    /** Buying group this row's sales were bought through ("" = none). */
    group: "" | "STRATA" | "USAFED";
    quantity: number;
    revenueCents: number;
    costCents: number;
    rebateBps: number;
    rebateCents: number;
    items: {
      productId: string;
      name: string;
      sku: string;
      quantity: number;
      revenueCents: number;
      excludedFromRebate: boolean;
    }[];
  }[];
  totals: {
    quantity: number;
    revenueCents: number;
    costCents: number;
    rebateCents: number;
  };
}

export interface PurchasesByVendorReport {
  range: { from: string; to: string };
  scope: {
    allStores: boolean;
    storeName: string | null;
    noStoreAssigned: boolean;
  };
  stores: { id: string; name: string }[];
  rows: PurchasesByVendorRow[];
  totals: PurchasesByVendorTotals;
  strata: { rows: PurchasesByVendorRow[]; totals: PurchasesByVendorTotals };
  usaFed: { rows: PurchasesByVendorRow[]; totals: PurchasesByVendorTotals };
  other: { rows: PurchasesByVendorRow[]; totals: PurchasesByVendorTotals };
}

export interface PurchasesByVendorRow {
  vendor: string;
  billCount: number;
  paidCents: number;
  bills: {
    id: string;
    billNumber: string;
    poId: string | null;
    poNumber: string | null;
    poDate: string;
    dueDate: string | null;
    paidAt: string | null;
    amountCents: number;
    /** This bill's rebate basis is less than its total — an excluded item, shipping cost, or both. */
    hasRebateAdjustment: boolean;
    discountCents: number;
  }[];
  rebateBps: number;
  rebateCents: number;
  discountCents: number;
  strataBuyingGroup: boolean;
  usaFedBuyingGroup: boolean;
  /** Which buying group this row's purchases were made through ("" = none). */
  group: "" | "STRATA" | "USAFED";
  hasOpenAccount: boolean;
}

export interface PurchasesByVendorTotals {
  billCount: number;
  paidCents: number;
  rebateCents: number;
  discountCents: number;
}

export interface InventoryValuationItem {
  productId: string;
  name: string;
  sku: string;
  quantity: number;
  costCents: number;
  retailCents: number;
}

export interface InventoryValuationRow {
  vendor: string;
  productCount: number;
  quantity: number;
  costCents: number;
  retailCents: number;
  items: InventoryValuationItem[];
}

export interface InventoryValuation {
  generatedAt: string;
  scope: { allStores: boolean; storeId: string | null; storeName: string | null };
  stores: { id: string; name: string }[];
  byVendor: InventoryValuationRow[];
  totals: {
    productCount: number;
    quantity: number;
    costCents: number;
    retailCents: number;
  };
}

/** A rebate a vendor paid us — income on the P&L. */
export interface VendorRebate {
  id: string;
  /** "VENDOR" (paid directly) or the buying group that paid it — "STRATA" / "USAFED". */
  source: string;
  vendor: string;
  amountCents: number;
  /** A whole calendar day (read in UTC). */
  receivedDate: string;
  memo: string;
  storeId: string | null;
  store: { id: string; name: string } | null;
  createdBy: { id: string; name: string };
  createdAt: string;
}
