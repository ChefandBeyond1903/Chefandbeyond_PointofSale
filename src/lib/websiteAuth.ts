import "server-only";
import { createHash, timingSafeEqual } from "crypto";
import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { HttpError, toRole, type SessionUser } from "@/lib/auth";

// Machine-to-machine access for the website. It calls our /api/integrations/website/*
// endpoints with `Authorization: Bearer <WEBSITE_API_KEY>`.
// WEBSITE_API_KEY                — shared secret (long random string).
// WEBSITE_INTEGRATION_USER_EMAIL — the POS ADMIN the imported records are credited to.

const sha = (s: string) => createHash("sha256").update(s).digest();

/** Throws 401 unless the request carries the website's API key. */
export function requireWebsiteKey(req: NextRequest): void {
  const key = process.env.WEBSITE_API_KEY;
  if (!key) throw new HttpError(503, "The website integration isn't set up (WEBSITE_API_KEY).");
  const given = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!given || !timingSafeEqual(sha(given), sha(key))) throw new HttpError(401, "Invalid API key");
}

/** The POS user that website-sourced records are credited to (must be an active admin). */
export async function websiteIntegrationUser(): Promise<SessionUser> {
  const email = process.env.WEBSITE_INTEGRATION_USER_EMAIL;
  if (!email) throw new HttpError(503, "The website integration isn't set up (WEBSITE_INTEGRATION_USER_EMAIL).");
  const u = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" }, active: true },
    select: { id: true, email: true, name: true, role: true, storeId: true },
  });
  if (!u) throw new HttpError(503, "The website integration user doesn't exist or is inactive.");
  const role = toRole(u.role);
  if (role !== "ADMIN") throw new HttpError(503, "The website integration user must be an ADMIN.");
  return { id: u.id, email: u.email, name: u.name, role, storeId: u.storeId ?? null };
}
