import { v } from "convex/values";
import { parseSocialPostUrl } from "./blendUtils";
import { internalMutation, internalQuery } from "./_generated/server";

const linkSaveFields = v.object({
  platform: v.string(),
  platformId: v.string(),
  kind: v.union(v.literal("venue"), v.literal("inspiration")),
  title: v.string(),
  subtitle: v.optional(v.string()),
  venueVerified: v.boolean(),
  thumbnailUrl: v.optional(v.string()),
  platformUrl: v.string(),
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
});

export const findSavedForPlatform = internalQuery({
  args: {
    deviceId: v.string(),
    platform: v.string(),
    platformId: v.string(),
  },
  handler: async (ctx, args) => {
    const indexed = await ctx.db
      .query("savedInspirations")
      .withIndex("by_device_platform_post", (q) =>
        q
          .eq("deviceId", args.deviceId)
          .eq("platform", args.platform)
          .eq("platformId", args.platformId)
      )
      .first();
    if (indexed) return { savedId: indexed._id };
    const deviceItems = await ctx.db
      .query("savedInspirations")
      .withIndex("by_device", (q) => q.eq("deviceId", args.deviceId))
      .collect();
    const saved = deviceItems.find((item) => {
      if (
        item.platform?.toLowerCase() !== args.platform.toLowerCase() ||
        !item.platformUrl
      ) {
        return false;
      }
      const parsed = parseSocialPostUrl(item.platformUrl);
      return (
        parsed?.platform === args.platform &&
        parsed.platformId === args.platformId
      );
    });
    return saved ? { savedId: saved._id } : null;
  },
});

export const saveFromLink = internalMutation({
  args: {
    deviceId: v.string(),
    saved: linkSaveFields,
  },
  handler: async (ctx, { deviceId, saved }) => {
    const indexed = await ctx.db
      .query("savedInspirations")
      .withIndex("by_device_platform_post", (q) =>
        q
          .eq("deviceId", deviceId)
          .eq("platform", saved.platform)
          .eq("platformId", saved.platformId)
      )
      .first();
    const deviceItems = indexed
      ? []
      : await ctx.db
          .query("savedInspirations")
          .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
          .collect();
    const existing =
      indexed ??
      deviceItems.find((item) => {
        if (
          item.platform?.toLowerCase() !== saved.platform.toLowerCase() ||
          !item.platformUrl
        ) {
          return false;
        }
        const parsed = parseSocialPostUrl(item.platformUrl);
        return (
          parsed?.platform === saved.platform &&
          parsed.platformId === saved.platformId
        );
      });
    if (existing) return { duplicate: true as const, savedId: existing._id };
    const savedId = await ctx.db.insert("savedInspirations", {
      deviceId,
      ...saved,
      createdAt: Date.now(),
    });
    return { duplicate: false as const, savedId };
  },
});
