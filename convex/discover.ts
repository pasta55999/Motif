import { v } from "convex/values";
import { internalMutation, internalQuery, query } from "./_generated/server";

function normalizeLocationLabel(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function isSpecificLocationText(
  value: string | undefined,
  location: {
    locationCountry?: string;
    locationCountryCode?: string;
  }
): boolean {
  if (!value?.trim()) return false;
  const genericLabels = new Set(
    [
      location.locationCountry,
      location.locationCountryCode,
      "United Arab Emirates",
      "UAE",
      "Emirates",
    ]
      .filter((label): label is string => Boolean(label?.trim()))
      .map(normalizeLocationLabel)
  );
  if (location.locationCountryCode?.toUpperCase() === "AE") {
    genericLabels.add("ae");
  }

  const normalized = normalizeLocationLabel(value);
  if (genericLabels.has(normalized)) return false;
  const parts = value
    .split(/[,|·]/)
    .map(normalizeLocationLabel)
    .filter(Boolean);
  return !(parts.length > 1 && parts.every((part) => genericLabels.has(part)));
}

function hasSpecificLocation(item: {
  locationName?: string;
  locationCity?: string;
  locationCountry?: string;
  locationCountryCode?: string;
  locationAddress?: string;
  locationCoordinatesSource?: string;
  latitude?: number;
  longitude?: number;
}): boolean {
  return (
    ((item.locationCoordinatesSource === "platform" ||
      item.locationCoordinatesSource === "geocoded") &&
      item.latitude !== undefined &&
      item.longitude !== undefined) ||
    [
      item.locationName,
      item.locationCity,
      item.locationAddress,
    ].some((value) => isSpecificLocationText(value, item))
  );
}

export const getDiscoveriesForCapture = query({
  args: { captureId: v.id("captures") },
  handler: async (ctx, { captureId }) => {
    const capture = await ctx.db.get(captureId);
    const items = await ctx.db
      .query("discoveries")
      .withIndex("by_capture", (q) => q.eq("captureId", captureId))
      .collect();
    items.sort((a, b) => {
      const aHasLocation = hasSpecificLocation(a);
      const bHasLocation = hasSpecificLocation(b);
      return Number(bHasLocation) - Number(aHasLocation) || b.tasteScore - a.tasteScore;
    });
    return { capture, items };
  },
});

export const getCachedSearch = internalQuery({
  args: { cacheKey: v.string() },
  handler: async (ctx, { cacheKey }) => {
    const row = await ctx.db
      .query("orianeCache")
      .withIndex("by_key", (q) => q.eq("cacheKey", cacheKey))
      .first();
    if (!row) return null;
    if (row.expiresAt < Date.now()) return null;
    return row;
  },
});

export const saveCachedSearch = internalMutation({
  args: {
    cacheKey: v.string(),
    assetId: v.optional(v.string()),
    strategy: v.string(),
    resultsJson: v.string(),
    ttlMs: v.number(),
  },
  handler: async (ctx, { cacheKey, assetId, strategy, resultsJson, ttlMs }) => {
    const existing = await ctx.db
      .query("orianeCache")
      .withIndex("by_key", (q) => q.eq("cacheKey", cacheKey))
      .first();
    const now = Date.now();
    if (existing) {
      await ctx.db.patch(existing._id, {
        assetId,
        strategy,
        resultsJson,
        createdAt: now,
        expiresAt: now + ttlMs,
      });
      return existing._id;
    }
    return await ctx.db.insert("orianeCache", {
      cacheKey,
      assetId,
      strategy,
      resultsJson,
      createdAt: now,
      expiresAt: now + ttlMs,
    });
  },
});

export const getProfileInternal = internalQuery({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) => {
    return await ctx.db
      .query("profiles")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .first();
  },
});

