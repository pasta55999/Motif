import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  internalAction,
  internalMutation,
  internalQuery,
} from "./_generated/server";

const NOMINATIM_USER_AGENT =
  "motif/0.1 (+https://github.com/pasta55999/Motif)";
const MAX_REQUESTS_PER_RUN = 8;
const MAX_CITY_DISTANCE_KM = 60;

type GeoCandidate = {
  _id: Id<"discoveries">;
  deviceId: string;
  venueName: string;
  venueVerified: boolean;
  locationName?: string;
  locationCity?: string;
  locationCountry?: string;
  locationCountryCode?: string;
  locationAddress?: string;
  locationCoordinatesSource?: string;
  latitude?: number;
  longitude?: number;
};

type NominatimResult = {
  lat?: string;
  lon?: string;
  display_name?: string;
};

function normalizeQuery(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function isSpecificLocationText(
  value: string | undefined,
  city: string,
  countryCode: string,
  country?: string
): boolean {
  if (!value?.trim()) return false;
  const generic = new Set(
    [city, country, countryCode, "United Arab Emirates", "UAE", "Emirates"]
      .filter((part): part is string => Boolean(part?.trim()))
      .map(normalizeQuery)
  );
  const normalized = normalizeQuery(value);
  if (!normalized || generic.has(normalized)) return false;
  const parts = value
    .split(/[,|·]/)
    .map(normalizeQuery)
    .filter(Boolean);
  return !(parts.length > 1 && parts.every((part) => generic.has(part)));
}

function candidateArea(
  candidate: GeoCandidate,
  city: string,
  countryCode: string
): string | undefined {
  if (
    isSpecificLocationText(
      candidate.locationAddress,
      city,
      countryCode,
      candidate.locationCountry
    )
  ) {
    return candidate.locationAddress;
  }
  if (
    isSpecificLocationText(
      candidate.locationName,
      city,
      countryCode,
      candidate.locationCountry
    )
  ) {
    return candidate.locationName;
  }
  return undefined;
}

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const radius = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export const getCandidates = internalQuery({
  args: { captureId: v.id("captures") },
  handler: async (ctx, { captureId }) => {
    return await ctx.db
      .query("discoveries")
      .withIndex("by_capture", (q) => q.eq("captureId", captureId))
      .collect();
  },
});

export const getCachedGeocode = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    return await ctx.db
      .query("geocodes")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first();
  },
});

export const storeGeocode = internalMutation({
  args: {
    key: v.string(),
    lat: v.optional(v.number()),
    lng: v.optional(v.number()),
    displayName: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("geocodes")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .first();
    const record = { ...args, fetchedAt: Date.now() };
    if (existing) {
      await ctx.db.patch(existing._id, record);
      return existing._id;
    }
    return await ctx.db.insert("geocodes", record);
  },
});

export const applyGeocode = internalMutation({
  args: {
    discoveryId: v.id("discoveries"),
    latitude: v.number(),
    longitude: v.number(),
    userLatitude: v.optional(v.number()),
    userLongitude: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const discovery = await ctx.db.get(args.discoveryId);
    if (
      !discovery ||
      discovery.locationCoordinatesSource === "platform" ||
      discovery.locationCoordinatesSource === "geocoded"
    ) {
      return;
    }
    const distanceKm =
      args.userLatitude !== undefined && args.userLongitude !== undefined
        ? Number(
            haversineKm(
              args.userLatitude,
              args.userLongitude,
              args.latitude,
              args.longitude
            ).toFixed(1)
          )
        : undefined;
    await ctx.db.patch(discovery._id, {
      latitude: args.latitude,
      longitude: args.longitude,
      locationCoordinatesSource: "geocoded",
      hasVenueLevelLocation: true,
      distanceKm,
      estimatedDriveMin:
        distanceKm === undefined
          ? undefined
          : Math.max(3, Math.round((distanceKm / 30) * 60)),
    });
    const savedItems = await ctx.db
      .query("savedInspirations")
      .withIndex("by_discovery", (q) =>
        q.eq("discoveryId", discovery._id)
      )
      .collect();
    for (const saved of savedItems) {
      await ctx.db.patch(saved._id, {
        latitude: args.latitude,
        longitude: args.longitude,
        locationCoordinatesSource: "geocoded",
        hasVenueLevelLocation: true,
      });
    }
  },
});

