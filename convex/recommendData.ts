import { v } from "convex/values";
import { internalQuery } from "./_generated/server";

export const recentSavedVenueNames = internalQuery({
  args: { deviceId: v.string() },
  handler: async (ctx, { deviceId }) => {
    const recent = await ctx.db
      .query("savedInspirations")
      .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
      .order("desc")
      .take(60);
    const names = new Set<string>();
    for (const item of recent) {
      const name = item.title.trim();
      if (
        item.kind === "venue" &&
        item.venueVerified &&
        name &&
        name !== "Unnamed place"
      ) {
        names.add(name);
        if (names.size === 2) break;
      }
    }
    return [...names];
  },
});
