import { v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";

const DEFAULT_PROFILE = {
  city: "Dubai",
  countryCode: "AE",
  maxBudgetAed: 200,
  maxDistanceKm: 15,
  adventurousness: 0.45,
  companionContext: "solo",
  moodWeights: {} as Record<string, number>,
  lightingWeights: {} as Record<string, number>,
  totalCaptures: 0,
  totalAccepted: 0,
  totalRejected: 0,
  totalSaved: 0,
};

export const getProfile = query({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) => {
    const existing = await ctx.db
      .query("profiles")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .first();
    if (existing) return existing;
    return {
      _id: null,
      deviceId,
      ...DEFAULT_PROFILE,
      updatedAt: Date.now(),
    };
  },
});

export const ensureProfile = mutation({
  args: {
    deviceId: v.string(),
    city: v.optional(v.string()),
    countryCode: v.optional(v.string()),
  },
  handler: async (ctx, { deviceId, city, countryCode }) => {
    const existing = await ctx.db
      .query("profiles")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .first();
    if (existing) return existing._id;
    return await ctx.db.insert("profiles", {
      deviceId,
      ...DEFAULT_PROFILE,
      city: city ?? DEFAULT_PROFILE.city,
      countryCode: countryCode ?? DEFAULT_PROFILE.countryCode,
      updatedAt: Date.now(),
    });
  },
});

export const updatePreferences = mutation({
  args: {
    deviceId: v.string(),
    city: v.optional(v.string()),
    countryCode: v.optional(v.string()),
    maxBudgetAed: v.optional(v.number()),
    maxDistanceKm: v.optional(v.number()),
    adventurousness: v.optional(v.number()),
    companionContext: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("profiles")
      .withIndex("by_device", (q) => q.eq("deviceId", args.deviceId))
      .first();

    const patch = {
      ...(args.city !== undefined ? { city: args.city } : {}),
      ...(args.countryCode !== undefined ? { countryCode: args.countryCode } : {}),
      ...(args.maxBudgetAed !== undefined ? { maxBudgetAed: args.maxBudgetAed } : {}),
      ...(args.maxDistanceKm !== undefined ? { maxDistanceKm: args.maxDistanceKm } : {}),
      ...(args.adventurousness !== undefined
        ? { adventurousness: Math.max(0, Math.min(1, args.adventurousness)) }
        : {}),
      ...(args.companionContext !== undefined
        ? { companionContext: args.companionContext }
        : {}),
      updatedAt: Date.now(),
    };

    if (!existing) {
      return await ctx.db.insert("profiles", {
        deviceId: args.deviceId,
        ...DEFAULT_PROFILE,
        ...patch,
      });
    }
    await ctx.db.patch(existing._id, patch);
    return existing._id;
  },
});

