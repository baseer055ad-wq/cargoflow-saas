/*
 * CargoFlow root service-worker kill switch.
 *
 * The previous static app registered a cache-first service worker at /sw.js
 * (root scope). That file no longer exists, so browsers that still have the
 * old worker never receive an update and keep serving stale cached pages.
 * This replacement deletes every cache, unregisters itself and reloads open
 * tabs so they reach the live server-gated /workspace route.
 */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
      await self.registration.unregister();
      const clients = await self.clients.matchAll({ type: "window" });
      for (const client of clients) {
        client.navigate(client.url).catch(() => {});
      }
    })(),
  );
});