export const persistCaptureAndDiscoveries = internalMutation({
  args: {
    deviceId: v.string(),
    mode: v.union(
      v.literal("shutter"),
      v.literal("screenshot"),
      v.literal("recommendation")
    ),
    visionStatus: v.union(v.literal("ok"), v.literal("fallback")),
    orianeStatus: v.union(
      v.literal("ok"),
      v.literal("no_results"),
      v.literal("error")
    ),
    notices: v.array(v.string()),
    moodHeadline: v.string(),
    moodDescription: v.string(),
    lighting: v.string(),
    setting: v.string(),
    palette: v.array(v.string()),
    moodTags: v.array(v.string()),
    detectedVenueHint: v.optional(v.string()),
    detectedHandleHint: v.optional(v.string()),
    orianeAssetId: v.optional(v.string()),
    recommendationQueryText: v.optional(v.string()),
    recommendationReasons: v.optional(v.array(v.string())),
    coldStart: v.optional(v.boolean()),
    searchStrategy: v.string(),
    discoveries: v.array(
      v.object({
        orianeContentId: v.string(),
        platform: v.string(),
        platformId: v.string(),
        platformUrl: v.string(),
        embedUrl: v.optional(v.string()),
        thumbnailUrl: v.optional(v.string()),
        profileHandle: v.string(),
        profileDisplayName: v.optional(v.string()),
        profilePictureUrl: v.optional(v.string()),
        viewsCount: v.optional(v.number()),
        likesCount: v.optional(v.number()),
        publishedAt: v.optional(v.string()),
        venueName: v.string(),
        venueVerified: v.boolean(),
        locationName: v.optional(v.string()),
        locationCity: v.optional(v.string()),
        locationCountry: v.optional(v.string()),
        locationCountryCode: v.optional(v.string()),
        locationAddress: v.optional(v.string()),
        hasVenueLevelLocation: v.boolean(),
        locationCoordinatesSource: v.optional(v.string()),
        latitude: v.optional(v.number()),
        longitude: v.optional(v.number()),
        distanceKm: v.optional(v.number()),
        estimatedDriveMin: v.optional(v.number()),
        priceMention: v.optional(v.string()),
        priceAedMin: v.optional(v.number()),
        priceIsEstimate: v.boolean(),
        creatorInsight: v.optional(v.string()),
        insightSource: v.optional(v.string()),
        caption: v.optional(v.string()),
        transcript: v.optional(v.string()),
        matchedMoodTags: v.array(v.string()),
        tasteScore: v.number(),
        noveltyScore: v.number(),
      })
    ),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const captureId = await ctx.db.insert("captures", {
      deviceId: args.deviceId,
      mode: args.mode,
      visionStatus: args.visionStatus,
      orianeStatus: args.orianeStatus,
      notices: args.notices,
      moodHeadline: args.moodHeadline,
      moodDescription: args.moodDescription,
      lighting: args.lighting,
      setting: args.setting,
      palette: args.palette,
      moodTags: args.moodTags,
      detectedVenueHint: args.detectedVenueHint,
      detectedHandleHint: args.detectedHandleHint,
      orianeAssetId: args.orianeAssetId,
      recommendationQueryText: args.recommendationQueryText,
      recommendationReasons: args.recommendationReasons,
      coldStart: args.coldStart,
      searchStrategy: args.searchStrategy,
      resultCount: args.discoveries.length,
      createdAt: now,
    });

    for (const item of args.discoveries) {
      await ctx.db.insert("discoveries", {
        captureId,
        deviceId: args.deviceId,
        ...item,
        status: "pending",
        createdAt: now,
      });
    }

    // Increment capture count & lightly reinforce captured lighting/mood in Taste Graph
    if (args.mode !== "recommendation") {
      const profile = await ctx.db
        .query("profiles")
        .withIndex("by_device", (q) => q.eq("deviceId", args.deviceId))
        .first();

      if (profile) {
        const moodWeights = { ...profile.moodWeights };
        const lightingWeights = { ...profile.lightingWeights };
        for (const tag of args.moodTags) {
          moodWeights[tag] = Math.min(10, (moodWeights[tag] ?? 0) + 0.3);
        }
        lightingWeights[args.lighting] = Math.min(
          10,
          (lightingWeights[args.lighting] ?? 0) + 0.4
        );
        await ctx.db.patch(profile._id, {
          totalCaptures: profile.totalCaptures + 1,
          moodWeights,
          lightingWeights,
          updatedAt: now,
        });
      } else {
        const moodWeights: Record<string, number> = {};
        for (const tag of args.moodTags) moodWeights[tag] = 0.3;
        await ctx.db.insert("profiles", {
          deviceId: args.deviceId,
          city: "Dubai",
          countryCode: "AE",
          maxBudgetAed: 200,
          maxDistanceKm: 15,
          adventurousness: 0.45,
          companionContext: "solo",
          moodWeights,
          lightingWeights: { [args.lighting]: 0.4 },
          totalCaptures: 1,
          totalAccepted: 0,
          totalRejected: 0,
          totalSaved: 0,
          updatedAt: now,
        });
      }
    }

    return captureId;
  },
});
