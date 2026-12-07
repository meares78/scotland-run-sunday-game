// Sunday Game service worker: shows push alerts and opens the right screen when one is tapped.
// iPhone home-screen apps can't be navigated from here, so the page is told where to go (and asks on start-up).
const NAV_CACHE = "sg-nav";
const PENDING = "/__pending-nav";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: "Sunday Game", body: event.data && event.data.text() }; }
  event.waitUntil(self.registration.showNotification(data.title || "Sunday Game", {
    body: data.body || "",
    icon: "/icons/icon-192.png",
    badge: "/icons/icon-192.png",
    data: { url: data.url || "/" },
  }));
});

async function savePending(path) {
  const cache = await caches.open(NAV_CACHE);
  await cache.put(PENDING, new Response(JSON.stringify({ path, at: Date.now() })));
}
async function takePending() {
  const cache = await caches.open(NAV_CACHE);
  const r = await cache.match(PENDING);
  if (!r) return null;
  await cache.delete(PENDING);
  const { path, at } = await r.json();
  return Date.now() - at < 5 * 60 * 1000 ? path : null;
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin);
  const path = target.pathname + target.search + target.hash;
  event.waitUntil((async () => {
    await savePending(path);
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const win = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (win) {
      try { await win.focus(); } catch {}
      win.postMessage({ type: "navigate", path });
      return;
    }
    await self.clients.openWindow(target.href);
  })());
});

// The page asks on start-up whether an alert sent it here.
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "pending-nav?") {
    event.waitUntil(takePending().then((path) => {
      if (path && event.source) event.source.postMessage({ type: "navigate", path });
    }));
  } else if (event.data && event.data.type === "nav-done") {
    event.waitUntil(caches.open(NAV_CACHE).then((c) => c.delete(PENDING)));
  }
});
