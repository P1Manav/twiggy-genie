import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";

interface RawRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface RawDish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

async function main() {
  const connectionString =
    process.env.DATABASE_URL_MIGRATIONS ?? process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "Set DATABASE_URL_MIGRATIONS (or DATABASE_URL) before running seed.",
    );
  }

  const dataDir = path.resolve(process.cwd(), "data", "twiggy_genie_v1");
  const rawRestaurants = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8"),
  ) as RawRestaurant[];
  const rawDishes = JSON.parse(
    fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"),
  ) as RawDish[];

  const client = postgres(connectionString, { prepare: false, max: 2 });
  const db = drizzle(client, { schema });

  try {
    console.log(
      `Seeding ${rawRestaurants.length} restaurants and ${rawDishes.length} dishes...`,
    );

    await db
      .insert(schema.restaurants)
      .values(
        rawRestaurants.map((r) => ({
          id: r.id,
          name: r.name,
          city: r.city,
          cuisine: r.cuisine,
          description: r.description,
          lat: r.lat,
          lng: r.lng,
          rating: r.rating,
          openHours: r.open_hours,
          isOpen: r.is_open,
          priceBand: r.price_band,
        })),
      )
      .onConflictDoNothing({ target: schema.restaurants.id });

    const chunkSize = 250;
    for (let i = 0; i < rawDishes.length; i += chunkSize) {
      const batch = rawDishes.slice(i, i + chunkSize);
      await db
        .insert(schema.dishes)
        .values(
          batch.map((d) => ({
            id: d.id,
            restaurantId: d.restaurant_id,
            name: d.name,
            vegType: d.veg_type,
            jainFriendly: d.jain_friendly,
            spiceLevel: d.spice_level,
            allergens: d.allergens,
            price: d.price,
            prepMinutes: d.prep_minutes,
            rating: d.rating,
          })),
        )
        .onConflictDoNothing({ target: schema.dishes.id });
    }

    const rCount = await client`SELECT count(*)::int AS c FROM public.restaurants`;
    const dCount = await client`SELECT count(*)::int AS c FROM public.dishes`;
    console.log(
      `Done. DB counts -> restaurants: ${rCount[0]?.c}, dishes: ${dCount[0]?.c}`,
    );
  } finally {
    await client.end({ timeout: 5 });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
