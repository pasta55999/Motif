import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useConvex, useMutation, useQuery } from "convex/react";
import { X } from "lucide-react";
import { api } from "./convex_api";
import {
  buildDirectionsUrl,
  getGpsStatusMessage,
  getOrCreateDeviceId,
  haversineKm,
  type GpsState,
} from "./lib/device";
import { friendlyError } from "./lib/errors";
import { tap } from "./lib/haptics";
import { compressImageFromBlob, type PreparedImage } from "./lib/image";
import { extractFirstLink } from "./lib/socialLink";
import { AddFromLinkForm } from "./screens/AddFromLinkForm";
import { CaptureScreen } from "./screens/CaptureScreen";
import { ProcessingScreen } from "./screens/ProcessingScreen";
import {
  DiscoveryScreen,
  hasVenueLevelText,
  type DiscoveryItem,
} from "./screens/DiscoveryScreen";
import { SavedScreen } from "./screens/SavedScreen";
import { TasteScreen } from "./screens/TasteScreen";
import { BottomDock, type MainView } from "./screens/BottomDock";
import { BlendScreen } from "./screens/BlendScreen";
import {
  HomeVoiceAssistant,
  type UpdateSuggestionsArgs,
} from "./screens/HomeVoiceAssistant";
import {
  HomeScreen,
  type HomeRecommendationState,
  type RecommendationSteer,
} from "./screens/HomeScreen";
import type { Doc, Id } from "../convex/_generated/dataModel";

type View = MainView | "processing" | "discovery";
type DiscoveryReturnView = "home" | "capture" | "saved";
const DISCOVERY_SESSION_KEY = "motif_discovery_session_v1";
const HOME_RECOMMENDATION_KEY = "motif_home_recommendation_v1";

interface PersistedDiscoveryState {
  activeCaptureId: Id<"captures">;
  focusDiscoveryId: Id<"discoveries"> | null;
  returnView: DiscoveryReturnView;
}

function readPersistedDiscovery(): PersistedDiscoveryState | null {
  try {
    const stored = sessionStorage.getItem(DISCOVERY_SESSION_KEY);
    if (!stored) return null;
    const parsed = JSON.parse(stored) as {
      view?: unknown;
      activeCaptureId?: unknown;
      focusDiscoveryId?: unknown;
      returnView?: unknown;
    };
    if (parsed.view !== "discovery" || typeof parsed.activeCaptureId !== "string") {
      return null;
    }
    return {
      activeCaptureId: parsed.activeCaptureId as Id<"captures">,
      focusDiscoveryId:
        typeof parsed.focusDiscoveryId === "string"
          ? (parsed.focusDiscoveryId as Id<"discoveries">)
          : null,
      returnView:
        parsed.returnView === "home" ||
        parsed.returnView === "saved" ||
        parsed.returnView === "capture"
          ? parsed.returnView
          : "capture",
    };
  } catch {
    return null;
  }
}

function readHomeRecommendation(deviceId: string): HomeRecommendationState | null {
  try {
    const stored = localStorage.getItem(HOME_RECOMMENDATION_KEY);
    if (!stored) return null;
    const parsed = JSON.parse(stored) as Partial<HomeRecommendationState>;
    if (
      typeof parsed.captureId !== "string" ||
      parsed.deviceId !== deviceId ||
      !Array.isArray(parsed.reasons) ||
      typeof parsed.queryText !== "string" ||
      typeof parsed.strategy !== "string" ||
      typeof parsed.coldStart !== "boolean" ||
      typeof parsed.city !== "string" ||
      typeof parsed.createdAt !== "number" ||
      typeof parsed.profileUpdatedAt !== "number"
    ) {
      return null;
    }
    return {
      ...(parsed as HomeRecommendationState),
      captureId: parsed.captureId as Id<"captures">,
    };
  } catch {
    return null;
  }
}

interface IntegrationStatus {
  backendReachable: boolean;
  geminiConfigured: boolean;
  orianeConfigured: boolean;
  orianeConnected: boolean;
  orianeError?: string;
}

type HomeData = {
  capture: Doc<"captures"> | null;
  items: Doc<"discoveries">[];
};

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

interface SharedRecord {
  title: string;
  text: string;
  url: string;
  image: Blob | null;
}

const SHARE_CACHE = "motif-share";
const SHARED_IMAGE_ERROR =
  "Couldn't read that image. HEIC/RAW files aren't supported in this browser — try JPG, PNG or WebP.";
const IOS_INSTALL_HINT_KEY = "motif-ios-install-hint-shown-v1";

async function takeSharedRecord(): Promise<SharedRecord | null> {
  if (typeof caches === "undefined") return null;
  const cache = await caches.open(SHARE_CACHE);
  try {
    const metaResponse = await cache.match("/__shared-meta");
    if (!metaResponse) return null;
    const meta = (await metaResponse.json()) as {
      title?: unknown;
      text?: unknown;
      url?: unknown;
      hasImage?: unknown;
    };
    const imageResponse =
      meta.hasImage === true ? await cache.match("/__shared") : undefined;
    return {
      title: typeof meta.title === "string" ? meta.title : "",
      text: typeof meta.text === "string" ? meta.text : "",
      url: typeof meta.url === "string" ? meta.url : "",
      image: imageResponse ? await imageResponse.blob() : null,
    };
  } finally {
    await Promise.all([
      cache.delete("/__shared"),
      cache.delete("/__shared-meta"),
    ]);
  }
}

