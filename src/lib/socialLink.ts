export function normalizeLinkUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /^[a-z][a-z\d+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed.replace(/^\/\//, "")}`;
}

export function extractFirstLink(value: string): string | null {
  const match = value.match(
    /(?:https?:\/\/|www\.)[^\s<>"']+|(?:instagram\.com|tiktok\.com|youtu\.be|youtube\.com)[^\s<>"']*/i
  );
  if (!match) return null;
  return normalizeLinkUrl(match[0].replace(/[),.;!?]+$/g, ""));
}
