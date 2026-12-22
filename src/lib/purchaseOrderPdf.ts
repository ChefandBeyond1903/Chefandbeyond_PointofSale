import { modelFromSku } from "@/lib/modelNumber";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatMoney } from "@/lib/money";
import { LOGO_PNG_BASE64, LOGO_ASPECT } from "@/lib/logoPng";
import type { EmailCompany } from "@/lib/invoiceEmail";

export type PdfPurchaseOrder = {
  poNumber: string;
  /** Who created the PO — printed in the header. */
  createdBy?: { name: string } | null;
  vendor: string;
  poDate: Date;
  /** From the Vendor record (not the PO's own mailing address, which is ours). */
  vendorContact: string;
  vendorAddress: string;
  vendorPhone: string;
  shipTo: string;
  shippingAddress: string;
  shippingCents: number;
  dropShipFeeCents: number;
  taxCents: number;
  minOrderFeeCents?: number;
  processingFeeCents?: number;
  earlyPayDiscountBps?: number;
  vendorCreditCents?: number;
  messageToVendor: string;
  items: {
    quantity: number;
    nameSnapshot: string;
    skuSnapshot: string;
    description: string;
    unitCostCents: number;
    lineCostCents: number;
  }[];
  /** The invoice this PO was raised from, if any — printed as "Order ref". */
  sale?: { number: number; websiteOrderNumber: string | null } | null;
  /** Shipping straight to a customer rather than to one of our stores. */
  dropShip: boolean;
};

const RED = rgb(61 / 255, 139 / 255, 47 / 255); // logo green (name kept from the old red design)
const INK = rgb(31 / 255, 38 / 255, 43 / 255);
const GRAY = rgb(115 / 255, 125 / 255, 133 / 255);
const BORDER = rgb(209 / 255, 214 / 255, 217 / 255);
const WHITE = rgb(1, 1, 1);

// pdf-lib's built-in fonts only encode WinAnsi — swap anything outside it.
const clean = (s: string) =>
  s
    .replace(/[−–]/g, "-")
    .replace(/×/g, "x")
    .replace(/[^\x20-\x7E\xA0-\xFF—‘’“”•…]/g, "?");

function wrap(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of clean(text).split(/\r?\n/)) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= maxWidth) line = next;
      else {
        if (line) out.push(line);
        line = word;
      }
    }
    out.push(line);
  }
  return out;
}

const poDateText = (d: Date) =>
  d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export function orderRefOf(sale: PdfPurchaseOrder["sale"]): string {
  return sale ? sale.websiteOrderNumber || `#${sale.number}` : "";
}

