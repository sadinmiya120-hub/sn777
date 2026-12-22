const CACHE_NAME = "sn777-v197-stable-balance";
const CORE_ASSETS = [
  "/",
  "/index.html",
  "/manifest.json",
  "/assets/index-C0XgLZC6-v3.css?v=1796999000012",
  "/assets/index-sn777-v13-nagad.js?v=1796999000017",
  "/assets/banners/b0.webp",
  "/assets/images/sn777_site_logo.webp",
  "/assets/images/sn777_site_logo_192.png?v=20261205",
  "/assets/images/sn777_site_logo.png?v=20261205",
  "/assets/images/auto_pay_icon.jpg",
  "/assets/images/gateway_pay_icon.jpg",
  "/assets/live_chat_logo.webp"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(CORE_ASSETS.map((u) => cache.add(u)))
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);

  // Skip dynamic API and auth endpoints
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/__/") || url.pathname.includes("firestore")) {
    return;
  }

  // Network-First for JS files so syntax/UI updates are never served stale from SW cache
  if (url.pathname.endsWith(".js") || url.pathname.endsWith(".mjs")) {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseToCache));
          }
          return networkResponse;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // Pure Cache-First for immutable local game icons, banners, logos, CSS, external images & CDN fonts
  if (
    url.pathname.startsWith("/assets/banners/") ||
    url.pathname === "/assets/live_chat_logo.webp" ||
    url.pathname === "/assets/index-C0XgLZC6-v3.css" ||
    url.hostname.includes("cdn-img.wkuytxcg8.com") ||
    url.hostname.includes("blogger.googleusercontent.com") ||
    url.hostname.includes("cdn.jsdelivr.net") ||
    url.hostname.includes("fonts.gstatic.com") ||
    url.hostname.includes("fonts.googleapis.com")
  ) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        if (cachedResponse) return cachedResponse;
        return fetch(request).then((networkResponse) => {
          if (networkResponse && (networkResponse.status === 200 || networkResponse.type === "opaque")) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseToCache));
          }
          return networkResponse;
        });
      })
    );
    return;
  }

  // Stale-While-Revalidate for other local static assets
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(request).then((cachedResponse) => {
        const fetchPromise = fetch(request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, responseToCache));
          }
          return networkResponse;
        }).catch(() => cachedResponse);
        return cachedResponse || fetchPromise;
      })
    );
    return;
  }

  // Network-First for HTML navigation so updates apply immediately
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            const responseToCache = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put("/index.html", responseToCache));
          }
          return networkResponse;
        })
        .catch(() => caches.match("/index.html"))
    );
    return;
  }

  // Default network-first with cache fallback
  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200) {
          const responseToCache = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, responseToCache));
        }
        return networkResponse;
      })
      .catch(() => caches.match(request))
  );
});
