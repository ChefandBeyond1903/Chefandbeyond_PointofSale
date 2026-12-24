import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatBps, formatMoney } from "@/lib/money";
import { INVOICE_FINE_PRINT } from "@/lib/invoiceFinePrint";
import { invoiceParties, type PartyBlock } from "@/lib/invoiceParties";
import { LOGO_PNG_BASE64, LOGO_ASPECT } from "@/lib/logoPng";
import {
  balanceDueCents,
  dateOnly,
  invoiceLabel,
  type EmailCompany,
  type EmailSale,
} from "@/lib/invoiceEmail";
import { modelFromSku } from "@/lib/modelNumber";
import { QUOTE_TERMS, QUOTE_TERMS_TITLE } from "@/lib/quoteTerms";
import { supabaseAdmin } from "@/lib/supabase";
import { DELIVERY_SIGNATURE_BUCKET } from "@/lib/storage";

const RED = rgb(61 / 255, 139 / 255, 47 / 255); // logo green (name kept from the old red design)
const GREEN = rgb(0.239, 0.545, 0.184);
const WHITE = rgb(1, 1, 1);
const GRAY = rgb(0.42, 0.45, 0.5);
const RULE = rgb(0.85, 0.86, 0.88);
const INK = rgb(0.12, 0.14, 0.18);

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

/** The signature PNG from private storage, or null if it can't be read. */
async function loadSignature(path: string): Promise<Uint8Array | null> {
  try {
    const { data, error } = await supabaseAdmin().storage.from(DELIVERY_SIGNATURE_BUCKET).download(path);
    if (error || !data) throw error ?? new Error("empty download");
    return new Uint8Array(await data.arrayBuffer());
  } catch (err) {
    // The invoice must still print; the "Signed by" line is drawn regardless.
    console.error("Could not load delivery signature", path, err);
    return null;
  }
}

