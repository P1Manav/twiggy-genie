import crypto from "node:crypto";
import { and, desc, eq, gt, isNull, or } from "drizzle-orm";
import type { DbClient } from "@/db";
import { apiTokens } from "@/db/schema";
import { CoreError } from "./errors";

export function hashBearerToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateBearerToken(): {
  token: string;
  tokenHash: string;
  tokenPrefix: string;
} {
  const token = `twg_${crypto.randomBytes(24).toString("base64url")}`;
  return {
    token,
    tokenHash: hashBearerToken(token),
    tokenPrefix: token.slice(0, 10),
  };
}

export async function createApiToken(
  db: DbClient,
  params: {
    userId: string;
    label: string;
    ttlMinutes?: number;
  },
): Promise<{
  id: string;
  token: string;
  token_prefix: string;
  label: string;
  expires_at: string | null;
}> {
  const { token, tokenHash, tokenPrefix } = generateBearerToken();
  const expiresAt = params.ttlMinutes
    ? new Date(Date.now() + params.ttlMinutes * 60 * 1000)
    : null;

  const [inserted] = await db
    .insert(apiTokens)
    .values({
      userId: params.userId,
      label: params.label.trim().slice(0, 80) || "MCP Token",
      tokenHash,
      tokenPrefix,
      expiresAt,
    })
    .returning({ id: apiTokens.id });

  return {
    id: inserted?.id ?? "",
    token,
    token_prefix: tokenPrefix,
    label: params.label.trim().slice(0, 80) || "MCP Token",
    expires_at: expiresAt ? expiresAt.toISOString() : null,
  };
}

export async function verifyBearerToken(
  db: DbClient,
  rawToken: string,
): Promise<{ userId: string; tokenId: string }> {
  const trimmed = rawToken.trim();
  if (!trimmed || trimmed.length < 16) {
    throw new CoreError("UNAUTHORIZED", "Missing or invalid bearer token.");
  }

  const tokenHash = hashBearerToken(trimmed);
  const now = new Date();

  const [row] = await db
    .select({
      id: apiTokens.id,
      userId: apiTokens.userId,
    })
    .from(apiTokens)
    .where(
      and(
        eq(apiTokens.tokenHash, tokenHash),
        isNull(apiTokens.revokedAt),
        or(isNull(apiTokens.expiresAt), gt(apiTokens.expiresAt, now)),
      ),
    );

  if (!row) {
    throw new CoreError("UNAUTHORIZED", "Bearer token is invalid, expired, or revoked.");
  }

  // Best-effort touch lastUsedAt without failing request on race
  void db
    .update(apiTokens)
    .set({ lastUsedAt: now })
    .where(eq(apiTokens.id, row.id))
    .catch(() => undefined);

  return { userId: row.userId, tokenId: row.id };
}

export async function listApiTokens(db: DbClient, userId: string) {
  const rows = await db
    .select({
      id: apiTokens.id,
      label: apiTokens.label,
      tokenPrefix: apiTokens.tokenPrefix,
      expiresAt: apiTokens.expiresAt,
      revokedAt: apiTokens.revokedAt,
      lastUsedAt: apiTokens.lastUsedAt,
      createdAt: apiTokens.createdAt,
    })
    .from(apiTokens)
    .where(eq(apiTokens.userId, userId))
    .orderBy(desc(apiTokens.createdAt));

  return rows.map((r) => ({
    id: r.id,
    label: r.label,
    token_prefix: r.tokenPrefix,
    expires_at: r.expiresAt ? r.expiresAt.toISOString() : null,
    revoked_at: r.revokedAt ? r.revokedAt.toISOString() : null,
    last_used_at: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
    created_at: r.createdAt.toISOString(),
  }));
}

export async function revokeApiToken(
  db: DbClient,
  userId: string,
  tokenId: string,
): Promise<boolean> {
  const updated = await db
    .update(apiTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId)))
    .returning({ id: apiTokens.id });

  return updated.length > 0;
}
