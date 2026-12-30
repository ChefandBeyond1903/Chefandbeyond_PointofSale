import "server-only";
import { prisma } from "@/lib/prisma";

/**
 * Payroll for the Profit & Loss, read straight from the pay runs (by pay date),
 * so it never has to be typed in again as an expense. Wages are gross pay —
 * the taxes withheld from employees are already inside it — and the employer's
 * own taxes are a second line. Pay runs belong to no store, so callers include
 * these only in company-wide figures.
 */
export async function payrollExpenseLines(from: Date, to: Date) {
  const { _sum } = await prisma.payrollEntry.aggregate({
    where: { run: { payDate: { gte: from, lte: to } } },
    _sum: {
      grossCents: true,
      ssEmployerCents: true,
      medicareEmployerCents: true,
      futaCents: true,
      sutaCents: true,
    },
  });
  return [
    { category: "Payroll wages", amountCents: _sum.grossCents ?? 0 },
    {
      category: "Payroll taxes (employer)",
      amountCents:
        (_sum.ssEmployerCents ?? 0) +
        (_sum.medicareEmployerCents ?? 0) +
        (_sum.futaCents ?? 0) +
        (_sum.sutaCents ?? 0),
    },
  ].filter((l) => l.amountCents > 0);
}
