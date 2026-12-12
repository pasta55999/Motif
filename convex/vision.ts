"use node";

export interface VisualAtmosphere {
  moodHeadline: string;
  moodDescription: string;
  lighting: string;
  setting: string;
  palette: string[];
  moodTags: string[];
  placeSearchTerms: string[];
  detectedVenueHint?: string;
  detectedHandleHint?: string;
  isScreenshot: boolean;
}

function findNumbers(text: string): Array<{ value: string; start: number; end: number }> {
  const matches: Array<{ value: string; start: number; end: number }> = [];
  const numberPattern = /\d[\d,]*(?:\.\d+)?/g;
  const currencyBefore =
    /(?:\bAED|\bdirhams?|\bdhs?|\bUSD|\beuros?|[$€£]|د\s*\.?\s*إ)\s*$/iu;
  const currencyAfter =
    /^\s*(?:\bAED\b|\bdirhams?\b|\bdhs?\b|\bUSD\b|\beuros?\b|[$€£]|د\s*\.?\s*إ\b)/iu;
  let match: RegExpExecArray | null;
  while ((match = numberPattern.exec(text)) !== null) {
    const previousCharacter = text[match.index - 1];
    const end = match.index + match[0].length;
    const nextCharacter = text[end];
    if (
      (previousCharacter &&
        /[\p{L}\p{N}_]/u.test(previousCharacter) &&
        !currencyBefore.test(text.slice(0, match.index))) ||
      (nextCharacter &&
        /[\p{L}\p{N}_]/u.test(nextCharacter) &&
        !currencyAfter.test(text.slice(end)))
    ) {
      continue;
    }
    matches.push({
      value: match[0].replace(/,/g, ""),
      start: match.index,
      end,
    });
  }
  return matches;
}

function isQuantitySuffixed(text: string, numberEnd: number): boolean {
  return /^[\s-]{0,4}(?:pax\b|people\b|persons?\b|ppl\b|guests?\b|mins?\b|minutes?\b|hrs?\b|hours?\b|km\b|m\b|%|x\b|pcs\b|pieces\b|kg\b|g\b|ml\b|l\b)/i.test(
    text.slice(numberEnd)
  );
}

export function isPriceGrounded(
  priceMention?: string | null,
  sourceText?: string | null
): boolean {
  if (!priceMention || !sourceText) return false;

  const mentionedNumbers = findNumbers(priceMention);
  const sourceNumbers = findNumbers(sourceText).filter(
    (number) => !isQuantitySuffixed(sourceText, number.end)
  );
  if (mentionedNumbers.length === 0) return false;

  const occurrencesByMention = mentionedNumbers.map((mentioned) =>
    sourceNumbers
      .map((source, index) => ({ source, index }))
      .filter(({ source }) => source.value === mentioned.value)
  );
  if (occurrencesByMention.some((occurrences) => occurrences.length === 0)) {
    return false;
  }

  const currencyPattern =
    /(?:\bAED\b|\bAED(?=\d)|\dAED\b|\bdirhams?\b|\bdirhams?(?=\d)|\d(?:dirhams?)\b|\bdhs?\b|\bdhs?(?=\d)|\d(?:dhs?)\b|\bUSD\b|\bUSD(?=\d)|\dUSD\b|\beuros?\b|\beuros?(?=\d)|\d(?:euros?)\b|[$€£]|د\s*\.?\s*إ|درهم)/giu;
  const currencies: Array<{ start: number; end: number }> = [];
  let currencyMatch: RegExpExecArray | null;
  while ((currencyMatch = currencyPattern.exec(sourceText)) !== null) {
    currencies.push({
      start: currencyMatch.index,
      end: currencyMatch.index + currencyMatch[0].length,
    });
  }

  const selected: Array<{ start: number; end: number }> = [];
  const usedOccurrences = new Set<number>();
  const hasGroundedWindow = (mentionIndex: number): boolean => {
    if (mentionIndex === occurrencesByMention.length) {
      const windowStart = Math.min(...selected.map((number) => number.start));
      const windowEnd = Math.max(...selected.map((number) => number.end));
      if (windowEnd - windowStart > 30) return false;
      return currencies.some((currency) => {
        const distance =
          currency.end < windowStart
            ? windowStart - currency.end
            : currency.start > windowEnd
              ? currency.start - windowEnd
              : 0;
        return distance <= 25;
      });
    }

    for (const { source, index } of occurrencesByMention[mentionIndex]) {
      if (usedOccurrences.has(index)) continue;
      selected.push(source);
      usedOccurrences.add(index);
      const hasWindow = hasGroundedWindow(mentionIndex + 1);
      usedOccurrences.delete(index);
      selected.pop();
      if (hasWindow) return true;
    }
    return false;
  };

  return hasGroundedWindow(0);
}

