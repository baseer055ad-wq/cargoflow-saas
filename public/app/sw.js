/*
 * CargoFlow old-site service-worker kill switch.
 *
 * The previous static app registered a cache-first service worker at /app/sw.js.
 * Browsers check that URL for updates even when the old worker controls the
 * page. This replacement deletes the old cache, unregisters itself and reloads
 * open tabs so they reach the new server-gated /workspace route.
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
