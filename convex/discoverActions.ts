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
  getGeminiVisionFallbackReason,
  isCreatorIdentity,
  isLocationDetailSpecific,
  isPriceGrounded,
  isSpecificLocationName,
  isVenueNameGrounded,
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

function sanitizeOrianeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const statusMatch = message.match(/\((\d{3})\):\s*([\s\S]*)$/);
  const httpStatus = message.match(/\bHTTP\s+(\d{3})\b/i)?.[1];
  let detail = statusMatch?.[2] ?? message;

  detail = detail
    .replace(
      /\b(?:authorization|proxy-authorization|x-api-key|api[_ -]?key|token)\b\s*["']?\s*[:=]\s*["']?(?:Bearer\s+)?[^,\s}"']+/gi,
      "[redacted]"
    )
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/[?&](?:key|api_key|token)=([^&\s]+)/gi, "?key=[redacted]");
  const apiKey = process.env.ORIANE_API_KEY?.trim();
  if (apiKey) detail = detail.split(apiKey).join("[redacted]");
  detail = detail.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();

  const shortDetail = detail.slice(0, 140);
  return statusMatch
    ? `HTTP ${statusMatch[1]}${shortDetail ? `: ${shortDetail}` : ""}`
    : httpStatus
      ? `HTTP ${httpStatus}${shortDetail ? `: ${shortDetail}` : ""}`
      : shortDetail || "Unknown error";
}

