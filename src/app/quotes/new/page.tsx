import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { InvoiceForm } from "../../invoices/InvoiceForm";

export default async function NewQuotePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/quotes/new");
  return <InvoiceForm role={user.role} userId={user.id} kind="quote" />;
}
