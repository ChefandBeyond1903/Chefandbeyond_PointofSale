import "server-only";
import { setVapidDetails, sendNotification } from "web-push";
import { prisma } from "@/lib/prisma";

// Web push to the devices that opted in to sale & payment alerts.
// VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY — a key pair from `npx web-push generate-vapid-keys`.
// VAPID_SUBJECT — a mailto: or https: contact for the push services.

/** The public half of the key pair (safe to hand to browsers). */
export function vapidPublicKey(): string {
  return process.env.VAPID_PUBLIC_KEY || process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || "";
}

export function pushConfigured(): boolean {
  return Boolean(vapidPublicKey() && process.env.VAPID_PRIVATE_KEY);
}

export type PushPayload = { title: string; body: string; url?: string };

/**
 * Sends a notification to every subscribed device. Never throws — an alert
 * failing must not get in the way of whatever triggered it (e.g. recording a
 * payment). Subscriptions the push service reports as gone are removed.
 */
export async function notifyPayment(payload: PushPayload): Promise<void> {
  await sendPush(payload, { user: { active: true, role: { in: ["ADMIN", "MANAGER"] } } });
}

/**
 * A new sale: every admin, plus the managers of the store that made it. The
 * person who rang it up is included — their other devices should hear it too.
 */
export async function notifySale(storeId: string | null, payload: PushPayload): Promise<void> {
  await sendPush(payload, {
    user: {
      active: true,
      OR: [{ role: "ADMIN" }, ...(storeId ? [{ role: "MANAGER", storeId }] : [])],
    },
  });
}

/** A test alert to one user's own devices. Returns how many devices were tried. */
export async function notifyUser(userId: string, payload: PushPayload): Promise<number> {
  return sendPush(payload, { userId });
}

async function sendPush(
  payload: PushPayload,
  where: NonNullable<Parameters<typeof prisma.pushSubscription.findMany>[0]>["where"],
): Promise<number> {
  if (!pushConfigured()) return 0;
  try {
    setVapidDetails(
      process.env.VAPID_SUBJECT || "mailto:sales@chefandbeyond.com",
      vapidPublicKey(),
      process.env.VAPID_PRIVATE_KEY!,
    );
    const subs = await prisma.pushSubscription.findMany({ where });
    const body = JSON.stringify(payload);
    await Promise.all(
      subs.map(async (s) => {
        try {
          await sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body);
        } catch (err) {
          const code = (err as { statusCode?: number }).statusCode;
          if (code === 404 || code === 410) {
            await prisma.pushSubscription.delete({ where: { id: s.id } }).catch(() => {});
          }
        }
      }),
    );
    return subs.length;
  } catch {
    /* alerts are best-effort */
    return 0;
  }
}
