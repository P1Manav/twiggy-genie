import { sql } from "drizzle-orm";
import type { DbClient } from "@/db";
import { CoreError } from "./errors";

export async function checkRateLimit(
  db: DbClient,
  params: {
    key: string;
    limit: number;
    windowSeconds: number;
  },
): Promise<{ allowed: boolean; count: number; retryAfterSeconds: number }> {
  const now = new Date();
  const windowMs = params.windowSeconds * 1000;
  const windowStart = new Date(Math.floor(now.getTime() / windowMs) * windowMs);
  const resetAtMs = windowStart.getTime() + windowMs;
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAtMs - now.getTime()) / 1000));

  const result = await db.execute<{ count: number; window_start: string }>(sql`
    INSERT INTO public.rate_limits (key, window_start, count)
    VALUES (${params.key}, ${windowStart.toISOString()}::timestamptz, 1)
    ON CONFLICT (key) DO UPDATE SET
      count = CASE
        WHEN public.rate_limits.window_start = EXCLUDED.window_start
        THEN public.rate_limits.count + 1
        ELSE 1
      END,
      window_start = EXCLUDED.window_start
    RETURNING count, window_start
  `);

  const row = result[0];
  const count = Number(row?.count ?? 1);
  return {
    allowed: count <= params.limit,
    count,
    retryAfterSeconds,
  };
}

export async function enforceRateLimit(
  db: DbClient,
  params: { key: string; limit: number; windowSeconds: number },
): Promise<void> {
  const res = await checkRateLimit(db, params);
  if (!res.allowed) {
    throw new CoreError(
      "RATE_LIMITED",
      `Rate limit exceeded (${params.limit} requests per ${params.windowSeconds}s).`,
      { hint: `Retry after ${res.retryAfterSeconds} seconds.` },
    );
  }
}
