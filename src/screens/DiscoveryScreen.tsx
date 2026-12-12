import React, { useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Compass,
  ExternalLink,
  MapPin,
  Navigation,
  Play,
  SlidersHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { buildDirectionsUrl } from "../lib/device";
import { tap } from "../lib/haptics";
import type { Id } from "../../convex/_generated/dataModel";

export interface DiscoveryItem {
  _id: Id<"discoveries">;
  orianeContentId: string;
  platform: string;
  platformId: string;
  platformUrl: string;
  embedUrl?: string;
  thumbnailUrl?: string;
  profileHandle: string;
  profileDisplayName?: string;
  viewsCount?: number;
  venueName: string;
  venueVerified: boolean;
  locationName?: string;
  locationCity?: string;
  locationCountry?: string;
  locationCountryCode?: string;
  locationAddress?: string;
  hasVenueLevelLocation?: boolean;
  locationCoordinatesSource?: string;
  latitude?: number;
  longitude?: number;
  distanceKm?: number;
  estimatedDriveMin?: number;
  priceMention?: string;
  priceAedMin?: number;
  priceIsEstimate: boolean;
  creatorInsight?: string;
  insightSource?: string;
  matchedMoodTags: string[];
  tasteScore: number;
  noveltyScore: number;
  status: "pending" | "saved" | "went" | "rejected";
}

export interface CaptureSummary {
  _id: Id<"captures">;
  mode: "shutter" | "screenshot" | "recommendation";
  previewDataUrl?: string;
  moodHeadline: string;
  moodDescription: string;
  lighting: string;
  setting: string;
  palette: string[];
  moodTags: string[];
  detectedVenueHint?: string;
  searchStrategy: string;
  visionStatus?: "ok" | "fallback";
  orianeStatus?: "ok" | "no_results" | "error";
  notices?: string[];
}

type SteerMode = "default" | "closer_cheaper" | "more_adventurous";

function orderItems(
  items: DiscoveryItem[],
  steer: SteerMode,
  focusId: Id<"discoveries"> | undefined,
  skipped: Set<Id<"discoveries">>
): DiscoveryItem[] {
  const list = items.filter(
    (item) =>
      (item.status !== "rejected" && !skipped.has(item._id)) ||
      item._id === focusId
  );
  const locationOrder = (a: DiscoveryItem, b: DiscoveryItem) =>
    Number(hasSpecificLocation(b)) - Number(hasSpecificLocation(a));
  if (steer === "closer_cheaper") {
    const key = (i: DiscoveryItem) =>
      (i.distanceKm ?? 1e4) * 10 + (i.priceAedMin ?? 1e4) / 100;
    list.sort(
      (a, b) =>
        locationOrder(a, b) || key(a) - key(b) || b.tasteScore - a.tasteScore
    );
  } else if (steer === "more_adventurous") {
    list.sort(
      (a, b) =>
        locationOrder(a, b) ||
        b.noveltyScore - a.noveltyScore ||
        b.tasteScore - a.tasteScore
    );
  } else {
    list.sort(
      (a, b) => locationOrder(a, b) || b.tasteScore - a.tasteScore
    );
  }
  if (focusId) {
    const idx = list.findIndex((i) => i._id === focusId);
    if (idx > 0) list.unshift(...list.splice(idx, 1));
  }
  return list;
}

function normalizeLocationText(value: string): string {
  return value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
}

function isSpecificLocationText(
  value: string | undefined,
  item: DiscoveryItem
): boolean {
  if (!value?.trim()) return false;
  const generic = new Set(
    [
      item.locationCountry,
      item.locationCountryCode,
      "United Arab Emirates",
      "UAE",
      "Emirates",
      ...(item.locationCountryCode?.toUpperCase() === "AE"
        ? ["AE"]
        : []),
    ]
      .filter((part): part is string => Boolean(part?.trim()))
      .map(normalizeLocationText)
  );
  const normalized = normalizeLocationText(value);
  if (generic.has(normalized)) return false;
  const parts = value
    .split(/[,|·]/)
    .map(normalizeLocationText)
    .filter(Boolean);
  return !(parts.length > 1 && parts.every((part) => generic.has(part)));
}

function isSpecificVenueName(
  value: string | undefined,
  item: DiscoveryItem,
  city: string
): boolean {
  if (!value?.trim()) return false;
  const generic = new Set(
    [
      city,
      item.locationCity,
      item.locationCountry,
      item.locationCountryCode,
      "United Arab Emirates",
      "UAE",
      "Emirates",
    ]
      .filter((part): part is string => Boolean(part?.trim()))
      .map(normalizeLocationText)
  );
  const normalized = normalizeLocationText(value);
  if (generic.has(normalized)) return false;
  const parts = value
    .split(/[,|·]/)
    .map(normalizeLocationText)
    .filter(Boolean);
  return !(parts.length > 1 && parts.every((part) => generic.has(part)));
}

function hasSpecificLocation(item: DiscoveryItem): boolean {
  return (
    ((item.locationCoordinatesSource === "platform" ||
      item.locationCoordinatesSource === "geocoded") &&
      item.latitude !== undefined &&
      item.longitude !== undefined) ||
    isSpecificLocationText(item.locationAddress, item) ||
    isSpecificLocationText(item.locationCity, item) ||
    isSpecificLocationText(item.locationName, item)
  );
}

export function hasVenueLevelText(item: DiscoveryItem, city: string): boolean {
  return (
    item.venueVerified ||
    isSpecificLocationText(item.locationAddress, item) ||
    isSpecificVenueName(item.locationName, item, city)
  );
}

const PLATFORM_LABEL: Record<string, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
};

