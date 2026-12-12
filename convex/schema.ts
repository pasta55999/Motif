import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  profiles: defineTable({
    deviceId: v.string(),
    city: v.string(),
    countryCode: v.string(),
    maxBudgetAed: v.number(),
    maxDistanceKm: v.number(),
    adventurousness: v.number(), // 0.0 (familiar/safe) to 1.0 (adventurous/wildcard)
    companionContext: v.string(), // "solo" | "friends" | "date" | "family"
    moodWeights: v.record(v.string(), v.number()),
    lightingWeights: v.record(v.string(), v.number()),
    totalCaptures: v.number(),
    totalAccepted: v.number(),
    totalRejected: v.number(),
    totalSaved: v.number(),
    updatedAt: v.number(),
  }).index("by_device", ["deviceId"]),

  captures: defineTable({
    deviceId: v.string(),
    mode: v.union(v.literal("shutter"), v.literal("screenshot")),
    previewDataUrl: v.optional(v.string()),
    visionStatus: v.optional(v.union(v.literal("ok"), v.literal("fallback"))),
    orianeStatus: v.optional(
      v.union(v.literal("ok"), v.literal("no_results"), v.literal("error"))
    ),
    notices: v.optional(v.array(v.string())),
    moodHeadline: v.string(),
    moodDescription: v.string(),
    lighting: v.string(),
    setting: v.string(),
    palette: v.array(v.string()),
    moodTags: v.array(v.string()),
    detectedVenueHint: v.optional(v.string()),
    detectedHandleHint: v.optional(v.string()),
    orianeAssetId: v.optional(v.string()),
    searchStrategy: v.string(),
    resultCount: v.number(),
    createdAt: v.number(),
  }).index("by_device", ["deviceId", "createdAt"]),

  discoveries: defineTable({
    captureId: v.id("captures"),
    deviceId: v.string(),
    orianeContentId: v.string(),
    platform: v.string(), // "instagram" | "tiktok" | "youtube"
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
    hasVenueLevelLocation: v.optional(v.boolean()),
    locationCoordinatesSource: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    distanceKm: v.optional(v.number()),
    estimatedDriveMin: v.optional(v.number()),
    priceMention: v.optional(v.string()),
    priceAedMin: v.optional(v.number()),
    priceIsEstimate: v.boolean(),
    creatorInsight: v.optional(v.string()),
    insightSource: v.optional(v.string()), // "transcript" | "caption" | "onScreenText"
    caption: v.optional(v.string()),
    transcript: v.optional(v.string()),
    matchedMoodTags: v.array(v.string()),
    tasteScore: v.number(),
    noveltyScore: v.number(),
    status: v.union(
      v.literal("pending"),
      v.literal("saved"),
      v.literal("went"),
      v.literal("rejected")
    ),
    rejectionAxis: v.optional(
      v.union(
        v.literal("closer_cheaper"),
        v.literal("more_adventurous"),
        v.literal("not_interested")
      )
    ),
    createdAt: v.number(),
  })
    .index("by_capture", ["captureId"])
    .index("by_device", ["deviceId", "createdAt"]),

  savedInspirations: defineTable({
    deviceId: v.string(),
    kind: v.union(v.literal("venue"), v.literal("inspiration")),
    captureId: v.optional(v.id("captures")),
    discoveryId: v.optional(v.id("discoveries")),
    title: v.string(),
    subtitle: v.optional(v.string()),
    venueVerified: v.boolean(),
    thumbnailUrl: v.optional(v.string()),
    platform: v.optional(v.string()),
    platformUrl: v.optional(v.string()),
    profileHandle: v.optional(v.string()),
    locationName: v.optional(v.string()),
    locationCity: v.optional(v.string()),
    locationCountry: v.optional(v.string()),
    locationCountryCode: v.optional(v.string()),
    locationAddress: v.optional(v.string()),
    hasVenueLevelLocation: v.optional(v.boolean()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    priceMention: v.optional(v.string()),
    creatorInsight: v.optional(v.string()),
    moodTags: v.array(v.string()),
    palette: v.array(v.string()),
    createdAt: v.number(),
  }).index("by_device", ["deviceId", "createdAt"]),

  orianeCache: defineTable({
    cacheKey: v.string(),
    assetId: v.optional(v.string()),
    strategy: v.string(),
    resultsJson: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  }).index("by_key", ["cacheKey"]),
});
