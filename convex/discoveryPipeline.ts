"use node";

import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import {
  buildPlatformUrl,
  searchContents,
  type OrianeContentResult,
} from "./oriane";
import {
  enrichOrianeResultsGrounded,
  extractGroundedVenueFromOriane,
  isCreatorIdentity,
  isLocationDetailSpecific,
  isPriceGrounded,
  isSpecificLocationName,
  isVenueNameGrounded,
  type VisualAtmosphere,
} from "./vision";

type CaptureMode = "shutter" | "screenshot" | "recommendation";

export interface CachedSearch {
  assetId?: string;
  strategy: string;
  resultsJson: string;
}

export interface DiscoveryPipelineInput {
  deviceId: string;
  city: string;
  countryCode: string;
  mode: CaptureMode;
  cacheKey: string;
  assetId?: string;
  assetError?: unknown;
  cachedSearch?: CachedSearch | null;
  visionStatus?: "ok" | "fallback";
  atmosphere: VisualAtmosphere;
  notices?: string[];
  userLatitude?: number;
  userLongitude?: number;
  profile?: {
    moodWeights?: Record<string, number>;
    maxBudgetAed?: number;
    maxDistanceKm?: number;
    adventurousness?: number;
  } | null;
  budgetAedMax?: number;
  maxDistanceKm?: number;
  recommendationQueryText?: string;
  recommendationReasons?: string[];
  coldStart?: boolean;
}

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

