export type SocialPlatform = "instagram" | "tiktok" | "youtube";

export interface ParsedSocialPost {
  platform: SocialPlatform;
  platformId: string;
  canonicalUrl: string;
  needsResolution?: boolean;
}

export const UNSUPPORTED_BLEND_LINK =
  "Only Instagram, TikTok and YouTube post links work";

export function parseSocialPostUrl(value: string): ParsedSocialPost | null {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const path = url.pathname;
  if (host === "instagram.com") {
    const match = path.match(/^\/(?:reel|reels|p|tv)\/([^/]+)/i);
    if (!match) return null;
    const platformId = match[1];
    return {
      platform: "instagram",
      platformId,
      canonicalUrl: `https://www.instagram.com/p/${platformId}/`,
    };
  }

  if (host === "tiktok.com" || host === "vm.tiktok.com" || host === "vt.tiktok.com") {
    const video = path.match(/\/video\/(\d+)/i);
    if (video) {
      return {
        platform: "tiktok",
        platformId: video[1],
        canonicalUrl: url.toString(),
      };
    }
    if (
      host !== "tiktok.com" ||
      /^\/t\/[^/]+/i.test(path)
    ) {
      return {
        platform: "tiktok",
        platformId: "",
        canonicalUrl: url.toString(),
        needsResolution: true,
      };
    }
    return null;
  }

  if (host === "youtube.com" || host === "m.youtube.com") {
    const watchId = url.searchParams.get("v");
    const pathId = path.match(/^\/(?:shorts|embed)\/([^/]+)/i)?.[1];
    const platformId = watchId || pathId;
    if (!platformId) return null;
    return {
      platform: "youtube",
      platformId,
      canonicalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(platformId)}`,
    };
  }
  if (host === "youtu.be") {
    const platformId = path.split("/").filter(Boolean)[0];
    if (!platformId) return null;
    return {
      platform: "youtube",
      platformId,
      canonicalUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(platformId)}`,
    };
  }
  return null;
}

export async function resolveSocialPostUrl(
  value: string
): Promise<ParsedSocialPost | null> {
  let current = value.trim();
  for (let hop = 0; hop <= 3; hop += 1) {
    const parsed = parseSocialPostUrl(current);
    if (!parsed) return null;
    if (!parsed.needsResolution) return parsed;
    if (hop === 3) return null;

    let response: Response;
    try {
      response = await fetch(current, {
        redirect: "manual",
        headers: { "User-Agent": "motif/0.1" },
      });
    } catch {
      return null;
    }
    const location = response.headers.get("location");
    if (!location || ![301, 302, 303, 307, 308].includes(response.status)) {
      return null;
    }
    try {
      current = new URL(location, current).toString();
    } catch {
      return null;
    }
  }
  return null;
}