export const recordDiscoveryAction = mutation({
  args: {
    deviceId: v.string(),
    discoveryId: v.id("discoveries"),
    action: v.union(
      v.literal("went"),
      v.literal("saved"),
      v.literal("closer_cheaper"),
      v.literal("more_adventurous"),
      v.literal("not_interested")
    ),
  },
  handler: async (ctx, { deviceId, discoveryId, action }) => {
    const discovery = await ctx.db.get(discoveryId);
    if (!discovery) throw new Error("Discovery not found.");

    const capture = await ctx.db.get(discovery.captureId);
    let profile = await ctx.db
      .query("profiles")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .first();

    if (!profile) {
      const id = await ctx.db.insert("profiles", {
        deviceId,
        ...DEFAULT_PROFILE,
        updatedAt: Date.now(),
      });
      profile = await ctx.db.get(id);
    }
    if (!profile) return null;

    if (action === "saved") {
      const existingSaved = await ctx.db
        .query("savedInspirations")
        .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
        .collect();
      if (
        existingSaved.some(
          (saved) =>
            saved.discoveryId === discoveryId ||
            saved.platformUrl === discovery.platformUrl
        )
      ) {
        return {
          maxBudgetAed: profile.maxBudgetAed,
          maxDistanceKm: profile.maxDistanceKm,
          adventurousness: profile.adventurousness,
          totalAccepted: profile.totalAccepted,
          totalRejected: profile.totalRejected,
          totalSaved: profile.totalSaved,
        };
      }
    }

    const moodWeights = { ...profile.moodWeights };
    const lightingWeights = { ...profile.lightingWeights };
    let maxBudgetAed = profile.maxBudgetAed;
    let maxDistanceKm = profile.maxDistanceKm;
    let adventurousness = profile.adventurousness;
    let totalAccepted = profile.totalAccepted;
    let totalRejected = profile.totalRejected;
    let totalSaved = profile.totalSaved;

    const delta =
      action === "went"
        ? 2.0
        : action === "saved"
          ? 1.2
          : action === "not_interested"
            ? -1.0
            : 0.25;

    for (const tag of discovery.matchedMoodTags) {
      moodWeights[tag] = Math.max(-5, Math.min(10, (moodWeights[tag] ?? 0) + delta));
    }
    if (capture?.lighting) {
      lightingWeights[capture.lighting] = Math.max(
        -5,
        Math.min(10, (lightingWeights[capture.lighting] ?? 0) + delta * 0.7)
      );
    }

    if (action === "went") {
      totalAccepted += 1;
      await ctx.db.patch(discoveryId, {
        status: discovery.status === "saved" ? "saved" : "went",
      });
    } else if (action === "saved") {
      totalSaved += 1;
      await ctx.db.patch(discoveryId, { status: "saved" });
      await ctx.db.insert("savedInspirations", {
        deviceId,
        kind: "venue",
        captureId: discovery.captureId,
        discoveryId,
        title: discovery.venueName,
        subtitle: capture?.moodHeadline,
        venueVerified: discovery.venueVerified,
        thumbnailUrl: discovery.thumbnailUrl,
        platform: discovery.platform,
        platformId: discovery.platformId,
        platformUrl: discovery.platformUrl,
        profileHandle: discovery.profileHandle,
        locationName: discovery.locationName,
        locationCity: discovery.locationCity,
        locationCountry: discovery.locationCountry,
        locationCountryCode: discovery.locationCountryCode,
        locationAddress: discovery.locationAddress,
        hasVenueLevelLocation: discovery.hasVenueLevelLocation,
        locationCoordinatesSource: discovery.locationCoordinatesSource,
        latitude: discovery.latitude,
        longitude: discovery.longitude,
        priceMention: discovery.priceMention,
        creatorInsight: discovery.creatorInsight,
        moodTags: discovery.matchedMoodTags,
        palette: capture?.palette ?? [],
        createdAt: Date.now(),
      });
    } else {
      totalRejected += 1;
      if (action === "closer_cheaper") {
        maxDistanceKm = Math.max(4, Math.round(maxDistanceKm * 0.85));
        maxBudgetAed = Math.max(60, Math.round(maxBudgetAed * 0.88));
        adventurousness = Math.max(0.1, Number((adventurousness - 0.08).toFixed(2)));
      } else if (action === "more_adventurous") {
        adventurousness = Math.min(0.95, Number((adventurousness + 0.14).toFixed(2)));
      }
      await ctx.db.patch(discoveryId, {
        ...(discovery.status === "saved" || discovery.status === "went"
          ? {}
          : { status: "rejected" as const }),
        rejectionAxis: action,
      });
    }

    await ctx.db.patch(profile._id, {
      moodWeights,
      lightingWeights,
      maxBudgetAed,
      maxDistanceKm,
      adventurousness,
      totalAccepted,
      totalRejected,
      totalSaved,
      updatedAt: Date.now(),
    });

    return {
      maxBudgetAed,
      maxDistanceKm,
      adventurousness,
      totalAccepted,
      totalRejected,
      totalSaved,
    };
  },
});

export const recordLinkSave = internalMutation({
  args: {
    deviceId: v.string(),
    moods: v.array(v.string()),
  },
  handler: async (ctx, { deviceId, moods }) => {
    let profile = await ctx.db
      .query("profiles")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .first();
    if (!profile) {
      const id = await ctx.db.insert("profiles", {
        deviceId,
        ...DEFAULT_PROFILE,
        updatedAt: Date.now(),
      });
      profile = await ctx.db.get(id);
    }
    if (!profile) return;

    const moodWeights = { ...profile.moodWeights };
    for (const mood of [...new Set(moods)].slice(0, 5)) {
      moodWeights[mood] = Math.max(
        -5,
        Math.min(10, (moodWeights[mood] ?? 0) + 1.2)
      );
    }
    await ctx.db.patch(profile._id, {
      moodWeights,
      totalSaved: profile.totalSaved + 1,
      updatedAt: Date.now(),
    });
  },
});

export const resetTasteGraph = mutation({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) => {
    const existing = await ctx.db
      .query("profiles")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .first();
    if (!existing) return;
    await ctx.db.patch(existing._id, {
      moodWeights: {},
      lightingWeights: {},
      adventurousness: 0.45,
      maxBudgetAed: 200,
      maxDistanceKm: 15,
      totalAccepted: 0,
      totalRejected: 0,
      totalSaved: 0,
      updatedAt: Date.now(),
    });
  },
});
