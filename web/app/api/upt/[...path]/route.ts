/**
 * Server-side proxy to the tracking API. The API key lives only in the server environment (UPT_API_KEY) and is added
 * here, so it never reaches the browser. Only /api/v1/* paths are forwarded.
 */
import { NextRequest, NextResponse } from "next/server";

const BACKEND = process.env.UPT_BACKEND_URL || "http://127.0.0.1:4000";

async function forward(req: NextRequest, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const key = process.env.UPT_API_KEY;
  if (!key) return NextResponse.json({ error: { code: "not_configured", message: "Set UPT_API_KEY in the web app's environment." } }, { status: 500 });
  if (path.some((p) => p === ".." || p.includes("/"))) return NextResponse.json({ error: { code: "invalid_request", message: "Bad path." } }, { status: 400 });
  const target = `${BACKEND}/api/v1/${path.map(encodeURIComponent).join("/")}${req.nextUrl.search}`;
  const init: RequestInit = {
    method: req.method,
    headers: { "x-api-key": key, ...(req.headers.get("content-type") ? { "content-type": req.headers.get("content-type")! } : {}), ...(req.headers.get("idempotency-key") ? { "idempotency-key": req.headers.get("idempotency-key")! } : {}) },
    body: ["GET", "HEAD", "DELETE"].includes(req.method) ? undefined : await req.text(),
    cache: "no-store",
  };
  try {
    const res = await fetch(target, init);
    const body = res.status === 204 ? null : await res.text();
    return new NextResponse(body, { status: res.status, headers: { "content-type": res.headers.get("content-type") || "application/json" } });
  } catch {
    return NextResponse.json({ error: { code: "backend_unreachable", message: "The tracking service is not reachable." } }, { status: 502 });
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as PUT, forward as DELETE };
