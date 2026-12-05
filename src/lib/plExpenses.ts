import type { Prisma } from "@prisma/client";

/**
 * Expenses that are not operating costs and so stay off the Profit & Loss (and the
 * Overview's month profit): anything in a tax category ("Tax to IL", "Sales tax"…).
 * Sales tax is collected for the state and paid over to it — not the shop's expense.
 * The entries still exist on the Bills page; they're just not counted as an expense.
 */
export const NOT_A_PL_EXPENSE: Prisma.ExpenseWhereInput = {
  NOT: { category: { contains: "tax", mode: "insensitive" } },
};
