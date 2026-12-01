/* ==========================================================================
   Cadenza Staff Editor — PERSISTENCIA OFFLINE (IndexedDB + fallback local)
   Autoguarda las partituras localmente sin servidores ($0) y conserva la
   última obra abierta para que un cierre inesperado nunca pierda notas.
   ========================================================================== */
const CzStorage = (() => {
  const DB_NAME = "cadenza-staff-editor-db";
  const DB_VER = 1;
  const STORE_SCORES = "scores";
  const STORE_META = "meta";
  const LS_KEY = "cadenza_editor_scores_fallback_v1";
  const LS_LAST = "cadenza_editor_last_id_v1";

  let db = null;
  let useFallback = false;

  function openDB() {
    if (db) return Promise.resolve(db);
    if (useFallback || typeof indexedDB === "undefined") {
      useFallback = true;
      return Promise.resolve(null);
    }
    return new Promise(resolve => {
      try {
        const req = indexedDB.open(DB_NAME, DB_VER);
        req.onupgradeneeded = () => {
          const d = req.result;
          if (!d.objectStoreNames.contains(STORE_SCORES)) d.createObjectStore(STORE_SCORES, { keyPath: "id" });
          if (!d.objectStoreNames.contains(STORE_META)) d.createObjectStore(STORE_META, { keyPath: "k" });
        };
        req.onsuccess = () => { db = req.result; resolve(db); };
        req.onerror = () => { useFallback = true; resolve(null); };
      } catch (e) {
        useFallback = true;
        resolve(null);
      }
    });
  }

  function lsRead() {
    try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}"); } catch (e) { return {}; }
  }
  function lsWrite(map) {
    try { localStorage.setItem(LS_KEY, JSON.stringify(map)); } catch (e) {}
  }

  function tx(storeName, mode, fn) {
    return openDB().then(d => {
      if (!d) return null;
      return new Promise((resolve, reject) => {
        const t = d.transaction(storeName, mode);
        const st = t.objectStore(storeName);
        const req = fn(st);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    });
  }

  function makeRecord(id, score, opts = {}) {
    const now = Date.now();
    return {
      id,
      category: opts.category || "created",
      createdAt: opts.createdAt || now,
      updatedAt: now,
      title: (score.metadata && score.metadata.title) || "Sin título",
      composer: (score.metadata && score.metadata.composer) || "",
      instrument: (score.metadata && score.metadata.instrument) || "piano",
      timeSignature: (score.metadata && score.metadata.timeSignature) || "4/4",
      key: (score.metadata && score.metadata.key) || "C",
      score: JSON.parse(JSON.stringify(score))
    };
  }

  async function list() {
    await openDB();
    let rows = [];
    if (useFallback) {
      rows = Object.values(lsRead());
    } else {
      rows = (await tx(STORE_SCORES, "readonly", st => st.getAll())) || [];
    }
    return rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  async function get(id) {
    await openDB();
    if (useFallback) return lsRead()[id] || null;
    return (await tx(STORE_SCORES, "readonly", st => st.get(id))) || null;
  }

  async function save(record) {
    await openDB();
    if (useFallback) {
      const map = lsRead();
      map[record.id] = record;
      lsWrite(map);
      return record;
    }
    await tx(STORE_SCORES, "readwrite", st => st.put(record));
    return record;
  }

  async function remove(id) {
    await openDB();
    if (useFallback) {
      const map = lsRead();
      delete map[id];
      lsWrite(map);
      return;
    }
    await tx(STORE_SCORES, "readwrite", st => st.delete(id));
  }

  async function duplicate(id) {
    const src = await get(id);
    if (!src) return null;
    const copyScore = JSON.parse(JSON.stringify(src.score));
    copyScore.metadata.title = (copyScore.metadata.title || "Sin título") + " (copia)";
    const newId = "doc-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const rec = makeRecord(newId, copyScore, { category: "created" });
    await save(rec);
    return rec;
  }

  async function getLastId() {
    await openDB();
    if (useFallback) return localStorage.getItem(LS_LAST) || null;
    const r = await tx(STORE_META, "readonly", st => st.get("lastOpenedId"));
    return r ? r.v : null;
  }

  async function setLastId(id) {
    await openDB();
    if (useFallback) { try { localStorage.setItem(LS_LAST, id || ""); } catch (e) {} return; }
    await tx(STORE_META, "readwrite", st => st.put({ k: "lastOpenedId", v: id }));
  }

  async function init() {
    const existing = await list();
    if (!existing.length) {
      const bach = makeRecord("doc-bach", CzModel.exampleScore(), { category: "modified" });
      await save(bach);
      await setLastId(bach.id);
      return { records: [bach], active: bach };
    }
    const lastId = await getLastId();
    const active = existing.find(r => r.id === lastId) || existing[0];
    return { records: existing, active };
  }

  function formatRelativeDate(ts) {
    if (!ts) return "";
    const d = new Date(ts), now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const hm = d.toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" });
    if (sameDay) return `Hoy · ${hm}`;
    return d.toLocaleDateString("es", { day: "2-digit", month: "short" }) + ` · ${hm}`;
  }

  return { init, list, get, save, remove, duplicate, getLastId, setLastId, makeRecord, formatRelativeDate };
})();
