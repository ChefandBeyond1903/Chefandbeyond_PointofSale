import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@supabase/ssr";

// Public paths that never require a session. Logout must be reachable with an
// expired/absent session, and /api/auth/me returns { user: null } on its own.
const PUBLIC_PATHS = [
  "/login",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/me",
  "/api/version",
  // Customer-facing: the invoice email's Pay now link, its thank-you page, and
  // the Stripe webhook (which authenticates by signature).
  "/api/pay",
  "/pay",
  "/api/stripe/webhook",
  // Customer sign-up form (handed to a customer on a phone; can only add a customer).
  "/customer-form",
  "/api/customer-form",
  // The installable-app files must load without a session (the browser fetches
  // them outside the page's cookies in some cases).
  // The website's order / purchase-order sync — authenticated by its API key.
  "/api/integrations/website",
  "/sw.js",
  "/manifest.webmanifest",
];

// Page sections a plain CASHIER may not open. Enforced here (not just in the
// page component) so the redirect is a clean 307 even for routes that stream
// behind a loading.tsx boundary.
const MANAGER_ONLY_PREFIXES = ["/bills", "/users", "/settings"];

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

function matchesPrefix(pathname: string, prefixes: string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

export async function proxy(req: NextRequest) {
  let res = NextResponse.next({ request: req });

  // Bind a Supabase client to this request/response so an expiring session is
  // refreshed and the new cookies reach both the server components and browser.
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => req.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) => req.cookies.set(name, value));
          res = NextResponse.next({ request: req });
          cookiesToSet.forEach(({ name, value, options }) =>
            res.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // getClaims verifies the session JWT locally against the project's cached
  // signing keys (refreshing an expired session first) — no round trip to
  // Supabase Auth on every request, unlike getUser().
  const { data: claimsData } = await supabase.auth.getClaims();
  const user = claimsData?.claims ?? null;

  const { pathname } = req.nextUrl;
  if (isPublic(pathname)) return res;

  if (user) {
    // pos_role is stamped into app_metadata when the account is created (and
    // on role changes), so this gate needs no database round-trip.
    const role = (user.app_metadata as { pos_role?: string } | undefined)?.pos_role;
    if (role === "CASHIER" && matchesPrefix(pathname, MANAGER_ONLY_PREFIXES)) {
      const url = req.nextUrl.clone();
      url.pathname = "/";
      url.search = "";
      return NextResponse.redirect(url);
    }
    // Opening the app (typed address, bookmark, Home Screen icon) starts an
    // admin on Overview. Clicking Register inside the app is not a fresh
    // navigation from outside, so it still opens the register.
    const freshOpen =
      req.headers.get("sec-fetch-mode") === "navigate" &&
      req.headers.get("sec-fetch-site") !== "same-origin";
    if (role === "ADMIN" && pathname === "/" && !req.nextUrl.search && freshOpen) {
      const url = req.nextUrl.clone();
      url.pathname = "/overview";
      const redirect = NextResponse.redirect(url);
      // Keep any session cookies that were just refreshed.
      res.cookies.getAll().forEach((c) => redirect.cookies.set(c));
      return redirect;
    }
    return res;
  }

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.searchParams.set("reason", "session");
  url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  // Run on everything except Next internals and static assets.
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
