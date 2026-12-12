import { useCallback, useEffect, useRef, useState } from "react";
import {
  AudioLines,
  LoaderCircle,
  Mic,
  MicOff,
  RotateCcw,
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

type BrowserRecognitionResult = {
  isFinal: boolean;
  0?: { transcript: string };
};

type BrowserRecognitionEvent = {
  resultIndex: number;
  results: ArrayLike<BrowserRecognitionResult>;
};

type BrowserRecognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: BrowserRecognitionEvent) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

type BrowserRecognitionConstructor = new () => BrowserRecognition;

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
    __motifVoiceHear?: (text: string) => void;
  }
}

function getBrowserRecognitionConstructor():
  | BrowserRecognitionConstructor
  | undefined {
  const browserWindow = window as typeof window & {
    SpeechRecognition?: BrowserRecognitionConstructor;
    webkitSpeechRecognition?: BrowserRecognitionConstructor;
  };
  return browserWindow.SpeechRecognition ?? browserWindow.webkitSpeechRecognition;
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
  const browserMode = import.meta.env.VITE_ENABLE_VOICE !== "1";
  const [starting, setStarting] = useState(false);
  const [browserListening, setBrowserListening] = useState(false);
  const [browserUpdating, setBrowserUpdating] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [latestUserMessage, setLatestUserMessage] = useState("");
  const [latestAgentMessage, setLatestAgentMessage] = useState("");
  const lastContext = useRef("");
  const recognitionRef = useRef<BrowserRecognition | null>(null);
  const requirementsRef = useRef("");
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

  const showBrowserReply = useCallback(
    (value: string, isSuggestion: boolean) => {
      const firstLine = value.split(/\r?\n/)[0]?.trim() ?? "";
      const reply = firstLine.replace(/^\s*1\.\s*/, "").trim();
      const caption = isSuggestion ? `Top pick: ${reply}` : reply;
      setLatestAgentMessage(caption);
      if (
        !reply ||
        typeof window.speechSynthesis?.speak !== "function" ||
        typeof SpeechSynthesisUtterance === "undefined"
      ) {
        return;
      }
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(new SpeechSynthesisUtterance(caption));
    },
    []
  );

  const handleFinal = useCallback(
    async (value: string) => {
      const utterance = value.trim();
      if (!utterance) return;
      setPanelOpen(true);
      setVoiceError(null);
      setLatestUserMessage(utterance);
      setLatestAgentMessage("");

      const isNext = /\b(next|another|skip)\b/i.test(utterance);
      const isSave = /\bsave\b/i.test(utterance);
      const isDirections =
        /\b(directions|take me|navigate|let'?s go)\b/i.test(utterance);
      if (!isNext && !isSave && !isDirections) {
        const previous = requirementsRef.current;
        requirementsRef.current = (
          /^(actually|instead|no|forget)/i.test(utterance)
            ? utterance.replace(/^(actually|instead|no|forget)\b[\s,]*(it)?\s*/i, "") || utterance
            : previous
              ? `${previous}, ${utterance}`
              : utterance
        ).slice(0, 200);
        setBrowserUpdating(true);
        setLatestAgentMessage("Updating picks…");
      }

      try {
        const result = isNext
          ? await onNextSuggestion()
          : isSave
            ? await onSaveCurrent()
            : isDirections
              ? await onOpenDirections()
              : await onUpdateSuggestions({
                  query: requirementsRef.current,
                });
        showBrowserReply(result, isNext || (!isSave && !isDirections));
      } catch {
        showBrowserReply(
          "Search failed, ask the user to try again.",
          !isSave && !isDirections
        );
      } finally {
        setBrowserUpdating(false);
      }
    },
    [
      onNextSuggestion,
      onOpenDirections,
      onSaveCurrent,
      onUpdateSuggestions,
      showBrowserReply,
    ]
  );

  const startBrowserRecognition = useCallback(() => {
    const Recognition = getBrowserRecognitionConstructor();
    setPanelOpen(true);
    setVoiceError(null);
    if (!Recognition) {
      setVoiceError("Voice isn't supported in this browser — try Chrome or Safari");
      return;
    }
    setLatestUserMessage("");
    setLatestAgentMessage("");
    window.speechSynthesis?.cancel();
    const recognition = new Recognition();
    recognition.lang = navigator.language || "en-US";
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.onstart = () => setBrowserListening(true);
    recognition.onresult = (event) => {
      let interim = "";
      let final = "";
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const transcript = result?.[0]?.transcript ?? "";
        if (result?.isFinal) final += transcript;
        else interim += transcript;
      }
      if (final.trim()) {
        setLatestUserMessage(final.trim());
        void handleFinal(final);
      } else if (interim.trim()) {
        setLatestUserMessage(interim.trim());
      }
    };
    recognition.onerror = (event) => {
      setBrowserListening(false);
      setVoiceError(
        event.error === "not-allowed"
          ? "Microphone blocked — allow it in browser settings"
          : event.error === "no-speech"
            ? "Didn't catch that — tap and try again"
            : "Didn't catch that — tap and try again"
      );
    };
    recognition.onend = () => {
      setBrowserListening(false);
      if (recognitionRef.current === recognition) recognitionRef.current = null;
    };
    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch (error) {
      recognitionRef.current = null;
      setBrowserListening(false);
      setVoiceError(
        error instanceof DOMException && error.name === "NotAllowedError"
          ? "Microphone blocked — allow it in browser settings"
          : "Didn't catch that — tap and try again"
      );
    }
  }, [handleFinal]);

  const speechSupported =
    !browserMode ||
    (typeof window !== "undefined" && Boolean(getBrowserRecognitionConstructor()));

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
      recognitionRef.current?.stop();
      window.speechSynthesis?.cancel();
    },
    []
  );

  useEffect(() => {
    if (!import.meta.env.DEV || !browserMode) return;
    const hear = (text: string) => {
      void handleFinal(text);
    };
    window.__motifVoiceHear = hear;
    return () => {
      if (window.__motifVoiceHear === hear) delete window.__motifVoiceHear;
    };
  }, [browserMode, handleFinal]);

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
    : browserMode
      ? browserListening
        ? "listening"
        : "idle"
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
      {panelOpen &&
        (browserMode ||
          connected ||
          voiceError ||
          starting ||
          browserListening) && (
        <section className="home-voice-panel" aria-live="polite">
          <div className="home-voice-panel-header">
            <span className="home-voice-panel-title">motif voice</span>
            {browserMode ? (
              <button
                className="home-voice-clear"
                onClick={() => {
                  requirementsRef.current = "";
                  setLatestUserMessage("");
                  setLatestAgentMessage("");
                  setVoiceError(null);
                }}
                aria-label="Clear voice requirements"
                title="Clear requirements"
              >
                <RotateCcw size={12} />
                Clear
              </button>
            ) : connected && (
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
          ) : !browserMode && (starting || status === "connecting") ? (
            <p className="home-voice-status">
              <LoaderCircle size={14} className="home-voice-spinner" />
              Connecting…
            </p>
          ) : (
            <>
              {latestUserMessage && (
                <p className="home-voice-transcript">
                  <span>You:</span>
                  {latestUserMessage}
                </p>
              )}
              {browserUpdating ? (
                <p className="home-voice-status">Updating picks…</p>
              ) : latestAgentMessage ? (
                <p className="home-voice-reply">
                  <span>motif:</span>
                  {latestAgentMessage}
                </p>
              ) : null}
              {!latestUserMessage && !latestAgentMessage && (
                <p className="home-voice-status">
                  {browserMode
                    ? browserListening
                      ? "Listening…"
                      : "Tap to tell motif what you’re looking for."
                    : textMode
                    ? "Text test mode is ready."
                    : isListening
                      ? "Listening for what feels right."
                      : "You can steer the places on screen."}
                </p>
              )}
            </>
          )}
          {browserMode && (
            <span className="home-voice-test-label">
              Using your device's voice
            </span>
          )}
          {textMode && connected && (
            <span className="home-voice-test-label">Development text mode</span>
          )}
        </section>
      )}
      <button
        className={`home-voice-orb is-${state}${browserMode && !speechSupported ? " is-unsupported" : ""}`}
        onClick={() => {
          if (browserMode) {
            if (browserListening) recognitionRef.current?.stop();
            else startBrowserRecognition();
          } else if (!connected && !unavailable) {
            void start();
          }
        }}
        disabled={!browserMode && (unavailable || state === "connecting")}
        aria-label={
          browserMode && browserListening
            ? "Stop listening"
            : browserMode
              ? "Talk to motif"
              : label
        }
        title={label}
      >
        {!browserMode && state === "connecting" ? (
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
