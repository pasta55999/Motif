const DEVICE_KEY = "motif_device_id_v1";

export type GpsState =
  | "off"
  | "requesting"
  | "on"
  | "denied"
  | "unavailable";

export function getGpsStatusMessage(state: GpsState, city: string): string {
  switch (state) {
    case "requesting":
      return "Requesting your location…";
    case "on":
      return "Location is on. Distances and nearby resurfacing are enabled.";
    case "denied":
      return `Location is blocked for this site, so motif searches ${city} without distances. You can re-enable it in your browser's site settings.`;
    case "unavailable":
      return "Couldn't get your location. Distances and nearby resurfacing are off for now.";
    default:
      return "Location is off. Turn it on to see distances and nearby resurfacing.";
  }
}

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_KEY);
    if (existing) return existing;
    const next = `dev_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
    localStorage.setItem(DEVICE_KEY, next);
    return next;
  } catch {
    return "dev_ephemeral_session";
  }
}

export function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function buildDirectionsUrl(params: {
  venueName: string;
  venueVerified: boolean;
  locationName?: string;
  locationCity?: string;
  locationCountry?: string;
  locationAddress?: string;
  city?: string;
  latitude?: number;
  longitude?: number;
}): string {
  const verifiedQuery = params.venueVerified
    ? [
        params.venueName,
        params.locationAddress || params.locationCity || params.city,
      ]
        .filter(Boolean)
        .join(", ")
    : "";
  const unverifiedQuery =
    params.locationAddress?.trim() || params.locationName?.trim() || "";
  const textQuery = verifiedQuery || unverifiedQuery;
  if (textQuery) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(textQuery)}`;
  }
  if (params.latitude !== undefined && params.longitude !== undefined) {
    return `https://www.google.com/maps/search/?api=1&query=${params.latitude},${params.longitude}`;
  }
  const q = [params.locationCity, params.city]
    .filter(Boolean)
    .join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}
