import { ArrowLeft, CheckCircle2, RotateCcw } from "lucide-react";

const CITIES = [
  { city: "Dubai", countryCode: "AE" },
  { city: "Abu Dhabi", countryCode: "AE" },
  { city: "London", countryCode: "GB" },
  { city: "Paris", countryCode: "FR" },
  { city: "Tokyo", countryCode: "JP" },
  { city: "New York", countryCode: "US" },
];

const COMPANIONS = ["solo", "friends", "date", "family"];

export interface TasteProfileData {
  city: string;
  countryCode: string;
  maxBudgetAed: number;
  maxDistanceKm: number;
  adventurousness: number;
  companionContext: string;
  moodWeights: Record<string, number>;
  lightingWeights: Record<string, number>;
  totalCaptures: number;
  totalAccepted: number;
  totalRejected: number;
  totalSaved: number;
}

interface TasteScreenProps {
  profile: TasteProfileData;
  integrationStatus?: {
    backendReachable: boolean;
    geminiConfigured: boolean;
    orianeConfigured: boolean;
    orianeConnected: boolean;
    orianeError?: string;
  } | null;
  isStandalone: boolean;
  shareTargetAvailable: boolean;
  platform: "android" | "ios" | "other";
  onBack: () => void;
  onUpdate: (patch: {
    city?: string;
    countryCode?: string;
    maxBudgetAed?: number;
    maxDistanceKm?: number;
    adventurousness?: number;
    companionContext?: string;
  }) => Promise<void>;
  onReset: () => Promise<void>;
}

