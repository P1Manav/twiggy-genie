import { NextResponse } from "next/server";
import { z } from "zod";
import { reorderOrder } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const reorderSchema = z.object({
  replace_cart: z.boolean().optional(),
});

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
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

    const parsed = reorderSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid reorder request.",
          },
        },
        { status: 400 },
      );
    }

    const result = await reorderOrder(
      getDb(),
      user.userId,
      id,
      parsed.data.replace_cart,
    );
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
