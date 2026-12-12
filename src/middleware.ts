import { NextResponse, type NextRequest } from "next/server";

// Send signed-out visitors to /login. Device endpoints (/iclock) stay open; they check serials.
export function middleware(req: NextRequest) {
  if (!req.cookies.has("hrm_session")) return NextResponse.redirect(new URL("/login", req.url));
  return NextResponse.next();
}

export const config = {
  // The app manifest, service worker, icons and offline page must load before sign-in.
  matcher: ["/((?!login|iclock|_next|favicon.ico|manifest.webmanifest|sw.js|offline.html|icons/|icon.png|apple-icon.png).*)"],
};
