import { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioLines,
  LoaderCircle,
  Mic,
  MicOff,
  X,
} from "lucide-react";
import {
  useConversation,
  useConversationClientTool,
} from "@elevenlabs/react";

export interface UpdateSuggestionsArgs {
  query: string;
  moods?: string[];
  budget_aed_max?: number;
  max_distance_km?: number;
  area?: string;
}

type VoiceTools = {
  update_suggestions: (params: Record<string, unknown>) => Promise<string>;
  next_suggestion: () => Promise<string>;
  save_current: () => Promise<string>;
  open_directions: () => Promise<string>;
};

interface HomeVoiceAssistantProps {
  visible: boolean;
  city: string;
  tasteSummary: string;
  currentPlace: string;
  getSignedUrl: () => Promise<
    | { ok: true; signedUrl: string }
    | { ok: false; reason: string }
  >;
  onUpdateSuggestions: (params: UpdateSuggestionsArgs) => Promise<string>;
  onNextSuggestion: () => Promise<string>;
  onSaveCurrent: () => Promise<string>;
  onOpenDirections: () => Promise<string>;
}

declare global {
  interface Window {
    __motifVoiceSend?: (text: string) => void;
  }
}

function isMicrophoneError(message: string): boolean {
  return /microphone|mic|permission|notallowed|not allowed/i.test(message);
}

