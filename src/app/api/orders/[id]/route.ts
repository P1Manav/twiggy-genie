import { NextResponse } from "next/server";
import { cancelOrder, trackOrder } from "@/core";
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
    const order = await trackOrder(getDb(), user.userId, id);
    return NextResponse.json(order);
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const result = await cancelOrder(getDb(), user.userId, id);
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
