import { useEffect, useRef } from "react";
import {
  ArrowLeft,
  Camera,
  MapPin,
  Navigation,
  Sparkles,
  Trash2,
} from "lucide-react";
import {
  buildDirectionsUrl,
  getGpsStatusMessage,
  haversineKm,
  type GpsState,
} from "../lib/device";
import { compressImageFromBlob, type PreparedImage } from "../lib/image";
import type { Id } from "../../convex/_generated/dataModel";
import { AddFromLinkForm, type AddFromLinkResult } from "./AddFromLinkForm";

const PLATFORM_LABEL: Record<string, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
};

function savedDisplayTitle(item: SavedInspirationItem): string {
  return item.kind === "venue" && !item.venueVerified
    ? "Venue not confirmed"
    : item.title;
}

export interface SavedInspirationItem {
  _id: Id<"savedInspirations">;
  kind: "venue" | "inspiration";
  captureId?: Id<"captures">;
  discoveryId?: Id<"discoveries">;
  title: string;
  subtitle?: string;
  venueVerified: boolean;
  thumbnailUrl?: string;
  platform?: string;
  platformUrl?: string;
  profileHandle?: string;
  locationName?: string;
  locationCity?: string;
  locationCountry?: string;
  locationCountryCode?: string;
  locationAddress?: string;
  hasVenueLevelLocation?: boolean;
  locationCoordinatesSource?: string;
  latitude?: number;
  longitude?: number;
  priceMention?: string;
  creatorInsight?: string;
  moodTags: string[];
  palette: string[];
  createdAt: number;
}

interface SavedScreenProps {
  items: SavedInspirationItem[];
  userCoords: { lat: number; lon: number } | null;
  city: string;
  gpsState: GpsState;
  onBack: () => void;
  onRequestGps: () => void;
  onOpen: (item: SavedInspirationItem) => void;
  onError: (msg: string) => void;
  onRemove: (id: Id<"savedInspirations">) => Promise<void>;
  onImportScreenshot: (img: PreparedImage) => void;
  onAddFromLink: (url: string) => Promise<AddFromLinkResult>;
  onLinkSaved: (savedId: Id<"savedInspirations">) => void;
  highlightedSavedId: Id<"savedInspirations"> | null;
}