function getStandaloneState(): boolean {
  const appleStandalone = (navigator as Navigator & { standalone?: boolean })
    .standalone;
  return (
    appleStandalone === true ||
    window.matchMedia("(display-mode: standalone)").matches
  );
}

function isIosDevice(): boolean {
  return (
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

function voiceSuggestionLine(
  item: DiscoveryItem,
  index: number,
  userCoords: { lat: number; lon: number } | null
): string {
  const venue = item.venueVerified ? item.venueName : "Venue not confirmed";
  const area = item.hasVenueLevelLocation
    ? item.locationAddress || item.locationCity || item.locationName
    : "location not shared";
  const distance =
    userCoords &&
    item.latitude !== undefined &&
    item.longitude !== undefined &&
    (item.locationCoordinatesSource === "platform" ||
      item.locationCoordinatesSource === "geocoded")
      ? `${item.locationCoordinatesSource === "geocoded" ? "≈ " : ""}${haversineKm(
          userCoords.lat,
          userCoords.lon,
          item.latitude,
          item.longitude
        ).toFixed(1)} km`
      : undefined;
  const price = item.priceMention
    ? `${item.priceMention} (creator-stated)`
    : undefined;
  const details = [
    area,
    distance,
    price,
    item.venueVerified ? "confirmed venue" : "venue unconfirmed",
  ].filter(Boolean);
  return `${index}. ${venue}${details.length ? ` — ${details.join(", ")}` : ""}`;
}

export function App() {
  const convexClient = useConvex();
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const processingRef = useRef(false);
  const [initialDiscovery] = useState(readPersistedDiscovery);
  const [activeBlendCode, setActiveBlendCode] = useState<string | null>(() =>
    new URLSearchParams(window.location.search).get("blend")?.toUpperCase() ?? null
  );
  const [view, setView] = useState<View>(() =>
    initialDiscovery
      ? "discovery"
      : new URLSearchParams(window.location.search).has("blend")
        ? "blend"
        : "home"
  );
  const discoveryReturnView = useRef<DiscoveryReturnView>(
    initialDiscovery?.returnView ?? "capture"
  );
  const captureShutterRef = useRef<(() => void) | null>(null);
  const recommendationRequestGeneration = useRef(0);
  const homeAutoRefreshKey = useRef<string | null>(null);
  const nextSuggestionRef = useRef<(() => Doc<"discoveries"> | null) | null>(
    null
  );
  const [activeCaptureId, setActiveCaptureId] = useState<Id<"captures"> | null>(
    initialDiscovery?.activeCaptureId ?? null
  );
  const [focusDiscoveryId, setFocusDiscoveryId] = useState<
    Id<"discoveries"> | null
  >(initialDiscovery?.focusDiscoveryId ?? null);
  const [pendingPreview, setPendingPreview] = useState<{
    previewDataUrl: string;
    mode: "shutter" | "screenshot";
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gpsState, setGpsState] = useState<GpsState>("off");
  const [integrationBannerDismissed, setIntegrationBannerDismissed] =
    useState(false);
  const [userCoords, setUserCoords] = useState<{ lat: number; lon: number } | null>(
    null
  );
  const [integrationStatus, setIntegrationStatus] =
    useState<IntegrationStatus | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [homeRecommendation, setHomeRecommendation] = useState<
    HomeRecommendationState | null
  >(() => readHomeRecommendation(deviceId));
  const [pendingHomeRecommendation, setPendingHomeRecommendation] =
    useState<HomeRecommendationState | null>(null);
  const [homeVisibleData, setHomeVisibleData] = useState<HomeData | null>(null);
  const [homeLoading, setHomeLoading] = useState(false);
  const [homeError, setHomeError] = useState<string | null>(null);
  const [activeHomeChip, setActiveHomeChip] = useState<string | null>(null);
  const [activeHomeSteer, setActiveHomeSteer] =
    useState<RecommendationSteer | null>(null);
  const [voiceFocusedDiscoveryId, setVoiceFocusedDiscoveryId] =
    useState<Id<"discoveries"> | null>(null);
  const [installPromptEvent, setInstallPromptEvent] =
    useState<InstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showIosInstallHint, setShowIosInstallHint] = useState(false);
  const [showSaveLinkSheet, setShowSaveLinkSheet] = useState(false);
  const [highlightedSavedId, setHighlightedSavedId] =
    useState<Id<"savedInspirations"> | null>(null);
  const [shareRequested, setShareRequested] = useState(false);
  const [sharedRecord, setSharedRecord] = useState<SharedRecord | null>(null);
  const shareReadStarted = useRef(false);
  const shareHandled = useRef(false);

  const navigateTo = useCallback((nextView: View) => {
    if (nextView !== "capture") setErrorMsg(null);
    setView(nextView);
  }, []);

  const profile = useQuery(api.taste.getProfile, { deviceId });
  const savedItemsResult = useQuery(api.saved.listSaved, { deviceId });
  const savedItems = savedItemsResult ?? [];
  const savedDiscoveryIds = useMemo(
    () =>
      new Set<Id<"discoveries">>(
        savedItems.flatMap((item) =>
          item.discoveryId ? [item.discoveryId] : []
        )
      ),
    [savedItems]
  );
  const savedPlatformUrls = useMemo(
    () =>
      new Set(
        savedItems
          .map((item) => item.platformUrl)
          .filter((url): url is string => Boolean(url))
      ),
    [savedItems]
  );
  const discoveryData = useQuery(
    api.discover.getDiscoveriesForCapture,
    activeCaptureId ? { captureId: activeCaptureId } : "skip"
  );
  const homeRecommendationData = useQuery(
    api.discover.getDiscoveriesForCapture,
    homeRecommendation ? { captureId: homeRecommendation.captureId } : "skip"
  );
  const pendingHomeData = useQuery(
    api.discover.getDiscoveriesForCapture,
    pendingHomeRecommendation
      ? { captureId: pendingHomeRecommendation.captureId }
      : "skip"
  );

  const ensureProfile = useMutation(api.taste.ensureProfile);
  const updatePreferences = useMutation(api.taste.updatePreferences);
  const recordDiscoveryAction = useMutation(api.taste.recordDiscoveryAction);
  const resetTasteGraph = useMutation(api.taste.resetTasteGraph);
  const saveUnidentified = useMutation(api.saved.saveUnidentifiedInspiration);
  const removeSaved = useMutation(api.saved.removeSaved);

  const discoverFromImage = useAction(api.discoverActions.discoverFromImage);
  const forYou = useAction(api.recommend.forYou);
  const getVoiceSignedUrl = useAction(api.voice.getSignedUrl);
  const checkIntegrations = useAction(api.discoverActions.checkIntegrations);
  const addFromLink = useAction(api.saved.addFromLink);

  const addSavedFromLink = useCallback(
    (url: string) => addFromLink({ deviceId, url }),
    [addFromLink, deviceId]
  );
  const handleLinkSaved = useCallback(
    (savedId: Id<"savedInspirations">) => {
      setHighlightedSavedId(savedId);
      setShowSaveLinkSheet(false);
      navigateTo("saved");
    },
    [navigateTo]
  );
  const highlightSavedItem = useCallback(
    (savedId: Id<"savedInspirations">) => setHighlightedSavedId(savedId),
    []
  );

  useEffect(() => {
    try {
      if (view === "discovery" && activeCaptureId) {
        sessionStorage.setItem(
          DISCOVERY_SESSION_KEY,
          JSON.stringify({
            view: "discovery",
            activeCaptureId,
            focusDiscoveryId,
            returnView: discoveryReturnView.current,
          })
        );
      } else {
        sessionStorage.removeItem(DISCOVERY_SESSION_KEY);
      }
    } catch {}
  }, [activeCaptureId, focusDiscoveryId, view]);

  useEffect(() => {
    if (
      view === "discovery" &&
      activeCaptureId &&
      discoveryData !== undefined &&
      !discoveryData?.capture
    ) {
      setActiveCaptureId(null);
      setFocusDiscoveryId(null);
      navigateTo("home");
    }
  }, [activeCaptureId, discoveryData, navigateTo, view]);

  useEffect(() => {
    let active = true;
    void ensureProfile({ deviceId })
      .then(() => {
        if (active) setProfileReady(true);
      })
      .catch((err) => {
        if (active) setErrorMsg(friendlyError(err));
      });
    void checkIntegrations({})
      .then((res) =>
        active && setIntegrationStatus({ ...res, backendReachable: true })
      )
      .catch(() => {
        if (active) {
          setIntegrationStatus({
            backendReachable: false,
            geminiConfigured: false,
            orianeConfigured: false,
            orianeConnected: false,
          });
        }
      });
    return () => {
      active = false;
    };
  }, [deviceId, ensureProfile, checkIntegrations]);

  useEffect(() => {
    if (shareReadStarted.current) return;
    if (new URLSearchParams(window.location.search).get("share") !== "1") return;
    shareReadStarted.current = true;
    setErrorMsg(null);
    navigateTo("capture");
    window.history.replaceState(null, "", import.meta.env.BASE_URL);
    void takeSharedRecord()
      .then((record) => {
        setSharedRecord(record);
        setShareRequested(true);
      })
      .catch(() => {
        setSharedRecord(null);
        setShareRequested(true);
      });
  }, []);

  useEffect(() => {
    const standalone = getStandaloneState();
    setIsStandalone(standalone);
    if (!standalone && isIosDevice()) {
      try {
        if (!localStorage.getItem(IOS_INSTALL_HINT_KEY)) {
          setShowIosInstallHint(true);
          localStorage.setItem(IOS_INSTALL_HINT_KEY, "1");
        }
      } catch {
        setShowIosInstallHint(true);
      }
    }

    const onBeforeInstallPrompt = (event: Event) => {
      event.preventDefault();
      setInstallPromptEvent(event as InstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPromptEvent(null);
      setShowIosInstallHint(false);
      setIsStandalone(true);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  const handleInstall = useCallback(async () => {
    const prompt = installPromptEvent;
    if (!prompt) return;
    setInstallPromptEvent(null);
    try {
      await prompt.prompt();
      await prompt.userChoice;
    } catch {}
  }, [installPromptEvent]);

  const dismissInstallHint = useCallback(() => {
    setInstallPromptEvent(null);
    setShowIosInstallHint(false);
  }, []);

  const requestGps = useCallback(() => {
    if (!navigator.geolocation) {
      setUserCoords(null);
      setGpsState("unavailable");
      return;
    }
    setGpsState("requesting");
    setUserCoords(null);
    try {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setUserCoords({
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
          });
          setGpsState("on");
        },
        (error) => {
          setGpsState(error.code === 1 ? "denied" : "unavailable");
        },
        { enableHighAccuracy: false, timeout: 10_000 }
      );
    } catch {
      setGpsState("unavailable");
    }
  }, []);

  const requestRecommendations = useCallback(
    async (steer?: RecommendationSteer) => {
      if (!profileReady || !profile) return null;
      const requestId = ++recommendationRequestGeneration.current;
      setHomeLoading(true);
      setHomeError(null);
      try {
        const result = await forYou({
          deviceId,
          city: profile.city,
          steer,
          userLat: userCoords?.lat,
          userLng: userCoords?.lon,
        });
        if (requestId !== recommendationRequestGeneration.current) return;
        const next: HomeRecommendationState = {
          ...result,
          deviceId,
          city: profile.city,
          createdAt: Date.now(),
          profileUpdatedAt: profile.updatedAt,
        };
        setPendingHomeRecommendation(next);
        const data = await convexClient.query(
          api.discover.getDiscoveriesForCapture,
          { captureId: result.captureId }
        );
        if (requestId !== recommendationRequestGeneration.current) return null;
        return {
          recommendation: next,
          items: data.items.filter((item) => item.status !== "rejected"),
        };
      } catch (err) {
        if (requestId === recommendationRequestGeneration.current) {
          setHomeError(friendlyError(err));
        }
        return null;
      } finally {
        if (requestId === recommendationRequestGeneration.current) {
          setHomeLoading(false);
        }
      }
    },
    [convexClient, deviceId, forYou, profile, profileReady, userCoords]
  );

  const handleHomeSteer = useCallback(
    (steer?: RecommendationSteer, activeChip?: string | null) => {
      setActiveHomeChip(activeChip ?? null);
      setActiveHomeSteer(steer ?? null);
      void requestRecommendations(steer);
    },
    [requestRecommendations]
  );

  const voiceFocusedItem =
    homeVisibleData?.items.find(
      (item) =>
        item._id === voiceFocusedDiscoveryId && item.status !== "rejected"
    ) ??
    homeVisibleData?.items.find((item) => item.status !== "rejected") ??
    null;
  const handleVoiceUpdateSuggestions = useCallback(
    async (params: UpdateSuggestionsArgs) => {
      const steer: RecommendationSteer = {
        query: params.area ? `${params.query} in ${params.area}` : params.query,
        ...(params.moods ? { moods: params.moods } : {}),
        ...(params.budget_aed_max !== undefined
          ? { budgetAedMax: params.budget_aed_max }
          : {}),
        ...(params.max_distance_km !== undefined
          ? { maxDistanceKm: params.max_distance_km }
          : {}),
      };
      setActiveHomeChip(null);
      setActiveHomeSteer(steer);
      const result = await requestRecommendations(steer);
      if (!result) return "Search failed, ask the user to try again.";
      if (result.items.length === 0) return "No matches found for that.";
      return result.items
        .slice(0, 3)
        .map((item, index) => voiceSuggestionLine(item, index + 1, userCoords))
        .join("\n");
    },
    [requestRecommendations, userCoords]
  );
  const handleVoiceNextSuggestion = useCallback(async () => {
    const item = nextSuggestionRef.current?.();
    if (!item) return "No recommendations are available to advance to.";
    return voiceSuggestionLine(item, 1, userCoords);
  }, [userCoords]);
  const handleVoiceSaveCurrent = useCallback(async () => {
    const item = voiceFocusedItem;
    if (!item) return "There isn't a place focused to save.";
    const name = item.venueVerified ? item.venueName : "Venue not confirmed";
    const alreadySaved =
      savedDiscoveryIds.has(item._id) ||
      (item.platformUrl ? savedPlatformUrls.has(item.platformUrl) : false);
    if (alreadySaved) return `Already saved ${name}`;
    try {
      await recordDiscoveryAction({
        deviceId,
        discoveryId: item._id,
        action: "saved",
      });
      return `Saved ${name}`;
    } catch {
      return "Couldn't save that place. Ask the user to try again.";
    }
  }, [
    deviceId,
    recordDiscoveryAction,
    savedDiscoveryIds,
    savedPlatformUrls,
    voiceFocusedItem,
  ]);
  const handleVoiceOpenDirections = useCallback(async () => {
    const item = voiceFocusedItem;
    if (!item || !hasVenueLevelText(item, profile?.city ?? "Dubai")) {
      return "The creator didn't share the location, so directions aren't available.";
    }
    const url = buildDirectionsUrl({
      venueName: item.venueName,
      venueVerified: item.venueVerified,
      locationName: item.locationName,
      locationCity: item.locationCity,
      locationCountry: item.locationCountry,
      locationAddress: item.locationAddress,
      city: profile?.city ?? "Dubai",
      latitude: item.latitude,
      longitude: item.longitude,
    });
    tap();
    window.open(url, "_blank", "noopener,noreferrer");
    try {
      await recordDiscoveryAction({
        deviceId,
        discoveryId: item._id,
        action: "went",
      });
    } catch {}
    const name = item.venueVerified
      ? item.venueName
      : item.locationName || item.locationAddress || "this place";
    return `Opened directions to ${name}`;
  }, [deviceId, profile?.city, recordDiscoveryAction, voiceFocusedItem]);

  useEffect(() => {
    if (
      view !== "home" ||
      !profileReady ||
      !profile ||
      savedItemsResult === undefined
    ) {
      return;
    }
    const hasMissingCapture =
      Boolean(homeRecommendation) &&
      homeRecommendationData !== undefined &&
      !homeRecommendationData?.capture;
    const isExpired =
      !homeRecommendation ||
      Date.now() - homeRecommendation.createdAt > 30 * 60 * 1000;
    const profileChanged =
      !homeRecommendation ||
      homeRecommendation.profileUpdatedAt !== profile.updatedAt ||
      homeRecommendation.city !== profile.city;
    if (!hasMissingCapture && !isExpired && !profileChanged) return;

    const refreshKey = [
      profile.city,
      profile.updatedAt,
      homeRecommendation?.captureId ?? "none",
    ].join(":");
    if (homeAutoRefreshKey.current === refreshKey) return;
    homeAutoRefreshKey.current = refreshKey;
    void requestRecommendations(activeHomeSteer ?? undefined);
  }, [
    homeRecommendation,
    homeRecommendationData,
    activeHomeSteer,
    profile,
    profileReady,
    requestRecommendations,
    savedItemsResult,
    view,
  ]);

  useEffect(() => {
    if (homeRecommendationData?.capture) {
      setHomeVisibleData(homeRecommendationData);
    } else if (
      homeRecommendation &&
      homeRecommendationData !== undefined &&
      !homeRecommendationData?.capture &&
      !pendingHomeRecommendation
    ) {
      setHomeVisibleData(null);
    }
  }, [homeRecommendation, homeRecommendationData, pendingHomeRecommendation]);

  useEffect(() => {
    if (!pendingHomeRecommendation || pendingHomeData === undefined) return;
    if (!pendingHomeData?.capture) {
      setHomeError("The new recommendation set could not be loaded.");
      setPendingHomeRecommendation(null);
      return;
    }
    setHomeVisibleData(pendingHomeData);
    setHomeRecommendation(pendingHomeRecommendation);
    try {
      localStorage.setItem(
        HOME_RECOMMENDATION_KEY,
        JSON.stringify(pendingHomeRecommendation)
      );
    } catch {}
    setPendingHomeRecommendation(null);
  }, [pendingHomeData, pendingHomeRecommendation]);

  const handleCapture = useCallback(
    async (img: PreparedImage, mode: "shutter" | "screenshot") => {
      if (view === "processing" || processingRef.current) return;
      processingRef.current = true;
      discoveryReturnView.current = "capture";
      setErrorMsg(null);
      setPendingPreview({ previewDataUrl: img.previewDataUrl, mode });
      setFocusDiscoveryId(null);
      setActiveCaptureId(null);
      navigateTo("processing");

      try {
        const res = await discoverFromImage({
          deviceId,
          mode,
          imageBase64: img.base64,
          mediaType: img.mediaType,
          userLatitude: userCoords?.lat,
          userLongitude: userCoords?.lon,
          cityOverride: profile?.city,
          countryCodeOverride: profile?.countryCode,
        });
        setActiveCaptureId(res.captureId);
        navigateTo("discovery");
      } catch (err) {
        setErrorMsg(friendlyError(err));
        navigateTo("capture");
      } finally {
        processingRef.current = false;
      }
    },
    [
      deviceId,
      discoverFromImage,
      navigateTo,
      profile?.city,
      profile?.countryCode,
      userCoords,
      view,
    ]
  );

  useEffect(() => {
    if (
      !shareRequested ||
      !deviceId ||
      !profileReady ||
      profile === undefined ||
      shareHandled.current
    ) {
      return;
    }
    shareHandled.current = true;
    void (async () => {
      if (sharedRecord?.image) {
        try {
          const prepared = await compressImageFromBlob(sharedRecord.image);
          await handleCapture(prepared, "screenshot");
        } catch {
          setErrorMsg(SHARED_IMAGE_ERROR);
        }
        return;
      }

      const sharedUrl = sharedRecord
        ? extractFirstLink(sharedRecord.url) ??
          extractFirstLink(`${sharedRecord.title} ${sharedRecord.text}`)
        : null;
      if (sharedUrl) {
        try {
          const result = await addSavedFromLink(sharedUrl);
          if (result.ok) handleLinkSaved(result.savedId);
          else setErrorMsg(result.reason);
        } catch (err) {
          setErrorMsg(friendlyError(err));
        }
      } else {
        setErrorMsg("Nothing to import from that share.");
      }
    })();
  }, [
    addSavedFromLink,
    deviceId,
    handleCapture,
    handleLinkSaved,
    profile,
    profileReady,
    shareRequested,
    sharedRecord,
  ]);

  const activeCity = profile?.city ?? "Dubai";
  const voiceTasteSummary = useMemo(() => {
    const moods = Object.entries(profile?.moodWeights ?? {})
      .filter(([, weight]) => weight > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 3)
      .map(([mood]) => mood.replace(/[._-]+/g, " "));
    const lighting = Object.entries(profile?.lightingWeights ?? {})
      .filter(([, weight]) => weight > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0]
      ?.replace(/[._-]+/g, " ");
    const savedNames = savedItems
      .filter((item) => item.kind === "venue" && item.venueVerified)
      .slice(0, 2)
      .map((item) => item.title);
    const parts: string[] = [];
    const preferences = [
      ...moods,
      ...(lighting ? [`${lighting} light`] : []),
    ];
    if (preferences.length > 0) {
      parts.push(`You tend to like ${preferences.join(", ")}.`);
    }
    if (profile?.maxBudgetAed !== undefined) {
      parts.push(`Your usual budget is up to AED ${profile.maxBudgetAed}.`);
    }
    if (savedNames.length > 0) {
      parts.push(`You've saved ${savedNames.join(" and ")}.`);
    }
    return parts.join(" ") || `You're exploring creator-shared places in ${activeCity}.`;
  }, [activeCity, profile, savedItems]);
  const voiceCurrentPlace = voiceFocusedItem
    ? voiceSuggestionLine(voiceFocusedItem, 1, userCoords).replace(/^1\. /, "")
    : "No recommendation is currently focused.";
  const requestVoiceSignedUrl = useCallback(
    () => getVoiceSignedUrl({}),
    [getVoiceSignedUrl]
  );
  const onHomeFocusChange = useCallback(
    (discoveryId: Id<"discoveries"> | null) =>
      setVoiceFocusedDiscoveryId(discoveryId),
    []
  );
  const integrationWarnings =
    integrationStatus?.backendReachable === false
      ? ["motif's backend is unreachable."]
      : integrationStatus
        ? [
            !integrationStatus.orianeConnected
              ? `Oriane is unreachable${integrationStatus.orianeError ? ` (${integrationStatus.orianeError})` : ""}. motif can't search creator videos right now — you can still save inspirations.`
              : null,
            !integrationStatus.geminiConfigured
              ? "Mood analysis is off; matching uses Oriane visual similarity only."
              : null,
          ].filter((warning): warning is string => warning !== null)
        : [];
  const gpsWarning =
    gpsState === "denied" || gpsState === "unavailable"
      ? getGpsStatusMessage(gpsState, activeCity)
      : null;
  const bannerStyle = {
    padding: "11px 13px",
    borderRadius: 16,
    background: "rgba(38, 18, 14, 0.94)",
    border: "1px solid rgba(201,106,75,0.5)",
    color: "#F7F3EC",
    fontSize: 12.5,
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "space-between",
    gap: 10,
  };
  const openHomeDiscovery = (discoveryId: Id<"discoveries">) => {
    if (!homeRecommendation) return;
    discoveryReturnView.current = "home";
    setActiveCaptureId(homeRecommendation.captureId);
    setFocusDiscoveryId(discoveryId);
    setPendingPreview(null);
    navigateTo("discovery");
  };
  const openSavedItemFromHome = (item: Doc<"savedInspirations">) => {
    if (!item.captureId) {
      navigateTo("saved");
      return;
    }
    discoveryReturnView.current = "home";
    setActiveCaptureId(item.captureId);
    setFocusDiscoveryId(item.discoveryId ?? null);
    setPendingPreview(null);
    navigateTo("discovery");
  };
  const handleDockShutter = () => {
    if (view === "capture") {
      captureShutterRef.current?.();
    } else {
      navigateTo("capture");
    }
  };
  const openBlend = () => {
    setActiveBlendCode(null);
    navigateTo("blend");
  };
  const closeBlend = () => {
    setActiveBlendCode(null);
    window.history.replaceState(null, "", import.meta.env.BASE_URL);
    navigateTo("home");
  };
  const onBlendCreated = (code: string) => {
    setActiveBlendCode(code);
    window.history.replaceState(
      null,
      "",
      `${import.meta.env.BASE_URL}?blend=${encodeURIComponent(code)}`
    );
  };
  const dockView: MainView | null =
    view === "home" ||
    view === "capture" ||
    view === "saved" ||
    view === "taste"
      ? view
      : null;

  return (
    <div className="motif-shell">
      <div className="motif-frame">
        <main className="motif-main">
          {(errorMsg ||
            (view === "capture" &&
              ((!integrationBannerDismissed &&
                integrationWarnings.length > 0) ||
                gpsWarning))) && (
            <div
              style={{
                position: "absolute",
                top: 76,
                left: 16,
                right: 16,
                zIndex: 50,
                display: "flex",
                flexDirection: "column",
                gap: 8,
              }}
            >
              {errorMsg && (
                <div style={bannerStyle}>
                  <span>{errorMsg}</span>
                  <button
                    onClick={() => setErrorMsg(null)}
                    aria-label="Dismiss error"
                    style={{ fontWeight: 700, padding: "0 4px" }}
                  >
                    ×
                  </button>
                </div>
              )}
              {view === "capture" &&
                !integrationBannerDismissed &&
                integrationWarnings.length > 0 && (
                  <div style={bannerStyle}>
                    <div>
                      {integrationWarnings.map((warning) => (
                        <div key={warning}>{warning}</div>
                      ))}
                    </div>
                    <button
                      onClick={() => setIntegrationBannerDismissed(true)}
                      aria-label="Dismiss integration notice"
                      style={{ fontWeight: 700, padding: "0 4px" }}
                    >
                      ×
                    </button>
                  </div>
                )}
              {view === "capture" && gpsWarning && (
                <div style={bannerStyle}>{gpsWarning}</div>
              )}
            </div>
          )}

          {view === "home" && (
            <HomeScreen
              city={activeCity}
              maxDistanceKm={profile?.maxDistanceKm ?? 15}
              gpsState={gpsState}
              userCoords={userCoords}
              savedItems={savedItems}
              recommendation={homeRecommendation}
              capture={homeVisibleData?.capture}
              discoveries={homeVisibleData?.items ?? []}
              loading={
                !profileReady ||
                homeLoading ||
                Boolean(pendingHomeRecommendation)
              }
              dataLoading={
                !profileReady ||
                (homeRecommendation
                  ? homeVisibleData === null ||
                    Boolean(pendingHomeRecommendation)
                  : homeLoading || Boolean(pendingHomeRecommendation))
              }
              error={homeError}
              activeChip={activeHomeChip}
              onRequestGps={requestGps}
              onOpenTaste={() => navigateTo("taste")}
              onOpenDiscovery={openHomeDiscovery}
              onOpenSavedItem={openSavedItemFromHome}
              onOpenBlend={openBlend}
              onSaveVideoLink={() => setShowSaveLinkSheet(true)}
              onSteer={handleHomeSteer}
              onFocusChange={onHomeFocusChange}
              advanceSuggestionRef={nextSuggestionRef}
            />
          )}

          {view === "capture" && (
            <CaptureScreen
              city={activeCity}
              gpsState={gpsState}
              installHint={
                isStandalone
                  ? null
                  : installPromptEvent
                    ? "prompt"
                    : showIosInstallHint
                      ? "ios"
                      : null
              }
              onRequestGps={requestGps}
              onBackHome={() => navigateTo("home")}
              onInstall={handleInstall}
              onDismissInstallHint={dismissInstallHint}
              onError={(msg) => setErrorMsg(msg)}
              onCapture={handleCapture}
              onAddFromLink={addSavedFromLink}
              onLinkSaved={handleLinkSaved}
              shutterRef={captureShutterRef}
            />
          )}

          {view === "processing" && pendingPreview && (
            <ProcessingScreen
              previewDataUrl={pendingPreview.previewDataUrl}
              mode={pendingPreview.mode}
              city={activeCity}
            />
          )}

          {view === "discovery" && !discoveryData?.capture && (
            pendingPreview ? (
              <ProcessingScreen
                previewDataUrl={pendingPreview.previewDataUrl}
                mode={pendingPreview.mode}
                city={activeCity}
              />
            ) : (
              <div
                role="status"
                style={{
                  flex: 1,
                  width: "100%",
                  height: "100%",
                  background: "#0E0D0C",
                  color: "rgba(247,243,236,0.56)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  fontSize: 13,
                }}
              >
                Loading saved places…
              </div>
            )
          )}

          {view === "discovery" && discoveryData?.capture && (
            <DiscoveryScreen
              capture={discoveryData.capture}
              items={discoveryData.items}
              savedDiscoveryIds={savedDiscoveryIds}
              savedPlatformUrls={savedPlatformUrls}
              city={activeCity}
              onBackToCamera={() => navigateTo(discoveryReturnView.current)}
              onAction={async (discoveryId, action) => {
                try {
                  await recordDiscoveryAction({ deviceId, discoveryId, action });
                } catch (err) {
                  const message = friendlyError(err);
                  setErrorMsg(message);
                  throw new Error(message);
                }
              }}
              onSaveUnidentified={async () => {
                try {
                  await saveUnidentified({
                    deviceId,
                    captureId: discoveryData.capture!._id,
                    title: discoveryData.capture!.moodHeadline,
                    subtitle: discoveryData.capture!.moodDescription,
                    thumbnailUrl: discoveryData.capture!.previewDataUrl,
                    previewDataUrl: pendingPreview?.previewDataUrl,
                    moodTags: discoveryData.capture!.moodTags,
                    palette: discoveryData.capture!.palette,
                  });
                } catch (err) {
                  const message = friendlyError(err);
                  setErrorMsg(message);
                  throw new Error(message);
                }
              }}
              onOpenSaved={() => navigateTo("saved")}
              previewDataUrl={pendingPreview?.previewDataUrl}
              focusDiscoveryId={focusDiscoveryId ?? undefined}
            />
          )}

          {view === "saved" && (
            <SavedScreen
              items={savedItems}
              userCoords={userCoords}
              city={activeCity}
              gpsState={gpsState}
              onBack={() => navigateTo("home")}
              onRequestGps={requestGps}
              onOpen={(item) => {
                if (!item.captureId) return;
                discoveryReturnView.current = "saved";
                setActiveCaptureId(item.captureId);
                setFocusDiscoveryId(item.discoveryId ?? null);
                setPendingPreview(null);
                navigateTo("discovery");
              }}
              onError={(msg) => setErrorMsg(msg)}
              onRemove={async (id) => {
                try {
                  await removeSaved({ id });
                } catch (err) {
                  setErrorMsg(friendlyError(err));
                }
              }}
              onImportScreenshot={(img) => handleCapture(img, "screenshot")}
              onAddFromLink={addSavedFromLink}
              onLinkSaved={highlightSavedItem}
              highlightedSavedId={highlightedSavedId}
            />
          )}

          {view === "taste" && profile && (
            <TasteScreen
              profile={profile}
              integrationStatus={integrationStatus}
              isStandalone={isStandalone}
              shareTargetAvailable={import.meta.env.VITE_DISABLE_SW !== "1"}
              platform={
                isIosDevice()
                  ? "ios"
                  : /Android/i.test(navigator.userAgent)
                    ? "android"
                    : "other"
              }
              onBack={() => navigateTo("home")}
              onUpdate={async (patch) => {
                try {
                  await updatePreferences({ deviceId, ...patch });
                } catch (err) {
                  setErrorMsg(friendlyError(err));
                }
              }}
              onReset={async () => {
                try {
                  await resetTasteGraph({ deviceId });
                } catch (err) {
                  setErrorMsg(friendlyError(err));
                }
              }}
            />
          )}

          {view === "blend" && (
            <BlendScreen
              code={activeBlendCode}
              deviceId={deviceId}
              city={activeCity}
              onClose={closeBlend}
              onCreated={onBlendCreated}
            />
          )}
        </main>
        {showSaveLinkSheet && view === "home" && (
          <div
            role="presentation"
            onClick={() => setShowSaveLinkSheet(false)}
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 120,
              display: "flex",
              alignItems: "flex-end",
              background: "rgba(0,0,0,0.62)",
            }}
          >
            <section
              aria-label="Save a video link"
              onClick={(event) => event.stopPropagation()}
              style={{
                width: "100%",
                padding: "20px 18px calc(var(--safe-bottom) + 18px)",
                borderRadius: "24px 24px 0 0",
                background: "#181613",
                borderTop: "1px solid rgba(247,243,236,0.14)",
                boxShadow: "0 -18px 55px rgba(0,0,0,0.32)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  marginBottom: 14,
                  color: "#F7F3EC",
                }}
              >
                <h2 className="font-serif" style={{ margin: 0, fontSize: 24 }}>
                  Save a video link
                </h2>
                <button
                  onClick={() => setShowSaveLinkSheet(false)}
                  aria-label="Close"
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 999,
                    display: "grid",
                    placeItems: "center",
                    color: "#F7F3EC",
                    background: "rgba(247,243,236,0.1)",
                  }}
                >
                  <X size={17} />
                </button>
              </div>
              <AddFromLinkForm
                onAdd={addSavedFromLink}
                onSaved={handleLinkSaved}
                tone="dark"
              />
            </section>
          </div>
        )}
        {dockView && (
          <BottomDock
            active={dockView}
            onNavigate={navigateTo}
            onShutter={handleDockShutter}
          />
        )}
        <HomeVoiceAssistant
          visible={view === "home"}
          city={activeCity}
          tasteSummary={voiceTasteSummary}
          currentPlace={voiceCurrentPlace}
          getSignedUrl={requestVoiceSignedUrl}
          onUpdateSuggestions={handleVoiceUpdateSuggestions}
          onNextSuggestion={handleVoiceNextSuggestion}
          onSaveCurrent={handleVoiceSaveCurrent}
          onOpenDirections={handleVoiceOpenDirections}
        />
      </div>
    </div>
  );
}
export default App;
