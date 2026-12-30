import "server-only";
import { createHmac, timingSafeEqual } from "crypto";

// A "Pay now" link in an invoice email: /api/pay/<saleId>?t=<signature>. The
// signature proves the link was issued by us, so a saleId can't be guessed
// into a payment page. The link itself never expires — each click opens a
// fresh Stripe Checkout for whatever is still owed.
//
// A deposit link adds &a=<cents>&p=<cents already paid when it was sent>, both
// covered by the signature so the customer can't change them. It is used up
// once any further payment is recorded on the invoice.

// &m=card or &m=bank (also signed) limits how the customer can pay.

export type PayMethod = "card" | "bank";
export type DepositRequest = { amountCents: number; paidBeforeCents: number };

function secret(): string {
  const s = process.env.INVOICE_LINK_SECRET || process.env.STRIPE_SECRET_KEY;
  if (!s) throw new Error("No secret available to sign pay links");
  return s;
}

function sign(saleId: string, deposit?: DepositRequest, method?: PayMethod): string {
  let data = deposit ? `pay:${saleId}:${deposit.amountCents}:${deposit.paidBeforeCents}` : `pay:${saleId}`;
  if (method) data += `:${method}`;
  return createHmac("sha256", secret()).update(data).digest("hex").slice(0, 32);
}

export function payLinkFor(origin: string, saleId: string, deposit?: DepositRequest, method?: PayMethod): string {
  let extra = deposit ? `&a=${deposit.amountCents}&p=${deposit.paidBeforeCents}` : "";
  if (method) extra += `&m=${method}`;
  return `${origin}/api/pay/${saleId}?t=${sign(saleId, deposit, method)}${extra}`;
}

export function verifyPayToken(
  saleId: string,
  token: string | null,
  deposit?: DepositRequest,
  method?: PayMethod,
): boolean {
  if (!token) return false;
  const a = Buffer.from(sign(saleId, deposit, method));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
