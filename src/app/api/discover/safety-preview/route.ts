import { NextResponse } from "next/server";
import { z } from "zod";
import { CITIES, DIETS, previewDietaryImpact } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const citySchema = z
  .string()
  .trim()
  .transform(
    (val) => CITIES.find((c) => c.toLowerCase() === val.toLowerCase()) ?? val,
  )
  .pipe(z.enum(CITIES));

const dietSchema = z
  .string()
  .trim()
  .transform((val) => val.toLowerCase())
  .pipe(z.enum(DIETS));

const safetyPreviewSchema = z.object({
  city: citySchema.optional(),
  diet: dietSchema.optional(),
  allergens: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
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

    const parsed = safetyPreviewSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid dietary safety preview request.",
            details: parsed.error.flatten(),
          },
        },
        { status: 400 },
      );
    }

    const impact = await previewDietaryImpact(
      getDb(),
      user.userId,
      parsed.data,
    );
    return NextResponse.json(impact);
  } catch (err) {
    return jsonError(err);
  }
}