export const geocodeCapture = internalAction({
  args: {
    captureId: v.id("captures"),
    city: v.string(),
    countryCode: v.string(),
    userLatitude: v.optional(v.number()),
    userLongitude: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const discoveries = await ctx.runQuery(internal.geocode.getCandidates, {
      captureId: args.captureId,
    });
    const candidates = (discoveries as GeoCandidate[]).filter(
      (item: GeoCandidate) =>
        item.venueVerified &&
        item.locationCoordinatesSource !== "platform" &&
        item.locationCoordinatesSource !== "geocoded" &&
        item.latitude === undefined &&
        item.longitude === undefined &&
        candidateArea(item, args.city, args.countryCode)
    );
    if (candidates.length === 0) return;

    let requestCount = 0;
    let lastRequestStartedAt = 0;
    const requestNominatim = async (
      query: string
    ): Promise<NominatimResult | null | undefined> => {
      if (requestCount >= MAX_REQUESTS_PER_RUN) return undefined;
      const delay =
        lastRequestStartedAt + 1100 - Date.now();
      if (lastRequestStartedAt > 0 && delay > 0) await wait(delay);
      requestCount += 1;
      lastRequestStartedAt = Date.now();
      const url = new URL("https://nominatim.openstreetmap.org/search");
      url.search = new URLSearchParams({
        format: "jsonv2",
        limit: "1",
        q: query,
      }).toString();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch(url, {
          headers: { "User-Agent": NOMINATIM_USER_AGENT },
          signal: controller.signal,
        });
        if (!response.ok) {
          console.warn(`motif geocode: Nominatim HTTP ${response.status}`);
          return undefined;
        }
        const results = (await response.json()) as NominatimResult[];
        return results[0] ?? null;
      } catch (error) {
        const message = error instanceof Error ? error.name : "request error";
        console.warn(`motif geocode: Nominatim ${message}`);
        return undefined;
      } finally {
        clearTimeout(timeout);
      }
    };

    const cityCenterKey = normalizeQuery(`${args.city}, ${args.countryCode}`);
    const cachedCenter = await ctx.runQuery(
      internal.geocode.getCachedGeocode,
      { key: cityCenterKey }
    );
    let center =
      cachedCenter?.lat !== undefined && cachedCenter.lng !== undefined
        ? { lat: cachedCenter.lat, lng: cachedCenter.lng }
        : undefined;
    if (!cachedCenter) {
      const result = await requestNominatim(
        `${args.city}, ${args.countryCode}`
      );
      if (result !== undefined) {
        const lat = result ? Number(result.lat) : undefined;
        const lng = result ? Number(result.lon) : undefined;
        if (lat !== undefined && lng !== undefined && Number.isFinite(lat) && Number.isFinite(lng)) {
          center = { lat, lng };
        }
        await ctx.runMutation(internal.geocode.storeGeocode, {
          key: cityCenterKey,
          lat: center?.lat,
          lng: center?.lng,
          displayName: result?.display_name,
        });
      }
    }
    if (!center) return;

    for (const candidate of candidates) {
      const area = candidateArea(candidate, args.city, args.countryCode);
      if (!area) continue;
      const query = `${candidate.venueName}, ${area}, ${args.city}`;
      const key = normalizeQuery(query);
      const cached = await ctx.runQuery(internal.geocode.getCachedGeocode, {
        key,
      });
      if (cached) {
        if (cached.lat !== undefined && cached.lng !== undefined) {
          const fromCenter = haversineKm(
            center.lat,
            center.lng,
            cached.lat,
            cached.lng
          );
          if (fromCenter <= MAX_CITY_DISTANCE_KM) {
            await ctx.runMutation(internal.geocode.applyGeocode, {
              discoveryId: candidate._id,
              latitude: cached.lat,
              longitude: cached.lng,
              userLatitude: args.userLatitude,
              userLongitude: args.userLongitude,
            });
          }
        }
        continue;
      }
      const result = await requestNominatim(query);
      if (result === undefined) break;
      const latitude = result ? Number(result.lat) : undefined;
      const longitude = result ? Number(result.lon) : undefined;
      const validCoordinates =
        latitude !== undefined &&
        longitude !== undefined &&
        Number.isFinite(latitude) &&
        Number.isFinite(longitude);
      const withinCity =
        validCoordinates &&
        haversineKm(center.lat, center.lng, latitude, longitude) <=
          MAX_CITY_DISTANCE_KM;
      await ctx.runMutation(internal.geocode.storeGeocode, {
        key,
        lat: withinCity ? latitude : undefined,
        lng: withinCity ? longitude : undefined,
        displayName: result?.display_name,
      });
      if (withinCity) {
        await ctx.runMutation(internal.geocode.applyGeocode, {
          discoveryId: candidate._id,
          latitude,
          longitude,
          userLatitude: args.userLatitude,
          userLongitude: args.userLongitude,
        });
      }
    }
  },
});