export async function runPostAssetPipeline(
  ctx: ActionCtx,
  input: DiscoveryPipelineInput
) {
  const startedAt = Date.now();
  const notices = [...(input.notices ?? [])];
  let searchStrategy = "visual_similarity_local";
  let rawResults: OrianeContentResult[] = [];
  let orianeStatus: "ok" | "no_results" | "error" = "no_results";
  let orianeAssetId = input.cachedSearch?.assetId ?? input.assetId;
  let searchMs = 0;

  const searchStartedAt = Date.now();
  try {
    if (input.cachedSearch) {
      searchStrategy = `${input.cachedSearch.strategy} (cached)`;
      rawResults = JSON.parse(input.cachedSearch.resultsJson) as OrianeContentResult[];
    } else {
      if (input.assetError) throw input.assetError;
      if (!orianeAssetId) throw new Error("Oriane asset could not be created.");

      if (
        input.mode === "screenshot" &&
        (input.atmosphere.detectedVenueHint || input.atmosphere.detectedHandleHint)
      ) {
        const filters: Record<string, unknown> = {
          format: { includes: ["video"] },
        };
        if (input.atmosphere.detectedHandleHint) {
          filters.profileHandle = {
            exactMatch: {
              values: [input.atmosphere.detectedHandleHint.toLowerCase()],
            },
          };
        } else if (input.atmosphere.detectedVenueHint) {
          filters.caption = {
            includesFuzzy: { values: [input.atmosphere.detectedVenueHint] },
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
              locationCountryCode: {
                includes: [input.countryCode.toUpperCase()],
              },
            },
          },
          limit: 8,
          projection: "default",
          sort: "visualSimilarity:desc",
        });
        if (localVisualRes.results.length > 0) {
          rawResults = localVisualRes.results;
          searchStrategy = `visual_similarity_${input.countryCode.toLowerCase()}`;
        }
      }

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
              caption: { includesFuzzy: { values: [input.city] } },
            },
          },
          limit: 8,
          projection: "default",
          sort: "visualSimilarity:desc",
        });
        if (cityCaptionVisual.results.length > 0) {
          rawResults = cityCaptionVisual.results;
          searchStrategy = "visual_similarity_city_caption";
        }
      }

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

      if (rawResults.length > 0 || input.mode === "recommendation") {
        await ctx.runMutation(internal.discover.saveCachedSearch, {
          cacheKey: input.cacheKey,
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

  const moodWeights = input.profile?.moodWeights ?? {};
  const maxDistanceKm =
    input.maxDistanceKm ?? input.profile?.maxDistanceKm ?? 15;
  const maxBudgetAed =
    input.budgetAedMax ?? input.profile?.maxBudgetAed ?? 200;
  const adventurousness = input.profile?.adventurousness ?? 0.45;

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
          .map((media) => media.transcript || "")
          .filter(Boolean)
          .join(" "),
        onScreenText: (item.media ?? [])
          .flatMap((media) => media.onScreenText ?? [])
          .filter(Boolean)
          .join(" · "),
        profileHandle: item.profileHandle,
      }))
    );
  } catch {
    enrichmentFailed = true;
  }
  const enrichMs = Date.now() - enrichStartedAt;
  if (enrichmentFailed || (rawResults.length > 0 && enrichmentMap.size === 0)) {
    notices.push(
      "Venue enrichment unavailable; names come from Oriane metadata only."
    );
  }

  const scoredDiscoveries = rawResults.map((item, idx) => {
    const extracted = extractGroundedVenueFromOriane(
      item,
      input.atmosphere.moodTags,
      input.city
    );
    const enriched = enrichmentMap.get(item.id);
    const transcript = (item.media ?? [])
      .map((media) => media.transcript || "")
      .filter(Boolean)
      .join(" ")
      .trim();
    const onScreenText = (item.media ?? [])
      .flatMap((media) => media.onScreenText ?? [])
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
      isSpecificLocationName(enrichedVenueName, item, input.city) &&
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
      isSpecificLocationName(extracted.venueName, item, input.city) &&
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
      isSpecificLocationName(item.locationName, item, input.city) &&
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
      `Unnamed spot in ${item.locationCity || input.city}`;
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
    const finalCreatorInsight =
      enriched?.creatorInsight || extracted.creatorInsight;
    const groundedNeighborhood =
      enriched?.neighborhood &&
      isVenueNameGrounded(enriched.neighborhood, sourceText)
        ? enriched.neighborhood.trim()
        : undefined;
    const finalAddress = groundedNeighborhood
      ? `${groundedNeighborhood}, ${item.locationCity || input.city}`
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
      input.userLatitude !== undefined &&
      input.userLongitude !== undefined &&
      lat !== undefined &&
      lon !== undefined
    ) {
      distanceKm = Number(
        haversineKm(input.userLatitude, input.userLongitude, lat, lon).toFixed(1)
      );
      estimatedDriveMin = Math.max(3, Math.round((distanceKm / 30) * 60));
    }

    const rankPrior = Math.max(0.2, 1 - idx * 0.09);
    const venueBonus = finalVenueVerified ? 0.28 : 0;
    const cityBonus =
      item.locationCity?.toLowerCase().includes(input.city.toLowerCase())
        ? 0.25
        : 0;
    const moodBoost = extracted.matchedMoodTags.reduce(
      (total, tag) => total + (moodWeights[tag] ?? 0) * 0.05,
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
    const followers = item.profileFollowersCount ?? 50000;
    const noveltyScore = Number(
      Math.max(
        0.1,
        Math.min(1, 1 - Math.log10(Math.max(100, followers)) / 7)
      ).toFixed(2)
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
      locationCoordinatesSource: platformCoordinates ? "platform" : undefined,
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
      deviceId: input.deviceId,
      mode: input.mode,
      visionStatus: input.visionStatus ?? "ok",
      orianeStatus,
      notices,
      moodHeadline: input.atmosphere.moodHeadline,
      moodDescription: input.atmosphere.moodDescription,
      lighting: input.atmosphere.lighting,
      setting: input.atmosphere.setting,
      palette: input.atmosphere.palette,
      moodTags: input.atmosphere.moodTags,
      detectedVenueHint: input.atmosphere.detectedVenueHint,
      detectedHandleHint: input.atmosphere.detectedHandleHint,
      orianeAssetId,
      searchStrategy,
      recommendationQueryText: input.recommendationQueryText,
      recommendationReasons: input.recommendationReasons,
      coldStart: input.coldStart,
      discoveries: scoredDiscoveries,
    }
  );

  if (scoredDiscoveries.length > 0) {
    await ctx.scheduler.runAfter(0, internal.geocode.geocodeCapture, {
      captureId,
      city: input.city,
      countryCode: input.countryCode,
      userLatitude: input.userLatitude,
      userLongitude: input.userLongitude,
    });
  }

  return {
    captureId,
    searchStrategy,
    resultCount: scoredDiscoveries.length,
    orianeStatus,
    notices,
    searchMs,
    enrichMs,
    totalMs: Date.now() - startedAt,
  };
}
