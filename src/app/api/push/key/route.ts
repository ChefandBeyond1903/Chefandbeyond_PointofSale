import { requireScopedRole } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { pushConfigured, vapidPublicKey } from "@/lib/push";

// The public half of the push key pair, for the browser to subscribe with.
export async function GET() {
  try {
    await requireScopedRole("MANAGER", "ADMIN");
    return ok({ key: pushConfigured() ? vapidPublicKey() : "" });
  } catch (err) {
    return toErrorResponse(err);
  }
}
