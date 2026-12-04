import { HttpError } from "@/lib/auth";
import { requireScopedRole } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";
import { notifyUser, pushConfigured } from "@/lib/push";

// Sends a test alert to the signed-in user's own devices.
export async function POST() {
  try {
    const user = await requireScopedRole("MANAGER", "ADMIN");
    if (!pushConfigured()) {
      throw new HttpError(503, "Alerts aren't set up on the server yet (VAPID keys).");
    }
    const devices = await notifyUser(user.id, {
      title: "CB POS alerts are on",
      body: "You'll get a notification like this whenever a customer pays an invoice online.",
      url: "/",
    });
    if (!devices) throw new HttpError(400, "No device is subscribed yet — turn alerts on first.");
    return ok({ devices });
  } catch (err) {
    return toErrorResponse(err);
  }
}
