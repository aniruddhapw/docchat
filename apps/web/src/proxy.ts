import { NextResponse, type NextRequest } from "next/server";

// Optimistic redirect only: checks that a session cookie exists, not that it is valid.
// The API is the real authority; the client also sends users to /login on any 401.
const PUBLIC_PATHS = ["/login", "/signup"];

export function proxy(request: NextRequest) {
  const hasSession = request.cookies.has("sid");
  const isPublic = PUBLIC_PATHS.includes(request.nextUrl.pathname);

  if (!hasSession && !isPublic) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  if (hasSession && isPublic) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  return NextResponse.next();
}

export const config = {
  // Skip the API (proxied to Express) and static assets.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico).*)"],
};
