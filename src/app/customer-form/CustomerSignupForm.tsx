"use client";

import { useState } from "react";
import { CUSTOMER_TYPES } from "@/lib/customerLists";
import { US_STATE_CODES } from "@/lib/usStates";
import { formatPhone } from "@/lib/phone";

type Lang = "en" | "es";

const T = {
  en: {
    title: "Customer information",
    intro: "Please fill this out so we can set up your account.",
    name: "Your name *", company: "Business name", type: "Type of business", select: "Select…",
    phone: "Phone *", email: "Email", street: "Street address", city: "City", state: "State", zip: "ZIP",
    taxExempt: "My business is sales-tax exempt (we'll ask for your certificate).",
    notes: "Anything else we should know?", save: "Save", saving: "Saving…",
    thanks: "Thank you!", saved: "Your information was saved. You're all set.", another: "Enter another customer",
    needName: "Please enter your name.", needContact: "Please enter a phone number or an email so we can reach you.",
    badEmail: "Please enter a valid email.", tooMany: "Too many submissions — please try again in a few minutes.",
    generic: "Something went wrong. Please try again.", offline: "Couldn't connect. Check your internet and try again.",
  },
  es: {
    title: "Información del cliente",
    intro: "Por favor complete este formulario para crear su cuenta.",
    name: "Su nombre *", company: "Nombre del negocio", type: "Tipo de negocio", select: "Seleccione…",
    phone: "Teléfono *", email: "Correo electrónico", street: "Dirección", city: "Ciudad", state: "Estado", zip: "Código postal",
    taxExempt: "Mi negocio está exento de impuestos de venta (le pediremos su certificado).",
    notes: "¿Algo más que debamos saber?", save: "Guardar", saving: "Guardando…",
    thanks: "¡Gracias!", saved: "Su información fue guardada. Todo listo.", another: "Ingresar otro cliente",
    needName: "Por favor escriba su nombre.", needContact: "Por favor escriba un teléfono o un correo para poder contactarlo.",
    badEmail: "Por favor escriba un correo válido.", tooMany: "Demasiados envíos — intente de nuevo en unos minutos.",
    generic: "Algo salió mal. Por favor intente de nuevo.", offline: "No hay conexión. Revise su internet e intente de nuevo.",
  },
} as const;

// Business types, in Spanish for display (the value saved stays the English name).
const TYPE_ES: Record<string, string> = {
  "Mexican Restaurant": "Restaurante mexicano", "Italian Restaurant": "Restaurante italiano",
  "Chinese Restaurant": "Restaurante chino", "Japanese / Sushi Restaurant": "Restaurante japonés / sushi",
  "Thai Restaurant": "Restaurante tailandés", "Indian Restaurant": "Restaurante indio",
  "Mediterranean / Middle Eastern": "Mediterráneo / Medio Oriente", "Greek Restaurant": "Restaurante griego",
  "American Restaurant": "Restaurante americano", "Burger / Fast Food": "Hamburguesas / comida rápida",
  Pizza: "Pizzería", "Seafood Restaurant": "Mariscos", "Steakhouse / BBQ": "Parrilla / BBQ",
  "Latin American Restaurant": "Restaurante latinoamericano", "African / Caribbean Restaurant": "Restaurante africano / caribeño",
  "Cafe / Coffee Shop": "Cafetería", Bakery: "Panadería", "Bar / Brewery": "Bar / cervecería",
  Catering: "Banquetes / catering", "Food Truck": "Camión de comida", "Grocery / Market": "Tienda de abarrotes / mercado",
  "Convenience Store": "Tienda de conveniencia", Hotel: "Hotel", "School / Institution": "Escuela / institución",
  Church: "Iglesia", Government: "Gobierno", "Contractor / Construction": "Contratista / construcción",
  "Dealer / Reseller": "Distribuidor / revendedor", Individual: "Persona individual", Other: "Otro",
};

const empty = {
  name: "", company: "", customerType: "", email: "", phone: "",
  street: "", city: "", state: "", zip: "", notes: "", taxExemptClaim: false, website: "",
};

