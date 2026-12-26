// Installable app shell. Project data is never cached: pages always come from the server, and offline shows a plain notice.
const CACHE = "lpch-1", SHELL = ["/offline", "/mark.png", "/logo.png", "/icons/icon-192.png"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
  const { request } = e, url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin) return;
  if (request.mode === "navigate") { e.respondWith(fetch(request).catch(() => caches.match("/offline"))); return; }
  // Fingerprinted build files and brand images only.
  if (url.pathname.startsWith("/_next/static/") || SHELL.includes(url.pathname))
    e.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((r) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(request, copy)); } return r; })));
});
