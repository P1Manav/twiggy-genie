import { CoreError, verifyBearerToken } from "@/core";
import { getDb } from "@/db";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export interface AuthenticatedUser {
  userId: string;
  email?: string;
  authType: "cookie" | "bearer";
  tokenId?: string;
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

export async function getSessionUser(): Promise<AuthenticatedUser | null> {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    return null;
  }
  try {
    const supabase = await createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error || !user) return null;
    return {
      userId: user.id,
      email: user.email,
      authType: "cookie",
    };
  } catch {
    return null;
  }
}

export async function requireRequestUser(req: Request): Promise<AuthenticatedUser> {
  const bearer = extractBearerToken(req);
  if (bearer) {
    const verified = await verifyBearerToken(getDb(), bearer);
    return {
      userId: verified.userId,
      authType: "bearer",
      tokenId: verified.tokenId,
    };
  }

  const sessionUser = await getSessionUser();
  if (sessionUser) return sessionUser;

  throw new CoreError("UNAUTHORIZED", "Authentication required.", {
    hint: "Sign in via /login or send Authorization: Bearer <token>.",
  });
}

export async function requireCookieUser(): Promise<AuthenticatedUser> {
  const user = await getSessionUser();
  if (!user) {
    throw new CoreError("UNAUTHORIZED", "Please sign in to continue.");
  }
  return user;
}
