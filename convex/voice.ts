"use node";

import { action } from "./_generated/server";

export const getSignedUrl = action({
  args: {},
  handler: async (): Promise<
    | { ok: true; signedUrl: string }
    | { ok: false; reason: string }
  > => {
    const apiKey = process.env.ELEVENLABS_API_KEY;
    const agentId = process.env.ELEVENLABS_AGENT_ID;
    if (!apiKey || !agentId) return { ok: false, reason: "not_configured" };

    let response: Response;
    try {
      response = await fetch(
        `https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=${encodeURIComponent(agentId)}`,
        { headers: { "xi-api-key": apiKey } }
      );
    } catch {
      return { ok: false, reason: "network" };
    }

    if (!response.ok) {
      return { ok: false, reason: `http_${response.status}` };
    }

    const payload = (await response.json().catch(() => null)) as
      | { signed_url?: unknown }
      | null;
    const signedUrl = payload?.signed_url;
    if (typeof signedUrl !== "string" || !signedUrl.startsWith("wss://")) {
      return { ok: false, reason: "invalid_response" };
    }
    return { ok: true, signedUrl };
  },
});
