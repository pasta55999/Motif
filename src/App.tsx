import { useCallback, useEffect, useMemo, useState } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import { api } from "./convex_api";
import { getOrCreateDeviceId } from "./lib/device";
import type { PreparedImage } from "./lib/image";
import { CaptureScreen } from "./screens/CaptureScreen";
import { ProcessingScreen } from "./screens/ProcessingScreen";
import { DiscoveryScreen } from "./screens/DiscoveryScreen";
import { SavedScreen } from "./screens/SavedScreen";
import { TasteScreen } from "./screens/TasteScreen";
import type { Id } from "../convex/_generated/dataModel";

type View = "capture" | "processing" | "discovery" | "saved" | "taste";

export function App() {
  const deviceId = useMemo(() => getOrCreateDeviceId(), []);
  const [view, setView] = useState<View>("capture");
  const [activeCaptureId, setActiveCaptureId] = useState<Id<"captures"> | null>(null);
  const [pendingPreview, setPendingPreview] = useState<{
    previewDataUrl: string;
    mode: "shutter" | "screenshot";
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [userCoords, setUserCoords] = useState<{ lat: number; lon: number } | null>(
    null
  );
  const [integrationStatus, setIntegrationStatus] = useState<{
    geminiConfigured: boolean;
    orianeConfigured: boolean;
    orianeConnected: boolean;
    orianeError?: string;
  } | null>(null);

  const profile = useQuery(api.taste.getProfile, { deviceId });
  const savedItems = useQuery(api.saved.listSaved, { deviceId }) ?? [];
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
    void ensureProfile({ deviceId });
    void checkIntegrations({})
      .then((res) => setIntegrationStatus(res))
      .catch(() => {});
  }, [deviceId, ensureProfile, checkIntegrations]);

  const requestGps = useCallback(() => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
        });
      },
      () => {},
      { enableHighAccuracy: false, timeout: 6000 }
    );
  }, []);

  const handleCapture = useCallback(
    async (img: PreparedImage, mode: "shutter" | "screenshot") => {
      setErrorMsg(null);
      setPendingPreview({ previewDataUrl: img.previewDataUrl, mode });
      setView("processing");

      try {
        const res = await discoverFromImage({
          deviceId,
          mode,
          imageBase64: img.base64,
          mediaType: img.mediaType,
          previewDataUrl: img.previewDataUrl,
          userLatitude: userCoords?.lat,
          userLongitude: userCoords?.lon,
          cityOverride: profile?.city,
          countryCodeOverride: profile?.countryCode,
        });
        setActiveCaptureId(res.captureId);
        setView("discovery");
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Could not complete discovery.";
        setErrorMsg(msg);
        setView("capture");
      }
    },
    [deviceId, discoverFromImage, profile?.city, profile?.countryCode, userCoords]
  );

  const activeCity = profile?.city ?? "Dubai";

  return (
    <div className="motif-shell">
      <main className="motif-frame">
        {/* Global non-intrusive error banner */}
        {errorMsg && (
          <div
            style={{
              position: "absolute",
              top: 76,
              left: 16,
              right: 16,
              zIndex: 50,
              padding: "12px 14px",
              borderRadius: 16,
              background: "rgba(38, 18, 14, 0.94)",
              border: "1px solid rgba(201,106,75,0.5)",
              color: "#F7F3EC",
              fontSize: 12.5,
              display: "flex",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: 10,
            }}
          >
            <span>{errorMsg}</span>
            <button
              onClick={() => setErrorMsg(null)}
              style={{ fontWeight: 700, padding: "0 4px" }}
            >
              ×
            </button>
          </div>
        )}

        {view === "capture" && (
          <CaptureScreen
            city={activeCity}
            hasGps={Boolean(userCoords)}
            onRequestGps={requestGps}
            savedCount={savedItems.length}
            latestSavedThumb={savedItems[0]?.thumbnailUrl}
            onCapture={handleCapture}
            onOpenSaved={() => setView("saved")}
            onOpenTaste={() => setView("taste")}
          />
        )}

        {view === "processing" && pendingPreview && (
          <ProcessingScreen
            previewDataUrl={pendingPreview.previewDataUrl}
            mode={pendingPreview.mode}
            city={activeCity}
          />
        )}

        {view === "discovery" && discoveryData?.capture && (
          <DiscoveryScreen
            capture={discoveryData.capture}
            items={discoveryData.items}
            onBackToCamera={() => setView("capture")}
            onAction={async (discoveryId, action) => {
              await recordDiscoveryAction({ deviceId, discoveryId, action });
            }}
            onSaveUnidentified={async () => {
              await saveUnidentified({
                deviceId,
                captureId: discoveryData.capture!._id,
                title: discoveryData.capture!.moodHeadline,
                subtitle: discoveryData.capture!.moodDescription,
                thumbnailUrl: discoveryData.capture!.previewDataUrl,
                moodTags: discoveryData.capture!.moodTags,
                palette: discoveryData.capture!.palette,
              });
            }}
            onOpenSaved={() => setView("saved")}
          />
        )}

        {view === "saved" && (
          <SavedScreen
            items={savedItems}
            userCoords={userCoords}
            onBack={() => setView("capture")}
            onRemove={async (id) => {
              await removeSaved({ id });
            }}
            onImportScreenshot={(img) => handleCapture(img, "screenshot")}
          />
        )}

        {view === "taste" && profile && (
          <TasteScreen
            profile={profile}
            integrationStatus={integrationStatus}
            onBack={() => setView("capture")}
            onUpdate={async (patch) => {
              await updatePreferences({ deviceId, ...patch });
            }}
            onReset={async () => {
              await resetTasteGraph({ deviceId });
            }}
          />
        )}
      </main>
    </div>
  );
}
export default App;
