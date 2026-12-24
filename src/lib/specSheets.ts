import "server-only";
import { PDFDocument } from "pdf-lib";
import { searchWebsite } from "@/lib/websiteCatalog";

// Spec sheets for quote items, taken from the product pages on chefandbeyond.com
// and appended to the quote PDF. Only the storefront / its file storage are fetched.

const SITE = "https://www.chefandbeyond.com";
const ALLOWED_HOSTS = new Set(["www.chefandbeyond.com", "chefandbeyond.com", "qkpihdompnozdcqrllnz.supabase.co"]);
const MAX_SHEETS = 25;
const MAX_SHEET_BYTES = 15 * 1024 * 1024;

export type SpecSheet = { sku: string; url: string; bytes: Uint8Array };
export type SpecSheetResult = { sheets: SpecSheet[]; missing: string[] };

async function getText(url: string): Promise<string | null> {
  try {
    const r = await fetch(url, {
      headers: { "user-agent": "CB-POS spec sheets" },
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    return r.ok ? await r.text() : null;
  } catch {
    return null;
  }
}

/** Pull the "Spec Sheet" file link out of a storefront product page. */
function specUrlFromHtml(html: string): string | null {
  // The page embeds its data as (possibly backslash-escaped) JSON.
  const re = /"label\\*":\\*"([^"\\]*spec[^"\\]*)\\*",\\*"url\\*":\\*"([^"\\]+)/i;
  const m = re.exec(html);
  return m ? m[2] : null;
}

function absolute(u: string): URL | null {
  try {
    const url = new URL(u, SITE);
    return url.protocol === "https:" && ALLOWED_HOSTS.has(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

async function specUrlForSku(sku: string): Promise<string | null> {
  const slug = sku.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (slug) {
    const html = await getText(`${SITE}/product/${encodeURIComponent(slug)}`);
    const u = html && specUrlFromHtml(html);
    if (u) return u;
  }
  // Slug didn't line up with the SKU — find the product through site search.
  try {
    const hits = await searchWebsite(sku);
    const hit = hits.find((h) => h.sku.toLowerCase() === sku.toLowerCase());
    if (hit) {
      const html = await getText(`${SITE}/product/${hit.slug}`);
      return (html && specUrlFromHtml(html)) || null;
    }
  } catch {
    /* fall through */
  }
  return null;
}

async function downloadPdf(url: URL): Promise<Uint8Array | null> {
  try {
    const r = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(30000) });
    if (!r.ok) return null;
    const len = Number(r.headers.get("content-length") ?? 0);
    if (len > MAX_SHEET_BYTES) return null;
    const buf = new Uint8Array(await r.arrayBuffer());
    if (buf.length > MAX_SHEET_BYTES) return null;
    // %PDF
    return buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46 ? buf : null;
  } catch {
    return null;
  }
}

/** Download the spec sheet PDF for each SKU (one per distinct file). */
export async function fetchSpecSheets(skus: string[]): Promise<SpecSheetResult> {
  const unique = [...new Set(skus.map((s) => s.trim()).filter(Boolean))].slice(0, MAX_SHEETS);
  const found = await Promise.all(
    unique.map(async (sku) => {
      const raw = await specUrlForSku(sku);
      const url = raw ? absolute(raw) : null;
      const bytes = url ? await downloadPdf(url) : null;
      return { sku, url: url?.toString() ?? "", bytes };
    }),
  );
  const sheets: SpecSheet[] = [];
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const f of found) {
    if (!f.bytes) {
      missing.push(f.sku);
      continue;
    }
    if (seen.has(f.url)) continue; // two items sharing one sheet
    seen.add(f.url);
    sheets.push({ sku: f.sku, url: f.url, bytes: f.bytes });
  }
  return { sheets, missing };
}

/** Append every spec sheet's pages after the quote's own pages. */
export async function appendSpecSheets(pdf: Uint8Array, sheets: SpecSheet[]): Promise<Uint8Array> {
  if (sheets.length === 0) return pdf;
  const doc = await PDFDocument.load(pdf);
  for (const s of sheets) {
    try {
      const src = await PDFDocument.load(s.bytes, { ignoreEncryption: true });
      const pages = await doc.copyPages(src, src.getPageIndices());
      pages.forEach((p) => doc.addPage(p));
    } catch {
      /* a sheet pdf-lib can't read is skipped rather than failing the quote */
    }
  }
  return doc.save();
}
