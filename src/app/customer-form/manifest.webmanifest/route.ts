import { NextRequest, NextResponse } from "next/server";

// A separate "app" for the customer form, so adding it to a phone's Home Screen
// installs just the form: it opens straight to /customer-form (no login) and
// can't wander into the rest of the POS. The store is carried in the link.
export async function GET(req: NextRequest) {
  const store = req.nextUrl.searchParams.get("store")?.replace(/[^A-Za-z0-9_-]/g, "") ?? "";
  const start = `/customer-form${store ? `?store=${store}` : ""}`;
  return NextResponse.json(
    {
      name: "Customer Form",
      short_name: "Customer Form",
      description: "Chef and Beyond customer information form",
      id: start,
      start_url: start,
      scope: "/customer-form",
      display: "standalone",
      background_color: "#ffffff",
      theme_color: "#ffffff",
      icons: [
        { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
        { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      ],
    },
    { headers: { "Content-Type": "application/manifest+json" } },
  );
}
