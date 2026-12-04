"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "@/lib/client";

type State = "loading" | "unsupported" | "off" | "on" | "denied";

function keyToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(padded);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/** Turns payment alerts (web push) on or off for this device. */
export function PaymentAlertsToggle({ className = "" }: { className?: string }) {
  const [state, setState] = useState<State>("loading");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const set = (s: State) => alive && setState(s);
    Promise.resolve()
      .then(async () => {
        if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) {
          return set("unsupported");
        }
        if (Notification.permission === "denied") return set("denied");
        await navigator.serviceWorker.register("/sw.js");
        const reg = await navigator.serviceWorker.ready;
        set((await reg.pushManager.getSubscription()) ? "on" : "off");
      })
      .catch(() => set("unsupported"));
    return () => {
      alive = false;
    };
  }, []);

  async function turnOn() {
    setBusy(true);
    setNote(null);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const { key } = await api<{ key: string }>("/api/push/key");
      if (!key) throw new Error("Alerts aren't set up on the server yet.");
      const reg = await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(key) }));
      await api("/api/push/subscribe", { method: "POST", body: JSON.stringify(sub.toJSON()) });
      setState("on");
      await api("/api/push/test", { method: "POST" }).catch(() => {});
    } catch (e) {
      setNote(e instanceof ApiError || e instanceof Error ? e.message : "Could not turn alerts on");
    } finally {
      setBusy(false);
    }
  }

  async function turnOff() {
    setBusy(true);
    setNote(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        await api("/api/push/subscribe", { method: "DELETE", body: JSON.stringify({ endpoint: sub.endpoint }) });
        await sub.unsubscribe();
      }
      setState("off");
    } catch (e) {
      setNote(e instanceof ApiError || e instanceof Error ? e.message : "Could not turn alerts off");
    } finally {
      setBusy(false);
    }
  }

  if (state === "loading") return null;

  const text =
    state === "unsupported"
      ? "Payment alerts: add CB POS to your Home Screen first"
      : state === "denied"
        ? "Payment alerts blocked — allow notifications in your device settings"
        : state === "on"
          ? "🔔 Payment alerts: on (tap to turn off)"
          : "🔔 Turn on payment alerts";

  return (
    <div className={className}>
      <button
        onClick={state === "on" ? turnOff : turnOn}
        disabled={busy || state === "unsupported" || state === "denied"}
        className="text-left text-xs text-zinc-400 hover:text-white disabled:cursor-default disabled:opacity-70 disabled:hover:text-zinc-400"
      >
        {busy ? "Working…" : text}
      </button>
      {note && <p className="mt-1 text-xs text-red-400">{note}</p>}
    </div>
  );
}