export function CustomerSignupForm({ storeId }: { storeId: string }) {
  const [lang, setLang] = useState<Lang>("en");
  const [f, setF] = useState(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const t = T[lang];
  const set = <K extends keyof typeof empty>(k: K, v: (typeof empty)[K]) => setF((c) => ({ ...c, [k]: v }));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!f.name.trim()) return setError(t.needName);
    if (!f.email.trim() && f.phone.replace(/\D/g, "").length < 7) return setError(t.needContact);
    if (f.email.trim() && !/^\S+@\S+\.\S+$/.test(f.email.trim())) return setError(t.badEmail);
    setBusy(true);
    try {
      const res = await fetch("/api/customer-form", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...f, storeId, lang }),
      });
      if (!res.ok) {
        setError(res.status === 429 ? t.tooMany : t.generic);
        return;
      }
      setDone(true);
    } catch {
      setError(t.offline);
    } finally {
      setBusy(false);
    }
  }

  const header = (
    <div className="mb-5 flex items-center justify-between gap-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/logo-email.png" alt="Chef and Beyond" className="h-14 w-auto" />
      <div className="flex gap-1 rounded-md bg-zinc-100 p-1 text-sm">
        {(["en", "es"] as const).map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => setLang(l)}
            className={`rounded px-3 py-1.5 font-medium ${lang === l ? "bg-white shadow-sm" : "text-zinc-500"}`}
          >
            {l === "en" ? "English" : "Español"}
          </button>
        ))}
      </div>
    </div>
  );

  // About half the screen on a computer or tablet; full width on a phone.
  const shell = "mx-auto w-full p-5 md:w-1/2 md:min-w-[32rem]";

  if (done) {
    return (
      <div className={shell}>
        {header}
        <div className="card p-8 text-center">
          <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-green-100 text-2xl text-green-700">✓</div>
          <h1 className="text-xl font-semibold">{t.thanks}</h1>
          <p className="mt-2 text-sm text-zinc-600">{t.saved}</p>
          <button onClick={() => { setF(empty); setDone(false); }} className="btn-secondary mt-6">
            {t.another}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={shell}>
      {header}
      <form onSubmit={submit} noValidate className="card space-y-4 p-5">
        <div>
          <h1 className="text-xl font-semibold">{t.title}</h1>
          <p className="mt-1 text-sm text-zinc-500">{t.intro}</p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">{t.name}</label>
            <input className="input" autoComplete="name" value={f.name} onChange={(e) => set("name", e.target.value)} />
          </div>
          <div>
            <label className="label">{t.company}</label>
            <input className="input" autoComplete="organization" value={f.company} onChange={(e) => set("company", e.target.value)} />
          </div>
        </div>
        <div>
          <label className="label">{t.type}</label>
          <select className="input" value={f.customerType} onChange={(e) => set("customerType", e.target.value)}>
            <option value="">{t.select}</option>
            {CUSTOMER_TYPES.map((ty) => (
              <option key={ty} value={ty}>{lang === "es" ? (TYPE_ES[ty] ?? ty) : ty}</option>
            ))}
          </select>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">{t.phone}</label>
            <input
              className="input" type="tel" inputMode="tel" autoComplete="tel"
              value={f.phone} onChange={(e) => set("phone", formatPhone(e.target.value))}
            />
          </div>
          <div>
            <label className="label">{t.email}</label>
            <input className="input" type="email" autoComplete="email" value={f.email} onChange={(e) => set("email", e.target.value)} />
          </div>
        </div>

        <div>
          <label className="label">{t.street}</label>
          <input className="input" autoComplete="street-address" value={f.street} onChange={(e) => set("street", e.target.value)} />
        </div>
        <div className="grid grid-cols-6 gap-2">
          <div className="col-span-3">
            <label className="label">{t.city}</label>
            <input className="input" autoComplete="address-level2" value={f.city} onChange={(e) => set("city", e.target.value)} />
          </div>
          <div className="col-span-1">
            <label className="label">{t.state}</label>
            <select className="input px-1" autoComplete="address-level1" value={f.state} onChange={(e) => set("state", e.target.value)}>
              <option value="">—</option>
              {US_STATE_CODES.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="col-span-2">
            <label className="label">{t.zip}</label>
            <input className="input" inputMode="numeric" autoComplete="postal-code" value={f.zip} onChange={(e) => set("zip", e.target.value)} />
          </div>
        </div>

        <label className="flex items-start gap-2 text-sm">
          <input
            type="checkbox" className="mt-0.5 h-4 w-4"
            checked={f.taxExemptClaim} onChange={(e) => set("taxExemptClaim", e.target.checked)}
          />
          <span>{t.taxExempt}</span>
        </label>

        <div>
          <label className="label">{t.notes}</label>
          <textarea className="input min-h-20" value={f.notes} onChange={(e) => set("notes", e.target.value)} />
        </div>

        {/* Hidden from people; bots tend to fill it in. */}
        <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
          <label>Website<input tabIndex={-1} autoComplete="off" value={f.website} onChange={(e) => set("website", e.target.value)} /></label>
        </div>

        {error && <p className="rounded bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
        <button type="submit" disabled={busy} className="btn-primary h-11 w-full text-base disabled:opacity-60">
          {busy ? t.saving : t.save}
        </button>
      </form>
    </div>
  );
}
