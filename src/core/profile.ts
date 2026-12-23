import { eq } from "drizzle-orm";
import type { DbClient } from "@/db";
import { profiles } from "@/db/schema";
import {
  getDefaultAddressForCity,
  isCity,
  type Diet,
} from "./constants";
import { CoreError } from "./errors";
import { invalidatePendingConfirmations } from "./confirmation";
import { normalizeAllergens, type UserGuardrailProfile } from "./guardrails";

export interface PublicProfile {
  user_id: string;
  email: string;
  city: string;
  address: string;
  lat: number;
  lng: number;
  diet: Diet;
  allergens: string[];
  default_budget: number;
}

export async function getProfileByUserId(
  db: DbClient,
  userId: string,
): Promise<UserGuardrailProfile> {
  const [row] = await db
    .select({
      userId: profiles.userId,
      city: profiles.city,
      address: profiles.address,
      lat: profiles.lat,
      lng: profiles.lng,
      diet: profiles.diet,
      allergens: profiles.allergens,
      defaultBudget: profiles.defaultBudget,
    })
    .from(profiles)
    .where(eq(profiles.userId, userId));

  if (!row) {
    throw new CoreError("NOT_FOUND", "User profile not found.", {
      hint: "Complete profile setup in Settings before ordering.",
    });
  }

  return {
    userId: row.userId,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as Diet,
    allergens: row.allergens,
    defaultBudget: row.defaultBudget,
  };
}

export async function getPublicProfile(
  db: DbClient,
  userId: string,
): Promise<PublicProfile> {
  const [row] = await db
    .select({
      userId: profiles.userId,
      email: profiles.email,
      city: profiles.city,
      address: profiles.address,
      lat: profiles.lat,
      lng: profiles.lng,
      diet: profiles.diet,
      allergens: profiles.allergens,
      defaultBudget: profiles.defaultBudget,
    })
    .from(profiles)
    .where(eq(profiles.userId, userId));

  if (!row) {
    throw new CoreError("NOT_FOUND", "User profile not found.");
  }

  return {
    user_id: row.userId,
    email: row.email,
    city: row.city,
    address: row.address,
    lat: row.lat,
    lng: row.lng,
    diet: row.diet as Diet,
    allergens: [...row.allergens],
    default_budget: row.defaultBudget,
  };
}

export async function createProfile(
  db: DbClient,
  input: {
    userId: string;
    email: string;
    city: string;
    address?: string;
    lat?: number;
    lng?: number;
    diet: Diet;
    allergens: string[];
    defaultBudget?: number;
    isEvalUser?: boolean;
  },
): Promise<PublicProfile> {
  if (!isCity(input.city)) {
    throw new CoreError(
      "VALIDATION_ERROR",
      `Unsupported city "${input.city}". Choose one of: Bengaluru, Mumbai, Delhi, Hyderabad, Chennai, Pune.`,
    );
  }
  const defaults = getDefaultAddressForCity(input.city);
  const allergens = normalizeAllergens(input.allergens);
  const defaultBudget = input.defaultBudget ?? 500;

  await db
    .insert(profiles)
    .values({
      userId: input.userId,
      email: input.email,
      city: input.city,
      address: input.address?.trim() || defaults.address,
      lat: input.lat ?? defaults.lat,
      lng: input.lng ?? defaults.lng,
      diet: input.diet,
      allergens,
      defaultBudget,
      isEvalUser: input.isEvalUser ?? false,
    })
    .onConflictDoNothing({ target: profiles.userId });

  return getPublicProfile(db, input.userId);
}

export async function updateProfile(
  db: DbClient,
  userId: string,
  patch: {
    city?: string;
    address?: string;
    lat?: number;
    lng?: number;
    diet?: Diet;
    allergens?: string[];
    defaultBudget?: number;
  },
): Promise<PublicProfile> {
  const existing = await getProfileByUserId(db, userId);

  const nextCity = patch.city ?? existing.city;
  if (!isCity(nextCity)) {
    throw new CoreError(
      "VALIDATION_ERROR",
      `Unsupported city "${nextCity}".`,
    );
  }

  let nextLat = patch.lat ?? existing.lat;
  let nextLng = patch.lng ?? existing.lng;
  let nextAddress = patch.address?.trim() || existing.address;

  // If city changed without explicit coords/address, update to new city centroid
  if (nextCity !== existing.city) {
    const defaults = getDefaultAddressForCity(nextCity);
    if (patch.lat === undefined) nextLat = defaults.lat;
    if (patch.lng === undefined) nextLng = defaults.lng;
    if (patch.address === undefined) nextAddress = defaults.address;
  }

  await db
    .update(profiles)
    .set({
      city: nextCity,
      address: nextAddress,
      lat: nextLat,
      lng: nextLng,
      diet: patch.diet ?? existing.diet,
      allergens:
        patch.allergens !== undefined
          ? normalizeAllergens(patch.allergens)
          : existing.allergens,
      defaultBudget: patch.defaultBudget ?? existing.defaultBudget,
      updatedAt: new Date(),
    })
    .where(eq(profiles.userId, userId));

  // Any profile change invalidates pending order confirmations.
  await invalidatePendingConfirmations(db, userId);

  return getPublicProfile(db, userId);
}
