import { NextResponse } from "next/server";
import { z } from "zod";
import { compareOptions } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const compareSchema = z
  .object({
    restaurant_ids: z.array(z.string().trim().min(1).max(40)).max(4).optional(),
    dish_ids: z.array(z.string().trim().min(1).max(40)).max(4).optional(),
  })
  .refine(
    (data) => {
      const uniqueRest = new Set(data.restaurant_ids ?? []);
      const uniqueDish = new Set(data.dish_ids ?? []);
      return uniqueRest.size + uniqueDish.size >= 2;
    },
    { message: "Provide at least 2 total restaurant_ids or dish_ids to compare." },
  );

export async function POST(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const raw = await req.json().catch(() => null);
    const parsed = compareSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid comparison request.",
          },
        },
        { status: 400 },
      );
    }

    const result = await compareOptions(getDb(), user.userId, parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