function parseAedMinimum(priceMention?: string): number | undefined {
  if (
    !priceMention ||
    !/(?:\bAED\b|\bdirhams?\b|\bdhs?\b|د\s*\.?\s*إ)/i.test(priceMention)
  ) {
    return undefined;
  }

  const amount = priceMention.match(/\d[\d,]*(?:\.\d+)?/)?.[0];
  if (!amount) return undefined;
  const value = Number(amount.replace(/,/g, ""));
  return Number.isFinite(value) ? value : undefined;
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
    visionStatus: "ok" | "fallback";
    orianeStatus: "ok" | "no_results" | "error";
    notices: string[];
  }> => {
    const totalStartedAt = Date.now();
    let visionMs = 0;
    let assetMs = 0;
    let searchMs = 0;
    let enrichMs = 0;
    const profile = await ctx.runQuery(internal.discover.getProfileInternal, {
      deviceId: args.deviceId,
    });
    const city: string = args.cityOverride || profile?.city || "Dubai";
    const countryCode: string = args.countryCodeOverride || profile?.countryCode || "AE";

    // Check the cache before launching independent vision and asset work.
    const hash = crypto
      .createHash("sha256")
      .update(args.imageBase64)
      .update(`:${city}:${countryCode}:${args.mode}`)
      .digest("hex")
      .slice(0, 24);
    const cacheKey = `v2:${hash}`;
    const cached = await ctx.runQuery(internal.discover.getCachedSearch, {
      cacheKey,
    });

    const notices: string[] = [];
    const visionStartedAt = Date.now();
    const visionPromise = analyzeImageAtmosphere(
      args.imageBase64,
      args.mediaType,
      args.mode,
      city
    ).then(
      (result) => {
        visionMs = Date.now() - visionStartedAt;
        return result;
      },
      (error: unknown) => {
        visionMs = Date.now() - visionStartedAt;
        throw error;
      }
    );
    const assetStartedAt = Date.now();
    const assetPromise = cached
      ? Promise.resolve(undefined)
      : createImageAsset(
          args.imageBase64,
          args.mediaType,
          args.mode === "screenshot" ? "motif-screenshot.jpg" : "motif-shutter.jpg"
        ).then(
          (assetId) => {
            assetMs = Date.now() - assetStartedAt;
            return assetId;
          },
          (error: unknown) => {
            assetMs = Date.now() - assetStartedAt;
            throw error;
          }
        );
    const [visionResult, assetResult] = await Promise.allSettled([
      visionPromise,
      assetPromise,
    ]);

    let atmosphere: VisualAtmosphere;
    let visionStatus: "ok" | "fallback" = "ok";
    if (visionResult.status === "fulfilled") {
      atmosphere = visionResult.value;
    } else {
      console.log(
        `motif vision fallback: ${getGeminiVisionFallbackReason(visionResult.reason)}`
      );
      visionStatus = "fallback";
      atmosphere = {
        moodHeadline: "Your visual reference",
        moodDescription: "",
        lighting: "unknown",
        setting: "unknown",
        palette: [],
        moodTags: [],
        placeSearchTerms: [],
        isScreenshot: args.mode === "screenshot",
      };
      notices.push(
        "Mood analysis (Gemini) was unavailable, so results rely on Oriane visual similarity only."
      );
    }

    let orianeAssetId: string | undefined;
    let searchStrategy = "visual_similarity_local";
    let rawResults: OrianeContentResult[] = [];
    let orianeStatus: "ok" | "no_results" | "error" = "no_results";

    const searchStartedAt = Date.now();
    try {
      if (assetResult.status === "rejected") throw assetResult.reason;
      if (cached) {
        orianeAssetId = cached.assetId;
        searchStrategy = `${cached.strategy} (cached)`;
        rawResults = JSON.parse(cached.resultsJson) as OrianeContentResult[];
      } else {
        orianeAssetId = assetResult.value;

        // If screenshot analysis found an entity hint, try that targeted match first.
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

        // Primary search: visual similarity within the selected country.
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

        // Fallback to visual similarity combined with a city-caption match.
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

        // Last fallback: visual similarity across all creator videos.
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
      orianeStatus = rawResults.length > 0 ? "ok" : "no_results";
    } catch (error) {
      rawResults = [];
      searchStrategy = "oriane_error";
      orianeStatus = "error";
      notices.push(`Oriane search failed: ${sanitizeOrianeError(error)}`);
    } finally {
      searchMs = Date.now() - searchStartedAt;
    }

    // 5. Grounded extraction (deterministic + Gemini grounded venue/transcript enrichment) + Taste Graph ranking
    const moodWeights = profile?.moodWeights ?? {};
    const maxDistanceKm = profile?.maxDistanceKm ?? 15;
    const maxBudgetAed = profile?.maxBudgetAed ?? 200;
    const adventurousness = profile?.adventurousness ?? 0.45;

    let enrichmentMap: Awaited<ReturnType<typeof enrichOrianeResultsGrounded>> =
      new Map();
    let enrichmentFailed = false;
    const enrichStartedAt = Date.now();
    try {
      enrichmentMap = await enrichOrianeResultsGrounded(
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
    } catch {
      enrichmentFailed = true;
    } finally {
      enrichMs = Date.now() - enrichStartedAt;
    }
    if (enrichmentFailed || (rawResults.length > 0 && enrichmentMap.size === 0)) {
      notices.push(
        "Venue enrichment unavailable; names come from Oriane metadata only."
      );
    }

    const scoredDiscoveries = rawResults.map((item, idx) => {
      const extracted = extractGroundedVenueFromOriane(
        item,
        atmosphere.moodTags,
        city
      );
      const enriched = enrichmentMap.get(item.id);
      const transcript = (item.media ?? [])
        .map((m) => m.transcript || "")
        .filter(Boolean)
        .join(" ")
        .trim();
      const onScreenText = (item.media ?? [])
        .flatMap((m) => m.onScreenText ?? [])
        .filter(Boolean)
        .join(" ");
      const sourceText = [
        item.caption,
        transcript,
        onScreenText,
        item.locationName,
      ]
        .filter(Boolean)
        .join(" ");
      const enrichedVenueName =
        enriched?.venueName && enriched.venueName.trim().length > 1
          ? enriched.venueName.trim()
          : undefined;
      const groundedEnrichedVenueName =
        enrichedVenueName &&
        enriched?.venueVerified &&
        isSpecificLocationName(enrichedVenueName, item, city) &&
        !isCreatorIdentity(
          enrichedVenueName,
          item.profileHandle,
          item.profileDisplayName
        ) &&
        isVenueNameGrounded(enrichedVenueName, sourceText)
          ? enrichedVenueName
          : undefined;
      const groundedExtractedVenueName =
        extracted.venueVerified &&
        isSpecificLocationName(extracted.venueName, item, city) &&
        !isCreatorIdentity(
          extracted.venueName,
          item.profileHandle,
          item.profileDisplayName
        ) &&
        isVenueNameGrounded(extracted.venueName, sourceText)
          ? extracted.venueName
          : undefined;
      const groundedLocationName =
        item.locationName &&
        isSpecificLocationName(item.locationName, item, city) &&
        !isCreatorIdentity(
          item.locationName,
          item.profileHandle,
          item.profileDisplayName
        ) &&
        isVenueNameGrounded(item.locationName, sourceText)
          ? item.locationName.trim()
          : undefined;
      const finalVenueName =
        groundedEnrichedVenueName ??
        groundedExtractedVenueName ??
        groundedLocationName ??
        `Unnamed spot in ${item.locationCity || city}`;
      const finalVenueVerified = Boolean(
        groundedEnrichedVenueName ||
          groundedExtractedVenueName ||
          groundedLocationName
      );
      const extractedPriceMention = isPriceGrounded(
        extracted.priceMention,
        sourceText
      )
        ? extracted.priceMention
        : undefined;
      const finalPriceMention = isPriceGrounded(
        enriched?.priceMention,
        sourceText
      )
        ? enriched?.priceMention ?? undefined
        : extractedPriceMention;
      const priceAedMin = parseAedMinimum(finalPriceMention);
      const finalCreatorInsight = enriched?.creatorInsight || extracted.creatorInsight;
      const groundedNeighborhood =
        enriched?.neighborhood &&
        isVenueNameGrounded(enriched.neighborhood, sourceText)
          ? enriched.neighborhood.trim()
          : undefined;
      const finalAddress = groundedNeighborhood
        ? `${groundedNeighborhood}, ${item.locationCity || city}`
        : item.locationAddress ?? item.locationCompleteAddress ?? undefined;
      const platformCoordinates =
        item.locationCoordinatesSource === "platform"
          ? item.locationCoordinates
          : undefined;
      const lat = platformCoordinates?.latitude;
      const lon = platformCoordinates?.longitude;
      const hasVenueLevelLocation =
        isLocationDetailSpecific(finalAddress, item) ||
        isLocationDetailSpecific(item.locationCity, item) ||
        isLocationDetailSpecific(item.locationName, item) ||
        (lat !== undefined && lon !== undefined);

      const { platformUrl, embedUrl } = buildPlatformUrl(
        item.platform,
        item.platformId,
        item.profileHandle
      );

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
      const budgetPenalty =
        priceAedMin !== undefined && priceAedMin > maxBudgetAed ? -0.2 : 0;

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
          budgetPenalty +
          noveltyScore * adventurousness * 0.25 -
          (hasVenueLevelLocation ? 0 : 0.5)
        ).toFixed(3)
      );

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
        locationName: item.locationName ?? undefined,
        locationCity: item.locationCity ?? undefined,
        locationCountry: item.locationCountry ?? undefined,
        locationCountryCode: item.locationCountryCode ?? undefined,
        locationAddress: finalAddress,
        hasVenueLevelLocation,
        locationCoordinatesSource: platformCoordinates
          ? "platform"
          : undefined,
        latitude: lat,
        longitude: lon,
        distanceKm,
        estimatedDriveMin,
        priceMention: finalPriceMention,
        priceAedMin,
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

    scoredDiscoveries.sort(
      (a, b) =>
        Number(b.hasVenueLevelLocation) - Number(a.hasVenueLevelLocation) ||
        b.tasteScore - a.tasteScore
    );

    const captureId = await ctx.runMutation(
      internal.discover.persistCaptureAndDiscoveries,
      {
        deviceId: args.deviceId,
        mode: args.mode,
        visionStatus,
        orianeStatus,
        notices,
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

    console.log(
      `motif timings: vision=${visionMs}ms asset=${assetMs}ms search=${searchMs}ms enrich=${enrichMs}ms total=${Date.now() - totalStartedAt}ms strategy=${searchStrategy}`
    );

    return {
      captureId,
      atmosphere,
      searchStrategy,
      resultCount: scoredDiscoveries.length,
      visionStatus,
      orianeStatus,
      notices,
    };
  },
});
