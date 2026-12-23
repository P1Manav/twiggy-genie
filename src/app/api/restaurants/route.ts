import { NextResponse } from "next/server";
import { searchRestaurants } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

function optInt(sp: URLSearchParams, key: string): number | undefined {
  const v = sp.get(key);
  if (v === null || v === "") return undefined;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : undefined;
}

function optFloat(sp: URLSearchParams, key: string): number | undefined {
  const v = sp.get(key);
  if (v === null || v === "") return undefined;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : undefined;
}

export async function GET(req: Request) {
  try {
    const user = await requireRequestUser(req);
    const sp = new URL(req.url).searchParams;
    const result = await searchRestaurants(getDb(), user.userId, {
      query: sp.get("query") ?? undefined,
      cuisine: sp.get("cuisine") ?? undefined,
      veg_only: sp.get("veg_only") === "true" || sp.get("veg") === "true",
      max_price: optInt(sp, "max_price"),
      min_rating: optFloat(sp, "min_rating"),
      max_eta_minutes: optInt(sp, "max_eta_minutes") ?? optInt(sp, "max_eta"),
      min_spice: optInt(sp, "min_spice"),
      max_spice: optInt(sp, "max_spice"),
      limit: optInt(sp, "limit"),
    });
    return NextResponse.json(result);
  } catch (err) {
    return jsonError(err);
  }
}