export function HomeVoiceAssistant({
  visible,
  city,
  tasteSummary,
  currentPlace,
  getSignedUrl,
  onUpdateSuggestions,
  onNextSuggestion,
  onSaveCurrent,
  onOpenDirections,
}: HomeVoiceAssistantProps) {
  const [starting, setStarting] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [latestUserMessage, setLatestUserMessage] = useState("");
  const [latestAgentMessage, setLatestAgentMessage] = useState("");
  const lastContext = useRef("");
  const textMode =
    import.meta.env.DEV &&
    new URLSearchParams(window.location.search).get("voiceText") === "1";

  const onMessage = useCallback(
    (event: { message: string; role: "user" | "agent" }) => {
      if (event.role === "user") setLatestUserMessage(event.message);
      else setLatestAgentMessage(event.message);
    },
    []
  );
  const onError = useCallback((message: string) => {
    setStarting(false);
    setVoiceError(
      isMicrophoneError(message)
        ? "Microphone blocked — allow it in browser settings"
        : "Voice couldn't connect. Try again."
    );
  }, []);
  const onConnect = useCallback(() => {
    setStarting(false);
    setVoiceError(null);
    setPanelOpen(true);
    lastContext.current = "";
  }, []);
  const {
    startSession,
    status,
    isSpeaking,
    isListening,
    endSession,
    sendUserMessage,
    sendContextualUpdate,
  } = useConversation({ onConnect, onError, onMessage });

  useConversationClientTool<VoiceTools>("update_suggestions", (params) =>
    onUpdateSuggestions({
      query: typeof params.query === "string" ? params.query : "",
      moods: Array.isArray(params.moods)
        ? params.moods.filter((mood): mood is string => typeof mood === "string")
        : undefined,
      budget_aed_max:
        typeof params.budget_aed_max === "number"
          ? params.budget_aed_max
          : undefined,
      max_distance_km:
        typeof params.max_distance_km === "number"
          ? params.max_distance_km
          : undefined,
      area: typeof params.area === "string" ? params.area : undefined,
    })
  );
  useConversationClientTool<VoiceTools>("next_suggestion", onNextSuggestion);
  useConversationClientTool<VoiceTools>("save_current", onSaveCurrent);
  useConversationClientTool<VoiceTools>("open_directions", onOpenDirections);

  useEffect(() => {
    if (status !== "connected" || !currentPlace || lastContext.current === currentPlace) {
      return;
    }
    lastContext.current = currentPlace;
    sendContextualUpdate(`On screen now: ${currentPlace}`);
  }, [currentPlace, sendContextualUpdate, status]);

  useEffect(() => {
    if (!textMode || status !== "connected") {
      delete window.__motifVoiceSend;
      return;
    }
    const send = (text: string) => sendUserMessage(text);
    window.__motifVoiceSend = send;
    return () => {
      if (window.__motifVoiceSend === send) delete window.__motifVoiceSend;
    };
  }, [sendUserMessage, status, textMode]);

  useEffect(
    () => () => {
      delete window.__motifVoiceSend;
    },
    []
  );

  const start = useCallback(async () => {
    if (unavailable || starting || status === "connecting") return;
    setVoiceError(null);
    setStarting(true);
    setPanelOpen(true);
    setLatestUserMessage("");
    setLatestAgentMessage("");
    try {
      const signed = await getSignedUrl();
      if (!signed.ok) {
        setUnavailable(true);
        setVoiceError("Voice is unavailable right now");
        setStarting(false);
        return;
      }
      startSession({
        signedUrl: signed.signedUrl,
        connectionType: "websocket",
        dynamicVariables: {
          city,
          taste_summary: tasteSummary,
          current_place: currentPlace || "No recommendation is currently focused.",
        },
        ...(textMode ? { textOnly: true } : {}),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      setVoiceError(
        isMicrophoneError(message)
          ? "Microphone blocked — allow it in browser settings"
          : "Voice couldn't connect. Try again."
      );
      setStarting(false);
    }
  }, [
    city,
    currentPlace,
    getSignedUrl,
    startSession,
    starting,
    status,
    tasteSummary,
    textMode,
    unavailable,
  ]);

  const connected = status === "connected";
  const state = voiceError
    ? "error"
    : starting || status === "connecting"
      ? "connecting"
      : connected
        ? isSpeaking
          ? "speaking"
          : "listening"
        : "idle";
  const label =
    state === "connecting"
      ? "Connecting"
      : state === "speaking"
        ? "motif is speaking"
        : state === "listening"
          ? "Listening"
          : state === "error"
            ? "Voice unavailable"
            : "Talk to motif";

  if (!visible) return null;

  return (
    <div className="home-voice-assistant">
      {panelOpen && (connected || voiceError || starting) && (
        <section className="home-voice-panel" aria-live="polite">
          <div className="home-voice-panel-header">
            <span className="home-voice-panel-title">motif voice</span>
            {connected && (
              <button
                onClick={() => {
                  endSession();
                  setPanelOpen(false);
                  setVoiceError(null);
                }}
                aria-label="End voice conversation"
              >
                <X size={15} />
              </button>
            )}
          </div>
          {voiceError ? (
            <p className="home-voice-error" role="alert">
              {voiceError}
            </p>
          ) : starting || status === "connecting" ? (
            <p className="home-voice-status">
              <LoaderCircle size={14} className="home-voice-spinner" />
              Connecting…
            </p>
          ) : (
            <>
              {latestUserMessage && (
                <p className="home-voice-transcript">
                  <span>You</span>
                  {latestUserMessage}
                </p>
              )}
              {latestAgentMessage && (
                <p className="home-voice-reply">
                  <span>motif</span>
                  {latestAgentMessage}
                </p>
              )}
              {!latestUserMessage && !latestAgentMessage && (
                <p className="home-voice-status">
                  {textMode
                    ? "Text test mode is ready."
                    : isListening
                      ? "Listening for what feels right."
                      : "You can steer the places on screen."}
                </p>
              )}
            </>
          )}
          {textMode && connected && (
            <span className="home-voice-test-label">Development text mode</span>
          )}
        </section>
      )}
      <button
        className={`home-voice-orb is-${state}`}
        onClick={() => {
          if (!connected && !unavailable) void start();
        }}
        disabled={unavailable || state === "connecting"}
        aria-label={label}
        title={label}
      >
        {state === "connecting" ? (
          <LoaderCircle size={21} className="home-voice-spinner" />
        ) : state === "error" ? (
          <MicOff size={19} />
        ) : state === "speaking" ? (
          <AudioLines size={21} />
        ) : (
          <Mic size={20} />
        )}
      </button>
    </div>
  );
}
