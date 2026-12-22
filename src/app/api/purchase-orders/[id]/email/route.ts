import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedRole } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { sendBrevoEmail, brevoConfigured } from "@/lib/brevo";
import { parseEmailList, purchaseOrderEmailHtml } from "@/lib/purchaseOrderEmail";
import { loadPurchaseOrderMail, purchaseOrderPdfFor } from "@/lib/purchaseOrderMail";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.object({
  to: z.string().max(1000),
  cc: z.string().max(1000).default(""),
  subject: z.string().trim().min(1, "Enter a subject").max(300),
  body: z.string().trim().min(1, "The email body can't be empty").max(10000),
});

// The email's defaults, for the preview before sending: recipients, subject and body.
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedRole("CASHIER", "MANAGER", "ADMIN");
    const { id } = await params;
    const m = await loadPurchaseOrderMail(id, actor);
    return ok({
      configured: brevoConfigured(),
      to: m.to.join(", "),
      cc: m.cc.join(", "),
      subject: m.subject,
      body: m.body,
      attachmentName: m.attachmentName,
      status: m.po.status,
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Emails the purchase order — with the PO PDF attached — using the recipients,
// subject and body as edited in the preview, then marks it SENT.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const actor = await requireScopedRole("CASHIER", "MANAGER", "ADMIN");
    const { id } = await params;
    const f = bodySchema.parse(await req.json());
    const m = await loadPurchaseOrderMail(id, actor);

    const to = parseEmailList(f.to);
    if (!to.length) throw new HttpError(400, "Enter the vendor's email address.");
    if (!brevoConfigured()) {
      throw new HttpError(503, "Email isn't set up yet — add BREVO_API_KEY and BREVO_SENDER_EMAIL to the server environment.");
    }

    const pdf = await purchaseOrderPdfFor(m);
    await sendBrevoEmail({
      to,
      cc: parseEmailList(f.cc).filter((e) => !to.includes(e)),
      // Purchase orders go out from the purchasing mailbox, with a silent copy kept there too.
      from: "purchase@chefandbeyond.com",
      bcc: ["purchase@chefandbeyond.com"],
      subject: f.subject,
      html: purchaseOrderEmailHtml(f.body),
      attachments: [{ name: m.attachmentName, contentBase64: Buffer.from(pdf).toString("base64") }],
      replyTo: "purchase@chefandbeyond.com",
    });

    // Only a PO that hasn't progressed gets flipped to SENT.
    if (m.po.status === "OPEN") {
      await prisma.purchaseOrder.update({ where: { id }, data: { status: "SENT" } });
    }
    return ok({ sent: true, to });
  } catch (err) {
    return toErrorResponse(err);
  }
}