export function isVenueNameGrounded(
  venueName?: string | null,
  sourceText?: string | null
): boolean {
  if (!venueName || !sourceText) return false;
  const normalize = (value: string) =>
    value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const normalizedName = normalize(venueName);
  return normalizedName.length > 0 && normalize(sourceText).includes(normalizedName);
}

type LocationMetadata = {
  locationCity?: string | null;
  locationCountry?: string | null;
  locationCountryCode?: string | null;
};

function normalizeLocationLabel(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

export function isSpecificLocationName(
  candidate: string | null | undefined,
  location: LocationMetadata,
  defaultCity?: string
): boolean {
  if (!candidate?.trim()) return false;

  const genericLabels = new Set(
    [
      location.locationCity,
      location.locationCountry,
      location.locationCountryCode,
      defaultCity,
    ]
      .filter((label): label is string => Boolean(label?.trim()))
      .map(normalizeLocationLabel)
  );
  const countryCode = location.locationCountryCode?.toUpperCase();
  if (countryCode === "AE") {
    genericLabels.add("uae");
    genericLabels.add("unitedarabemirates");
    genericLabels.add("emirates");
  }
  const normalized = normalizeLocationLabel(candidate);
  if (genericLabels.has(normalized)) return false;

  const parts = candidate
    .split(/[,|·]/)
    .map(normalizeLocationLabel)
    .filter(Boolean);
  if (parts.length > 1 && parts.every((part) => genericLabels.has(part))) {
    return false;
  }
  return true;
}

export function isLocationDetailSpecific(
  candidate: string | null | undefined,
  location: LocationMetadata
): boolean {
  if (!candidate?.trim()) return false;

  const genericLabels = new Set(
    [
      location.locationCountry,
      location.locationCountryCode,
      "United Arab Emirates",
      "UAE",
      "Emirates",
    ]
      .filter((label): label is string => Boolean(label?.trim()))
      .map(normalizeLocationLabel)
  );
  if (location.locationCountryCode?.toUpperCase() === "AE") {
    genericLabels.add("ae");
  }

  const normalized = normalizeLocationLabel(candidate);
  if (genericLabels.has(normalized)) return false;
  const parts = candidate
    .split(/[,|·]/)
    .map(normalizeLocationLabel)
    .filter(Boolean);
  return !(parts.length > 1 && parts.every((part) => genericLabels.has(part)));
}

export function isCreatorIdentity(
  candidate: string | null | undefined,
  profileHandle: string,
  profileDisplayName?: string | null
): boolean {
  if (!candidate?.trim()) return false;
  const normalized = normalizeLocationLabel(candidate);
  return [profileHandle, profileDisplayName]
    .filter((identity): identity is string => Boolean(identity?.trim()))
    .some((identity) => normalizeLocationLabel(identity) === normalized);
}

const GEMINI_ENDPOINT =
  "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";
const GEMINI_REQUEST_TIMEOUT_MS = 25_000;
const GEMINI_RETRY_BACKOFF_MS = 800;
const GEMINI_RETRY_MIN_REMAINING_MS = 8_000;

type GeminiVisionFallbackReason =
  | "timeout"
  | "parse"
  | "network"
  | `http ${number}`;

class GeminiVisionError extends Error {
  readonly fallbackReason: GeminiVisionFallbackReason;
  readonly retryable: boolean;

  constructor(
    fallbackReason: GeminiVisionFallbackReason,
    retryable = false
  ) {
    super(fallbackReason);
    this.name = "GeminiVisionError";
    this.fallbackReason = fallbackReason;
    this.retryable = retryable;
  }
}

export function getGeminiVisionFallbackReason(
  error: unknown
): GeminiVisionFallbackReason {
  return error instanceof GeminiVisionError ? error.fallbackReason : "network";
}

async function withGeminiTimeout<T>(
  request: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    GEMINI_REQUEST_TIMEOUT_MS
  );
  try {
    return await request(controller.signal);
  } finally {
    clearTimeout(timeout);
  }
}

