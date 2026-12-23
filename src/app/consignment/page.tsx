import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { ConsignmentView } from "./ConsignmentView";

export default async function ConsignmentPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/consignment");
  return <ConsignmentView canManage={user.role !== "CASHIER"} storeId={user.storeId ?? undefined} />;
}
