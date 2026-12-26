import { NextResponse } from "next/server";
import { z } from "zod";
import { findSafeAlternatives } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const alternativesSchema = z.object({
  dish_id: z.string().trim().min(1).max(40).optional(),
  query: z.string().trim().min(1).max(120).optional(),
  cuisine: z.string().trim().min(1).max(80).optional(),
  max_price: z.number().positive().finite().max(100000).optional(),
  max_spice: z.number().int().min(0).max(5).optional(),
  max_eta_minutes: z.number().int().positive().max(180).optional(),
  limit: z.number().int().min(1).max(20).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const raw = await req.json().catch(() => null);
    const parsed = alternativesSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid alternatives search request.",
          },
        },
        { status: 400 },
      );
    }

    const result = await findSafeAlternatives(getDb(), user.userId, parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
