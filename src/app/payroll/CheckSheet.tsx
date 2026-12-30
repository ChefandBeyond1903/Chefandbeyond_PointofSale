import { formatMoney } from "@/lib/money";
import { formatDateOnly } from "@/lib/date";
import { amountInWords } from "@/lib/amountWords";
import type { PrintEntry, PrintRun } from "./PayrollPrintModal";

export type Ytd = {
  grossCents: number;
  fedWithholdingCents: number;
  ssEmployeeCents: number;
  medicareCents: number;
  netPayCents: number;
};

/** Where each field lands on the check, in inches from the top-left of the sheet. */
function at(left: number, top: number, dx: number, dy: number): React.CSSProperties {
  return { position: "absolute", left: `${left + dx}in`, top: `${top + dy}in`, whiteSpace: "nowrap" };
}

/**
 * One Letter sheet for pre-printed voucher check stock: the check on the top
 * third, then two copies of the stub. The stock already carries the company,
 * bank, account and check numbers and the signature line, so only the
 * variable fields are printed. dx/dy nudge the check to line up a printer.
 */
export function CheckSheet({
  run,
  entry,
  ytd,
  companyName,
  dx,
  dy,
  last,
}: {
  run: PrintRun;
  entry: PrintEntry;
  ytd: Ytd;
  companyName: string;
  dx: number;
  dy: number;
  last: boolean;
}) {
  const stub = <Voucher run={run} entry={entry} ytd={ytd} companyName={companyName} />;
  return (
    <div
      style={{
        position: "relative",
        width: "8.5in",
        height: "10.9in",
        overflow: "hidden",
        breakAfter: last ? "auto" : "page",
        background: "#fff",
        color: "#000",
        fontFamily: "Arial, sans-serif",
        fontSize: "11pt",
      }}
    >
      <span style={at(6.8, 0.65, dx, dy)}>{formatDateOnly(run.payDate)}</span>
      <span style={at(1.1, 1.35, dx, dy)}>{entry.nameSnapshot}</span>
      <span style={{ ...at(7.0, 1.35, dx, dy), fontWeight: 700 }}>
        **{formatMoney(entry.netPayCents).replace("$", "")}
      </span>
      <span style={at(0.5, 1.75, dx, dy)}>{amountInWords(entry.netPayCents)} ********</span>
      <span style={{ ...at(0.9, 2.75, dx, dy), fontSize: "9pt" }}>
        Payroll {formatDateOnly(run.periodStart)} – {formatDateOnly(run.periodEnd)}
      </span>
      <div style={{ position: "absolute", top: "3.6in", left: "0.5in", right: "0.5in" }}>{stub}</div>
      <div style={{ position: "absolute", top: "7.2in", left: "0.5in", right: "0.5in" }}>{stub}</div>
    </div>
  );
}

function Voucher({
  run,
  entry: e,
  ytd,
  companyName,
}: {
  run: PrintRun;
  entry: PrintEntry;
  ytd: Ytd;
  companyName: string;
}) {
  const medicare = e.medicareEmployeeCents + e.addlMedicareCents;
  const rows: [string, number, number][] = [
    ["Gross pay", e.grossCents, ytd.grossCents],
    ["Federal income tax", e.fedWithholdingCents, ytd.fedWithholdingCents],
    ["Social Security", e.ssEmployeeCents, ytd.ssEmployeeCents],
    ["Medicare", medicare, ytd.medicareCents],
    ["Net pay", e.netPayCents, ytd.netPayCents],
  ];
  const cell: React.CSSProperties = { textAlign: "right", padding: "1px 0" };
  return (
    <div style={{ fontSize: "9pt" }}>
      <div style={{ display: "flex", justifyContent: "space-between", fontWeight: 700 }}>
        <span>{companyName}</span>
        <span>Pay date {formatDateOnly(run.payDate)}</span>
      </div>
      <div>
        {e.nameSnapshot} · {formatDateOnly(run.periodStart)} – {formatDateOnly(run.periodEnd)}
      </div>
      <div>
        {e.payType === "SALARY"
          ? `Salary ${formatMoney(e.rateCents)} per pay period`
          : `${formatMoney(e.rateCents)}/hr · ${(e.regularHoursX100 / 100).toFixed(2)} regular hrs` +
            (e.overtimeHoursX100 ? ` · ${(e.overtimeHoursX100 / 100).toFixed(2)} overtime hrs` : "")}
      </div>
      <table style={{ width: "100%", marginTop: "6px", borderCollapse: "collapse" }}>
        <thead>
          <tr style={{ borderBottom: "1px solid #000" }}>
            <th style={{ textAlign: "left" }}></th>
            <th style={cell}>This check</th>
            <th style={cell}>Year to date</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, now, total]) => (
            <tr key={label} style={label === "Net pay" ? { borderTop: "1px solid #000", fontWeight: 700 } : undefined}>
              <td style={{ padding: "1px 0" }}>{label}</td>
              <td style={cell}>{formatMoney(now)}</td>
              <td style={cell}>{formatMoney(total)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
