import { getEtaMinPerKm } from "./constants";

const EARTH_RADIUS_KM = 6371;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLng = toRadians(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function estimateEtaMinutes(params: {
  maxPrepMinutes: number;
  userLat: number;
  userLng: number;
  restaurantLat: number;
  restaurantLng: number;
  minPerKm?: number;
}): number {
  const km = haversineKm(
    params.userLat,
    params.userLng,
    params.restaurantLat,
    params.restaurantLng,
  );
  const rate = params.minPerKm ?? getEtaMinPerKm();
  return Math.max(1, Math.round(params.maxPrepMinutes + km * rate));
}

export function computeCentroid(
  points: ReadonlyArray<{ lat: number; lng: number }>,
): { lat: number; lng: number } {
  if (points.length === 0) {
    return { lat: 0, lng: 0 };
  }
  const sum = points.reduce(
    (acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lng }),
    { lat: 0, lng: 0 },
  );
  return {
    lat: Number((sum.lat / points.length).toFixed(6)),
    lng: Number((sum.lng / points.length).toFixed(6)),
  };
}
