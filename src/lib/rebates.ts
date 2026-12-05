// The fields the rebate API returns for each vendor rebate.
export const rebateSelect = {
  id: true,
  source: true,
  vendor: true,
  amountCents: true,
  receivedDate: true,
  memo: true,
  storeId: true,
  store: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  createdAt: true,
} as const;

export type RebateSource = "VENDOR" | "STRATA" | "USAFED";

/** What a buying-group rebate is listed as (in place of any one vendor). */
export const BUYING_GROUP_LABEL: Record<Exclude<RebateSource, "VENDOR">, string> = {
  STRATA: "Strata buying group",
  USAFED: "USA-FED buying group",
};
