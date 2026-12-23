/**
 * Parses open_hours strings like "10:00-23:00" or "18:00-02:00" (crosses midnight)
 * and checks whether a given instant falls inside those hours in IST (UTC+05:30).
 */

const IST_OFFSET_MINUTES = 5 * 60 + 30;

function parseClockMinutes(hhmm: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m)) return null;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

export function getIstMinutesOfDay(date: Date): number {
  const utcMinutes = date.getUTCHours() * 60 + date.getUTCMinutes();
  return (utcMinutes + IST_OFFSET_MINUTES) % (24 * 60);
}

export function isWithinOpenHoursIst(
  openHours: string,
  now: Date = new Date(),
): boolean {
  const parts = openHours.split("-");
  if (parts.length !== 2) return true;
  const start = parseClockMinutes(parts[0] ?? "");
  const end = parseClockMinutes(parts[1] ?? "");
  if (start === null || end === null) return true;

  const current = getIstMinutesOfDay(now);

  // Equal start and end means 24h open
  if (start === end) return true;

  if (start < end) {
    // Normal daytime window, e.g. 10:00-23:00
    return current >= start && current < end;
  }

  // Overnight window crossing midnight, e.g. 18:00-02:00
  return current >= start || current < end;
}

export function evaluateRestaurantOpen(params: {
  isOpenFlag: boolean;
  openHours: string;
  enforceOpenHours: boolean;
  now?: Date;
}): { open: boolean; reason?: string } {
  if (!params.isOpenFlag) {
    return {
      open: false,
      reason: "Restaurant is currently closed.",
    };
  }
  if (
    params.enforceOpenHours &&
    !isWithinOpenHoursIst(params.openHours, params.now)
  ) {
    return {
      open: false,
      reason: `Restaurant is outside operating hours (${params.openHours} IST).`,
    };
  }
  return { open: true };
}
