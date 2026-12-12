import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useAction, useMutation, useQuery } from "convex/react";
import L from "leaflet";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Clipboard,
  Link2,
  LoaderCircle,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
  UsersRound,
} from "lucide-react";
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
} from "react-leaflet";
import "leaflet/dist/leaflet.css";
import { api } from "../convex_api";
import { buildDirectionsUrl } from "../lib/device";
import type { Id } from "../../convex/_generated/dataModel";

type BlendTab = "Collect" | "Analysis" | "Itinerary";

interface BlendScreenProps {
  code: string | null;
  deviceId: string;
  city: string;
  onClose: () => void;
  onCreated: (code: string) => void;
}

interface ItineraryStop {
  venue: string;
  day?: number;
  area?: string;
  memberName: string;
  thumbnailUrl?: string;
  platformUrl?: string;
  priceMention?: string;
  bestTime?: string;
  latitude?: number;
  longitude?: number;
  coordinatesSource?: string;
  why: string;
  distanceToNextKm?: number;
}

interface FallbackStop {
  venue?: string;
  day?: number;
  area?: string;
  memberName?: string;
  thumbnailUrl?: string;
  platformUrl?: string;
  priceMention?: string;
  bestTime?: string;
  latitude?: number;
  longitude?: number;
  coordinatesSource?: string;
  why?: string;
}

interface BlendSuggestion {
  platform: string;
  platformId: string;
  platformUrl: string;
  venueName?: string;
  handle?: string;
  captionSnippet: string;
  thumbnailUrl: string;
}

interface BlendAnalysis {
  groupSimilarity?: number;
  pairwise?: Array<{ memberA: string; memberB: string; score: number }>;
  sharedVibes?: Array<{ tag: string; count: number }>;
  categories?: Array<{ name: string; count: number }>;
  cuisines?: Array<{ name: string; count: number }>;
  areas?: Array<{ name: string; count: number }>;
  platformCounts?: Array<{ platform: string; count: number }>;
  topCreators?: Array<{ name: string; count: number }>;
  memberTastes?: Array<{ name: string; tags: string[] }>;
  itinerary?: ItineraryStop[];
  fallbackStops?: FallbackStop[];
  fallbackApplied?: boolean;
  analyzedItemCount?: number;
}

function detectPlatform(url: string): string {
  const value = url.toLowerCase();
  if (value.includes("instagram")) return "Instagram";
  if (value.includes("tiktok")) return "TikTok";
  if (value.includes("youtube") || value.includes("youtu.be")) return "YouTube";
  return "Social post";
}

