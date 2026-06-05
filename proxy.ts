// Next.js 16 Proxy (formerly Middleware). Maps the `report` subdomain
// (report.<host>) onto the /report student intake, so the flow works by
// subdomain in production and by path (/report) locally — no code change.

import { NextResponse, type NextRequest } from "next/server";

export function proxy(request: NextRequest) {
  const host = request.headers.get("host") ?? "";
  const sub = host.split(":")[0].split(".")[0];
  const { pathname } = request.nextUrl;

  if (
    sub === "report" &&
    !pathname.startsWith("/report") &&
    !pathname.startsWith("/api")
  ) {
    const url = request.nextUrl.clone();
    url.pathname = pathname === "/" ? "/report" : `/report${pathname}`;
    return NextResponse.rewrite(url);
  }
  return NextResponse.next();
}

export const config = {
  // Run on app routes; skip Next internals and static files. API passes through.
  matcher: ["/((?!_next|.*\\..*).*)"],
};
