import { NextResponse } from "next/server";
// Swagger UI is served by the API itself; this just points there.
export function GET() {
  return NextResponse.redirect(`${process.env.UPT_PUBLIC_API_URL || "http://127.0.0.1:4000"}/docs`);
}
