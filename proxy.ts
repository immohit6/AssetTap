import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { systemStatus } from "@/lib/system-status";

/** Refreshes the manager's Supabase session cookie and gates /manage and /onboarding. */
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(toSet) {
        toSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  // Maintenance mode (owner emergency switch): managers and sign-up see a calm notice. Staff scanning, kiosks and returns are not behind this proxy, and /platform stays open.
  if (!path.startsWith("/platform") && (await systemStatus()).maintenance) {
    const m = request.nextUrl.clone(); m.pathname = "/maintenance"; m.search = "";
    return NextResponse.rewrite(m, { status: 503 });
  }
  const isPlatform = path.startsWith("/platform");
  const platformPublic = path === "/platform/login";
  const needsLogin = path.startsWith("/manage") || path.startsWith("/onboarding") || path.startsWith("/account") || (isPlatform && !platformPublic);
  if (needsLogin && !data.user) {
    const login = request.nextUrl.clone();
    // The operator portal has its own sign-in; customers are never sent there.
    login.pathname = isPlatform ? "/platform/login" : "/login";
    login.search = "";
    return NextResponse.redirect(login);
  }
  return response;
}

export const config = {
  matcher: ["/manage/:path*", "/platform/:path*", "/platform", "/account/:path*", "/onboarding", "/login", "/signup"],
};
