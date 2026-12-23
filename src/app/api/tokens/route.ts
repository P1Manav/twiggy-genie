import { NextResponse } from "next/server";
import { z } from "zod";
import { createApiToken, listApiTokens, revokeApiToken } from "@/core";
import { getDb } from "@/db";
import { requireCookieUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const createSchema = z.object({
  label: z.string().min(1).max(80).default("Personal MCP Client"),
  ttl_minutes: z.number().int().positive().max(60 * 24 * 365).optional(),
});

export async function GET() {
  try {
    const user = await requireCookieUser();
    const tokens = await listApiTokens(getDb(), user.userId);
    return NextResponse.json({ tokens });
  } catch (err) {
    return jsonError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireCookieUser();
    const raw = await req.json().catch(() => ({}));
    const parsed = createSchema.safeParse(raw);
    if (!parsed.success) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Invalid token request." } },
        { status: 400 },
      );
    }
    const created = await createApiToken(getDb(), {
      userId: user.userId,
      label: parsed.data.label,
      ttlMinutes: parsed.data.ttl_minutes,
    });
    return NextResponse.json({ token: created }, { status: 201 });
  } catch (err) {
    return jsonError(err);
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await requireCookieUser();
    const id = new URL(req.url).searchParams.get("id")?.trim();
    if (!id) {
      return NextResponse.json(
        { error: { code: "VALIDATION_ERROR", message: "Missing token id." } },
        { status: 400 },
      );
    }
    const ok = await revokeApiToken(getDb(), user.userId, id);
    if (!ok) {
      return NextResponse.json(
        { error: { code: "NOT_FOUND", message: "Token not found." } },
        { status: 404 },
      );
    }
    return NextResponse.json({ revoked: true, id });
  } catch (err) {
    return jsonError(err);
  }
}
