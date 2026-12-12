import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from "react";
import L from "leaflet";
import {
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import {
  ArrowUpRight,
  Compass,
  Link2,
  MapPin,
  Navigation,
  Sparkles,
} from "lucide-react";
import "leaflet/dist/leaflet.css";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { haversineKm, getGpsStatusMessage, type GpsState } from "../lib/device";
import { tap } from "../lib/haptics";

export interface HomeRecommendationState {
  captureId: Id<"captures">;
  deviceId: string;
  reasons: string[];
  queryText: string;
  strategy: string;
  coldStart: boolean;
  city: string;
  createdAt: number;
  profileUpdatedAt: number;
}

export interface RecommendationSteer {
  query?: string;
  moods?: string[];
  budgetAedMax?: number;
  maxDistanceKm?: number;
}

type Discovery = Doc<"discoveries">;
type SavedItem = Doc<"savedInspirations">;
type Position = [number, number];

interface HomeScreenProps {
  city: string;
  maxDistanceKm: number;
  gpsState: GpsState;
  userCoords: { lat: number; lon: number } | null;
  savedItems: SavedItem[];
  recommendation: HomeRecommendationState | null;
  capture?: Doc<"captures"> | null;
  discoveries: Discovery[];
  loading: boolean;
  dataLoading: boolean;
  error: string | null;
  activeChip: string | null;
  onRequestGps: () => void;
  onOpenTaste: () => void;
  onOpenDiscovery: (discoveryId: Id<"discoveries">) => void;
  onOpenSavedItem: (item: SavedItem) => void;
  onOpenBlend: () => void;
  onSaveVideoLink: () => void;
  onSteer: (steer?: RecommendationSteer, activeChip?: string | null) => void;
  onFocusChange: (discoveryId: Id<"discoveries"> | null) => void;
  advanceSuggestionRef: MutableRefObject<(() => Discovery | null) | null>;
}

const MOOD_CHIPS = [
  {
    label: "Golden hour",
    steer: { query: "golden hour", moods: ["golden hour", "warm light"] },
  },
  {
    label: "Hidden cafés",
    steer: { query: "hidden cafés", moods: ["quiet", "intimate"] },
  },
  {
    label: "Late night",
    steer: { query: "late night", moods: ["late night"] },
  },
  {
    label: "Rooftops",
    steer: { query: "rooftop places", moods: ["open air", "city views"] },
  },
  {
    label: "Cheap eats",
    steer: { query: "cheap eats", moods: ["casual", "budget friendly"] },
  },
  {
    label: "Date night",
    steer: { query: "date night", moods: ["intimate", "romantic"] },
  },
];

const PLATFORM_LABEL: Record<string, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
};

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function distanceText(distanceKm: number, approximate: boolean): string {
  return `${approximate ? "≈ " : ""}${distanceKm.toFixed(1)} km`;
}

function savedDisplayTitle(item: SavedItem): string {
  return item.kind === "venue" && !item.venueVerified
    ? "Venue not confirmed"
    : item.title;
}

function markerIcon(
  kind: "recommendation" | "saved" | "user",
  approximate: boolean,
  active = false
): L.DivIcon {
  return L.divIcon({
    className: "motif-map-marker-host",
    html: `<span class="motif-map-marker motif-map-marker-${kind}${approximate ? " is-approximate" : ""}${active ? " is-active" : ""}"></span>`,
    iconSize: kind === "user" ? [24, 24] : [20, 20],
    iconAnchor: kind === "user" ? [12, 12] : [10, 10],
  });
}

function FitMapBounds({ positions, fitKey }: { positions: Position[]; fitKey: string }) {
  const map = useMap();
  useEffect(() => {
    if (positions.length === 0) return;
    if (positions.length === 1) {
      map.setView(positions[0], 13);
      return;
    }
    map.fitBounds(L.latLngBounds(positions), {
      padding: [26, 26],
      maxZoom: 14,
    });
  }, [fitKey, map, positions]);
  return null;
}

