import type { Metadata } from "next";
import { CustomerSignupForm } from "./CustomerSignupForm";

type Props = { searchParams: Promise<{ store?: string }> };

// Adding this page to a phone's Home Screen installs it as its own tiny app
// ("Customer Form"): its own manifest opens it straight to this form, with no
// login, instead of the POS home page.
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const { store } = await searchParams;
  const q = store ? `?store=${encodeURIComponent(store)}` : "";
  return {
    title: "Customer Form — Chef and Beyond",
    manifest: `/customer-form/manifest.webmanifest${q}`,
    appleWebApp: { capable: true, title: "Customer Form", statusBarStyle: "default" },
  };
}

// Public page (no login) — handed to a customer on a phone or tablet. It has no
// menu and no way into the rest of the app.
export default async function CustomerFormPage({ searchParams }: Props) {
  const { store } = await searchParams;
  return <CustomerSignupForm storeId={store ?? ""} />;
}
