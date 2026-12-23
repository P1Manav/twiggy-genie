import { NextResponse } from "next/server";
import { toCoreErrorPayload } from "@/core";

export function jsonError(err: unknown) {
  const { status, error } = toCoreErrorPayload(err);
  return NextResponse.json({ error }, { status });
}

export function getClientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}
