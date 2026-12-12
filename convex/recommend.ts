"use node";

import crypto from "crypto";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { createTextAsset } from "./oriane";
import { runPostAssetPipeline } from "./discoveryPipeline";

const steerValidator = v.object({
  query: v.optional(v.string()),
  moods: v.optional(v.array(v.string())),
  budgetAedMax: v.optional(v.number()),
  maxDistanceKm: v.optional(v.number()),
});

function cleanPart(value: string | undefined): string | undefined {
  const part = value?.replace(/\s+/g, " ").trim();
  return part || undefined;
}

function humanize(value: string): string {
  return value.replace(/[._-]+/g, " ").replace(/\s+/g, " ").trim();
}

function buildQueryText(
  city: string,
  steer: {
    query?: string;
    moods?: string[];
  } | undefined,
  profile: {
    moodWeights: Record<string, number>;
    lightingWeights: Record<string, number>;
  } | null,
  coldStart: boolean
): string {
  if (coldStart) {
    return `beautiful cafés, restaurants and hidden spots in ${city}`.slice(
      0,
      300
    );
  }

  const topMoods = Object.entries(profile?.moodWeights ?? {})
    .filter(([, weight]) => weight > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 3)
    .map(([mood]) => humanize(mood));
  const selectedMoods =
    steer?.moods?.length
      ? steer.moods.map(humanize).filter(Boolean)
      : topMoods;
  const topLighting = Object.entries(profile?.lightingWeights ?? {})
    .filter(([, weight]) => weight > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  const pieces = [
    cleanPart(steer?.query),
    ...selectedMoods.map(cleanPart),
    cleanPart(topLighting ? `${humanize(topLighting)} light` : undefined),
  ].filter((part): part is string => Boolean(part));
  const uniquePieces = pieces.filter(
    (piece, index) =>
      pieces.findIndex((other) => other.toLowerCase() === piece.toLowerCase()) ===
      index
  );
  const suffix = `places in ${city}`;
  const prefixLimit = Math.max(0, 299 - suffix.length);
  const prefix = uniquePieces.join(" ").slice(0, prefixLimit).trim();
  return `${prefix ? `${prefix} ` : ""}${suffix}`.slice(0, 300);
}

export const forYou = action({
  args: {
    deviceId: v.string(),
    city: v.string(),
    steer: v.optional(steerValidator),
    userLat: v.optional(v.number()),
    userLng: v.optional(v.number()),
  },
  handler: async (
    ctx,
    args
  ): Promise<{
    captureId: Id<"captures">;
    reasons: string[];
    queryText: string;
    strategy: string;
    coldStart: boolean;
  }> => {
    const profile = await ctx.runQuery(internal.discover.getProfileInternal, {
      deviceId: args.deviceId,
    });
    const savedVenueNames = await ctx.runQuery(
      internal.recommendData.recentSavedVenueNames,
      { deviceId: args.deviceId }
    );
    const moodWeights = (profile?.moodWeights ?? {}) as Record<string, number>;
    const lightingWeights = (profile?.lightingWeights ?? {}) as Record<
      string,
      number
    >;
    const topMoods = Object.entries(moodWeights)
      .filter(([, weight]) => weight > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([mood]) => mood);
    const topLighting = Object.entries(lightingWeights)
      .filter(([, weight]) => weight > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
    const selectedMoods =
      args.steer?.moods?.length
        ? args.steer.moods
        : topMoods;
    const hasPositiveWeights = [...Object.values(moodWeights), ...Object.values(lightingWeights)]
      .some((weight) => weight > 0);
    const hasSteer =
      Boolean(cleanPart(args.steer?.query)) ||
      Boolean(args.steer?.moods?.length) ||
      args.steer?.budgetAedMax !== undefined ||
      args.steer?.maxDistanceKm !== undefined;
    const coldStart =
      !hasPositiveWeights && savedVenueNames.length === 0 && !hasSteer;
    const queryText = buildQueryText(args.city, args.steer, profile, coldStart);
    const reasons: string[] = [];

    if (coldStart) {
      reasons.push(`Popular with creators in ${args.city}`);
    } else {
      if (cleanPart(args.steer?.query)) {
        reasons.push(`You asked for "${cleanPart(args.steer?.query)}"`);
      }
      if (args.steer?.moods?.length && !args.steer.query?.trim()) {
        reasons.push(
          `You asked for ${args.steer.moods.map(humanize).join(", ")}`
        );
      }
      if (topMoods.length > 0 || topLighting) {
        const liked = topMoods.slice(0, 2).map(humanize);
        const lighting = topLighting ? `${humanize(topLighting)} light` : undefined;
        const preferences = [...liked, ...(lighting ? [lighting] : [])];
        if (preferences.length > 0) {
          reasons.push(`You like ${preferences.join(", ")} spots`);
        }
      }
      for (const name of savedVenueNames) {
        reasons.push(`Because you saved ${name}`);
      }
      if (args.steer?.budgetAedMax !== undefined) {
        reasons.push(`Within AED ${args.steer.budgetAedMax}`);
      }
      if (args.steer?.maxDistanceKm !== undefined) {
        reasons.push(`Within ${args.steer.maxDistanceKm} km`);
      }
      if (reasons.length === 0) {
        reasons.push(`Places in ${args.city}`);
      }
    }

    const hash = crypto
      .createHash("sha256")
      .update(queryText)
      .update(`:${args.city.trim().toLowerCase()}`)
      .digest("hex");
    const cacheKey = `recommend:v1:${hash}`;
    const cachedSearch = await ctx.runQuery(internal.discover.getCachedSearch, {
      cacheKey,
    });
    let assetId = cachedSearch?.assetId;
    let assetError: unknown;
    if (!assetId) {
      try {
        assetId = await createTextAsset(queryText);
      } catch (error) {
        assetError = error;
      }
    }

    const atmosphere = {
      moodHeadline: "For you",
      moodDescription: reasons.join(" · "),
      lighting: topLighting ? humanize(topLighting) : "unknown",
      setting: "places",
      palette: [],
      moodTags: selectedMoods,
      placeSearchTerms: [],
      isScreenshot: false,
    };
    const countryCode = profile?.countryCode ?? "AE";
    const pipelineResult = await runPostAssetPipeline(ctx, {
      deviceId: args.deviceId,
      city: args.city,
      countryCode,
      mode: "recommendation",
      cacheKey,
      assetId,
      assetError,
      cachedSearch,
      atmosphere,
      userLatitude: args.userLat,
      userLongitude: args.userLng,
      profile,
      budgetAedMax: args.steer?.budgetAedMax,
      maxDistanceKm: args.steer?.maxDistanceKm,
      recommendationQueryText: queryText,
      recommendationReasons: reasons,
      coldStart,
    });

    return {
      captureId: pipelineResult.captureId,
      reasons,
      queryText,
      strategy: pipelineResult.searchStrategy,
      coldStart,
    };
  },
});
