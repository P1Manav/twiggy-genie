import { NextResponse } from "next/server";
import { getOrderAnalytics } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const analytics = await getOrderAnalytics(getDb(), user.userId);
    return NextResponse.json(analytics);
  } catch (err) {
    return jsonError(err);
  }
}
