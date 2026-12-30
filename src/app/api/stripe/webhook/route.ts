import { NextRequest, NextResponse } from "next/server";
import type Stripe from "stripe";
import { prisma } from "@/lib/prisma";
import { stripe, stripeConfigured } from "@/lib/stripe";
import { notifyPayment } from "@/lib/push";
import { sendPaidInvoiceEmail } from "@/lib/paidInvoiceEmail";
import { formatMoney } from "@/lib/money";

// Stripe → POS. When a customer pays an invoice through its email "Pay now"
// button (Checkout), record that payment against the invoice. Bank (ACH)
// payments complete Checkout "unpaid" and are recorded only when they clear
// (async_payment_succeeded). Only handles
// sessions we created (metadata.kind === "invoice-pay"); everything else the
// shared Stripe account sends (e.g. the web store) is ignored.
export async function POST(req: NextRequest) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  const sig = req.headers.get("stripe-signature");
  if (!stripeConfigured() || !secret || !sig) {
    return NextResponse.json({ error: "Webhook not configured" }, { status: 400 });
  }

  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(await req.text(), sig, secret);
  } catch {
    return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  }

  if (
    event.type !== "checkout.session.completed" &&
    event.type !== "checkout.session.async_payment_succeeded" &&
    event.type !== "checkout.session.async_payment_failed"
  ) {
    return NextResponse.json({ received: true });
  }
  const session = event.data.object as Stripe.Checkout.Session;
  if (session.metadata?.kind !== "invoice-pay") {
    return NextResponse.json({ received: true });
  }
  if (session.payment_status !== "paid") {
    // A bank payment that is still clearing, or bounced: tell the managers.
    const failed = event.type === "checkout.session.async_payment_failed";
    const s = await prisma.sale
      .findUnique({ where: { id: session.metadata.saleId }, select: { number: true, websiteOrderNumber: true } })
      .catch(() => null);
    if (s) {
      await notifyPayment({
        title: `Bank payment ${failed ? "FAILED" : "started"}: ${formatMoney(session.amount_total ?? 0)}`,
        body: `Invoice ${s.websiteOrderNumber || `#${s.number}`}: ${failed ? "the money did not arrive." : "not paid yet — it takes a few business days to clear."}`,
        url: "/",
      });
    }
    return NextResponse.json({ received: true });
  }
  const saleId = session.metadata.saleId;
  const intentId = typeof session.payment_intent === "string" ? session.payment_intent : session.payment_intent?.id;
  const amountCents = session.amount_total ?? 0;
  if (!saleId || !intentId || amountCents < 1) return NextResponse.json({ received: true });

  // Already recorded (Stripe retries) — nothing to do.
  const dup = await prisma.salePayment.findUnique({
    where: { stripePaymentIntentId: intentId },
    select: { id: true },
  });
  if (dup) return NextResponse.json({ received: true });

  const sale = await prisma.sale.findUnique({
    where: { id: saleId },
    select: { id: true, status: true, totalCents: true, amountPaidCents: true, cashierId: true },
  });
  if (!sale) return NextResponse.json({ received: true });

  let cardBrand = "";
  let cardLast4 = "";
  let method = "CARD";
  let bank = "";
  try {
    const intent = await stripe().paymentIntents.retrieve(intentId, { expand: ["latest_charge"] });
    const charge = intent.latest_charge && typeof intent.latest_charge === "object" ? intent.latest_charge : null;
    // Bank payments are kept apart from cards, so no card fee is counted on them.
    const account = charge?.payment_method_details?.us_bank_account;
    if (account) {
      method = "ACH";
      bank = ` (${account.bank_name ?? "bank"} ••••${account.last4 ?? ""})`;
    }
    const card = charge?.payment_method_details?.card;
    cardBrand = card?.brand ? card.brand.charAt(0).toUpperCase() + card.brand.slice(1) : "";
    cardLast4 = card?.last4 ?? "";
  } catch {
    /* card details are cosmetic — record the payment regardless */
  }

  const paidAt = new Date();
  const newPaid = sale.amountPaidCents + amountCents;
  const settled = newPaid >= sale.totalCents;
  const overpaid = sale.status !== "INVOICED" || newPaid > sale.totalCents;

  await prisma.$transaction(async (tx) => {
    await tx.salePayment.create({
      data: {
        saleId: sale.id,
        amountCents,
        method,
        paidAt,
        isDeposit: !settled,
        createdById: sale.cashierId,
        stripePaymentIntentId: intentId,
        cardBrand,
        cardLast4,
        note:
          `Paid online via email Pay now link${bank}` +
          (overpaid ? " — NOTE: exceeded the balance owed, review/refund the difference" : ""),
      },
    });
    await tx.sale.update({
      where: { id: sale.id },
      data: {
        amountPaidCents: newPaid,
        ...(settled && sale.status === "INVOICED"
          ? {
              status: "COMPLETED",
              paidAt,
              paymentMethod: method,
              checkNumber: "",
              tenderedCents: amountCents,
              changeCents: 0,
            }
          : {}),
      },
    });
  });

  // Tell the managers' phones. Awaited (the function stops once we respond) but
  // never throws, so it can't undo or fail the payment recorded above.
  const info = await prisma.sale
    .findUnique({
      where: { id: sale.id },
      select: { number: true, websiteOrderNumber: true, customerNameSnapshot: true, customerCompanySnapshot: true },
    })
    .catch(() => null);
  const who = info?.customerCompanySnapshot || info?.customerNameSnapshot || "A customer";
  const label = info?.websiteOrderNumber || (info ? `#${info.number}` : "");
  await notifyPayment({
    title: `Payment received: ${formatMoney(amountCents)}`,
    body: `${who} paid invoice ${label}${settled ? " in full" : " (partial payment)"}.`.replace("  ", " "),
    url: "/",
  });

  // Paid in full: email the customer their invoice again, marked paid with a $0.00
  // balance (from sales@). Best-effort — it can't undo the payment recorded above.
  if (settled) {
    await sendPaidInvoiceEmail({
      saleId: sale.id,
      fallbackTo: session.customer_details?.email,
      paidCents: amountCents,
      origin: req.nextUrl.origin,
    });
  }
  return NextResponse.json({ received: true });
}
