"use node";

import { v } from "convex/values";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalAction } from "./_generated/server";
import { BLEND_ITEM_PROMPT } from "./blendPrompt";
import {
  resolveSocialPostUrl,
  UNSUPPORTED_BLEND_LINK,
  type ParsedSocialPost,
} from "./blendUtils";
import {
  buildPlatformUrl,
  createTextAsset,
  searchContents,
  type OrianeContentResult,
} from "./oriane";
import {
  analyzeBlendPrompt,
  isPriceGrounded,
  isVenueNameGrounded,
} from "./vision";

const FETCH_FAILURE =
  "Oriane couldn't fetch this post — it may be private or removed";

type BlendSuggestion = {
  platform: string;
  platformId: string;
  platformUrl: string;
  venueName?: string;
  handle?: string;
  captionSnippet: string;
  thumbnailUrl: string;
};

type SuggestionParams = {
  city: string;
  peopleCount: number;
  days: number;
};

type ItemFields = {
  _id: Id<"blendItems">;
  blendId: Id<"blends">;
  memberId: Id<"blendMembers">;
  url: string;
  platform: string;
  platformId: string;
  status: "pending" | "ready" | "failed";
  caption?: string;
  transcript?: string;
  onScreenText?: string;
  locationName?: string;
  locationAddress?: string;
  locationCity?: string;
  latitude?: number;
  longitude?: number;
  coordinatesSource?: string;
  thumbnailUrl?: string;
  handle?: string;
  platformUrl?: string;
};

function toOptionalText(value: unknown, maxLength = 3000): string | undefined {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, maxLength)
    : undefined;
}

function mediaText(
  content: OrianeContentResult,
  key: "transcript" | "onScreenText"
): string | undefined {
  const values = (content.media ?? [])
    .flatMap((media) => {
      const value = media[key];
      return Array.isArray(value) ? value : value ? [value] : [];
    })
    .filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
  return values.length > 0 ? values.join(" ").slice(0, 1500) : undefined;
}

function clampTripNumber(value: number | undefined, fallback: number, max: number) {
  return Math.min(max, Math.max(1, Math.round(value ?? fallback)));
}

function suggestionQueries(
  city: string,
  peopleCount: number,
  days: number,
  sharedVibes: string[]
): string[] {
  const group =
    peopleCount === 1
      ? "solo travelers"
      : peopleCount === 2
        ? "couples"
        : peopleCount <= 5
          ? "a group of friends"
          : "a big group";
  const vibes = sharedVibes.slice(0, 2).join(" ");
  return [
    `best things to do in ${city} for ${group}`,
    `${city} hidden gems${vibes ? ` ${vibes}` : ""}`,
    `${city} restaurants and cafes${vibes ? ` ${vibes}` : ""}`,
    `${days}-day ${group} itinerary in ${city}`,
  ];
}

function suggestionKey(platform: string, platformId: string): string {
  return `${platform.toLowerCase()}:${platformId}`;
}

function toReadyFields(
  itemId: Id<"blendItems">,
  parsed: ParsedSocialPost,
  content: OrianeContentResult
) {
  const transcript = mediaText(content, "transcript");
  const onScreenText = mediaText(content, "onScreenText");
  const coordinatesArePlatform =
    content.locationCoordinatesSource?.toLowerCase() === "platform" &&
    typeof content.locationCoordinates?.latitude === "number" &&
    typeof content.locationCoordinates?.longitude === "number";
  const links = buildPlatformUrl(
    parsed.platform,
    parsed.platformId,
    content.profileHandle ?? ""
  );
  const fields = {
    itemId,
    platform: parsed.platform,
    platformId: parsed.platformId,
    url: parsed.canonicalUrl,
    caption: toOptionalText(content.caption || content.title),
    transcript,
    onScreenText,
    locationName: toOptionalText(content.locationName),
    locationAddress: toOptionalText(
      content.locationCompleteAddress || content.locationAddress
    ),
    locationCity: toOptionalText(content.locationCity),
    latitude: coordinatesArePlatform
      ? content.locationCoordinates?.latitude
      : undefined,
    longitude: coordinatesArePlatform
      ? content.locationCoordinates?.longitude
      : undefined,
    coordinatesSource: coordinatesArePlatform ? "platform" : undefined,
    thumbnailUrl: toOptionalText(content.thumbnailMediaUrl),
    handle: toOptionalText(content.profileHandle),
    platformUrl: links.platformUrl,
  };
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined)
  ) as typeof fields;
}