export function SavedScreen({
  items,
  userCoords,
  city,
  gpsState,
  onBack,
  onRequestGps,
  onOpen,
  onError,
  onRemove,
  onImportScreenshot,
  onAddFromLink,
  onLinkSaved,
  highlightedSavedId,
}: SavedScreenProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const itemRefs = useRef(new Map<string, HTMLElement>());
  const lastScrolledId = useRef<string | null>(null);

  useEffect(() => {
    if (!highlightedSavedId) return;
    const id = String(highlightedSavedId);
    const item = itemRefs.current.get(id);
    if (!item || lastScrolledId.current === id) return;
    lastScrolledId.current = id;
    item.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightedSavedId, items]);

  // Genuine contextual rediscovery: only surface nearby saved places when GPS + real coordinates exist
  const nearbySaved = userCoords
    ? items
        .filter(
          (i) =>
            (i.locationCoordinatesSource === "platform" ||
              i.locationCoordinatesSource === "geocoded") &&
            i.latitude !== undefined &&
            i.longitude !== undefined
        )
        .map((i) => ({
          item: i,
          distanceKm: Number(
            haversineKm(userCoords.lat, userCoords.lon, i.latitude!, i.longitude!).toFixed(1)
          ),
        }))
        .filter((x) => x.distanceKm <= 6)
        .sort((a, b) => a.distanceKm - b.distanceKm)[0]
    : undefined;

  return (
    <div
      style={{
        flex: 1,
        width: "100%",
        height: "100%",
        background: "#F6F2EB",
        color: "#181613",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
    >
      {/* Warm editorial header */}
      <header
        style={{
          padding: "calc(var(--safe-top) + 18px) 20px 14px",
          borderBottom: "1px solid rgba(24,22,19,0.08)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <button
          onClick={onBack}
          aria-label="Back to Home"
          style={{
            width: 38,
            height: 38,
            borderRadius: 999,
            border: "1px solid rgba(24,22,19,0.12)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <ArrowLeft size={17} />
        </button>

        <div style={{ textAlign: "center" }}>
          <h1 className="font-serif" style={{ fontSize: 28, margin: 0, lineHeight: 1 }}>
            Saved
          </h1>
        </div>

        <button
          onClick={() => fileRef.current?.click()}
          style={{
            padding: "8px 13px",
            borderRadius: 999,
            background: "#181613",
            color: "#F6F2EB",
            fontSize: 12,
            fontWeight: 600,
            display: "inline-flex",
            alignItems: "center",
            gap: 5,
          }}
        >
          <Sparkles size={13} />
          Import
        </button>
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={async (e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (!f) return;
            if (!f.type.startsWith("image/")) {
              onError(
                "Couldn't read that image. HEIC/RAW files aren't supported in this browser — try JPG, PNG or WebP."
              );
              return;
            }
            try {
              const prepared = await compressImageFromBlob(f);
              onImportScreenshot(prepared);
            } catch {
              onError(
                "Couldn't read that image. HEIC/RAW files aren't supported in this browser — try JPG, PNG or WebP."
              );
            }
          }}
        />
      </header>

      <div
        className="no-scrollbar"
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "18px 20px 36px",
          display: "flex",
          flexDirection: "column",
          gap: 16,
        }}
      >
        <AddFromLinkForm onAdd={onAddFromLink} onSaved={onLinkSaved} />

        {gpsState !== "on" && (
          <div
            style={{
              padding: "9px 12px",
              borderRadius: 12,
              background: "rgba(24,22,19,0.06)",
              color: "rgba(24,22,19,0.66)",
              fontSize: 11.5,
              lineHeight: 1.4,
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
            }}
          >
            <span>
              {gpsState === "denied" || gpsState === "unavailable"
                ? getGpsStatusMessage(gpsState, city)
                : gpsState === "requesting"
                  ? "Locating…"
                  : "Turn on location to see saved places near you"}
            </span>
            {gpsState !== "requesting" && (
              <button
                onClick={onRequestGps}
                style={{
                  color: "#667A67",
                  fontSize: 11.5,
                  fontWeight: 700,
                  flexShrink: 0,
                  textDecoration: "underline",
                }}
              >
                Turn on
              </button>
            )}
          </div>
        )}

        {/* Contextual proximity banner (only when real GPS + real venue coordinates match) */}
        {nearbySaved && (
          <div
            style={{
              padding: "14px 16px",
              borderRadius: 18,
              background: "#181613",
              color: "#F6F2EB",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
            }}
          >
            <div>
              <div
                style={{
                  fontSize: 11,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  color: "#7F9480",
                  fontWeight: 600,
                  marginBottom: 4,
                }}
              >
                Nearby right now · {nearbySaved.item.locationCoordinatesSource === "geocoded" ? "≈ " : ""}
                {nearbySaved.distanceKm} km
              </div>
              <div className="font-serif" style={{ fontSize: 22, lineHeight: 1.1 }}>
                {savedDisplayTitle(nearbySaved.item)}
              </div>
            </div>
            <button
              onClick={() =>
                window.open(
                  buildDirectionsUrl({
                    venueName: nearbySaved.item.title,
                    venueVerified: nearbySaved.item.venueVerified,
                    locationName: nearbySaved.item.locationName,
                    locationCity: nearbySaved.item.locationCity,
                    locationCountry: nearbySaved.item.locationCountry,
                    locationAddress: nearbySaved.item.locationAddress,
                    city,
                    latitude: nearbySaved.item.latitude,
                    longitude: nearbySaved.item.longitude,
                  }),
                  "_blank",
                  "noopener,noreferrer"
                )
              }
              style={{
                padding: "9px 14px",
                borderRadius: 999,
                background: "#C96A4B",
                color: "#F6F2EB",
                fontSize: 12,
                fontWeight: 600,
                flexShrink: 0,
              }}
            >
              GO
            </button>
          </div>
        )}

        {items.length === 0 ? (
          <div
            style={{
              marginTop: 56,
              textAlign: "center",
              padding: "0 16px",
            }}
          >
            <h2 className="font-serif" style={{ fontSize: 32, margin: "0 0 8px" }}>
              Your visual memory is empty
            </h2>
            <p
              style={{
                fontSize: 14,
                lineHeight: 1.55,
                color: "rgba(24,22,19,0.62)",
                margin: "0 0 22px",
              }}
            >
              Save a video link or import a screenshot to build your collection.
            </p>
            <button
              onClick={onBack}
              style={{
                padding: "12px 22px",
                borderRadius: 999,
                background: "#181613",
                color: "#F6F2EB",
                fontSize: 13.5,
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Camera size={15} />
              Open camera
            </button>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {items.map((item) => (
              <article
                key={item._id}
                ref={(element) => {
                  if (element) itemRefs.current.set(String(item._id), element);
                  else itemRefs.current.delete(String(item._id));
                }}
                onClick={item.captureId ? () => onOpen(item) : undefined}
                style={{
                  borderRadius: 20,
                  background: "#ECE5DA",
                  border:
                    highlightedSavedId === item._id
                      ? "1px solid rgba(201,106,75,0.68)"
                      : "1px solid rgba(24,22,19,0.08)",
                  boxShadow:
                    highlightedSavedId === item._id
                      ? "0 0 0 3px rgba(201,106,75,0.14)"
                      : undefined,
                  overflow: "hidden",
                  display: "flex",
                  flexDirection: "column",
                  cursor: item.captureId ? "pointer" : "default",
                }}
              >
                <div style={{ display: "flex", gap: 14, padding: 14 }}>
                  {item.thumbnailUrl ? (
                    <img
                      src={item.thumbnailUrl}
                      alt={savedDisplayTitle(item)}
                      style={{
                        width: 84,
                        height: 106,
                        borderRadius: 14,
                        objectFit: "cover",
                        flexShrink: 0,
                      }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 84,
                        height: 106,
                        borderRadius: 14,
                        background: item.palette[0] || "#C96A4B",
                        flexShrink: 0,
                      }}
                    />
                  )}

                  <div
                    style={{
                      flex: 1,
                      minWidth: 0,
                      display: "flex",
                      flexDirection: "column",
                      justifyContent: "space-between",
                    }}
                  >
                    <div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 8,
                        }}
                      >
                        <span
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            letterSpacing: "0.04em",
                            textTransform: "uppercase",
                            color: item.kind === "venue" ? "#667A67" : "#A65338",
                          }}
                        >
                          {item.kind === "venue"
                            ? item.venueVerified
                              ? "Verified place"
                              : "Saved match"
                            : "Saved feeling"}
                        </span>
                        <button
                          onClick={(event) => {
                            event.stopPropagation();
                            void onRemove(item._id);
                          }}
                          aria-label="Remove saved item"
                          style={{ color: "rgba(24,22,19,0.42)", padding: 2 }}
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>

                      <h3
                        className="font-serif"
                        style={{
                          fontSize: 24,
                          lineHeight: 1.1,
                          margin: "4px 0 4px",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {savedDisplayTitle(item)}
                      </h3>

                      {(item.locationCity || item.subtitle) && (
                        <div
                          style={{
                            fontSize: 12.5,
                            color: "rgba(24,22,19,0.62)",
                            display: "flex",
                            alignItems: "center",
                            gap: 4,
                          }}
                        >
                          {item.locationCity && <MapPin size={12} />}
                          <span>{item.locationAddress || item.locationCity || item.subtitle}</span>
                        </div>
                      )}
                      {item.priceMention && (
                        <div
                          style={{
                            marginTop: 4,
                            fontSize: 11,
                            color: "rgba(24,22,19,0.58)",
                          }}
                        >
                          Creator-stated · {item.priceMention}
                        </div>
                      )}
                    </div>

                    {item.creatorInsight && (
                      <p
                        style={{
                          margin: "8px 0 0",
                          fontSize: 12,
                          lineHeight: 1.4,
                          color: "rgba(24,22,19,0.76)",
                          display: "-webkit-box",
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: "vertical",
                          overflow: "hidden",
                        }}
                      >
                        {item.creatorInsight}
                      </p>
                    )}
                    {item.creatorInsight && item.profileHandle && (
                      <span
                        style={{
                          display: "block",
                          marginTop: 4,
                          fontSize: 10.5,
                          color: "rgba(24,22,19,0.5)",
                        }}
                      >
                        Summarized from @{item.profileHandle}'s{" "}
                        {PLATFORM_LABEL[item.platform?.toLowerCase() ?? ""] ??
                          item.platform ??
                          "creator"}{" "}
                        post
                      </span>
                    )}

                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        marginTop: 10,
                        gap: 8,
                      }}
                    >
                      <div style={{ display: "flex", gap: 4 }}>
                        {item.palette.slice(0, 3).map((hex) => (
                          <span
                            key={hex}
                            style={{
                              width: 10,
                              height: 10,
                              borderRadius: 999,
                              background: hex,
                              border: "1px solid rgba(24,22,19,0.12)",
                            }}
                          />
                        ))}
                      </div>

                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        {item.platformUrl && (
                          <a
                            href={item.platformUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(event) => event.stopPropagation()}
                            style={{
                              fontSize: 12,
                              color: "rgba(24,22,19,0.7)",
                              textDecoration: "none",
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 3,
                            }}
                          >
                            {item.platform
                              ? `${PLATFORM_LABEL[item.platform.toLowerCase()] ?? item.platform} ↗`
                              : "Creator video ↗"}
                          </a>
                        )}
                        {item.kind === "venue" &&
                          item.venueVerified &&
                          Boolean(
                            item.locationName ||
                              item.locationAddress ||
                              item.locationCity ||
                              (item.latitude !== undefined &&
                                item.longitude !== undefined)
                          ) && (
                          <button
                            onClick={(event) => {
                              event.stopPropagation();
                              window.open(
                                buildDirectionsUrl({
                                  venueName: item.title,
                                  venueVerified: item.venueVerified,
                                  locationName: item.locationName,
                                  locationCity: item.locationCity,
                                  locationCountry: item.locationCountry,
                                  locationAddress: item.locationAddress,
                                  city,
                                  latitude: item.latitude,
                                  longitude: item.longitude,
                                }),
                                "_blank",
                                "noopener,noreferrer"
                              );
                            }}
                            style={{
                              padding: "6px 12px",
                              borderRadius: 999,
                              background: "#181613",
                              color: "#F6F2EB",
                              fontSize: 11.5,
                              fontWeight: 600,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                            }}
                          >
                            <Navigation size={11} />
                            GO
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
