// Cadenza Service Worker V220 — Partitura a pantalla completa real (Edge-to-Edge) y fondo sobrante adaptable Claro/Oscuro
const CACHE_NAME = "cadenza-runtime-v220";
const CORE_SHELL = ["./index.html", "./manifest.json", "./icons/icon-192.png?v=220"];
const VENDOR_ASSETS = [
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.min.js"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled(
        [...CORE_SHELL, ...VENDOR_ASSETS].map((url) =>
          fetch(url, { cache: "no-cache" })
            .then((res) => (res && res.ok ? cache.put(url, res.clone()) : null))
            .catch(() => null)
        )
      )
    )
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((k) => (k !== CACHE_NAME ? caches.delete(k) : Promise.resolve()))
        )
      )
      .then(() => self.clients.claim())
  );
});

function fetchWithTimeout(url, options = {}, timeoutMs = 2800) {
  return new Promise((resolve, reject) => {
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = setTimeout(() => {
      if (controller) controller.abort();
      reject(new Error("network-timeout"));
    }, timeoutMs);

    fetch(url, controller ? { ...options, signal: controller.signal } : options)
      .then((res) => {
        clearTimeout(timer);
        resolve(res);
      })
      .catch((err) => {
        clearTimeout(timer);
        reject(err);
      });
  });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // 1. Librerías externas (PDF.js, pdf-lib, Supabase JS, fuentes): Cache-First con actualización segura
  if (
    url.hostname.includes("cdnjs.cloudflare.com") ||
    url.hostname.includes("cdn.jsdelivr.net") ||
    url.hostname.includes("fonts.gstatic.com") ||
    url.hostname.includes("fonts.googleapis.com")
  ) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetchWithTimeout(req, {}, 5000)
          .then((res) => {
            if (res && res.ok) {
              const copy = res.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
            }
            return res;
          })
          .catch(() => cached || new Response("", { status: 504 }));
      })
    );
    return;
  }

  // 2. Código propio de Cadenza: Network-First con timeout de 2.8s para no colgar en datos móviles
  if (url.origin === self.location.origin) {
    const isNavigate = req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/");
    event.respondWith(
      fetchWithTimeout(req.url, { cache: "no-cache" }, 2800)
        .then((res) => {
          if (res && res.status === 200) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(async () => {
          const exact = await caches.match(req);
          if (exact) return exact;
          // Para CSS/JS/JSON: buscar ignorando ?v=NNN (NUNCA devolver index.html para un .js o .css)
          const loose = await caches.match(req, { ignoreSearch: true });
          if (loose) return loose;
          if (isNavigate) {
            const shell = await caches.match("./index.html", { ignoreSearch: true });
            if (shell) return shell;
          }
          return fetch(req.url).catch(() => new Response("", { status: 504 }));
        })
    );
  }
});