export const addLink = action({
  args: {
    blendId: v.id("blends"),
    memberId: v.id("blendMembers"),
    url: v.string(),
  },
  handler: async (ctx, args): Promise<Id<"blendItems">> => {
    const url = args.url.trim().slice(0, 2000);
    let parsed: ParsedSocialPost | null = null;
    try {
      parsed = await resolveSocialPostUrl(url);
    } catch {
      parsed = null;
    }
    if (!parsed) {
      return await ctx.runMutation(internal.blendData.createPendingItem, {
        blendId: args.blendId,
        memberId: args.memberId,
        url,
        platform: "unknown",
        platformId: "",
        status: "failed",
        failReason: UNSUPPORTED_BLEND_LINK,
      });
    }
    return await ctx.runMutation(internal.blendData.createPendingItem, {
      blendId: args.blendId,
      memberId: args.memberId,
      url,
      platform: parsed.platform,
      platformId: parsed.platformId,
      status: "pending",
    });
  },
});

export const suggestVideos = action({
  args: {
    blendId: v.id("blends"),
    refresh: v.optional(v.boolean()),
  },
  handler: async (
    ctx,
    args
  ): Promise<{
    suggestions: BlendSuggestion[];
    reused: boolean;
    queryCount: number;
  }> => {
    const group = await ctx.runQuery(internal.blendData.getBlendById, {
      blendId: args.blendId,
    });
    if (!group) throw new Error("Blend not found.");

    const city = group.blend.city.trim() || "Dubai";
    const peopleCount = clampTripNumber(group.blend.peopleCount, 2, 20);
    const days = clampTripNumber(group.blend.days, 1, 7);
    const params: SuggestionParams = { city, peopleCount, days };
    const storedParams = group.blend.suggestionParams as
      | SuggestionParams
      | undefined;
    const storedSuggestions = group.blend.suggestions as
      | BlendSuggestion[]
      | undefined;
    if (
      !args.refresh &&
      storedSuggestions &&
      storedParams &&
      storedParams.city === params.city &&
      storedParams.peopleCount === params.peopleCount &&
      storedParams.days === params.days
    ) {
      return { suggestions: storedSuggestions, reused: true, queryCount: 0 };
    }

    const analysis = group.analysis?.result as
      | { sharedVibes?: Array<{ tag?: string }> }
      | undefined;
    const sharedVibes = (analysis?.sharedVibes ?? [])
      .map((item) => item.tag?.trim())
      .filter((tag): tag is string => Boolean(tag));
    const queries = suggestionQueries(city, peopleCount, days, sharedVibes);
    const batches = await Promise.all(
      queries.map(async (query) => {
        try {
          const assetId = await createTextAsset(query);
          const response = await searchContents({
            body: {
              operator: "and",
              filters: {
                visualSimilarity: {
                  includes: {
                    values: [{ assetId, minScore: 0.15 }],
                  },
                },
                format: { includes: ["video"] },
              },
            },
            limit: 6,
            projection: "default",
            sort: "visualSimilarity:desc",
          });
          return { results: response.results, failed: false };
        } catch {
          return { results: [], failed: true };
        }
      })
    );
    if (batches.every((batch) => batch.failed)) {
      throw new Error("Video suggestions couldn't load. Try refreshing.");
    }

    const existingItems = new Set(
      group.items.map((item) =>
        suggestionKey(item.platform, item.platformId)
      )
    );
    const seen = new Set(existingItems);
    const maximum = Math.min(10, Math.max(4, days * 3));
    const chosen: Array<{
      suggestion: BlendSuggestion;
      content: OrianeContentResult;
    }> = [];
    for (const content of batches.flatMap((batch) => batch.results)) {
      const platform = content.platform?.toLowerCase().trim();
      const platformId = content.platformId?.trim();
      const thumbnailUrl = content.thumbnailMediaUrl?.trim();
      if (
        !platform ||
        !["instagram", "tiktok", "youtube"].includes(platform) ||
        !platformId ||
        !thumbnailUrl
      ) {
        continue;
      }
      const key = suggestionKey(platform, platformId);
      if (seen.has(key)) continue;
      seen.add(key);
      const handle = content.profileHandle?.trim() || undefined;
      const caption = (content.caption || content.title || "")
        .replace(/\s+/g, " ")
        .trim();
      chosen.push({
        suggestion: {
          platform,
          platformId,
          platformUrl: buildPlatformUrl(platform, platformId, handle ?? "")
            .platformUrl,
          venueName: content.locationName?.trim() || undefined,
          handle,
          captionSnippet: caption
            ? caption.slice(0, 180)
            : "Creator caption unavailable",
          thumbnailUrl,
        },
        content,
      });
      if (chosen.length >= maximum) break;
    }

    await Promise.all(
      chosen.map(({ suggestion, content }) =>
        ctx.runMutation(internal.blendData.saveCachedContent, {
          key: suggestionKey(suggestion.platform, suggestion.platformId),
          platform: suggestion.platform,
          platformId: suggestion.platformId,
          content,
        })
      )
    );
    const suggestions = chosen.map(({ suggestion }) => suggestion);
    await ctx.runMutation(internal.blendData.saveSuggestions, {
      blendId: args.blendId,
      ...params,
      suggestions,
    });
    return { suggestions, reused: false, queryCount: queries.length };
  },
});

