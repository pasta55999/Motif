const SHELL_CACHE = "motif-shell-v1";
const STATIC_CACHE = "motif-static-v1";
const SHARE_CACHE = "motif-share";
const ACTIVE_CACHES = new Set([SHELL_CACHE, STATIC_CACHE, SHARE_CACHE]);
const ROOT_URL = self.registration.scope;
const ROOT_PATH = new URL(ROOT_URL).pathname;
const SHARE_TARGET_URL = new URL("share-target", ROOT_URL);
const SHARE_TARGET_PATH = SHARE_TARGET_URL.pathname;
const SHARE_REDIRECT_URL = new URL("?share=1", ROOT_URL).href;

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.add(ROOT_URL);
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith("motif-") && !ACTIVE_CACHES.has(name))
          .map((name) => caches.delete(name))
      );
      await self.clients.claim();
    })()
  );
});

function getScopeRelativePath(pathname) {
  if (!pathname.startsWith(ROOT_PATH)) return null;
  return `/${pathname.slice(ROOT_PATH.length)}`;
}

function isNeverCachePath(pathname) {
  const relativePath = getScopeRelativePath(pathname) || pathname;
  return /^\/(?:api|src|@vite|@react-refresh|@id|@fs|node_modules)(?:\/|$)/.test(
    relativePath
  );
}

function isStaticAsset(url) {
  if (url.origin === self.location.origin) {
    const relativePath = getScopeRelativePath(url.pathname);
    if (
      relativePath &&
      (relativePath.startsWith("/assets/") ||
        relativePath.startsWith("/icons/") ||
        relativePath === "/manifest.webmanifest")
    ) {
      return true;
    }
  }
  return (
    url.hostname === "fonts.googleapis.com" ||
    url.hostname === "fonts.gstatic.com"
  );
}

async function cacheSuccessfulResponse(cache, request, response) {
  if (response.ok || response.type === "opaque") {
    await cache.put(request, response.clone());
  }
  return response;
}

async function handleStaticRequest(request, event) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request)
    .then((response) => cacheSuccessfulResponse(cache, request, response))
    .catch(() => cached);

  if (cached) {
    event.waitUntil(refresh.then(() => undefined));
    return cached;
  }
  return (await refresh) || Response.error();
}

async function handleNavigation(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(ROOT_URL, response.clone());
    }
    return response;
  } catch {
    return (await cache.match(ROOT_URL)) || Response.error();
  }
}

function formString(formData, name) {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

async function handleShareTarget(request) {
  const formData = await request.formData();
  const cache = await caches.open(SHARE_CACHE);
  const media = formData
    .getAll("media")
    .find((value) => value instanceof File && value.type.startsWith("image/"));
  const metadata = {
    title: formString(formData, "title"),
    text: formString(formData, "text"),
    url: formString(formData, "url"),
    hasImage: Boolean(media),
  };

  await cache.delete("/__shared");
  await cache.delete("/__shared-meta");
  if (media instanceof File) {
    await cache.put(
      "/__shared",
      new Response(media, {
        headers: { "Content-Type": media.type || "application/octet-stream" },
      })
    );
  }
  await cache.put(
    "/__shared-meta",
    new Response(JSON.stringify(metadata), {
      headers: { "Content-Type": "application/json" },
    })
  );

  return Response.redirect(SHARE_REDIRECT_URL, 303);
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (
    request.method === "POST" &&
    url.origin === self.location.origin &&
    url.pathname === SHARE_TARGET_PATH
  ) {
    event.respondWith(handleShareTarget(request));
    return;
  }

  if (request.method !== "GET" || isNeverCachePath(url.pathname)) {
    return;
  }

  if (request.mode === "navigate" && url.origin === self.location.origin) {
    event.respondWith(handleNavigation(request));
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(handleStaticRequest(request, event));
  }
});
