import { NextResponse } from "next/server";
import { z } from "zod";
import { CITIES, DIETS, getPublicProfile, updateProfile } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const patchSchema = z.object({
  city: z.enum(CITIES).optional(),
  address: z.string().min(3).max(200).optional(),
  diet: z.enum(DIETS).optional(),
  allergens: z.array(z.string().min(1).max(40)).max(20).optional(),
  default_budget: z.number().int().positive().max(100000).optional(),
});

export async function GET(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const profile = await getPublicProfile(getDb(), user.userId);
    return NextResponse.json({ profile });
  } catch (err) {
    return jsonError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireRequestUser(req);
    // Safety Rule 3: bearer MCP tokens cannot modify profile, address, budget, or allergens.
    if (user.authType !== "cookie") {
      return NextResponse.json(
        {
          error: {
            code: "UNAUTHORIZED",
            message: "Profile changes require a logged-in web session, not an MCP bearer token.",
          },
        },
        { status: 403 },
      );
    }

    const raw = await req.json().catch(() => null);
    const parsed = patchSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid profile update." } },
        { status: 400 },
      );
    }

    const profile = await updateProfile(getDb(), user.userId, {
      city: parsed.data.city,
      address: parsed.data.address,
      diet: parsed.data.diet,
      allergens: parsed.data.allergens,
      defaultBudget: parsed.data.default_budget,
    });
    return NextResponse.json({ profile });
  } catch (err) {
    return jsonError(err);
  }
}