export const addSuggestion = action({
  args: {
    blendId: v.id("blends"),
    memberId: v.id("blendMembers"),
    platform: v.string(),
    platformId: v.string(),
  },
  handler: async (ctx, args): Promise<Id<"blendItems">> => {
    const group = await ctx.runQuery(internal.blendData.getBlendById, {
      blendId: args.blendId,
    });
    if (!group) throw new Error("Blend not found.");
    const suggestion = (group.blend.suggestions as
      | BlendSuggestion[]
      | undefined)?.find(
      (item) =>
        item.platform.toLowerCase() === args.platform.toLowerCase() &&
        item.platformId === args.platformId
    );
    if (!suggestion) throw new Error("That suggestion is no longer available.");
    return await ctx.runAction(api.blend.addLink, {
      blendId: args.blendId,
      memberId: args.memberId,
      url: suggestion.platformUrl,
    });
  },
});

export const acquireItem = internalAction({
  args: { itemId: v.id("blendItems") },
  handler: async (ctx, { itemId }) => {
    const item = (await ctx.runQuery(internal.blendData.getItem, {
      itemId,
    })) as ItemFields | null;
    if (!item || item.status !== "pending") return;
    try {
      const parsed = await resolveSocialPostUrl(item.url);
      if (!parsed) {
        await ctx.runMutation(internal.blendData.markItemFailed, {
          itemId,
          reason: UNSUPPORTED_BLEND_LINK,
        });
        return;
      }
      const key = `${parsed.platform}:${parsed.platformId}`;
      const cached = await ctx.runQuery(
        internal.blendData.getCachedContent,
        { key }
      );
      let content = cached?.content as OrianeContentResult | undefined;
      if (!content) {
        const apiKey = process.env.ORIANE_API_KEY;
        if (!apiKey) throw new Error("Oriane unavailable");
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
                    { platform: parsed.platform, platformId: parsed.platformId },
                  ],
                },
              },
            }),
          }
        );
        if (!response.ok) throw new Error("Oriane unavailable");
        const payload = (await response.json()) as {
          data?: { results?: OrianeContentResult[] };
        };
        content = payload.data?.results?.find(
          (row) =>
            row.platform === parsed.platform &&
            row.platformId === parsed.platformId
        ) ?? payload.data?.results?.[0];
        if (!content) throw new Error("Oriane returned no result");
        await ctx.runMutation(internal.blendData.saveCachedContent, {
          key,
          platform: parsed.platform,
          platformId: parsed.platformId,
          content,
        });
      }
      await ctx.runMutation(
        internal.blendData.markItemReady,
        toReadyFields(itemId, parsed, content)
      );
    } catch {
      await ctx.runMutation(internal.blendData.markItemFailed, {
        itemId,
        reason: FETCH_FAILURE,
      });
    }
  },
});