export function TasteScreen({
  profile,
  integrationStatus,
  isStandalone,
  shareTargetAvailable,
  platform,
  onBack,
  onUpdate,
  onReset,
}: TasteScreenProps) {
  const topMoods = Object.entries(profile.moodWeights)
    .filter(([, w]) => w > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8);

  const topLighting = Object.entries(profile.lightingWeights)
    .filter(([, w]) => w > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4);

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
          aria-label="Back to camera"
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
        <h1 className="font-serif" style={{ fontSize: 28, margin: 0, lineHeight: 1 }}>
          Taste Graph
        </h1>
        <button
          onClick={onReset}
          title="Reset learned weights"
          style={{
            width: 38,
            height: 38,
            borderRadius: 999,
            border: "1px solid rgba(24,22,19,0.12)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "rgba(24,22,19,0.62)",
          }}
        >
          <RotateCcw size={15} />
        </button>
      </header>

      <div
        className="no-scrollbar"
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "20px 20px 40px",
          display: "flex",
          flexDirection: "column",
          gap: 24,
        }}
      >
        {/* Learned summary */}
        <section>
          <p
            style={{
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "rgba(24,22,19,0.5)",
              margin: "0 0 10px",
            }}
          >
            What motif has learned
          </p>
          <div
            style={{
              padding: 16,
              borderRadius: 20,
              background: "#ECE5DA",
              border: "1px solid rgba(24,22,19,0.08)",
              display: "flex",
              flexDirection: "column",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
              <span>Captures: <strong>{profile.totalCaptures}</strong></span>
              <span>Saved: <strong>{profile.totalSaved}</strong></span>
              <span>Visited: <strong>{profile.totalAccepted}</strong></span>
            </div>

            {topMoods.length > 0 ? (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {topMoods.map(([tag, weight]) => (
                  <span
                    key={tag}
                    style={{
                      padding: "6px 11px",
                      borderRadius: 999,
                      background: "#181613",
                      color: "#F6F2EB",
                      fontSize: 12,
                    }}
                  >
                    {tag} · +{weight.toFixed(1)}
                  </span>
                ))}
              </div>
            ) : (
              <p style={{ margin: 0, fontSize: 13, color: "rgba(24,22,19,0.62)" }}>
                Capture a mood or swipe on a recommendation—your taste graph updates automatically without forms.
              </p>
            )}

            {topLighting.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {topLighting.map(([light]) => (
                  <span
                    key={light}
                    style={{
                      padding: "4px 10px",
                      borderRadius: 999,
                      border: "1px solid rgba(24,22,19,0.16)",
                      fontSize: 11.5,
                      color: "rgba(24,22,19,0.74)",
                    }}
                  >
                    {light}
                  </span>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* City selector */}
        <section>
          <p
            style={{
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "rgba(24,22,19,0.5)",
              margin: "0 0 10px",
            }}
          >
            Active city
          </p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            {CITIES.map((c) => {
              const active = profile.city === c.city;
              return (
                <button
                  key={c.city}
                  onClick={() => onUpdate({ city: c.city, countryCode: c.countryCode })}
                  style={{
                    padding: "9px 15px",
                    borderRadius: 999,
                    background: active ? "#181613" : "#ECE5DA",
                    color: active ? "#F6F2EB" : "#181613",
                    fontSize: 13,
                    fontWeight: 500,
                    border: "1px solid rgba(24,22,19,0.08)",
                  }}
                >
                  {c.city}
                </button>
              );
            })}
          </div>
        </section>

        {/* Companion Context */}
        <section>
          <p
            style={{
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: "0.08em",
              textTransform: "uppercase",
              color: "rgba(24,22,19,0.5)",
              margin: "0 0 10px",
            }}
          >
            Who you're with
          </p>
          <div style={{ display: "flex", gap: 8 }}>
            {COMPANIONS.map((c) => {
              const active = profile.companionContext === c;
              return (
                <button
                  key={c}
                  onClick={() => onUpdate({ companionContext: c })}
                  style={{
                    flex: 1,
                    padding: "9px 0",
                    borderRadius: 999,
                    background: active ? "#C96A4B" : "#ECE5DA",
                    color: active ? "#F6F2EB" : "#181613",
                    fontSize: 12.5,
                    fontWeight: 600,
                    textTransform: "capitalize",
                  }}
                >
                  {c}
                </button>
              );
            })}
          </div>
        </section>

        {/* Sliders: Budget, Distance, Adventurousness */}
        <section style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
              <span>Comfort budget</span>
              <strong>AED {profile.maxBudgetAed}</strong>
            </div>
            <input
              type="range"
              min={50}
              max={600}
              step={25}
              value={profile.maxBudgetAed}
              onChange={(e) => onUpdate({ maxBudgetAed: Number(e.target.value) })}
              style={{ accentColor: "#C96A4B" }}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
              <span>Max distance</span>
              <strong>{profile.maxDistanceKm} km</strong>
            </div>
            <input
              type="range"
              min={3}
              max={35}
              step={1}
              value={profile.maxDistanceKm}
              onChange={(e) => onUpdate({ maxDistanceKm: Number(e.target.value) })}
              style={{ accentColor: "#C96A4B" }}
            />
          </label>

          <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13 }}>
              <span>Adventurousness</span>
              <strong>{Math.round(profile.adventurousness * 100)}%</strong>
            </div>
            <input
              type="range"
              min={0.1}
              max={0.95}
              step={0.05}
              value={profile.adventurousness}
              onChange={(e) => onUpdate({ adventurousness: Number(e.target.value) })}
              style={{ accentColor: "#C96A4B" }}
            />
          </label>
        </section>

        {/* Live Integrations Status */}
        <section
          style={{
            padding: 14,
            borderRadius: 16,
            border: "1px solid rgba(24,22,19,0.1)",
            fontSize: 12.5,
            display: "flex",
            flexDirection: "column",
            gap: 8,
            color: "rgba(24,22,19,0.72)",
          }}
        >
          <div style={{ fontWeight: 600, color: "#181613" }}>Live stack status</div>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <CheckCircle2
              size={14}
              color={
                !integrationStatus
                  ? "rgba(24,22,19,0.35)"
                  : integrationStatus.backendReachable
                    ? "#667A67"
                    : "#C96A4B"
              }
            />
            <span>
              {!integrationStatus
                ? "Checking Convex connection…"
                : integrationStatus.backendReachable
                  ? "Convex persistent Taste Graph connected"
                  : "motif backend is unreachable"}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <CheckCircle2
              size={14}
              color={
                !integrationStatus
                  ? "rgba(24,22,19,0.35)"
                  : integrationStatus.backendReachable &&
                      integrationStatus.orianeConnected
                    ? "#667A67"
                    : "#C96A4B"
              }
            />
            <span>
              Oriane Visual Video Search:{" "}
              {!integrationStatus
                ? "Checking…"
                : !integrationStatus.backendReachable
                  ? "Backend unreachable"
                  : integrationStatus.orianeConnected
                    ? "Connected"
                    : integrationStatus.orianeError ||
                      (integrationStatus.orianeConfigured
                        ? "Unavailable"
                        : "Not configured")}
            </span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
            <CheckCircle2
              size={14}
              color={
                !integrationStatus
                  ? "rgba(24,22,19,0.35)"
                  : integrationStatus.backendReachable &&
                      integrationStatus.geminiConfigured
                    ? "#667A67"
                    : "#C96A4B"
              }
            />
            <span>
              Atmosphere Vision Engine:{" "}
              {!integrationStatus
                ? "Checking…"
                : !integrationStatus.backendReachable
                  ? "Backend unreachable"
                  : integrationStatus.geminiConfigured
                    ? "Ready"
                    : "Not configured"}
            </span>
          </div>
          <p
            style={{
              margin: "2px 0 0",
              fontSize: 10.5,
              lineHeight: 1.4,
              color: "rgba(24,22,19,0.52)",
            }}
          >
            Photos go to Gemini + Oriane for matching and aren&apos;t kept unless you save them.
          </p>
        </section>

        <section
          style={{
            padding: 14,
            borderRadius: 16,
            border: "1px solid rgba(24,22,19,0.1)",
            fontSize: 12.5,
            display: "flex",
            flexDirection: "column",
            gap: 9,
            color: "rgba(24,22,19,0.72)",
          }}
        >
          <div style={{ fontWeight: 600, color: "#181613" }}>On this device</div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <span>Installed (standalone)</span>
            <strong>{isStandalone ? "Yes" : "No"}</strong>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
            <span>Share-to-motif</span>
            <strong style={{ textAlign: "right" }}>
              {!shareTargetAvailable
                ? "Not available on this hosting"
                : platform === "ios"
                ? "Not supported on iPhone"
                : platform === "android"
                  ? isStandalone
                    ? "Available"
                    : "Install motif first"
                  : "Android installed only"}
            </strong>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
            <strong>Background nearby alerts</strong>
            <span>
              Not available on the web — motif checks nearby saved places when you open it.
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
