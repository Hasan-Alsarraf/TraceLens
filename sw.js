/* TraceLens phone app service worker: works offline, updates when a new build is published.
 * scripts/build_web_app.py fills in the version and the list of files. */
const VERSION = "1.0.0";
const PRECACHE = [
  "./",
  "./app/app.css",
  "./app/debounce.js",
  "./app/i18n.js",
  "./app/image-utils.js",
  "./app/importer.js",
  "./app/library-screen.js",
  "./app/main.js",
  "./app/router.js",
  "./app/sketch-client.js",
  "./app/sketch-worker.js",
  "./app/storage.js",
  "./app/studio-screen.js",
  "./app/trace-screen.js",
  "./app/ui.js",
  "./app/updates.js",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./index.html",
  "./manifest.webmanifest",
  "./shared/sketch.js",
  "./shared/tracer.js",
  "./strings.json",
  "./version.json"
];
const CACHE = "tracelens-" + VERSION;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map((f) => new Request(f, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith("tracelens-") && n !== CACHE).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith("/version.json") && url.searchParams.has("latest")) {
    // The update check asks the network for the newest published version.
    event.respondWith(fetch(request, { cache: "no-store" }).catch(() => caches.match(request, { ignoreSearch: true })));
    return;
  }
  event.respondWith((async () => {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;
    if (request.mode === "navigate") {
      const shell = await caches.match("./");
      if (shell) return shell;
    }
    return fetch(request);
  })());
});