function numberedIcon(index: number) {
  return L.divIcon({
    className: "blend-map-marker-host",
    html: `<span class="blend-map-marker">${index + 1}</span>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

export function BlendScreen({
  code,
  deviceId,
  city,
  onClose,
  onCreated,
}: BlendScreenProps) {
  const [tab, setTab] = useState<BlendTab>("Collect");
  const [creatorName, setCreatorName] = useState("");
  const [title, setTitle] = useState("");
  const [tripCity, setTripCity] = useState(city);
  const [peopleCount, setPeopleCount] = useState(2);
  const [days, setDays] = useState(1);
  const [nameToJoin, setNameToJoin] = useState("");
  const [memberName, setMemberName] = useState("");
  const [selectedMemberId, setSelectedMemberId] =
    useState<Id<"blendMembers"> | null>(null);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [working, setWorking] = useState(false);
  const [tripBusy, setTripBusy] = useState(false);
  const [suggestionsLoading, setSuggestionsLoading] = useState(false);
  const [suggestionsError, setSuggestionsError] = useState<string | null>(null);
  const [addingSuggestionKey, setAddingSuggestionKey] = useState<string | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const suggestionRequestKey = useRef<string | null>(null);

  const blend = useQuery(
    api.blendData.getBlend,
    code ? { code } : "skip"
  );
  const createBlend = useMutation(api.blendData.createBlend);
  const updateTrip = useMutation(api.blendData.updateTrip);
  const joinBlend = useMutation(api.blendData.joinBlend);
  const addMember = useMutation(api.blendData.addMember);
  const addLink = useAction(api.blend.addLink);
  const suggestVideos = useAction(api.blend.suggestVideos);
  const addSuggestion = useAction(api.blend.addSuggestion);
  const removeItem = useMutation(api.blendData.removeItem);
  const analyzeBlend = useAction(api.blend.analyzeBlend);

  const localMember = blend?.members.find(
    (member) => member.deviceId === deviceId
  );
  const selectedMember = blend?.members.find(
    (member) => member._id === selectedMemberId
  );
  const currentMemberId =
    selectedMember?._id ??
    localMember?._id ??
    blend?.members[0]?._id ??
    null;
  const analysis = blend?.analysis?.result as BlendAnalysis | undefined;
  const suggestions = (blend?.blend.suggestions ?? []) as BlendSuggestion[];
  const readyMembers = useMemo(
    () =>
      new Set(
        blend?.items
          .filter((item) => item.status === "ready")
          .map((item) => String(item.memberId)) ?? []
      ),
    [blend?.items]
  );
  const readyCount =
    blend?.items.filter((item) => item.status === "ready").length ?? 0;
  const mapStops = [
    ...(analysis?.itinerary ?? []),
    ...(analysis?.fallbackStops ?? []).map((stop) => ({
      ...stop,
      venue: stop.venue ?? "Suggested place",
    })),
  ].filter(
    (stop) => stop.latitude !== undefined && stop.longitude !== undefined
  );
  const timelineStops: Array<{
    day?: number;
    venue: string;
    area?: string;
    memberName: string;
    thumbnailUrl?: string;
    platformUrl?: string;
    priceMention?: string;
    bestTime?: string;
    latitude?: number;
    longitude?: number;
    coordinatesSource?: string;
    why: string;
    distanceToNextKm?: number;
    isFallback: boolean;
    key: string;
  }> = [
    ...(analysis?.itinerary ?? []).map((stop, index) => ({
      ...stop,
      isFallback: false,
      key: `stop-${stop.venue}-${index}`,
    })),
    ...(analysis?.fallbackStops ?? []).map((stop, index) => ({
      day: stop.day,
      venue: stop.venue ?? "Suggested place",
      area: stop.area,
      memberName: "motif",
      thumbnailUrl: stop.thumbnailUrl,
      platformUrl: stop.platformUrl,
      priceMention: stop.priceMention,
      bestTime: stop.bestTime,
      latitude: stop.latitude,
      longitude: stop.longitude,
      coordinatesSource: stop.coordinatesSource,
      why: stop.why ?? "motif match for your shared vibe",
      isFallback: true,
      key: `fallback-${index}`,
    })),
  ];
  const tripDays = blend?.blend.days;
  const itineraryGroups = tripDays
    ? Array.from({ length: tripDays }, (_, index) => {
        const day = index + 1;
        return {
          day,
          stops: timelineStops.filter((stop) => stop.day === day),
        };
      })
    : [{ day: undefined, stops: timelineStops }];

  useEffect(() => {
    if (!selectedMemberId && localMember) setSelectedMemberId(localMember._id);
  }, [localMember, selectedMemberId]);

  useEffect(() => {
    if (!code) setTripCity(city);
  }, [city, code]);

  useEffect(() => {
    if (!blend) return;
    setTripCity(blend.blend.city);
    setPeopleCount(blend.blend.peopleCount ?? 2);
    setDays(blend.blend.days ?? 1);
  }, [
    blend?.blend._id,
    blend?.blend.city,
    blend?.blend.peopleCount,
    blend?.blend.days,
  ]);

  useEffect(() => {
    if (!blend || !(localMember || selectedMember)) return;
    const params = blend.blend.suggestionParams;
    const isCurrent =
      params?.city === blend.blend.city &&
      params.peopleCount === (blend.blend.peopleCount ?? 2) &&
      params.days === (blend.blend.days ?? 1) &&
      blend.blend.suggestions !== undefined;
    const requestKey = [
      blend.blend._id,
      blend.blend.city,
      blend.blend.peopleCount ?? 2,
      blend.blend.days ?? 1,
    ].join(":");
    if (isCurrent) {
      suggestionRequestKey.current = requestKey;
      return;
    }
    if (suggestionRequestKey.current === requestKey) return;
    suggestionRequestKey.current = requestKey;
    setSuggestionsLoading(true);
    setSuggestionsError(null);
    void suggestVideos({ blendId: blend.blend._id })
      .then(() => setSuggestionsError(null))
      .catch((cause) =>
        setSuggestionsError(
          cause instanceof Error
            ? cause.message
            : "Suggestions couldn't load right now."
        )
      )
      .finally(() => setSuggestionsLoading(false));
  }, [
    blend?.blend._id,
    blend?.blend.city,
    blend?.blend.peopleCount,
    blend?.blend.days,
    blend?.blend.suggestionParams?.city,
    blend?.blend.suggestionParams?.peopleCount,
    blend?.blend.suggestionParams?.days,
    blend?.blend.suggestions,
    localMember,
    selectedMember,
    suggestVideos,
  ]);

  const create = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const nextCode = await createBlend({
        deviceId,
        title,
        city: tripCity.trim() || city,
        creatorName,
        peopleCount,
        days,
      });
      onCreated(nextCode);
      setNotice("Your blend is ready to share.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't create this blend.");
    } finally {
      setBusy(false);
    }
  };

  const saveTrip = async (event: FormEvent) => {
    event.preventDefault();
    if (!blend) return;
    setTripBusy(true);
    setError(null);
    setNotice(null);
    try {
      await updateTrip({
        blendId: blend.blend._id,
        city: tripCity,
        peopleCount,
        days,
      });
      setNotice("Trip details updated.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't update this trip.");
    } finally {
      setTripBusy(false);
    }
  };

  const refreshSuggestions = async () => {
    if (!blend) return;
    suggestionRequestKey.current = [
      blend.blend._id,
      blend.blend.city,
      blend.blend.peopleCount ?? 2,
      blend.blend.days ?? 1,
    ].join(":");
    setSuggestionsLoading(true);
    setSuggestionsError(null);
    try {
      await suggestVideos({ blendId: blend.blend._id, refresh: true });
    } catch (cause) {
      setSuggestionsError(
        cause instanceof Error
          ? cause.message
          : "Suggestions couldn't load right now."
      );
    } finally {
      setSuggestionsLoading(false);
    }
  };

  const addSuggestedVideo = async (suggestion: BlendSuggestion) => {
    if (!blend || !currentMemberId) return;
    const key = `${suggestion.platform}:${suggestion.platformId}`;
    setAddingSuggestionKey(key);
    setError(null);
    try {
      await addSuggestion({
        blendId: blend.blend._id,
        memberId: currentMemberId,
        platform: suggestion.platform,
        platformId: suggestion.platformId,
      });
      setNotice("Video added to this blend.");
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Couldn't add that suggestion."
      );
    } finally {
      setAddingSuggestionKey(null);
    }
  };

  const join = async (event: FormEvent) => {
    event.preventDefault();
    if (!code) return;
    setBusy(true);
    setError(null);
    try {
      const memberId = await joinBlend({ code, name: nameToJoin, deviceId });
      setSelectedMemberId(memberId);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't join this blend.");
    } finally {
      setBusy(false);
    }
  };

  const createMember = async (event: FormEvent) => {
    event.preventDefault();
    if (!blend) return;
    setBusy(true);
    setError(null);
    try {
      const memberId = await addMember({
        blendId: blend.blend._id,
        name: memberName,
      });
      setSelectedMemberId(memberId);
      setMemberName("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't add this member.");
    } finally {
      setBusy(false);
    }
  };

  const addPost = async (event: FormEvent) => {
    event.preventDefault();
    if (!blend || !currentMemberId || !link.trim()) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await addLink({
        blendId: blend.blend._id,
        memberId: currentMemberId,
        url: link.trim(),
      });
      setLink("");
      setNotice("Post added. Motif is checking it with Oriane.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Couldn't add that link.");
    } finally {
      setBusy(false);
    }
  };

  const share = async () => {
    if (!code) return;
    const url = `${window.location.origin}${import.meta.env.BASE_URL}?blend=${encodeURIComponent(code)}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: blend?.blend.title ?? "motif blend", url });
      } else {
        await navigator.clipboard.writeText(url);
      }
      setNotice("Blend link copied.");
    } catch {
      setError("Couldn't share the blend link from this browser.");
    }
  };

  const pasteLink = async () => {
    try {
      setLink(await navigator.clipboard.readText());
    } catch {
      setError("Clipboard access isn't available here — paste the link into the field.");
    }
  };

  const runAnalysis = async () => {
    if (!blend) return;
    setWorking(true);
    setError(null);
    try {
      await analyzeBlend({ blendId: blend.blend._id });
      setTab("Analysis");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Analysis couldn't finish.");
    } finally {
      setWorking(false);
    }
  };

  const shareLink = (
    <button className="blend-share-button" onClick={() => void share()}>
      <Share2 size={15} />
      Share
    </button>
  );

  return (
    <section className="blend-screen">
      <header className="blend-header">
        <button className="blend-back" onClick={onClose} aria-label="Back home">
          <ArrowLeft size={17} />
        </button>
        <div>
          <p className="blend-eyebrow">motif · together</p>
          <h1 className="font-serif">{blend?.blend.title ?? "Blend with friends"}</h1>
        </div>
        {code && blend && shareLink}
      </header>

      {error && <p className="blend-message is-error" role="alert">{error}</p>}
      {notice && <p className="blend-message">{notice}</p>}

      {!code && (
        <form className="blend-create-form" onSubmit={(event) => void create(event)}>
          <div className="blend-intro-card">
            <UsersRound size={24} />
            <p>Pool the places your people saved. Find the feeling you share.</p>
          </div>
          <label>
            Blend name
            <input
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="A night worth remembering"
              maxLength={80}
            />
          </label>
          <label>
            Destination
            <input
              value={tripCity}
              onChange={(event) => setTripCity(event.target.value)}
              placeholder="Dubai"
              maxLength={80}
              required
            />
          </label>
          <div className="blend-stepper-row">
            <NumberStepper
              label="People"
              value={peopleCount}
              min={1}
              max={20}
              onChange={setPeopleCount}
            />
            <NumberStepper
              label="Days"
              value={days}
              min={1}
              max={7}
              onChange={setDays}
            />
          </div>
          <label>
            Your name
            <input
              value={creatorName}
              onChange={(event) => setCreatorName(event.target.value)}
              placeholder="What should friends call you?"
              maxLength={80}
              required
            />
          </label>
          <button className="blend-primary-button" disabled={busy}>
            {busy ? "Creating…" : "Create a blend"}
          </button>
        </form>
      )}

      {code && blend === undefined && (
        <div className="blend-loading">
          <LoaderCircle size={18} className="home-voice-spinner" />
          Loading blend…
        </div>
      )}

      {code && blend === null && (
        <div className="blend-empty">
          <h2>We couldn't find that blend.</h2>
          <p>Check the six-character code and try again.</p>
        </div>
      )}

      {code && blend && !localMember && !selectedMember && (
        <form className="blend-create-form" onSubmit={(event) => void join(event)}>
          <div className="blend-intro-card">
            <UsersRound size={24} />
            <p>Join “{blend.blend.title}” and add places you’d go together.</p>
          </div>
          <label>
            Your name
            <input
              value={nameToJoin}
              onChange={(event) => setNameToJoin(event.target.value)}
              placeholder="What should friends call you?"
              maxLength={80}
              required
            />
          </label>
          <button className="blend-primary-button" disabled={busy}>
            {busy ? "Joining…" : "Join this blend"}
          </button>
        </form>
      )}

      {code && blend && (localMember || selectedMember) && (
        <>
          <form className="blend-trip-form" onSubmit={(event) => void saveTrip(event)}>
            <label>
              Destination
              <input
                value={tripCity}
                onChange={(event) => setTripCity(event.target.value)}
                maxLength={80}
              />
            </label>
            <div className="blend-stepper-row">
              <NumberStepper
                label="People"
                value={peopleCount}
                min={1}
                max={20}
                onChange={setPeopleCount}
              />
              <NumberStepper
                label="Days"
                value={days}
                min={1}
                max={7}
                onChange={setDays}
              />
            </div>
            <button className="blend-trip-save" disabled={tripBusy}>
              {tripBusy ? "Updating…" : "Update trip"}
            </button>
          </form>
          <nav className="blend-tabs" aria-label="Blend sections">
            {(["Collect", "Analysis", "Itinerary"] as const).map((value) => (
              <button
                key={value}
                className={tab === value ? "is-active" : ""}
                onClick={() => setTab(value)}
              >
                {value}
              </button>
            ))}
          </nav>

          <div className="blend-content">
            {tab === "Collect" && (
              <div className="blend-collect">
                <div className="blend-member-row">
                  {blend.members.map((member) => (
                    <button
                      key={member._id}
                      className={`blend-member-chip${String(currentMemberId) === String(member._id) ? " is-active" : ""}`}
                      onClick={() => setSelectedMemberId(member._id)}
                    >
                      {member.name}
                    </button>
                  ))}
                </div>
                <form className="blend-inline-form" onSubmit={(event) => void createMember(event)}>
                  <input
                    value={memberName}
                    onChange={(event) => setMemberName(event.target.value)}
                    placeholder="Add a friend on this device"
                    maxLength={80}
                  />
                  <button disabled={busy || !memberName.trim()} aria-label="Add member">
                    <Plus size={17} />
                  </button>
                </form>

                <section className="blend-suggestions">
                  <div className="blend-suggestion-heading">
                    <div>
                      <h2 className="font-serif">Suggested for your trip</h2>
                      <span>
                        {blend.blend.city} · {blend.blend.peopleCount ?? 2}{" "}
                        people · {blend.blend.days ?? 1}{" "}
                        {(blend.blend.days ?? 1) === 1 ? "day" : "days"}
                      </span>
                    </div>
                    <button
                      className="blend-refresh-button"
                      onClick={() => void refreshSuggestions()}
                      disabled={suggestionsLoading}
                      aria-label="Refresh video suggestions"
                    >
                      <RefreshCw
                        size={15}
                        className={suggestionsLoading ? "home-voice-spinner" : ""}
                      />
                    </button>
                  </div>
                  <label className="blend-suggestion-member">
                    Add as
                    <select
                      value={currentMemberId ? String(currentMemberId) : ""}
                      onChange={(event) =>
                        setSelectedMemberId(
                          event.target.value as Id<"blendMembers">
                        )
                      }
                    >
                      {blend.members.map((member) => (
                        <option key={member._id} value={String(member._id)}>
                          {member.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  {suggestionsLoading && suggestions.length === 0 && (
                    <p className="blend-suggestion-status">
                      Looking for real posts for your trip…
                    </p>
                  )}
                  {suggestionsLoading && suggestions.length > 0 && (
                    <p className="blend-suggestion-status">
                      Refreshing trip suggestions…
                    </p>
                  )}
                  {suggestionsError && (
                    <p className="blend-suggestion-error" role="alert">
                      {suggestionsError}
                    </p>
                  )}
                  {suggestions.length > 0 ? (
                    <div className="blend-suggestion-row">
                      {suggestions.map((suggestion) => {
                        const key = `${suggestion.platform}:${suggestion.platformId}`;
                        const added = blend.items.some(
                          (item) =>
                            `${item.platform.toLowerCase()}:${item.platformId}` ===
                            key
                        );
                        const adding = addingSuggestionKey === key;
                        return (
                          <article className="blend-suggestion-card" key={key}>
                            <img
                              src={suggestion.thumbnailUrl}
                              alt=""
                              loading="lazy"
                            />
                            <div className="blend-suggestion-copy">
                              <span>
                                {suggestion.platform}
                                {suggestion.handle
                                  ? ` · @${suggestion.handle.replace(/^@/, "")}`
                                  : ""}
                              </span>
                              <strong>
                                {suggestion.venueName || "Place not named in post"}
                              </strong>
                              <p>{suggestion.captionSnippet}</p>
                              <button
                                onClick={() => void addSuggestedVideo(suggestion)}
                                disabled={!currentMemberId || added || adding}
                              >
                                {added
                                  ? "Added"
                                  : adding
                                    ? "Adding…"
                                    : "+ Add to Blend"}
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  ) : (
                    !suggestionsLoading &&
                    !suggestionsError && (
                      <p className="blend-suggestion-status">
                        No videos found yet. Refresh to try another search.
                      </p>
                    )
                  )}
                </section>

                <form className="blend-link-form" onSubmit={(event) => void addPost(event)}>
                  <div className="blend-link-heading">
                    <Link2 size={16} />
                    <span>Add a post link</span>
                    <small>{detectPlatform(link)}</small>
                  </div>
                  <input
                    value={link}
                    onChange={(event) => setLink(event.target.value)}
                    placeholder="Instagram, TikTok or YouTube URL"
                    type="url"
                    required
                  />
                  <div className="blend-link-actions">
                    <button type="button" onClick={() => void pasteLink()}>
                      <Clipboard size={14} /> Paste
                    </button>
                    <button
                      className="blend-primary-button"
                      disabled={busy || !currentMemberId}
                    >
                      Add link
                    </button>
                  </div>
                </form>

                <div className="blend-items-heading">
                  <div>
                    <h2 className="font-serif">Shared places</h2>
                    <span>{readyCount} ready · {blend.items.length} total</span>
                  </div>
                  <button
                    className="blend-analyze-button"
                    disabled={working || readyMembers.size < 2}
                    onClick={() => void runAnalysis()}
                  >
                    {working ? "Finding the overlap…" : "Analyze blend"}
                  </button>
                </div>
                {working && (
                  <p className="blend-progress">
                    Motif is comparing the places, moods and areas your group shared…
                  </p>
                )}
                <div className="blend-item-grid">
                  {blend.items.map((item) => (
                    <article className="blend-item-card" key={item._id}>
                      {item.thumbnailUrl ? (
                        <img src={item.thumbnailUrl} alt="" />
                      ) : (
                        <div className="blend-item-placeholder"><Link2 size={19} /></div>
                      )}
                      <div className="blend-item-copy">
                        <strong>
                          {blend.members.find((member) => member._id === item.memberId)?.name ?? "Friend"}
                        </strong>
                        <span className={`blend-item-status is-${item.status}`}>
                          {item.status === "ready"
                            ? "Ready"
                            : item.status === "pending"
                              ? "Checking post…"
                              : item.failReason ?? "Couldn’t fetch"}
                        </span>
                        {item.platformUrl && (
                          <a href={item.platformUrl} target="_blank" rel="noreferrer">
                            {detectPlatform(item.platformUrl)} source <ArrowUpRight size={12} />
                          </a>
                        )}
                      </div>
                      <button
                        className="blend-remove-item"
                        onClick={() => void removeItem({
                          blendId: blend.blend._id,
                          itemId: item._id,
                        })}
                        aria-label="Remove shared post"
                      >
                        <Trash2 size={14} />
                      </button>
                    </article>
                  ))}
                  {blend.items.length === 0 && (
                    <p className="blend-empty-copy">
                      Share the first real post to start finding your group’s overlap.
                    </p>
                  )}
                </div>
                <div className="blend-code-row">
                  <span>Blend code</span><strong>{code}</strong>{shareLink}
                </div>
              </div>
            )}

            {tab === "Analysis" && (
              <div className="blend-analysis">
                {analysis ? (
                  <>
                    <div className="blend-score-card">
                      <span>Group overlap</span>
                      <strong>{analysis.groupSimilarity ?? 0}%</strong>
                      <small>based on {analysis.analyzedItemCount ?? 0} ready posts</small>
                    </div>
                    <h2 className="font-serif">Shared signals</h2>
                    <div className="blend-vibe-cloud">
                      {(analysis.sharedVibes ?? []).slice(0, 14).map((item) => (
                        <span
                          key={item.tag}
                          style={{ opacity: 0.65 + item.count * 0.1 }}
                        >
                          {item.tag}<small>{item.count}</small>
                        </span>
                      ))}
                    </div>
                    <h2 className="font-serif">Pairwise overlap</h2>
                    <div className="blend-breakdown">
                      {(analysis.pairwise ?? []).map((pair) => (
                        <div className="blend-bar-row" key={`${pair.memberA}-${pair.memberB}`}>
                          <span>{pair.memberA} · {pair.memberB}</span>
                          <i><b style={{ width: `${pair.score}%` }} /></i>
                          <strong>{pair.score}%</strong>
                        </div>
                      ))}
                    </div>
                    <div className="blend-breakdown-columns">
                      <Breakdown title="Categories" rows={analysis.categories ?? []} />
                      <Breakdown title="Cuisine" rows={analysis.cuisines ?? []} />
                      <Breakdown title="Areas" rows={analysis.areas ?? []} />
                    </div>
                    <h2 className="font-serif">Each member’s taste</h2>
                    <div className="blend-taste-cards">
                      {(analysis.memberTastes ?? []).map((member) => (
                        <div key={member.name}>
                          <strong>{member.name}</strong>
                          <span>{member.tags.join(" · ") || "More links add detail"}</span>
                        </div>
                      ))}
                    </div>
                    <p className="blend-platform-split">
                      {(analysis.platformCounts ?? []).map((row) => `${row.platform}: ${row.count}`).join(" · ")}
                    </p>
                    <button className="blend-primary-button" onClick={() => void runAnalysis()} disabled={working}>
                      {working ? "Analyzing…" : "Run analysis again"}
                    </button>
                  </>
                ) : (
                  <div className="blend-empty">
                    <h2>There’s a shared feeling in here.</h2>
                    <p>Add ready posts from at least two members, then analyze the blend.</p>
                    <button
                      className="blend-primary-button"
                      disabled={working || readyMembers.size < 2}
                      onClick={() => void runAnalysis()}
                    >
                      {working ? "Finding the overlap…" : "Analyze blend"}
                    </button>
                  </div>
                )}
              </div>
            )}

            {tab === "Itinerary" && (
              <div className="blend-itinerary">
                {analysis?.fallbackApplied && (
                  <p className="blend-fallback-note">
                    Not enough grounded creator venues were found for every day, so real Oriane matches extend the itinerary.
                  </p>
                )}
                {(analysis?.itinerary?.length || analysis?.fallbackStops?.length) ? (
                  <>
                    <div className="blend-timeline">
                      {itineraryGroups.map((group) => (
                        <section
                          className="blend-timeline-day"
                          key={group.day ?? "all-days"}
                        >
                          {group.day && (
                            <h2 className="blend-day-heading">
                              Day {group.day}
                            </h2>
                          )}
                          {group.stops.map((stop) => {
                            const stopIndex = timelineStops.findIndex(
                              (item) => item.key === stop.key
                            );
                            return (
                              <article
                                className={`blend-stop${stop.isFallback ? " is-fallback" : ""}`}
                                key={stop.key}
                              >
                                <div className="blend-stop-index">
                                  {stopIndex + 1}
                                </div>
                                {stop.thumbnailUrl && (
                                  <img src={stop.thumbnailUrl} alt="" />
                                )}
                                <div className="blend-stop-copy">
                                  <span>
                                    {stop.isFallback
                                      ? "motif recommendation"
                                      : `${stop.bestTime ?? "A good time"} · ${stop.memberName}`}
                                  </span>
                                  <h2 className="font-serif">{stop.venue}</h2>
                                  {stop.area && <p>{stop.area}</p>}
                                  <p className="blend-stop-why">{stop.why}</p>
                                  {stop.priceMention && (
                                    <small>
                                      {stop.priceMention} (creator-stated)
                                    </small>
                                  )}
                                  {stop.distanceToNextKm !== undefined && (
                                    <small>
                                      {stop.coordinatesSource === "geocoded"
                                        ? "≈ "
                                        : ""}
                                      {stop.distanceToNextKm.toFixed(1)} km to next
                                    </small>
                                  )}
                                  <div>
                                    <a
                                      href={buildDirectionsUrl({
                                        venueName: stop.venue,
                                        venueVerified: true,
                                        locationAddress: stop.area,
                                        city: blend.blend.city,
                                        latitude: stop.latitude,
                                        longitude: stop.longitude,
                                      })}
                                      target="_blank"
                                      rel="noreferrer"
                                    >
                                      <MapPin size={13} /> GO
                                    </a>
                                    {stop.platformUrl && (
                                      <a
                                        href={stop.platformUrl}
                                        target="_blank"
                                        rel="noreferrer"
                                      >
                                        Source <ArrowUpRight size={12} />
                                      </a>
                                    )}
                                  </div>
                                </div>
                              </article>
                            );
                          })}
                          {group.day && group.stops.length === 0 && (
                            <p className="blend-day-empty">
                              No stops assigned yet.
                            </p>
                          )}
                        </section>
                      ))}
                    </div>
                    {mapStops.length > 0 && (
                      <div className="blend-map">
                        <MapContainer
                          center={[mapStops[0].latitude!, mapStops[0].longitude!]}
                          zoom={12}
                          scrollWheelZoom={false}
                          style={{ width: "100%", height: "100%" }}
                        >
                          <TileLayer
                            attribution="© OpenStreetMap contributors © CARTO"
                            url="https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png"
                          />
                          {mapStops.map((stop, index) => (
                            <Marker
                              key={`${stop.venue}-${index}`}
                              position={[stop.latitude!, stop.longitude!]}
                              icon={numberedIcon(index)}
                            >
                              <Popup>{stop.venue}</Popup>
                            </Marker>
                          ))}
                          <Polyline
                            positions={mapStops.map((stop) => [
                              stop.latitude!,
                              stop.longitude!,
                            ])}
                            pathOptions={{ color: "#C96A4B", weight: 3, opacity: 0.8 }}
                          />
                        </MapContainer>
                      </div>
                    )}
                  </>
                ) : (
                  <div className="blend-empty">
                    <h2>No itinerary yet.</h2>
                    <p>Analyze two or more members’ links to see grounded stops here.</p>
                    <button className="blend-primary-button" onClick={() => setTab("Collect")}>
                      <Check size={14} /> Collect more links
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

function Breakdown({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ name: string; count: number }>;
}) {
  return (
    <div>
      <h3>{title}</h3>
      {rows.slice(0, 5).map((row) => (
        <p key={row.name}>{row.name}<b>{row.count}</b></p>
      ))}
      {rows.length === 0 && <small>Not stated in shared posts</small>}
    </div>
  );
}

function NumberStepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="blend-number-stepper">
      <span>{label}</span>
      <div>
        <button
          type="button"
          aria-label={`Decrease ${label}`}
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
        >
          <Minus size={14} />
        </button>
        <strong>{value}</strong>
        <button
          type="button"
          aria-label={`Increase ${label}`}
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
        >
          <Plus size={14} />
        </button>
      </div>
    </div>
  );
}
