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
    mode: v.union(
      v.literal("shutter"),
      v.literal("screenshot"),
      v.literal("recommendation")
    ),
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
    recommendationQueryText: v.optional(v.string()),
    recommendationReasons: v.optional(v.array(v.string())),
    coldStart: v.optional(v.boolean()),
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
    platformId: v.optional(v.string()),
    platformUrl: v.optional(v.string()),
    profileHandle: v.optional(v.string()),
    locationName: v.optional(v.string()),
    locationCity: v.optional(v.string()),
    locationCountry: v.optional(v.string()),
    locationCountryCode: v.optional(v.string()),
    locationAddress: v.optional(v.string()),
    hasVenueLevelLocation: v.optional(v.boolean()),
    locationCoordinatesSource: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    priceMention: v.optional(v.string()),
    creatorInsight: v.optional(v.string()),
    moodTags: v.array(v.string()),
    palette: v.array(v.string()),
    createdAt: v.number(),
  })
    .index("by_device", ["deviceId", "createdAt"])
    .index("by_device_platform_post", ["deviceId", "platform", "platformId"])
    .index("by_discovery", ["discoveryId"]),

  orianeCache: defineTable({
    cacheKey: v.string(),
    assetId: v.optional(v.string()),
    strategy: v.string(),
    resultsJson: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  }).index("by_key", ["cacheKey"]),

  geocodes: defineTable({
    key: v.string(),
    lat: v.optional(v.number()),
    lng: v.optional(v.number()),
    displayName: v.optional(v.string()),
    fetchedAt: v.number(),
  }).index("by_key", ["key"]),

  blends: defineTable({
    code: v.string(),
    title: v.string(),
    city: v.string(),
    peopleCount: v.optional(v.number()),
    days: v.optional(v.number()),
    suggestionParams: v.optional(
      v.object({
        city: v.string(),
        peopleCount: v.number(),
        days: v.number(),
      })
    ),
    suggestions: v.optional(
      v.array(
        v.object({
          platform: v.string(),
          platformId: v.string(),
          platformUrl: v.string(),
          venueName: v.optional(v.string()),
          handle: v.optional(v.string()),
          captionSnippet: v.string(),
          thumbnailUrl: v.string(),
        })
      )
    ),
    creatorDeviceId: v.string(),
    createdAt: v.number(),
  })
    .index("by_code", ["code"])
    .index("by_creator", ["creatorDeviceId", "createdAt"]),

  blendMembers: defineTable({
    blendId: v.id("blends"),
    name: v.string(),
    deviceId: v.optional(v.string()),
    createdAt: v.number(),
  }).index("by_blend", ["blendId", "createdAt"]),

  blendItems: defineTable({
    blendId: v.id("blends"),
    memberId: v.id("blendMembers"),
    url: v.string(),
    platform: v.string(),
    platformId: v.string(),
    status: v.union(v.literal("pending"), v.literal("ready"), v.literal("failed")),
    failReason: v.optional(v.string()),
    caption: v.optional(v.string()),
    transcript: v.optional(v.string()),
    onScreenText: v.optional(v.string()),
    locationName: v.optional(v.string()),
    locationAddress: v.optional(v.string()),
    locationCity: v.optional(v.string()),
    latitude: v.optional(v.number()),
    longitude: v.optional(v.number()),
    coordinatesSource: v.optional(v.string()),
    thumbnailUrl: v.optional(v.string()),
    handle: v.optional(v.string()),
    platformUrl: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_blend", ["blendId", "createdAt"])
    .index("by_member", ["memberId", "createdAt"]),

  blendAnalyses: defineTable({
    blendId: v.id("blends"),
    createdAt: v.number(),
    itemIds: v.array(v.id("blendItems")),
    result: v.any(),
  }).index("by_blend", ["blendId", "createdAt"]),

  orianeContentCache: defineTable({
    key: v.string(),
    platform: v.string(),
    platformId: v.string(),
    content: v.any(),
    acquiredAt: v.number(),
  }).index("by_key", ["key"]),
});
