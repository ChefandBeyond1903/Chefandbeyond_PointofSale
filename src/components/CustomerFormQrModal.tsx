"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** Shows the customer sign-up form's link as a QR code, with copy / open / print. */
export function CustomerFormQrModal({ storeId, onClose }: { storeId: string; onClose: () => void }) {
  const url = `${typeof window === "undefined" ? "" : window.location.origin}/customer-form${
    storeId ? `?store=${encodeURIComponent(storeId)}` : ""
  }`;
  const [qr, setQr] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    QRCode.toDataURL(url, { width: 720, margin: 2, errorCorrectionLevel: "M" }).then(setQr, () => setQr(""));
  }, [url]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — the link is shown to copy by hand */
    }
  }

  function print() {
    if (!qr) return;
    const w = window.open("", "_blank", "width=700,height=900");
    if (!w) return;
    w.document.write(`<!doctype html><title>Customer form</title>
<style>body{font-family:system-ui,sans-serif;text-align:center;padding:40px}
img.logo{height:70px;margin-bottom:24px}img.qr{width:380px;height:380px}
h1{font-size:30px;margin:8px 0}p{font-size:20px;color:#444;margin:6px 0}</style>
<img class="logo" src="${window.location.origin}/logo-email.png" alt="Chef and Beyond">
<h1>Scan to fill out our customer form</h1>
<p>Escanee para llenar nuestro formulario de cliente</p>
<img class="qr" src="${qr}" alt="QR code">
<script>window.onload=function(){setTimeout(function(){window.print()},300)}<\/script>`);
    w.document.close();
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onClick={onClose}>
      <div className="card w-full max-w-sm p-5 text-center" onClick={(e) => e.stopPropagation()}>
        <h2 className="text-lg font-semibold">Customer form</h2>
        <p className="mt-1 text-sm text-zinc-500">
          A customer scans this with their phone camera to fill out their information — no login, no menus.
        </p>
        <div className="mx-auto my-4 grid h-60 w-60 place-items-center rounded border border-zinc-200 bg-white">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr} alt="QR code for the customer form" className="h-full w-full" />
          ) : (
            <span className="text-xs text-zinc-400">Making QR code…</span>
          )}
        </div>
        <p className="break-all rounded bg-zinc-50 px-2 py-1.5 text-xs text-zinc-500">{url}</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <button className="btn-secondary" onClick={copy}>{copied ? "Copied ✓" : "Copy link"}</button>
          <a className="btn-secondary" href={url} target="_blank" rel="noopener noreferrer">Open form</a>
          <button className="btn-primary" onClick={print} disabled={!qr}>Print QR</button>
        </div>
        <button className="btn-ghost mt-3 text-sm" onClick={onClose}>Close</button>
      </div>
    </div>
  );
}
