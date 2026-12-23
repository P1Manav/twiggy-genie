import { NextResponse } from "next/server";
import { z } from "zod";
import { CITIES, DIETS, createProfile } from "@/core";
import { getDb } from "@/db";
import { requireCookieUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const bootstrapSchema = z.object({
  city: z.enum(CITIES).default("Bengaluru"),
  diet: z.enum(DIETS).default("veg"),
  allergens: z.array(z.string().min(1).max(40)).max(20).default([]),
  default_budget: z.number().int().positive().max(100000).default(500),
});

export async function POST(req: Request) {
  try {
    const user = await requireCookieUser();
    const raw = await req.json().catch(() => ({}));
    const parsed = bootstrapSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid profile fields." } },
        { status: 400 },
      );
    }
    const profile = await createProfile(getDb(), {
      userId: user.userId,
      email: user.email ?? `${user.userId}@user.local`,
      city: parsed.data.city,
      diet: parsed.data.diet,
      allergens: parsed.data.allergens,
      defaultBudget: parsed.data.default_budget,
    });
    return NextResponse.json({ profile });
  } catch (err) {
    return jsonError(err);
  }
}
