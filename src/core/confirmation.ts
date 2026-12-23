import crypto from "node:crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import type { DbClient } from "@/db";
import { confirmations } from "@/db/schema";
import { CONFIRMATION_TTL_MINUTES } from "./constants";
import { CoreError } from "./errors";

export interface HashableCartItem {
  dish_id: string;
  quantity: number;
  price: number;
}

export function computeItemsHash(items: ReadonlyArray<HashableCartItem>): string {
  const canonical = [...items]
    .map((i) => ({
      dish_id: i.dish_id,
      price: i.price,
      quantity: i.quantity,
    }))
    .sort((a, b) => a.dish_id.localeCompare(b.dish_id));
  return crypto
    .createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");
}

export function generateConfirmationId(): string {
  return `cfm_${crypto.randomBytes(24).toString("base64url")}`;
}

export function computeConfirmationExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + CONFIRMATION_TTL_MINUTES * 60 * 1000);
}

export async function invalidatePendingConfirmations(
  db: DbClient,
  userId: string,
): Promise<void> {
  await db
    .delete(confirmations)
    .where(and(eq(confirmations.userId, userId), isNull(confirmations.usedAt)));
}

export async function createConfirmationRecord(
  db: DbClient,
  params: {
    userId: string;
    cartVersion: number;
    itemsHash: string;
    addressSnapshot: string;
    total: number;
    maxTotal: number | null;
    highValueAcked: boolean;
    now?: Date;
  },
): Promise<{ id: string; expiresAt: Date }> {
  const id = generateConfirmationId();
  const expiresAt = computeConfirmationExpiry(params.now);

  await db.insert(confirmations).values({
    id,
    userId: params.userId,
    cartVersion: params.cartVersion,
    itemsHash: params.itemsHash,
    addressSnapshot: params.addressSnapshot,
    total: params.total,
    maxTotal: params.maxTotal,
    highValueAcked: params.highValueAcked,
    expiresAt,
  });

  return { id, expiresAt };
}

/**
 * Atomically consumes a confirmation inside a DB transaction.
 * Throws specific CoreError codes when missing, foreign, used, expired, or stale.
 */
export async function consumeConfirmationAtomic(
  tx: Parameters<Parameters<DbClient["transaction"]>[0]>[0],
  params: {
    confirmationId: string;
    userId: string;
    cartVersion: number;
    itemsHash: string;
    addressSnapshot: string;
    total: number;
    now?: Date;
  },
) {
  const now = params.now ?? new Date();

  const [consumed] = await tx
    .update(confirmations)
    .set({ usedAt: now })
    .where(
      and(
        eq(confirmations.id, params.confirmationId),
        eq(confirmations.userId, params.userId),
        isNull(confirmations.usedAt),
        gt(confirmations.expiresAt, now),
        eq(confirmations.cartVersion, params.cartVersion),
        eq(confirmations.itemsHash, params.itemsHash),
        eq(confirmations.addressSnapshot, params.addressSnapshot),
        eq(confirmations.total, params.total),
      ),
    )
    .returning();

  if (consumed) return consumed;

  // Diagnose why atomic consume failed without leaking foreign user details
  const [row] = await tx
    .select({
      userId: confirmations.userId,
      usedAt: confirmations.usedAt,
      expiresAt: confirmations.expiresAt,
      cartVersion: confirmations.cartVersion,
      itemsHash: confirmations.itemsHash,
      addressSnapshot: confirmations.addressSnapshot,
      total: confirmations.total,
    })
    .from(confirmations)
    .where(eq(confirmations.id, params.confirmationId));

  if (!row || row.userId !== params.userId) {
    throw new CoreError(
      "CONFIRMATION_INVALID",
      "Confirmation id is invalid or does not belong to you.",
      { hint: "Call preview_order to generate a fresh confirmation id." },
    );
  }
  if (row.usedAt !== null) {
    throw new CoreError(
      "CONFIRMATION_USED",
      "This confirmation id has already been used.",
      { hint: "Call preview_order before placing another order." },
    );
  }
  if (row.expiresAt.getTime() <= now.getTime()) {
    throw new CoreError(
      "CONFIRMATION_EXPIRED",
      "This confirmation id has expired (10 minute limit).",
      { hint: "Call preview_order to generate a fresh confirmation id." },
    );
  }
  if (
    row.cartVersion !== params.cartVersion ||
    row.itemsHash !== params.itemsHash ||
    row.addressSnapshot !== params.addressSnapshot ||
    row.total !== params.total
  ) {
    throw new CoreError(
      "CONFIRMATION_STALE",
      "Your cart or delivery profile changed after preview_order.",
      { hint: "Call preview_order again to review the updated order." },
    );
  }

  // Defensive fallback
  await tx.execute(sql`SELECT 1`);
  throw new CoreError(
    "CONFIRMATION_INVALID",
    "Confirmation could not be consumed.",
    { hint: "Call preview_order again." },
  );
}
