"use client";

import { useEffect, useState } from "react";

/**
 * Draws every page of a PDF as an image that fits the width of its container.
 * Phone browsers can't show a PDF inside a frame, so the pages are rendered
 * here; printing them then works through the normal print dialog.
 */
export function PdfPages({
  url,
  onReady,
  onData,
}: {
  url: string;
  /** Receives the PDF itself as soon as it has downloaded. */
  onData?: (pdf: Blob) => void;
  /** Called once every page is on screen (safe to print). */
  onReady: () => void;
}) {
  const [pages, setPages] = useState<string[]>([]);
  const [status, setStatus] = useState("Building the quote with spec sheets…");
  const [missing, setMissing] = useState("");

  useEffect(() => {
    let alive = true;
    const ctl = new AbortController();
    (async () => {
      try {
        const res = await fetch(url, { signal: ctl.signal });
        if (!res.ok) throw new Error(`the server answered ${res.status}`);
        const data = new Uint8Array(await res.arrayBuffer());
        if (!alive) return;
        // Copied first: pdf.js takes ownership of the bytes it is given.
        onData?.(new Blob([data.slice()], { type: "application/pdf" }));
        setMissing(res.headers.get("x-specsheets-missing") ?? "");

        // The "legacy" build also runs on older iPhones and iPads.
        const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/legacy/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
        const task = pdfjs.getDocument({
          data,
          wasmUrl: "/pdfjs/wasm/",
          standardFontDataUrl: "/pdfjs/standard_fonts/",
        });
        const pdf = await task.promise;
        const done: string[] = [];
        for (let n = 1; n <= pdf.numPages && alive; n++) {
          setStatus(`Loading page ${n} of ${pdf.numPages}…`);
          const page = await pdf.getPage(n);
          // ~1600px wide: sharp on paper without running a phone out of memory.
          const viewport = page.getViewport({ scale: 1600 / page.getViewport({ scale: 1 }).width });
          const canvas = document.createElement("canvas");
          canvas.width = Math.round(viewport.width);
          canvas.height = Math.round(viewport.height);
          await page.render({ canvas, viewport }).promise;
          done.push(canvas.toDataURL("image/jpeg", 0.9));
          canvas.width = canvas.height = 0;
          if (alive) setPages([...done]);
        }
        await task.destroy();
        if (alive) {
          setStatus("");
          onReady();
        }
      } catch (err) {
        if (alive) {
          setStatus(
            `Couldn't show the preview (${err instanceof Error ? err.message : "unknown error"}). Use “Open PDF” below.`,
          );
        }
      }
    })();
    return () => {
      alive = false;
      ctl.abort();
    };
  }, [url, onReady, onData]);

  return (
    <>
      {status && <p className="py-3 text-center text-sm text-zinc-500">{status}</p>}
      {missing && (
        <p className="mb-2 rounded bg-amber-50 px-3 py-2 text-xs text-amber-800">
          No spec sheet found on the website for: {missing.split(",").join(", ")}
        </p>
      )}
      <div id="receipt" className="receipt-pdf space-y-2">
        {pages.map((src, i) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={i} src={src} alt={`Page ${i + 1}`} className="block w-full border border-zinc-200" />
        ))}
      </div>
    </>
  );
}
