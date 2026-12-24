import "server-only";

// Look-up of products on the public chefandbeyond.com storefront, so the POS
// can add one on demand instead of carrying the whole 80,000-item catalog.
// Only the fixed storefront host is ever fetched; the slug is validated.

const SITE = "https://www.chefandbeyond.com";

export type WebsiteHit = {
  slug: string;
  sku: string;
  name: string;
  priceCents: number;
};

export type WebsiteProduct = WebsiteHit & { brand: string; description: string | null };

const decode = (s: string) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9][a-z0-9._-]{0,120}$/i.test(slug);
}

async function getHtml(path: string): Promise<string> {
  const res = await fetch(SITE + path, {
    headers: { "user-agent": "CB-POS catalog lookup" },
    cache: "no-store",
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error("Website responded " + res.status);
  return res.text();
}

/** Search the storefront; returns the first page of matching product cards. */
export async function searchWebsite(q: string): Promise<WebsiteHit[]> {
  const html = await getHtml("/search?q=" + encodeURIComponent(q));
  const re =
    /([A-Z0-9][^<>\s]*)<\/p><a class="[^"]*" href="\/product\/([^"]+)">([^<]+)<\/a>[\s\S]*?<span class="font-display[^"]*">\$([\d,]+\.\d\d)<\/span>/g;
  const out: WebsiteHit[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    if (!isValidSlug(m[2])) continue;
    out.push({
      sku: m[1],
      slug: m[2],
      name: decode(m[3]).trim(),
      priceCents: Math.round(Number(m[4].replace(/,/g, "")) * 100),
    });
  }
  return out;
}

/** Full details for one storefront product (name, price, brand, description). */
export async function fetchWebsiteProduct(slug: string): Promise<WebsiteProduct | null> {
  if (!isValidSlug(slug)) return null;
  const html = await getHtml("/product/" + slug);
  const blocks = [...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)];
  for (const b of blocks) {
    let data: unknown;
    try {
      data = JSON.parse(b[1]);
    } catch {
      continue;
    }
    const items = Array.isArray(data) ? data : [data];
    for (const it of items as Record<string, unknown>[]) {
      if (!it || it["@type"] !== "Product") continue;
      const offers = it.offers as Record<string, unknown> | Record<string, unknown>[] | undefined;
      const offer = Array.isArray(offers) ? offers[0] : offers;
      const price = Number(offer?.price ?? offer?.lowPrice);
      const sku = String(it.sku ?? "").trim();
      const name = String(it.name ?? "").trim();
      if (!sku || !name || !Number.isFinite(price) || price <= 0) continue;
      const brand = it.brand as { name?: string } | string | undefined;
      const desc = String(it.description ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
      return {
        slug,
        sku,
        name,
        priceCents: Math.round(price * 100),
        brand: (typeof brand === "string" ? brand : brand?.name ?? "").trim(),
        description: desc || null,
      };
    }
  }
  return null;
}

// Same keyword map the brand importers use (scripts/import-brand.mjs).
const CATEGORY_RULES: Array<[RegExp, string]> = [
  [/additional .*(shelf|divider)|replacement cartridge|filter paper|pan rack|\bcaster|flex hose|bottle organizer|wall mount kit|griddle cleaner|coil cleaner|water filter|faucet|drainboard|dunnage rack|foot valve|knee valve|waste valve|overflow pipe|table legs|leg set|side splash|pot rack|hinge bracket|hose kit|sneeze guard|slant rack|security unit|utility (cart|transport)|bussing|\bwheel\b|\binsert\b|shelf mat|shelf clip|shelving post|wall bracket|(refrigerator|freezer) rack/i, "Parts & Accessories"],
  [/walk-?in/i, "Walk-In Coolers & Freezers"],
  [/ice (machine|maker)|ice storage bin|ice bin/i, "Ice Machines & Bins"],
  [/blast chiller/i, "Blast Chillers"],
  [/milk cooler/i, "Milk Coolers"],
  [/chest freezer/i, "Chest Freezers"],
  [/back bar|bottle cooler|bar cooler|draft beer|beer cooler|glass froster/i, "Back Bar & Bottle Coolers"],
  [/merchandiser|display case|open air|pizza locker/i, "Merchandisers & Display Cases"],
  [/pizza prep|sandwich|salad prep|mega top|prep table/i, "Prep Tables"],
  [/chef base|worktop|work top|undercounter|under-counter/i, "Undercounter & Worktop Refrigeration"],
  [/reach-?in|refrigerator|freezer/i, "Reach-In Refrigeration"],
  [/combi oven|convection oven|pizza oven/i, "Ovens"],
  [/fryer/i, "Fryers"],
  [/griddle|charbroiler|char-broiler|cheesemelter|salamander|portable grill/i, "Griddles & Charbroilers"],
  [/heated holding|food warmer|food (pan )?warmer|food cooker\/warmer|rice cooker|steam table|heated display|hot food (table|serving)|hot dog steamer|warming drawer|chip warmer|proofer cabinet|heater proofer/i, "Holding & Warming"],
  [/meat slicer|planetary|dough mixer|\bmixer\b|food processor/i, "Food Prep Equipment"],
  [/range|wok|hotplate|hot plate|stock pot|stove|gas burner/i, "Ranges & Cooking"],
  [/work table|equipment stand|\bsink\b|compartment sink|dishtable|dish table/i, "Work Tables & Sinks"],
  [/overshelf|undershelf|wall shelf|wall-mounted shel|shelving|\bshelves\b|\bshelf\b/i, "Shelving"],
  [/shelf|caster|pan rack|flex hose|bottle organizer|wall mount kit|cleaner|water filter|cartridge|wire divider/i, "Parts & Accessories"],
];


export function categorizeProductName(name: string): string {
  for (const [re, cat] of CATEGORY_RULES) if (re.test(name)) return cat;
  return "Other Equipment";
}
