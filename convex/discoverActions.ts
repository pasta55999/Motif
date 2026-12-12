"use node";

import crypto from "crypto";
import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import {
  buildPlatformUrl,
  createImageAsset,
  getWalletStatus,
  searchContents,
  type OrianeContentResult,
} from "./oriane";
import {
  analyzeImageAtmosphere,
  enrichOrianeResultsGrounded,
  extractGroundedVenueFromOriane,
  type VisualAtmosphere,
} from "./vision";

function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export const checkIntegrations = action({
  args: {},
  handler: async () => {
    const hasGemini = Boolean(process.env.LLM_API_KEY);
    const hasOrianeKey = Boolean(process.env.ORIANE_API_KEY);
    const wallet = hasOrianeKey
      ? await getWalletStatus()
      : { ok: false, error: "ORIANE_API_KEY not set" };
    return {
      geminiConfigured: hasGemini,
      orianeConfigured: hasOrianeKey,
      orianeConnected: wallet.ok,
      orianeError: wallet.error,
    };
  },
});

export const discoverFromImage = action({
  args: {
    deviceId: v.string(),
    mode: v.union(v.literal("shutter"), v.literal("screenshot")),
    imageBase64: v.string(),
    mediaType: v.union(
      v.literal("image/jpeg"),
      v.literal("image/png"),
      v.literal("image/webp")
    ),
    previewDataUrl: v.optional(v.string()),
    userLatitude: v.optional(v.number()),
    userLongitude: v.optional(v.number()),
    cityOverride: v.optional(v.string()),
    countryCodeOverride: v.optional(v.string()),
  },
  handler: async (
    ctx,
    args
  ): Promise<{
    captureId: Id<"captures">;
    atmosphere: VisualAtmosphere;
    searchStrategy: string;
    resultCount: number;
  }> => {
    const profile = await ctx.runQuery(internal.discover.getProfileInternal, {
      deviceId: args.deviceId,
    });
    const city: string = args.cityOverride || profile?.city || "Dubai";
    const countryCode: string = args.countryCodeOverride || profile?.countryCode || "AE";

    // 1. Analyze visual atmosphere with Gemini Vision
    const atmosphere = await analyzeImageAtmosphere(
      args.imageBase64,
      args.mediaType,
      args.mode,
      city
    );

    // 2. Check Convex Oriane cache first (preserve Oriane credits!)
    const hash = crypto
      .createHash("sha256")
      .update(args.imageBase64.slice(0, 8000))
      .update(`:${city}:${countryCode}:${args.mode}`)
      .digest("hex")
      .slice(0, 24);
    const cacheKey = `v1:${hash}`;

    const cached = await ctx.runQuery(internal.discover.getCachedSearch, {
      cacheKey,
    });

    let orianeAssetId: string | undefined;
    let searchStrategy = "visual_similarity_local";
    let rawResults: OrianeContentResult[] = [];

    if (cached) {
      orianeAssetId = cached.assetId;
      searchStrategy = `${cached.strategy} (cached)`;
      rawResults = JSON.parse(cached.resultsJson) as OrianeContentResult[];
    } else {
      // 3. Upload visual reference to Oriane POST /rest/assets (2 credits)
      orianeAssetId = await createImageAsset(
        args.imageBase64,
        args.mediaType,
        args.mode === "screenshot" ? "motif-screenshot.jpg" : "motif-shutter.jpg"
      );

      // 4A. If screenshot explicitly revealed a venue name or creator handle, prioritize targeted local match first
      if (args.mode === "screenshot" && (atmosphere.detectedVenueHint || atmosphere.detectedHandleHint)) {
        const filters: Record<string, unknown> = {
          format: { includes: ["video"] },
        };
        if (atmosphere.detectedHandleHint) {
          filters.profileHandle = {
            exactMatch: { values: [atmosphere.detectedHandleHint.toLowerCase()] },
          };
        } else if (atmosphere.detectedVenueHint) {
          filters.caption = {
            includesFuzzy: { values: [atmosphere.detectedVenueHint] },
          };
        }
        const hintRes = await searchContents({
          body: { operator: "and", filters },
          limit: 6,
          projection: "default",
          sort: "viewsCount:desc",
        });
        if (hintRes.results.length > 0) {
          rawResults = hintRes.results;
          searchStrategy = "screenshot_entity_match";
        }
      }

      // 4B. Primary Vibe-Shutter path: Visual similarity + target city/country
      if (rawResults.length === 0) {
        const localVisualRes = await searchContents({
          body: {
            operator: "and",
            filters: {
              visualSimilarity: {
                includes: {
                  values: [{ assetId: orianeAssetId, minScore: 0.25 }],
                },
              },
              format: { includes: ["video"] },
              locationCountryCode: { includes: [countryCode.toUpperCase()] },
            },
          },
          limit: 8,
          projection: "default",
          sort: "visualSimilarity:desc",
        });
        if (localVisualRes.results.length > 0) {
          rawResults = localVisualRes.results;
          searchStrategy = `visual_similarity_${countryCode.toLowerCase()}`;
        }
      }

      // 4C. Fallback if strict country + visual similarity returned 0 (remember 0 rows = 0 credits!)
      // Search visual similarity globally across public creator videos, or combine with city caption match
      if (rawResults.length === 0) {
        const cityCaptionVisual = await searchContents({
          body: {
            operator: "and",
            filters: {
              visualSimilarity: {
                includes: {
                  values: [{ assetId: orianeAssetId, minScore: 0.2 }],
                },
              },
              format: { includes: ["video"] },
              caption: {
                includesFuzzy: { values: [city] },
              },
            },
          },
          limit: 8,
          projection: "default",
          sort: "visualSimilarity:desc",
        });
        if (cityCaptionVisual.results.length > 0) {
          rawResults = cityCaptionVisual.results;
          searchStrategy = `visual_similarity_city_caption`;
        }
      }

      // 4D. Pure visual similarity across Oriane's 1B+ video index (still 100% real Oriane results!)
      if (rawResults.length === 0) {
        const broadVisual = await searchContents({
          body: {
            operator: "and",
            filters: {
              visualSimilarity: {
                includes: {
                  values: [{ assetId: orianeAssetId, minScore: 0.2 }],
                },
              },
              format: { includes: ["video"] },
            },
          },
          limit: 8,
          projection: "default",
          sort: "visualSimilarity:desc",
        });
        rawResults = broadVisual.results;
        searchStrategy = "visual_similarity_global";
      }

      // Cache for 6 hours in Convex
      if (rawResults.length > 0) {
        await ctx.runMutation(internal.discover.saveCachedSearch, {
          cacheKey,
          assetId: orianeAssetId,
          strategy: searchStrategy,
          resultsJson: JSON.stringify(rawResults),
          ttlMs: 6 * 60 * 60 * 1000,
        });
      }
    }

    // 5. Grounded extraction (deterministic + Gemini grounded venue/transcript enrichment) + Taste Graph ranking
    const moodWeights = profile?.moodWeights ?? {};
    const maxDistanceKm = profile?.maxDistanceKm ?? 15;
    const adventurousness = profile?.adventurousness ?? 0.45;

    const enrichmentMap = await enrichOrianeResultsGrounded(
      rawResults.map((item) => ({
        id: item.id,
        locationName: item.locationName,
        locationCity: item.locationCity,
        caption: item.caption,
        transcript: (item.media ?? [])
          .map((m) => m.transcript || "")
          .filter(Boolean)
          .join(" "),
        onScreenText: (item.media ?? [])
          .flatMap((m) => m.onScreenText ?? [])
          .filter(Boolean)
          .join(" · "),
        profileHandle: item.profileHandle,
      }))
    );

    const scoredDiscoveries = rawResults.map((item, idx) => {
      const extracted = extractGroundedVenueFromOriane(item, atmosphere.moodTags);
      const enriched = enrichmentMap.get(item.id);

      const finalVenueName =
        enriched?.venueName && enriched.venueName.trim().length > 1
          ? enriched.venueName.trim()
          : extracted.venueName;
      const finalVenueVerified = Boolean(
        enriched?.venueVerified || (extracted.venueVerified && finalVenueName.toLowerCase() !== city.toLowerCase())
      );
      const finalPriceMention = enriched?.priceMention || extracted.priceMention;
      const finalCreatorInsight = enriched?.creatorInsight || extracted.creatorInsight;
      const finalAddress =
        enriched?.neighborhood
          ? `${enriched.neighborhood}, ${item.locationCity || city}`
          : item.locationAddress ?? item.locationCompleteAddress ?? undefined;

      const { platformUrl, embedUrl } = buildPlatformUrl(
        item.platform,
        item.platformId,
        item.profileHandle
      );

      const lat = item.locationCoordinates?.latitude;
      const lon = item.locationCoordinates?.longitude;
      let distanceKm: number | undefined;
      let estimatedDriveMin: number | undefined;

      if (
        args.userLatitude !== undefined &&
        args.userLongitude !== undefined &&
        lat !== undefined &&
        lon !== undefined
      ) {
        distanceKm = Number(
          haversineKm(args.userLatitude, args.userLongitude, lat, lon).toFixed(1)
        );
        // Transparent rough urban drive estimate (~30 km/h avg)
        estimatedDriveMin = Math.max(3, Math.round((distanceKm / 30) * 60));
      }

      // Taste score combines visual rank order, verified venue bonus, mood weights, sentiment, and distance fit
      const rankPrior = Math.max(0.2, 1 - idx * 0.09);
      const venueBonus = finalVenueVerified ? 0.28 : 0;
      const cityBonus =
        item.locationCity?.toLowerCase().includes(city.toLowerCase()) ? 0.25 : 0;
      const moodBoost = extracted.matchedMoodTags.reduce(
        (acc, t) => acc + (moodWeights[t] ?? 0) * 0.05,
        0
      );
      const distanceBonus =
        distanceKm !== undefined
          ? distanceKm <= maxDistanceKm
            ? 0.2
            : -0.15
          : 0;
      const sentimentBonus =
        typeof item.commentsGlobalSentimentPolarity === "number"
          ? item.commentsGlobalSentimentPolarity * 0.1
          : 0;

      // Novelty score favors lower-follower hidden gems when adventurousness is high
      const followers = item.profileFollowersCount ?? 50000;
      const noveltyScore = Number(
        Math.max(0.1, Math.min(1, 1 - Math.log10(Math.max(100, followers)) / 7)).toFixed(2)
      );
      const tasteScore = Number(
        (
          rankPrior +
          venueBonus +
          cityBonus +
          moodBoost +
          distanceBonus +
          sentimentBonus +
          noveltyScore * adventurousness * 0.25
        ).toFixed(3)
      );

      const transcript = (item.media ?? [])
        .map((m) => m.transcript || "")
        .filter(Boolean)
        .join(" ")
        .trim();

      return {
        orianeContentId: item.id,
        platform: item.platform,
        platformId: item.platformId,
        platformUrl,
        embedUrl,
        thumbnailUrl: item.thumbnailMediaUrl ?? undefined,
        profileHandle: item.profileHandle,
        profileDisplayName: item.profileDisplayName ?? undefined,
        profilePictureUrl: item.profilePictureUrl ?? undefined,
        viewsCount: item.viewsCount ?? undefined,
        likesCount: item.likesCount ?? undefined,
        publishedAt: item.publishedAt ?? undefined,
        venueName: finalVenueName,
        venueVerified: finalVenueVerified,
        locationCity: item.locationCity ?? undefined,
        locationAddress: finalAddress,
        latitude: lat,
        longitude: lon,
        distanceKm,
        estimatedDriveMin,
        priceMention: finalPriceMention,
        priceIsEstimate: extracted.priceIsEstimate,
        creatorInsight: finalCreatorInsight,
        insightSource: extracted.insightSource,
        caption: item.caption ?? undefined,
        transcript: transcript || undefined,
        matchedMoodTags: extracted.matchedMoodTags,
        tasteScore,
        noveltyScore,
      };
    });

    scoredDiscoveries.sort((a, b) => b.tasteScore - a.tasteScore);

    const captureId = await ctx.runMutation(
      internal.discover.persistCaptureAndDiscoveries,
      {
        deviceId: args.deviceId,
        mode: args.mode,
        previewDataUrl: args.previewDataUrl,
        moodHeadline: atmosphere.moodHeadline,
        moodDescription: atmosphere.moodDescription,
        lighting: atmosphere.lighting,
        setting: atmosphere.setting,
        palette: atmosphere.palette,
        moodTags: atmosphere.moodTags,
        detectedVenueHint: atmosphere.detectedVenueHint,
        detectedHandleHint: atmosphere.detectedHandleHint,
        orianeAssetId,
        searchStrategy,
        discoveries: scoredDiscoveries,
      }
    );

    return {
      captureId,
      atmosphere,
      searchStrategy,
      resultCount: scoredDiscoveries.length,
    };
  },
});
