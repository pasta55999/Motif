"use node";

import crypto from "crypto";
import { v } from "convex/values";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { createImageAsset, getWalletStatus } from "./oriane";
import { runPostAssetPipeline } from "./discoveryPipeline";
import {
  analyzeImageAtmosphere,
  getGeminiVisionFallbackReason,
  type VisualAtmosphere,
} from "./vision";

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
    const profile = await ctx.runQuery(internal.discover.getProfileInternal, {
      deviceId: args.deviceId,
    });
    const city = args.cityOverride || profile?.city || "Dubai";
    const countryCode =
      args.countryCodeOverride || profile?.countryCode || "AE";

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
    const assetPromise = cached?.assetId
      ? Promise.resolve(undefined)
      : createImageAsset(
          args.imageBase64,
          args.mediaType,
          args.mode === "screenshot"
            ? "motif-screenshot.jpg"
            : "motif-shutter.jpg"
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

    const result = await runPostAssetPipeline(ctx, {
      deviceId: args.deviceId,
      city,
      countryCode,
      mode: args.mode,
      cacheKey,
      assetId:
        cached?.assetId ??
        (assetResult.status === "fulfilled" ? assetResult.value : undefined),
      assetError:
        assetResult.status === "rejected" ? assetResult.reason : undefined,
      cachedSearch: cached,
      visionStatus,
      atmosphere,
      notices,
      userLatitude: args.userLatitude,
      userLongitude: args.userLongitude,
      profile,
    });

    console.log(
      `motif timings: vision=${visionMs}ms asset=${assetMs}ms search=${result.searchMs}ms enrich=${result.enrichMs}ms total=${Date.now() - totalStartedAt}ms strategy=${result.searchStrategy}`
    );

    return {
      captureId: result.captureId,
      atmosphere,
      searchStrategy: result.searchStrategy,
      resultCount: result.resultCount,
      visionStatus,
      orianeStatus: result.orianeStatus,
      notices: result.notices,
    };
  },
});