const ALLOWED_CATEGORIES = new Set([
  "cafe",
  "restaurant",
  "bar",
  "rooftop",
  "beach",
  "park",
  "museum_gallery",
  "shopping",
  "hotel",
  "nightlife",
  "activity",
  "viewpoint",
  "other",
]);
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
const TIME_ORDER = ["morning", "afternoon", "evening", "late"];

type RawTag = {
  itemId?: unknown;
  venueName?: unknown;
  area?: unknown;
  category?: unknown;
  cuisine?: unknown;
  vibes?: unknown;
  priceMention?: unknown;
  bestTime?: unknown;
  summary?: unknown;
};

type ItemTag = {
  itemId: string;
  memberId: string;
  memberName: string;
  platform: string;
  handle?: string;
  thumbnailUrl?: string;
  platformUrl?: string;
  venueName?: string;
  area?: string;
  category?: string;
  cuisine?: string;
  vibes: string[];
  priceMention?: string;
  bestTime?: string;
  summary?: string;
  latitude?: number;
  longitude?: number;
  coordinatesSource?: string;
};

function plainText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim()
    ? value.trim().slice(0, 180)
    : undefined;
}

function normalized(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function itemSourceText(item: ItemFields): string {
  return [
    item.caption,
    item.transcript,
    item.onScreenText,
    item.locationName,
  ]
    .filter(Boolean)
    .join("\n");
}

function itemTags(tag: ItemTag): Set<string> {
  return new Set(
    [...tag.vibes, tag.category, tag.cuisine, tag.area]
      .filter((value): value is string => Boolean(value))
      .map(normalized)
      .filter(Boolean)
  );
}

function overlapCount(left: Set<string>, right: Set<string>): number {
  let count = 0;
  for (const value of left) if (right.has(value)) count += 1;
  return count;
}

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const radius = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return radius * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function orderByTimeAndDistance<T extends ItemTag & { score: number }>(
  input: T[]
): T[] {
  const groups = new Map<number, T[]>();
  for (const item of input) {
    const bucket =
      item.bestTime && TIME_ORDER.includes(item.bestTime)
        ? TIME_ORDER.indexOf(item.bestTime)
        : 2;
    groups.set(bucket, [...(groups.get(bucket) ?? []), item]);
  }
  const ordered: T[] = [];
  for (let bucket = 0; bucket < TIME_ORDER.length; bucket += 1) {
    const remaining = (groups.get(bucket) ?? []).sort(
      (a, b) =>
        b.score - a.score ||
        (a.venueName ?? "").localeCompare(b.venueName ?? "")
    );
    while (remaining.length > 0) {
      const current = ordered.at(-1);
      let nextIndex = 0;
      if (
        current?.latitude !== undefined &&
        current.longitude !== undefined
      ) {
        let best = Number.POSITIVE_INFINITY;
        remaining.forEach((candidate, index) => {
          if (
            candidate.latitude === undefined ||
            candidate.longitude === undefined
          ) {
            return;
          }
          const distance = haversineKm(
            current.latitude!,
            current.longitude!,
            candidate.latitude,
            candidate.longitude
          );
          if (distance < best) {
            best = distance;
            nextIndex = index;
          }
        });
      }
      ordered.push(remaining.splice(nextIndex, 1)[0]);
    }
  }
  return ordered;
}

export const analyzeBlend = action({
  args: { blendId: v.id("blends") },
  handler: async (
    ctx,
    { blendId }
  ): Promise<Record<string, unknown>> => {
    const group = await ctx.runQuery(internal.blendData.getBlendById, {
      blendId,
    });
    if (!group) throw new Error("Blend not found.");
    const readyItems = group.items.filter(
      (item) => item.status === "ready"
    ) as ItemFields[];
    const memberById = new Map(
      group.members.map((member) => [String(member._id), member])
    );
    const represented = new Set(
      readyItems.map((item) => String(item.memberId))
    );
    if (readyItems.length < 2 || represented.size < 2) {
      throw new Error("Add ready links from at least two members to analyze.");
    }

    const promptInput = readyItems.map((item) => ({
      itemId: String(item._id),
      member: memberById.get(String(item.memberId))?.name ?? "Member",
      platform: item.platform,
      handle: item.handle ?? "",
      caption: item.caption ?? "",
      transcript: (item.transcript ?? "").slice(0, 1500),
      onScreenText: item.onScreenText ?? "",
      locationName: item.locationName ?? "",
      locationAddress: item.locationAddress ?? "",
      locationCity: item.locationCity ?? "",
    }));
    const response = await analyzeBlendPrompt(
      `${BLEND_ITEM_PROMPT}\n\nPosts:\n${JSON.stringify(promptInput)}`
    );
    const rawRows = Array.isArray(response)
      ? response
      : (response as { items?: unknown[] } | null)?.items ?? [];
    const rowById = new Map<string, RawTag>();
    for (const value of rawRows) {
      if (
        value &&
        typeof value === "object" &&
        typeof (value as RawTag).itemId === "string"
      ) {
        rowById.set((value as RawTag).itemId as string, value as RawTag);
      }
    }

    const tagRows: ItemTag[] = readyItems.map((item) => {
      const row = rowById.get(String(item._id)) ?? {};
      const sourceText = itemSourceText(item);
      const venueCandidate = plainText(row.venueName);
      const venueName =
        venueCandidate && isVenueNameGrounded(venueCandidate, sourceText)
          ? venueCandidate
          : undefined;
      const areaCandidate = plainText(row.area);
      const area =
        areaCandidate &&
        normalized(sourceText).includes(normalized(areaCandidate))
          ? areaCandidate
          : undefined;
      const cuisineCandidate = plainText(row.cuisine);
      const cuisine =
        cuisineCandidate &&
        normalized(sourceText).includes(normalized(cuisineCandidate))
          ? cuisineCandidate.toLowerCase()
          : undefined;
      const categoryCandidate = plainText(row.category)?.toLowerCase();
      const category =
        categoryCandidate && ALLOWED_CATEGORIES.has(categoryCandidate)
          ? categoryCandidate
          : undefined;
      const vibes = Array.isArray(row.vibes)
        ? [...new Set(
            row.vibes
              .filter((value): value is string => typeof value === "string")
              .map((value) => value.toLowerCase().trim())
              .filter((value) => ALLOWED_VIBES.has(value))
          )].slice(0, 5)
        : [];
      const priceCandidate = plainText(row.priceMention);
      const priceMention =
        priceCandidate && isPriceGrounded(priceCandidate, sourceText)
          ? priceCandidate
          : undefined;
      const bestTime = TIME_ORDER.includes(String(row.bestTime))
        ? String(row.bestTime)
        : undefined;
      const member = memberById.get(String(item.memberId));
      return {
        itemId: String(item._id),
        memberId: String(item.memberId),
        memberName: member?.name ?? "Member",
        platform: item.platform,
        handle: item.handle,
        thumbnailUrl: item.thumbnailUrl,
        platformUrl: item.platformUrl,
        venueName,
        area: area || item.locationAddress || item.locationCity,
        category,
        cuisine,
        vibes,
        priceMention,
        bestTime,
        summary: plainText(row.summary),
        latitude: item.latitude,
        longitude: item.longitude,
        coordinatesSource: item.coordinatesSource,
      };
    });

    const memberItems = new Map<string, ItemTag[]>();
    for (const tag of tagRows) {
      memberItems.set(tag.memberId, [
        ...(memberItems.get(tag.memberId) ?? []),
        tag,
      ]);
    }
    const memberTagSets = new Map<string, Set<string>>();
    for (const [memberId, items] of memberItems) {
      const tags = new Set<string>();
      for (const item of items) for (const tag of itemTags(item)) tags.add(tag);
      memberTagSets.set(memberId, tags);
    }
    const members = [...memberItems.keys()].map((memberId) => ({
      memberId,
      name: memberById.get(memberId)?.name ?? "Member",
      tags: memberTagSets.get(memberId) ?? new Set<string>(),
    }));
    const pairwise: Array<{
      memberA: string;
      memberB: string;
      score: number;
    }> = [];
    for (let left = 0; left < members.length; left += 1) {
      for (let right = left + 1; right < members.length; right += 1) {
        const a = members[left];
        const b = members[right];
        const intersection = overlapCount(a.tags, b.tags);
        const union = new Set([...a.tags, ...b.tags]).size;
        pairwise.push({
          memberA: a.name,
          memberB: b.name,
          score: union > 0 ? Math.round((intersection / union) * 100) : 0,
        });
      }
    }
    const groupSimilarity = pairwise.length
      ? Math.round(
          pairwise.reduce((sum, pair) => sum + pair.score, 0) /
            pairwise.length
        )
      : 0;
    const sharedCounts = new Map<string, number>();
    for (const member of members) {
      for (const tag of member.tags) {
        sharedCounts.set(tag, (sharedCounts.get(tag) ?? 0) + 1);
      }
    }
    const sharedVibes = [...sharedCounts]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
    const breakdown = (key: "category" | "cuisine" | "area") => {
      const counts = new Map<string, number>();
      for (const tag of tagRows) {
        const value = tag[key];
        if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
      }
      return [...counts]
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    };
    const platformCounts = new Map<string, number>();
    for (const tag of tagRows) {
      platformCounts.set(
        tag.platform,
        (platformCounts.get(tag.platform) ?? 0) + 1
      );
    }
    const topCreators = [...memberItems]
      .map(([memberId, items]) => ({
        name: memberById.get(memberId)?.name ?? "Member",
        count: items.length,
      }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    const distinctCandidates = new Map<string, ItemTag & { score: number; why: string }>();
    for (const tag of tagRows) {
      if (!tag.venueName) continue;
      const nameKey = normalized(tag.venueName);
      const ownItems = memberItems.get(tag.memberId) ?? [];
      const ownOnly = ownItems.length === 1 ? 0.5 : 0;
      const tags = itemTags(tag);
      const matchedMembers = members
        .filter(
          (member) =>
            member.memberId !== tag.memberId &&
            overlapCount(tags, member.tags) >= 2
        )
        .map((member) => member.name);
      const score = matchedMembers.length + ownOnly;
      const matchedTags = [...tags].filter((value) =>
        members.some(
          (member) =>
            member.memberId !== tag.memberId && member.tags.has(value)
        )
      );
      const candidate = {
        ...tag,
        score,
        why: `Matches ${matchedMembers.length + 1} of ${members.length} friends${
          matchedTags.length ? `: ${matchedTags.slice(0, 3).join(", ")}` : ""
        }`,
      };
      const current = distinctCandidates.get(nameKey);
      if (!current || candidate.score > current.score) {
        distinctCandidates.set(nameKey, candidate);
      }
    }
    const ranked = [...distinctCandidates.values()]
      .sort(
        (a, b) =>
          b.score - a.score ||
          (a.venueName ?? "").localeCompare(b.venueName ?? "")
      )
      .slice(0, 5);

    const targetStopCount = group.blend.days
      ? group.blend.days * 3
      : 3;
    let itineraryCandidates = group.blend.days
      ? ranked.slice(0, targetStopCount)
      : ranked;
    const needsFallback = itineraryCandidates.length < targetStopCount;
    const queryTags = sharedVibes
      .slice(0, 4)
      .map((value) => value.tag)
      .filter((tag) => !["cafe", "restaurant", "bar"].includes(tag));
    const topCategory = breakdown("category")[0]?.name;
    let fallbackStops: Array<Record<string, unknown>> = [];
    if (needsFallback) {
      const blend = group.blend;
      try {
        const recommendation = await ctx.runAction(api.recommend.forYou, {
          deviceId: blend.creatorDeviceId,
          city: blend.city,
          steer: {
            query: [
              ...queryTags.slice(0, 4),
              ...(topCategory ? [topCategory] : []),
              blend.city,
            ].join(" "),
          },
        });
        const responseData = await ctx.runQuery(
          api.discover.getDiscoveriesForCapture,
          { captureId: recommendation.captureId }
        );
        const recommendationItems = responseData.items as Array<{
          status: string;
          venueVerified: boolean;
          hasVenueLevelLocation?: boolean;
          venueName: string;
          locationAddress?: string;
          locationCity?: string;
          locationName?: string;
          thumbnailUrl?: string;
          platformUrl?: string;
          priceMention?: string;
          latitude?: number;
          longitude?: number;
          locationCoordinatesSource?: string;
        }>;
        const fallbackLimit = group.blend.days
          ? targetStopCount - itineraryCandidates.length
          : Math.min(2, targetStopCount - itineraryCandidates.length);
        fallbackStops = recommendationItems
          .filter(
            (item) =>
              item.status !== "rejected" &&
              item.venueVerified &&
              item.hasVenueLevelLocation
          )
          .slice(0, fallbackLimit)
          .map((item) => ({
            venue: item.venueName,
            area: item.locationAddress || item.locationCity || item.locationName,
            thumbnailUrl: item.thumbnailUrl,
            platformUrl: item.platformUrl,
            priceMention: item.priceMention,
            latitude: item.latitude,
            longitude: item.longitude,
            coordinatesSource: item.locationCoordinatesSource,
            label: "motif match for your shared vibe",
            why: `motif match for your shared vibe: ${queryTags.slice(0, 3).join(", ")}`,
            memberName: "motif",
          }));
      } catch {
        fallbackStops = [];
      }
    }

    const stopPlaces = itineraryCandidates
      .filter(
        (item) => item.coordinatesSource !== "platform" &&
          (item.latitude === undefined || item.longitude === undefined)
      )
      .map((item) => ({
        key: item.itemId,
        venueName: item.venueName!,
        area: item.area,
      }));
    if (stopPlaces.length > 0) {
      try {
        const geocoded = await ctx.runAction(
          internal.geocode.geocodeBlendPlaces,
          {
            city: group.blend.city,
            countryCode: "AE",
            places: stopPlaces,
          }
        );
        const byItemId = new Map(
          (geocoded as Array<{
            key: string;
            lat?: number;
            lng?: number;
            displayName?: string;
          }>).map((row) => [row.key, row])
        );
        itineraryCandidates = itineraryCandidates.map((item) => {
          const found = byItemId.get(item.itemId);
          if (
            found?.lat === undefined ||
            found.lng === undefined
          ) {
            return item;
          }
          return {
            ...item,
            latitude: found.lat,
            longitude: found.lng,
            coordinatesSource: "geocoded",
          };
        });
      } catch {
        // Text-only itinerary remains usable when address lookup is unavailable.
      }
    }

    const orderedStops = orderByTimeAndDistance(itineraryCandidates);
    const dayCount = group.blend.days;
    const totalStops = orderedStops.length + fallbackStops.length;
    const dayForIndex = (index: number) =>
      dayCount && totalStops > 0
        ? Math.min(dayCount, Math.floor((index * dayCount) / totalStops) + 1)
        : undefined;
    const itinerary = orderedStops.map((stop, index) => {
      const next = orderedStops[index + 1];
      const distanceToNextKm =
        stop.latitude !== undefined &&
        stop.longitude !== undefined &&
        next?.latitude !== undefined &&
        next.longitude !== undefined
          ? Number(
              haversineKm(
                stop.latitude,
                stop.longitude,
                next.latitude,
                next.longitude
              ).toFixed(1)
            )
          : undefined;
      return {
        venue: stop.venueName,
        area: stop.area,
        memberName: stop.memberName,
        thumbnailUrl: stop.thumbnailUrl,
        platformUrl: stop.platformUrl,
        priceMention: stop.priceMention,
        bestTime: stop.bestTime,
        latitude: stop.latitude,
        longitude: stop.longitude,
        coordinatesSource: stop.coordinatesSource,
        why: stop.why,
        distanceToNextKm,
        day: dayForIndex(index),
      };
    });
    if (dayCount) {
      fallbackStops = fallbackStops.map((stop, index) => ({
        ...stop,
        day: dayForIndex(orderedStops.length + index),
      }));
    }
    const result: Record<string, unknown> = {
      itemTags: tagRows,
      groupSimilarity,
      pairwise,
      sharedVibes,
      categories: breakdown("category"),
      cuisines: breakdown("cuisine"),
      areas: breakdown("area"),
      platformCounts: [...platformCounts].map(([platform, count]) => ({
        platform,
        count,
      })),
      topCreators,
      memberTastes: members.map((member) => ({
        name: member.name,
        tags: [...member.tags].slice(0, 8),
      })),
      itinerary,
      fallbackStops,
      fallbackApplied: needsFallback && fallbackStops.length > 0,
      analyzedItemCount: readyItems.length,
    };
    await ctx.runMutation(internal.blendData.saveAnalysis, {
      blendId,
      itemIds: readyItems.map((item) => item._id),
      result,
    });
    return result;
  },
});