export function HomeScreen({
  city,
  maxDistanceKm,
  gpsState,
  userCoords,
  savedItems,
  recommendation,
  capture,
  discoveries,
  loading,
  dataLoading,
  error,
  activeChip,
  onRequestGps,
  onOpenTaste,
  onOpenDiscovery,
  onOpenSavedItem,
  onOpenBlend,
  onSaveVideoLink,
  onSteer,
  onFocusChange,
  advanceSuggestionRef,
}: HomeScreenProps) {
  const [focusedId, setFocusedId] = useState<Id<"discoveries"> | null>(null);
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const cardRefs = useRef(new Map<string, HTMLButtonElement>());
  const lastCaptureId = useRef(recommendation?.captureId);

  const recItems = useMemo(
    () => discoveries.filter((item) => item.status !== "rejected"),
    [discoveries]
  );
  const availablePins = useMemo(
    () =>
      recItems.filter(
        (item) =>
          (item.locationCoordinatesSource === "platform" ||
            item.locationCoordinatesSource === "geocoded") &&
          item.latitude !== undefined &&
          item.longitude !== undefined
      ),
    [recItems]
  );
  const savedPins = useMemo(
    () =>
      savedItems.filter(
        (item) =>
          (item.locationCoordinatesSource === "platform" ||
            item.locationCoordinatesSource === "geocoded") &&
          item.latitude !== undefined &&
          item.longitude !== undefined
      ),
    [savedItems]
  );
  const nearbySaved = useMemo(() => {
    if (!userCoords) return [];
    return savedItems
      .filter(
        (item) =>
          (item.locationCoordinatesSource === "platform" ||
            item.locationCoordinatesSource === "geocoded") &&
          item.latitude !== undefined &&
          item.longitude !== undefined
      )
      .map((item) => ({
        item,
        distanceKm: Number(
          haversineKm(
            userCoords.lat,
            userCoords.lon,
            item.latitude!,
            item.longitude!
          ).toFixed(1)
        ),
      }))
      .filter(({ distanceKm }) => distanceKm <= maxDistanceKm)
      .sort((a, b) => a.distanceKm - b.distanceKm);
  }, [maxDistanceKm, savedItems, userCoords]);

  const mapPositions = useMemo<Position[]>(() => {
    const positions: Position[] = [
      ...availablePins.map((item) => [item.latitude!, item.longitude!] as Position),
      ...savedPins.map((item) => [item.latitude!, item.longitude!] as Position),
    ];
    if (userCoords) positions.push([userCoords.lat, userCoords.lon]);
    return positions;
  }, [availablePins, savedPins, userCoords]);
  const mapFitKey = mapPositions.map(([lat, lng]) => `${lat},${lng}`).join("|");

  const scrollToDiscovery = useCallback((discoveryId: Id<"discoveries">) => {
    setFocusedId(discoveryId);
    cardRefs.current
      .get(discoveryId)
      ?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
  }, []);

  const updateFocusFromScroll = useCallback(() => {
    const container = carouselRef.current;
    if (!container) return;
    const centerX = container.getBoundingClientRect().left + container.clientWidth / 2;
    let closestId: Id<"discoveries"> | null = null;
    let closestDistance = Number.POSITIVE_INFINITY;
    for (const [id, element] of cardRefs.current) {
      const rect = element.getBoundingClientRect();
      const distance = Math.abs(rect.left + rect.width / 2 - centerX);
      if (distance < closestDistance) {
        closestDistance = distance;
        closestId = id as Id<"discoveries">;
      }
    }
    if (closestId) setFocusedId(closestId);
  }, []);

  useEffect(() => {
    if (
      recommendation?.captureId &&
      recommendation.captureId !== lastCaptureId.current
    ) {
      lastCaptureId.current = recommendation.captureId;
      if (recItems.length > 0) {
        setFocusedId(recItems[0]._id);
        carouselRef.current?.scrollTo({ left: 0, behavior: "smooth" });
      }
      return;
    }
    if (
      recItems.length > 0 &&
      (!focusedId || !recItems.some((item) => item._id === focusedId))
    ) {
      setFocusedId(recItems[0]._id);
    }
  }, [focusedId, recItems, recommendation?.captureId]);

  useEffect(() => {
    onFocusChange(focusedId);
  }, [focusedId, onFocusChange]);

  useEffect(() => {
    advanceSuggestionRef.current = () => {
      if (recItems.length === 0) return null;
      const currentIndex = recItems.findIndex((item) => item._id === focusedId);
      const next = recItems[(currentIndex + 1) % recItems.length];
      scrollToDiscovery(next._id);
      return next;
    };
    return () => {
      advanceSuggestionRef.current = null;
    };
  }, [advanceSuggestionRef, focusedId, recItems, scrollToDiscovery]);

  const currentReason =
    recommendation?.reasons[0] ??
    capture?.recommendationReasons?.[0] ??
    undefined;
  const displayVenueName = (item: Discovery) =>
    item.venueVerified ? item.venueName : "Venue not confirmed";
  const isFirstLoad = !recommendation && (loading || dataLoading);
  const showShimmer = Boolean(recommendation && (loading || dataLoading));
  const recPinCount = availablePins.length;

  const getDistance = (item: Discovery) => {
    if (
      userCoords &&
      item.latitude !== undefined &&
      item.longitude !== undefined &&
      (item.locationCoordinatesSource === "platform" ||
        item.locationCoordinatesSource === "geocoded")
    ) {
      return Number(
        haversineKm(
          userCoords.lat,
          userCoords.lon,
          item.latitude,
          item.longitude
        ).toFixed(1)
      );
    }
    return undefined;
  };

  return (
    <div className="home-screen">
      <div className="home-scroll no-scrollbar">
        <header className="home-header">
          <div>
            <p className="home-eyebrow">motif · your city, your feeling</p>
            <h1 className="font-serif home-greeting">{greeting()}</h1>
          </div>
          <div className="home-header-pills">
            <button className="home-city-pill" onClick={onOpenTaste}>
              <MapPin size={14} />
              <span>{city}</span>
              <ArrowUpRight size={12} />
            </button>
            <button
              className={`home-gps-pill${gpsState === "on" ? " is-on" : ""}`}
              onClick={onRequestGps}
              disabled={gpsState === "requesting"}
              title={getGpsStatusMessage(gpsState, city)}
            >
              <Navigation size={13} />
              <span>
                {gpsState === "requesting"
                  ? "Locating"
                  : gpsState === "on"
                    ? "GPS on"
                    : gpsState === "denied"
                      ? "GPS denied"
                      : gpsState === "unavailable"
                        ? "GPS unavailable"
                        : "GPS off"}
              </span>
            </button>
          </div>
        </header>

        <button
          className="home-blend-card"
          onClick={() => {
            tap();
            onOpenBlend();
          }}
        >
          <span className="home-blend-avatars" aria-hidden="true">
            <i>m</i>
            <i>+</i>
            <i>+</i>
          </span>
          <span className="home-blend-copy">
            <span>Find the overlap</span>
            <strong>Blend with friends</strong>
          </span>
          <ArrowUpRight size={17} />
        </button>

        <button
          onClick={onSaveVideoLink}
          style={{
            alignSelf: "flex-start",
            display: "inline-flex",
            alignItems: "center",
            gap: 7,
            padding: "8px 11px",
            borderRadius: 999,
            border: "1px solid rgba(247,243,236,0.16)",
            color: "rgba(247,243,236,0.76)",
            fontSize: 11.5,
            fontWeight: 600,
          }}
        >
          <Link2 size={14} />
          Save a video link
        </button>

        <section className="home-moods" aria-label="Mood filters">
          {MOOD_CHIPS.map(({ label, steer }) => {
            const active = activeChip === label;
            return (
              <button
                key={label}
                className={`home-mood-chip${active ? " is-active" : ""}`}
                onClick={() => {
                  tap();
                  if (active) {
                    onSteer(undefined, null);
                  } else {
                    onSteer(steer, label);
                  }
                }}
              >
                {label}
              </button>
            );
          })}
        </section>

        <section className="home-recommendations" aria-label="Recommendations">
          <div className="home-section-heading">
            <div>
              <h2 className="font-serif">For you</h2>
              {recommendation?.coldStart && (
                <p className="home-cold-start">
                  Popular with creators in {recommendation.city}
                </p>
              )}
            </div>
            {loading && recommendation && (
              <span className="home-refresh-label">Refreshing</span>
            )}
          </div>

          {isFirstLoad && (
            <div className="home-first-load">
              <div className="home-first-load-track no-scrollbar">
                {[0, 1, 2].map((index) => (
                  <div className="home-skeleton-card" key={index} />
                ))}
              </div>
              <div className="home-first-load-copy">
                <Sparkles size={14} />
                Finding places that feel like you…
              </div>
            </div>
          )}

          {!isFirstLoad && recItems.length > 0 && (
            <div className="home-carousel-wrap">
              <div
                className="home-carousel no-scrollbar"
                ref={carouselRef}
                onScroll={updateFocusFromScroll}
              >
                {recItems.map((item) => {
                  const distanceKm = getDistance(item);
                  const approximate =
                    item.locationCoordinatesSource === "geocoded";
                  const area =
                    item.locationAddress ||
                    item.locationCity ||
                    item.locationName ||
                    item.locationCountry;
                  return (
                    <button
                      key={item._id}
                      ref={(element) => {
                        if (element) cardRefs.current.set(item._id, element);
                        else cardRefs.current.delete(item._id);
                      }}
                      className={`home-rec-card${focusedId === item._id ? " is-focused" : ""}`}
                      onClick={() => {
                        tap();
                        onOpenDiscovery(item._id);
                      }}
                      aria-label={`Open ${displayVenueName(item)} discovery`}
                    >
                      {item.thumbnailUrl && (
                        <img
                          src={item.thumbnailUrl}
                          alt=""
                          className="home-rec-image animate-ken-burns"
                        />
                      )}
                      <span className="home-rec-gradient" />
                      {currentReason && (
                        <span className="home-reason-chip">
                          <Sparkles size={11} />
                          {currentReason}
                        </span>
                      )}
                      <span className="home-rec-copy">
                        <span className="home-rec-source">
                          {PLATFORM_LABEL[item.platform.toLowerCase()] ??
                            item.platform}{" "}
                          · @{item.profileHandle}
                        </span>
                        <span className="font-serif home-rec-venue">
                          {displayVenueName(item)}
                        </span>
                        {area && (
                          <span className="home-rec-area">{area}</span>
                        )}
                        {item.venueVerified && !item.hasVenueLevelLocation && (
                          <span className="home-rec-area">
                            Location not specific — Maps may show several matches
                          </span>
                        )}
                        <span className="home-rec-badges">
                          {distanceKm !== undefined && (
                            <span className="home-rec-badge">
                              {distanceText(distanceKm, approximate)}
                            </span>
                          )}
                          {item.priceMention && (
                            <span className="home-rec-badge">
                              {item.priceMention} · creator-quoted
                            </span>
                          )}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {showShimmer && <div className="home-refresh-shimmer" />}
            </div>
          )}

          {!isFirstLoad && recItems.length === 0 && (
            <div className="home-empty-state">
              {error ? (
                <>
                  <strong>Recommendations are unavailable</strong>
                  <span>{error}</span>
                </>
              ) : dataLoading || loading ? (
                <span>Finding places that feel like you…</span>
              ) : capture?.orianeStatus === "error" ? (
                <>
                  <strong>Oriane couldn&apos;t search right now</strong>
                  <span>Try again later or capture a photo to search real creator posts.</span>
                </>
              ) : (
                <>
                  <strong>No places matched this feeling yet</strong>
                  <span>Try another mood or upload a photo to start a new search.</span>
                </>
              )}
            </div>
          )}

          {error && recItems.length > 0 && (
            <p className="home-stale-error">
              Refresh failed. Your previous recommendations are still here.
            </p>
          )}
        </section>

        <section className="home-map-section" aria-label="Recommendation map">
          <div className="home-section-heading home-map-heading">
            <div>
              <h2 className="font-serif">Around you</h2>
              <p>
                {gpsState === "on"
                  ? "Distances use your device location"
                  : "Turn on location for distances"}
              </p>
            </div>
            <Compass size={18} />
          </div>
          <div className="home-map-panel">
            {mapPositions.length > 0 ? (
              <MapContainer
                key={recommendation?.captureId ?? "home"}
                center={mapPositions[0]}
                zoom={13}
                scrollWheelZoom={false}
                zoomControl={false}
                className="home-map"
              >
                <TileLayer
                  attribution="© OpenStreetMap contributors © CARTO"
                  url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
                />
                <FitMapBounds positions={mapPositions} fitKey={mapFitKey} />
                {availablePins.map((item) => {
                  const approximate =
                    item.locationCoordinatesSource === "geocoded";
                  const distanceKm = getDistance(item);
                  return (
                    <Marker
                      key={`rec-${item._id}`}
                      position={[item.latitude!, item.longitude!]}
                      icon={markerIcon(
                        "recommendation",
                        approximate,
                        focusedId === item._id
                      )}
                      eventHandlers={{
                        click: () => scrollToDiscovery(item._id),
                      }}
                    >
                      <Popup>
                        <strong>{displayVenueName(item)}</strong>
                        {distanceKm !== undefined && (
                          <div>{distanceText(distanceKm, approximate)}</div>
                        )}
                      </Popup>
                    </Marker>
                  );
                })}
                {savedPins.map((item) => {
                  const approximate =
                    item.locationCoordinatesSource === "geocoded";
                  const distanceKm =
                    userCoords && item.latitude !== undefined && item.longitude !== undefined
                      ? Number(
                          haversineKm(
                            userCoords.lat,
                            userCoords.lon,
                            item.latitude,
                            item.longitude
                          ).toFixed(1)
                        )
                      : undefined;
                  return (
                    <Marker
                      key={`saved-${item._id}`}
                      position={[item.latitude!, item.longitude!]}
                      icon={markerIcon("saved", approximate)}
                    >
                      <Popup>
                        <strong>{savedDisplayTitle(item)}</strong>
                        {distanceKm !== undefined && (
                          <div>{distanceText(distanceKm, approximate)}</div>
                        )}
                        {item.captureId && (
                          <button
                            className="home-popup-link"
                            onClick={() => onOpenSavedItem(item)}
                          >
                            Open saved place
                          </button>
                        )}
                      </Popup>
                    </Marker>
                  );
                })}
                {userCoords && (
                  <Marker
                    position={[userCoords.lat, userCoords.lon]}
                    icon={markerIcon("user", false)}
                  >
                    <Popup>Your location</Popup>
                  </Marker>
                )}
              </MapContainer>
            ) : (
              <div className="home-map-empty">
                <MapPin size={17} />
                <span>No exact locations yet — creators didn&apos;t share them</span>
              </div>
            )}
          </div>
          <div className="home-map-legend">
            <span><i className="legend-dot recommendation" />For you</span>
            <span><i className="legend-dot saved" />Saved</span>
            <span><i className="legend-dot user" />You</span>
            <span>≈ approximate (address lookup)</span>
          </div>
          {recPinCount === 0 && mapPositions.length > 0 && (
            <p className="home-map-note">
              No exact recommendation locations yet — creators didn&apos;t share them
            </p>
          )}
        </section>

        {nearbySaved.length > 0 && (
          <section className="home-saved-nearby">
            <div className="home-section-heading">
              <div>
                <h2 className="font-serif">Saved nearby</h2>
                <p>Within {maxDistanceKm} km</p>
              </div>
            </div>
            <div className="home-nearby-strip no-scrollbar">
              {nearbySaved.map(({ item, distanceKm }) => (
                <button
                  key={item._id}
                  className="home-nearby-card"
                  onClick={() => onOpenSavedItem(item)}
                >
                  <span className="home-nearby-name">
                    {savedDisplayTitle(item)}
                  </span>
                  <span>
                    {distanceText(
                      distanceKm,
                      item.locationCoordinatesSource === "geocoded"
                    )}
                  </span>
                </button>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
