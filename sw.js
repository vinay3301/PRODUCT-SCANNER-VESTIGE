const CACHE = "product-scanner-v3";
const CORE = ["./", "./index.html", "./manifest.webmanifest", "./telugu-product-names.js"];
// Third-party libraries (PDF maker and text reader). They are cached after the first successful load
// so PDFs and scanning keep working when the connection is slow or gone.
const LIBRARY_HOSTS = ["cdn.jsdelivr.net", "tessdata.projectnaptha.com"];

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(CORE)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))
    )
  );
  self.clients.claim();
});

async function networkFirst(request, fallbackUrl) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request, { cache: "no-store" });
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    return (await caches.match(request)) ||
      (fallbackUrl ? await caches.match(fallbackUrl) : undefined) ||
      Response.error();
  }
}

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  // Libraries: cache first, fill the cache on the first successful load.
  if (LIBRARY_HOSTS.includes(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const response = await fetch(event.request);
      if (response.ok || response.type === "opaque") cache.put(event.request, response.clone());
      return response;
    })());
    return;
  }

  // Everything else from other sites (the cloud API, etc.) is never touched here.
  if (url.origin !== self.location.origin) return;

  // Pages and the app's own files: always try the network first so a new deployment is picked up
  // immediately; fall back to the saved copy only when offline.
  if (event.request.mode === "navigate" || event.request.destination === "document") {
    event.respondWith(networkFirst(event.request, "./index.html"));
    return;
  }
  event.respondWith(networkFirst(event.request));
});
