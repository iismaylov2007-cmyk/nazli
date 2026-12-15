const CACHE_NAME = "examprep-pwa-v7";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./icons/icon.svg",
  "./css/styles.css",
  "./js/db.js",
  "./js/stats.js",
  "./js/rich-editor.js",
  "./js/docx-parser.js",
  "./js/ai-grader.js",
  "./js/study-tools.js",
  "./js/kahoot.js",
  "./js/journal.js",
  "./js/app.js",
  "./public_tests/manifest.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Живые API запросы (статистика, Kahoot, проверка ИИ) никогда не кэшируем в SW
  if (url.pathname.includes("/api/") || url.hostname.includes("api.github.com") || url.hostname.includes("googleapis.com")) {
    return;
  }

  // Стратегия Network-First с мгновенным откатом к кэшу при отсутствии интернета (метро / аудитория)
  event.respondWith(
    fetch(req)
      .then((networkResp) => {
        if (networkResp && networkResp.status === 200 && url.origin === self.location.origin) {
          const clone = networkResp.clone();
          caches.open(CACHE_NAME).then((cache) => {
            // Убираем query-параметры ?v=timestamp для файлов тестов, чтобы они находились в офлайне
            if (url.pathname.includes("/public_tests/")) {
              const cleanUrl = new URL(url.origin + url.pathname);
              cache.put(cleanUrl.toString(), clone.clone());
            }
            cache.put(req, clone);
          });
        }
        return networkResp;
      })
      .catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        if (url.pathname.includes("/public_tests/")) {
          const cleanMatch = await cache.match(url.origin + url.pathname);
          if (cleanMatch) return cleanMatch;
        }
        const exactMatch = await cache.match(req);
        if (exactMatch) return exactMatch;
        if (req.mode === "navigate") {
          return await cache.match("./index.html");
        }
        return new Response("Offline", { status: 503 });
      })
  );
});
