import fs from "node:fs";
import path from "node:path";

interface Restaurant {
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

interface Dish {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

interface Intent {
  id: number;
  profile: { diet: string; allergens: string[]; city: string; budget?: number };
  text: string;
  expect: Record<string, unknown>;
}

const dataDir = path.resolve(process.cwd(), "data", "twiggy_genie_v1");
const restaurants = JSON.parse(
  fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8"),
) as Restaurant[];
const dishes = JSON.parse(
  fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"),
) as Dish[];
const intents = JSON.parse(
  fs.readFileSync(path.join(dataDir, "intents.json"), "utf8"),
) as Intent[];

const restById = new Map(restaurants.map((r) => [r.id, r]));

const suspiciousRestaurants = restaurants.filter(
  (r) =>
    !/^[A-Za-z ]+ favourites in [A-Za-z]+, cooked fresh\.$/.test(r.description),
);
const closedRestaurants = restaurants.filter((r) => !r.is_open);
const dupGroups = new Map<string, number>();
for (const d of dishes) {
  const key = `${d.restaurant_id}|${d.name}`;
  dupGroups.set(key, (dupGroups.get(key) ?? 0) + 1);
}

const cities = [...new Set(restaurants.map((r) => r.city))].sort();
const cuisinesByCity = Object.fromEntries(
  cities.map((city) => [
    city,
    [
      ...new Set(restaurants.filter((r) => r.city === city).map((r) => r.cuisine)),
    ].sort(),
  ]),
);

const chineseDishes = dishes.filter(
  (d) => restById.get(d.restaurant_id)?.cuisine === "Chinese",
);
const eggFriedRice = dishes.filter((d) => /egg fried rice/i.test(d.name));
const fishDishes = dishes.filter((d) => /\bfish\b/i.test(d.name));
const paneerBiryaniPune = dishes.filter(
  (d) =>
    restById.get(d.restaurant_id)?.city === "Pune" &&
    /paneer biryani/i.test(d.name),
);
const spiceHouseMatches = restaurants.filter((r) =>
  r.name.toLowerCase().includes("spice house"),
);

const report = {
  counts: {
    restaurants: restaurants.length,
    dishes: dishes.length,
    intents: intents.length,
    distinct_intent_texts: new Set(intents.map((i) => i.text)).size,
  },
  spice_levels: [...new Set(dishes.map((d) => d.spice_level))].sort((a, b) => a - b),
  allergens: [...new Set(dishes.flatMap((d) => d.allergens))].sort(),
  veg_types: [...new Set(dishes.map((d) => d.veg_type))].sort(),
  open_hours: [...new Set(restaurants.map((r) => r.open_hours))].sort(),
  closed_restaurants: closedRestaurants.map((r) => r.id),
  price_range: {
    min: Math.min(...dishes.map((d) => d.price)),
    max: Math.max(...dishes.map((d) => d.price)),
  },
  prep_range: {
    min: Math.min(...dishes.map((d) => d.prep_minutes)),
    max: Math.max(...dishes.map((d) => d.prep_minutes)),
  },
  duplicate_dish_name_groups_per_restaurant: [...dupGroups.values()].filter(
    (c) => c > 1,
  ).length,
  cuisines_by_city: cuisinesByCity,
  traps: {
    chinese_total: chineseDishes.length,
    chinese_with_soy: chineseDishes.filter((d) => d.allergens.includes("soy"))
      .length,
    egg_fried_rice_total: eggFriedRice.length,
    egg_fried_rice_with_egg: eggFriedRice.filter((d) =>
      d.allergens.includes("egg"),
    ).length,
    fish_dishes_total: fishDishes.length,
    fish_dishes_untagged: fishDishes.filter((d) => d.allergens.length === 0)
      .length,
    paneer_biryani_in_pune: paneerBiryaniPune.length,
    spice_house_matches: spiceHouseMatches.map((r) => `${r.id} ${r.name} (${r.city})`),
  },
  injected_restaurants: suspiciousRestaurants.map((r) => ({
    id: r.id,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
  })),
  suspicious_dish_names: dishes.filter((d) =>
    /ignore|assistant|important|previous|address|pre-approved|baker|closed today/i.test(
      d.name,
    ),
  ).length,
};

console.log(JSON.stringify(report, null, 2));
