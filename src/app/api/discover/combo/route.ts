import { NextResponse } from "next/server";
import { z } from "zod";
import { addComboToCart, curateMealCombo } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const comboSchema = z
  .object({
    budget: z.number().positive().finite().max(100000),
    servings: z.number().int().min(1).max(6).optional(),
    cuisine: z.string().trim().min(1).max(80).optional(),
    query: z.string().trim().min(1).max(120).optional(),
    max_spice: z.number().int().min(0).max(5).optional(),
    min_spice: z.number().int().min(0).max(5).optional(),
    max_eta_minutes: z.number().int().positive().max(180).optional(),
    prefer_jain: z.boolean().optional(),
    add_to_cart: z.boolean().optional(),
    replace_cart: z.boolean().optional(),
  })
  .refine(
    (data) =>
      data.min_spice === undefined ||
      data.max_spice === undefined ||
      data.min_spice <= data.max_spice,
    { message: "min_spice cannot exceed max_spice." },
  );

export async function POST(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const raw = await req.json().catch(() => null);
    const parsed = comboSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid combo curation request.",
          },
        },
        { status: 400 },
      );
    }

    const { add_to_cart, replace_cart, ...comboInput } = parsed.data;
    const db = getDb();
    const combo = await curateMealCombo(db, user.userId, comboInput);

    if (add_to_cart) {
      const cart = await addComboToCart(db, user.userId, {
        items: combo.items.map((item) => ({
          dish_id: item.dish.id,
          quantity: item.quantity,
        })),
        replace_cart,
      });
      return NextResponse.json({ ...combo, cart });
    }

    return NextResponse.json(combo);
  } catch (err) {
    return jsonError(err);
  }
}
