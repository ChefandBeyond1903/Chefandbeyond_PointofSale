"use client";

import { useEffect } from "react";

/** A phone/tablet (touch-first), where window.print() is unreliable — especially
 * from a home-screen app. */
export function isTouchDevice(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(pointer: coarse)").matches;
}

/** Freezes the page behind a modal so scrolling moves the modal, not the page. */
export function useLockBodyScroll(active = true) {
  useEffect(() => {
    if (!active) return;
    const prevBody = document.body.style.overflow;
    const prevHtml = document.documentElement.style.overflow;
    document.body.style.overflow = "hidden";
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevBody;
      document.documentElement.style.overflow = prevHtml;
    };
  }, [active]);
}

/** Downloads an invoice PDF as a File, ready to hand to the phone's share sheet. */
export async function fetchInvoicePdfFile(saleId: string, name: string): Promise<File> {
  const res = await fetch(`/api/sales/${saleId}/pdf`, { credentials: "same-origin" });
  if (!res.ok) throw new Error("Couldn't load the PDF");
  const blob = await res.blob();
  return new File([blob], name, { type: "application/pdf" });
}

/**
 * Print from a phone: hand the PDF to the share sheet (which has a Print action
 * on iPhone/iPad and Android). Must be called straight from a tap with the file
 * already downloaded, or iOS refuses to open the sheet. Falls back to opening
 * the PDF in a new tab.
 */
export async function sharePdfToPrint(file: File | null, fallbackUrl: string): Promise<void> {
  if (file && typeof navigator !== "undefined" && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return; // user closed the sheet
    }
  }
  window.open(fallbackUrl, "_blank", "noopener,noreferrer");
}
