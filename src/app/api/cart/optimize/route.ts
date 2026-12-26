import { NextResponse } from "next/server";
import { z } from "zod";
import { optimizeCartForBudget } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const optimizeSchema = z.object({
  target_budget: z.number().positive().finite().max(100000).optional(),
});

export async function POST(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const text = await req.text();
    let raw: unknown = {};
    if (text.trim().length > 0) {
      try {
        raw = JSON.parse(text);
      } catch {
        return NextResponse.json(
          { error: { code: "VALIDATION_ERROR", message: "Invalid JSON body." } },
          { status: 400 },
        );
      }
    }

    const parsed = optimizeSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid cart optimization request.",
          },
        },
        { status: 400 },
      );
    }

    const result = await optimizeCartForBudget(
      getDb(),
      user.userId,
      parsed.data.target_budget,
    );
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
