export function friendlyError(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === "string"
        ? err
        : err && typeof err === "object" && "message" in err
          ? String(err.message)
          : String(err ?? "");
  const message = raw
    .replace(/\[CONVEX [^\]]+\]\s*/gi, "")
    .replace(/\[Request ID:\s*[^\]]+\]\s*/gi, "")
    .replace(/\b(?:Server Error|Uncaught Error):?\s*/gi, "")
    .replace(/(?:^|\r?\n)\s*at\s+.*$/gm, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s:,-]+|[\s:,-]+$/g, "")
    .trim();

  if (
    /failed to fetch|fetch failed|networkerror|connection lost|web\s*socket|websocket|socket hang up/i.test(
      message
    )
  ) {
    return "Can't reach the motif backend. Make sure the server is running, then try again.";
  }

  return message || "Something went wrong. Please try again.";
}
