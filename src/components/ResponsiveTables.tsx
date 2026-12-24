"use client";

import { useEffect } from "react";

// Printed documents keep their real table layout, on screen and on paper.
const KEEP = "#receipt, #bulk-receipts, #pnl-print, #rebate-print, #label-sheet, [data-no-stack]";

/** Copies each column heading onto its cells so that on a phone globals.css can
 * show every row as a stacked card instead of a table that scrolls sideways. */
function labelTables() {
  for (const table of document.querySelectorAll("table")) {
    const head = table.tHead?.rows[0];
    if (!head || table.closest(KEEP)) continue;

    const labels: string[] = [];
    for (const th of head.cells) {
      // Drop the ▲▼⇅ sort indicator from the heading text.
      const text = (th.textContent ?? "").replace(/[▲▼⇅]/g, "").trim();
      for (let i = 0; i < th.colSpan; i++) labels.push(text);
    }

    table.setAttribute("data-stack", "");
    // Headings with sort buttons or a select-all box stay visible on phones.
    table.tHead!.toggleAttribute("data-controls", !!head.querySelector("button, input"));

    for (const section of [...table.tBodies, table.tFoot]) {
      if (!section) continue;
      for (const row of section.rows) {
        let col = 0;
        for (const cell of row.cells) {
          // Totals rows carry their own wording, so they get no column label.
          const label = cell.colSpan > 1 || section === table.tFoot ? "" : (labels[col] ?? "");
          if (cell.getAttribute("data-label") !== label) cell.setAttribute("data-label", label);
          col += cell.colSpan;
        }
      }
    }
  }
}

export function ResponsiveTables() {
  useEffect(() => {
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(labelTables);
    };
    // Only childList/text changes are watched, so setting attributes above can't loop.
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    schedule();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, []);
  return null;
}
