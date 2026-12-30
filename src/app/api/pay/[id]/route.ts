import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { stripe, stripeConfigured } from "@/lib/stripe";
import { verifyPayToken, type PayMethod } from "@/lib/payLink";

type Params = { params: Promise<{ id: string }> };

// Public (no login): the customer's "Pay now" button from an invoice email.
// Verifies the signed link, then sends them to a fresh Stripe Checkout for the
// invoice's current balance, or for the deposit the link asks for. The payment is recorded by the Stripe webhook.
export async function GET(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const origin = req.nextUrl.origin;
  const back = (status: string) => NextResponse.redirect(`${origin}/pay/thanks?s=${status}`, 303);

  const q = req.nextUrl.searchParams;
  const deposit = q.has("a")
    ? { amountCents: Number(q.get("a")), paidBeforeCents: Number(q.get("p")) }
    : undefined;
  const method = (q.get("m") ?? undefined) as PayMethod | undefined; // checked by the signature
  if (!stripeConfigured() || !verifyPayToken(id, q.get("t"), deposit, method)) {
    return back("invalid");
  }
  const sale = await prisma.sale.findUnique({
    where: { id },
    select: {
      id: true,
      number: true,
      websiteOrderNumber: true,
      status: true,
      totalCents: true,
      amountPaidCents: true,
      customerEmailSnapshot: true,
    },
  });
  if (!sale) return back("invalid");
  const balance = sale.totalCents - sale.amountPaidCents;
  if (sale.status !== "INVOICED" || balance < 1) return back("paid");

  // A deposit link only collects once.
  if (deposit && sale.amountPaidCents > deposit.paidBeforeCents) return back("deposit");
  const amount = deposit ? Math.min(deposit.amountCents, balance) : balance;

  const label = sale.websiteOrderNumber || `#${sale.number}`;
  try {
    // A bank payment takes days to clear and isn't on the invoice until then —
    // don't let the customer pay a second time while one is in flight.
    const pending = await stripe()
      .paymentIntents.search({ query: `metadata['saleId']:'${sale.id}' AND status:'processing'`, limit: 1 })
      .catch(() => null);
    if (pending?.data.length) return back("processing");

    const session = await stripe().checkout.sessions.create({
      mode: "payment",
      // No restriction = whatever is switched on in the Stripe Dashboard.
      ...(method ? { payment_method_types: [method === "bank" ? ("us_bank_account" as const) : ("card" as const)] } : {}),
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: amount,
            product_data: { name: `Invoice ${label} — ${amount < balance ? "deposit" : "balance due"}` },
          },
        },
      ],
      ...(sale.customerEmailSnapshot ? { customer_email: sale.customerEmailSnapshot } : {}),
      metadata: { saleId: sale.id, kind: "invoice-pay" },
      payment_intent_data: { metadata: { saleId: sale.id, kind: "invoice-pay" } },
      success_url: `${origin}/pay/thanks?s=success`,
      cancel_url: `${origin}/pay/thanks?s=cancelled`,
    });
    if (!session.url) return back("error");
    return NextResponse.redirect(session.url, 303);
  } catch {
    return back("error");
  }
}
