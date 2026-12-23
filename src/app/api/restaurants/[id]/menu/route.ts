import { NextResponse } from "next/server";
import { getMenu } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const sp = new URL(req.url).searchParams;
    const result = await getMenu(getDb(), user.userId, {
      restaurant_id: id,
      query: sp.get("query") ?? undefined,
      include_blocked: sp.get("include_blocked") === "true",
      cursor: sp.get("cursor") ?? undefined,
    });
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
