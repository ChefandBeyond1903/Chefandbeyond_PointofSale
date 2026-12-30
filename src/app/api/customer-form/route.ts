import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { formatAddress } from "@/lib/address";
import { phoneDigits, formatPhone } from "@/lib/phone";
import { CUSTOMER_TYPES } from "@/lib/customerLists";
import { ok, toErrorResponse } from "@/lib/api";
import { HttpError } from "@/lib/auth";

// Public (no login): the customer-facing sign-up form. It can only ADD a new
// customer — it never reads or changes an existing record, and it never says
// whether someone is already on file.
const schema = z.object({
  storeId: z.string().trim().max(60).optional().default(""),
  name: z.string().trim().min(1, "Please enter your name").max(160),
  company: z.string().trim().max(160).default(""),
  customerType: z.string().trim().max(60).default(""),
  email: z.string().trim().max(200).email("Please enter a valid email").or(z.literal("")).default(""),
  phone: z.string().trim().max(60).default(""),
  street: z.string().trim().max(200).default(""),
  city: z.string().trim().max(120).default(""),
  state: z.string().trim().max(2).default(""),
  zip: z.string().trim().max(12).default(""),
  taxExemptClaim: z.boolean().default(false),
  notes: z.string().trim().max(1000).default(""),
  lang: z.enum(["en", "es"]).default("en"),
  // Hidden field a person never fills in — bots do.
  website: z.string().default(""),
});

// Best-effort per-IP throttle (per server instance) against someone flooding the form.
const hits = new Map<string, number[]>();
function throttled(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < 10 * 60_000);
  recent.push(now);
  hits.set(ip, recent);
  if (hits.size > 5000) hits.clear();
  return recent.length > 6;
}

export async function POST(req: NextRequest) {
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    if (throttled(ip)) throw new HttpError(429, "Too many submissions — please try again in a few minutes.");

    const f = schema.parse(await req.json());
    // A bot filled the hidden field: pretend it worked, save nothing.
    if (f.website) return ok({ saved: true });
    if (!f.email && !phoneDigits(f.phone)) {
      throw new HttpError(422, "Please enter an email or a phone number so we can reach you.");
    }

    // Belongs to the store the form link was opened for, else the first active store.
    const store =
      (f.storeId ? await prisma.store.findFirst({ where: { id: f.storeId, active: true } }) : null) ??
      (await prisma.store.findFirst({ where: { active: true }, orderBy: { name: "asc" } }));

    // Already on file (same name and email)? Say thanks without adding a duplicate.
    if (f.email) {
      const dup = await prisma.customer.findFirst({
        where: {
          email: { equals: f.email, mode: "insensitive" },
          name: { equals: f.name, mode: "insensitive" },
        },
        select: { id: true },
      });
      if (dup) return ok({ saved: true });
    }

    const type = (CUSTOMER_TYPES as readonly string[]).includes(f.customerType) ? f.customerType : "";
    const state = f.state.toUpperCase();
    const notes = [
      `Added by the customer on the sign-up form, ${new Date().toLocaleDateString("en-US")}.`,
      f.lang === "es" ? "Prefers Spanish (prefiere español)." : "",
      f.taxExemptClaim ? "Says they are sales-tax exempt — collect a certificate before ringing tax-free." : "",
      f.notes,
    ]
      .filter(Boolean)
      .join("\n");

    await prisma.customer.create({
      data: {
        name: f.name,
        company: f.company,
        customerType: type,
        email: f.email,
        phone: formatPhone(f.phone),
        street: f.street,
        city: f.city,
        state,
        zip: f.zip,
        address: formatAddress({ street: f.street, city: f.city, state, zip: f.zip }),
        notes,
        storeId: store?.id ?? null,
      },
    });
    return ok({ saved: true }, 201);
  } catch (err) {
    return toErrorResponse(err);
  }
}
