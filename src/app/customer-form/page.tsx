import type { Metadata } from "next";
import { CustomerSignupForm } from "./CustomerSignupForm";

export const metadata: Metadata = { title: "Customer information — Chef and Beyond" };

// Public page (no login) — handed to a customer on a phone or tablet. It has no
// menu and no way into the rest of the app.
export default async function CustomerFormPage({
  searchParams,
}: {
  searchParams: Promise<{ store?: string }>;
}) {
  const { store } = await searchParams;
  return <CustomerSignupForm storeId={store ?? ""} />;
}
