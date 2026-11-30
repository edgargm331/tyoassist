// sw.js — Service Worker Offline-First para TyO Assist (v64)
// Candado LFPDPPP: solo cachea archivos estáticos del mismo origen; CERO caché de API o POST.
// Al subir de versión (CACHE_NAME), el caché se renueva solo.
//
// v64:
// - La página solo se guarda si de verdad es HTML, y un JSON solo si el archivo es .json.
//   Si por error el servidor publica otra cosa (como pasó el 29 nov 2026 con el puente de
//   Gemini), la app guardada no se reemplaza y la instalación nueva no procede.
// - Solo "./" es obligatorio al instalar; manifest e íconos van como opcionales.
// - No se guardan respuestas redirigidas (Cloudflare redirige /index.html a /).

const CACHE_NAME = "tyo-assist-v65";
const CORE_ASSETS = ["./"];
const OPTIONAL_ASSETS = ["./index.html", "./manifest.json", "./icon.svg", "./icon-180.png", "./icon-192.png", "./icon-512.png", "./icon-maskable-192.png", "./icon-maskable-512.png", "./jspdf.umd.min.js", "./receta-escudo.jpg", "./receta-marca.jpg", "./receta-esquina.jpg"];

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

// ¿Se puede guardar esta respuesta? isPage = navegación o dirección de página ("/" o .html).
function isCacheable(urlLike, resp, isPage) {
  if (!resp || resp.status !== 200 || resp.type !== "basic" || resp.redirected) return false;
  let path = "";
  try { path = new URL(urlLike, self.location.href).pathname; } catch (_) { return false; }
  const type = String((resp.headers && resp.headers.get("Content-Type")) || "").toLowerCase();
  if (isPage || path.endsWith("/") || path.endsWith(".html")) return type.includes("text/html");
  if (type.includes("application/json") && !path.endsWith(".json")) return false;
  return true;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      for (const asset of CORE_ASSETS) {
        const resp = await fetch(asset, { cache: "no-cache" });
        if (!isCacheable(asset, resp, true)) throw new Error("La página principal no es la app: se conserva la versión guardada.");
        await cache.put(asset, resp);
      }
      await Promise.allSettled(
        OPTIONAL_ASSETS.map(async (asset) => {
          const resp = await fetch(asset, { cache: "no-cache" });
          if (isCacheable(asset, resp, false)) {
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
          .filter((k) => k.startsWith("tyo-assist-") && k !== CACHE_NAME)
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

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (!shouldCacheRequest(req)) return;
  const isPage = req.mode === "navigate";

  event.respondWith(
    caches.open(CACHE_NAME).then(async (cache) => {
      const cached = await cache.match(req, { ignoreSearch: true });

      const networkPromise = fetch(req)
        .then((resp) => {
          if (isCacheable(req.url, resp, isPage)) {
            cache.put(req, resp.clone());
          }
          return resp;
        })
        .catch(() => null);

      if (cached) {
        event.waitUntil(networkPromise);
        return cached;
      }

      const netResp = await networkPromise;
      if (netResp && !(isPage && !isCacheable(req.url, netResp, true) && (await cache.match("./")))) return netResp;

      if (isPage) {
        return (
          (await cache.match("./")) ||
          (await cache.match("./index.html")) ||
          new Response("TyO Assist sin conexión. Abre la app una vez con internet para completar el caché.", {
            status: 503,
            headers: { "Content-Type": "text/plain; charset=utf-8" }
          })
        );
      }

      return new Response("", { status: 504 });
    })
  );
});
