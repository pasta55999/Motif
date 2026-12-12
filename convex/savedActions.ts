"use node";

import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import {
  buildPlatformUrl,
  type OrianeContentResult,
} from "./oriane";
import { isPriceGrounded, isVenueNameGrounded, analyzeBlendPrompt } from "./vision";
import { BLEND_ITEM_PROMPT } from "./blendPrompt";
import {
  resolveSocialPostUrl,
  UNSUPPORTED_BLEND_LINK,
} from "./blendUtils";

const FETCH_FAILURE =
  "Oriane couldn't fetch this post — it may be private or removed";
const ALLOWED_VIBES = new Set([
  "cozy",
  "romantic",
  "lively",
  "chill",
  "luxurious",
  "trendy",
  "hidden",
  "scenic",
  "outdoor",
  "artsy",
  "family",
  "budget",
  "foodie",
  "nightlife",
  "sunset",
  "quiet",
  "adventurous",
  "traditional",
  "modern",
  "instagrammable",
]);

type AnalysisRow = {
  itemId?: unknown;
  venueName?: unknown;
  area?: unknown;
  priceMention?: unknown;
  vibes?: unknown;
  summary?: unknown;
};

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

function text(value: unknown, limit = 240): string | undefined {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, limit)
    : undefined;
}

function joinedOnScreenText(content: OrianeContentResult): string {
  return (content.media ?? [])
    .flatMap((media) => media.onScreenText ?? [])
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .slice(0, 1500);
}

function joinedTranscript(content: OrianeContentResult): string {
  return (content.media ?? [])
    .map((media) => media.transcript)
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .slice(0, 1500);
}

