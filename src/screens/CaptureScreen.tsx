import React, { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  Camera,
  Image as ImageIcon,
  MapPin,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import {
  captureVideoFrame,
  compressImageFromBlob,
  type PreparedImage,
} from "../lib/image";
import { getGpsStatusMessage, type GpsState } from "../lib/device";
import { tap } from "../lib/haptics";

interface CaptureScreenProps {
  city: string;
  gpsState: GpsState;
  onRequestGps: () => void;
  onError: (msg: string) => void;
  savedCount: number;
  latestSavedThumb?: string;
  installHint: "prompt" | "ios" | null;
  onInstall: () => void;
  onDismissInstallHint: () => void;
  onCapture: (img: PreparedImage, mode: "shutter" | "screenshot") => void;
  onOpenSaved: () => void;
  onOpenTaste: () => void;
}

const IMAGE_READ_ERROR =
  "Couldn't read that image. HEIC/RAW files aren't supported in this browser — try JPG, PNG or WebP.";
const SOCIAL_LINK_ERROR =
  "Links can't be resolved yet — paste or upload a screenshot of the post instead.";

export function CaptureScreen({
  city,
  gpsState,
  onRequestGps,
  onError,
  savedCount,
  latestSavedThumb,
  installHint,
  onInstall,
  onDismissInstallHint,
  onCapture,
  onOpenSaved,
  onOpenTaste,
}: CaptureScreenProps) {
  const isCoarsePointer =
    typeof window !== "undefined" &&
    window.matchMedia("(pointer: coarse)").matches;
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const screenshotInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraState, setCameraState] = useState<
    "initializing" | "ready" | "denied" | "unavailable"
  >("initializing");
  const [facingMode, setFacingMode] = useState<"environment" | "user">("environment");
  const [flashPulse, setFlashPulse] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    let active = true;
    async function startCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraState("unavailable");
        return;
      }
      setCameraState("initializing");
      try {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1440 },
            height: { ideal: 1920 },
          },
          audio: false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
        setCameraState("ready");
      } catch (err) {
        if (!active) return;
        const name = err instanceof Error ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setCameraState("denied");
        } else {
          setCameraState("unavailable");
        }
      }
    }
    startCamera();
    return () => {
      active = false;
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [facingMode]);

  // Support Ctrl+V pasting a screenshot directly into the viewfinder
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      const clipboard = e.clipboardData;
      if (!clipboard) return;
      const imageItem = Array.from(clipboard.items).find((item) =>
        item.type.startsWith("image/")
      );
      if (imageItem) {
        const blob = imageItem.getAsFile();
        if (!blob) {
          onError(IMAGE_READ_ERROR);
          return;
        }
        e.preventDefault();
        try {
          const prepared = await compressImageFromBlob(blob);
          onCapture(prepared, "screenshot");
        } catch {
          onError(IMAGE_READ_ERROR);
        }
        return;
      }
      const text = clipboard.getData("text/plain");
      if (/\b(?:instagram\.com|tiktok\.com|youtube\.com|youtu\.be)(?:[/:?#]|$)/i.test(text)) {
        e.preventDefault();
        onError(SOCIAL_LINK_ERROR);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [onCapture, onError]);

  const handleShutter = () => {
    tap();
    if (cameraState !== "ready" || !videoRef.current) {
      galleryInputRef.current?.click();
      return;
    }
    setFlashPulse(true);
    setTimeout(() => setFlashPulse(false), 180);
    try {
      const prepared = captureVideoFrame(videoRef.current);
      onCapture(prepared, "shutter");
    } catch {
      onError(IMAGE_READ_ERROR);
    }
  };

  const handleFileSelected = async (
    e: React.ChangeEvent<HTMLInputElement>,
    mode: "shutter" | "screenshot"
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      onError(IMAGE_READ_ERROR);
      return;
    }
    try {
      const prepared = await compressImageFromBlob(file);
      onCapture(prepared, mode);
    } catch {
      onError(IMAGE_READ_ERROR);
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      onError(IMAGE_READ_ERROR);
      return;
    }
    try {
      const prepared = await compressImageFromBlob(file);
      onCapture(prepared, "screenshot");
    } catch {
      onError(IMAGE_READ_ERROR);
    }
  };

  return (
    <div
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
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={handleDrop}
    >
      {/* Live Camera Viewfinder */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          opacity: cameraState === "ready" ? 1 : 0,
          transition: "opacity 0.5s ease",
        }}
      />

      {/* Editorial Atmospheric Canvas when camera is unavailable or denied */}
      {cameraState !== "ready" && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background:
              "radial-gradient(circle at 30% 25%, #2B241E 0%, #141210 55%, #0B0A09 100%)",
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            padding: "32px",
            textAlign: "center",
          }}
        >
          <div
            style={{
              width: 64,
              height: 64,
              borderRadius: "999px",
              border: "1px solid rgba(247, 243, 236, 0.16)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 20,
              color: "#C96A4B",
            }}
          >
            <Camera size={26} strokeWidth={1.5} />
          </div>
          <h2
            className="font-serif"
            style={{
              fontSize: 34,
              lineHeight: 1.08,
              margin: "0 0 10px",
              color: "#F7F3EC",
            }}
          >
            {cameraState === "denied"
              ? "Camera access paused"
              : "Show motif a feeling"}
          </h2>
          <p
            style={{
              fontSize: 14,
              lineHeight: 1.55,
              color: "rgba(247, 243, 236, 0.65)",
              maxWidth: 280,
              margin: "0 0 24px",
            }}
          >
            {cameraState === "denied"
              ? "Enable camera permissions to shoot live moods, or drop any photo or screenshot below."
              : isCoarsePointer
                ? "Upload a photo of lighting, a dish, or a screenshot of an Instagram/TikTok post."
                : "Upload a photo of lighting, a dish, or a saved Instagram/TikTok screenshot—or press Ctrl+V to paste."}
          </p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap", justifyContent: "center" }}>
            <button
              onClick={() => galleryInputRef.current?.click()}
              style={{
                padding: "12px 20px",
                borderRadius: 999,
                background: "#F7F3EC",
                color: "#141210",
                fontSize: 13,
                fontWeight: 600,
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <ImageIcon size={15} />
              Upload photo
            </button>
            <button
              onClick={() => screenshotInputRef.current?.click()}
              className="glass-pill"
              style={{
                padding: "12px 20px",
                borderRadius: 999,
                color: "#F7F3EC",
                fontSize: 13,
                fontWeight: 500,
                display: "inline-flex",
                alignItems: "center",
                gap: 8,
              }}
            >
              <Sparkles size={15} />
              Import screenshot
            </button>
          </div>
        </div>
      )}

      {/* Subtle viewfinder corner framing (Halide-inspired precision) */}
      <div
        style={{
          position: "absolute",
          inset: "88px 20px 160px",
          pointerEvents: "none",
          opacity: cameraState === "ready" ? 0.55 : 0.2,
        }}
      >
        <div
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: 18,
            height: 18,
            borderTop: "1.5px solid rgba(247,243,236,0.7)",
            borderLeft: "1.5px solid rgba(247,243,236,0.7)",
          }}
        />
        <div
          style={{
            position: "absolute",
            top: 0,
            right: 0,
            width: 18,
            height: 18,
            borderTop: "1.5px solid rgba(247,243,236,0.7)",
            borderRight: "1.5px solid rgba(247,243,236,0.7)",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: 0,
            left: 0,
            width: 18,
            height: 18,
            borderBottom: "1.5px solid rgba(247,243,236,0.7)",
            borderLeft: "1.5px solid rgba(247,243,236,0.7)",
          }}
        />
        <div
          style={{
            position: "absolute",
            bottom: 0,
            right: 0,
            width: 18,
            height: 18,
            borderBottom: "1.5px solid rgba(247,243,236,0.7)",
            borderRight: "1.5px solid rgba(247,243,236,0.7)",
          }}
        />
      </div>

      {/* Shutter flash feedback */}
      {flashPulse && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: "#F7F3EC",
            opacity: 0.75,
            pointerEvents: "none",
            zIndex: 30,
          }}
        />
      )}

      {/* Drag-and-drop overlay */}
      {isDragging && (
        <div
          style={{
            position: "absolute",
            inset: 14,
            borderRadius: 24,
            border: "1.5px dashed #C96A4B",
            background: "rgba(14,13,12,0.82)",
            backdropFilter: "blur(12px)",
            zIndex: 40,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
          }}
        >
          <Sparkles size={28} color="#C96A4B" />
          <p className="font-serif" style={{ fontSize: 28, margin: 0 }}>
            Drop to find the place
          </p>
        </div>
      )}

      {/* Top Gradient Scrim + Minimal Header */}
      <header
        style={{
          position: "relative",
          zIndex: 10,
          padding: "calc(var(--safe-top) + 18px) 20px 16px",
          background:
            "linear-gradient(to bottom, rgba(14,13,12,0.72) 0%, rgba(14,13,12,0) 100%)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span
            className="font-serif"
            style={{ fontSize: 28, letterSpacing: "0.01em", color: "#F7F3EC" }}
          >
            motif
          </span>
          <button
            onClick={onRequestGps}
            disabled={gpsState === "requesting"}
            className="glass-pill"
            title={getGpsStatusMessage(gpsState, city)}
            style={{
              padding: "5px 11px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 500,
              color: "rgba(247,243,236,0.9)",
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
            }}
          >
            <MapPin
              size={12}
              color={
                gpsState === "on"
                  ? "#7F9480"
                  : gpsState === "requesting"
                    ? "#E8D7C3"
                    : "#C96A4B"
              }
            />
            {gpsState === "requesting" ? "Locating…" : city}
          </button>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {cameraState === "ready" && (
            <button
              onClick={() =>
                setFacingMode((m) => (m === "environment" ? "user" : "environment"))
              }
              className="glass-pill"
              aria-label="Switch camera"
              style={{
                width: 38,
                height: 38,
                borderRadius: 999,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <RefreshCw size={16} />
            </button>
          )}
          <button
            onClick={onOpenTaste}
            className="glass-pill"
            aria-label="Taste profile"
            style={{
              width: 38,
              height: 38,
              borderRadius: 999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <SlidersHorizontal size={16} />
          </button>
        </div>
      </header>

      {/* Bottom Gradient Scrim + Tactile Capture Dock */}
      <footer
        style={{
          position: "relative",
          zIndex: 10,
          padding: "24px 24px calc(var(--safe-bottom) + 26px)",
          background:
            "linear-gradient(to top, rgba(14,13,12,0.88) 0%, rgba(14,13,12,0.4) 65%, rgba(14,13,12,0) 100%)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 18,
        }}
      >
        {/* Subtle editorial cue */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            fontSize: 12,
            letterSpacing: "0.04em",
            textTransform: "uppercase",
            color: "rgba(247,243,236,0.72)",
          }}
        >
          <span>Find the feeling. Find the place.</span>
        </div>
        <p
          style={{
            margin: "-12px 8px 0",
            maxWidth: 280,
            fontSize: 10.5,
            lineHeight: 1.4,
            textAlign: "center",
            color: "rgba(247,243,236,0.48)",
            letterSpacing: 0,
            textTransform: "none",
          }}
        >
          Photos go to Gemini + Oriane for matching and aren&apos;t kept unless you save them.
        </p>

        {installHint && (
          <div
            className="glass-pill"
            style={{
              maxWidth: 340,
              padding: "8px 11px",
              borderRadius: 999,
              display: "flex",
              alignItems: "center",
              gap: 9,
              color: "rgba(247,243,236,0.78)",
              fontSize: 11,
              lineHeight: 1.3,
            }}
          >
            <Sparkles size={13} color="#C96A4B" style={{ flexShrink: 0 }} />
            {installHint === "prompt" ? (
              <button
                onClick={onInstall}
                style={{ flex: 1, textAlign: "left", fontSize: 11 }}
              >
                Install motif
              </button>
            ) : (
              <span style={{ flex: 1 }}>
                Add motif to your Home Screen: tap Share, then Add to Home Screen.
              </span>
            )}
            <button
              onClick={onDismissInstallHint}
              aria-label="Dismiss install hint"
              style={{ padding: "0 2px", fontSize: 15, lineHeight: 1 }}
            >
              ×
            </button>
          </div>
        )}

        {/* Main 3-control dock: Gallery/Screenshot | Shutter | Saved */}
        <div
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "0 10px",
          }}
        >
          {/* Left: Screenshot / Gallery upload */}
          <button
            onClick={() => screenshotInputRef.current?.click()}
            className="glass-pill"
            aria-label="Import screenshot or photo"
            style={{
              width: 52,
              height: 52,
              borderRadius: 16,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 2,
            }}
          >
            <ImageIcon size={20} strokeWidth={1.7} />
          </button>

          {/* Center: Tactile Shutter */}
          <button
            onClick={handleShutter}
            aria-label="Capture mood"
            style={{
              width: 78,
              height: 78,
              borderRadius: "999px",
              border: "2.5px solid rgba(247,243,236,0.92)",
              padding: 5,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "transform 0.15s ease",
            }}
          >
            <span
              style={{
                width: "100%",
                height: "100%",
                borderRadius: "999px",
                background:
                  cameraState === "ready"
                    ? "#F7F3EC"
                    : "linear-gradient(135deg, #F7F3EC 0%, #E6D8C8 100%)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                boxShadow: "0 4px 20px rgba(201,106,75,0.28)",
              }}
            >
              {cameraState !== "ready" && (
                <Camera size={24} color="#141210" strokeWidth={1.8} />
              )}
            </span>
          </button>

          {/* Right: Saved Inspirations stack */}
          <button
            onClick={onOpenSaved}
            className="glass-pill"
            aria-label="Saved inspirations"
            style={{
              position: "relative",
              width: 52,
              height: 52,
              borderRadius: 16,
              overflow: "hidden",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {latestSavedThumb ? (
              <img
                src={latestSavedThumb}
                alt="Saved"
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
              />
            ) : (
              <Bookmark size={20} strokeWidth={1.7} />
            )}
            {savedCount > 0 && (
              <span
                style={{
                  position: "absolute",
                  top: 4,
                  right: 4,
                  minWidth: 18,
                  height: 18,
                  padding: "0 5px",
                  borderRadius: 999,
                  background: "#C96A4B",
                  color: "#F7F3EC",
                  fontSize: 10,
                  fontWeight: 700,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {savedCount}
              </span>
            )}
          </button>
        </div>

        {/* Hidden file inputs */}
        <input
          ref={galleryInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => handleFileSelected(e, "shutter")}
        />
        <input
          ref={screenshotInputRef}
          type="file"
          accept="image/*"
          style={{ display: "none" }}
          onChange={(e) => handleFileSelected(e, "screenshot")}
        />
      </footer>
    </div>
  );
}
