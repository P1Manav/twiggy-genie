import { NextResponse } from "next/server";
import { sql } from "drizzle-orm";
import { getDb } from "@/db";

export const dynamic = "force-dynamic";

export async function GET() {
  const timestamp = new Date().toISOString();

  if (!process.env.DATABASE_URL) {
    return NextResponse.json(
      {
        ok: true,
        service: "twiggy-genie",
        database: "unconfigured",
        timestamp,
      },
      { status: 200 },
    );
  }

  try {
    const db = getDb();
    await db.execute(sql`SELECT 1`);
    return NextResponse.json({
      ok: true,
      service: "twiggy-genie",
      database: "ok",
      timestamp,
    });
  } catch (err) {
    console.error("[health] database check failed:", err);
    return NextResponse.json(
      {
        ok: false,
        service: "twiggy-genie",
        database: "error",
        timestamp,
      },
      { status: 503 },
    );
  }
}
