const ONES = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

function words(n: number): string {
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : "");
  for (const [size, name] of [[1_000_000, "Million"], [1_000, "Thousand"], [100, "Hundred"]] as const) {
    if (n >= size) {
      const rest = n % size;
      return `${words(Math.floor(n / size))} ${name}` + (rest ? ` ${words(rest)}` : "");
    }
  }
  return "";
}

/** The written-out amount line of a check: 123456 -> "One Thousand Two Hundred Thirty-Four and 56/100". */
export function amountInWords(cents: number): string {
  return `${words(Math.floor(cents / 100))} and ${String(cents % 100).padStart(2, "0")}/100`;
}
