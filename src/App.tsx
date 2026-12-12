import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "./convex_api";
import {
  getGpsStatusMessage,
  getOrCreateDeviceId,
  type GpsState,
} from "./lib/device";
import { friendlyError } from "./lib/errors";
import { compressImageFromBlob, type PreparedImage } from "./lib/image";
import { CaptureScreen } from "./screens/CaptureScreen";
import { ProcessingScreen } from "./screens/ProcessingScreen";
import { DiscoveryScreen } from "./screens/DiscoveryScreen";
import { SavedScreen } from "./screens/SavedScreen";
import { TasteScreen } from "./screens/TasteScreen";
import type { Id } from "../convex/_generated/dataModel";

type View = "capture" | "processing" | "discovery" | "saved" | "taste";
const DISCOVERY_SESSION_KEY = "motif_discovery_session_v1";

interface PersistedDiscoveryState {
  activeCaptureId: Id<"captures">;
  focusDiscoveryId: Id<"discoveries"> | null;
}

function readPersistedDiscovery(): PersistedDiscoveryState | null {
  try {
    const stored = sessionStorage.getItem(DISCOVERY_SESSION_KEY);
    if (!stored) return null;
    const parsed = JSON.parse(stored) as {
      view?: unknown;
      activeCaptureId?: unknown;
      focusDiscoveryId?: unknown;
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
const SOCIAL_LINK_URL =
  /(?:^|[^a-z0-9._-])(?:https?:\/\/)?(?:www\.)?(?:instagram\.com|tiktok\.com|youtube\.com|youtu\.be)(?:[/:?#\s)]|$)/i;
const SOCIAL_LINK_ERROR =
  "Links can't be resolved yet — paste or upload a screenshot of the post instead.";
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

export function App() {
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const processingRef = useRef(false);
  const [initialDiscovery] = useState(readPersistedDiscovery);
  const [view, setView] = useState<View>(() =>
    initialDiscovery ? "discovery" : "capture"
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
  const [installPromptEvent, setInstallPromptEvent] =
    useState<InstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showIosInstallHint, setShowIosInstallHint] = useState(false);
  const [shareRequested, setShareRequested] = useState(false);
  const [sharedRecord, setSharedRecord] = useState<SharedRecord | null>(null);
  const shareReadStarted = useRef(false);
  const shareHandled = useRef(false);

  const navigateTo = useCallback((nextView: View) => {
    if (nextView !== "capture") setErrorMsg(null);
    setView(nextView);
  }, []);

  const profile = useQuery(api.taste.getProfile, { deviceId });
  const savedItems = useQuery(api.saved.listSaved, { deviceId }) ?? [];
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

  const ensureProfile = useMutation(api.taste.ensureProfile);
  const updatePreferences = useMutation(api.taste.updatePreferences);
  const recordDiscoveryAction = useMutation(api.taste.recordDiscoveryAction);
  const resetTasteGraph = useMutation(api.taste.resetTasteGraph);
  const saveUnidentified = useMutation(api.saved.saveUnidentifiedInspiration);
  const removeSaved = useMutation(api.saved.removeSaved);

  const discoverFromImage = useAction(api.discoverActions.discoverFromImage);
  const checkIntegrations = useAction(api.discoverActions.checkIntegrations);

  useEffect(() => {
    try {
      if (view === "discovery" && activeCaptureId) {
        sessionStorage.setItem(
          DISCOVERY_SESSION_KEY,
          JSON.stringify({
            view: "discovery",
            activeCaptureId,
            focusDiscoveryId,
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
      navigateTo("capture");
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

  const handleCapture = useCallback(
    async (img: PreparedImage, mode: "shutter" | "screenshot") => {
      if (view === "processing" || processingRef.current) return;
      processingRef.current = true;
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

      if (
        sharedRecord &&
        SOCIAL_LINK_URL.test(
          `${sharedRecord.title} ${sharedRecord.text} ${sharedRecord.url}`
        )
      ) {
        setErrorMsg(SOCIAL_LINK_ERROR);
      } else {
        setErrorMsg("Nothing to import from that share.");
      }
    })();
  }, [
    deviceId,
    handleCapture,
    profile,
    profileReady,
    shareRequested,
    sharedRecord,
  ]);

  const activeCity = profile?.city ?? "Dubai";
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

  return (
    <div className="motif-shell">
      <main className="motif-frame">
        {(errorMsg ||
          (view === "capture" &&
            ((!integrationBannerDismissed && integrationWarnings.length > 0) ||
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
            onInstall={handleInstall}
            onDismissInstallHint={dismissInstallHint}
            onError={(msg) => setErrorMsg(msg)}
            savedCount={savedItems.length}
            latestSavedThumb={savedItems[0]?.thumbnailUrl}
            onCapture={handleCapture}
            onOpenSaved={() => navigateTo("saved")}
            onOpenTaste={() => navigateTo("taste")}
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
            onBackToCamera={() => navigateTo("capture")}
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
            onBack={() => navigateTo("capture")}
            onRequestGps={requestGps}
            onOpen={(item) => {
              if (!item.captureId) return;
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
            onBack={() => navigateTo("capture")}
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
      </main>
    </div>
  );
}
export default App;
