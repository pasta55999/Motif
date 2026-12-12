import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalMutation, internalQuery, mutation, query } from "./_generated/server";

function cleanName(value: string): string {
  return value.trim().slice(0, 80);
}

export const createBlend = mutation({
  args: {
    deviceId: v.string(),
    title: v.string(),
    city: v.string(),
    creatorName: v.string(),
    peopleCount: v.optional(v.number()),
    days: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const title = cleanName(args.title) || "A motif blend";
    const city = cleanName(args.city) || "Dubai";
    const peopleCount = Math.min(
      20,
      Math.max(1, Math.round(args.peopleCount ?? 2))
    );
    const days = Math.min(7, Math.max(1, Math.round(args.days ?? 1)));
    let code = "";
    for (let attempt = 0; attempt < 8; attempt += 1) {
      code = Math.random().toString(36).slice(2, 8).toUpperCase();
      if (
        !(await ctx.db
          .query("blends")
          .withIndex("by_code", (q) => q.eq("code", code))
          .first())
      ) {
        break;
      }
    }
    const createdAt = Date.now();
    const blendId = await ctx.db.insert("blends", {
      code,
      title,
      city,
      peopleCount,
      days,
      creatorDeviceId: args.deviceId,
      createdAt,
    });
    await ctx.db.insert("blendMembers", {
      blendId,
      name: cleanName(args.creatorName) || "You",
      deviceId: args.deviceId,
      createdAt,
    });
    return code;
  },
});

export const updateTrip = mutation({
  args: {
    blendId: v.id("blends"),
    city: v.string(),
    peopleCount: v.number(),
    days: v.number(),
  },
  handler: async (ctx, args) => {
    const blend = await ctx.db.get(args.blendId);
    if (!blend) throw new Error("Blend not found.");
    await ctx.db.patch(args.blendId, {
      city: cleanName(args.city) || "Dubai",
      peopleCount: Math.min(20, Math.max(1, Math.round(args.peopleCount))),
      days: Math.min(7, Math.max(1, Math.round(args.days))),
    });
  },
});

export const joinBlend = mutation({
  args: { code: v.string(), name: v.string(), deviceId: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const blend = await ctx.db
      .query("blends")
      .withIndex("by_code", (q) => q.eq("code", args.code.trim().toUpperCase()))
      .first();
    if (!blend) throw new Error("Blend not found.");
    const name = cleanName(args.name);
    if (!name) throw new Error("Add your name to join.");
    const existing = await ctx.db
      .query("blendMembers")
      .withIndex("by_blend", (q) => q.eq("blendId", blend._id))
      .collect();
    const matching = existing.find(
      (member) =>
        member.name.toLowerCase() === name.toLowerCase() &&
        member.deviceId === args.deviceId
    );
    if (matching) return matching._id;
    return await ctx.db.insert("blendMembers", {
      blendId: blend._id,
      name,
      deviceId: args.deviceId,
      createdAt: Date.now(),
    });
  },
});

export const addMember = mutation({
  args: { blendId: v.id("blends"), name: v.string() },
  handler: async (ctx, args) => {
    const name = cleanName(args.name);
    if (!name) throw new Error("Add a name for this member.");
    return await ctx.db.insert("blendMembers", {
      blendId: args.blendId,
      name,
      createdAt: Date.now(),
    });
  },
});

export const createPendingItem = internalMutation({
  args: {
    blendId: v.id("blends"),
    memberId: v.id("blendMembers"),
    url: v.string(),
    platform: v.string(),
    platformId: v.string(),
    status: v.union(v.literal("pending"), v.literal("failed")),
    failReason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const member = await ctx.db.get(args.memberId);
    if (!member || member.blendId !== args.blendId) {
      throw new Error("That member isn't part of this blend.");
    }
    const itemId = await ctx.db.insert("blendItems", {
      ...args,
      createdAt: Date.now(),
    });
    if (args.status === "pending") {
      await ctx.scheduler.runAfter(0, internal.blend.acquireItem, { itemId });
    }
    return itemId;
  },
});

