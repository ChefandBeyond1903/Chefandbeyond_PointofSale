import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireRole, HttpError } from "@/lib/auth";
import { ok, toErrorResponse } from "@/lib/api";
import { modelFromSku } from "@/lib/modelNumber";
import { ensureVendor } from "@/lib/vendors";
import {
  categorizeProductName,
  fetchWebsiteProduct,
  isValidSlug,
  searchWebsite,
} from "@/lib/websiteCatalog";

// Search chefandbeyond.com for products the POS doesn't carry yet, and add a
// chosen one to the POS catalog on demand (the caller supplies the cost; stock starts at 0).

const MAX_HITS = 12;

export async function GET(req: NextRequest) {
  try {
    await requireRole("CASHIER", "MANAGER", "ADMIN");
    const q = (new URL(req.url).searchParams.get("q") ?? "").trim();
    if (q.length < 2) return ok({ hits: [] });

    let hits;
    try {
      hits = await searchWebsite(q);
    } catch {
      throw new HttpError(502, "Couldn't reach chefandbeyond.com right now");
    }
    if (hits.length === 0) return ok({ hits: [] });

    // Hide anything the POS already has (SKU match, any case).
    const have = await prisma.product.findMany({
      where: { sku: { in: hits.map((h) => h.sku), mode: "insensitive" } },
      select: { sku: true },
    });
    const haveSet = new Set(have.map((p) => p.sku.toLowerCase()));
    return ok({ hits: hits.filter((h) => !haveSet.has(h.sku.toLowerCase())).slice(0, MAX_HITS) });
  } catch (err) {
    return toErrorResponse(err);
  }
}

const addSchema = z.object({
  slug: z.string().trim().min(1).max(130),
  // What the shop pays — the website only knows the selling price.
  costCents: z.number().int().min(0).default(0),
  // Optional price override; defaults to the website's price.
  priceCents: z.number().int().min(0).optional(),
});

export async function POST(req: NextRequest) {
  try {
    await requireRole("CASHIER", "MANAGER", "ADMIN");
    const { slug, costCents, priceCents } = addSchema.parse(await req.json());
    if (!isValidSlug(slug)) throw new HttpError(400, "Invalid product");

    // Re-read the product from the website server-side so the stored name,
    // SKU and price can't be tampered with from the browser.
    let site;
    try {
      site = await fetchWebsiteProduct(slug);
    } catch {
      throw new HttpError(502, "Couldn't reach chefandbeyond.com right now");
    }
    if (!site) throw new HttpError(404, "Product not found on the website");

    const include = { category: { select: { id: true, name: true } } } as const;
    const existing = await prisma.product.findFirst({
      where: { sku: { equals: site.sku, mode: "insensitive" } },
      include,
    });
    if (existing) return ok({ product: { ...existing, stock: 0 }, alreadyExists: true });

    // Vendor: follow whatever vendor the POS already uses for this SKU prefix
    // ("WLK-" → "Westlake"); otherwise fall back to the website's brand.
    const prefix = /^([A-Za-z0-9]{2,5})-/.exec(site.sku)?.[1];
    const sibling = prefix
      ? await prisma.product.findFirst({
          where: { sku: { startsWith: prefix + "-", mode: "insensitive" }, NOT: { vendor: "" } },
          select: { vendor: true },
        })
      : null;
    const vendor = sibling?.vendor || site.brand;

    const catName = categorizeProductName(site.name);
    const category = await prisma.category.upsert({
      where: { name: catName },
      update: {},
      create: { name: catName },
    });

    const product = await prisma.product.create({
      data: {
        name: site.name,
        sku: site.sku,
        barcode: null,
        description: site.description,
        modelNumber: modelFromSku(site.sku),
        priceCents: priceCents ?? site.priceCents,
        costCents,
        vendor,
        trackStock: true,
        active: true,
        categoryId: category.id,
      },
      include,
    });
    await ensureVendor(vendor);
    return ok({ product: { ...product, stock: 0 } }, 201);
  } catch (err) {
    return toErrorResponse(err);
  }
}
