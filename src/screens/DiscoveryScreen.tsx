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
  locationCity?: string;
  locationAddress?: string;
  latitude?: number;
  longitude?: number;
  distanceKm?: number;
  estimatedDriveMin?: number;
  priceMention?: string;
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
  mode: "shutter" | "screenshot";
  previewDataUrl?: string;
  moodHeadline: string;
  moodDescription: string;
  lighting: string;
  setting: string;
  palette: string[];
  moodTags: string[];
  detectedVenueHint?: string;
  searchStrategy: string;
}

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
}

export function DiscoveryScreen({
  capture,
  items,
  onBackToCamera,
  onAction,
  onSaveUnidentified,
  onOpenSaved,
}: DiscoveryScreenProps) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [showEmbed, setShowEmbed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [showGestureHint, setShowGestureHint] = useState(true);
  const [dragX, setDragX] = useState(0);
  const pointerStartX = useRef<number | null>(null);
  const [savedUnidentified, setSavedUnidentified] = useState(false);

  const visibleItems = items.filter((i) => i.status !== "rejected");
  const current = visibleItems[activeIndex] ?? visibleItems[0];

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2200);
  };

  const handleSteer = async (
    action: "closer_cheaper" | "more_adventurous" | "not_interested"
  ) => {
    if (!current) return;
    setShowEmbed(false);
    setShowGestureHint(false);
    await onAction(current._id, action);
    setActiveIndex(0);
    if (action === "closer_cheaper") {
      flashToast("Adjusted taste: closer & lighter spend");
    } else if (action === "more_adventurous") {
      flashToast("Adjusted taste: more adventurous");
    } else {
      flashToast("Noted — refining your taste graph");
    }
  };

  const handleSave = async () => {
    if (!current) return;
    await onAction(current._id, "saved");
    flashToast("Saved to your collection");
  };

  const handleGo = async () => {
    if (!current) return;
    await onAction(current._id, "went");
    const url = buildDirectionsUrl({
      venueName: current.venueName,
      locationCity: current.locationCity,
      locationAddress: current.locationAddress,
      latitude: current.latitude,
      longitude: current.longitude,
    });
    window.open(url, "_blank", "noopener,noreferrer");
    flashToast("Taste graph updated — enjoy");
  };

  // Horizontal swipe gesture (left = closer/cheaper, right = more adventurous)
  const onPointerDown = (e: React.PointerEvent) => {
    if (showEmbed) return;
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
      void handleSteer("closer_cheaper");
    } else if (delta > 90) {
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
          {capture.previewDataUrl && (
            <img
              src={capture.previewDataUrl}
              alt="Saved mood"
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
            {items.length === 0 ? "No verified venue yet" : "You've seen every match"}
          </h2>
          <p
            style={{
              fontSize: 14,
              lineHeight: 1.55,
              color: "rgba(247,243,236,0.68)",
              margin: "0 0 24px",
            }}
          >
            {items.length === 0
              ? `We read "${capture.moodHeadline}" from your image, but Oriane returned no grounded local video match. We never invent places—save this feeling to revisit later or shoot another angle.`
              : "Your feedback updated your taste graph. Capture a new mood or revisit your saved collection."}
          </p>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            {!savedUnidentified && (
              <button
                onClick={async () => {
                  await onSaveUnidentified();
                  setSavedUnidentified(true);
                  flashToast("Saved feeling to your collection");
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
                Save this inspiration anyway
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
              Back to camera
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
          inset: 0,
          transform: `translateX(${dragX * 0.35}px) rotate(${dragX * 0.015}deg)`,
          transition: dragX === 0 ? "transform 0.35s cubic-bezier(0.22,1,0.36,1)" : "none",
        }}
      >
        {showEmbed && current.embedUrl ? (
          <iframe
            src={current.embedUrl}
            title={current.venueName}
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
            alt={current.venueName}
            className="animate-ken-burns"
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
          aria-label="Back to camera"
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
            <span>{showEmbed ? "Close" : "Reel"}</span>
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
          padding: "56px 20px calc(var(--safe-bottom) + 22px)",
          background:
            "linear-gradient(to top, rgba(14,13,12,0.96) 0%, rgba(14,13,12,0.82) 55%, rgba(14,13,12,0) 100%)",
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
            fontSize: 11.5,
            color: "rgba(247,243,236,0.72)",
          }}
        >
          <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span
              style={{
                width: 6,
                height: 6,
                borderRadius: 999,
                background: current.venueVerified ? "#7F9480" : "#C96A4B",
              }}
            />
            {current.venueVerified ? "Verified via creator video" : "Creator visual match"}
            {" · "}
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
              }}
            >
              @{current.profileHandle}
              <ArrowUpRight size={11} />
            </a>
          </span>
          <span>
            {activeIndex + 1} / {visibleItems.length}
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
            {current.venueName}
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
            {(current.locationCity || current.locationAddress) && (
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <MapPin size={13} color="#C96A4B" />
                {current.locationAddress || current.locationCity}
              </span>
            )}
            {current.distanceKm !== undefined && (
              <span>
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
                {current.priceMention} (est.)
              </span>
            )}
          </div>
        </div>

        {/* Single grounded creator insight */}
        {current.creatorInsight && (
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
            “{current.creatorInsight}”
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
                current.status === "saved" ? "#C96A4B" : "rgba(247,243,236,0.14)",
              color: current.status === "saved" ? "#C96A4B" : "#F7F3EC",
            }}
          >
            <Bookmark
              size={18}
              fill={current.status === "saved" ? "currentColor" : "none"}
            />
          </button>
        </div>

        {/* Discoverable Gesture & Steer Controls (never hidden-gesture-only) */}
        <div
          style={{
            display: "flex",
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