export const getBlendById = internalQuery({
  args: { blendId: v.id("blends") },
  handler: async (ctx, { blendId }) => {
    const blend = await ctx.db.get(blendId);
    if (!blend) return null;
    const [members, items, analysis] = await Promise.all([
      ctx.db
        .query("blendMembers")
        .withIndex("by_blend", (q) => q.eq("blendId", blendId))
        .collect(),
      ctx.db
        .query("blendItems")
        .withIndex("by_blend", (q) => q.eq("blendId", blendId))
        .collect(),
      ctx.db
        .query("blendAnalyses")
        .withIndex("by_blend", (q) => q.eq("blendId", blendId))
        .order("desc")
        .first(),
    ]);
    return { blend, members, items, analysis };
  },
});

export const getBlend = query({
  args: { code: v.string() },
  handler: async (ctx, { code }) => {
    const blend = await ctx.db
      .query("blends")
      .withIndex("by_code", (q) => q.eq("code", code.trim().toUpperCase()))
      .first();
    if (!blend) return null;
    const [members, items, analysis] = await Promise.all([
      ctx.db
        .query("blendMembers")
        .withIndex("by_blend", (q) => q.eq("blendId", blend._id))
        .collect(),
      ctx.db
        .query("blendItems")
        .withIndex("by_blend", (q) => q.eq("blendId", blend._id))
        .order("desc")
        .collect(),
      ctx.db
        .query("blendAnalyses")
        .withIndex("by_blend", (q) => q.eq("blendId", blend._id))
        .order("desc")
        .first(),
    ]);
    return { blend, members, items, analysis };
  },
});

export const getItem = internalQuery({
  args: { itemId: v.id("blendItems") },
  handler: async (ctx, { itemId }) => await ctx.db.get(itemId),
});

export const getCachedContent = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) =>
    await ctx.db
      .query("orianeContentCache")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first(),
});

export const saveCachedContent = internalMutation({
  args: {
    key: v.string(),
    platform: v.string(),
    platformId: v.string(),
    content: v.any(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("orianeContentCache")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .first();
    if (existing) return existing._id;
    return await ctx.db.insert("orianeContentCache", {
      ...args,
      acquiredAt: Date.now(),
    });
  },
});

export const saveSuggestions = internalMutation({
  args: {
    blendId: v.id("blends"),
    city: v.string(),
    peopleCount: v.number(),
    days: v.number(),
    suggestions: v.array(
      v.object({
        platform: v.string(),
        platformId: v.string(),
        platformUrl: v.string(),
        venueName: v.optional(v.string()),
        handle: v.optional(v.string()),
        captionSnippet: v.string(),
        thumbnailUrl: v.string(),
      })
    ),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.blendId, {
      suggestionParams: {
        city: args.city,
        peopleCount: args.peopleCount,
        days: args.days,
      },
      suggestions: args.suggestions,
    });
  },
});

export const markItemReady = internalMutation({
  args: {
    itemId: v.id("blendItems"),
    platform: v.string(),
    platformId: v.string(),
    url: v.string(),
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
  },
  handler: async (ctx, { itemId, ...fields }) => {
    const item = await ctx.db.get(itemId);
    if (!item) return;
    await ctx.db.patch(itemId, {
      ...fields,
      status: "ready",
      failReason: undefined,
    });
  },
});

export const markItemFailed = internalMutation({
  args: { itemId: v.id("blendItems"), reason: v.string() },
  handler: async (ctx, { itemId, reason }) => {
    const item = await ctx.db.get(itemId);
    if (!item) return;
    await ctx.db.patch(itemId, { status: "failed", failReason: reason });
  },
});

export const removeItem = mutation({
  args: { blendId: v.id("blends"), itemId: v.id("blendItems") },
  handler: async (ctx, { blendId, itemId }) => {
    const item = await ctx.db.get(itemId);
    if (!item || item.blendId !== blendId) return false;
    await ctx.db.delete(itemId);
    return true;
  },
});

export const saveAnalysis = internalMutation({
  args: {
    blendId: v.id("blends"),
    itemIds: v.array(v.id("blendItems")),
    result: v.any(),
  },
  handler: async (ctx, args) =>
    await ctx.db.insert("blendAnalyses", {
      ...args,
      createdAt: Date.now(),
    }),
});
