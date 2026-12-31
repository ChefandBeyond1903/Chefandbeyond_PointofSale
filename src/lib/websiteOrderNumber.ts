/** A website order number as shown on the invoice: without the "CB-" prefix the website adds. */
export function cleanWebsiteOrderNumber(s: string): string {
  const t = s.trim();
  return t.replace(/^cb[-\s]*/i, "") || t;
}