/** A letter-size PDF of one invoice. Returns the raw bytes. */
export async function buildInvoicePdf(
  sale: EmailSale,
  company: EmailCompany,
  /** Render a quote instead: "QUOTE Q-n", valid-until, estimated total, no due date / payments. */
  quote?: { validUntil: Date; finePrint: string },
): Promise<Uint8Array> {
  const isQuote = !!quote;
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(Buffer.from(LOGO_PNG_BASE64, "base64"));

  const W = 612;
  const H = 792;
  const M = 40;
  const right = W - M;
  let page!: PDFPage;
  let y = 0;

  const text = (t: string, x: number, size: number, f = font, color = INK) =>
    page.drawText(clean(t), { x, y, size, font: f, color });
  const textRight = (t: string, xr: number, size: number, f = font, color = INK) => {
    const c = clean(t);
    page.drawText(c, { x: xr - f.widthOfTextAtSize(c, size), y, size, font: f, color });
  };

  // Table columns.
  const modelX = M + 8;
  const descX = M + 112;
  const qtyR = right - 158;
  const rateR = right - 86;
  const amtR = right - 8;
  const descW = qtyR - 34 - descX;

  const drawHead = () => {
    page.drawRectangle({ x: M, y: y - 7, width: right - M, height: 22, color: RED });
    text("MODEL #", modelX, 8.5, bold, WHITE);
    text("DESCRIPTION", descX, 8.5, bold, WHITE);
    textRight("QTY", qtyR, 8.5, bold, WHITE);
    textRight("RATE", rateR, 8.5, bold, WHITE);
    textRight("AMOUNT", amtR, 8.5, bold, WHITE);
    y -= 26;
  };

  const newPage = (first = false) => {
    page = pdf.addPage([W, H]);
    y = H - 44;
    if (first) return;
    page.drawRectangle({ x: 0, y: H - 10, width: W, height: 10, color: RED });
    text(`${isQuote ? "Quote" : "Invoice"} ${invoiceLabel(sale)} (continued)`, M, 10, bold, GRAY);
    y -= 26;
  };
  const ensure = (needed: number) => {
    if (y - needed < M + 20) newPage();
  };

  newPage(true);

  // Top: our details on the left, logo on the right.
  const storeName = sale.storeNameSnapshot || company?.name || "Chef and Beyond";
  const address = sale.storeAddressSnapshot || company?.address || "";
  const phone = sale.storePhoneSnapshot || company?.phone || "";
  const logoW = 190;
  const logoH = logoW / LOGO_ASPECT;
  page.drawImage(logo, { x: right - logoW, y: y - logoH + 12, width: logoW, height: logoH });
  text(storeName, M, 10.5, bold);
  y -= 14;
  for (const l of [address, phone, company?.email, company?.website].filter(Boolean) as string[]) {
    for (const w of wrap(l, font, 9.5, 240)) {
      text(w, M, 9.5);
      y -= 12.5;
    }
  }
  y = Math.min(y, H - 44 - logoH + 12) - 22;

  // Bill to / Ship to on the left, invoice number box on the right.
  const { bill, ship } = invoiceParties(sale);
  const partyTop = y;
  const colW = 150;
  const drawParty = (title: string, p: PartyBlock, x: number): number => {
    let yy = partyTop;
    page.drawText(title, { x, y: yy, size: 9, font: bold, color: INK });
    yy -= 15;
    const lines: [string, PDFFont][] = [];
    if (p.business) lines.push([p.business, bold]);
    if (p.label) lines.push([p.label, font]);
    if (p.contact) lines.push([`Attn: ${p.contact}`, font]);
    if (p.phone) lines.push([p.phone, font]);
    if (p.address) lines.push([p.address, font]);
    for (const [l, f] of lines) {
      for (const w of wrap(l, f, 9.5, colW)) {
        page.drawText(w, { x, y: yy, size: 9.5, font: f, color: INK });
        yy -= 12.5;
      }
    }
    return yy;
  };
  const billEnd = drawParty("BILL TO", bill, M);
  const shipEnd = drawParty("SHIP TO", ship, M + colW + 14);

  const bx = 372;
  const band = (label: string, h: number, top: number, parts: [string, string][]) => {
    page.drawRectangle({ x: bx, y: top - h, width: right - bx, height: h, color: RED });
    let xx = bx + 8;
    const ty = top - h / 2 - 4;
    if (label) {
      page.drawText(label, { x: xx, y: ty, size: 13, font: bold, color: WHITE });
      return;
    }
    for (const [k, v] of parts) {
      page.drawText(k, { x: xx, y: ty, size: 8.5, font: bold, color: WHITE });
      xx += bold.widthOfTextAtSize(k, 8.5) + 4;
      page.drawText(clean(v), { x: xx, y: ty, size: 8.5, font, color: WHITE });
      xx += font.widthOfTextAtSize(clean(v), 8.5) + 12;
    }
  };
  const created = sale.createdAt.toLocaleDateString("en-US", { timeZone: "America/Chicago" });
  const terms = sale.termsSnapshot || (sale.dueDate ? "" : "Due on receipt");
  const dueText = sale.dueDate ? dateOnly(sale.dueDate) : created;
  band(
    isQuote ? `QUOTE ${invoiceLabel(sale)}` : `INVOICE ${invoiceLabel(sale).replace(/^#/, "")}`,
    28,
    partyTop + 12,
    [],
  );
  if (quote) {
    band("", 24, partyTop - 20, [
      ["DATE", created],
      ["VALID UNTIL", quote.validUntil.toLocaleDateString("en-US", { timeZone: "America/Chicago" })],
    ]);
  } else {
    band("", 24, partyTop - 20, [["DATE", created], ...(terms ? ([["TERMS", terms]] as [string, string][]) : [])]);
    band("", 24, partyTop - 50, [["DUE DATE", dueText]]);
  }
  let boxEnd = partyTop - (isQuote ? 44 : 74);
  if (sale.customerTaxExemptSnapshot) {
    page.drawText("Tax-exempt sale", { x: bx + 2, y: boxEnd - 10, size: 9, font, color: GRAY });
    boxEnd -= 16;
  }
  y = Math.min(billEnd, shipEnd, boxEnd) - 14;
  page.drawRectangle({ x: M, y, width: bx - M - 8, height: 4, color: RED });
  y -= 24;

  if (sale.note) {
    for (const w of wrap(sale.note, font, 9, right - M)) {
      ensure(12);
      text(w, M, 9, font, GRAY);
      y -= 12;
    }
    y -= 6;
  }

  // Items table.
  ensure(70);
  drawHead();
  for (const it of sale.items) {
    const net = it.unitPriceCents * it.quantity - it.discountCents;
    const modelLines = it.skuSnapshot ? wrap(modelFromSku(it.skuSnapshot), bold, 9.5, descX - modelX - 8) : [];
    const lines = wrap(it.nameSnapshot, font, 9.5, descW);
    const subs: string[] = [];
    if (it.discountCents > 0) subs.push(`Discount on this line: - ${formatMoney(it.discountCents)}`);
    if (it.serialNumber) subs.push(`S/N: ${it.serialNumber}`);
    const h = Math.max(modelLines.length, lines.length) * 12.5 + subs.length * 11 + 12;
    if (y - h < M + 20) {
      newPage();
      drawHead();
    }
    modelLines.forEach((l, i) => page.drawText(l, { x: modelX, y: y - i * 12.5, size: 9.5, font: bold, color: INK }));
    lines.forEach((l, i) => page.drawText(l, { x: descX, y: y - i * 12.5, size: 9.5, font, color: INK }));
    textRight(String(it.quantity), qtyR, 9.5);
    textRight(formatMoney(it.unitPriceCents), rateR, 9.5);
    textRight(formatMoney(net), amtR, 9.5);
    y -= Math.max(modelLines.length, lines.length) * 12.5;
    for (const s of subs) {
      text(s, descX, 8, font, GRAY);
      y -= 11;
    }
    y -= 4;
    page.drawLine({ start: { x: M, y: y + 2 }, end: { x: right, y: y + 2 }, thickness: 0.5, color: RULE });
    y -= 10;
  }

  // Totals (right) with the fine print beside them (left), like the sample.
  const balance = balanceDueCents(sale);
  const paid = sale.amountPaidCents ?? 0;
  const tRows: [string, string][] = [["SUBTOTAL", formatMoney(sale.subtotalCents)]];
  if (sale.discountCents !== 0) tRows.push(["DISCOUNT", `-${formatMoney(sale.discountCents)}`]);
  tRows.push([
    `TAX${sale.taxRateBps ? ` (${formatBps(sale.taxRateBps)}${isQuote ? " est." : ""})` : isQuote ? " (est.)" : ""}`,
    formatMoney(sale.taxCents),
  ]);
  if (sale.shippingCents > 0) tRows.push(["SHIPPING", formatMoney(sale.shippingCents)]);
  tRows.push(["TOTAL", formatMoney(sale.totalCents)]);
  if (sale.status === "INVOICED" && paid > 0) tRows.push(["PAID", `-${formatMoney(paid)}`]);

  const fineW = 270;
  const fine = wrap(quote?.finePrint ?? INVOICE_FINE_PRINT, font, 8, fineW);
  // What the customer saves versus list price (same figure as the printed copy and the email).
  const listSub = sale.listSubtotalCents || sale.subtotalCents;
  const savedCents = listSub - (sale.subtotalCents - sale.discountCents);
  const totalsH = tRows.length * 17 + 20 + 34 + (savedCents > 0 ? 22 : 0);
  const fineH = fine.length * 10.5 + 8;
  ensure(Math.max(totalsH, fineH) + 10);
  y -= 6;
  const blockTop = y;

  const tx = 340;
  for (const [label, value] of tRows) {
    text(label, tx + 4, 9.5);
    textRight(value, amtR, 9.5);
    y -= 17;
  }
  y -= 10;
  const owing = !isQuote && balance > 0;
  page.drawRectangle({ x: tx, y: y - 12, width: right - tx, height: 32, color: owing || isQuote ? RED : GREEN });
  page.drawText(isQuote ? "ESTIMATED TOTAL" : owing ? "TOTAL DUE" : "PAID IN FULL", {
    x: tx + 8, y: y - 1, size: 10, font, color: WHITE,
  });
  textRight(formatMoney(owing ? balance : sale.totalCents), amtR + 2, 15, bold, WHITE);
  let totalsEnd = y - 24;
  if (savedCents > 0) {
    y -= 30;
    textRight(
      `${isQuote ? "You save" : "You saved"} ${formatMoney(savedCents)}${
        listSub > 0 ? ` (${Math.round((savedCents / listSub) * 100)}% off)` : ""
      }`,
      amtR + 2,
      10,
      bold,
      GREEN,
    );
    totalsEnd = y - 8;
  }

  y = blockTop;
  for (const l of fine) {
    text(l, M, 8, font, INK);
    y -= 10.5;
  }
  y = Math.min(y, totalsEnd) - 14;

  // Proof the customer received the item(s): signature, name and time.
  if (!isQuote && sale.deliverySignaturePath && sale.deliverySignedAt) {
    const bytes = await loadSignature(sale.deliverySignaturePath);
    const image = bytes ? await pdf.embedPng(bytes) : null;
    const size = image?.scaleToFit(220, 56);
    ensure((size?.height ?? 0) + 60);
    text("Customer received the item(s):", M, 9.5, font, GRAY);
    y -= 8;
    if (image && size) {
      y -= size.height;
      page.drawImage(image, { x: M, y, width: size.width, height: size.height });
    }
    y -= 12;
    const when = sale.deliverySignedAt.toLocaleString("en-US", { timeZone: "America/Chicago" });
    const by = sale.deliverySignedName ? `Signed by ${sale.deliverySignedName}` : "Signed";
    text(`${by} — ${when}`, M, 8.5, font, GRAY);
    y -= 22;
  }

  ensure(16);
  text(isQuote ? "Thank you for your interest!" : "Thank you for your business!", M, 10, bold, RED);

  // Terms & conditions in fine print across the full width; runs onto more
  // pages if it needs to.
  if (isQuote) {
    const block = (t: string, f: PDFFont, size: number, indent = 0) => {
      for (const w of wrap(t, f, size, right - M - indent)) {
        ensure(size + 2);
        text(w, M + indent, size, f, INK);
        y -= size + 2;
      }
    };
    y -= 22;
    ensure(40);
    block(QUOTE_TERMS_TITLE, bold, 8);
    for (const s of QUOTE_TERMS) {
      y -= 4;
      ensure(24); // keep a heading with its first line
      block(s.heading, bold, 7);
      for (const b of s.bullets ?? []) block(`· ${b}`, font, 6.5, 6);
      for (const p of s.paragraphs ?? []) {
        block(p, font, 6.5);
        y -= 2;
      }
    }
  }

  return pdf.save();
}
