import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, mutation, query } from "./_generated/server";

type AddFromLinkResult =
  | {
      ok: true;
      savedId: Id<"savedInspirations">;
      venueName: string | null;
    }
  | {
      ok: false;
      reason: string;
      savedId?: Id<"savedInspirations">;
    };

export const addFromLink = action({
  args: {
    deviceId: v.string(),
    url: v.string(),
  },
  handler: async (ctx, args): Promise<AddFromLinkResult> =>
    await ctx.runAction(internal.savedActions.addFromLink, args),
});

export const listSaved = query({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) => {
    return await ctx.db
      .query("savedInspirations")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .order("desc")
      .take(60);
  },
});

export const listRecentCaptures = query({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) => {
    return await ctx.db
      .query("captures")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .order("desc")
      .take(12);
  },
});

export const saveUnidentifiedInspiration = mutation({
  args: {
    deviceId: v.string(),
    captureId: v.optional(v.id("captures")),
    title: v.string(),
    subtitle: v.optional(v.string()),
    thumbnailUrl: v.optional(v.string()),
    previewDataUrl: v.optional(v.string()),
    moodTags: v.array(v.string()),
    palette: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    return await ctx.db.insert("savedInspirations", {
      deviceId: args.deviceId,
      kind: "inspiration",
      captureId: args.captureId,
      title: args.title,
      subtitle: args.subtitle,
      venueVerified: false,
      thumbnailUrl: args.thumbnailUrl ?? args.previewDataUrl,
      moodTags: args.moodTags,
      palette: args.palette,
      createdAt: Date.now(),
    });
  },
});

export const removeSaved = mutation({
  args: { id: v.id("savedInspirations") },
  handler: async (ctx, { id }) => {
    await ctx.db.delete(id);
  },
});
