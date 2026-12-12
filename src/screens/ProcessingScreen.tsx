import { useEffect, useState } from "react";

interface ProcessingScreenProps {
  previewDataUrl: string;
  mode: "shutter" | "screenshot";
  city: string;
}

const STEPS_SHUTTER = [
  "Reading light, texture & atmosphere…",
  "Searching real creator videos on Oriane…",
  "Matching against your taste graph…",
];

const STEPS_SCREENSHOT = [
  "Inspecting your saved screenshot…",
  "Matching the scene across Oriane video index…",
  "Locating the venue & creator insights…",
];

export function ProcessingScreen({
  previewDataUrl,
  mode,
  city,
}: ProcessingScreenProps) {
  const [stepIdx, setStepIdx] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const steps = mode === "screenshot" ? STEPS_SCREENSHOT : STEPS_SHUTTER;

  useEffect(() => {
    const id = setInterval(() => {
      setStepIdx((i) => Math.min(i + 1, steps.length - 1));
    }, 1700);
    return () => clearInterval(id);
  }, [steps.length]);

  useEffect(() => {
    const id = setInterval(() => setElapsedSeconds((seconds) => seconds + 1), 1000);
    return () => clearInterval(id);
  }, []);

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
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {/* Captured frame filling canvas with warm cinematic blur */}
      <img
        src={previewDataUrl}
        alt="Captured mood"
        className="animate-ken-burns"
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          objectFit: "cover",
          filter: "blur(18px) brightness(0.42) saturate(1.15)",
          transform: "scale(1.08)",
        }}
      />

      {/* Centered framed preview */}
      <div
        className="animate-fade-up"
        style={{
          position: "relative",
          zIndex: 10,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          padding: "0 28px",
          textAlign: "center",
        }}
      >
        <div
          style={{
            width: 170,
            height: 226,
            borderRadius: 22,
            overflow: "hidden",
            border: "1px solid rgba(247, 243, 236, 0.22)",
            boxShadow: "0 24px 60px rgba(0,0,0,0.55)",
            marginBottom: 28,
          }}
        >
          <img
            src={previewDataUrl}
            alt="Your capture"
            style={{ width: "100%", height: "100%", objectFit: "cover" }}
          />
        </div>

        {/* 3 warm breathing palette dots */}
        <div style={{ display: "flex", gap: 10, marginBottom: 18 }}>
          {["#C96A4B", "#E8D7C3", "#7F9480"].map((color, idx) => (
            <span
              key={color}
              style={{
                width: 8,
                height: 8,
                borderRadius: "999px",
                background: color,
                animation: `pulseSoft 1.5s ease-in-out ${idx * 0.25}s infinite`,
              }}
            />
          ))}
        </div>

        <h2
          className="font-serif"
          style={{
            fontSize: 32,
            lineHeight: 1.1,
            margin: "0 0 8px",
            color: "#F7F3EC",
          }}
        >
          Translating to {city}
        </h2>
        <p
          style={{
            fontSize: 13.5,
            color: "rgba(247, 243, 236, 0.72)",
            margin: 0,
            minHeight: 20,
          }}
        >
          {steps[stepIdx]}
        </p>
        <p
          style={{
            fontSize: 11,
            color: "rgba(247, 243, 236, 0.48)",
            margin: "8px 0 0",
          }}
        >
          {elapsedSeconds}s · usually 20–40s
        </p>
      </div>
    </div>
  );
}
