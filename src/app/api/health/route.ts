import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "twiggy-genie",
    phase: 0,
    database: "not_connected_yet",
    timestamp: new Date().toISOString(),
  });
}
