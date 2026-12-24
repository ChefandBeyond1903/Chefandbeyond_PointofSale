import { QUOTE_TERMS, QUOTE_TERMS_TITLE } from "@/lib/quoteTerms";

/** The terms & conditions fine print at the foot of a quote. */
export function QuoteTerms() {
  return (
    <div className="mt-4 border-t border-zinc-300 pt-2 text-[8px] leading-snug text-zinc-600">
      <p className="font-bold">{QUOTE_TERMS_TITLE}</p>
      {QUOTE_TERMS.map((s) => (
        <div key={s.heading} className="mt-1.5">
          <p className="font-semibold">{s.heading}</p>
          {s.bullets?.map((b) => (
            <p key={b} className="pl-2 -indent-2">
              · {b}
            </p>
          ))}
          {s.paragraphs?.map((p) => (
            <p key={p} className="mt-0.5">
              {p}
            </p>
          ))}
        </div>
      ))}
    </div>
  );
}
