import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { ReorderView } from "./ReorderView";

export default async function ReorderPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login?next=/reorder");
  return <ReorderView userId={user.id} />;
}
