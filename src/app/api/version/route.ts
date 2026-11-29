import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Which build the server is running. Holds nothing private, so it needs no sign-in. */
export function GET() {
  return NextResponse.json({ version: process.env.APP_VERSION });
}
