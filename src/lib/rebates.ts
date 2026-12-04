// The fields the rebate API returns for each vendor rebate.
export const rebateSelect = {
  id: true,
  vendor: true,
  amountCents: true,
  receivedDate: true,
  memo: true,
  storeId: true,
  store: { select: { id: true, name: true } },
  createdBy: { select: { id: true, name: true } },
  createdAt: true,
} as const;
