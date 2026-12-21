/**
 * Who an invoice is billed to and where it ships — shared by the printed
 * invoice and the PDF so both show the same customer block.
 *
 * The sale's own snapshot fields hold the *ship-to* (a saved customer location
 * or a one-off ship-to address replaces the customer's main details at
 * checkout). The billing address is the customer's main address: snapshotted
 * on new invoices, read from the live customer on older ones.
 */
export type PartyBlock = {
  /** Business name, or the person's name when there is no business. */
  business: string;
  /** Contact person, when a business name is also shown. */
  contact: string;
  phone: string;
  address: string;
  /** Saved-location label (e.g. "Airport"), shown under the business name. */
  label: string;
};

type PartySource = {
  customerNameSnapshot?: string | null;
  customerCompanySnapshot?: string | null;
  customerPhoneSnapshot?: string | null;
  customerAddressSnapshot?: string | null;
  customerBillingAddressSnapshot?: string | null;
  customerLocationSnapshot?: string | null;
  customer?: { name?: string | null; company?: string | null; phone?: string | null; address?: string | null } | null;
};

function block(name: string, company: string, phone: string, address: string, label: string): PartyBlock {
  const n = name.trim();
  const c = company.trim();
  return {
    business: c || n,
    contact: c && n && n !== c ? n : "",
    phone: phone.trim(),
    address: address.trim(),
    label: label.trim(),
  };
}

export function invoiceParties(sale: PartySource): { bill: PartyBlock; ship: PartyBlock; differ: boolean } {
  const loc = (sale.customerLocationSnapshot ?? "").trim();
  const shipAddress = (sale.customerAddressSnapshot ?? "").trim();
  const ship = block(
    sale.customerNameSnapshot ?? "",
    sale.customerCompanySnapshot ?? "",
    sale.customerPhoneSnapshot ?? "",
    shipAddress,
    loc && loc !== "Ship to" ? loc : "",
  );

  const cust = sale.customer;
  const billAddress = (sale.customerBillingAddressSnapshot ?? "").trim() || (loc ? (cust?.address ?? "").trim() : "");
  let bill: PartyBlock;
  if (loc && cust && (cust.name || cust.company)) {
    // A different ship-to was used — bill the customer's main record.
    bill = block(cust.name ?? "", cust.company ?? "", cust.phone ?? "", billAddress || shipAddress, "");
  } else {
    bill = { ...ship, label: "", address: billAddress || shipAddress };
  }
  const differ = bill.address !== ship.address || (!!loc && bill.business !== ship.business);
  return { bill, ship, differ };
}
