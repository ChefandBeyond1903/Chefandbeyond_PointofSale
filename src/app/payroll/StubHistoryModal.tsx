"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { api, describeApiError } from "@/lib/client";
import { formatDateOnly } from "@/lib/date";
import { CheckSheet } from "./CheckSheet";
import { CheckAlignment, PayStub, savedNudge, ytdFor, type PrintRun } from "./PayrollPrintModal";

/** One employee's past pay: print stubs or checks, for all or a range of pay dates. */
export function StubHistoryModal({
  employee,
  companyName,
  onClose,
}: {
  employee: { id: string; firstName: string; lastName: string };
  companyName: string;
  onClose: () => void;
}) {
  const [runs, setRuns] = useState<PrintRun[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [mode, setMode] = useState<"stubs" | "checks">("stubs");
  const [nudge, setNudge] = useState(savedNudge);

  useEffect(() => {
    api<{ runs: PrintRun[] }>("/api/payroll/runs")
      .then((r) => setRuns(r.runs))
      .catch((e) => setError(describeApiError(e, "Could not load pay stubs")));
  }, []);

  // Oldest first, only the runs this person was on.
  const mine = (runs ?? [])
    .flatMap((run) => run.entries.filter((e) => e.employeeId === employee.id).map((entry) => ({ run, entry })))
    .sort((a, b) => a.run.payDate.localeCompare(b.run.payDate));
  const shown = mine.filter((x) => (!from || x.run.payDate >= from) && (!to || x.run.payDate <= to));
  const options = mine.map((x) => (
    <option key={x.entry.id} value={x.run.payDate}>
      {formatDateOnly(x.run.payDate)}
    </option>
  ));

  // Checks start on the latest pay date only, so a whole year of them isn't printed by accident.
  function changeMode(next: "stubs" | "checks") {
    const latest = next === "checks" ? (mine.at(-1)?.run.payDate ?? "") : "";
    setMode(next);
    setFrom(latest);
    setTo(latest);
  }
  const noun = mode === "checks" ? "check" : "stub";

  return createPortal(
    <div
      className="receipt-modal-overlay fixed inset-0 z-[60] grid place-items-center overflow-y-auto bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="receipt-modal-card card max-h-[92vh] w-full max-w-3xl overflow-y-auto p-4 sm:p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="receipt-modal-inner w-full">
          <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
            <span className="font-semibold">
              {employee.firstName} {employee.lastName}
            </span>
            <select
              className="input h-9 w-auto"
              value={mode}
              onChange={(e) => changeMode(e.target.value as "stubs" | "checks")}
              disabled={!runs}
              aria-label="What to print"
            >
              <option value="stubs">Pay stubs</option>
              <option value="checks">Checks</option>
            </select>
            <label className="ml-auto flex items-center gap-1 text-xs text-zinc-500">
              From
              <select className="input h-9 w-auto" value={from} onChange={(e) => setFrom(e.target.value)}>
                <option value="">First</option>
                {options}
              </select>
            </label>
            <label className="flex items-center gap-1 text-xs text-zinc-500">
              To
              <select className="input h-9 w-auto" value={to} onChange={(e) => setTo(e.target.value)}>
                <option value="">Latest</option>
                {options}
              </select>
            </label>
            {mode === "checks" && <CheckAlignment nudge={nudge} onChange={setNudge} />}
          </div>

          <div id="receipt" className={mode === "checks" ? "receipt-check overflow-x-auto" : "receipt-full text-sm"}>
            {error ? (
              <p className="text-red-700">{error}</p>
            ) : !runs ? (
              <p className="text-zinc-400">Loading…</p>
            ) : shown.length === 0 ? (
              <p className="text-zinc-400">No pay for these dates.</p>
            ) : mode === "checks" ? (
              shown.map(({ run, entry }, i) => (
                <CheckSheet
                  key={entry.id}
                  run={run}
                  entry={entry}
                  ytd={ytdFor(runs, run, employee.id)}
                  companyName={companyName}
                  dx={parseFloat(nudge.x) || 0}
                  dy={parseFloat(nudge.y) || 0}
                  last={i === shown.length - 1}
                />
              ))
            ) : (
              shown.map(({ run, entry }) => (
                <PayStub
                  key={entry.id}
                  run={run}
                  entry={entry}
                  ytd={ytdFor(runs, run, employee.id)}
                  companyName={companyName}
                  className="[break-inside:avoid]"
                />
              ))
            )}
          </div>

          <div className="mt-4 flex gap-2">
            <button onClick={() => window.print()} disabled={shown.length === 0} className="btn-secondary flex-1">
              Print {shown.length} {noun}
              {shown.length === 1 ? "" : "s"}
            </button>
            <button onClick={onClose} className="btn-primary flex-1">
              Close
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
