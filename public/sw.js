// Service worker de Kounachi : mode hors connexion minimal et sûr.
// - Seule la page publique /offline (sans aucune donnée privée) et ses fichiers
//   statiques sont mis en cache.
// - Les pages privées ne sont JAMAIS mises en cache : sans réseau, on affiche
//   la page de saisie hors connexion à la place.
const CACHE = "kounachi-offline-v2"; // nouvelle charte : l'ancien cache est supprimé à l'activation
const OFFLINE_URL = "/offline";

async function cacheOfflinePage() {
  const cache = await caches.open(CACHE);
  const response = await fetch(OFFLINE_URL, { credentials: "same-origin", cache: "no-store" });
  if (!response.ok || response.redirected) return;
  const html = await response.clone().text();
  await cache.put(OFFLINE_URL, response);
  const assets = [...html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+)"/g)].map((m) => m[1]);
  await Promise.all(assets.map((url) => cache.add(url).catch(() => undefined)));
}

self.addEventListener("install", (event) => {
  event.waitUntil(cacheOfflinePage().catch(() => undefined).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) if (name !== CACHE) await caches.delete(name);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          // Le cache a pu être vidé à la déconnexion : on le reconstitue en arrière-plan.
          event.waitUntil(
            caches.match(OFFLINE_URL).then((hit) => (hit ? undefined : cacheOfflinePage().catch(() => undefined))),
          );
          return response;
        })
        .catch(async () => (await caches.match(OFFLINE_URL)) || Response.error()),
    );
    return;
  }

  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(caches.match(request).then((hit) => hit || fetch(request)));
  }
});
