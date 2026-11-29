// sw.js — Service Worker Offline-First para TyO Assist (v64)
// Candado LFPDPPP: solo cachea archivos estáticos del mismo origen; CERO caché de API o POST.
// build.py inserta la versión desde config.js: al subir de versión, el caché se renueva solo.
//
// Cambios v64:
// - CORE_ASSETS solo contiene "./": si falta un ícono o el manifest, la instalación ya no aborta.
// - index.html va en opcionales: Cloudflare redirige /index.html -> / y una respuesta
//   redirigida rompe la navegación offline si se sirve desde caché.
// - Navegación Network-First con espera de 2.5 s: si la red responde rápido, siempre tienes
//   la versión nueva; si la red es lenta, sirve el caché y la descarga sigue en segundo plano.
// - Si no hay caché todavía, espera a la red sin cortar (no devuelve 503 por red lenta).

const CACHE_NAME = "tyo-assist-v64";
const CACHE_PREFIXES = ["tyo-assist-", "resident-assist-"];
const NAV_TIMEOUT_MS = 2500;
const CORE_ASSETS = ["./"];
const OPTIONAL_ASSETS = [
  "./index.html",
  "./manifest.json",
  "./icon.svg",
  "./icon-180.png",
  "./icon-192.png",
  "./icon-512.png",
  "./icon-maskable-192.png",
  "./icon-maskable-512.png",
  "./jspdf.umd.min.js",
  "./receta-escudo.jpg",
  "./receta-marca.jpg",
  "./receta-esquina.jpg"
];

function shouldCacheRequest(request) {
  if (!request || request.method !== "GET") return false;
  let url;
  try {
    url = new URL(request.url);
  } catch (_) {
    return false;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.origin !== self.location.origin) return false;
  if (url.pathname.startsWith("/api/")) return false;
  return true;
}

function isCacheable(resp) {
  return Boolean(resp && resp.status === 200 && resp.type === "basic" && !resp.redirected);
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(CORE_ASSETS);
      await Promise.allSettled(
        OPTIONAL_ASSETS.map(async (asset) => {
          const resp = await fetch(asset, { cache: "no-cache" });
          if (isCacheable(resp)) {
            await cache.put(asset, resp);
          }
        })
      );
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => CACHE_PREFIXES.some((p) => k.startsWith(p)) && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

async function handleNavigate(event) {
  const req = event.request;
  const cache = await caches.open(CACHE_NAME);

  // La descarga NO se aborta: si tarda, termina en segundo plano y actualiza el caché.
  const networkPromise = fetch(req)
    .then((resp) => {
      if (isCacheable(resp)) {
        cache.put("./", resp.clone()).catch(() => {});
      }
      return resp;
    })
    .catch(() => null);

  const timeout = new Promise((resolve) => setTimeout(() => resolve(null), NAV_TIMEOUT_MS));
  const fast = await Promise.race([networkPromise, timeout]);
  if (fast && fast.ok) return fast;

  const cached =
    (await cache.match("./")) ||
    (await cache.match(req, { ignoreSearch: true })) ||
    (await cache.match("./index.html"));
  if (cached) return cached;

  // Primera visita sin caché: espera a la red aunque sea lenta.
  const late = await networkPromise;
  if (late) return late;

  return new Response("TyO Assist sin conexión. Abre la app una vez con internet para completar el caché.", {
    status: 503,
    headers: { "Content-Type": "text/plain; charset=utf-8" }
  });
}

async function handleStatic(event) {
  const req = event.request;
  const cache = await caches.open(CACHE_NAME);
  const cached = await cache.match(req, { ignoreSearch: true });

  const networkPromise = fetch(req)
    .then((resp) => {
      if (isCacheable(resp)) {
        cache.put(req, resp.clone()).catch(() => {});
      }
      return resp;
    })
    .catch(() => null);

  if (cached) {
    event.waitUntil(networkPromise);
    return cached;
  }
  return (await networkPromise) || new Response("", { status: 504 });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (!shouldCacheRequest(req)) return;
  if (req.mode === "navigate") {
    event.respondWith(handleNavigate(event));
    return;
  }
  event.respondWith(handleStatic(event));
});
