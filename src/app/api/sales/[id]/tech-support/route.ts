import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/auth";
import { requireScopedUser, scopeStoreId } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { sendBrevoEmail, brevoConfigured } from "@/lib/brevo";
import { dateOnly, esc, invoiceLabel } from "@/lib/invoiceEmail";
import { modelFromSku } from "@/lib/modelNumber";

type Params = { params: Promise<{ id: string }> };

const OFFICE_EMAIL = "purchase@chefandbeyond.com";

const emails = (s: string) =>
  s
    .split(/[,;\s]+/)
    .map((e) => e.trim())
    .filter(Boolean);

const emailList = z
  .string()
  .trim()
  .max(500)
  .refine((s) => emails(s).every((e) => z.string().email().safeParse(e).success), "Check the email address");

const bodySchema = z.object({
  itemId: z.string().min(1),
  to: emailList.refine((s) => s.length > 0, "Enter the tech support email"),
  cc: emailList.default(""),
  subject: z.string().trim().min(1).max(200),
  serialNumber: z.string().trim().max(200).default(""),
  issue: z.string().trim().min(1, "Describe the issue").max(4000),
});

async function loadSale(id: string) {
  const actor = await requireScopedUser();
  const sale = await prisma.sale.findUnique({
    where: { id },
    include: {
      items: { include: { product: { select: { vendor: true, modelNumber: true } } } },
      customer: { select: { name: true, company: true, phone: true, email: true, address: true } },
    },
  });
  const scoped = scopeStoreId(actor);
  if (!sale || (scoped && sale.storeId !== scoped)) throw new HttpError(404, "Invoice not found");
  return { actor, sale };
}

type LoadedSale = Awaited<ReturnType<typeof loadSale>>["sale"];

const vendorName = (it: LoadedSale["items"][number]) => (it.vendorSnapshot || it.product.vendor).trim();
const modelOf = (it: LoadedSale["items"][number]) => it.product.modelNumber || modelFromSku(it.skuSnapshot);

// The invoice's items with each brand's tech support contact.
export async function GET(_req: NextRequest, { params }: Params) {
  try {
    const { sale } = await loadSale((await params).id);
    const vendors = await prisma.vendor.findMany({
      select: { name: true, techSupportEmail: true, techSupportPhone: true },
    });
    const byName = new Map(vendors.map((v) => [v.name.trim().toLowerCase(), v]));
    return ok({
      configured: brevoConfigured(),
      customerEmail: sale.customerEmailSnapshot || sale.customer?.email || "",
      items: sale.items.map((it) => {
        const v = byName.get(vendorName(it).toLowerCase());
        return {
          id: it.id,
          model: modelOf(it),
          serialNumber: it.serialNumber,
          description: it.nameSnapshot,
          vendor: vendorName(it),
          supportEmail: v?.techSupportEmail ?? "",
          supportPhone: v?.techSupportPhone ?? "",
        };
      }),
    });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Emails the brand's tech support about one unit: customer cc'd, office bcc'd.
export async function POST(req: NextRequest, { params }: Params) {
  try {
    const { id } = await params;
    const { actor, sale } = await loadSale(id);
    const body = bodySchema.parse(await req.json());
    const item = sale.items.find((it) => it.id === body.itemId);
    if (!item) throw new HttpError(404, "That item isn't on this invoice");

    const customer = [
      sale.customerCompanySnapshot || sale.customer?.company,
      sale.customerNameSnapshot || sale.customer?.name,
    ].filter((v, i, a) => v && a.indexOf(v) === i);
    const rows: [string, string][] = [
      ["Model #", modelOf(item)],
      ["Serial #", body.serialNumber || "Not available"],
      ["Description", item.nameSnapshot],
      ["Invoice", `${invoiceLabel(sale)} dated ${dateOnly(sale.createdAt)}`],
      ["Customer", customer.join(" — ")],
      ["Address", sale.customerAddressSnapshot || sale.customer?.address || ""],
      ["Phone", sale.customerPhoneSnapshot || sale.customer?.phone || ""],
    ];
    const company = await prisma.company.findUnique({ where: { id: "company" } });
    const signature = [company?.name || "Chef and Beyond", sale.storePhoneSnapshot || company?.phone, OFFICE_EMAIL]
      .filter(Boolean)
      .map((l) => esc(l as string))
      .join("<br>");
    const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#222;max-width:640px">
<p>Hello,</p>
<p>We need technical support for the unit below.</p>
<table style="border-collapse:collapse">${rows
      .filter(([, value]) => value)
      .map(
        ([label, value]) =>
          `<tr><td style="padding:4px 14px 4px 0;vertical-align:top;font-weight:700">${label}</td><td style="padding:4px 0">${esc(value)}</td></tr>`,
      )
      .join("")}</table>
<p style="font-weight:700;margin-bottom:4px">Issue</p>
<p style="margin-top:0;white-space:pre-line">${esc(body.issue)}</p>
<p>Please let us know the next steps. The customer is copied on this email.</p>
<p>Thank you,<br>${signature}</p>
</div>`;

    const to = emails(body.to);
    const log = (status: "SENT" | "FAILED", error = "") =>
      prisma.saleEmailLog
        .create({
          data: { saleId: id, toEmail: to.join(", "), subject: body.subject, status, error, sentById: actor.id },
        })
        .catch(() => {});
    try {
      await sendBrevoEmail({
        to,
        cc: emails(body.cc),
        bcc: [OFFICE_EMAIL],
        replyTo: OFFICE_EMAIL,
        subject: body.subject,
        html,
      });
    } catch (err) {
      await log("FAILED", err instanceof Error ? err.message : "Unknown error");
      throw err;
    }
    await log("SENT");
    return ok({ sent: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}
