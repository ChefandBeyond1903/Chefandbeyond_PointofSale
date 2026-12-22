"use client";

import { useEffect } from "react";

const CLOSE_LABEL = /^(✕|×|x|close|cancel|done|no thanks|not now)$/i;

/**
 * Pressing Esc closes the top-most popup. Popups here are plain full-screen
 * overlays (`fixed inset-0`) that close when their backdrop is clicked, so we
 * find the top one and click its backdrop; if that doesn't close it (full-page
 * views with no backdrop click) we press its own ✕ / Close / Cancel button.
 * Fields that handle Esc themselves (search dropdowns) call preventDefault
 * first and are left alone.
 */
export function EscapeToClose() {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape" || e.defaultPrevented || e.isComposing) return;

      const overlays = [...document.querySelectorAll<HTMLElement>(".fixed.inset-0")].filter((el) => {
        const cs = getComputedStyle(el);
        return cs.display !== "none" && cs.visibility !== "hidden" && cs.pointerEvents !== "none";
      });
      if (!overlays.length) return;
      // Highest z-index wins; later in the document breaks ties.
      let top = overlays[0];
      let topZ = Number(getComputedStyle(top).zIndex) || 0;
      for (const el of overlays) {
        const z = Number(getComputedStyle(el).zIndex) || 0;
        if (z >= topZ) {
          top = el;
          topZ = z;
        }
      }

      e.preventDefault();
      top.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      // Still open next frame? Use its own close button instead.
      requestAnimationFrame(() => {
        if (!top.isConnected) return;
        const btn = [...top.querySelectorAll<HTMLElement>("button, a")].find((b) => {
          const label = (b.getAttribute("aria-label") || b.textContent || "").trim();
          return CLOSE_LABEL.test(label);
        });
        btn?.click();
      });
    }
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return null;
}
