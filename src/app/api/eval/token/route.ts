import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import {
  CITIES,
  DIETS,
  createApiToken,
  createProfile,
  enforceRateLimit,
} from "@/core";
import { getDb } from "@/db";
import { getClientIp, jsonError } from "@/lib/http";
import { createSupabaseAdminClient } from "@/lib/supabase/server";

export const runtime = "nodejs";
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

const evalTokenSchema = z.object({
  diet: dietSchema,
  allergens: z.array(z.string().min(1).max(40)).max(20).default([]),
  city: citySchema,
  budget: z.number().int().positive().max(100000).optional().default(500),
});

export async function POST(req: Request) {
  try {
    const db = getDb();
    const limitPerMin = Number(process.env.EVAL_TOKEN_RATE_LIMIT_PER_MIN ?? 60);
    await enforceRateLimit(db, {
      key: `eval_token:${getClientIp(req)}`,
      limit: Number.isFinite(limitPerMin) && limitPerMin > 0 ? limitPerMin : 60,
      windowSeconds: 60,
    });

    const rawBody = await req.json().catch(() => null);
    const parsed = evalTokenSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid eval token payload.",
            details: parsed.error.flatten(),
          },
        },
        { status: 400 },
      );
    }

    const { diet, allergens, city, budget } = parsed.data;
    const suffix = crypto.randomBytes(6).toString("hex");
    const email = `eval+${suffix}@twiggy-genie.local`;
    const password = crypto.randomBytes(24).toString("base64url");

    const admin = createSupabaseAdminClient();
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: { is_eval_user: true, city, diet },
    });

    if (error || !data.user) {
      return NextResponse.json(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: error?.message ?? "Failed to create eval user.",
          },
        },
        { status: 500 },
      );
    }

    await createProfile(db, {
      userId: data.user.id,
      email,
      city,
      diet,
      allergens,
      defaultBudget: budget,
      isEvalUser: true,
    });

    const issued = await createApiToken(db, {
      userId: data.user.id,
      label: `eval-${suffix}`,
      ttlMinutes: 60 * 24,
    });

    return NextResponse.json({ token: issued.token }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}
