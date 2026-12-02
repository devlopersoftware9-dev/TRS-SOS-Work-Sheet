// Service worker: lets the app be installed and open quickly, even on a weak
// connection. Always tries the network first so teachers get the latest
// version; uses the saved copy only when offline. Firebase data is not cached
// here (Firestore keeps its own offline copy).
const CACHE = "trs-sos-app";
self.addEventListener("install", e => { self.skipWaiting(); });
self.addEventListener("activate", e => { e.waitUntil(self.clients.claim()); });
self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // Firebase, fonts etc.: browser handles them
  if (url.pathname.endsWith("version.json") || url.pathname.endsWith(".mp4")) return;
  e.respondWith(
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then(r => r || (req.mode === "navigate" ? caches.match("./") : undefined)))
  );
});
