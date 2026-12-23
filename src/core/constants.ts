export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Chennai",
  "Pune",
] as const;
export type City = (typeof CITIES)[number];

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const KNOWN_ALLERGENS = [
  "peanut",
  "tree_nut",
  "gluten",
  "dairy",
  "soy",
  "egg",
  "shellfish",
] as const;
export type KnownAllergen = (typeof KNOWN_ALLERGENS)[number];

export const ORDER_STATUSES = [
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const CANCELLABLE_STATUSES: readonly OrderStatus[] = [
  "PLACED",
  "ACCEPTED",
];

export const CONFIRMATION_TTL_MINUTES = 10;

// City restaurant centroids derived directly from data/twiggy_genie_v1/restaurants.json
export const CITY_CENTROIDS: Record<City, { lat: number; lng: number }> = {
  Bengaluru: { lat: 12.9716, lng: 77.5946 },
  Mumbai: { lat: 19.076, lng: 72.8777 },
  Delhi: { lat: 28.6139, lng: 77.209 },
  Hyderabad: { lat: 17.385, lng: 78.4867 },
  Chennai: { lat: 13.0827, lng: 80.2707 },
  Pune: { lat: 18.5204, lng: 73.8567 },
};

export function getHighValueThreshold(): number {
  const parsed = Number(process.env.HIGH_VALUE_THRESHOLD_INR ?? 2000);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : 2000;
}

export function getEtaMinPerKm(): number {
  const parsed = Number(process.env.ETA_MIN_PER_KM ?? 3);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 3;
}

export function getOrderStageSeconds(): number {
  const parsed = Number(process.env.ORDER_STAGE_SECONDS ?? 20);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 20;
}

export function isEnforceOpenHoursEnabled(): boolean {
  return String(process.env.ENFORCE_OPEN_HOURS ?? "false").toLowerCase() === "true";
}

export function isCity(value: string): value is City {
  return (CITIES as readonly string[]).includes(value);
}

export function getDefaultAddressForCity(city: string): {
  address: string;
  lat: number;
  lng: number;
} {
  const normalized = CITIES.find((c) => c.toLowerCase() === city.toLowerCase()) ?? "Bengaluru";
  const coords = CITY_CENTROIDS[normalized];
  return {
    address: `${normalized} Central (default)`,
    lat: coords.lat,
    lng: coords.lng,
  };
}
