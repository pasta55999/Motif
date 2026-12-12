import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { ConvexProvider, ConvexReactClient } from "convex/react";
import { ConversationProvider } from "@elevenlabs/react";
import "./index.css";
import App from "./App";

// Route Convex HTTP + WebSocket through the same origin (/api proxied to local Convex :3210)
// so both localhost and remote browser previews connect seamlessly.
const envUrl = import.meta.env.VITE_CONVEX_URL as string | undefined;
const convexUrl =
  envUrl && !envUrl.includes("127.0.0.1") && !envUrl.includes("localhost")
    ? envUrl
    : window.location.origin;

const convex = new ConvexReactClient(convexUrl);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ConvexProvider client={convex}>
      <ConversationProvider>
        <App />
      </ConversationProvider>
    </ConvexProvider>
  </StrictMode>
);

if (import.meta.env.VITE_DISABLE_SW !== "1" && "serviceWorker" in navigator) {
  const registerServiceWorker = () => {
    void navigator.serviceWorker
      .register(import.meta.env.BASE_URL + "sw.js", {
        scope: import.meta.env.BASE_URL,
      })
      .catch(() => {});
  };
  if (document.readyState === "complete") {
    registerServiceWorker();
  } else {
    window.addEventListener("load", registerServiceWorker, { once: true });
  }
}