async function withGeminiRetry<T>(
  request: (signal: AbortSignal) => Promise<T>
): Promise<T> {
  const deadline = Date.now() + GEMINI_REQUEST_TIMEOUT_MS;
  let retried = false;

  while (true) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) throw new GeminiVisionError("timeout");

    const controller = new AbortController();
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, remainingMs);

    try {
      return await request(controller.signal);
    } catch (error) {
      clearTimeout(timeout);
      const failure =
        error instanceof GeminiVisionError
          ? error
          : new GeminiVisionError(
              timedOut || controller.signal.aborted ? "timeout" : "network",
              !timedOut && !controller.signal.aborted
            );
      const remainingAfterBackoff =
        deadline - Date.now() - GEMINI_RETRY_BACKOFF_MS;

      if (
        !retried &&
        failure.retryable &&
        remainingAfterBackoff >= GEMINI_RETRY_MIN_REMAINING_MS
      ) {
        await new Promise((resolve) =>
          setTimeout(resolve, GEMINI_RETRY_BACKOFF_MS)
        );
        if (deadline - Date.now() >= GEMINI_RETRY_MIN_REMAINING_MS) {
          retried = true;
          continue;
        }
      }

      throw failure;
    } finally {
      clearTimeout(timeout);
    }
  }
}

export async function analyzeImageAtmosphere(
  base64Data: string,
  mediaType: "image/jpeg" | "image/png" | "image/webp",
  mode: "shutter" | "screenshot",
  city: string
): Promise<VisualAtmosphere> {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) {
    throw new GeminiVisionError("network");
  }

  const cleanBase64 = base64Data.includes(",")
    ? base64Data.split(",")[1]
    : base64Data;

  const prompt = `You are the visual perception engine for "motif", an editorial place-discovery app ("Find the feeling. Find the place.").
Analyze this ${mode === "screenshot" ? "saved screenshot or social photo" : "captured real-world photo"} and return ONLY valid JSON (no markdown fences) with these exact fields:
{
  "moodHeadline": "2-4 poetic editorial words capturing the feeling (e.g. 'Warm terracotta dusk', 'Quiet sunlit linen', 'Late-night neon ramen')",
  "moodDescription": "One concise sentence describing the atmosphere and what kind of real-world place matches this feeling.",
  "lighting": "one of: warm-dim, golden-hour, bright-airy, moody-night, neon-electric, candlelight, natural-soft",
  "setting": "short place archetype (e.g. 'intimate cafe', 'courtyard dining', 'rooftop lounge', 'listening bar', 'coastal terrace', 'artisan bakery', 'gallery space', 'street food counter')",
  "palette": ["#HEX1", "#HEX2", "#HEX3"],
  "moodTags": ["3 to 5 lowercase single-word or two-word atmosphere tags, e.g. warm, intimate, architectural, unhurried"],
  "placeSearchTerms": ["3 short real-world venue search phrases suitable for finding matching social videos in ${city}, e.g. 'aesthetic cafe ${city}', 'hidden restaurant ${city}'"],
  "detectedVenueHint": "If this is a screenshot or photo showing a specific venue/restaurant/cafe name, signage, or location tag, put that exact name here. Otherwise null.",
  "detectedHandleHint": "If this is a social media screenshot showing an @handle, put the handle without @ here. Otherwise null.",
  "isScreenshot": ${mode === "screenshot" ? "true" : "false"}
}
Be strictly grounded in what is actually visible in the image. Never invent a venue name if none is visible.`;

  const json = await withGeminiRetry(async (signal) => {
    const res = await fetch(
      `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          contents: [
            {
              parts: [
                { text: prompt },
                {
                  inline_data: {
                    mime_type: mediaType,
                    data: cleanBase64,
                  },
                },
              ],
            },
          ],
          generationConfig: {
            temperature: 0.35,
            responseMimeType: "application/json",
            thinkingConfig: { thinkingLevel: "MINIMAL" },
          },
        }),
      }
    );

    if (!res.ok) {
      throw new GeminiVisionError(
        `http ${res.status}`,
        res.status === 429 || res.status >= 500
      );
    }

    try {
      return (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
    } catch (error) {
      if (signal.aborted) throw new GeminiVisionError("timeout");
      if (error instanceof SyntaxError) throw new GeminiVisionError("parse");
      throw new GeminiVisionError("network", true);
    }
  });

  const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof rawText !== "string" || !rawText.trim())
    throw new GeminiVisionError("parse");

  let parsed: Partial<VisualAtmosphere>;
  try {
    parsed = JSON.parse(rawText) as Partial<VisualAtmosphere>;
  } catch {
    throw new GeminiVisionError("parse");
  }
  return {
    moodHeadline: parsed.moodHeadline || "Atmospheric moment",
    moodDescription:
      parsed.moodDescription ||
      "A distinct visual mood ready to match with real places nearby.",
    lighting: parsed.lighting || "natural-soft",
    setting: parsed.setting || "local spot",
    palette:
      Array.isArray(parsed.palette) && parsed.palette.length >= 2
        ? parsed.palette.slice(0, 3)
        : ["#C96A4B", "#262320", "#E8DFD3"],
    moodTags:
      Array.isArray(parsed.moodTags) && parsed.moodTags.length > 0
        ? parsed.moodTags.slice(0, 5).map((t) => String(t).toLowerCase())
        : ["warm", "atmospheric"],
    placeSearchTerms:
      Array.isArray(parsed.placeSearchTerms) && parsed.placeSearchTerms.length > 0
        ? parsed.placeSearchTerms.slice(0, 3)
        : [`aesthetic cafe ${city}`, `hidden gem ${city}`],
    detectedVenueHint: parsed.detectedVenueHint || undefined,
    detectedHandleHint: parsed.detectedHandleHint || undefined,
    isScreenshot: Boolean(parsed.isScreenshot),
  };
}

export async function analyzeBlendPrompt(prompt: string): Promise<unknown> {
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey) throw new GeminiVisionError("network");

  const json = await withGeminiRetry(async (signal) => {
    const res = await fetch(
      `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.15,
            responseMimeType: "application/json",
            thinkingConfig: { thinkingLevel: "MINIMAL" },
          },
        }),
      }
    );
    if (!res.ok) {
      throw new GeminiVisionError(
        `http ${res.status}`,
        res.status === 429 || res.status >= 500
      );
    }
    try {
      return (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
    } catch (error) {
      if (signal.aborted) throw new GeminiVisionError("timeout");
      if (error instanceof SyntaxError) throw new GeminiVisionError("parse");
      throw new GeminiVisionError("network", true);
    }
  });
  const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (typeof raw !== "string" || !raw.trim()) {
    throw new GeminiVisionError("parse");
  }
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new GeminiVisionError("parse");
  }
}

