/** Consignment terms printed on every agreement. */
export function consignmentTerms(commissionPct: string): string[] {
  return [
    `Authorization to sell. The Consignor places the items listed on this agreement with Chef and Beyond ("the Store") to be offered for sale at the listed asking prices.`,
    `Commission. The Store keeps ${commissionPct} of the final sale price of each item as its commission. The Consignor receives the remainder.`,
    `Price reductions. If an item has not sold within 2 months, the Store may reduce its price gradually, by 2% for each additional month, until the price has been reduced by 10% from the listed asking price. The Consignor's payout is calculated on the reduced price.`,
    `Unsold items. If an item still has not sold after the 10% reduction, the Store will contact the Consignor, who will decide either to take the item back or to authorize a further price reduction.`,
    `Warranty. The Store gives a 30-day warranty on consignment items sold. If an item is returned under warranty, the sale is reversed and no payout is owed for it.`,
    `Payment. The Store pays the Consignor the sale price less commission within 1 week after the 30-day warranty period on the sold item ends.`,
    `Ownership. The Consignor confirms that they own each item listed, that it is free of liens and claims, and that they have the right to sell it. The Consignor is responsible for the accuracy of the item descriptions given.`,
    `Care of items. The Store will take reasonable care of consigned items while they are in its possession. Items remain the property of the Consignor until sold.`,
    `Ending the agreement. Either party may end this agreement with written notice. Unsold items must be collected by the Consignor within 14 days of notice.`,
  ];
}

export const CONSIGNMENT_CATEGORY = "Consignment";
/** Vendor name stamped on consigned products — vendor-based reports skip it. */
export const CONSIGNMENT_VENDOR = "Consignment";

/** Consignor's share of one unit sold at `priceCents`, after our commission. */
export function consignorShareCents(priceCents: number, commissionBps: number): number {
  return Math.round((priceCents * (10000 - commissionBps)) / 10000);
}

/** Warranty (30 days) + payout window (7 days) after a sale. */
export const PAYOUT_DELAY_DAYS = 37;

/**
 * Price reduction due for an item that has sat unsold for `days`: nothing for the
 * first 2 months, then 2% more each month, capped at 10% (month 2 → 2% … month 6 → 10%).
 */
export function suggestedReductionPct(days: number): number {
  const months = Math.floor(days / 30);
  return Math.min(10, Math.max(0, (months - 1) * 2));
}

/** Once the full 10% is reached and another month passes, the consignor must decide. */
export function needsConsignorDecision(days: number): boolean {
  return days >= 210;
}
