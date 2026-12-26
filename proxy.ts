import { NextResponse, type NextRequest } from "next/server";

/** Browser rules sent with every page. Next.js reads the nonce from the request and puts it on its own scripts; any other inline script is refused. */
export function proxy(req: NextRequest) {
  const nonce = btoa(crypto.randomUUID()), dev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    // The offline page is prebuilt, so it cannot carry a fresh nonce. It shows no data.
    req.nextUrl.pathname === "/offline" ? "script-src 'self' 'unsafe-inline'" : `script-src 'self' 'nonce-${nonce}'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'", // the layouts use style attributes
    "img-src 'self' data: blob:", "font-src 'self'", `connect-src 'self'${dev ? " ws:" : ""}`,
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(req.headers); headers.set("content-security-policy", csp);
  const res = NextResponse.next({ request: { headers } });
  res.headers.set("content-security-policy", csp);
  if (req.nextUrl.protocol === "https:" || req.headers.get("x-forwarded-proto") === "https") res.headers.set("strict-transport-security", "max-age=31536000");
  return res;
}
export const config = { matcher: ["/((?!api/|_next/|icons/|.*\\.[a-z0-9]+$).*)"] };
