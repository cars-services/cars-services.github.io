/* Гарант авто — service worker: офлайн-кэш оболочки + кэш шрифтов/ресурсов.
   Запросы к Supabase не кэшируются: заявки и настройки должны быть свежими. */
const CACHE = "garant-avto-v7";

const PRECACHE = [
  "./",
  "index.html",
  "styles.css",
  "backend-config.js",
  "backend.js",
  "app.js",
  "admin.html",
  "admin.css",
  "admin.js",
  "manifest.webmanifest",
  "favicon.svg",
  "icons/icon-192.png",
  "icons/icon-512.png",
  "icons/icon-maskable-512.png",
  "icons/apple-touch-icon.png",
  "assets/photos/hero-workshop.jpg",
  "assets/photos/srv-diagnostic.jpg",
  "assets/photos/srv-oil.jpg",
  "assets/photos/srv-suspension.jpg",
  "assets/photos/srv-alignment.jpg",
  "assets/photos/srv-gearbox.jpg",
  "assets/photos/srv-body.jpg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function isApi(url) {
  return url.pathname === "/api" || url.pathname.startsWith("/api/");
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  /* API — только сеть, без кэша и без подмены ответов. */
  if (url.origin === location.origin && isApi(url)) {
    event.respondWith(fetch(req));
    return;
  }

  const isGoogleFont = /\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (url.origin !== location.origin && !isGoogleFont) return;

  /* Админка не должна отдаваться из кэша: иначе после смены пароля
     останется старая копия страницы. */
  if (url.pathname.endsWith("/admin.html") || url.pathname.endsWith("/admin.js")) {
    event.respondWith(fetch(req).catch(() => caches.match(req)));
    return;
  }

  // Навигация: сеть первым, офлайн — из кэша
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).catch(() =>
        caches.match("./").then((r) => r || caches.match("index.html"))
      )
    );
    return;
  }

  // Остальное: кэш первым, сеть в фон
  event.respondWith(
    caches.match(req).then((cached) => {
      const fetched = fetch(req)
        .then((res) => {
          if (res && (res.status === 200 || res.type === "opaque")) {
            const clone = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, clone));
          }
          return res;
        })
        .catch(() => cached);
      return cached || fetched;
    })
  );
});
