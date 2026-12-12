import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  Camera,
  Image as ImageIcon,
  MapPin,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import {
  captureVideoFrame,
  compressImageFromBlob,
  type PreparedImage,
} from "../lib/image";
import { getGpsStatusMessage, type GpsState } from "../lib/device";
import { tap } from "../lib/haptics";
import { extractFirstLink } from "../lib/socialLink";
import type { AddFromLinkResult } from "./AddFromLinkForm";
import type { Id } from "../../convex/_generated/dataModel";

interface CaptureScreenProps {
  city: string;
  gpsState: GpsState;
  onRequestGps: () => void;
  onBackHome: () => void;
  onError: (msg: string) => void;
  installHint: "prompt" | "ios" | null;
  onInstall: () => void;
  onDismissInstallHint: () => void;
  onCapture: (img: PreparedImage, mode: "shutter" | "screenshot") => void;
  onAddFromLink: (url: string) => Promise<AddFromLinkResult>;
  onLinkSaved: (savedId: Id<"savedInspirations">) => void;
  shutterRef: React.MutableRefObject<(() => void) | null>;
}

const IMAGE_READ_ERROR =
  "Couldn't read that image. HEIC/RAW files aren't supported in this browser — try JPG, PNG or WebP.";

export function CaptureScreen({
  city,
  gpsState,
  onRequestGps,
  onBackHome,
  onError,
  installHint,
  onInstall,
  onDismissInstallHint,
  onCapture,
  onAddFromLink,
  onLinkSaved,
  shutterRef,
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

  const handleLink = useCallback(
    async (url: string) => {
      try {
        const result = await onAddFromLink(url);
        if (result.ok) onLinkSaved(result.savedId);
        else onError(result.reason);
      } catch {
        onError("Couldn't save this link. Try again.");
      }
    },
    [onAddFromLink, onError, onLinkSaved]
  );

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

  // Accept pasted screenshots and supported social links in the viewfinder.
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
      const link = extractFirstLink(clipboard.getData("text/plain"));
      if (link) {
        e.preventDefault();
        void handleLink(link);
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [handleLink, onCapture, onError]);

  const handleShutter = useCallback(() => {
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
  }, [cameraState, onCapture, onError]);

  useEffect(() => {
    shutterRef.current = handleShutter;
    return () => {
      if (shutterRef.current === handleShutter) shutterRef.current = null;
    };
  }, [handleShutter, shutterRef]);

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
    if (file?.type.startsWith("image/")) {
      try {
        const prepared = await compressImageFromBlob(file);
        onCapture(prepared, "screenshot");
      } catch {
        onError(IMAGE_READ_ERROR);
      }
      return;
    }
    if (file) {
      onError(IMAGE_READ_ERROR);
      return;
    }
    const droppedText =
      e.dataTransfer.getData("text/uri-list") ||
      e.dataTransfer.getData("text/plain");
    const link = extractFirstLink(droppedText);
    if (link) void handleLink(link);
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
              ? "Enable camera permissions to shoot live moods, or drop a photo or paste a video link below."
              : isCoarsePointer
                ? "Upload a photo or screenshot, or paste a supported Instagram, TikTok or YouTube link."
                : "Upload a photo or screenshot—or press Ctrl+V to paste an image or supported video link."}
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
          <button
            onClick={onBackHome}
            className="glass-pill"
            aria-label="Back to Home"
            style={{
              width: 36,
              height: 36,
              borderRadius: 999,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <ArrowLeft size={16} />
          </button>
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
        </div>
      </header>

      {/* Bottom Gradient Scrim + Tactile Capture Dock */}
      <footer
        style={{
          position: "relative",
          zIndex: 10,
          padding: "18px 24px calc(var(--safe-bottom) + 16px)",
          background:
            "linear-gradient(to top, rgba(14,13,12,0.88) 0%, rgba(14,13,12,0.4) 65%, rgba(14,13,12,0) 100%)",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 14,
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
          margin: "-8px 8px 0",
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

        <div
          style={{
            width: "100%",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 10,
          }}
        >
          <button
            onClick={() => galleryInputRef.current?.click()}
            className="glass-pill"
            style={{
              padding: "10px 14px",
              borderRadius: 999,
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              fontSize: 12,
            }}
          >
            <ImageIcon size={15} strokeWidth={1.7} />
            Upload photo
          </button>
          <button
            onClick={() => screenshotInputRef.current?.click()}
            className="glass-pill"
            style={{
              padding: "10px 14px",
              borderRadius: 999,
              display: "inline-flex",
              alignItems: "center",
              gap: 7,
              fontSize: 12,
            }}
          >
            <Sparkles size={15} />
            Import screenshot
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
