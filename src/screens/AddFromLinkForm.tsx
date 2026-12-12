import { useState } from "react";
import {
  Clipboard,
  Instagram,
  Link2,
  Loader2,
  Music2,
  Youtube,
} from "lucide-react";
import { parseSocialPostUrl } from "../../convex/blendUtils";
import type { Id } from "../../convex/_generated/dataModel";
import {
  extractFirstLink,
  normalizeLinkUrl,
} from "../lib/socialLink";

export type AddFromLinkResult =
  | {
      ok: true;
      savedId: Id<"savedInspirations">;
      venueName: string | null;
    }
  | {
      ok: false;
      reason: string;
      savedId?: Id<"savedInspirations">;
    };

interface AddFromLinkFormProps {
  onAdd: (url: string) => Promise<AddFromLinkResult>;
  onSaved: (savedId: Id<"savedInspirations">) => void;
  tone?: "light" | "dark";
}

export function AddFromLinkForm({
  onAdd,
  onSaved,
  tone = "light",
}: AddFromLinkFormProps) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dark = tone === "dark";
  const platform = parseSocialPostUrl(normalizeLinkUrl(url))?.platform;
  const PlatformIcon =
    platform === "instagram"
      ? Instagram
      : platform === "tiktok"
        ? Music2
        : platform === "youtube"
          ? Youtube
          : Link2;

  const submit = async () => {
    if (!url.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await onAdd(normalizeLinkUrl(url));
      if (!result.ok) {
        setError(result.reason);
        return;
      }
      setUrl("");
      onSaved(result.savedId);
    } catch {
      setError("Couldn't save this link. Try again.");
    } finally {
      setBusy(false);
    }
  };

  const paste = async () => {
    setError(null);
    try {
      if (!navigator.clipboard?.readText) throw new Error("Unavailable");
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setError("Your clipboard is empty.");
        return;
      }
      setUrl(extractFirstLink(text) ?? text.trim());
    } catch {
      setError("Clipboard access isn't available. Paste the link into the field.");
    }
  };

  return (
    <section
      aria-label="Add from link"
      style={{
        padding: 14,
        borderRadius: 18,
        background: dark ? "rgba(247,243,236,0.08)" : "#ECE5DA",
        border: `1px solid ${
          dark ? "rgba(247,243,236,0.12)" : "rgba(24,22,19,0.08)"
        }`,
        color: dark ? "#F7F3EC" : "#181613",
      }}
    >
      <div
        style={{
          fontSize: 13,
          fontWeight: 700,
          marginBottom: 10,
          letterSpacing: "0.01em",
        }}
      >
        Add from link
      </div>
      <div style={{ display: "flex", gap: 7 }}>
        <div
          style={{
            flex: 1,
            minWidth: 0,
            height: 42,
            display: "flex",
            alignItems: "center",
            gap: 8,
            padding: "0 11px",
            borderRadius: 12,
            background: dark ? "rgba(0,0,0,0.26)" : "#F6F2EB",
            border: `1px solid ${
              dark ? "rgba(247,243,236,0.13)" : "rgba(24,22,19,0.12)"
            }`,
          }}
        >
          <PlatformIcon
            size={16}
            style={{
              flexShrink: 0,
              color: platform ? "#C96A4B" : dark ? "#B8B1A7" : "#81796F",
            }}
          />
          <input
            aria-label="Video link"
            value={url}
            onChange={(event) => {
              setUrl(event.target.value);
              setError(null);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") void submit();
            }}
            placeholder="Instagram, TikTok or YouTube URL"
            autoComplete="url"
            style={{
              width: "100%",
              minWidth: 0,
              border: 0,
              outline: 0,
              background: "transparent",
              color: "inherit",
              fontSize: 12,
            }}
          />
        </div>
        <button
          type="button"
          onClick={() => void paste()}
          aria-label="Paste link"
          title="Paste"
          style={{
            width: 58,
            height: 42,
            borderRadius: 12,
            flexShrink: 0,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 4,
            color: dark ? "#F7F3EC" : "#181613",
            background: dark ? "rgba(247,243,236,0.12)" : "#F6F2EB",
            border: `1px solid ${
              dark ? "rgba(247,243,236,0.12)" : "rgba(24,22,19,0.10)"
            }`,
          }}
        >
          <Clipboard size={14} />
          <span style={{ fontSize: 11, fontWeight: 600 }}>Paste</span>
        </button>
        <button
          type="button"
          onClick={() => void submit()}
          disabled={!url.trim() || busy}
          style={{
            minWidth: 58,
            height: 42,
            borderRadius: 12,
            padding: "0 13px",
            color: "#F7F3EC",
            background: "#C96A4B",
            opacity: !url.trim() || busy ? 0.55 : 1,
            fontSize: 12,
            fontWeight: 700,
          }}
        >
          Add
        </button>
      </div>
      {busy && (
        <div
          role="status"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            marginTop: 9,
            fontSize: 11.5,
            color: dark ? "rgba(247,243,236,0.72)" : "rgba(24,22,19,0.65)",
          }}
        >
          <Loader2 size={13} className="add-link-spin" />
          Fetching from Oriane…
        </div>
      )}
      {error && (
        <div
          role="alert"
          style={{
            marginTop: 9,
            color: dark ? "#F0A58F" : "#A65338",
            fontSize: 11.5,
            lineHeight: 1.4,
          }}
        >
          {error}
        </div>
      )}
    </section>
  );
}