interface DiscoveryScreenProps {
  capture: CaptureSummary;
  items: DiscoveryItem[];
  onBackToCamera: () => void;
  onAction: (
    discoveryId: Id<"discoveries">,
    action: "went" | "saved" | "closer_cheaper" | "more_adventurous" | "not_interested"
  ) => Promise<void>;
  onSaveUnidentified: () => Promise<void>;
  onOpenSaved: () => void;
  previewDataUrl?: string;
  focusDiscoveryId?: Id<"discoveries">;
  savedDiscoveryIds: Set<Id<"discoveries">>;
  savedPlatformUrls: Set<string>;
  city: string;
}

export function DiscoveryScreen({
  capture,
  items,
  onBackToCamera,
  onAction,
  onSaveUnidentified,
  onOpenSaved,
  previewDataUrl,
  focusDiscoveryId,
  savedDiscoveryIds,
  savedPlatformUrls,
  city,
}: DiscoveryScreenProps) {
  const [steer, setSteer] = useState<SteerMode>("default");
  const [focusId, setFocusId] = useState(focusDiscoveryId);
  const [noticesDismissed, setNoticesDismissed] = useState(false);
  const [showEmbed, setShowEmbed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [showGestureHint, setShowGestureHint] = useState(true);
  const [dragX, setDragX] = useState(0);
  const pointerStartX = useRef<number | null>(null);
  const [skipped, setSkipped] = useState<Set<Id<"discoveries">>>(
    () => new Set()
  );
  const [savedUnidentified, setSavedUnidentified] = useState(false);

  const visibleItems = orderItems(items, steer, focusId, skipped);
  const current = visibleItems[0];
  const currentVenueLabel =
    current?.venueVerified ? current.venueName : "Venue not confirmed";
  const currentIsSaved = current
    ? savedDiscoveryIds.has(current._id) ||
      savedPlatformUrls.has(current.platformUrl)
    : false;
  const currentHasSpecificLocation = current
    ? hasSpecificLocation(current)
    : false;
  const currentHasVenueText = current
    ? hasVenueLevelText(current, city)
    : false;
  const platformLabel = current ? PLATFORM_LABEL[current.platform] ?? "original post" : "";
  const notices = noticesDismissed ? [] : capture.notices ?? [];

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2600);
  };

  const safeAction = async (
    id: Id<"discoveries">,
    action: Parameters<DiscoveryScreenProps["onAction"]>[1]
  ): Promise<boolean> => {
    try {
      await onAction(id, action);
      return true;
    } catch {
      flashToast("Couldn't reach motif's backend — try again");
      return false;
    }
  };

  const handleSteer = async (
    action: "closer_cheaper" | "more_adventurous" | "not_interested"
  ) => {
    if (!current) return;
    setShowEmbed(false);
    setShowGestureHint(false);
    if (!(await safeAction(current._id, action))) return;
    setFocusId(undefined);
    setSkipped((currentSkipped) => new Set(currentSkipped).add(current._id));
    const rest = visibleItems.slice(1);
    if (action === "closer_cheaper") {
      setSteer("closer_cheaper");
      const hasData = rest.some(
        (i) => i.distanceKm !== undefined || i.priceAedMin !== undefined
      );
      flashToast(
        hasData
          ? "Closer & lower-spend picks first"
          : "No distance or price data on these — next match"
      );
    } else if (action === "more_adventurous") {
      setSteer("more_adventurous");
      flashToast("Lesser-known creators first");
    } else {
      flashToast("Noted — fewer like this");
    }
  };

  const handleSave = async () => {
    if (!current) return;
    tap();
    if (currentIsSaved) {
      flashToast("Already in Saved");
      return;
    }
    if (await safeAction(current._id, "saved")) flashToast("Saved to your collection");
  };

  const handleGo = async () => {
    if (!current || !currentHasVenueText) return;
    const url = buildDirectionsUrl({
      venueName: current.venueName,
      venueVerified: current.venueVerified,
      locationName: current.locationName,
      locationCity: current.locationCity,
      locationCountry: current.locationCountry,
      locationAddress: current.locationAddress,
      city,
      latitude: current.latitude,
      longitude: current.longitude,
    });
    tap();
    window.open(url, "_blank", "noopener,noreferrer");
    if (await safeAction(current._id, "went")) flashToast("Opened in Google Maps");
  };

  // Horizontal swipe gesture (left = closer/cheaper, right = more adventurous)
  const onPointerDown = (e: React.PointerEvent) => {
    if (
      showEmbed ||
      (e.target as HTMLElement).closest("button,a")
    ) {
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerStartX.current = e.clientX;
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (pointerStartX.current === null || showEmbed) return;
    setDragX(e.clientX - pointerStartX.current);
  };
  const onPointerUp = () => {
    if (pointerStartX.current === null) return;
    const delta = dragX;
    pointerStartX.current = null;
    setDragX(0);
    if (delta < -90) {
      tap();
      void handleSteer("closer_cheaper");
    } else if (delta > 90) {
      tap();
      void handleSteer("more_adventurous");
    }
  };

  // Empty / exhausted state (never fabricates a fake venue)
  if (!current) {
    return (
      <div
        style={{
          flex: 1,
          background: "#0E0D0C",
          padding: "calc(var(--safe-top) + 20px) 24px 32px",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <button
            onClick={onBackToCamera}
            className="glass-pill"
            aria-label="Back to previous screen"
            style={{
              width: 40,
              height: 40,
              borderRadius: 999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <ArrowLeft size={18} />
          </button>
          <span className="font-serif" style={{ fontSize: 22 }}>
            motif
          </span>
          <button
            onClick={onOpenSaved}
            className="glass-pill"
            style={{
              width: 40,
              height: 40,
              borderRadius: 999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Bookmark size={16} />
          </button>
        </div>

        <div style={{ textAlign: "center", maxWidth: 320, margin: "0 auto" }}>
          {previewDataUrl && (
            <img
              src={previewDataUrl}
              alt="Saved mood"
              draggable={false}
              onDragStart={(event) => event.preventDefault()}
              style={{
                width: 120,
                height: 150,
                objectFit: "cover",
                borderRadius: 18,
                marginBottom: 20,
                border: "1px solid rgba(247,243,236,0.16)",
              }}
            />
          )}
          <div style={{ display: "flex", justifyContent: "center", gap: 6, marginBottom: 14 }}>
            {capture.palette.map((hex) => (
              <span
                key={hex}
                style={{
                  width: 12,
                  height: 12,
                  borderRadius: 999,
                  background: hex,
                  border: "1px solid rgba(255,255,255,0.2)",
                }}
              />
            ))}
          </div>
          <h2 className="font-serif" style={{ fontSize: 34, margin: "0 0 10px" }}>
            {items.length > 0
              ? "You've seen every match"
              : capture.orianeStatus === "error"
                ? "Oriane is unavailable"
                : "No matching place yet"}
          </h2>
          <p
            style={{
              fontSize: 14,
              lineHeight: 1.55,
              color: "rgba(247,243,236,0.68)",
              margin: "0 0 24px",
            }}
          >
            {items.length > 0
              ? "Your feedback updated your taste graph. Capture a new mood or revisit your saved collection."
              : capture.orianeStatus === "error"
                ? "motif couldn't search creator videos for this image, so there's nothing real to show. Save the feeling and try again in a moment."
                : `Oriane found no creator videos that match this image closely enough. motif never invents places — save the feeling or try another angle.`}
          </p>
          {(capture.notices ?? []).length > 0 && (
            <p
              style={{
                fontSize: 12,
                lineHeight: 1.5,
                color: "rgba(247,243,236,0.5)",
                margin: "-12px 0 22px",
              }}
            >
              {(capture.notices ?? []).join(" ")}
            </p>
          )}

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {savedUnidentified ? (
              <span style={{ fontSize: 13, color: "#7F9480", padding: "14px 0" }}>
                Saved to your collection
              </span>
            ) : (
              <button
                onClick={async () => {
                  try {
                    await onSaveUnidentified();
                    setSavedUnidentified(true);
                  } catch {
                    setSavedUnidentified(false);
                  }
                }}
                style={{
                  padding: "14px 20px",
                  borderRadius: 999,
                  background: "#C96A4B",
                  color: "#F7F3EC",
                  fontSize: 14,
                  fontWeight: 600,
                }}
              >
                Save this feeling
              </button>
            )}
            <button
              onClick={onBackToCamera}
              className="glass-pill"
              style={{
                padding: "14px 20px",
                borderRadius: 999,
                color: "#F7F3EC",
                fontSize: 14,
                fontWeight: 500,
              }}
            >
              Back to previous screen
            </button>
          </div>
        </div>

        <div />
      </div>
    );
  }

  return (
    <div
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      draggable={false}
      onDragStart={(event) => event.preventDefault()}
      style={{
        position: "relative",
        flex: 1,
        width: "100%",
        height: "100%",
        background: "#0E0D0C",
        overflow: "hidden",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        touchAction: "pan-y",
      }}
    >
      {/* Full-bleed Creator Video / Visual Hero */}
      <div
        style={{
          position: "absolute",
          inset: showEmbed && current.embedUrl ? "72px 0 150px 0" : 0,
          transform: `translateX(${dragX * 0.35}px) rotate(${dragX * 0.015}deg)`,
          transition: dragX === 0 ? "transform 0.35s cubic-bezier(0.22,1,0.36,1)" : "none",
        }}
      >
        {showEmbed && current.embedUrl ? (
          <iframe
            src={current.embedUrl}
            title={currentVenueLabel}
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            style={{
              width: "100%",
              height: "100%",
              border: "none",
              background: "#0E0D0C",
            }}
          />
        ) : current.thumbnailUrl ? (
          <img
            src={current.thumbnailUrl}
            alt={currentVenueLabel}
            className="animate-ken-burns"
            draggable={false}
            onDragStart={(event) => event.preventDefault()}
            style={{
              width: "100%",
              height: "100%",
              objectFit: "cover",
            }}
          />
        ) : (
          <div
            style={{
              width: "100%",
              height: "100%",
              background: `linear-gradient(155deg, ${capture.palette[0] || "#2C241E"} 0%, #0E0D0C 85%)`,
            }}
          />
        )}
      </div>

      {/* Swipe directional feedback badge */}
      {Math.abs(dragX) > 35 && (
        <div
          style={{
            position: "absolute",
            top: "42%",
            left: "50%",
            transform: "translate(-50%, -50%)",
            zIndex: 30,
            padding: "10px 18px",
            borderRadius: 999,
            background: "rgba(14,13,12,0.84)",
            border: "1px solid rgba(247,243,236,0.22)",
            fontSize: 13,
            fontWeight: 600,
            color: "#F7F3EC",
            pointerEvents: "none",
          }}
        >
          {dragX < 0 ? "Closer & lighter spend ←" : "→ More adventurous"}
        </div>
      )}

      {/* Top Scrim & Navigation */}
      <header
        style={{
          position: "relative",
          zIndex: 15,
          padding: "calc(var(--safe-top) + 16px) 18px 18px",
          background:
            "linear-gradient(to bottom, rgba(14,13,12,0.78) 0%, rgba(14,13,12,0) 100%)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <button
          onClick={onBackToCamera}
          className="glass-pill"
          aria-label="Back to previous screen"
          style={{
            width: 40,
            height: 40,
            borderRadius: 999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <ArrowLeft size={18} />
        </button>

        {/* Extracted mood pill with color palette dots */}
        <div
          className="glass-pill"
          style={{
            padding: "7px 14px",
            borderRadius: 999,
            display: "inline-flex",
            alignItems: "center",
            gap: 8,
            maxWidth: "64%",
          }}
        >
          <span style={{ display: "inline-flex", gap: 3 }}>
            {capture.palette.slice(0, 3).map((hex) => (
              <span
                key={hex}
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 999,
                  background: hex,
                }}
              />
            ))}
          </span>
          <span
            style={{
              fontSize: 12,
              fontWeight: 500,
              whiteSpace: "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
            }}
          >
            {capture.moodHeadline}
          </span>
        </div>

        {/* Play / Close inline creator video toggle */}
        {current.embedUrl ? (
          <button
            onClick={() => setShowEmbed((s) => !s)}
            className="glass-pill"
            aria-label={showEmbed ? "Show cover" : "Play creator video"}
            style={{
              height: 40,
              padding: "0 13px",
              borderRadius: 999,
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              fontSize: 12,
              fontWeight: 600,
              flexShrink: 0,
            }}
          >
            {showEmbed ? <X size={15} /> : <Play size={14} fill="currentColor" />}
            <span>{showEmbed ? "Close" : "Play"}</span>
          </button>
        ) : (
          <a
            href={current.platformUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="glass-pill"
            style={{
              width: 40,
              height: 40,
              borderRadius: 999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <ExternalLink size={16} />
          </a>
        )}
      </header>

      {notices.length > 0 && !showEmbed && (
        <div
          style={{
            position: "absolute",
            top: 72,
            left: 16,
            right: 16,
            zIndex: 20,
            padding: "9px 12px",
            borderRadius: 14,
            background: "rgba(14,13,12,0.82)",
            border: "1px solid rgba(247,243,236,0.14)",
            fontSize: 11.5,
            lineHeight: 1.45,
            color: "rgba(247,243,236,0.78)",
            display: "flex",
            gap: 8,
            alignItems: "flex-start",
          }}
        >
          <span style={{ flex: 1 }}>{notices.join(" ")}</span>
          <button
            onClick={() => setNoticesDismissed(true)}
            aria-label="Dismiss notice"
            style={{ padding: "0 2px", color: "rgba(247,243,236,0.7)" }}
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Subtle Toast */}
      {toast && (
        <div
          className="animate-fade-up"
          style={{
            position: "absolute",
            top: 78,
            left: "50%",
            transform: "translateX(-50%)",
            zIndex: 35,
            padding: "8px 16px",
            borderRadius: 999,
            background: "rgba(24,22,19,0.9)",
            border: "1px solid rgba(201,106,75,0.45)",
            fontSize: 12.5,
            color: "#F7F3EC",
            whiteSpace: "nowrap",
          }}
        >
          {toast}
        </div>
      )}

      {/* Bottom Editorial Card Scrim — Minimal info supporting the video */}
      <section
        className="animate-fade-up"
        style={{
          position: "relative",
          zIndex: 15,
          padding: showEmbed
            ? "14px 20px calc(var(--safe-bottom) + 18px)"
            : "120px 20px calc(var(--safe-bottom) + 22px)",
          background: showEmbed
            ? "#0E0D0C"
            : "linear-gradient(to top, rgba(14,13,12,0.98) 0%, rgba(14,13,12,0.92) 50%, rgba(14,13,12,0.78) 80%, rgba(14,13,12,0) 100%)",
          display: "flex",
          flexDirection: "column",
          gap: 12,
        }}
      >
        {/* Source & verified tag */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            fontSize: 11.5,
            color: "rgba(247,243,236,0.72)",
          }}
        >
          <span
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
              flex: 1,
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                background: current.venueVerified ? "#7F9480" : "#C96A4B",
                flexShrink: 0,
              }}
            />
            <span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>
              {current.venueVerified
                ? "Named in the creator's video"
                : "Visual match · venue unconfirmed"}
            </span>
            <span style={{ flexShrink: 0 }}>·</span>
            <a
              href={current.platformUrl}
              target="_blank"
              rel="noopener noreferrer"
              style={{
                color: "rgba(247,243,236,0.9)",
                textDecoration: "none",
                display: "inline-flex",
                alignItems: "center",
                gap: 3,
                flexShrink: 1,
                minWidth: 0,
                overflow: "hidden",
                textOverflow: "ellipsis",
                whiteSpace: "nowrap",
              }}
            >
              <span
                style={{
                  minWidth: 0,
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                }}
              >
                @{current.profileHandle}
              </span>
              <ArrowUpRight size={11} style={{ flexShrink: 0 }} />
            </a>
          </span>
          <span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>
            {visibleItems.length > 1 ? `${visibleItems.length - 1} more` : "last match"}
          </span>
        </div>

        {/* Venue Name & City */}
        <div>
          <h1
            className="font-serif"
            style={{
              fontSize: 38,
              lineHeight: 1.03,
              margin: "0 0 6px",
              color: "#F7F3EC",
            }}
          >
            {currentVenueLabel}
          </h1>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "6px 12px",
              fontSize: 13,
              color: "rgba(247,243,236,0.76)",
            }}
          >
            {(current.locationAddress ||
              current.locationCity ||
              current.locationName ||
              current.locationCountry ||
              (current.venueVerified && !currentHasSpecificLocation)) && (
              <span
                style={{
                  display: "inline-flex",
                  flexDirection: "column",
                  alignItems: "flex-start",
                  gap: 4,
                }}
              >
                {(current.locationAddress ||
                  current.locationCity ||
                  current.locationName ||
                  current.locationCountry) && (
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <MapPin size={13} color="#C96A4B" />
                    {current.locationAddress ||
                      current.locationCity ||
                      current.locationName ||
                      current.locationCountry}
                  </span>
                )}
                {current.venueVerified && !currentHasSpecificLocation && (
                  <span
                    style={{
                      fontSize: 11,
                      color: "rgba(247,243,236,0.56)",
                    }}
                  >
                    Location not specific — Maps may show several matches
                  </span>
                )}
              </span>
            )}
            {current.distanceKm !== undefined && (
              <span>
                {current.locationCoordinatesSource === "geocoded" ? "≈ " : ""}
                {current.distanceKm} km
                {current.estimatedDriveMin ? ` · ~${current.estimatedDriveMin} min est.` : ""}
              </span>
            )}
            {current.priceMention && (
              <span
                style={{
                  padding: "2px 8px",
                  borderRadius: 999,
                  background: "rgba(247,243,236,0.1)",
                  fontSize: 12,
                }}
              >
                {current.priceMention} · creator-quoted
              </span>
            )}
          </div>
        </div>

        {/* Single grounded creator insight */}
        {current.creatorInsight && !showEmbed && (
          <p
            style={{
              margin: 0,
              fontSize: 13.5,
              lineHeight: 1.48,
              color: "rgba(247,243,236,0.86)",
              borderLeft: "2px solid #C96A4B",
              paddingLeft: 12,
            }}
          >
            {current.creatorInsight}
            <span
              style={{
                display: "block",
                marginTop: 4,
                fontSize: 11,
                color: "rgba(247,243,236,0.5)",
              }}
            >
              Summarized from @{current.profileHandle}'s {platformLabel} post
            </span>
          </p>
        )}

        {/* Primary Action Row: Not for me | GO | Save */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            marginTop: 4,
          }}
        >
          <button
            onClick={() => handleSteer("not_interested")}
            className="glass-pill"
            aria-label="Not interested"
            title="Not for me"
            style={{
              width: 48,
              height: 50,
              borderRadius: 999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <X size={19} />
          </button>

          {currentHasVenueText ? (
            <button
              onClick={handleGo}
              style={{
                flex: 1,
                height: 50,
                borderRadius: 999,
                background: "#C96A4B",
                color: "#F7F3EC",
                fontSize: 15,
                fontWeight: 600,
                letterSpacing: "0.02em",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 8,
                boxShadow: "0 10px 28px rgba(201,106,75,0.34)",
              }}
            >
              <Navigation size={16} />
              GO
            </button>
          ) : (
            <div
              aria-disabled="true"
              className="glass-pill"
              style={{
                flex: 1,
                minHeight: 50,
                borderRadius: 999,
                color: "rgba(247,243,236,0.5)",
                fontSize: 12,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                textAlign: "center",
                padding: "0 12px",
              }}
            >
              Creator didn't share the location
            </div>
          )}

          <button
            onClick={handleSave}
            className="glass-pill"
            aria-label="Save place"
            title="Save for later"
            style={{
              width: 48,
              height: 50,
              borderRadius: 999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              borderColor:
                currentIsSaved ? "#C96A4B" : "rgba(247,243,236,0.14)",
              color: currentIsSaved ? "#C96A4B" : "#F7F3EC",
            }}
          >
            <Bookmark
              size={18}
              fill={currentIsSaved ? "currentColor" : "none"}
            />
          </button>
        </div>

        {showEmbed && (
          <a
            href={current.platformUrl}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              fontSize: 11.5,
              color: "rgba(247,243,236,0.55)",
              textAlign: "center",
              textDecoration: "none",
            }}
          >
            Playback is controlled by {platformLabel}. Not loading? Open it there ↗
          </a>
        )}

        {/* Discoverable Gesture & Steer Controls (never hidden-gesture-only) */}
        <div
          style={{
            display: showEmbed ? "none" : "flex",
            alignItems: "center",
            justifyContent: "space-between",
            paddingTop: 2,
          }}
        >
          <button
            onClick={() => handleSteer("closer_cheaper")}
            style={{
              fontSize: 12,
              color: "rgba(247,243,236,0.66)",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "4px 2px",
            }}
          >
            <SlidersHorizontal size={12} />
            Closer / lighter
          </button>

          {showGestureHint && (
            <span
              style={{
                fontSize: 11,
                color: "rgba(247,243,236,0.42)",
              }}
            >
              Swipe to steer
            </span>
          )}

          <button
            onClick={() => handleSteer("more_adventurous")}
            style={{
              fontSize: 12,
              color: "rgba(247,243,236,0.66)",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "4px 2px",
            }}
          >
            <Compass size={12} />
            Surprise me
          </button>
        </div>
      </section>
    </div>
  );
}
