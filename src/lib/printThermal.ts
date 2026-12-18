/**
 * Prints the 80 mm thermal receipt as ONE page. A roll printer has no page
 * length, but the browser still paginates to the driver's default sheet
 * (Letter/A4), which cuts a long receipt into two. So we measure the receipt
 * at its real printed width and set the page height to match, then clean up.
 */
export function printThermalRoll(el: HTMLElement | null): void {
  if (!el) {
    window.print();
    return;
  }
  // Measure a copy laid out at the printed width / padding / font size.
  const clone = el.cloneNode(true) as HTMLElement;
  clone.removeAttribute("id");
  clone.style.cssText =
    "position:absolute;left:-10000px;top:0;width:80mm;box-sizing:border-box;padding:3mm;font-size:9pt;border:0;visibility:hidden;";
  document.body.appendChild(clone);
  const px = clone.getBoundingClientRect().height;
  clone.remove();
  const heightMm = Math.ceil((px * 25.4) / 96) + 6; // a little slack so it never spills

  const style = document.createElement("style");
  style.id = "thermal-page-size";
  style.textContent = `@page { size: 80mm ${heightMm}mm; margin: 0; }`;
  document.head.appendChild(style);
  const cleanup = () => {
    style.remove();
    window.removeEventListener("afterprint", cleanup);
  };
  window.addEventListener("afterprint", cleanup);
  window.print();
}