export const geocodeBlendPlaces = internalAction({
  args: {
    city: v.string(),
    countryCode: v.string(),
    places: v.array(
      v.object({
        key: v.string(),
        venueName: v.string(),
        area: v.optional(v.string()),
      })
    ),
  },
  handler: async (ctx, args) => {
    const normalizedCity = normalizeQuery(
      `${args.city}, ${args.countryCode}`
    );
    const centerCache = await ctx.runQuery(
      internal.geocode.getCachedGeocode,
      { key: normalizedCity }
    );
    let center =
      centerCache?.lat !== undefined && centerCache.lng !== undefined
        ? { lat: centerCache.lat, lng: centerCache.lng }
        : undefined;
    let requests = 0;
    let lastStartedAt = 0;
    const request = async (query: string): Promise<NominatimResult | null | undefined> => {
      if (requests >= MAX_REQUESTS_PER_RUN) return undefined;
      const waitMs = lastStartedAt + 1100 - Date.now();
      if (lastStartedAt > 0 && waitMs > 0) await wait(waitMs);
      requests += 1;
      lastStartedAt = Date.now();
      const url = new URL("https://nominatim.openstreetmap.org/search");
      url.search = new URLSearchParams({
        format: "jsonv2",
        limit: "1",
        q: query,
      }).toString();
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15_000);
      try {
        const response = await fetch(url, {
          headers: { "User-Agent": NOMINATIM_USER_AGENT },
          signal: controller.signal,
        });
        if (!response.ok) return undefined;
        const results = (await response.json()) as NominatimResult[];
        return results[0] ?? null;
      } catch {
        return undefined;
      } finally {
        clearTimeout(timeout);
      }
    };

    if (!center && !centerCache) {
      const result = await request(`${args.city}, ${args.countryCode}`);
      if (result !== undefined) {
        const lat = result ? Number(result.lat) : undefined;
        const lng = result ? Number(result.lon) : undefined;
        if (
          lat !== undefined &&
          lng !== undefined &&
          Number.isFinite(lat) &&
          Number.isFinite(lng)
        ) {
          center = { lat, lng };
        }
        await ctx.runMutation(internal.geocode.storeGeocode, {
          key: normalizedCity,
          lat: center?.lat,
          lng: center?.lng,
          displayName: result?.display_name,
        });
      }
    }
    if (!center) return args.places.map((place) => ({ key: place.key }));

    const resolved: Array<{
      key: string;
      lat?: number;
      lng?: number;
      displayName?: string;
    }> = [];
    for (const place of args.places.slice(0, MAX_REQUESTS_PER_RUN)) {
      const query = `${place.venueName}, ${place.area || ""}, ${args.city}`
        .replace(/\s+,/g, ",")
        .trim();
      const key = normalizeQuery(query);
      const cached = await ctx.runQuery(internal.geocode.getCachedGeocode, {
        key,
      });
      if (cached) {
        if (
          cached.lat !== undefined &&
          cached.lng !== undefined &&
          haversineKm(center.lat, center.lng, cached.lat, cached.lng) <=
            MAX_CITY_DISTANCE_KM
        ) {
          resolved.push({
            key: place.key,
            lat: cached.lat,
            lng: cached.lng,
            displayName: cached.displayName,
          });
        } else {
          resolved.push({ key: place.key });
        }
        continue;
      }
      const result = await request(query);
      if (result === undefined) break;
      const lat = result ? Number(result.lat) : undefined;
      const lng = result ? Number(result.lon) : undefined;
      const valid =
        lat !== undefined &&
        lng !== undefined &&
        Number.isFinite(lat) &&
        Number.isFinite(lng);
      const withinCity =
        valid &&
        haversineKm(center.lat, center.lng, lat, lng) <= MAX_CITY_DISTANCE_KM;
      await ctx.runMutation(internal.geocode.storeGeocode, {
        key,
        lat: withinCity ? lat : undefined,
        lng: withinCity ? lng : undefined,
        displayName: result?.display_name,
      });
      resolved.push({
        key: place.key,
        lat: withinCity ? lat : undefined,
        lng: withinCity ? lng : undefined,
        displayName: result?.display_name,
      });
    }
    return resolved;
  },
});
