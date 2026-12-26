import { NextResponse } from "next/server";
import { advanceUserOrderStage } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const order = await advanceUserOrderStage(getDb(), user.userId, id);
    return NextResponse.json(order);
  } catch (err) {
    return jsonError(err);
  }
}