export interface ExtractedVenueMetadata {
  venueName: string;
  venueVerified: boolean;
  priceMention?: string;
  priceIsEstimate: boolean;
  creatorInsight?: string;
  insightSource?: "transcript" | "caption" | "onScreenText";
  matchedMoodTags: string[];
}

export function extractGroundedVenueFromOriane(
  item: {
    locationName?: string | null;
    locationCity?: string | null;
    locationCountry?: string | null;
    locationCountryCode?: string | null;
    caption?: string | null;
    title?: string | null;
    profileHandle: string;
    profileDisplayName?: string | null;
    media?: Array<{
      transcript?: string | null;
      onScreenText?: string[] | null;
    }> | null;
    hashtags?: string[] | null;
  },
  moodTags: string[],
  defaultCity?: string
): ExtractedVenueMetadata {
  const transcript = (item.media ?? [])
    .map((m) => m.transcript || "")
    .filter(Boolean)
    .join(" ")
    .trim();
  const onScreen = (item.media ?? [])
    .flatMap((m) => m.onScreenText ?? [])
    .filter(Boolean)
    .join(" · ")
    .trim();
  const caption = (item.caption || item.title || "").trim();

  const fallbackCity = defaultCity || item.locationCity || "your area";
  let venueName = "";
  let venueVerified = false;
  const locationName = item.locationName?.trim();
  if (
    locationName &&
    isSpecificLocationName(locationName, item, defaultCity) &&
    !isCreatorIdentity(locationName, item.profileHandle, item.profileDisplayName)
  ) {
    venueName = locationName;
    venueVerified = true;
  } else {
    const pinMatch = caption.match(/📍\s*([^\n#@|•]{2,48})/);
    const pinnedVenue = pinMatch?.[1]?.trim();
    if (
      pinnedVenue &&
      isSpecificLocationName(pinnedVenue, item, defaultCity) &&
      !isCreatorIdentity(pinnedVenue, item.profileHandle, item.profileDisplayName)
    ) {
      venueName = pinnedVenue;
      venueVerified = true;
    } else {
      venueName = `Unnamed spot in ${fallbackCity}`;
      venueVerified = false;
    }
  }

  // Strictly grounded price mention: only extract if explicitly stated in transcript/caption/onScreenText
  const combinedText = `${transcript} ${caption} ${onScreen}`;
  const priceRegex =
    /(?:AED|Dhs?|USD|\$|€|£)\s?\d{1,4}(?:\s?[-–to]+\s?(?:AED|Dhs?|\$|€|£)?\s?\d{1,4})?|\d{1,4}\s?(?:AED|dirhams?|dhs)/i;
  const priceMatch = combinedText.match(priceRegex);
  const priceMention = priceMatch ? priceMatch[0].trim() : undefined;

  // Strictly grounded short creator insight: take a clean sentence from transcript, then caption, then onScreenText
  let creatorInsight: string | undefined;
  let insightSource: "transcript" | "caption" | "onScreenText" | undefined;

  if (transcript.length >= 20) {
    const cleaned = transcript.replace(/\s+/g, " ").trim();
    const firstSentence = cleaned.split(/(?<=[.!?])\s+/)[0] || cleaned;
    creatorInsight =
      firstSentence.length > 130
        ? `${firstSentence.slice(0, 127).trim()}…`
        : firstSentence;
    insightSource = "transcript";
  } else if (caption.length >= 16) {
    const noTags = caption
      .replace(/#\S+/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (noTags.length >= 12) {
      creatorInsight =
        noTags.length > 130 ? `${noTags.slice(0, 127).trim()}…` : noTags;
      insightSource = "caption";
    }
  } else if (onScreen.length >= 12) {
    creatorInsight =
      onScreen.length > 120 ? `${onScreen.slice(0, 117).trim()}…` : onScreen;
    insightSource = "onScreenText";
  }

  // Match mood tags against text + hashtags
  const lowerAll = `${combinedText} ${(item.hashtags ?? []).join(" ")}`.toLowerCase();
  const matched = moodTags.filter((t) => lowerAll.includes(t.toLowerCase()));

  return {
    venueName,
    venueVerified,
    priceMention,
    priceIsEstimate: true,
    creatorInsight,
    insightSource,
    matchedMoodTags: matched.length > 0 ? matched : moodTags.slice(0, 2),
  };
}

export interface GroundedEnrichment {
  id: string;
  venueName?: string | null;
  venueVerified?: boolean;
  neighborhood?: string | null;
  priceMention?: string | null;
  creatorInsight?: string | null;
}

/**
 * Strictly grounded batch extraction over real Oriane results:
 * extracts actual venue names (when platform locationName is just a city like "Dubai"),
 * translates/condenses spoken creator transcripts into one concise English insight,
 * and extracts explicitly mentioned prices. Never invents details not present in the input.
 */
export async function enrichOrianeResultsGrounded(
  items: Array<{
    id: string;
    locationName?: string | null;
    locationCity?: string | null;
    caption?: string | null;
    transcript?: string | null;
    onScreenText?: string | null;
    profileHandle: string;
  }>
): Promise<Map<string, GroundedEnrichment>> {
  const map = new Map<string, GroundedEnrichment>();
  const apiKey = process.env.LLM_API_KEY;
  if (!apiKey || items.length === 0) return map;

  const compact = items.map((it) => ({
    id: it.id,
    locationName: it.locationName || null,
    locationCity: it.locationCity || null,
    handle: it.profileHandle,
    caption: (it.caption || "").slice(0, 420),
    transcript: (it.transcript || "").slice(0, 500),
    onScreenText: (it.onScreenText || "").slice(0, 200),
  }));

  const prompt = `You are extracting strictly grounded venue details from real social-media videos returned by Oriane.
For each item in the JSON array below, extract ONLY facts explicitly present in caption, transcript, locationName, or onScreenText. NEVER invent a venue name, price, or quote.
Return ONLY a JSON array of objects with exact keys:
- "id": exact input id
- "venueName": specific restaurant/cafe/venue/mall/spot name if explicitly named in the text or locationName (do NOT return just a city like "Dubai" or "UAE" if a specific venue is named; if no specific venue is named, return null)
- "venueVerified": true if a specific real venue name was explicitly found in the source text/location, else false
- "neighborhood": specific district/area if explicitly mentioned (e.g. "Healthcare City", "Al Quoz", "DIFC", "Al Barsha"), else null
- "priceMention": explicit price mentioned by creator (e.g. "AED 36–40"), else null
- "creatorInsight": one crisp, natural English sentence (max 110 chars) summarizing what the creator actually said/wrote about the vibe, dish, or tip (translate faithfully if Arabic/Tagalog/etc.; null if nothing meaningful)

Input:
${JSON.stringify(compact)}`;

  try {
    const json = await withGeminiTimeout(async (signal) => {
      const res = await fetch(
        `${GEMINI_ENDPOINT}?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal,
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.15,
              responseMimeType: "application/json",
              thinkingConfig: { thinkingLevel: "MINIMAL" },
            },
          }),
        }
      );
      if (!res.ok) return null;
      return (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
    });
    if (!json) return map;
    const raw = json?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!raw) return map;
    const arr = JSON.parse(raw) as GroundedEnrichment[];
    if (Array.isArray(arr)) {
      for (const row of arr) {
        if (row?.id) map.set(row.id, row);
      }
    }
  } catch {
    // Fall back gracefully to deterministic extraction
  }
  return map;
}
