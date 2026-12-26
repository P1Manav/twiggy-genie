import { NextResponse } from "next/server";
import { z } from "zod";
import { addComboToCart } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const cartComboSchema = z.object({
  items: z
    .array(
      z.object({
        dish_id: z.string().min(1),
        quantity: z.number().int().min(1).max(50),
      }),
    )
    .min(1)
    .max(50),
  replace_cart: z.boolean().optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const raw = await req.json().catch(() => null);
    const parsed = cartComboSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid combo cart payload.",
          },
        },
        { status: 400 },
      );
    }

    const cart = await addComboToCart(getDb(), user.userId, parsed.data);
    return NextResponse.json({ cart });
  } catch (err) {
    return jsonError(err);
  }
}
