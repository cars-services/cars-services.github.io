/* Сайты автосервисов — service worker: кэш оболочки и картинок.
   Важно: HTML не кэшируем. Один и тот же код обслуживает много сайтов
   (/garant-avto/, /go-serves/, ...), поэтому закэшированная страница легко
   показала бы чужой автосервис. Запросы к Supabase тоже не кэшируем:
   заявки и данные сайта должны быть свежими. */
const CACHE = "garant-shell-v34";

const PRECACHE = [
  "/styles.css",
  "/admin.html",
  "/admin-manifest.webmanifest",
  "/admin.css",
  "/admin.js",
  "/backend-config.js",
  "/backend.js",
  "/theme.js",
  "/app.js",
  "/motion.js",
  "/scene.js",
  "/assets/fonts/oswald-cyrillic.woff2",
  "/assets/fonts/onest-cyrillic.woff2",
  "/manifest.webmanifest",
  "/favicon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/icons/apple-touch-icon.png",
  "/assets/photos/hero-workshop.jpg",
  "/assets/photos/srv-diagnostic.jpg",
  "/assets/photos/srv-oil.jpg",
  "/assets/photos/srv-suspension.jpg",
  "/assets/photos/srv-alignment.jpg",
  "/assets/photos/srv-gearbox.jpg",
  "/assets/photos/srv-body.jpg"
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

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }

  /* Supabase и прочие чужие хосты — мимо кэша. */
  const isGoogleFont = /\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (url.origin !== location.origin && !isGoogleFont) return;

  /* Панель — устанавливаемое приложение: её оболочку держим в кэше,
     чтобы вход открывался и без сети. Данные всё равно только из сети. */
  if (req.mode === "navigate" && url.pathname === "/admin.html") {
    event.respondWith(
      fetch(req).catch(function () {
        return caches.match("/admin.html").then(function (cached) {
          return cached || new Response("Нет сети", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          });
        });
      })
    );
    return;
  }

  /* Страницы сайтов и регистрация — всегда из сети: содержимое зависит
     от адреса и от того, кто вошёл. */
  if (
    req.mode === "navigate" ||
    url.pathname.endsWith(".html") ||
    url.pathname === "/" ||
    url.pathname.endsWith("/claim.js")
  ) {
    event.respondWith(fetch(req));
    return;
  }

  /* Код и стили — сначала сеть: иначе после правки браузер покажет старый
     стиль и на секунду отрисует чужой сайт. Кэш остаётся запасным. */
  if (/\.(css|js)$/.test(url.pathname)) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  /* Статика: из кэша сразу, в фоне обновляем. */
  event.respondWith(
    caches.match(req).then((cached) => {
      const network = fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});