export const addFromLink = internalAction({
  args: {
    deviceId: v.string(),
    url: v.string(),
  },
  handler: async (ctx, args): Promise<AddFromLinkResult> => {
    let parsed: Awaited<ReturnType<typeof resolveSocialPostUrl>> = null;
    try {
      parsed = await resolveSocialPostUrl(args.url);
    } catch {
      parsed = null;
    }
    if (!parsed || parsed.needsResolution || !parsed.platformId) {
      return { ok: false as const, reason: UNSUPPORTED_BLEND_LINK };
    }

    const duplicate = await ctx.runQuery(
      internal.savedData.findSavedForPlatform,
      {
        deviceId: args.deviceId,
        platform: parsed.platform,
        platformId: parsed.platformId,
      }
    );
    if (duplicate) {
      return {
        ok: false as const,
        reason: "Already in your Saved",
        savedId: duplicate.savedId,
      };
    }

    const cacheKey = `${parsed.platform}:${parsed.platformId}`;
    const cached = await ctx.runQuery(internal.blendData.getCachedContent, {
      key: cacheKey,
    });
    let content = cached?.content as OrianeContentResult | undefined;
    if (!content) {
      const apiKey = process.env.ORIANE_API_KEY;
      if (!apiKey) return { ok: false as const, reason: FETCH_FAILURE };
      try {
        const response = await fetch(
          "https://connect.oriane.xyz/rest/contents/acquire?projection=default&limit=1",
          {
            method: "POST",
            headers: {
              Authorization: `Bearer ${apiKey}`,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              filters: {
                platformId: {
                  includes: [
                    {
                      platform: parsed.platform,
                      platformId: parsed.platformId,
                    },
                  ],
                },
              },
            }),
          }
        );
        if (!response.ok) return { ok: false as const, reason: FETCH_FAILURE };
        const payload = (await response.json()) as {
          data?: { results?: OrianeContentResult[] };
        };
        content =
          payload.data?.results?.find(
            (row) =>
              row.platform === parsed!.platform &&
              row.platformId === parsed!.platformId
          ) ?? payload.data?.results?.[0];
        if (!content) return { ok: false as const, reason: FETCH_FAILURE };
        await ctx.runMutation(internal.blendData.saveCachedContent, {
          key: cacheKey,
          platform: parsed.platform,
          platformId: parsed.platformId,
          content,
        });
      } catch {
        return { ok: false as const, reason: FETCH_FAILURE };
      }
    }

    const caption = content.caption ?? content.title ?? "";
    const transcript = joinedTranscript(content);
    const onScreenText = joinedOnScreenText(content);
    const sourceText = [
      caption,
      transcript,
      onScreenText,
      content.locationName,
    ]
      .filter(Boolean)
      .join("\n");
    let analysisRow: AnalysisRow | undefined;
    try {
      const response = await analyzeBlendPrompt(
        `${BLEND_ITEM_PROMPT}\n\nPosts:\n${JSON.stringify([
          {
            itemId: "saved-link",
            member: "You",
            platform: parsed.platform,
            handle: content.profileHandle ?? "",
            caption,
            transcript,
            onScreenText,
            locationName: content.locationName ?? "",
            locationAddress: content.locationCompleteAddress ?? content.locationAddress ?? "",
            locationCity: content.locationCity ?? "",
          },
        ])}`
      );
      const rows = Array.isArray(response)
        ? response
        : (response as { items?: unknown[] } | null)?.items ?? [];
      analysisRow = rows.find(
        (row): row is AnalysisRow =>
          Boolean(
            row &&
              typeof row === "object" &&
              (row as AnalysisRow).itemId === "saved-link"
          )
      );
    } catch {
      analysisRow = undefined;
    }

    const venueCandidate = text(analysisRow?.venueName, 120);
    const venueName =
      venueCandidate && isVenueNameGrounded(venueCandidate, sourceText)
        ? venueCandidate
        : undefined;
    const areaCandidate = text(analysisRow?.area, 100);
    const area =
      areaCandidate && isVenueNameGrounded(areaCandidate, sourceText)
        ? areaCandidate
        : undefined;
    const priceCandidate = text(analysisRow?.priceMention, 80);
    const priceMention =
      priceCandidate && isPriceGrounded(priceCandidate, sourceText)
        ? priceCandidate
        : undefined;
    const vibes = Array.isArray(analysisRow?.vibes)
      ? [...new Set(
          analysisRow.vibes
            .filter((value): value is string => typeof value === "string")
            .map((value) => value.toLowerCase().trim())
            .filter((value) => ALLOWED_VIBES.has(value))
        )].slice(0, 5)
      : [];
    const summary = text(analysisRow?.summary);
    const locationCity = text(content.locationCity, 100);
    const locationCountry = text(content.locationCountry, 100);
    const locationCountryCode = text(content.locationCountryCode, 8);
    const locationAddress =
      text(content.locationCompleteAddress, 180) ??
      text(content.locationAddress, 180) ??
      area;
    const locationName = text(content.locationName, 120);
    let latitude: number | undefined;
    let longitude: number | undefined;
    let locationCoordinatesSource: string | undefined;

    if (
      content.locationCoordinatesSource === "platform" &&
      content.locationCoordinates &&
      Number.isFinite(content.locationCoordinates.latitude) &&
      Number.isFinite(content.locationCoordinates.longitude)
    ) {
      latitude = content.locationCoordinates.latitude;
      longitude = content.locationCoordinates.longitude;
      locationCoordinatesSource = "platform";
    } else if (venueName) {
      try {
        const profile = await ctx.runQuery(api.taste.getProfile, {
          deviceId: args.deviceId,
        });
        const city = locationCity || profile.city || "Dubai";
        const countryCode =
          locationCountryCode || profile.countryCode || "AE";
        const geocoded = await ctx.runAction(
          internal.geocode.geocodeBlendPlaces,
          {
            city,
            countryCode,
            places: [
              {
                key: "saved-link",
                venueName,
                area:
                  locationAddress ||
                  area ||
                  (locationName !== venueName ? locationName : undefined),
              },
            ],
          }
        );
        const place = geocoded[0] as
          | { lat?: number; lng?: number }
          | undefined;
        if (place?.lat !== undefined && place.lng !== undefined) {
          latitude = place.lat;
          longitude = place.lng;
          locationCoordinatesSource = "geocoded";
        }
      } catch {
        latitude = undefined;
        longitude = undefined;
      }
    }

    const { platformUrl } = buildPlatformUrl(
      parsed.platform,
      parsed.platformId,
      content.profileHandle ?? ""
    );
    const saved = await ctx.runMutation(internal.savedData.saveFromLink, {
      deviceId: args.deviceId,
      saved: {
        platform: parsed.platform,
        platformId: parsed.platformId,
        kind: venueName ? "venue" : "inspiration",
        title: venueName ?? "Creator didn't name the place",
        subtitle: summary,
        venueVerified: Boolean(venueName),
        thumbnailUrl: content.thumbnailMediaUrl ?? undefined,
        platformUrl,
        profileHandle: content.profileHandle || undefined,
        locationName,
        locationCity,
        locationCountry,
        locationCountryCode,
        locationAddress,
        hasVenueLevelLocation: Boolean(
          latitude !== undefined ||
            longitude !== undefined ||
            locationAddress ||
            locationName
        ),
        locationCoordinatesSource,
        latitude,
        longitude,
        priceMention,
        creatorInsight: summary,
        moodTags: vibes,
        palette: [],
      },
    });
    if (saved.duplicate) {
      return {
        ok: false as const,
        reason: "Already in your Saved",
        savedId: saved.savedId,
      };
    }

    await ctx.runMutation(internal.taste.recordLinkSave, {
      deviceId: args.deviceId,
      moods: vibes,
    });
    return {
      ok: true as const,
      savedId: saved.savedId,
      venueName: venueName ?? null,
    };
  },
});
