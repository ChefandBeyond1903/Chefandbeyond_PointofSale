import { NextRequest } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { requireScopedRole } from "@/lib/scope";
import { ok, toErrorResponse } from "@/lib/api";

const subscribeSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
});

// Saves this device for payment alerts (managers and admins).
export async function POST(req: NextRequest) {
  try {
    const user = await requireScopedRole("MANAGER", "ADMIN");
    const { endpoint, keys } = subscribeSchema.parse(await req.json());
    await prisma.pushSubscription.upsert({
      where: { endpoint },
      create: { endpoint, p256dh: keys.p256dh, auth: keys.auth, userId: user.id },
      update: { p256dh: keys.p256dh, auth: keys.auth, userId: user.id },
    });
    return ok({ subscribed: true });
  } catch (err) {
    return toErrorResponse(err);
  }
}

// Stops alerts on this device.
export async function DELETE(req: NextRequest) {
  try {
    await requireScopedRole("MANAGER", "ADMIN");
    const { endpoint } = z.object({ endpoint: z.string().url() }).parse(await req.json());
    await prisma.pushSubscription.deleteMany({ where: { endpoint } });
    return ok({ subscribed: false });
  } catch (err) {
    return toErrorResponse(err);
  }
}
