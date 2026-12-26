import { NextResponse } from "next/server";
import { z } from "zod";
import { addToCart, clearCart, viewCart } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const addSchema = z.object({
  dish_id: z.string().min(1).max(20),
  quantity: z.number().int().min(0).max(50),
  replace_cart: z.boolean().optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const cart = await viewCart(getDb(), user.userId);
    return NextResponse.json(cart);
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const raw = await req.json().catch(() => null);
    const parsed = addSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid cart update." } },
        { status: 400 },
      );
    }
    const cart = await addToCart(getDb(), user.userId, parsed.data);
    return NextResponse.json(cart);
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const cart = await clearCart(getDb(), user.userId);
    return NextResponse.json({ cart });
  } catch (err) {
    return jsonError(err);
  }
}
