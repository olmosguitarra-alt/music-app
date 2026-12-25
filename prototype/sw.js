// Cadenza Service Worker V258 — Corrección Libreta de Estudio cuando SebastIAn está anclado lateralmente
const CACHE_NAME = "cadenza-runtime-v258";
const SHARE_INBOX_CACHE = "cadenza-share-inbox-v1";
const CORE_SHELL = [
  "./index.html",
  "./i18n.js?v=258",
  "./app.js?v=258",
  "./cadenza-cloud.js?v=258",
  "./styles.css?v=258",
  "./manifest.json?v=258",
  "./icons/icon-192.png?v=258",
  "./icons/apple-touch-icon-180.png?v=258"
];
const VENDOR_ASSETS = [
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js",
  "https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.4/dist/umd/supabase.min.js"
];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.allSettled([
        ...CORE_SHELL.map((url) =>
          fetch(url, { cache: "reload" })
            .then((res) => (res && res.ok ? cache.put(url, res.clone()) : null))
            .catch(() => null)
        ),
        ...VENDOR_ASSETS.map((url) =>
          caches.match(url).then((existing) => {
            if (existing) return cache.put(url, existing.clone());
            return fetch(url, { cache: "no-cache" })
              .then((res) => (res && res.ok ? cache.put(url, res.clone()) : null))
              .catch(() => null);
          })
        )
      ])
    )
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.map((k) =>
            k !== CACHE_NAME && k !== SHARE_INBOX_CACHE ? caches.delete(k) : Promise.resolve()
          )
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
  const url = new URL(req.url);

  // 0. Recepción de PDFs vía "Compartir → Cadenza" (Web Share Target POST)
  if (
    req.method === "POST" &&
    url.origin === self.location.origin &&
    url.pathname.endsWith("/share-target")
  ) {
    event.respondWith(
      (async () => {
        try {
          const formData = await req.formData();
          const rawEntries = [];
          for (const val of formData.getAll("pdfs")) {
            if (val && typeof val === "object" && typeof val.arrayBuffer === "function") {
              rawEntries.push(val);
            }
          }
          if (rawEntries.length === 0) {
            for (const val of formData.values()) {
              if (val && typeof val === "object" && typeof val.arrayBuffer === "function") {
                rawEntries.push(val);
              }
            }
          }
          const pdfEntries = rawEntries.filter((f) => {
            const name = String(f.name || "").toLowerCase();
            const type = String(f.type || "").toLowerCase();
            return type === "application/pdf" || name.endsWith(".pdf");
          });
          if (pdfEntries.length > 0) {
            const cache = await caches.open(SHARE_INBOX_CACHE);
            const stamp = Date.now();
            for (let i = 0; i < pdfEntries.length; i++) {
              const file = pdfEntries[i];
              const buf = await file.arrayBuffer();
              const safeName = encodeURIComponent(file.name || `partitura-${i + 1}.pdf`);
              const keyUrl = new URL(`./__cadenza_shared__/pdf-${stamp}-${i}.pdf`, self.location.href).href;
              const resp = new Response(buf, {
                headers: {
                  "Content-Type": "application/pdf",
                  "X-Cadenza-Filename": safeName,
                  "X-Cadenza-LastModified": String(file.lastModified || stamp)
                }
              });
              await cache.put(keyUrl, resp);
            }
          }
        } catch (_) {}
        return Response.redirect("./index.html?share_target=1", 303);
      })()
    );
    return;
  }

  if (req.method !== "GET") return;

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

  // 2. Código propio de Cadenza: Apertura instantánea desde caché (0 esperas en datos móviles)
  //    con actualización silenciosa en segundo plano y recarga directa cuando lleva ?_fresh=
  if (url.origin === self.location.origin) {
    const isNavigate = req.mode === "navigate" || url.pathname.endsWith(".html") || url.pathname.endsWith("/");
    const forceFresh = url.searchParams.has("_fresh");

    if (forceFresh) {
      event.respondWith(
        fetch(req.url, { cache: "reload" })
          .then((res) => {
            if (res && res.status === 200) {
              const copy = res.clone();
              const cleanKey = isNavigate ? "./index.html" : req;
              caches.open(CACHE_NAME).then((cache) => cache.put(cleanKey, copy)).catch(() => {});
            }
            return res;
          })
          .catch(async () => {
            if (isNavigate) {
              const shell = await caches.match("./index.html", { ignoreSearch: true });
              if (shell) return shell;
            }
            return (await caches.match(req, { ignoreSearch: true })) || new Response("", { status: 504 });
          })
      );
      return;
    }

    event.respondWith(
      (async () => {
        // Para archivos con ?v=NNN coincide solo si esa versión exacta ya está guardada;
        // para la navegación principal entrega el atril al instante y refresca en segundo plano
        const cached = isNavigate
          ? (await caches.match("./index.html", { ignoreSearch: true })) || (await caches.match(req))
          : await caches.match(req);

        if (cached) {
          if (isNavigate) {
            event.waitUntil(
              fetchWithTimeout("./index.html", { cache: "no-cache" }, 4000)
                .then((fresh) => {
                  if (fresh && fresh.status === 200) {
                    return caches.open(CACHE_NAME).then((cache) => cache.put("./index.html", fresh));
                  }
                })
                .catch(() => {})
            );
          }
          return cached;
        }

        try {
          const netRes = await fetchWithTimeout(req.url, { cache: "no-cache" }, 4500);
          if (netRes && netRes.status === 200) {
            const copy = netRes.clone();
            const key = isNavigate ? "./index.html" : req;
            caches.open(CACHE_NAME).then((cache) => cache.put(key, copy)).catch(() => {});
          }
          return netRes;
        } catch (_) {
          const loose = await caches.match(req, { ignoreSearch: true });
          if (loose) return loose;
          if (isNavigate) {
            const shell = await caches.match("./index.html", { ignoreSearch: true });
            if (shell) return shell;
          }
          return fetch(req.url).catch(() => new Response("", { status: 504 }));
        }
      })()
    );
  }
});
