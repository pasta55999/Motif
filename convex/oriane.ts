"use node";

const ORIANE_BASE = "https://connect.oriane.xyz";

export interface OrianeMedia {
  type?: string;
  duration?: number | null;
  caption?: string | null;
  onScreenText?: string[] | null;
  transcript?: string | null;
  transcriptSentimentPolarity?: number | null;
  tags?: Array<{ name?: string; score?: number } | string> | null;
}

export interface OrianeContentResult {
  id: string;
  platform: string;
  platformId: string;
  platformType?: string | null;
  format?: string | null;
  profileHandle: string;
  profileDisplayName?: string | null;
  profilePictureUrl?: string | null;
  profileFollowersCount?: number | null;
  title?: string | null;
  caption?: string | null;
  thumbnailMediaUrl?: string | null;
  publishedAt?: string | null;
  viewsCount?: number | null;
  likesCount?: number | null;
  sharesCount?: number | null;
  commentsCount?: number | null;
  hashtags?: string[] | null;
  mentions?: Array<{ handle?: string } | string> | null;
  locationName?: string | null;
  locationAddress?: string | null;
  locationCity?: string | null;
  locationCountry?: string | null;
  locationCountryCode?: string | null;
  locationCompleteAddress?: string | null;
  locationCoordinates?: { latitude: number; longitude: number } | null;
  locationCoordinatesSource?: string | null;
  commentsGlobalSentimentPolarity?: number | null;
  media?: OrianeMedia[] | null;
}

export interface OrianeSearchResponse {
  results: OrianeContentResult[];
  totalCount?: number;
  aiSearchAnchor?: string;
}

function getApiKey(): string {
  const key = process.env.ORIANE_API_KEY;
  if (!key) {
    throw new Error(
      "ORIANE_API_KEY is not configured in Convex environment variables."
    );
  }
  return key.trim();
}

export async function createImageAsset(
  base64Data: string,
  mediaType: "image/jpeg" | "image/png" | "image/webp" = "image/jpeg",
  filename = "motif-capture.jpg"
): Promise<string> {
  const apiKey = getApiKey();
  const cleanBase64 = base64Data.includes(",")
    ? base64Data.split(",")[1]
    : base64Data;

  const res = await fetch(`${ORIANE_BASE}/rest/assets`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      type: "image",
      image: {
        type: "base64",
        mediaType,
        base64: cleanBase64,
        filename,
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Oriane /rest/assets failed (${res.status}): ${errText.slice(0, 300)}`);
  }

  const json = (await res.json()) as { data?: { id?: string } };
  const id = json?.data?.id;
  if (!id) {
    throw new Error("Oriane /rest/assets returned no asset id.");
  }
  return id;
}

export async function createTextAsset(text: string): Promise<string> {
  const apiKey = getApiKey();
  const res = await fetch(`${ORIANE_BASE}/rest/assets`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      type: "text",
      text: text.slice(0, 300),
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Oriane text asset failed (${res.status}): ${errText.slice(0, 300)}`);
  }
  const json = (await res.json()) as { data?: { id?: string } };
  const id = json?.data?.id;
  if (!id) throw new Error("Oriane text asset returned no id.");
  return id;
}

export async function searchContents(params: {
  body: Record<string, unknown>;
  limit?: number;
  projection?: "basic" | "default" | "full";
  sort?: string;
}): Promise<OrianeSearchResponse> {
  const apiKey = getApiKey();
  const qs = new URLSearchParams({
    projection: params.projection ?? "default",
    limit: String(params.limit ?? 8),
  });
  if (params.sort) {
    qs.set("sort", params.sort);
  }

  const res = await fetch(`${ORIANE_BASE}/rest/contents/search?${qs.toString()}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(params.body),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `Oriane /rest/contents/search failed (${res.status}): ${errText.slice(0, 400)}`
    );
  }

  const json = (await res.json()) as {
    data?: {
      results?: OrianeContentResult[];
      aggregations?: { totalCount?: number };
    };
    metadata?: { aiSearchAnchor?: string };
  };

  return {
    results: json?.data?.results ?? [],
    totalCount: json?.data?.aggregations?.totalCount,
    aiSearchAnchor: json?.metadata?.aiSearchAnchor,
  };
}

export async function getWalletStatus(): Promise<{
  ok: boolean;
  credits?: number;
  raw?: unknown;
  error?: string;
}> {
  try {
    const apiKey = getApiKey();
    const res = await fetch(`${ORIANE_BASE}/rest/wallet`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const json = (await res.json()) as { data?: Record<string, unknown> };
    return { ok: true, raw: json?.data };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}

export function buildPlatformUrl(
  platform: string,
  platformId: string,
  profileHandle: string
): { platformUrl: string; embedUrl?: string } {
  const p = platform.toLowerCase();
  if (p === "youtube") {
    return {
      platformUrl: `https://www.youtube.com/watch?v=${platformId}`,
      embedUrl: `https://www.youtube.com/embed/${platformId}?autoplay=1&mute=1&playsinline=1&rel=0`,
    };
  }
  if (p === "tiktok") {
    const handle = profileHandle.replace(/^@/, "");
    return {
      platformUrl: handle
        ? `https://www.tiktok.com/@${handle}/video/${platformId}`
        : `https://www.tiktok.com/video/${platformId}`,
      embedUrl: `https://www.tiktok.com/embed/v2/${platformId}`,
    };
  }
  // Instagram
  return {
    platformUrl: `https://www.instagram.com/reel/${platformId}/`,
    embedUrl: `https://www.instagram.com/reel/${platformId}/embed/`,
  };
}
