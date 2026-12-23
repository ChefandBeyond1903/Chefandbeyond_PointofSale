import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { formatMoney, formatBps } from "@/lib/money";
import { LOGO_PNG_BASE64, LOGO_ASPECT } from "@/lib/logoPng";
import type { EmailCompany } from "@/lib/invoiceEmail";
import { consignmentTerms } from "@/lib/consignment";

export type PdfConsignment = {
  number: number;
  agreementDate: Date;
  commissionBps: number;
  notes: string;
  consignor: { name: string; phone: string; email: string; address: string };
  items: { modelNumber: string; description: string; quantity: number; priceCents: number }[];
};

const GREEN = rgb(61 / 255, 139 / 255, 47 / 255);
const INK = rgb(31 / 255, 38 / 255, 43 / 255);
const GRAY = rgb(115 / 255, 125 / 255, 133 / 255);
const BORDER = rgb(209 / 255, 214 / 255, 217 / 255);
const WHITE = rgb(1, 1, 1);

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

/** A letter-size consignment agreement: parties, item schedule, commission, terms, signatures. */
export async function buildConsignmentPdf(c: PdfConsignment, company: EmailCompany): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const logo = await pdf.embedPng(Buffer.from(LOGO_PNG_BASE64, "base64"));
  const W = 612;
  const H = 792;
  const L = 46;
  const R = 566;
  let page!: PDFPage;

  const text = (t: string, x: number, top: number, size: number, f = font, color = INK) =>
    page.drawText(clean(t), { x, y: H - top, size, font: f, color });
  const textRight = (t: string, xr: number, top: number, size: number, f = font, color = INK) => {
    const s = clean(t);
    page.drawText(s, { x: xr - f.widthOfTextAtSize(s, size), y: H - top, size, font: f, color });
  };
  const rect = (x: number, top: number, w: number, h: number, fill?: typeof GREEN, border = false) =>
    page.drawRectangle({
      x,
      y: H - top - h,
      width: w,
      height: h,
      ...(fill ? { color: fill } : {}),
      ...(border ? { borderColor: BORDER, borderWidth: 0.75 } : {}),
    });
  const hline = (x1: number, x2: number, top: number, color = BORDER, t = 0.75) =>
    page.drawLine({ start: { x: x1, y: H - top }, end: { x: x2, y: H - top }, thickness: t, color });

  const newPage = () => {
    page = pdf.addPage([W, H]);
  };
  newPage();

  // Header
  text((company?.name || "Chef and Beyond").toUpperCase().replace(/\bAND\b/, "&"), L, 54, 15, bold);
  let top = 67;
  for (const l of [company?.legalName, company?.address, company?.phone, company?.email].filter(Boolean) as string[]) {
    for (const w of wrap(l, font, 8.5, 270)) {
      text(w, L, top, 8.5, font, GRAY);
      top += 11;
    }
  }
  const logoW = 134;
  page.drawImage(logo, { x: R - logoW, y: H - 41 - logoW / LOGO_ASPECT, width: logoW, height: logoW / LOGO_ASPECT });
  textRight("CONSIGNMENT AGREEMENT", R, 112, 13, bold);

  const dateText = c.agreementDate.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  const metaBox = (x: number, label: string, value: string) => {
    rect(x, 122, 108, 33, undefined, true);
    rect(x, 122, 108, 15, GREEN);
    const lw = bold.widthOfTextAtSize(label, 7.5);
    text(label, x + 54 - lw / 2, 133, 7.5, bold, WHITE);
    const vw = bold.widthOfTextAtSize(clean(value), 8.5);
    text(value, x + 54 - vw / 2, 150, 8.5, bold);
  };
  metaBox(344, "AGREEMENT NO.", `CON-${c.number}`);
  metaBox(458, "DATE", dateText);

  // Consignor + commission boxes
  const boxW = 252;
  const consignorLines = [
    c.consignor.name,
    ...c.consignor.address.split(/\r?\n/).map((s) => s.trim()).filter(Boolean),
    ...(c.consignor.phone ? [`Phone: ${c.consignor.phone}`] : []),
    ...(c.consignor.email ? [c.consignor.email] : []),
  ].flatMap((l, i) => wrap(l, i === 0 ? bold : font, 9, boxW - 14).map((w) => ({ w, strong: i === 0 })));
  const pct = formatBps(c.commissionBps);
  const commLines = [
    { w: `Store commission: ${pct}`, strong: true },
    { w: `Consignor receives: ${formatBps(10000 - c.commissionBps)} of the sale price`, strong: false },
  ];
  const boxH = Math.max(60, 30 + (Math.max(consignorLines.length, commLines.length) - 1) * 12 + 9);
  const infoBox = (x: number, label: string, lines: { w: string; strong: boolean }[]) => {
    rect(x, 173, boxW, boxH, undefined, true);
    rect(x, 173, boxW, 15, GREEN);
    text(label, x + 7, 184, 7.5, bold, WHITE);
    lines.forEach((l, i) => text(l.w, x + 7, 203 + i * 12, 9, l.strong ? bold : font));
  };
  infoBox(L, "CONSIGNOR", consignorLines);
  infoBox(314, "COMMISSION", commLines);

  // Item schedule
  const rateR = 490;
  const amtR = 560;
  const drawHead = (t: number) => {
    rect(L, t, R - L, 17, GREEN);
    text("MODEL #", 52, t + 12, 8, bold, WHITE);
    text("DESCRIPTION", 154, t + 12, 8, bold, WHITE);
    text("QTY", 400, t + 12, 8, bold, WHITE);
    text("PRICE", 462, t + 12, 8, bold, WHITE);
    text("TOTAL", 530, t + 12, 8, bold, WHITE);
  };
  let headTop = 173 + boxH + 14;
  drawHead(headTop);
  let baseline = headTop + 34;
  for (const it of c.items) {
    const modelLines = wrap(it.modelNumber || "-", bold, 8.5, 92);
    const descLines = wrap(it.description, font, 8.5, 235);
    const n = Math.max(modelLines.length, descLines.length, 1);
    if (baseline + n * 11 + 6 > H - 70) {
      newPage();
      headTop = 46;
      drawHead(headTop);
      baseline = headTop + 34;
    }
    modelLines.forEach((w, i) => text(w, 52, baseline + i * 11, 8.5, bold));
    descLines.forEach((w, i) => text(w, 154, baseline + i * 11, 8.5));
    text(String(it.quantity), 405, baseline, 9);
    textRight(formatMoney(it.priceCents), rateR, baseline, 9);
    textRight(formatMoney(it.priceCents * it.quantity), amtR, baseline, 9, bold);
    const last = baseline + (n - 1) * 11;
    hline(L, R, last + 11, BORDER, 0.5);
    baseline = last + 28;
  }
  const total = c.items.reduce((s, it) => s + it.priceCents * it.quantity, 0);
  textRight("TOTAL ASKING PRICE", rateR, baseline - 3, 8, bold);
  textRight(formatMoney(total), amtR, baseline - 3, 10.5, bold, GREEN);
  let y = baseline + 24;

  // Terms
  const ensure = (need: number) => {
    if (y + need > H - 40) {
      newPage();
      y = 56;
    }
  };
  ensure(40);
  text("TERMS", L, y, 9, bold, GREEN);
  y += 14;
  consignmentTerms(pct).forEach((t, i) => {
    const lines = wrap(`${i + 1}. ${t}`, font, 8.5, R - L - 6);
    ensure(lines.length * 11 + 4);
    lines.forEach((l) => {
      text(l, L + 4, y, 8.5);
      y += 11;
    });
    y += 3;
  });
  if (c.notes.trim()) {
    ensure(40);
    y += 4;
    text("NOTES", L, y, 8, bold, GRAY);
    y += 12;
    for (const l of wrap(c.notes.trim(), font, 8.5, R - L)) {
      ensure(12);
      text(l, L, y, 8.5);
      y += 11;
    }
  }

  // Signatures
  ensure(78);
  y += 30;
  hline(L, 270, y, INK);
  hline(326, 566, y, INK);
  text(`Consignor: ${c.consignor.name}`, L, y + 11, 8, bold, GRAY);
  text("Chef and Beyond (authorized representative)", 326, y + 11, 8, bold, GRAY);
  y += 32;
  hline(L, 170, y, INK);
  hline(326, 430, y, INK);
  text("Date", L, y + 11, 8, bold, GRAY);
  text("Date", 326, y + 11, 8, bold, GRAY);

  return pdf.save();
}
