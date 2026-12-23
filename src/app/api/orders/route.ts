import { NextResponse } from "next/server";
import { z } from "zod";
import { listOrders, placeOrder, previewOrder } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const previewOrPlaceSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("preview"),
    max_total: z.number().int().positive().max(100000).optional(),
    acknowledge_high_value: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("place"),
    confirmation_id: z.string().min(1).max(200),
  }),
]);

export async function GET(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const orders = await listOrders(getDb(), user.userId);
    return NextResponse.json({ orders });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const raw = await req.json().catch(() => null);
    const parsed = previewOrPlaceSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Expected action='preview' or action='place'.",
          },
        },
        { status: 400 },
      );
    }

    if (parsed.data.action === "preview") {
      const preview = await previewOrder(getDb(), user.userId, {
        max_total: parsed.data.max_total,
        acknowledge_high_value: parsed.data.acknowledge_high_value,
      });
      return NextResponse.json(preview);
    }

    const placed = await placeOrder(getDb(), user.userId, parsed.data.confirmation_id);
    return NextResponse.json(placed, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