/** A letter-size PDF of one purchase order, laid out like the vendor-facing PO template. */
export async function buildPurchaseOrderPdf(po: PdfPurchaseOrder, company: EmailCompany): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(Buffer.from(LOGO_PNG_BASE64, "base64"));

  const W = 612;
  const H = 792;
  const L = 46;
  const R = 566;
  let page!: PDFPage;

  // All coordinates below are measured down from the top edge of the page.
  const text = (t: string, x: number, top: number, size: number, f = font, color = INK) =>
    page.drawText(clean(t), { x, y: H - top, size, font: f, color });
  const textRight = (t: string, xr: number, top: number, size: number, f = font, color = INK) => {
    const c = clean(t);
    page.drawText(c, { x: xr - f.widthOfTextAtSize(c, size), y: H - top, size, font: f, color });
  };
  const textCenter = (t: string, xc: number, top: number, size: number, f = font, color = INK) => {
    const c = clean(t);
    page.drawText(c, { x: xc - f.widthOfTextAtSize(c, size) / 2, y: H - top, size, font: f, color });
  };
  const rect = (x: number, top: number, w: number, h: number, opts: { fill?: typeof RED; border?: boolean }) =>
    page.drawRectangle({
      x,
      y: H - top - h,
      width: w,
      height: h,
      ...(opts.fill ? { color: opts.fill } : {}),
      ...(opts.border ? { borderColor: BORDER, borderWidth: 0.75 } : {}),
    });
  const hline = (x1: number, x2: number, top: number, color = BORDER, thickness = 0.75) =>
    page.drawLine({ start: { x: x1, y: H - top }, end: { x: x2, y: H - top }, thickness, color });

  const newPage = () => {
    page = pdf.addPage([W, H]);
  };
  newPage();

  // Header: company block left, logo right, title + PO number / date boxes below it.
  text((company?.name || "Chef and Beyond").toUpperCase().replace(/\bAND\b/, "&"), L, 54, 15, bold);
  let top = 67;
  for (const l of [company?.legalName, company?.address, company?.phone, company?.email].filter(Boolean) as string[]) {
    for (const w of wrap(l, font, 8.5, 270)) {
      text(w, L, top, 8.5, font, GRAY);
      top += 11;
    }
  }
  const logoW = 134;
  const logoH = logoW / LOGO_ASPECT;
  page.drawImage(logo, { x: R - logoW, y: H - 41 - logoH, width: logoW, height: logoH });
  textRight("PURCHASE ORDER", R, 112, 13, bold);

  const metaBox = (x: number, label: string, value: string) => {
    rect(x, 122, 108, 33, { border: true });
    rect(x, 122, 108, 15, { fill: RED });
    textCenter(label, x + 54, 133, 7.5, bold, WHITE);
    textCenter(value, x + 54, 150, 8.5, bold);
  };
  if (po.createdBy?.name) {
    // Shrink long names so they stay inside the box.
    const nm = po.createdBy.name;
    const size = nm.length > 18 ? 7 : 8.5;
    rect(230, 122, 108, 33, { border: true });
    rect(230, 122, 108, 15, { fill: RED });
    textCenter("CREATED BY", 284, 133, 7.5, bold, WHITE);
    textCenter(nm, 284, 150, size, bold);
  }
  metaBox(344, "P.O. NO.", po.poNumber);
  metaBox(458, "DATE", poDateText(po.poDate));

  // Vendor / Ship to boxes.
  const boxW = 252;
  const vendorLines = [
    po.vendor,
    ...(po.vendorContact.trim() ? [po.vendorContact.trim()] : []),
    ...po.vendorAddress.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
    ...(po.vendorPhone.trim() ? [`Phone: ${po.vendorPhone.trim()}`] : []),
  ];
  const shipName = po.shipTo.trim();
  const shipLines = [
    ...(shipName ? [shipName] : []),
    ...po.shippingAddress.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
  ];
  const boxLines = (lines: string[]) =>
    lines.flatMap((l, i) => wrap(l, i === 0 ? bold : font, 9, boxW - 14).map((w) => ({ w, strong: i === 0 })));
  const vLines = boxLines(vendorLines);
  const sLines = boxLines(shipLines.length ? shipLines : ["—"]);
  const boxH = Math.max(75, 30 + (Math.max(vLines.length, sLines.length) - 1) * 12 + 9);
  const infoBox = (x: number, label: string, lines: { w: string; strong: boolean }[]) => {
    rect(x, 173, boxW, boxH, { border: true });
    rect(x, 173, boxW, 15, { fill: RED });
    text(label, x + 7, 184, 7.5, bold, WHITE);
    lines.forEach((l, i) => text(l.w, x + 7, 203 + i * 12, 9, l.strong ? bold : font));
  };
  infoBox(L, "VENDOR", vLines);
  infoBox(314, po.dropShip ? "SHIP TO — DROP-SHIP TO CUSTOMER" : "SHIP TO", sLines);

  // Items table.
  const colDesc = 154;
  const rateR = 490;
  const amtR = 560;
  const qtyC = 413.5;
  const drawHead = (headTop: number) => {
    rect(L, headTop, R - L, 17, { fill: RED });
    text("MODEL #", 52, headTop + 12, 8, bold, WHITE);
    text("DESCRIPTION", colDesc, headTop + 12, 8, bold, WHITE);
    text("QTY", 400, headTop + 12, 8, bold, WHITE);
    text("RATE", 469, headTop + 12, 8, bold, WHITE);
    text("AMOUNT", 525, headTop + 12, 8, bold, WHITE);
  };
  let headTop = 173 + boxH + 12;
  drawHead(headTop);
  let baseline = headTop + 17 + 17;
  for (const it of po.items) {
    // Model # from the SKU (or the line's own text when it has no SKU); the
    // description is the line's description, falling back to the product name
    // on older lines that stored the name where the model now goes.
    const model = it.skuSnapshot ? modelFromSku(it.skuSnapshot) : it.nameSnapshot;
    const desc = it.description || (it.nameSnapshot !== model ? it.nameSnapshot : "");
    const modelLines = wrap(model, bold, 8.5, 92);
    const descLines = wrap(desc, font, 8.5, 235).map((w) => ({ w, f: font }));
    const rowH = Math.max(descLines.length, modelLines.length, 1) * 11 + 6;
    if (baseline + rowH > H - 90) {
      newPage();
      headTop = 46;
      drawHead(headTop);
      baseline = headTop + 17 + 17;
    }
    modelLines.forEach((w, i) => text(w, 52, baseline + i * 11, 8.5, bold, INK));
    descLines.forEach((l, i) => text(l.w, colDesc, baseline + i * 11, 8.5, l.f, INK));
    textCenter(String(it.quantity), qtyC, baseline, 9);
    textRight(formatMoney(it.unitCostCents), rateR, baseline, 9);
    textRight(formatMoney(it.lineCostCents), amtR, baseline, 9, bold);
    const last = baseline + (Math.max(descLines.length, modelLines.length, 1) - 1) * 11;
    hline(L, R, last + 11, BORDER, 0.5);
    baseline = last + 11 + 17;
  }

  // Totals (right) with the message to the vendor alongside (left).
  const itemsTotal = po.items.reduce((s, it) => s + it.lineCostCents, 0);
  const minOrderFee = po.minOrderFeeCents ?? 0;
  const processingFee = po.processingFeeCents ?? 0;
  const credit = po.vendorCreditCents ?? 0;
  const discount = Math.round((Math.max(0, itemsTotal - credit) * (po.earlyPayDiscountBps ?? 0)) / 10_000);
  const total =
    itemsTotal + po.shippingCents + po.dropShipFeeCents + po.taxCents + minOrderFee + processingFee - discount - credit;
  const extras: [string, number][] = [];
  if (po.shippingCents > 0) extras.push(["SHIPPING", po.shippingCents]);
  if (po.dropShipFeeCents > 0) extras.push(["DROP-SHIP FEE", po.dropShipFeeCents]);
  if (minOrderFee > 0) extras.push(["MINIMUM ORDER FEE", minOrderFee]);
  if (processingFee > 0) extras.push(["PROCESSING FEE", processingFee]);
  if (po.taxCents > 0) extras.push(["TAX", po.taxCents]);
  if (discount > 0) extras.push(["EARLY-PAY DISCOUNT", -discount]);
  if (credit > 0) extras.push(["VENDOR CREDIT", -credit]);

  const msgLines = po.messageToVendor.trim() ? wrap(po.messageToVendor.trim(), font, 8.5, 330) : [];
  const totalsH = 14 + extras.length * 14 + 8 + 14 + 6;
  const msgH = msgLines.length ? 14 + msgLines.length * 11 + 4 : 0;
  if (baseline - 16 + Math.max(totalsH, msgH) + 90 > H - 40) {
    newPage();
    baseline = 60;
  }

  let tTop = baseline - 3; // first totals baseline (sample: 14 below the last row separator)
  const lineLabel = (label: string, value: string, f: PDFFont, size: number, color = INK) => {
    textRight(label, rateR, tTop, size === 9.5 ? 8.5 : size - 1.5, bold, color === RED ? RED : INK);
    textRight(value, amtR, tTop, size, f, color);
  };
  lineLabel("SUBTOTAL", formatMoney(itemsTotal), bold, 9.5);
  for (const [label, cents] of extras) {
    tTop += 14;
    lineLabel(label, formatMoney(cents), bold, 9);
  }
  tTop += 8;
  hline(396, R, tTop);
  tTop += 14;
  lineLabel("TOTAL", formatMoney(total), bold, 11.5, RED);

  if (msgLines.length) {
    let mTop = baseline - 3;
    text("MESSAGE TO VENDOR", L, mTop, 8, bold, GRAY);
    mTop += 13;
    for (const l of msgLines) {
      text(l, L, mTop, 8.5, font, INK);
      mTop += 11;
    }
    tTop = Math.max(tTop, mTop);
  }

  // Approval line + footer note.
  const sigTop = tTop + 50;
  hline(L, 256, sigTop, INK);
  hline(306, 446, sigTop, INK);
  text("Approved By", L, sigTop + 11, 8, bold, GRAY);
  text("Date", 306, sigTop + 11, 8, bold, GRAY);
  const ref = orderRefOf(po.sale);
  const note =
    `${ref ? `Order ref ${ref} — please` : "Please"} confirm stock and pricing by reply, ` +
    `and include the PO number on all correspondence and BOLs.`;
  let nTop = sigTop + 30;
  for (const l of wrap(note, font, 7.5, R - L)) {
    text(l, L, nTop, 7.5, font, GRAY);
    nTop += 10;
  }

  return pdf.save();
}
