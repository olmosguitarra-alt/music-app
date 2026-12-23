/* ==========================================================================
   CONCEPTS × STAFFPAD × LINEARITY CURVE ENGINE (v5)
   PILOTO CON PDFs REALES EN TABLET/CELULAR (PDF.js + pdf-lib + IndexedDB)
   ========================================================================== */

// Configurar worker de PDF.js
if (window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

// Catálogo vacío inicial: solo tus PDFs reales cargados desde IndexedDB
const scores = [];

let libraryViewMode = "folio";
let currentClassification = "all";
let activeScore = null;
let activeWorkshopScoreId = null;
let selectedWorkshopPages = new Set([1, 2]);
let currentPdfDocInstance = null;
let currentPdfLoadingTask = null;
let pageNum = 1;

// ==========================================================================
// BASE DE DATOS PERSISTENTE EN TABLET (IndexedDB v3: Metadatos Ligeros + Blobs PDF Bajo Demanda)
// ==========================================================================
const DB_NAME = "AtrilRealPdfPilotDB";
const DB_VERSION = 3;
const STORE_NAME = "realPdfs";
const PDF_BLOBS_STORE = "pdfBlobs";
const ANNOTATIONS_IDB_STORE = "studyAnnotations";

// Límites seguros de almacenamiento y umbrales de advertencia
const PDF_MAX_FILE_SIZE_BYTES = 80 * 1024 * 1024; // 80 MB tope por PDF
const PDF_WARN_FILE_SIZE_BYTES = 35 * 1024 * 1024; // 35 MB aviso preventivo
const STORAGE_WARN_RATIO = 0.80; // 80% de cuota usada
const STORAGE_CRITICAL_RATIO = 0.92; // 92% de cuota usada (bloqueo seguro)

const cadenzaStorageState = {
  persisted: null,
  lastEstimate: null
};

function formatStorageBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function requestPersistentStorageIfAvailable() {
  try {
    if (navigator.storage && typeof navigator.storage.persisted === "function") {
      let already = await navigator.storage.persisted();
      if (!already && typeof navigator.storage.persist === "function") {
        already = await navigator.storage.persist();
      }
      cadenzaStorageState.persisted = Boolean(already);
      return cadenzaStorageState.persisted;
    }
  } catch (_) {}
  cadenzaStorageState.persisted = false;
  return false;
}

async function getStorageQuotaStatus() {
  try {
    if (navigator.storage && typeof navigator.storage.estimate === "function") {
      const est = await navigator.storage.estimate();
      const usage = Math.max(0, Number(est?.usage) || 0);
      const quota = Math.max(0, Number(est?.quota) || 0);
      const available = Math.max(0, quota - usage);
      const ratio = quota > 0 ? usage / quota : 0;
      const status = {
        supported: quota > 0,
        usage,
        quota,
        available,
        ratio,
        persisted: cadenzaStorageState.persisted
      };
      cadenzaStorageState.lastEstimate = status;
      return status;
    }
  } catch (_) {}
  return {
    supported: false,
    usage: 0,
    quota: 0,
    available: Infinity,
    ratio: 0,
    persisted: cadenzaStorageState.persisted
  };
}

async function checkStorageBeforePdfSave(incomingBytesLength, fileLabel = "el archivo") {
  const size = Math.max(0, Number(incomingBytesLength) || 0);
  if (size > PDF_MAX_FILE_SIZE_BYTES) {
    return {
      ok: false,
      code: "FILE_TOO_LARGE",
      message: `"${fileLabel}" pesa ${formatStorageBytes(size)} y supera el límite seguro de ${formatStorageBytes(PDF_MAX_FILE_SIZE_BYTES)} por PDF.`
    };
  }

  const quotaStatus = await getStorageQuotaStatus();
  let warning = null;

  if (size >= PDF_WARN_FILE_SIZE_BYTES) {
    warning = `"${fileLabel}" es grande (${formatStorageBytes(size)}). Se guardó correctamente, pero considera comprimirlo si notas lentitud.`;
  }

  if (quotaStatus.supported && quotaStatus.quota > 0) {
    const projectedUsage = quotaStatus.usage + size;
    const projectedRatio = projectedUsage / quotaStatus.quota;

    if (size > quotaStatus.available * 0.95 || projectedRatio >= STORAGE_CRITICAL_RATIO) {
      return {
        ok: false,
        code: "QUOTA_EXCEEDED",
        message: `Espacio casi lleno (${Math.round(quotaStatus.ratio * 100)}% usado · ${formatStorageBytes(quotaStatus.available)} libres). Libera partituras antes de guardar "${fileLabel}" (${formatStorageBytes(size)}).`
      };
    }

    if (projectedRatio >= STORAGE_WARN_RATIO) {
      warning = `Aviso de espacio: llevas ${Math.round(projectedRatio * 100)}% del almacenamiento usado (${formatStorageBytes(Math.max(0, quotaStatus.quota - projectedUsage))} libres).`;
    }
  }

  return { ok: true, warning };
}

function isQuotaExceededError(err) {
  if (!err) return false;
  const name = String(err.name || "");
  const msg = String(err.message || "");
  return (
    name === "QuotaExceededError" ||
    name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    err.code === 22 ||
    err.code === 1014 ||
    /quota/i.test(msg)
  );
}

function openPilotDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(PDF_BLOBS_STORE)) {
        db.createObjectStore(PDF_BLOBS_STORE, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(ANNOTATIONS_IDB_STORE)) {
        db.createObjectStore(ANNOTATIONS_IDB_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function normalizePdfBytesUint8(raw) {
  if (!raw) return null;
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (ArrayBuffer.isView(raw)) return new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  return null;
}

async function releaseCurrentPdfDocInstance() {
  const prevTask = currentPdfLoadingTask;
  const prevDoc = currentPdfDocInstance;
  currentPdfLoadingTask = null;
  currentPdfDocInstance = null;

  if (typeof pdfRenderedPageCache !== "undefined" && pdfRenderedPageCache?.clear) {
    pdfRenderedPageCache.clear();
  }

  if (prevDoc && typeof prevDoc.destroy === "function") {
    try {
      await prevDoc.destroy();
    } catch (_) {}
  } else if (prevTask && typeof prevTask.destroy === "function") {
    try {
      await prevTask.destroy();
    } catch (_) {}
  }
}

async function saveRealPdfToDb(scoreObj, explicitBytes = null) {
  if (!scoreObj || scoreObj.id == null) return { ok: false };

  const bytesToStore = normalizePdfBytesUint8(explicitBytes || scoreObj.pdfBytes);
  let storageWarning = null;

  if (bytesToStore) {
    const check = await checkStorageBeforePdfSave(
      bytesToStore.byteLength,
      scoreObj.clean || scoreObj.title || scoreObj.rawFilename || "PDF"
    );
    if (!check.ok) {
      const err = new Error(check.message);
      err.code = check.code;
      throw err;
    }
    storageWarning = check.warning;
  }

  const metaRecord = { ...scoreObj };
  delete metaRecord.pdfBytes;
  if (bytesToStore) {
    metaRecord.fileSize = bytesToStore.byteLength;
    metaRecord.hasPdfBlob = true;
  } else if (metaRecord.isRealPdf && metaRecord.hasPdfBlob === undefined) {
    metaRecord.hasPdfBlob = true;
  }
  metaRecord.storageUpdatedAt = Date.now();

  try {
    const db = await openPilotDb();
    await new Promise((resolve, reject) => {
      const stores = bytesToStore ? [STORE_NAME, PDF_BLOBS_STORE] : [STORE_NAME];
      const tx = db.transaction(stores, "readwrite");
      tx.objectStore(STORE_NAME).put(metaRecord);
      if (bytesToStore) {
        tx.objectStore(PDF_BLOBS_STORE).put({
          id: Number(scoreObj.id),
          bytes: bytesToStore,
          size: bytesToStore.byteLength,
          updatedAt: metaRecord.storageUpdatedAt
        });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error("Error de escritura en IndexedDB"));
      tx.onabort = () => reject(tx.error || new Error("Transacción cancelada en IndexedDB"));
    });

    // Mantener el objeto del catálogo ligero en RAM (sin retener pdfBytes)
    if (bytesToStore) {
      scoreObj.fileSize = bytesToStore.byteLength;
      scoreObj.hasPdfBlob = true;
    }
    scoreObj.storageUpdatedAt = metaRecord.storageUpdatedAt;
    if ("pdfBytes" in scoreObj) {
      delete scoreObj.pdfBytes;
    }

    if (storageWarning && typeof showPilotBanner === "function") {
      showPilotBanner(storageWarning, { duration: 7500 });
    }
    return { ok: true, warning: storageWarning };
  } catch (err) {
    if (isQuotaExceededError(err)) {
      const qErr = new Error(
        `No hay espacio suficiente en el dispositivo para guardar "${scoreObj.clean || scoreObj.title || "este PDF"}". Libera algunas partituras e inténtalo de nuevo.`
      );
      qErr.code = "QUOTA_EXCEEDED";
      throw qErr;
    }
    console.warn("IndexedDB save error:", err);
    throw err;
  }
}

async function loadRealPdfBytesFromDb(scoreId) {
  const numericId = Number(scoreId);
  if (!Number.isFinite(numericId)) return null;
  try {
    const db = await openPilotDb();
    // 1. Leer del store dedicado de binarios (v3)
    const blobRecord = await new Promise((resolve) => {
      const tx = db.transaction(PDF_BLOBS_STORE, "readonly");
      const req = tx.objectStore(PDF_BLOBS_STORE).get(numericId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
    if (blobRecord) {
      if (blobRecord.bytes) {
        const u8 = normalizePdfBytesUint8(blobRecord.bytes);
        if (u8) return u8;
      }
      if (blobRecord.blob instanceof Blob) {
        return new Uint8Array(await blobRecord.blob.arrayBuffer());
      }
    }

    // 2. Respaldo legacy v2: si aún hubiera pdfBytes incrustados en realPdfs
    const legacyRecord = await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(numericId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    });
    if (legacyRecord && legacyRecord.pdfBytes) {
      const u8 = normalizePdfBytesUint8(legacyRecord.pdfBytes);
      if (u8) return u8;
    }
    return null;
  } catch (err) {
    console.warn("IndexedDB load bytes warning:", err);
    return null;
  }
}

async function migrateLegacyPdfRecordToBlobStore(db, item) {
  const bytes = normalizePdfBytesUint8(item?.pdfBytes);
  if (!bytes) return item;

  const lightItem = { ...item };
  delete lightItem.pdfBytes;
  lightItem.fileSize = bytes.byteLength;
  lightItem.hasPdfBlob = true;
  lightItem.storageUpdatedAt = lightItem.storageUpdatedAt || Date.now();

  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_NAME, PDF_BLOBS_STORE], "readwrite");
      tx.objectStore(PDF_BLOBS_STORE).put({
        id: Number(lightItem.id),
        bytes,
        size: bytes.byteLength,
        updatedAt: lightItem.storageUpdatedAt
      });
      tx.objectStore(STORE_NAME).put(lightItem);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch (err) {
    console.warn(`Migración v2->v3 omitida para obra ${lightItem.id}:`, err);
  }
  return lightItem;
}

async function loadSavedPdfsFromDb() {
  try {
    const db = await openPilotDb();
    const saved = await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });

    for (const rawItem of saved) {
      let item = rawItem;
      if (item && item.pdfBytes) {
        item = await migrateLegacyPdfRecordToBlobStore(db, item);
      } else if (item && item.isRealPdf && item.hasPdfBlob === undefined) {
        item.hasPdfBlob = true;
      }
      if (item && !scores.some((s) => s.id === item.id)) {
        scores.unshift(item);
      }
    }
    if (!activeScore && scores.length > 0) {
      activeScore = scores[0];
    }
    return saved.length;
  } catch {
    return 0;
  }
}

async function deleteRealPdfFromDb(scoreId) {
  const numericId = Number(scoreId);
  if (!Number.isFinite(numericId)) return;
  try {
    const db = await openPilotDb();
    return new Promise((resolve) => {
      const tx = db.transaction([STORE_NAME, PDF_BLOBS_STORE], "readwrite");
      tx.objectStore(STORE_NAME).delete(numericId);
      tx.objectStore(PDF_BLOBS_STORE).delete(numericId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    return;
  }
}

function scoreHasStudyAnnotations(scoreId) {
  const prefix = `${Number(scoreId)}:`;
  const hasStrokes =
    typeof studyPageStrokes === "object" &&
    studyPageStrokes &&
    Object.keys(studyPageStrokes).some(
      (k) => k.startsWith(prefix) && Array.isArray(studyPageStrokes[k]) && studyPageStrokes[k].length > 0
    );
  if (hasStrokes) return true;
  const hasMolds =
    typeof studyPageMoldItems === "object" &&
    studyPageMoldItems &&
    Object.keys(studyPageMoldItems).some(
      (k) => k.startsWith(prefix) && Array.isArray(studyPageMoldItems[k]) && studyPageMoldItems[k].length > 0
    );
  if (hasMolds) return true;
  if (typeof studyBookmarks === "object" && studyBookmarks && studyBookmarks[scoreId]) {
    const bm = studyBookmarks[scoreId];
    if ((bm instanceof Set && bm.size > 0) || (Array.isArray(bm) && bm.length > 0)) {
      return true;
    }
  }
  return false;
}

async function purgeScoreReferences(scoreId, { removeAnnotations = false } = {}) {
  const id = Number(scoreId);
  const strId = String(id);
  const prefix = `${id}:`;

  if (typeof activeScore !== "undefined" && activeScore && Number(activeScore.id) === id) {
    await releaseCurrentPdfDocInstance();
    activeScore = null;
    pageNum = 1;
  }

  favoriteScoreIds.delete(id);
  programsState.list.forEach((p) => {
    p.scoreIds = p.scoreIds.filter((sid) => Number(sid) !== id);
  });

  if (typeof recentScoreTimes === "object" && recentScoreTimes && strId in recentScoreTimes) {
    delete recentScoreTimes[strId];
    try {
      localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(recentScoreTimes));
    } catch (_) {}
  }

  try {
    const metaMap = JSON.parse(localStorage.getItem(SCORES_META_STORAGE_KEY) || "{}");
    if (strId in metaMap) {
      delete metaMap[strId];
      localStorage.setItem(SCORES_META_STORAGE_KEY, JSON.stringify(metaMap));
    }
  } catch (_) {}

  try {
    const rawLast = localStorage.getItem("cadenza_last_studied");
    if (rawLast) {
      const parsedLast = JSON.parse(rawLast);
      if (parsedLast && String(parsedLast.pdfId) === strId) {
        localStorage.removeItem("cadenza_last_studied");
      }
    }
  } catch (_) {}

  try {
    const rawSess = localStorage.getItem(LAST_SESSION_STORAGE_KEY);
    if (rawSess) {
      const parsedSess = JSON.parse(rawSess);
      if (parsedSess && String(parsedSess.pdfId) === strId) {
        localStorage.removeItem(LAST_SESSION_STORAGE_KEY);
      }
    }
  } catch (_) {}

  if (removeAnnotations) {
    let annChanged = false;
    if (typeof studyPageStrokes === "object" && studyPageStrokes) {
      Object.keys(studyPageStrokes).forEach((k) => {
        if (k.startsWith(prefix)) {
          delete studyPageStrokes[k];
          annChanged = true;
        }
      });
    }
    if (typeof studyPageMoldItems === "object" && studyPageMoldItems) {
      Object.keys(studyPageMoldItems).forEach((k) => {
        if (k.startsWith(prefix)) {
          delete studyPageMoldItems[k];
          annChanged = true;
        }
      });
    }
    if (annChanged && typeof persistStudyAnnotationsToStorage === "function") {
      persistStudyAnnotationsToStorage();
    }

    if (typeof studyBookmarks === "object" && studyBookmarks && (id in studyBookmarks || strId in studyBookmarks)) {
      delete studyBookmarks[id];
      delete studyBookmarks[strId];
      if (typeof saveStudyBookmarksToStorage === "function") {
        saveStudyBookmarksToStorage();
      }
    }

    if (typeof rehearsalPassagesByScore === "object" && rehearsalPassagesByScore && strId in rehearsalPassagesByScore) {
      delete rehearsalPassagesByScore[strId];
      if (typeof saveRehearsalPassagesState === "function") {
        saveRehearsalPassagesState();
      }
    }
  }
}

async function deleteScoreFromLibrary(scoreId) {
  const id = Number(scoreId);
  const idx = scores.findIndex((s) => s.id === id);
  if (idx === -1) return;
  const target = scores[idx];
  const label = target.clean || target.title;
  const ok = await openCadenzaConfirm({
    title: "Eliminar obra",
    message: `¿Eliminar "${label}" de tu biblioteca?`,
    confirmLabel: "Eliminar",
    danger: true
  });
  if (!ok) return;

  scores.splice(idx, 1);
  if (target.isRealPdf) {
    await deleteRealPdfFromDb(id);
  }
  await purgeScoreReferences(id, { removeAnnotations: false });
  saveFavoritesState();
  saveProgramsState();

  refreshDynamicLibraryFilters();
  renderLibrary();
  renderSetlistDrawer();
  refreshSettingsStorageWidget();
  showCadenzaToast(`"${label}" eliminada de tu biblioteca`, { duration: 3000 });
}

// ==========================================================================
// IMPORTADOR INTELIGENTE DE PDFs REALES DESDE LA TABLET O CELULAR
// ==========================================================================
function inferMusicMetadataFromFilename(rawFilename) {
  const nameNoExt = rawFilename.replace(/\.pdf$/i, "");
  const cleanStr = nameNoExt
    .replace(/^\(Partition.*?\)\s*-?\s*/i, "")
    .replace(/\[.*?free-scores.*?\]/gi, "")
    .replace(/\b(?:IMSLP|PMLP)\d+[-_]?/gi, "")
    .replace(/^[!0-9_\-\s]+/, "")
    .replace(/[_]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();

  const lower = rawFilename.toLowerCase();
  let composer = "Compositor por clasificar";
  let period = "Siglo XX";
  let group = "Guitarra Sola";

  const catalogRules = [
    { match: ["bach", "bwv"], composer: "J. S. Bach (1685–1750)", period: "Barroco" },
    { match: ["weiss"], composer: "Sylvius Leopold Weiss (1687–1750)", period: "Barroco" },
    { match: ["scarlatti"], composer: "Domenico Scarlatti (1685–1757)", period: "Barroco" },
    { match: ["vivaldi"], composer: "Antonio Vivaldi (1678–1741)", period: "Barroco" },
    { match: ["milan", "milán", "narvaez", "narváez", "mudarra", "dowland"], composer: "Repertorio Renacentista", period: "Renacimiento" },
    { match: ["sor", "giuliani", "aguado", "carcassi", "coste", "paganini"], composer: "Fernando Sor / Escuela Clásica", period: "Clasicismo" },
    { match: ["tarrega", "tárrega", "albeniz", "albéniz", "granados", "llobet", "barrios", "mertz"], composer: "Francisco Tárrega / Romanticismo", period: "Romanticismo" },
    { match: ["ponce"], composer: "Manuel M. Ponce (1882–1948)", period: "Siglo XX" },
    { match: ["brouwer"], composer: "Leo Brouwer (n. 1939)", period: "Siglo XX" },
    { match: ["villa-lobos", "villalobos"], composer: "Heitor Villa-Lobos (1887–1959)", period: "Siglo XX" },
    { match: ["piazzolla"], composer: "Astor Piazzolla (1921–1992)", period: "Siglo XX" },
    { match: ["rodrigo", "aranjuez"], composer: "Joaquín Rodrigo (1901–1999)", period: "Siglo XX" },
    { match: ["turina", "torroba", "castelnuovo", "tansman", "takemitsu", "dyens"], composer: "Repertorio Siglo XX", period: "Siglo XX" }
  ];

  for (const rule of catalogRules) {
    if (rule.match.some((kw) => lower.includes(kw))) {
      composer = rule.composer;
      period = rule.period;
      break;
    }
  }

  if (lower.includes("duo") || lower.includes("dúo") || lower.includes("flute") || lower.includes("flauta") || lower.includes("cuarteto") || lower.includes("chamber")) {
    group = "Dúo / Cámara";
  } else if (lower.includes("concierto") || lower.includes("concerto") || lower.includes("orquesta") || lower.includes("orchestra")) {
    group = "Guitarra y Orquesta";
  }

  const finalTitle = cleanStr.length > 2 ? cleanStr : nameNoExt;
  const searchEncoded = encodeURIComponent(`${composer.split("(")[0]} ${finalTitle} guitar`);

  return {
    title: finalTitle,
    composer,
    period,
    group,
    aiData: {
      history: `Partitura PDF importada directamente de tu tablet (${rawFilename}). Clasificada automáticamente en el periodo ${period} bajo la autoría asociada a ${composer}.`,
      theory: `Obra catalogada para dotación de ${group}. Puedes utilizar Editar PDF para extraer movimientos individuales o limpiar páginas sobrantes.`,
      performance: `Abre esta partitura tocando su tarjeta para estudiarla en Hoja Parada a pantalla completa, escribir digitaciones con tu lápiz óptico y convertirlas a letra de molde.`,
      links: [
        { label: `▶ YouTube: Buscar interpretaciones de "${finalTitle}"`, url: `https://www.youtube.com/results?search_query=${searchEncoded}` },
        { label: `🏛️ IMSLP / Web: Buscar ediciones históricas de "${finalTitle}"`, url: `https://www.google.com/search?q=IMSLP+${searchEncoded}` }
      ]
    }
  };
}

async function generatePdfThumbnailDataUrl(pdfBytes) {
  if (!window.pdfjsLib || !pdfBytes) return null;
  let pdfDoc = null;
  let loadingTask = null;
  try {
    loadingTask = window.pdfjsLib.getDocument({ data: pdfBytes.slice(0) });
    pdfDoc = await loadingTask.promise;
    const page = await pdfDoc.getPage(1);
    const viewport = page.getViewport({ scale: 0.6 });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport }).promise;
    const thumbUrl = canvas.toDataURL("image/jpeg", 0.82);
    const numPages = pdfDoc.numPages;
    canvas.width = 0;
    canvas.height = 0;
    return { thumbUrl, numPages };
  } catch (e) {
    console.warn("Error renderizando miniatura PDF:", e);
    return null;
  } finally {
    if (pdfDoc && typeof pdfDoc.destroy === "function") {
      try {
        await pdfDoc.destroy();
      } catch (_) {}
    } else if (loadingTask && typeof loadingTask.destroy === "function") {
      try {
        await loadingTask.destroy();
      } catch (_) {}
    }
  }
}

// ==========================================================================
// BLOQUE 2: IMPORTADOR INTELIGENTE (VALIDACIÓN, DUPLICADOS, PROGRESO Y DRAG & DROP)
// ==========================================================================
let lastGeneratedScoreId = 0;
function generateUniqueScoreId() {
  const now = Date.now();
  lastGeneratedScoreId = now > lastGeneratedScoreId ? now : lastGeneratedScoreId + 1;
  return lastGeneratedScoreId;
}

function hasPdfMagicHeader(uint8) {
  if (!uint8 || uint8.byteLength < 5) return false;
  const maxScan = Math.min(uint8.byteLength - 4, 1024);
  for (let i = 0; i <= maxScan; i++) {
    if (
      uint8[i] === 0x25 && // %
      uint8[i + 1] === 0x50 && // P
      uint8[i + 2] === 0x44 && // D
      uint8[i + 3] === 0x46 && // F
      uint8[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

async function computePdfContentHash(uint8) {
  if (!uint8 || !uint8.byteLength) return "";
  try {
    if (window.crypto && window.crypto.subtle && typeof window.crypto.subtle.digest === "function") {
      const digest = await window.crypto.subtle.digest("SHA-256", uint8);
      const bytes = new Uint8Array(digest);
      let hex = "";
      for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, "0");
      }
      return `sha256:${hex}`;
    }
  } catch (_) {}

  // Fallback rápido y determinista si no hay crypto.subtle (ej. HTTP no-localhost)
  let h = 2166136261;
  const len = uint8.byteLength;
  const step = Math.max(1, Math.floor(len / 4096));
  for (let i = 0; i < len; i += step) {
    h ^= uint8[i];
    h = Math.imul(h, 16777619);
  }
  return `fnv:${len}:${(h >>> 0).toString(16)}`;
}

async function inspectPdfBytesForImport(uint8) {
  if (!uint8 || uint8.byteLength === 0) {
    return { ok: false, errorCode: "EMPTY", errorMessage: "Archivo vacío (0 bytes)" };
  }
  if (!hasPdfMagicHeader(uint8)) {
    return { ok: false, errorCode: "NOT_PDF", errorMessage: "No es un archivo PDF válido" };
  }
  if (!window.pdfjsLib) {
    return { ok: true, thumbUrl: null, numPages: 1 };
  }

  let pdfDoc = null;
  let loadingTask = null;
  try {
    loadingTask = window.pdfjsLib.getDocument({ data: uint8.slice(0) });
    pdfDoc = await loadingTask.promise;
    const numPages = Math.max(1, pdfDoc.numPages || 1);
    let thumbUrl = null;
    try {
      const page = await pdfDoc.getPage(1);
      const viewport = page.getViewport({ scale: 0.6 });
      const canvas = document.createElement("canvas");
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      const ctx = canvas.getContext("2d");
      await page.render({ canvasContext: ctx, viewport }).promise;
      thumbUrl = canvas.toDataURL("image/jpeg", 0.82);
      canvas.width = 0;
      canvas.height = 0;
    } catch (_) {}
    return { ok: true, thumbUrl, numPages };
  } catch (err) {
    const name = String(err?.name || "");
    const msg = String(err?.message || "");
    if (name === "PasswordException" || /password/i.test(msg)) {
      return { ok: false, errorCode: "PASSWORD", errorMessage: "Protegido con contraseña" };
    }
    return { ok: false, errorCode: "CORRUPT", errorMessage: "PDF dañado o ilegible" };
  } finally {
    if (pdfDoc && typeof pdfDoc.destroy === "function") {
      try {
        await pdfDoc.destroy();
      } catch (_) {}
    } else if (loadingTask && typeof loadingTask.destroy === "function") {
      try {
        await loadingTask.destroy();
      } catch (_) {}
    }
  }
}

function normalizeNameForDupCheck(str) {
  return String(str || "")
    .replace(/\.pdf$/i, "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function findDuplicateScoreForImport(file, contentHash, inferredTitle) {
  const realScores = scores.filter((s) => s && s.isRealPdf);
  if (contentHash) {
    const exactMatch = realScores.find((s) => s.contentHash && s.contentHash === contentHash);
    if (exactMatch) return { score: exactMatch, matchType: "exact" };
  }

  const incomingRawLower = String(file?.name || "").trim().toLowerCase();
  const incomingNorm = normalizeNameForDupCheck(inferredTitle || file?.name);

  for (const s of realScores) {
    const existingRawLower = String(s.rawFilename || "").trim().toLowerCase();
    if (incomingRawLower && existingRawLower && incomingRawLower === existingRawLower) {
      return { score: s, matchType: "name" };
    }
    const existingNorm = normalizeNameForDupCheck(s.clean || s.title);
    if (incomingNorm && existingNorm && incomingNorm === existingNorm) {
      return { score: s, matchType: "name" };
    }
  }
  return null;
}

let pdfImportInProgress = false;
let pdfImportCancelRequested = false;
let pdfImportAutoCloseTimer = null;
let pdfDuplicatePromptResolver = null;

function showPdfImportProgress(totalFiles) {
  const card = document.getElementById("pdfImportProgressCard");
  if (!card) return;
  if (pdfImportAutoCloseTimer) {
    clearTimeout(pdfImportAutoCloseTimer);
    pdfImportAutoCloseTimer = null;
  }
  const titleEl = document.getElementById("pdfImportProgressTitle");
  const fileEl = document.getElementById("pdfImportProgressFile");
  const barEl = document.getElementById("pdfImportProgressBar");
  const cancelBtn = document.getElementById("btnCancelPdfImport");
  const closeBtn = document.getElementById("btnClosePdfImportCard");
  const issuesEl = document.getElementById("pdfImportIssuesList");

  if (titleEl) {
    titleEl.textContent =
      totalFiles === 1 ? "Importando 1 PDF..." : `Importando 1 de ${totalFiles}...`;
  }
  if (fileEl) fileEl.textContent = "Validando archivo...";
  if (barEl) barEl.style.width = "4%";
  if (cancelBtn) {
    cancelBtn.disabled = false;
    cancelBtn.textContent = "Cancelar";
    cancelBtn.classList.remove("hidden");
  }
  if (closeBtn) closeBtn.classList.add("hidden");
  if (issuesEl) {
    issuesEl.innerHTML = "";
    issuesEl.classList.add("hidden");
  }
  card.classList.remove("hidden");
}

function updatePdfImportProgress(currentIndex, totalFiles, filename, stageLabel = "") {
  const titleEl = document.getElementById("pdfImportProgressTitle");
  const fileEl = document.getElementById("pdfImportProgressFile");
  const barEl = document.getElementById("pdfImportProgressBar");
  const shownIdx = Math.min(totalFiles, currentIndex + 1);
  if (titleEl) {
    titleEl.textContent =
      totalFiles === 1 ? "Importando PDF..." : `Importando ${shownIdx} de ${totalFiles}...`;
  }
  if (fileEl) {
    fileEl.textContent = stageLabel ? `${filename} · ${stageLabel}` : filename;
  }
  if (barEl) {
    const pct = Math.max(5, Math.min(98, Math.round((currentIndex / Math.max(1, totalFiles)) * 100)));
    barEl.style.width = `${pct}%`;
  }
}

function finishPdfImportProgress({ imported, replaced, skipped, errors, cancelled }) {
  const card = document.getElementById("pdfImportProgressCard");
  if (!card) return;
  const titleEl = document.getElementById("pdfImportProgressTitle");
  const fileEl = document.getElementById("pdfImportProgressFile");
  const barEl = document.getElementById("pdfImportProgressBar");
  const cancelBtn = document.getElementById("btnCancelPdfImport");
  const closeBtn = document.getElementById("btnClosePdfImportCard");
  const issuesEl = document.getElementById("pdfImportIssuesList");

  const parts = [];
  if (imported > 0) parts.push(`${imported} ${imported === 1 ? "importado" : "importados"}`);
  if (replaced > 0) parts.push(`${replaced} ${replaced === 1 ? "reemplazado" : "reemplazados"}`);
  if (skipped > 0) parts.push(`${skipped} ${skipped === 1 ? "omitido" : "omitidos"}`);
  if (errors.length > 0) parts.push(`${errors.length} con error`);

  if (titleEl) {
    if (cancelled) titleEl.textContent = "Importación cancelada";
    else if (errors.length > 0 && imported === 0 && replaced === 0) titleEl.textContent = "No se pudo importar";
    else titleEl.textContent = "Importación completada";
  }
  if (fileEl) {
    fileEl.textContent = parts.length > 0 ? parts.join(" · ") : "Sin cambios en la biblioteca.";
  }
  if (barEl) barEl.style.width = "100%";
  if (cancelBtn) cancelBtn.classList.add("hidden");
  if (closeBtn) closeBtn.classList.remove("hidden");

  if (issuesEl) {
    if (errors.length > 0) {
      issuesEl.innerHTML = errors
        .slice(0, 8)
        .map(
          (msg) =>
            `<div class="pdf-imp-issue-row"><span class="pdf-imp-issue-dot">•</span><span>${escapeHtmlSafe(msg)}</span></div>`
        )
        .join("");
      if (errors.length > 8) {
        issuesEl.innerHTML += `<div class="pdf-imp-issue-row"><span class="pdf-imp-issue-dot">•</span><span>y ${errors.length - 8} avisos más...</span></div>`;
      }
      issuesEl.classList.remove("hidden");
    } else {
      issuesEl.innerHTML = "";
      issuesEl.classList.add("hidden");
    }
  }

  if (errors.length === 0 && !cancelled) {
    pdfImportAutoCloseTimer = setTimeout(() => {
      closePdfImportProgressCard();
    }, 4500);
  }
}

function escapeHtmlSafe(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function cancelActivePdfImport() {
  if (!pdfImportInProgress) return;
  pdfImportCancelRequested = true;
  const cancelBtn = document.getElementById("btnCancelPdfImport");
  if (cancelBtn) {
    cancelBtn.disabled = true;
    cancelBtn.textContent = "Cancelando...";
  }
  // Si el modal de duplicados estaba esperando respuesta, resolver como omitir
  if (pdfDuplicatePromptResolver) {
    resolvePdfDuplicateDecision("skip");
  }
}

function closePdfImportProgressCard() {
  if (pdfImportAutoCloseTimer) {
    clearTimeout(pdfImportAutoCloseTimer);
    pdfImportAutoCloseTimer = null;
  }
  document.getElementById("pdfImportProgressCard")?.classList.add("hidden");
}

function promptPdfDuplicateDecision({ file, existingScore, matchType, remainingCount }) {
  const backdrop = document.getElementById("pdfDuplicateModalBackdrop");
  if (!backdrop) return Promise.resolve({ action: "copy", applyToAll: false });

  const reasonEl = document.getElementById("pdfDupReason");
  const incNameEl = document.getElementById("pdfDupIncomingName");
  const incMetaEl = document.getElementById("pdfDupIncomingMeta");
  const exNameEl = document.getElementById("pdfDupExistingName");
  const exMetaEl = document.getElementById("pdfDupExistingMeta");
  const applyWrap = document.getElementById("pdfDupApplyAllWrap");
  const applyCheck = document.getElementById("pdfDupApplyAllCheck");

  if (reasonEl) {
    reasonEl.textContent =
      matchType === "exact"
        ? "Este PDF es idéntico a una partitura que ya está en tu biblioteca."
        : "Ya existe una partitura con el mismo nombre en tu biblioteca.";
  }
  if (incNameEl) incNameEl.textContent = file.name;
  if (incMetaEl) incMetaEl.textContent = formatStorageBytes(file.size);
  if (exNameEl) exNameEl.textContent = existingScore.clean || existingScore.title || existingScore.rawFilename || "Partitura";
  if (exMetaEl) {
    const exParts = [
      existingScore.pages || (existingScore.pageCount ? `${existingScore.pageCount} págs.` : ""),
      existingScore.fileSize ? formatStorageBytes(existingScore.fileSize) : ""
    ].filter(Boolean);
    exMetaEl.textContent = exParts.join(" · ");
  }
  if (applyCheck) applyCheck.checked = false;
  if (applyWrap) applyWrap.classList.toggle("hidden", remainingCount <= 1);

  backdrop.classList.remove("hidden");

  return new Promise((resolve) => {
    pdfDuplicatePromptResolver = resolve;
  });
}

function resolvePdfDuplicateDecision(action) {
  const backdrop = document.getElementById("pdfDuplicateModalBackdrop");
  const applyCheck = document.getElementById("pdfDupApplyAllCheck");
  const applyToAll = Boolean(applyCheck && applyCheck.checked);
  if (backdrop) backdrop.classList.add("hidden");

  const resolver = pdfDuplicatePromptResolver;
  pdfDuplicatePromptResolver = null;
  if (resolver) {
    resolver({ action: action || "skip", applyToAll });
  }
}

function ensureAndAttachScoresToProgram(programName, scoreIds) {
  const cleanName = String(programName || "").trim();
  if (!cleanName || !Array.isArray(scoreIds) || scoreIds.length === 0) return null;
  if (!programsState || !Array.isArray(programsState.list)) return null;

  const lower = cleanName.toLowerCase();
  let prog = programsState.list.find(
    (p) => p && String(p.name || "").trim().toLowerCase() === lower
  );
  if (!prog) {
    prog = {
      id: `prog-${Date.now()}`,
      name: cleanName,
      scoreIds: [],
      pinned: false,
      updatedAt: Date.now()
    };
    programsState.list.push(prog);
  }

  let added = 0;
  for (const sid of scoreIds) {
    const numId = Number(sid);
    if (Number.isFinite(numId) && !prog.scoreIds.includes(numId)) {
      prog.scoreIds.push(numId);
      added++;
    }
  }
  prog.updatedAt = Date.now();
  saveProgramsState();
  if (typeof refreshProgramRecentSnapshot === "function") {
    refreshProgramRecentSnapshot();
  }
  return { prog, added };
}

function isSupportedImageFile(file) {
  if (!file) return false;
  const type = String(file.type || "").toLowerCase();
  if (type === "image/jpeg" || type === "image/jpg" || type === "image/png" || type === "image/webp") {
    return true;
  }
  const name = String(file.name || "").toLowerCase();
  return /\.(jpe?g|png|webp)$/i.test(name);
}

async function openImagesToPdfStudio(imageFiles) {
  const validImages = Array.from(imageFiles || []).filter(isSupportedImageFile);
  if (validImages.length === 0) return;

  // Orden natural por nombre para respetar numeración de páginas (pag1.jpg, pag2.jpg, pag10.jpg)
  validImages.sort((a, b) =>
    String(a.name || "").localeCompare(String(b.name || ""), undefined, { numeric: true, sensitivity: "base" })
  );

  // Sugerir título limpio si el archivo no es un nombre genérico de cámara o WhatsApp
  let suggestedTitle = "";
  const firstName = String(validImages[0]?.name || "").replace(/\.(jpe?g|png|webp)$/i, "").trim();
  const isGenericPhotoName = /^(img|pxl|dsc|photo|foto|screenshot|captura|whatsapp[\s_-]*image|signal|image|\d{6,})/i.test(firstName);
  if (firstName.length > 2 && !isGenericPhotoName) {
    suggestedTitle = firstName.replace(/[_-]+/g, " ").replace(/\s{2,}/g, " ").trim();
  }

  openPdfScanModal("newdoc", suggestedTitle);
  await handlePdfScanCameraFiles(validImages);
}

async function handleRealPdfUpload(fileList, opts = {}) {
  if (!fileList || fileList.length === 0) return;

  const allSelected = Array.from(fileList);
  const imageFiles = allSelected.filter(isSupportedImageFile);
  const nonImageFiles = allSelected.filter((f) => !isSupportedImageFile(f));

  // Si el usuario eligió solo fotos (JPG/PNG/WEBP), abrir directo el estudio de conversión a PDF
  if (imageFiles.length > 0 && nonImageFiles.length === 0) {
    const fileInp = document.getElementById("realPdfFileInput");
    if (fileInp) fileInp.value = "";
    await openImagesToPdfStudio(imageFiles);
    return;
  }

  if (pdfImportInProgress) {
    showPilotBanner("Ya hay una importación en curso. Espera a que termine o cancélala primero.");
    return;
  }

  const files = nonImageFiles;
  const total = files.length;
  const targetProgramName = opts && opts.targetProgramName ? String(opts.targetProgramName).trim() : "";
  pdfImportInProgress = true;
  pdfImportCancelRequested = false;

  let imported = 0;
  let replaced = 0;
  let skipped = 0;
  const errors = [];
  const affectedScoreIds = [];
  let batchDuplicateAction = null;

  showPdfImportProgress(total);

  try {
    for (let i = 0; i < total; i++) {
      if (pdfImportCancelRequested) break;

      const file = files[i];
      const fname = file?.name || `Archivo ${i + 1}`;
      updatePdfImportProgress(i, total, fname, "Validando...");

      // 1. Verificar extensión / tipo y tamaño previo
      const looksLikePdf =
        file.type === "application/pdf" || fname.toLowerCase().endsWith(".pdf");
      if (!looksLikePdf) {
        errors.push(`${fname}: no es un archivo PDF.`);
        continue;
      }

      if (!file.size || file.size <= 0) {
        errors.push(`${fname}: el archivo está vacío.`);
        continue;
      }

      const preCheck = await checkStorageBeforePdfSave(file.size, fname);
      if (!preCheck.ok) {
        errors.push(preCheck.message);
        if (preCheck.code === "QUOTA_EXCEEDED") break;
        continue;
      }

      // 2. Leer bytes y validar firma %PDF- + PDF.js (contraseña / corrupción) + miniatura
      let uint8;
      try {
        const arrayBuffer = await file.arrayBuffer();
        uint8 = new Uint8Array(arrayBuffer);
      } catch (_) {
        errors.push(`${fname}: no se pudo leer el archivo.`);
        continue;
      }

      if (pdfImportCancelRequested) break;

      updatePdfImportProgress(i, total, fname, "Analizando PDF...");
      const inspection = await inspectPdfBytesForImport(uint8);
      if (!inspection.ok) {
        errors.push(`${fname}: ${inspection.errorMessage}.`);
        continue;
      }

      const meta = inferMusicMetadataFromFilename(fname);
      const contentHash = await computePdfContentHash(uint8);
      const numPages = inspection.numPages || 1;

      if (pdfImportCancelRequested) break;

      // 3. Detección y resolución de duplicados
      const dup = findDuplicateScoreForImport(file, contentHash, meta.title);
      let duplicateAction = "new";

      if (dup) {
        if (batchDuplicateAction) {
          duplicateAction = batchDuplicateAction;
        } else {
          updatePdfImportProgress(i, total, fname, "Duplicado detectado...");
          const decision = await promptPdfDuplicateDecision({
            file,
            existingScore: dup.score,
            matchType: dup.matchType,
            remainingCount: total - i
          });
          if (pdfImportCancelRequested) break;
          duplicateAction = decision.action;
          if (decision.applyToAll) {
            batchDuplicateAction = decision.action;
          }
        }
      }

      if (duplicateAction === "skip") {
        skipped++;
        continue;
      }

      // 4. Reemplazar conservando ID, anotaciones, favoritos y programas
      if (duplicateAction === "replace" && dup?.score) {
        updatePdfImportProgress(i, total, fname, "Reemplazando archivo...");
        const target = dup.score;
        const prevThumb = target.thumbDataUrl;
        const prevPages = target.pages;
        const prevPageCount = target.pageCount;
        const prevFileSize = target.fileSize;
        const prevHash = target.contentHash;
        const prevRawFilename = target.rawFilename;

        target.rawFilename = fname;
        target.pages = `${numPages} ${numPages === 1 ? "pág." : "págs."}`;
        target.pageCount = numPages;
        target.fileSize = uint8.byteLength;
        target.contentHash = contentHash;
        target.hasPdfBlob = true;
        if (inspection.thumbUrl) target.thumbDataUrl = inspection.thumbUrl;

        try {
          await saveRealPdfToDb(target, uint8);
          replaced++;
          affectedScoreIds.push(target.id);
          // Si justo estaba abierta en el visor, recargar su instancia PDF.js
          if (typeof activeScore !== "undefined" && activeScore && activeScore.id === target.id && window.pdfjsLib) {
            await releaseCurrentPdfDocInstance();
            try {
              currentPdfLoadingTask = window.pdfjsLib.getDocument({ data: uint8.slice(0) });
              currentPdfDocInstance = await currentPdfLoadingTask.promise;
              pageNum = Math.max(1, Math.min(currentPdfDocInstance.numPages, pageNum || 1));
              if (typeof renderActiveScorePage === "function") {
                await renderActiveScorePage();
              }
            } catch (_) {}
          }
        } catch (saveErr) {
          // Restaurar metadatos si falló el guardado
          target.thumbDataUrl = prevThumb;
          target.pages = prevPages;
          target.pageCount = prevPageCount;
          target.fileSize = prevFileSize;
          target.contentHash = prevHash;
          target.rawFilename = prevRawFilename;
          errors.push(saveErr?.message || `${fname}: no se pudo reemplazar.`);
          if (saveErr?.code === "QUOTA_EXCEEDED") break;
        }
        continue;
      }

      // 5. Guardar como obra nueva (o copia explícita)
      updatePdfImportProgress(i, total, fname, "Guardando...");
      const isMessyName = /(_|IMSLP|PMLP|^\d{3,}|partition|free-scores)/i.test(fname);
      const baseClean = duplicateAction === "copy" ? `${meta.title} (copia)` : meta.title;
      const baseTitle =
        duplicateAction === "copy"
          ? `${isMessyName ? fname.replace(/\.pdf$/i, "") : meta.title} (copia)`
          : isMessyName
          ? fname.replace(/\.pdf$/i, "")
          : meta.title;

      const newScore = {
        id: generateUniqueScoreId(),
        title: baseTitle,
        clean: baseClean,
        rawFilename: fname,
        subtitle: `Archivo PDF de tu dispositivo (${fname})`,
        composer: meta.composer,
        period: meta.period,
        group: meta.group,
        program: "Biblioteca Piloto Tablet",
        pages: `${numPages} ${numPages === 1 ? "pág." : "págs."}`,
        pageCount: numPages,
        tuning: "PDF Real",
        raw: isMessyName,
        isRealPdf: true,
        hasPdfBlob: true,
        fileSize: uint8.byteLength,
        contentHash,
        thumbDataUrl: inspection.thumbUrl || null,
        aiData: meta.aiData
      };

      try {
        await saveRealPdfToDb(newScore, uint8);
        scores.unshift(newScore);
        imported++;
        affectedScoreIds.push(newScore.id);
      } catch (saveErr) {
        errors.push(saveErr?.message || `No se pudo guardar "${fname}".`);
        if (saveErr?.code === "QUOTA_EXCEEDED") break;
      }
    }

    const fileInp = document.getElementById("realPdfFileInput");
    if (fileInp) fileInp.value = "";
    const folderInp = document.getElementById("realPdfFolderInput");
    if (folderInp) folderInp.value = "";

    if (targetProgramName && affectedScoreIds.length > 0) {
      ensureAndAttachScoresToProgram(targetProgramName, affectedScoreIds);
    }

    if (imported > 0 || replaced > 0) {
      refreshDynamicLibraryFilters();
      renderLibrary();
      renderSetlistDrawer();
    }

    finishPdfImportProgress({
      imported,
      replaced,
      skipped,
      errors,
      cancelled: pdfImportCancelRequested
    });

    // Si en la misma selección venían también fotos JPG/PNG, abrir el estudio de conversión al terminar los PDFs
    if (!pdfImportCancelRequested && imageFiles.length > 0) {
      await openImagesToPdfStudio(imageFiles);
    }
  } finally {
    pdfImportInProgress = false;
    pdfImportCancelRequested = false;
  }
}

// ==========================================================================
// ARRASTRAR Y SOLTAR (DRAG & DROP) DE ARCHIVOS Y CARPETAS PDF EN BIBLIOTECA
// ==========================================================================
async function collectFilesFromDataTransfer(dataTransfer) {
  if (!dataTransfer) return [];
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const hasEntries = items.some((it) => typeof it.webkitGetAsEntry === "function");

  if (!hasEntries) {
    return Array.from(dataTransfer.files || []);
  }

  const collected = [];
  let rootFolderName = "";
  let subfolderCount = 0;
  const maxEntries = 500;

  async function traverseEntry(entry, depth = 0) {
    if (!entry || collected.length >= maxEntries || depth > 8) return;
    if (entry.isFile) {
      await new Promise((resolve) => {
        entry.file(
          (f) => {
            if (f) collected.push(f);
            resolve();
          },
          () => resolve()
        );
      });
    } else if (entry.isDirectory) {
      if (depth === 0 && !rootFolderName) rootFolderName = entry.name || "Carpeta";
      else if (depth > 0) subfolderCount++;
      const reader = entry.createReader();
      await new Promise((resolve) => {
        const readBatch = () => {
          reader.readEntries(
            async (entries) => {
              if (!entries || entries.length === 0 || collected.length >= maxEntries) {
                resolve();
                return;
              }
              for (const child of entries) {
                await traverseEntry(child, depth + 1);
              }
              readBatch();
            },
            () => resolve()
          );
        };
        readBatch();
      });
    }
  }

  const entries = items
    .map((it) => (typeof it.webkitGetAsEntry === "function" ? it.webkitGetAsEntry() : null))
    .filter(Boolean);

  if (entries.length === 0) {
    return { files: Array.from(dataTransfer.files || []), folderName: "", subfolderCount: 0 };
  }

  for (const entry of entries) {
    await traverseEntry(entry, 0);
  }
  return { files: collected, folderName: rootFolderName, subfolderCount };
}

function initLibraryPdfDragAndDrop() {
  let dragDepth = 0;
  const overlay = document.getElementById("pdfDropOverlay");
  if (!overlay) return;

  const canAcceptDropNow = () => {
    const libView = document.getElementById("mode-library");
    if (!libView || !libView.classList.contains("active")) return false;
    const pdfModal = document.getElementById("pdfModal");
    if (pdfModal && !pdfModal.classList.contains("hidden")) return false;
    return true;
  };

  const hasDraggedFiles = (e) => {
    const types = e.dataTransfer?.types;
    if (!types) return false;
    return Array.from(types).includes("Files");
  };

  window.addEventListener("dragenter", (e) => {
    if (!hasDraggedFiles(e) || !canAcceptDropNow()) return;
    e.preventDefault();
    dragDepth++;
    overlay.classList.remove("hidden");
  });

  window.addEventListener("dragover", (e) => {
    if (!hasDraggedFiles(e) || !canAcceptDropNow()) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
  });

  window.addEventListener("dragleave", (e) => {
    if (dragDepth <= 0) return;
    e.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      overlay.classList.add("hidden");
    }
  });

  window.addEventListener("drop", async (e) => {
    const wasVisible = !overlay.classList.contains("hidden");
    dragDepth = 0;
    overlay.classList.add("hidden");
    if (!hasDraggedFiles(e) || (!wasVisible && !canAcceptDropNow())) return;
    e.preventDefault();

    const transferResult = await collectFilesFromDataTransfer(e.dataTransfer);
    const allFiles = Array.isArray(transferResult) ? transferResult : transferResult.files || [];
    const folderName = Array.isArray(transferResult) ? "" : transferResult.folderName || "";
    const subfolderCount = Array.isArray(transferResult) ? 0 : transferResult.subfolderCount || 0;

    const pdfFiles = allFiles.filter(
      (f) => f && (f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"))
    );
    const imageFiles = allFiles.filter(isSupportedImageFile);

    if (pdfFiles.length === 0 && imageFiles.length === 0) {
      showPilotBanner("No se detectaron archivos PDF ni imágenes JPG/PNG en los elementos soltados.");
      return;
    }

    if (pdfFiles.length === 0 && imageFiles.length > 0) {
      await openImagesToPdfStudio(imageFiles);
      return;
    }

    if (folderName) {
      await openPdfFolderPreviewModal({ folderName, files: pdfFiles, subfolderCount });
      if (imageFiles.length > 0 && typeof showPilotBanner === "function") {
        showPilotBanner(
          `También se detectaron ${imageFiles.length} ${imageFiles.length === 1 ? "imagen" : "imágenes"} en la carpeta; arrástralas directamente para convertirlas en PDF.`,
          { duration: 5500 }
        );
      }
    } else {
      await handleRealPdfUpload(imageFiles.length > 0 ? [...pdfFiles, ...imageFiles] : pdfFiles);
    }
  });
}

let pdfLoadDelayTimer = null;
let pdfLoadAnimInterval = null;
let pdfLoadFadeTimer = null;

function buildFullBodyThinkingBachSvg(frame = 0) {
  const head = [
    "....WWWWWWWW....",
    "..WWWWWWWWWWWW..",
    ".WWWWGGGGGGWWWW.",
    ".WWWGGGGGGGGWWW.",
    "WWWWGSSSSSSGWWWW",
    "WWWGSSSSSSSSGWWW",
    "WWWGSEESSSSEESWW",
    "WWWGSSSSSSSSGWWW",
    "WWGGSSSDDSSSGGWW",
    "WWGGSSSMMMSSGGWW",
    "WWWGGSSSSSSGGWWW",
    ".WWW.RRRRRR.WWW."
  ];

  const body = [
    "..C..RRRRRR.....",
    ".CS.CCRRRRCC....",
    ".C.CCCRBBRCCC...",
    "...CCCRBBRCCC...",
    "...CCCRRRRCCCC..",
    "...CCCCCCCCCCS..",
    "...CCCCCCCCCC...",
    "....CCCCCCCC....",
    "....KKK..KKK....",
    "....KKK..KKK....",
    "....KKK..KKK....",
    "...EEEE..EEEE..."
  ];

  // Frame 0: cabeza normal, mano rascando la peluca arriba
  // Frame 1: cabeza baja 1px (asintiendo suavemente), mano rascando ligeramente desplazada
  const grid = Array(25).fill("................");
  const headY = frame === 1 ? 1 : 0;
  for (let y = 0; y < head.length; y++) {
    grid[y + headY] = head[y];
  }
  for (let y = 0; y < body.length; y++) {
    grid[y + 12] = body[y];
  }

  // Brazo izquierdo levantado rascándose la peluca
  const setPx = (x, y, ch) => {
    if (y < 0 || y >= grid.length || x < 0 || x >= 16) return;
    const arr = grid[y].split("");
    arr[x] = ch;
    grid[y] = arr.join("");
  };

  if (frame === 0) {
    setPx(1, 3, "S"); setPx(2, 3, "S");
    setPx(1, 4, "C"); setPx(1, 5, "C"); setPx(1, 6, "C");
    setPx(1, 7, "C"); setPx(1, 8, "C"); setPx(1, 9, "C");
    setPx(2, 10, "C"); setPx(2, 11, "C");
  } else {
    setPx(2, 3, "S"); setPx(3, 3, "S");
    setPx(1, 5, "C"); setPx(1, 6, "C"); setPx(1, 7, "C");
    setPx(1, 8, "C"); setPx(1, 9, "C"); setPx(1, 10, "C");
    setPx(2, 11, "C");
  }

  const palette = {
    W: "#f5f1e8",
    G: "#cbc4b8",
    S: "#ecc39c",
    D: "#cfa077",
    E: "#1f1a17",
    M: "#9e5f49",
    R: "#ffffff",
    C: "#2b2420",
    B: "var(--accent, #d4a154)",
    K: "#1a1512"
  };

  let rects = "";
  for (let y = 0; y < grid.length; y++) {
    const row = grid[y];
    for (let x = 0; x < 16; x++) {
      const ch = row[x];
      if (ch !== "." && palette[ch]) {
        rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${palette[ch]}" />`;
      }
    }
  }
  return `<svg viewBox="0 0 16 25" width="100%" height="100%" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">${rects}</svg>`;
}

function startPdfLoadingAnimation() {
  clearTimeout(pdfLoadDelayTimer);
  clearTimeout(pdfLoadFadeTimer);
  clearInterval(pdfLoadAnimInterval);

  pdfLoadDelayTimer = setTimeout(() => {
    const overlay = document.getElementById("pdfLoadingOverlay");
    const sprite = document.getElementById("pdfLoadingSprite");
    if (!overlay || !sprite) return;
    let frame = 0;
    sprite.innerHTML = buildFullBodyThinkingBachSvg(0);
    overlay.classList.remove("hidden", "is-fading-out");
    pdfLoadAnimInterval = setInterval(() => {
      frame = frame === 0 ? 1 : 0;
      sprite.innerHTML = buildFullBodyThinkingBachSvg(frame);
    }, 320);
  }, 2000);
}

function stopPdfLoadingAnimation() {
  clearTimeout(pdfLoadDelayTimer);
  pdfLoadDelayTimer = null;
  clearInterval(pdfLoadAnimInterval);
  pdfLoadAnimInterval = null;

  const overlay = document.getElementById("pdfLoadingOverlay");
  if (!overlay || overlay.classList.contains("hidden")) return;
  overlay.classList.add("is-fading-out");
  pdfLoadFadeTimer = setTimeout(() => {
    overlay.classList.add("hidden");
    overlay.classList.remove("is-fading-out");
  }, 220);
}

let pilotBannerTimer = null;

function showPilotBanner(msg, opts = {}) {
  const banner = document.getElementById("pilotStatusBanner");
  if (!banner) return;
  if (pilotBannerTimer) {
    clearTimeout(pilotBannerTimer);
    pilotBannerTimer = null;
  }
  banner.textContent = msg;
  banner.classList.remove("hidden");
  const duration = Number(opts?.duration) > 0 ? Number(opts.duration) : 6500;
  pilotBannerTimer = setTimeout(() => {
    banner.classList.add("hidden");
    pilotBannerTimer = null;
  }, duration);
}

// ==========================================================================
// RENDERIZADO DE PÁGINAS EN EL VISOR INTELIGENTE UNIFICADO (ESTUDIO / CONCIERTO)
// ==========================================================================
let performanceMode = "study"; // 'study' | 'concert'
const LAST_STUDIED_KEY = "cadenza_last_studied";
const LAST_SESSION_STORAGE_KEY = "cadenza_last_study_session_v1";
const WORK_PROGRESS_STORAGE_KEY = "cadenza_work_progress_v1";
let workProgressByScore = {};
let sebastianNightCareShownThisSession = false;

function loadWorkProgressMap() {
  try {
    const raw = localStorage.getItem(WORK_PROGRESS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        workProgressByScore = parsed;
        return workProgressByScore;
      }
    }
  } catch (_) {}
  workProgressByScore = {};
  return workProgressByScore;
}

function saveWorkProgressMap() {
  try {
    localStorage.setItem(WORK_PROGRESS_STORAGE_KEY, JSON.stringify(workProgressByScore || {}));
  } catch (_) {}
}

function getWorkProgressForScore(scoreId) {
  if (!scoreId) return null;
  if (!workProgressByScore || Object.keys(workProgressByScore).length === 0) {
    loadWorkProgressMap();
  }
  const entry = workProgressByScore[String(scoreId)];
  return entry && typeof entry === "object" ? entry : null;
}

function recordWorkProgressForScore(scoreObj, overrides = {}) {
  if (!scoreObj || !scoreObj.id) return;
  if (!workProgressByScore || Object.keys(workProgressByScore).length === 0) {
    loadWorkProgressMap();
  }
  const key = String(scoreObj.id);
  const prev = workProgressByScore[key] || {};
  const nextPage = Math.max(1, Number(overrides.lastPage ?? pageNum ?? prev.lastPage ?? 1) || 1);
  const nextBpm = Math.max(30, Math.min(240, Number(overrides.bpm ?? (typeof metroBpm === "number" ? metroBpm : prev.bpm) ?? 76) || 76));
  const nextNote = overrides.note !== undefined
    ? String(overrides.note || "").trim().slice(0, 180)
    : String(prev.note || "").trim().slice(0, 180);
  workProgressByScore[key] = {
    lastPage: nextPage,
    bpm: nextBpm,
    note: nextNote,
    updatedAt: Date.now()
  };
  saveWorkProgressMap();
  if (typeof scheduleBachCloudSync === "function") {
    scheduleBachCloudSync();
  }
}

function maybeShowProactiveStudyNotices(scoreObj, prevProgress, openedPage) {
  if (!scoreObj || document.body.classList.contains("mode-concert-active")) return;
  if (performanceMode === "concert") return;

  // 1) Continuidad de obra: ofrecer retomar última página y BPM en 1 toque
  const totalP = Math.max(1, Number(scoreObj.pageCount) || 10);
  const savedPage = prevProgress ? Math.max(1, Math.min(totalP, Number(prevProgress.lastPage) || 1)) : 1;
  const savedBpm = prevProgress && Number(prevProgress.bpm) >= 30 ? Math.round(Number(prevProgress.bpm)) : null;
  const curBpm = typeof metroBpm === "number" ? metroBpm : 76;
  const hasMeaningfulPageDiff = savedPage > 1 && savedPage !== Number(openedPage || 1);
  const hasMeaningfulBpmDiff = savedBpm && Math.abs(savedBpm - curBpm) >= 3;

  if (prevProgress && (hasMeaningfulPageDiff || hasMeaningfulBpmDiff)) {
    const parts = [];
    if (savedPage > 1) parts.push(`Pág. ${savedPage}`);
    if (savedBpm) parts.push(`♩=${savedBpm}`);
    const label = `Última vez: ${parts.join(" · ")}`;
    setTimeout(() => {
      if (document.body.classList.contains("mode-concert-active")) return;
      if (!activeScore || Number(activeScore.id) !== Number(scoreObj.id)) return;
      showSebastianVoiceHud(label, {
        state: "is-success",
        autoHideMs: 8500,
        actionLabel: "Retomar",
        actionFn: () => {
          if (savedPage > 1 && activeScore && Number(activeScore.id) === Number(scoreObj.id)) {
            pageNum = savedPage;
            if (typeof renderActiveScorePage === "function") renderActiveScorePage();
          }
          if (savedBpm && typeof setMetronomeBpm === "function") {
            setMetronomeBpm(savedBpm);
          }
          if (typeof showPilotBanner === "function") {
            showPilotBanner(`✓ Retomado: Pág. ${savedPage}${savedBpm ? ` · ♩=${savedBpm}` : ""}`);
          }
        }
      });
    }, 650);
    return;
  }

  // 2) Cuidado visual nocturno (20:00–06:00, 1 vez por sesión, descartable)
  if (sebastianNightCareShownThisSession) return;
  const hour = new Date().getHours();
  const isNight = hour >= 20 || hour < 6;
  if (!isNight) return;
  const isDark = document.body.classList.contains("theme-dark");
  const curPaper = document.body.dataset.pdfPaper || "white";
  const needsVisualCare = !isDark || curPaper === "white";
  if (!needsVisualCare) return;

  sebastianNightCareShownThisSession = true;
  setTimeout(() => {
    if (document.body.classList.contains("mode-concert-active")) return;
    if (!document.body.classList.contains("mode-performer-active")) return;
    const stillLight = !document.body.classList.contains("theme-dark");
    const stillWhitePaper = (document.body.dataset.pdfPaper || "white") === "white";
    if (!stillLight && !stillWhitePaper) return;

    const opts = {
      state: "is-muted",
      autoHideMs: 10000
    };
    if (stillWhitePaper && stillLight) {
      opts.actionLabel = "Papel Ocre";
      opts.actionFn = () => {
        if (typeof setPdfPaperMode === "function") setPdfPaperMode("ochre");
        if (typeof showPilotBanner === "function") showPilotBanner("✓ Papel Ocre activado para lectura nocturna");
      };
      opts.extraActionLabel = "Modo Oscuro";
      opts.extraActionFn = () => {
        if (typeof setThemeMode === "function") setThemeMode("dark");
        if (typeof showPilotBanner === "function") showPilotBanner("✓ Modo Oscuro activado");
      };
    } else if (stillWhitePaper) {
      opts.actionLabel = "Papel Ocre";
      opts.actionFn = () => {
        if (typeof setPdfPaperMode === "function") setPdfPaperMode("ochre");
        if (typeof showPilotBanner === "function") showPilotBanner("✓ Papel Ocre activado");
      };
    } else {
      opts.actionLabel = "Modo Oscuro";
      opts.actionFn = () => {
        if (typeof setThemeMode === "function") setThemeMode("dark");
        if (typeof showPilotBanner === "function") showPilotBanner("✓ Modo Oscuro activado");
      };
    }
    showSebastianVoiceHud("Lectura nocturna cómoda", opts);
  }, 1100);
}

function saveLastStudySessionState(opts = {}) {
  if (!activeScore) return;
  const curPage = Math.max(1, Number(pageNum) || 1);
  const displayTitle = activeScore.clean || activeScore.title || "Partitura";
  const now = Date.now();
  try {
    const lastStudied = {
      pdfId: String(activeScore.id),
      title: displayTitle,
      lastPage: curPage,
      timestamp: now
    };
    localStorage.setItem(LAST_STUDIED_KEY, JSON.stringify(lastStudied));

    const payload = {
      scoreId: activeScore.id,
      pageNum: curPage,
      totalPages: activeScore.pageCount || 10,
      bpm: typeof metroBpm === "number" ? metroBpm : 76,
      performanceMode: performanceMode || "study",
      updatedAt: now
    };
    localStorage.setItem(LAST_SESSION_STORAGE_KEY, JSON.stringify(payload));
    if (!opts.skipWorkProgress) {
      recordWorkProgressForScore(activeScore, {
        lastPage: curPage,
        bpm: typeof metroBpm === "number" ? metroBpm : 76
      });
    }
  } catch (_) {}
}

function loadLastStudiedRecord() {
  try {
    const raw = localStorage.getItem(LAST_STUDIED_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && (parsed.pdfId !== undefined || parsed.title)) {
        return {
          pdfId: parsed.pdfId !== undefined ? String(parsed.pdfId) : "",
          title: parsed.title || "",
          lastPage: Math.max(1, parseInt(parsed.lastPage, 10) || 1),
          timestamp: Number(parsed.timestamp) || 0
        };
      }
    }
  } catch (_) {}
  return null;
}

function loadLastStudySessionState() {
  try {
    const raw = localStorage.getItem(LAST_SESSION_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !parsed.scoreId) return null;
    return parsed;
  } catch (_) {
    return null;
  }
}

function resolveScoreFromLastStudied(record, legacySession) {
  if (record) {
    const byId = scores.find((s) => String(s.id) === String(record.pdfId));
    if (byId) return byId;
    if (record.pdfId) {
      const byFile = scores.find(
        (s) =>
          (s.rawFilename && s.rawFilename === record.pdfId) ||
          s.title === record.pdfId ||
          s.clean === record.pdfId
      );
      if (byFile) return byFile;
    }
    if (record.title) {
      const lowerTitle = record.title.toLowerCase();
      const byTitle = scores.find(
        (s) =>
          (s.clean && s.clean.toLowerCase() === lowerTitle) ||
          (s.title && s.title.toLowerCase() === lowerTitle)
      );
      if (byTitle) return byTitle;
    }
  }
  if (legacySession && legacySession.scoreId) {
    const byLegacy = scores.find((s) => Number(s.id) === Number(legacySession.scoreId));
    if (byLegacy) return byLegacy;
  }
  return null;
}

async function resumeLastStudySession(scoreId, targetPage = 1) {
  await openScoreById(scoreId, "study", targetPage);
}

function renderContinueStudyingBanner() {
  const banner = document.getElementById("continueStudyingBanner");
  if (!banner) return;

  const lastStudied = loadLastStudiedRecord();
  const session = loadLastStudySessionState();
  let targetScore = resolveScoreFromLastStudied(lastStudied, session);
  let targetPage = lastStudied
    ? lastStudied.lastPage
    : session
      ? Math.max(1, Number(session.pageNum) || 1)
      : 1;
  const targetBpm =
    session && targetScore && Number(session.scoreId) === Number(targetScore.id) && session.bpm
      ? Number(session.bpm)
      : null;

  if (!targetScore) {
    const recentIds = Object.keys(recentScoreTimes || {})
      .map(Number)
      .sort((a, b) => (recentScoreTimes[b] || 0) - (recentScoreTimes[a] || 0));
    if (recentIds.length > 0) {
      targetScore = scores.find((s) => s.id === recentIds[0]);
      targetPage = 1;
    }
  }

  if (!targetScore || currentClassification !== "all") {
    banner.classList.add("hidden");
    banner.onclick = null;
    return;
  }

  const totalPages = Math.max(1, targetScore.pageCount || 10);
  targetPage = Math.max(1, Math.min(totalPages, targetPage));
  const title = targetScore.clean || targetScore.title;
  const composer = (targetScore.composer || "").split("(")[0].trim();
  const bpmBadge = targetBpm ? `<span class="cs-meta-pill">♩ = ${targetBpm} BPM</span>` : "";

  const thumbHtml = targetScore.thumbDataUrl
    ? `<img src="${targetScore.thumbDataUrl}" alt="${title}" class="cs-thumb-img" />`
    : `<div class="cs-thumb-sheet" aria-hidden="true">
         <span></span><span></span><span></span><span></span>
       </div>`;

  banner.onclick = () => resumeLastStudySession(targetScore.id, targetPage);
  banner.innerHTML = `
    <div class="cs-banner-main">
      <div class="cs-thumb-box">
        ${thumbHtml}
      </div>
      <div class="cs-banner-left">
        <span class="cs-eyebrow">CONTINUAR ESTUDIANDO</span>
        <div class="cs-work-row">
          <strong class="cs-work-title">${title}</strong>
          <span class="cs-work-composer">${composer}</span>
        </div>
        <div class="cs-meta-row">
          <span class="cs-meta-pill">Pág. ${targetPage} de ${totalPages}</span>
          ${bpmBadge}
          <span class="cs-meta-pill subtle">${targetScore.period || "Clásico"} • ${targetScore.group || "Solo"}</span>
        </div>
      </div>
    </div>
    <div class="cs-banner-actions">
      <button type="button" class="cs-resume-btn" onclick="event.stopPropagation(); resumeLastStudySession(${targetScore.id}, ${targetPage})">
        <svg viewBox="0 0 24 24" class="v-ico"><polygon points="6 3 20 12 6 21 6 3"/></svg>
        <span>Continuar en Pág. ${targetPage}</span>
      </button>
    </div>
  `;
  banner.classList.remove("hidden");
}

let activeScoreOpenSeq = 0;
let scoreStageLoadingTimer = null;

function clearPerformerVisualStage({ showLoader = true } = {}) {
  if (scoreStageLoadingTimer) {
    clearTimeout(scoreStageLoadingTimer);
    scoreStageLoadingTimer = null;
  }
  const stage = document.getElementById("performerStage") || document.querySelector("#mode-performer .performer-stage");
  const spreadWrap = document.getElementById("performerSpreadWrap");
  if (spreadWrap) spreadWrap.classList.add("is-score-loading");
  if (stage) stage.classList.remove("is-score-loading-slow");

  // Limpiar de inmediato los lienzos de PDF y capas de anotación visibles para que jamás se vea la obra anterior
  ["performerPdfRenderCanvas", "performerPdfRenderCanvasRight", "performerCanvas", "performerCanvasRight"].forEach((id) => {
    const c = document.getElementById(id);
    if (c && c.getContext) {
      const ctx = c.getContext("2d");
      if (ctx) ctx.clearRect(0, 0, c.width || 0, c.height || 0);
    }
  });
  ["performerMoldLayer", "performerMoldLayerRight"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = "";
  });
  ["performerPdfPaperSurface", "performerPdfPaperSurfaceRight"].forEach((id) => {
    const surf = document.getElementById(id);
    if (surf) {
      surf.classList.add("hidden");
      surf.style.width = "";
      surf.style.height = "";
    }
  });

  if (showLoader && stage) {
    scoreStageLoadingTimer = setTimeout(() => {
      const wrapNow = document.getElementById("performerSpreadWrap");
      if (wrapNow && wrapNow.classList.contains("is-score-loading")) {
        stage.classList.add("is-score-loading-slow");
      }
    }, 140);
  }
}

function finishPerformerVisualStage() {
  if (scoreStageLoadingTimer) {
    clearTimeout(scoreStageLoadingTimer);
    scoreStageLoadingTimer = null;
  }
  const stage = document.getElementById("performerStage") || document.querySelector("#mode-performer .performer-stage");
  const spreadWrap = document.getElementById("performerSpreadWrap");
  if (stage) stage.classList.remove("is-score-loading-slow");
  if (spreadWrap) {
    requestAnimationFrame(() => {
      spreadWrap.classList.remove("is-score-loading");
    });
  }
}

async function openScoreById(scoreId, targetMode = "study", initialPage = 1) {
  const found = scores.find((s) => Number(s.id) === Number(scoreId));
  if (!found) return;
  const openSeq = ++activeScoreOpenSeq;
  const prevWorkProgress = targetMode !== "concert" ? getWorkProgressForScore(found.id) : null;

  // Limpiar cualquier fotograma del PDF anterior ANTES de mostrar el visor
  clearPerformerVisualStage({ showLoader: true });
  if (typeof stopActiveListeningIfRunning === "function") stopActiveListeningIfRunning();
  if (typeof dismissSmartInkBox === "function") dismissSmartInkBox();
  if (typeof resetFolioZoom === "function") resetFolioZoom();
  activeAnnotationOffset = 0;

  activeScore = found;
  pageNum = Math.max(1, parseInt(initialPage, 10) || 1);
  halfPagePhase = 0;
  markScoreRecent(found.id);
  loadMetronomePresetForScore(found.id);
  if (typeof loadStudyAudioPrefsForScore === "function") loadStudyAudioPrefsForScore(found.id);
  const hasResumeCandidate = Boolean(prevWorkProgress && Number(prevWorkProgress.lastPage) > 1 && pageNum === 1);
  saveLastStudySessionState({ skipWorkProgress: hasResumeCandidate });

  const displayTitle = found.clean || found.title;
  const shortComp = (found.composer || "").split("(")[0].trim();
  const hudTitle = document.getElementById("hudPieceTitle");
  if (hudTitle) hudTitle.textContent = `${shortComp} — ${displayTitle}`;

  const topTitle = document.getElementById("performerTopTitle");
  const topComp = document.getElementById("performerTopComposer");
  const headTitle = document.getElementById("performerTitleHeading");
  const headSub = document.getElementById("performerSubHeading");
  if (topTitle) topTitle.textContent = displayTitle;
  if (topComp) topComp.textContent = shortComp || found.composer || "";
  if (headTitle) headTitle.textContent = displayTitle;
  if (headSub) headSub.textContent = found.composer || "";

  const resolvedMode = targetMode === "concert" ? "concert" : "study";
  switchMode("performer", { skipRender: true, targetPerfState: resolvedMode });

  try {
    await releaseCurrentPdfDocInstance();
    if (openSeq !== activeScoreOpenSeq) return;

    if (found.isRealPdf && window.pdfjsLib) {
      const bytes = found.pdfBytes || (await loadRealPdfBytesFromDb(found.id));
      if (openSeq !== activeScoreOpenSeq) return;
      if (bytes) {
        try {
          currentPdfLoadingTask = window.pdfjsLib.getDocument({ data: bytes.slice(0) });
          currentPdfDocInstance = await currentPdfLoadingTask.promise;
          if (openSeq !== activeScoreOpenSeq) return;
          found.pageCount = currentPdfDocInstance.numPages;
          pageNum = Math.max(1, Math.min(found.pageCount, pageNum));
        } catch (err) {
          if (openSeq !== activeScoreOpenSeq) return;
          console.warn("Error abriendo PDF real:", err);
          await releaseCurrentPdfDocInstance();
          showPilotBanner("No se pudo abrir este PDF. Puede estar dañado o protegido.", { duration: 7500 });
        }
      } else {
        showPilotBanner("No se encontró el archivo PDF guardado en este dispositivo.", { duration: 7500 });
      }
      await renderActiveScorePage({ skipWorkProgress: hasResumeCandidate });
    } else {
      await renderActiveScorePage({ skipWorkProgress: hasResumeCandidate });
    }
  } finally {
    if (openSeq === activeScoreOpenSeq) {
      finishPerformerVisualStage();
      if (targetMode !== "concert") {
        maybeShowProactiveStudyNotices(found, prevWorkProgress, initialPage);
      }
    }
  }
}

let activePageRenderSeq = 0;

async function renderActiveScorePage(opts = {}) {
  if (!activeScore) return;
  const renderSeq = ++activePageRenderSeq;
  const total = activeScore.pageCount || 10;
  pageNum = Math.max(1, Math.min(total, pageNum));

  const metaRight = document.getElementById("performerMetaRight");
  const footerRight = document.getElementById("performerFooterRight");
  if (metaRight) metaRight.textContent = `Pág. ${pageNum} / ${total}`;
  if (footerRight) footerRight.textContent = `Folio ${pageNum} / ${total}`;

  const pdfCanvas = document.getElementById("performerPdfRenderCanvas");
  const pdfCanvasRight = document.getElementById("performerPdfRenderCanvasRight");
  const svgEl = document.getElementById("performerSvg");
  const svgRightEl = document.getElementById("performerSvgRight");
  const headEl = document.getElementById("performerFolioHeader");

  const isTwoPages = layouts[layoutIdx] === "2 Págs";
  const spreadWrap = document.getElementById("performerSpreadWrap");
  const rightSheet = document.getElementById("performerSheetRight");
  const coverShown = typeof isScoreCoverShown === "function" ? isScoreCoverShown() : true;
  const coverAlone = typeof isScoreCoverAlone === "function" ? isScoreCoverAlone() : false;
  if (!coverShown && total > 1 && pageNum === 1) {
    pageNum = 2;
  }
  if (isTwoPages && total > 1) {
    if (!coverShown) {
      // Sin portada: pares 2-3, 4-5, 6-7...
      if (pageNum > 2 && pageNum % 2 === 1 && pageNum < total) {
        pageNum -= 1;
      }
    } else if (coverAlone) {
      // Portada sola (Pág. 1 sola) y luego 2-3, 4-5, 6-7...
      if (pageNum > 1 && pageNum % 2 === 1 && pageNum < total) {
        pageNum -= 1;
      }
    } else {
      // Páginas adjuntas estándar: 1-2, 3-4, 5-6...
      if (pageNum % 2 === 0) {
        pageNum = Math.max(1, pageNum - 1);
      }
    }
  }
  const isStandaloneCover = isTwoPages && coverShown && coverAlone && pageNum === 1;
  const hasSecondPage = isTwoPages && !isStandaloneCover && pageNum + 1 <= total;
  if (!hasSecondPage) activeAnnotationOffset = 0;

  if (spreadWrap && rightSheet) {
    spreadWrap.classList.toggle("two-pages", hasSecondPage);
    rightSheet.classList.toggle("hidden", !hasSecondPage);
    if (hasSecondPage) {
      const rTitle = document.getElementById("performerTitleHeadingRight");
      const rSub = document.getElementById("performerSubRight");
      const rNum = document.getElementById("performerPageNumRight");
      const rFoot = document.getElementById("performerPageFooterRight");
      if (rTitle) rTitle.textContent = activeScore.clean || activeScore.title;
      if (rSub) rSub.textContent = activeScore.composer;
      if (rNum) rNum.textContent = `Pág. ${pageNum + 1} / ${total}`;
      if (rFoot) rFoot.textContent = `Folio ${pageNum + 1} / ${total}`;
    }
  }

  const sheetEl = document.getElementById("performerSheet");
  const isRealPdf = Boolean(activeScore.isRealPdf && currentPdfDocInstance);
  if (sheetEl) sheetEl.classList.toggle("folio-real-pdf-clean", isRealPdf);
  if (rightSheet) rightSheet.classList.toggle("folio-real-pdf-clean", isRealPdf);

  // Sincronizar etiquetas de página una vez aplicada la preferencia de portada (si es "Sin portada", página 2 pasa a ser la 1, etc.)
  const offset = !coverShown && total > 1 ? 1 : 0;
  const dispTotal = Math.max(1, total - offset);
  const dispPage = Math.max(1, pageNum - offset);
  if (metaRight) metaRight.textContent = `Pág. ${dispPage} / ${dispTotal}`;
  if (footerRight) footerRight.textContent = `Folio ${dispPage} / ${dispTotal}`;
  if (hasSecondPage) {
    const rNum = document.getElementById("performerPageNumRight");
    const rFoot = document.getElementById("performerPageFooterRight");
    const dispRight = Math.min(dispTotal, dispPage + 1);
    if (rNum) rNum.textContent = `Pág. ${dispRight} / ${dispTotal}`;
    if (rFoot) rFoot.textContent = `Folio ${dispRight} / ${dispTotal}`;
  }

  if (isRealPdf) {
    const paperSurf = document.getElementById("performerPdfPaperSurface");
    const paperSurfRight = document.getElementById("performerPdfPaperSurfaceRight");
    if (svgEl) svgEl.classList.add("hidden");
    if (svgRightEl) svgRightEl.classList.add("hidden");
    if (pdfCanvas) pdfCanvas.classList.remove("hidden");
    if (paperSurf) paperSurf.classList.remove("hidden");
    if (headEl) headEl.classList.add("compact-pdf-head");

    try {
      const page = await currentPdfDocInstance.getPage(pageNum);
      if (renderSeq !== activePageRenderSeq) return;
      await renderPdfPageToCanvas(page, pdfCanvas, document.getElementById("performerWrap"));
      if (renderSeq !== activePageRenderSeq) return;

      if (hasSecondPage && pdfCanvasRight) {
        pdfCanvasRight.classList.remove("hidden");
        if (paperSurfRight) paperSurfRight.classList.remove("hidden");
        const page2 = await currentPdfDocInstance.getPage(pageNum + 1);
        if (renderSeq !== activePageRenderSeq) return;
        await renderPdfPageToCanvas(page2, pdfCanvasRight, document.getElementById("performerWrapRight"));
        if (renderSeq !== activePageRenderSeq) return;
      } else if (pdfCanvasRight) {
        pdfCanvasRight.classList.add("hidden");
        if (paperSurfRight) paperSurfRight.classList.add("hidden");
      }

      // Fase C (N1): Pre-renderizado en memoria de la página adyacente (currentPage + 1 / + 2) para cambio instantáneo (< 16ms)
      preRenderAdjacentPdfPages(pageNum, hasSecondPage ? 2 : 1);
    } catch (err) {
      if (renderSeq !== activePageRenderSeq) return;
      console.warn("Error renderizando página PDF:", err);
    }
  } else {
    if (pdfCanvas) pdfCanvas.classList.add("hidden");
    if (pdfCanvasRight) pdfCanvasRight.classList.add("hidden");
    document.getElementById("performerPdfPaperSurface")?.classList.add("hidden");
    document.getElementById("performerPdfPaperSurfaceRight")?.classList.add("hidden");
    if (svgEl) {
      svgEl.classList.remove("hidden");
      svgEl.innerHTML = buildPortraitScoreSvg(-1);
    }
    if (svgRightEl) {
      svgRightEl.classList.remove("hidden");
      if (hasSecondPage) svgRightEl.innerHTML = buildPortraitScoreSvg(-1);
    }
    if (headEl) headEl.classList.remove("compact-pdf-head");
  }

  setupStudyCanvas();
  restoreStudyAnnotationsForCurrentPage();
  if (typeof finishPerformerVisualStage === "function") finishPerformerVisualStage();
  saveLastStudySessionState({ skipWorkProgress: Boolean(opts.skipWorkProgress) });
  if (typeof renderSebastianWorkPageNotesUi === "function") renderSebastianWorkPageNotesUi();
  if (typeof syncRehearsalContextBanner === "function") syncRehearsalContextBanner();
  if (typeof updateBookmarkButton === "function") updateBookmarkButton();
  if (typeof renderStudyPageScrubber === "function") renderStudyPageScrubber();
  if (window.CadenzaLiveSession && typeof window.CadenzaLiveSession.notifyLocalPageChanged === "function") {
    window.CadenzaLiveSession.notifyLocalPageChanged(activeScore?.id, pageNum);
  }
}

// Caché en memoria de páginas PDF renderizadas (Fase C - N1) y cancelación segura de tareas activas
const pdfRenderedPageCache = new Map();
const activePdfRenderTasks = new WeakMap();

function getPdfRenderCacheKey(scoreId, pNum, cw, ch, boost) {
  return `${scoreId}:${pNum}:${Math.round(cw / 16)}x${Math.round(ch / 16)}:${boost.toFixed(1)}`;
}

function syncPdfPaperSurfaceSize(canvas, contentW, contentH, cw, ch) {
  const surf = canvas && canvas.parentElement && canvas.parentElement.classList.contains("pdf-paper-surface")
    ? canvas.parentElement
    : null;
  if (!surf || !contentW || !contentH || !cw || !ch) return;
  const scale = Math.min(cw / contentW, ch / contentH);
  const cssW = Math.max(1, Math.round(contentW * scale));
  const cssH = Math.max(1, Math.round(contentH * scale));
  surf.style.width = cssW + "px";
  surf.style.height = cssH + "px";
}

async function renderPdfPageToCanvas(pdfPage, canvas, containerEl, zoomBoost = 1) {
  if (!pdfPage || !canvas || !containerEl) return;

  // Cancelar cualquier renderizado previo en curso sobre este mismo canvas para evitar inversión o corrupción
  const prevTask = activePdfRenderTasks.get(canvas);
  if (prevTask && typeof prevTask.cancel === "function") {
    try {
      prevTask.cancel();
    } catch (_) {}
    activePdfRenderTasks.delete(canvas);
  }

  const cw = Math.max(240, containerEl.clientWidth || window.innerWidth || 760);
  const ch = Math.max(240, containerEl.clientHeight || window.innerHeight || 920);
  const boost = Math.max(1, Math.min(2.2, zoomBoost || 1));
  const dpr = Math.min(2.25, Math.max(1.25, window.devicePixelRatio || 1.5));
  const scoreId = activeScore ? activeScore.id : 0;
  const cacheKey = getPdfRenderCacheKey(scoreId, pdfPage.pageNumber, cw, ch, boost);

  const cachedBitmap = pdfRenderedPageCache.get(cacheKey);
  if (cachedBitmap && cachedBitmap.width > 0 && cachedBitmap.height > 0) {
    if (canvas.width !== cachedBitmap.width) canvas.width = cachedBitmap.width;
    if (canvas.height !== cachedBitmap.height) canvas.height = cachedBitmap.height;
    syncPdfPaperSurfaceSize(canvas, cachedBitmap.width, cachedBitmap.height, cw, ch);
    const ctx = canvas.getContext("2d");
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(cachedBitmap, 0, 0);
    return;
  }

  const baseRotation = typeof pdfPage.rotate === "number" ? pdfPage.rotate : 0;
  const unscaled = pdfPage.getViewport({ scale: 1, rotation: baseRotation });
  syncPdfPaperSurfaceSize(canvas, unscaled.width, unscaled.height, cw, ch);
  const fitCssScale = Math.min(cw / Math.max(1, unscaled.width), ch / Math.max(1, unscaled.height));
  const renderScale = fitCssScale * dpr * boost;
  const viewport = pdfPage.getViewport({ scale: renderScale, rotation: baseRotation });

  // Renderizar en un buffer offscreen para que el canvas visible jamás parpadee ni quede en blanco al hacer zoom
  const off = document.createElement("canvas");
  off.width = Math.max(1, Math.round(viewport.width));
  off.height = Math.max(1, Math.round(viewport.height));
  const offCtx = off.getContext("2d", { alpha: false });
  offCtx.setTransform(1, 0, 0, 1, 0, 0);
  offCtx.fillStyle = "#ffffff";
  offCtx.fillRect(0, 0, off.width, off.height);

  const renderTask = pdfPage.render({
    canvasContext: offCtx,
    viewport,
    background: "#ffffff"
  });
  activePdfRenderTasks.set(canvas, renderTask);

  try {
    await renderTask.promise;
  } catch (err) {
    if (err && (err.name === "RenderingCancelledException" || String(err).includes("cancelled"))) {
      return;
    }
    console.warn("Aviso renderizando página PDF:", err);
    return;
  } finally {
    if (activePdfRenderTasks.get(canvas) === renderTask) {
      activePdfRenderTasks.delete(canvas);
    }
  }

  if (canvas.width !== off.width) canvas.width = off.width;
  if (canvas.height !== off.height) canvas.height = off.height;
  const ctx = canvas.getContext("2d");
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(off, 0, 0);

  try {
    if (pdfRenderedPageCache.size > 8) {
      const oldestKey = pdfRenderedPageCache.keys().next().value;
      pdfRenderedPageCache.delete(oldestKey);
    }
    pdfRenderedPageCache.set(cacheKey, off);
  } catch (_) {}
}

function preRenderAdjacentPdfPages(basePage, step = 1) {
  if (!activeScore?.isRealPdf || !currentPdfDocInstance) return;
  const total = currentPdfDocInstance.numPages || 1;
  const nextP = basePage + step;
  if (nextP > total) return;

  setTimeout(async () => {
    try {
      const wrap = document.getElementById("performerWrap");
      if (!wrap) return;
      const cw = Math.max(320, wrap.clientWidth || 760);
      const ch = Math.max(420, wrap.clientHeight || 920);
      const cacheKey = getPdfRenderCacheKey(activeScore.id, nextP, cw, ch, 1);
      if (pdfRenderedPageCache.has(cacheKey)) return;

      const page = await currentPdfDocInstance.getPage(nextP);
      const unscaled = page.getViewport({ scale: 1 });
      const scale = Math.min(cw / unscaled.width, ch / unscaled.height) * (window.devicePixelRatio || 1.5);
      const viewport = page.getViewport({ scale });
      const off = document.createElement("canvas");
      off.width = viewport.width;
      off.height = viewport.height;
      await page.render({ canvasContext: off.getContext("2d"), viewport }).promise;
      if (pdfRenderedPageCache.size > 8) {
        const oldestKey = pdfRenderedPageCache.keys().next().value;
        pdfRenderedPageCache.delete(oldestKey);
      }
      pdfRenderedPageCache.set(cacheKey, off);
    } catch (_) {}
  }, 90);
}

// ==========================================================================
// EDITOR DE COMPOSICIÓN DE PDF (MESA DE TRABAJO / LIGHTBOX GRID CON pdf-lib)
// Flujo No Destructivo: Operaciones en memoria (working state + PDFLib.PDFDocument)
// que solo sobreescriben el PDF original al pulsar "💾 Guardar".
// ==========================================================================
function ensureScorePageItems(s) {
  const count = Math.max(1, s.pageCount || 4);
  if (!Array.isArray(s.pageItems) || s.pageItems.length !== count) {
    s.pageItems = Array.from({ length: count }, (_, idx) => ({
      id: `p-${idx + 1}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: s.isRealPdf ? "pdf" : "score",
      sourcePage: idx + 1,
      label: s.isRealPdf ? `Página ${idx + 1}` : `Sección ${idx + 1}`,
      rotation: 0
    }));
  }
  return s.pageItems;
}

function invalidateScorePageThumbnails(targetObj) {
  if (!targetObj || !Array.isArray(targetObj.pageItems)) return;
  targetObj.pageItems.forEach((it) => {
    it.thumbUrl = null;
    it.thumbPageIndex = null;
  });
}

let pdfThumbRenderToken = 0;
let pdfWorkshopUndoStack = [];
let pdfToastClearTimer = null;

// Estado en memoria (No Destructivo) de la Mesa de Trabajo
let pdfWorkshopDraft = null;
let pdfWorkingDoc = null; // Instancia de PDFLib.PDFDocument en memoria
let pdfInitialBackup = null; // Snapshot original para "🔄 Revertir" y "← Salir"
let isPdfWorkshopDirty = false;
let isPdfExtractMode = false;
let focusedWorkshopPage = 1;

function formatPdfEditorFilenameTitle(rawTitle) {
  const clean = (rawTitle || "Partitura").trim();
  return /\.pdf$/i.test(clean) ? clean : `${clean}.pdf`;
}

function updatePdfUndoButtonState() {
  const btn = document.getElementById("btnPdfUndo");
  if (!btn) return;
  const hasUndo = pdfWorkshopUndoStack.length > 0;
  btn.disabled = !hasUndo;
  btn.classList.toggle("hidden", !hasUndo);
  if (hasUndo) {
    const last = pdfWorkshopUndoStack[pdfWorkshopUndoStack.length - 1];
    btn.title = `Deshacer: ${last.label} (Ctrl+Z)`;
  } else {
    btn.title = "Deshacer última acción (Ctrl+Z)";
  }

  const revBtn = document.getElementById("btnRevertPdfChanges");
  if (revBtn) {
    revBtn.disabled = !isPdfWorkshopDirty;
  }
}

async function syncWorkingPdfBytesFromDoc() {
  if (!pdfWorkshopDraft) return;
  if (pdfWorkshopDraft.isRealPdf && pdfWorkingDoc) {
    try {
      pdfWorkshopDraft.pdfBytes = await pdfWorkingDoc.save();
    } catch (err) {
      console.warn("Error serializando PDF en memoria:", err);
    }
  }
}

function capturePdfWorkshopSnapshot(label) {
  if (!pdfWorkshopDraft) return null;
  return {
    scoreId: pdfWorkshopDraft.id,
    label: label || "Acción",
    pageItems: pdfWorkshopDraft.pageItems.map((it) => ({ ...it })),
    pageCount: pdfWorkshopDraft.pageCount,
    pages: pdfWorkshopDraft.pages,
    pdfBytes: pdfWorkshopDraft.pdfBytes ? pdfWorkshopDraft.pdfBytes.slice(0) : null,
    selectedPages: [...selectedWorkshopPages],
    focusedPage: focusedWorkshopPage,
    wasDirty: isPdfWorkshopDirty
  };
}

const PDF_WORKSHOP_UNDO_MAX_ITEMS = 8;
const PDF_WORKSHOP_UNDO_MAX_BYTES = 60 * 1024 * 1024; // 60 MB RAM budget para tablets/móviles

async function loadPdfLibDocSafe(bytes) {
  if (!bytes || !window.PDFLib) return null;
  return await window.PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true });
}

function trimPdfWorkshopUndoStackByBudget() {
  while (pdfWorkshopUndoStack.length > PDF_WORKSHOP_UNDO_MAX_ITEMS) {
    pdfWorkshopUndoStack.shift();
  }
  let totalBytes = pdfWorkshopUndoStack.reduce(
    (acc, s) => acc + (s?.pdfBytes?.byteLength || 0),
    0
  );
  while (pdfWorkshopUndoStack.length > 1 && totalBytes > PDF_WORKSHOP_UNDO_MAX_BYTES) {
    const removed = pdfWorkshopUndoStack.shift();
    totalBytes -= removed?.pdfBytes?.byteLength || 0;
  }
}

function pushPdfWorkshopUndoState(label) {
  const snap = capturePdfWorkshopSnapshot(label);
  if (!snap) return;
  pdfWorkshopUndoStack.push(snap);
  trimPdfWorkshopUndoStackByBudget();
  isPdfWorkshopDirty = true;
  updatePdfUndoButtonState();
}

async function restoreDraftFromSnapshot(snap) {
  if (!snap || !pdfWorkshopDraft) return;
  pdfWorkshopDraft.pageItems = snap.pageItems.map((it) => ({ ...it }));
  pdfWorkshopDraft.pageCount = snap.pageCount;
  pdfWorkshopDraft.pages = snap.pages;
  pdfWorkshopDraft.pdfBytes = snap.pdfBytes ? snap.pdfBytes.slice(0) : null;

  if (pdfWorkshopDraft.isRealPdf && pdfWorkshopDraft.pdfBytes && window.PDFLib) {
    try {
      pdfWorkingDoc = await loadPdfLibDocSafe(pdfWorkshopDraft.pdfBytes);
    } catch (err) {
      console.warn("Error recargando PDFLib.PDFDocument desde snapshot:", err);
    }
  } else {
    pdfWorkingDoc = null;
  }

  selectedWorkshopPages = new Set(snap.selectedPages || []);
  focusedWorkshopPage = Math.max(1, Math.min(pdfWorkshopDraft.pageCount, snap.focusedPage || 1));
}

async function undoLastPdfWorkshopAction() {
  if (pdfWorkshopUndoStack.length === 0 || !pdfWorkshopDraft) return;
  const snap = pdfWorkshopUndoStack.pop();
  await restoreDraftFromSnapshot(snap);
  isPdfWorkshopDirty = pdfWorkshopUndoStack.length > 0;
  updatePdfUndoButtonState();
  renderWorkshopPageStrip();
  triggerPdfToast(`Deshecho: ${snap.label}`);
}

async function revertPdfWorkshopToInitial() {
  if (!pdfInitialBackup || !pdfWorkshopDraft) return;
  if (!isPdfWorkshopDirty && pdfWorkshopUndoStack.length === 0) {
    triggerPdfToast("El documento ya está en su estado original");
    return;
  }
  await restoreDraftFromSnapshot(pdfInitialBackup);
  if (pdfWorkshopDraft.isRealPdf && Array.isArray(pdfWorkshopDraft.pageItems)) {
    pdfWorkshopDraft.pageItems.forEach((it) => {
      if (it && it.kind !== "blank") it.thumbUrl = null;
    });
  }
  pdfWorkshopUndoStack = [];
  isPdfWorkshopDirty = false;
  if (isPdfExtractMode) togglePdfExtractMode(false);
  updatePdfUndoButtonState();
  renderWorkshopPageStrip();
  triggerPdfToast("Documento restaurado al estado inicial");
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    const scanModal = document.getElementById("pdfScanModalBackdrop");
    if (scanModal && !scanModal.classList.contains("hidden")) {
      closePdfScanModal();
      return;
    }
    const newDocModal = document.getElementById("newDocumentModalBackdrop");
    if (newDocModal && !newDocModal.classList.contains("hidden")) {
      closeNewDocumentModal();
      return;
    }
  }

  const modal = document.getElementById("pdfModal");
  if (!modal || modal.classList.contains("hidden")) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
    const tag = (document.activeElement?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    e.preventDefault();
    undoLastPdfWorkshopAction();
  } else if (e.key === "Escape") {
    const cropModal = document.getElementById("pdfCropModalBackdrop");
    const previewModal = document.getElementById("pdfPagePreviewBackdrop");
    const saveAsModal = document.getElementById("pdfSaveAsModalBackdrop");
    const metaModal = document.getElementById("pdfMetadataModalBackdrop");
    const extModal = document.getElementById("pdfExtractModalBackdrop");
    const exitModal = document.getElementById("pdfExitConfirmBackdrop");
    if (cropModal && !cropModal.classList.contains("hidden")) {
      closePdfCropModal();
      return;
    }
    if (previewModal && !previewModal.classList.contains("hidden")) {
      closeWorkshopPagePreview();
      return;
    }
    if (saveAsModal && !saveAsModal.classList.contains("hidden")) {
      closePdfSaveAsModal();
      return;
    }
    if (metaModal && !metaModal.classList.contains("hidden")) {
      closePdfMetadataModal();
      return;
    }
    if (extModal && !extModal.classList.contains("hidden")) {
      closeExtractNewPdfModal();
      return;
    }
    if (exitModal && !exitModal.classList.contains("hidden")) {
      closePdfExitConfirm();
      return;
    }
    const saveDd = document.getElementById("pdfSaveDropdown");
    const addDd = document.getElementById("pdfAddSheetDropdown");
    const moreDd = document.getElementById("pdfMoreToolsDropdown");
    if (
      (saveDd && !saveDd.classList.contains("hidden")) ||
      (addDd && !addDd.classList.contains("hidden")) ||
      (moreDd && !moreDd.classList.contains("hidden"))
    ) {
      togglePdfSaveMenu(false);
      closeAllPdfFooterPopovers();
      return;
    }
    if (isPdfExtractMode) {
      togglePdfExtractMode(false);
      return;
    }
  }
});

async function hydrateWorkshopPdfPageThumbnails() {
  const draft = pdfWorkshopDraft;
  if (!draft || !draft.isRealPdf || !draft.pdfBytes || !window.pdfjsLib) return;
  const items = draft.pageItems || [];
  const myToken = ++pdfThumbRenderToken;

  let pdfDoc = null;
  try {
    const loadingTask = window.pdfjsLib.getDocument({ data: draft.pdfBytes.slice(0) });
    pdfDoc = await loadingTask.promise;
    const numPages = pdfDoc.numPages;
    let renderedInBatch = 0;

    for (let p = 1; p <= Math.min(items.length, numPages); p++) {
      if (myToken !== pdfThumbRenderToken || activeWorkshopScoreId !== draft.id) return;
      const item = items[p - 1];
      if (!item || item.kind === "blank") continue;
      if (!item.thumbUrl) {
        const page = await pdfDoc.getPage(p);
        const viewport = page.getViewport({ scale: 0.65 });
        const canvas = document.createElement("canvas");
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext("2d");
        await page.render({ canvasContext: ctx, viewport }).promise;
        item.thumbUrl = canvas.toDataURL("image/jpeg", 0.84);
        item.thumbPageIndex = p;
        canvas.width = 0;
        canvas.height = 0;
        renderedInBatch++;
        if (renderedInBatch % 4 === 0) {
          await new Promise((r) => requestAnimationFrame(r));
        }
      }
      const imgEl = document.querySelector(`#workshopPagesStrip img[data-pdf-page-img="${p}"]`);
      if (imgEl && item.thumbUrl) {
        imgEl.setAttribute("src", item.thumbUrl);
        imgEl.classList.remove("is-loading-thumb");
      }
    }
  } catch (err) {
    console.warn("Error generando miniaturas por página del PDF:", err);
  } finally {
    try { if (pdfDoc && typeof pdfDoc.destroy === "function") await pdfDoc.destroy(); } catch (_) {}
  }
}

function updatePdfWorkshopHeaderCounts() {
  const total = pdfWorkshopDraft ? Math.max(1, pdfWorkshopDraft.pageCount || 1) : 0;
  const badge = document.getElementById("pdfModalPageCountBadge");
  if (badge) badge.textContent = `${total} ${total === 1 ? "pág." : "págs."}`;

  const selCount = selectedWorkshopPages.size;
  const allSelected = total > 0 && selCount >= total;
  const lblSelectAll = document.getElementById("lblSelectAllPages");
  if (lblSelectAll) {
    lblSelectAll.textContent = allSelected ? `Ninguno (${selCount})` : `Todo (${selCount})`;
  }

  const createBtn = document.getElementById("btnCreateExtractedPdf");
  const createLbl = document.getElementById("lblCreateExtractedPdf");
  if (createLbl) {
    createLbl.textContent = selCount > 0 ? `Extraer (${selCount})` : "Extraer";
  }
  if (createBtn) {
    createBtn.disabled = selCount === 0;
  }

  const rotBtn = document.getElementById("btnBatchRotatePages");
  const dupBtn = document.getElementById("btnBatchDuplicatePages");
  const delBtn = document.getElementById("btnBatchDeletePages");
  if (rotBtn) rotBtn.disabled = selCount === 0;
  if (dupBtn) dupBtn.disabled = selCount === 0;
  if (delBtn) delBtn.disabled = selCount === 0 || total <= 1;
}

async function openPdfModalById(scoreId) {
  const s = scores.find((item) => Number(item.id) === Number(scoreId));
  if (!s) return;
  closeWorkActionsMenu();
  activeWorkshopScoreId = s.id;
  const baseItems = ensureScorePageItems(s);

  // Cargamos el binario del PDF bajo demanda desde IndexedDB (sin retenerlo en scores[])
  const loadedPdfBytes = s.isRealPdf
    ? s.pdfBytes || (await loadRealPdfBytesFromDb(s.id))
    : null;

  // Construimos copia de trabajo en memoria (Flujo No Destructivo)
  pdfWorkshopDraft = {
    id: s.id,
    title: s.clean || s.title || "Partitura",
    composer: s.composer || "",
    period: s.period || "",
    group: s.group || "",
    tuning: s.tuning || "",
    studyStatus: s.studyStatus || "",
    isRealPdf: Boolean(s.isRealPdf && loadedPdfBytes),
    pdfBytes: loadedPdfBytes ? loadedPdfBytes.slice(0) : null,
    thumbDataUrl: s.thumbDataUrl || null,
    pageCount: baseItems.length,
    pages: `${baseItems.length} págs.`,
    pageItems: baseItems.map((it, idx) => ({ ...it, originPage: idx + 1 }))
  };

  pdfWorkingDoc = null;

  document.getElementById("modalScoreTitle").textContent = formatPdfEditorFilenameTitle(pdfWorkshopDraft.title);
  const wmTitle = document.getElementById("wmTitleInput");
  const wmComp = document.getElementById("wmComposerInput");
  const wmPer = document.getElementById("wmPeriodInput");
  const wmGrp = document.getElementById("wmGroupInput");
  if (wmTitle) wmTitle.value = pdfWorkshopDraft.title;
  if (wmComp) wmComp.value = pdfWorkshopDraft.composer;
  if (wmPer) wmPer.value = pdfWorkshopDraft.period;
  if (wmGrp) wmGrp.value = pdfWorkshopDraft.group;

  const toastEl = document.getElementById("pdfToast");
  if (toastEl) {
    toastEl.textContent = "";
    toastEl.classList.remove("is-visible");
  }

  closePdfMetadataModal();
  closeExtractNewPdfModal();
  closePdfExitConfirm();

  isPdfExtractMode = false;
  selectedWorkshopPages = new Set();
  focusedWorkshopPage = 1;
  isPdfWorkshopDirty = false;
  pdfWorkshopUndoStack = [];
  pdfInitialBackup = capturePdfWorkshopSnapshot("Estado inicial");

  syncExtractModeBarsUI();
  updatePdfUndoButtonState();
  renderWorkshopPageStrip();

  // Abrimos el modal al instante (sin bloquear la respuesta táctil en celular)
  document.getElementById("pdfModal").classList.remove("hidden");
  if (typeof schedulePdfWorkshopFirstTimeTourIfNeeded === "function") {
    schedulePdfWorkshopFirstTimeTourIfNeeded();
  }

  // Cargamos la instancia PDFLib.PDFDocument en segundo plano
  if (pdfWorkshopDraft.isRealPdf && pdfWorkshopDraft.pdfBytes && window.PDFLib) {
    try {
      pdfWorkingDoc = await loadPdfLibDocSafe(pdfWorkshopDraft.pdfBytes);
    } catch (err) {
      console.warn("No se pudo cargar instancia PDFLib.PDFDocument inicial:", err);
    }
  }
}

const SCORES_META_STORAGE_KEY = "cadenza_scores_metadata_v1";

function saveScoreMetadataOverride(scoreObj) {
  if (!scoreObj || scoreObj.id == null) return;
  try {
    const map = JSON.parse(localStorage.getItem(SCORES_META_STORAGE_KEY) || "{}");
    map[String(scoreObj.id)] = {
      title: scoreObj.title || "",
      clean: scoreObj.clean || scoreObj.title || "",
      composer: scoreObj.composer || "",
      period: scoreObj.period || "",
      group: scoreObj.group || "",
      ensemble: scoreObj.ensemble || scoreObj.group || "",
      studyStatus: scoreObj.studyStatus || ""
    };
    localStorage.setItem(SCORES_META_STORAGE_KEY, JSON.stringify(map));
  } catch (_) {}
}

function loadScoreMetadataOverrides() {
  try {
    const map = JSON.parse(localStorage.getItem(SCORES_META_STORAGE_KEY) || "{}");
    if (!map || typeof map !== "object") return;
    scores.forEach((s) => {
      const ov = map[String(s.id)];
      if (!ov) return;
      if (ov.title) {
        s.title = ov.title;
        s.clean = ov.clean || ov.title;
      }
      if (typeof ov.composer === "string") s.composer = ov.composer;
      if (typeof ov.period === "string") s.period = ov.period;
      if (typeof ov.group === "string" || typeof ov.ensemble === "string") {
        const ens = ov.ensemble || ov.group || "";
        s.group = ens;
        s.ensemble = ens;
      }
      if (typeof ov.studyStatus === "string") {
        s.studyStatus = ov.studyStatus;
      }
      s.raw = false;
    });
  } catch (_) {}
}

function syncActiveReaderHeadersForScore(s) {
  if (!s || typeof activeScore === "undefined" || !activeScore || activeScore.id !== s.id) return;
  activeScore = s;
  const displayTitle = s.clean || s.title;
  const shortComp = (s.composer || "").split("(")[0].trim();
  const hudTitle = document.getElementById("hudPieceTitle");
  const topTitle = document.getElementById("performerTopTitle");
  const topComp = document.getElementById("performerTopComposer");
  const perfHead = document.getElementById("performerTitleHeading");
  const perfSub = document.getElementById("performerSubHeading");
  if (hudTitle) hudTitle.textContent = shortComp ? `${shortComp} — ${displayTitle}` : displayTitle;
  if (topTitle) topTitle.textContent = displayTitle;
  if (topComp) topComp.textContent = shortComp || s.composer || "";
  if (perfHead) perfHead.textContent = displayTitle;
  if (perfSub) perfSub.textContent = s.composer || "";
}

function openPdfMetadataModal(e) {
  if (e) e.stopPropagation();
  const backdrop = document.getElementById("pdfMetadataModalBackdrop");
  if (!backdrop || !pdfWorkshopDraft) return;
  const wmTitle = document.getElementById("wmTitleInput");
  const wmComp = document.getElementById("wmComposerInput");
  const wmPer = document.getElementById("wmPeriodInput");
  const wmGrp = document.getElementById("wmGroupInput");
  const wmStatus = document.getElementById("wmStudyStatusSelect");
  if (wmTitle) wmTitle.value = pdfWorkshopDraft.title || "";
  if (wmComp) wmComp.value = pdfWorkshopDraft.composer || "";
  if (wmPer) wmPer.value = pdfWorkshopDraft.period || "";
  if (wmGrp) wmGrp.value = pdfWorkshopDraft.group || pdfWorkshopDraft.ensemble || "";
  if (wmStatus) wmStatus.value = pdfWorkshopDraft.studyStatus || "";
  backdrop.classList.remove("hidden");
  setTimeout(() => {
    if (wmTitle) {
      wmTitle.focus();
      wmTitle.select();
    }
  }, 40);
}

function closePdfMetadataModal() {
  const backdrop = document.getElementById("pdfMetadataModalBackdrop");
  if (backdrop) backdrop.classList.add("hidden");
}

function togglePdfMetaPopover(e) {
  const backdrop = document.getElementById("pdfMetadataModalBackdrop");
  if (backdrop && backdrop.classList.contains("hidden")) {
    openPdfMetadataModal(e);
  } else {
    closePdfMetadataModal();
  }
}

async function applyPdfMetadataChanges() {
  const draft = pdfWorkshopDraft;
  if (!draft) return;

  const rawTitle = (document.getElementById("wmTitleInput")?.value || "").trim();
  const titulo = rawTitle.replace(/\.pdf$/i, "").trim() || draft.title || "Partitura";
  const compositor = (document.getElementById("wmComposerInput")?.value || "").trim();
  const periodo = (document.getElementById("wmPeriodInput")?.value || "").trim();
  const dotacion = (document.getElementById("wmGroupInput")?.value || "").trim();
  const studyStatus = (document.getElementById("wmStudyStatusSelect")?.value || "").trim();

  draft.title = titulo;
  draft.composer = compositor;
  draft.period = periodo;
  draft.group = dotacion;
  draft.ensemble = dotacion;
  draft.studyStatus = studyStatus;

  const modalTitleEl = document.getElementById("modalScoreTitle");
  if (modalTitleEl) {
    modalTitleEl.textContent = formatPdfEditorFilenameTitle(titulo);
  }

  // 1. Inyectar metadatos internos en el documento PDF mediante pdf-lib
  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc) {
        pdfWorkingDoc.setTitle(titulo);
        pdfWorkingDoc.setAuthor(compositor);
        pdfWorkingDoc.setSubject(periodo);
        pdfWorkingDoc.setKeywords([periodo, dotacion].filter(Boolean));
        await syncWorkingPdfBytesFromDoc();
      }
    } catch (err) {
      console.warn("Error inyectando metadatos en PDFLib.PDFDocument:", err);
    }
  }

  // 2. Actualizar registro en el catálogo activo y persistir en localStorage / IndexedDB
  const s = scores.find((item) => item.id === draft.id);
  if (s) {
    s.title = titulo;
    s.clean = titulo;
    s.composer = compositor;
    s.period = periodo;
    s.group = dotacion;
    s.ensemble = dotacion;
    s.studyStatus = studyStatus;
    s.raw = false;
    saveScoreMetadataOverride(s);
    if (s.isRealPdf) {
      try {
        // Si hay cambios de páginas sin guardar en el taller, persistir solo metadatos para no grabar ediciones descartables
        const bytesToPersist = !isPdfWorkshopDirty && draft.pdfBytes ? draft.pdfBytes.slice(0) : null;
        await saveRealPdfToDb(s, bytesToPersist);
      } catch (err) {
        triggerPdfToast(err?.message || "No se pudo guardar en almacenamiento");
        return;
      }
    }
    syncActiveReaderHeadersForScore(s);
  }

  // 3 y 4. Recalcular filtros dinámicos de Biblioteca y actualizar Programas / Repertorio
  refreshDynamicLibraryFilters();
  if (typeof renderSetlistDrawer === "function") renderSetlistDrawer();

  closePdfMetadataModal();
  triggerPdfToast("Metadatos actualizados");
}

function syncExtractModeBarsUI() {
  const normalFooter = document.getElementById("pdfNormalFooter");
  const extractFooter = document.getElementById("pdfExtractFooter");
  const strip = document.getElementById("workshopPagesStrip");
  if (normalFooter) normalFooter.classList.toggle("hidden", isPdfExtractMode);
  if (extractFooter) extractFooter.classList.toggle("hidden", !isPdfExtractMode);
  if (strip) strip.classList.toggle("is-extract-mode", isPdfExtractMode);
  updatePdfWorkshopHeaderCounts();
}

function togglePdfExtractMode(enable) {
  isPdfExtractMode = typeof enable === "boolean" ? enable : !isPdfExtractMode;
  selectedWorkshopPages.clear();
  syncExtractModeBarsUI();
  renderWorkshopPageStrip();
}

function renderWorkshopPageStrip() {
  const strip = document.getElementById("workshopPagesStrip");
  const draft = pdfWorkshopDraft;
  if (!strip || !draft) return;
  const items = draft.pageItems || [];
  const total = items.length;
  let html = "";

  const chkIco = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
  const zoomIco = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/></svg>`;
  const rotIco = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><polyline points="21 3 21 8 16 8"/></svg>`;
  const dupIco = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>`;
  const delIco = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`;

  const cleanTitle = draft.title || "Partitura";
  const cleanComp = (draft.composer || "").split("(")[0].trim();

  for (let p = 1; p <= total; p++) {
    const item = items[p - 1];
    const isSel = isPdfExtractMode ? selectedWorkshopPages.has(p) : focusedWorkshopPage === p;
    const isExtractChecked = isPdfExtractMode && selectedWorkshopPages.has(p);
    const isBlank = item.kind === "blank";
    const isGrandStaffSheet = item.sheetType === "grandstaff";
    const isStaffSheet = item.kind === "staff" || (isBlank && (item.sheetType === "staff" || isGrandStaffSheet));
    const rot = item.rotation || 0;
    const srcPageNum = item.sourcePage || p;
    const measureStart = (srcPageNum - 1) * 16 + 1;
    const measureEnd = srcPageNum * 16;
    const variantIdx = ((srcPageNum - 1) % 3) + 1;
    const pageThumbSrc =
      item.thumbUrl
        ? item.thumbUrl
        : p === 1 && !item.thumbUrl && draft.thumbDataUrl
        ? draft.thumbDataUrl
        : "";

    const buildClean8StaffSvgHtml = () => {
      let lines = "";
      if (isGrandStaffSheet) {
        for (let g = 0; g < 5; g++) {
          const topY = 18 + g * 51;
          const botY = topY + 21;
          for (let l = 0; l < 5; l++) {
            const yu = topY + l * 2.55;
            const yl = botY + l * 2.55;
            lines += `<line x1="21" y1="${yu}" x2="184" y2="${yu}" stroke="#1f1b18" stroke-width="0.6"/>`;
            lines += `<line x1="21" y1="${yl}" x2="184" y2="${yl}" stroke="#1f1b18" stroke-width="0.6"/>`;
          }
          const endY = botY + 4 * 2.55;
          const H = endY - topY;
          const W = 7.5;
          const xR = 19.2;
          lines += `<line x1="21" y1="${topY}" x2="21" y2="${endY}" stroke="#1f1b18" stroke-width="0.85"/>`;
          lines += `<path d="M ${xR} ${topY} C ${xR - 0.82 * W} ${topY + 0.04 * H}, ${xR - 0.96 * W} ${topY + 0.2 * H}, ${xR - 0.62 * W} ${topY + 0.36 * H} C ${xR - 0.42 * W} ${topY + 0.45 * H}, ${xR - 0.68 * W} ${topY + 0.49 * H}, ${xR - W} ${topY + 0.5 * H} C ${xR - 0.68 * W} ${topY + 0.51 * H}, ${xR - 0.42 * W} ${topY + 0.55 * H}, ${xR - 0.62 * W} ${topY + 0.64 * H} C ${xR - 0.96 * W} ${topY + 0.8 * H}, ${xR - 0.82 * W} ${topY + 0.96 * H}, ${xR} ${endY} C ${xR - 0.58 * W} ${topY + 0.94 * H}, ${xR - 0.62 * W} ${topY + 0.78 * H}, ${xR - 0.34 * W} ${topY + 0.64 * H} C ${xR - 0.18 * W} ${topY + 0.56 * H}, ${xR - 0.44 * W} ${topY + 0.515 * H}, ${xR - 0.8 * W} ${topY + 0.5 * H} C ${xR - 0.44 * W} ${topY + 0.485 * H}, ${xR - 0.18 * W} ${topY + 0.44 * H}, ${xR - 0.34 * W} ${topY + 0.36 * H} C ${xR - 0.62 * W} ${topY + 0.22 * H}, ${xR - 0.58 * W} ${topY + 0.06 * H}, ${xR} ${topY} Z" fill="#1f1b18"/>`;
        }
      } else {
        for (let s = 0; s < 8; s++) {
          const y0 = 26 + s * 32;
          for (let l = 0; l < 5; l++) {
            const y = y0 + l * 2.55;
            lines += `<line x1="16" y1="${y}" x2="184" y2="${y}" stroke="#1f1b18" stroke-width="0.6"/>`;
          }
        }
      }
      return `<svg viewBox="0 0 200 282" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" aria-hidden="true">${lines}</svg>`;
    };

    const sheetPreviewHtml =
      draft.isRealPdf && draft.pdfBytes && !isBlank
        ? `
        <div class="folio-preview-sheet pdf-thumb-folio-sheet has-real-thumb" style="transform: rotate(${rot}deg)">
          <img data-pdf-page-img="${p}" src="${pageThumbSrc}" alt="Pág ${p}" class="real-pdf-thumb-img ${pageThumbSrc ? "" : "is-loading-thumb"}" />
        </div>
      `
        : isStaffSheet
        ? `
        <div class="folio-preview-sheet pdf-thumb-folio-sheet is-blank-sheet is-staff-sheet" style="transform: rotate(${rot}deg)">
          ${buildClean8StaffSvgHtml()}
        </div>
      `
        : isBlank
        ? `
        <div class="folio-preview-sheet pdf-thumb-folio-sheet is-blank-sheet" style="transform: rotate(${rot}deg)">
          <div class="blank-sheet-inner"><span>Hoja en blanco</span></div>
        </div>
      `
      : srcPageNum === 1
      ? `
        <div class="folio-preview-sheet pdf-thumb-folio-sheet is-top-aligned" data-page-variant="1" style="transform: rotate(${rot}deg)">
          <div class="folio-preview-head">
            <strong>${cleanTitle}</strong>
            <small>${cleanComp} · c. 1–16</small>
          </div>
          <div class="mini-staves">
            <div class="mini-staff-bar"></div>
            <div class="mini-staff-bar"></div>
            <div class="mini-staff-bar"></div>
          </div>
          <div class="folio-preview-foot">
            <span>${draft.tuning || ""}</span>
            <span>Pág ${p}</span>
          </div>
        </div>
      `
      : `
        <div class="folio-preview-sheet pdf-thumb-folio-sheet is-top-aligned is-continuation-page" data-page-variant="${variantIdx}" style="transform: rotate(${rot}deg)">
          <div class="folio-preview-running-top">
            <strong>Pág ${p}</strong>
            <span>c. ${measureStart}–${measureEnd}</span>
          </div>
          <div class="mini-staves">
            <div class="mini-staff-bar"></div>
            <div class="mini-staff-bar"></div>
            <div class="mini-staff-bar"></div>
            <div class="mini-staff-bar"></div>
          </div>
          <div class="folio-preview-foot">
            <span>${cleanTitle}</span>
            <span>Pág ${p}</span>
          </div>
        </div>
      `;

    const topFloatingOverlay = isPdfExtractMode
      ? `
        <div class="pdf-card-extract-badge ${isExtractChecked ? "checked" : ""}" aria-hidden="true">
          ${isExtractChecked ? chkIco : ""}
        </div>
      `
      : `
        <div class="pdf-card-floating-actions" onclick="event.stopPropagation()">
          <button type="button" class="pdf-float-icon-btn zoom" onclick="openWorkshopPagePreview(${p}, event)" title="Vista previa ampliada" aria-label="Ver página ${p} en grande">${zoomIco}</button>
          <button type="button" class="pdf-float-icon-btn rot" onclick="rotateSingleWorkshopPage(event, ${p})" title="Rotar 90°" aria-label="Rotar página ${p}">${rotIco}</button>
          <button type="button" class="pdf-float-icon-btn dup" onclick="duplicateSingleWorkshopPage(event, ${p})" title="Duplicar página" aria-label="Duplicar página ${p}">${dupIco}</button>
          <button type="button" class="pdf-float-icon-btn del" onclick="deleteSingleWorkshopPage(event, ${p})" title="Eliminar página" aria-label="Eliminar página ${p}">${delIco}</button>
        </div>
      `;

    html += `
      <div class="folio-page-thumb pdf-lightbox-card ${isSel ? "active" : ""} ${isExtractChecked ? "is-extract-selected" : ""} ${isBlank ? "is-blank-page" : ""}"
           data-pdf-thumb-idx="${p - 1}"
           onpointerdown="onPdfThumbPointerDown(event, ${p - 1})"
           onclick="onWorkshopCardClick(${p}, this)"
           ondblclick="openWorkshopPagePreview(${p}, event)">
        <div class="pdf-thumb-sheet-wrap">
          ${sheetPreviewHtml}
          ${topFloatingOverlay}
        </div>
        <div class="pdf-thumb-foot-bar">
          <span class="pdf-thumb-num">Pág ${p}</span>
        </div>
      </div>
    `;
  }

  strip.innerHTML = html;
  updatePdfWorkshopHeaderCounts();
  hydrateWorkshopPdfPageThumbnails();
}

function onWorkshopCardClick(pNum) {
  if (!pdfWorkshopDraft) return;
  if (isPdfExtractMode) {
    if (selectedWorkshopPages.has(pNum)) {
      selectedWorkshopPages.delete(pNum);
    } else {
      selectedWorkshopPages.add(pNum);
    }
    renderWorkshopPageStrip();
  } else {
    focusedWorkshopPage = pNum;
    renderWorkshopPageStrip();
  }
}

function toggleWorkshopPageSelection(pNum) {
  onWorkshopCardClick(pNum);
}

function selectAllWorkshopPages() {
  if (!pdfWorkshopDraft) return;
  const total = Math.max(1, pdfWorkshopDraft.pageCount || 1);
  selectedWorkshopPages = new Set(Array.from({ length: total }, (_, i) => i + 1));
  renderWorkshopPageStrip();
}

function clearWorkshopPageSelection() {
  if (!pdfWorkshopDraft) return;
  selectedWorkshopPages.clear();
  renderWorkshopPageStrip();
}

function getAdjacentPageDimensions(doc, neighborIdx) {
  const defaultA4 = [595.28, 841.89];
  if (!doc || typeof doc.getPageCount !== "function") return defaultA4;
  const count = doc.getPageCount();
  if (count === 0) return defaultA4;
  const clampedIdx = Math.max(0, Math.min(count - 1, neighborIdx));
  try {
    const refPage = doc.getPage(clampedIdx);
    const { width, height } = refPage.getSize();
    if (width > 50 && height > 50) return [width, height];
  } catch (_) {}
  return defaultA4;
}

function drawVectorGrandBraceOnPdfLibPage(pdfPage, xRight, topY, bottomY, color) {
  // Llave caligráfica editorial (estilo Henle / Bravura) rellena con puntas finas y curvas esculpidas
  const H = Math.max(24, topY - bottomY);
  const W = Math.max(9.5, Math.min(13.5, H * 0.145));
  const f = (n) => Number(n.toFixed(2));
  const svgPath = [
    `M 0 0`,
    `C ${f(-0.82 * W)} ${f(0.04 * H)}, ${f(-0.96 * W)} ${f(0.20 * H)}, ${f(-0.62 * W)} ${f(0.36 * H)}`,
    `C ${f(-0.42 * W)} ${f(0.45 * H)}, ${f(-0.68 * W)} ${f(0.49 * H)}, ${f(-1.00 * W)} ${f(0.50 * H)}`,
    `C ${f(-0.68 * W)} ${f(0.51 * H)}, ${f(-0.42 * W)} ${f(0.55 * H)}, ${f(-0.62 * W)} ${f(0.64 * H)}`,
    `C ${f(-0.96 * W)} ${f(0.80 * H)}, ${f(-0.82 * W)} ${f(0.96 * H)}, 0 ${f(H)}`,
    `C ${f(-0.58 * W)} ${f(0.94 * H)}, ${f(-0.62 * W)} ${f(0.78 * H)}, ${f(-0.34 * W)} ${f(0.64 * H)}`,
    `C ${f(-0.18 * W)} ${f(0.56 * H)}, ${f(-0.44 * W)} ${f(0.515 * H)}, ${f(-0.80 * W)} ${f(0.50 * H)}`,
    `C ${f(-0.44 * W)} ${f(0.485 * H)}, ${f(-0.18 * W)} ${f(0.44 * H)}, ${f(-0.34 * W)} ${f(0.36 * H)}`,
    `C ${f(-0.62 * W)} ${f(0.22 * H)}, ${f(-0.58 * W)} ${f(0.06 * H)}, 0 0 Z`
  ].join(" ");

  if (typeof pdfPage.drawSvgPath === "function") {
    pdfPage.drawSvgPath(svgPath, {
      x: xRight,
      y: topY,
      color,
      borderWidth: 0
    });
  }
}

function drawVectorStavesOnPdfLibPage(pdfPage, dims, sheetType = "staff") {
  if (!pdfPage || !window.PDFLib || typeof pdfPage.drawLine !== "function") return;
  const width = (dims && dims[0]) || 595.28;
  const height = (dims && dims[1]) || 841.89;
  const marginTop = Math.max(64, height * 0.09);
  const marginBottom = Math.max(54, height * 0.075);
  // Rastral editorial estándar (-20% de aire interno entre líneas para mayor densidad musical por pentagrama)
  const lineGap = Math.max(5.0, Math.min(6.1, height * 0.0068));
  const staffHeight = lineGap * 4;
  const staffColor = window.PDFLib.rgb(0.12, 0.11, 0.10);

  if (sheetType === "grandstaff") {
    // Formato editorial clásico de doble sistema (piano / arpa): 5 sistemas dobles (10 pentagramas agrupados 2 a 2)
    // Conserva exactamente lineGap y el espacio interno entre ambos pentagramas del par
    const marginLeft = Math.max(54, width * 0.094);
    const marginRight = Math.max(42, width * 0.078);
    const gsMarginTop = Math.max(46, height * 0.064);
    const gsMarginBottom = Math.max(44, height * 0.058);
    const xStart = marginLeft;
    const xEnd = width - marginRight;
    const numSystems = 5;
    const intraGap = Math.max(28, lineGap * 5.8);
    const grandHeight = staffHeight * 2 + intraGap;
    const usableH = Math.max(260, height - gsMarginTop - gsMarginBottom - grandHeight);
    const systemStep = numSystems > 1 ? usableH / (numSystems - 1) : 0;

    for (let g = 0; g < numSystems; g++) {
      const upperTopY = height - gsMarginTop - g * systemStep;
      const lowerTopY = upperTopY - staffHeight - intraGap;
      const lowerBottomY = lowerTopY - staffHeight;

      for (let l = 0; l < 5; l++) {
        const yU = upperTopY - l * lineGap;
        const yL = lowerTopY - l * lineGap;
        pdfPage.drawLine({
          start: { x: xStart, y: yU },
          end: { x: xEnd, y: yU },
          thickness: 0.65,
          color: staffColor
        });
        pdfPage.drawLine({
          start: { x: xStart, y: yL },
          end: { x: xEnd, y: yL },
          thickness: 0.65,
          color: staffColor
        });
      }

      // Barra vertical izquierda uniendo ambos pentagramas del sistema
      pdfPage.drawLine({
        start: { x: xStart, y: upperTopY },
        end: { x: xStart, y: lowerBottomY },
        thickness: 0.9,
        color: staffColor
      });

      // Llave editorial caligráfica a la izquierda de la barra de sistema
      drawVectorGrandBraceOnPdfLibPage(pdfPage, xStart - 3.2, upperTopY, lowerBottomY, staffColor);
    }
    return;
  }

  // Formato editorial universal de hoja pautada limpia: 8 sistemas (pentagramas de 5 líneas)
  const marginX = Math.max(42, width * 0.078);
  const numStaves = 8;
  const usableH = Math.max(160, height - marginTop - marginBottom - staffHeight);
  const staffStep = numStaves > 1 ? usableH / (numStaves - 1) : 0;
  const xStart = marginX;
  const xEnd = width - marginX;

  for (let s = 0; s < numStaves; s++) {
    const topY = height - marginTop - s * staffStep;
    for (let l = 0; l < 5; l++) {
      const y = topY - l * lineGap;
      pdfPage.drawLine({
        start: { x: xStart, y },
        end: { x: xEnd, y },
        thickness: 0.65,
        color: staffColor
      });
    }
  }
}

async function addBlankPdfPage(afterPageOverride, sheetType = "blank") {
  const draft = pdfWorkshopDraft;
  if (!draft) return;
  const isGrandStaff = sheetType === "grandstaff";
  const isStaff = sheetType === "staff" || isGrandStaff;
  pushPdfWorkshopUndoState(
    isGrandStaff ? "+ Hoja pautada (doble sistema)" : isStaff ? "+ Hoja pautada" : "+ Hoja en blanco"
  );
  const items = draft.pageItems;
  const insertAfter =
    typeof afterPageOverride === "number"
      ? afterPageOverride
      : focusedWorkshopPage >= 1 && focusedWorkshopPage <= items.length
      ? focusedWorkshopPage
      : items.length;
  const targetIndex = Math.min(items.length, Math.max(0, insertAfter));

  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc) {
        const dims = getAdjacentPageDimensions(pdfWorkingDoc, Math.max(0, targetIndex - 1));
        const newPage =
          targetIndex >= pdfWorkingDoc.getPageCount()
            ? pdfWorkingDoc.addPage(dims)
            : pdfWorkingDoc.insertPage(targetIndex, dims);
        if (isStaff) {
          drawVectorStavesOnPdfLibPage(newPage, dims, isGrandStaff ? "grandstaff" : "staff");
        }
        await syncWorkingPdfBytesFromDoc();
      }
    } catch (err) {
      console.warn("Error insertando hoja en pdf-lib:", err);
    }
  }

  items.splice(targetIndex, 0, {
    id: `${isGrandStaff ? "grandstaff" : isStaff ? "staff" : "blank"}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    kind: isStaff ? "staff" : "blank",
    sheetType: isGrandStaff ? "grandstaff" : isStaff ? "staff" : "blank",
    originPage: null,
    label: isGrandStaff
      ? "Hoja pautada (doble sistema)"
      : isStaff
      ? "Hoja pautada (8 sistemas)"
      : "Hoja en blanco",
    rotation: 0,
    thumbUrl: null
  });

  draft.pageCount = items.length;
  draft.pages = `${draft.pageCount} págs.`;
  focusedWorkshopPage = targetIndex + 1;
  renderWorkshopPageStrip();
  triggerPdfToast(
    isGrandStaff
      ? `Hoja pautada (doble sistema) insertada (Pág ${focusedWorkshopPage})`
      : isStaff
      ? `Hoja pautada insertada (Pág ${focusedWorkshopPage})`
      : `Hoja en blanco insertada (Pág ${focusedWorkshopPage})`
  );
}

function insertBlankAfterPage(e, pNum) {
  if (e) e.stopPropagation();
  addBlankPdfPage(pNum);
}

async function duplicateSingleWorkshopPage(e, pNum) {
  if (e) e.stopPropagation();
  const draft = pdfWorkshopDraft;
  if (!draft) return;
  const items = draft.pageItems;
  if (pNum < 1 || pNum > items.length) return;

  pushPdfWorkshopUndoState("Duplicar página");
  const srcIndex = pNum - 1;
  const insertIndex = pNum;

  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc) {
        const [copiedPage] = await pdfWorkingDoc.copyPages(pdfWorkingDoc, [srcIndex]);
        if (insertIndex >= pdfWorkingDoc.getPageCount()) {
          pdfWorkingDoc.addPage(copiedPage);
        } else {
          pdfWorkingDoc.insertPage(insertIndex, copiedPage);
        }
        await syncWorkingPdfBytesFromDoc();
      }
    } catch (err) {
      console.warn("Error duplicando página con copyPages():", err);
    }
  }

  const origItem = items[srcIndex];
  const clonedItem = {
    ...origItem,
    id: `dup-${Date.now()}-${pNum}-${Math.random().toString(36).slice(2, 5)}`,
    label: `${origItem.label || `Pág ${pNum}`} (Copia)`,
    thumbUrl: origItem.thumbUrl || null
  };
  items.splice(insertIndex, 0, clonedItem);

  draft.pageCount = items.length;
  draft.pages = `${draft.pageCount} págs.`;
  focusedWorkshopPage = insertIndex + 1;
  renderWorkshopPageStrip();
  triggerPdfToast(`Pág ${pNum} duplicada`);
}

async function duplicateSelectedPdfPages() {
  await duplicateSingleWorkshopPage(null, focusedWorkshopPage || 1);
}

async function deleteSingleWorkshopPage(e, pNum) {
  if (e) e.stopPropagation();
  const draft = pdfWorkshopDraft;
  if (!draft) return;
  const items = draft.pageItems;
  if (items.length <= 1) {
    triggerPdfToast("El documento debe conservar al menos 1 página");
    return;
  }
  const removeIdx = pNum - 1;
  if (removeIdx < 0 || removeIdx >= items.length) return;

  pushPdfWorkshopUndoState(`Eliminar Pág ${pNum}`);

  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc && removeIdx < pdfWorkingDoc.getPageCount()) {
        pdfWorkingDoc.removePage(removeIdx);
        await syncWorkingPdfBytesFromDoc();
      }
    } catch (err) {
      console.warn("Error eliminando página con removePage():", err);
    }
  }

  items.splice(removeIdx, 1);
  draft.pageCount = items.length;
  draft.pages = `${draft.pageCount} págs.`;
  focusedWorkshopPage = Math.max(1, Math.min(items.length, pNum));
  renderWorkshopPageStrip();
  triggerPdfToast(`Pág ${pNum} eliminada`);
}

// ==========================================================================
// BLOQUE A (ESTILO FORSCORE): SELECCIÓN EN LOTE, ROTAR, COPIA, EXPORTAR Y VISTA PREVIA
// ==========================================================================
let pdfPreviewActivePage = 1;

function toggleSelectAllWorkshopPages() {
  if (!pdfWorkshopDraft) return;
  const total = Math.max(1, pdfWorkshopDraft.pageCount || 1);
  if (selectedWorkshopPages.size >= total) {
    selectedWorkshopPages.clear();
  } else {
    selectedWorkshopPages = new Set(Array.from({ length: total }, (_, i) => i + 1));
  }
  renderWorkshopPageStrip();
}

async function rotateWorkshopPages(pageNums, deltaDeg = 90) {
  const draft = pdfWorkshopDraft;
  if (!draft || !Array.isArray(pageNums) || pageNums.length === 0) return;
  const items = draft.pageItems || [];
  const validPages = [...new Set(pageNums)].filter((p) => p >= 1 && p <= items.length);
  if (validPages.length === 0) return;

  pushPdfWorkshopUndoState(validPages.length === 1 ? `Rotar Pág ${validPages[0]}` : `Rotar ${validPages.length} págs.`);

  let rotatedInPdfLib = false;
  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc) {
        const docCount = pdfWorkingDoc.getPageCount();
        for (const pNum of validPages) {
          const idx = pNum - 1;
          if (idx >= 0 && idx < docCount) {
            const pdfPage = pdfWorkingDoc.getPage(idx);
            const curAngle = (pdfPage.getRotation && pdfPage.getRotation().angle) || 0;
            const nextAngle = (curAngle + deltaDeg + 360) % 360;
            pdfPage.setRotation(window.PDFLib.degrees(nextAngle));
          }
        }
        await syncWorkingPdfBytesFromDoc();
        rotatedInPdfLib = true;
      }
    } catch (err) {
      console.warn("Error rotando páginas con pdf-lib:", err);
    }
  }

  for (const pNum of validPages) {
    const item = items[pNum - 1];
    if (!item) continue;
    if (rotatedInPdfLib && item.kind !== "blank") {
      item.rotation = 0;
      item.thumbUrl = null;
    } else {
      item.rotation = ((item.rotation || 0) + deltaDeg + 360) % 360;
    }
  }

  renderWorkshopPageStrip();
  triggerPdfToast(
    validPages.length === 1
      ? `Pág ${validPages[0]} rotada 90°`
      : `${validPages.length} páginas rotadas 90°`
  );
}

async function rotateSingleWorkshopPage(e, pNum) {
  if (e) e.stopPropagation();
  await rotateWorkshopPages([pNum], 90);
}

async function rotateSelectedWorkshopPages(deltaDeg = 90) {
  if (selectedWorkshopPages.size === 0) return;
  const sorted = Array.from(selectedWorkshopPages).sort((a, b) => a - b);
  await rotateWorkshopPages(sorted, deltaDeg);
}

async function duplicateSelectedWorkshopPagesBatch() {
  const draft = pdfWorkshopDraft;
  if (!draft || selectedWorkshopPages.size === 0) return;
  const items = draft.pageItems || [];
  const sortedDesc = Array.from(selectedWorkshopPages).sort((a, b) => b - a);

  pushPdfWorkshopUndoState(`Duplicar ${sortedDesc.length} págs.`);

  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc) {
        for (const pNum of sortedDesc) {
          const srcIdx = pNum - 1;
          const insIdx = pNum;
          if (srcIdx >= 0 && srcIdx < pdfWorkingDoc.getPageCount()) {
            const [copiedPage] = await pdfWorkingDoc.copyPages(pdfWorkingDoc, [srcIdx]);
            if (insIdx >= pdfWorkingDoc.getPageCount()) {
              pdfWorkingDoc.addPage(copiedPage);
            } else {
              pdfWorkingDoc.insertPage(insIdx, copiedPage);
            }
          }
        }
        await syncWorkingPdfBytesFromDoc();
      }
    } catch (err) {
      console.warn("Error duplicando páginas en lote:", err);
    }
  }

  for (const pNum of sortedDesc) {
    const srcIdx = pNum - 1;
    const origItem = items[srcIdx];
    if (!origItem) continue;
    const cloned = {
      ...origItem,
      id: `dup-${Date.now()}-${pNum}-${Math.random().toString(36).slice(2, 5)}`,
      label: `${origItem.label || `Pág ${pNum}`} (Copia)`,
      thumbUrl: origItem.thumbUrl || null
    };
    items.splice(pNum, 0, cloned);
  }

  draft.pageCount = items.length;
  draft.pages = `${draft.pageCount} págs.`;
  selectedWorkshopPages.clear();
  renderWorkshopPageStrip();
  triggerPdfToast(
    sortedDesc.length === 1 ? "1 página duplicada" : `${sortedDesc.length} páginas duplicadas`
  );
}

async function deleteSelectedWorkshopPagesBatch() {
  const draft = pdfWorkshopDraft;
  if (!draft || selectedWorkshopPages.size === 0) return;
  const items = draft.pageItems || [];
  if (selectedWorkshopPages.size >= items.length) {
    triggerPdfToast("El documento debe conservar al menos 1 página");
    return;
  }

  const sortedDesc = Array.from(selectedWorkshopPages).sort((a, b) => b - a);
  pushPdfWorkshopUndoState(`Eliminar ${sortedDesc.length} págs.`);

  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc) {
        for (const pNum of sortedDesc) {
          const idx = pNum - 1;
          if (idx >= 0 && idx < pdfWorkingDoc.getPageCount()) {
            pdfWorkingDoc.removePage(idx);
          }
        }
        await syncWorkingPdfBytesFromDoc();
      }
    } catch (err) {
      console.warn("Error eliminando páginas en lote:", err);
    }
  }

  for (const pNum of sortedDesc) {
    const idx = pNum - 1;
    if (idx >= 0 && idx < items.length) {
      items.splice(idx, 1);
    }
  }

  draft.pageCount = items.length;
  draft.pages = `${draft.pageCount} págs.`;
  selectedWorkshopPages.clear();
  focusedWorkshopPage = Math.max(1, Math.min(items.length, focusedWorkshopPage || 1));
  renderWorkshopPageStrip();
  triggerPdfToast(
    sortedDesc.length === 1 ? "1 página eliminada" : `${sortedDesc.length} páginas eliminadas`
  );
}

function togglePdfSaveMenu(e) {
  if (e && typeof e.stopPropagation === "function") e.stopPropagation();
  const dd = document.getElementById("pdfSaveDropdown");
  const btn = document.getElementById("btnTogglePdfSaveMenu");
  if (!dd) return;
  const shouldOpen = typeof e === "boolean" ? e : dd.classList.contains("hidden");
  dd.classList.toggle("hidden", !shouldOpen);
  if (btn) btn.setAttribute("aria-expanded", String(shouldOpen));
}

document.addEventListener("click", (ev) => {
  const wrap = document.getElementById("pdfSaveSplitWrap");
  if (wrap && !wrap.contains(ev.target)) {
    togglePdfSaveMenu(false);
  }
  const addWrap = document.getElementById("pdfAddSheetWrap");
  const moreWrap = document.getElementById("pdfMoreToolsWrap");
  if ((!addWrap || !addWrap.contains(ev.target)) && (!moreWrap || !moreWrap.contains(ev.target))) {
    closeAllPdfFooterPopovers();
  }
});

// ==========================================================================
// BLOQUE B: MENÚS + HOJA / MÁS, INVERTIR ORDEN Y REMAPEO AUTOMÁTICO DE ANOTACIONES
// ==========================================================================
function closeAllPdfFooterPopovers() {
  const addDd = document.getElementById("pdfAddSheetDropdown");
  const moreDd = document.getElementById("pdfMoreToolsDropdown");
  const addBtn = document.getElementById("btnToggleAddSheetMenu");
  const moreBtn = document.getElementById("btnToggleMoreToolsMenu");
  if (addDd) addDd.classList.add("hidden");
  if (moreDd) moreDd.classList.add("hidden");
  if (addBtn) addBtn.setAttribute("aria-expanded", "false");
  if (moreBtn) moreBtn.setAttribute("aria-expanded", "false");
}

function togglePdfFooterPopover(which, e) {
  if (e && typeof e.stopPropagation === "function") e.stopPropagation();
  const targetId = which === "addSheet" ? "pdfAddSheetDropdown" : "pdfMoreToolsDropdown";
  const btnId = which === "addSheet" ? "btnToggleAddSheetMenu" : "btnToggleMoreToolsMenu";
  const dd = document.getElementById(targetId);
  if (!dd) return;
  const wasHidden = dd.classList.contains("hidden");
  closeAllPdfFooterPopovers();
  togglePdfSaveMenu(false);
  if (wasHidden) {
    dd.classList.remove("hidden");
    const btn = document.getElementById(btnId);
    if (btn) btn.setAttribute("aria-expanded", "true");
  }
}

async function reverseWorkshopPagesOrder() {
  const draft = pdfWorkshopDraft;
  if (!draft || !draft.pageItems || draft.pageItems.length < 2) {
    triggerPdfToast("Se necesitan al menos 2 páginas para invertir el orden");
    return;
  }

  pushPdfWorkshopUndoState("Invertir orden");

  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc) {
        const count = pdfWorkingDoc.getPageCount();
        const revIndices = Array.from({ length: count }, (_, i) => count - 1 - i);
        const reversedDoc = await window.PDFLib.PDFDocument.create();
        const copied = await reversedDoc.copyPages(pdfWorkingDoc, revIndices);
        copied.forEach((p) => reversedDoc.addPage(p));
        pdfWorkingDoc = reversedDoc;
        await syncWorkingPdfBytesFromDoc();
      }
    } catch (err) {
      console.warn("Error invirtiendo orden de páginas en pdf-lib:", err);
    }
  }

  draft.pageItems.reverse();
  focusedWorkshopPage = 1;
  renderWorkshopPageStrip();
  triggerPdfToast("Orden de páginas invertido");
}

function remapStudyAnnotationsForScorePages(scoreId, finalPageItems) {
  if (!scoreId || !Array.isArray(finalPageItems)) return;
  const prefix = `${scoreId}:`;
  const oldStrokesByPage = {};
  const oldMoldsByPage = {};

  if (typeof studyPageStrokes === "object" && studyPageStrokes) {
    Object.keys(studyPageStrokes).forEach((key) => {
      if (key.startsWith(prefix)) {
        const p = Number(key.slice(prefix.length));
        if (p >= 1) oldStrokesByPage[p] = studyPageStrokes[key];
        delete studyPageStrokes[key];
      }
    });
  }

  if (typeof studyPageMoldItems === "object" && studyPageMoldItems) {
    Object.keys(studyPageMoldItems).forEach((key) => {
      if (key.startsWith(prefix)) {
        const p = Number(key.slice(prefix.length));
        if (p >= 1) oldMoldsByPage[p] = studyPageMoldItems[key];
        delete studyPageMoldItems[key];
      }
    });
  }

  const oldBookmarks =
    typeof studyBookmarks === "object" && studyBookmarks && studyBookmarks[scoreId]
      ? new Set(studyBookmarks[scoreId])
      : new Set();
  const newBookmarks = new Set();

  finalPageItems.forEach((item, idx) => {
    const newPage = idx + 1;
    const orig = item && typeof item.originPage === "number" ? item.originPage : null;
    if (!orig) return;

    const newKey = `${scoreId}:${newPage}`;
    if (oldStrokesByPage[orig] && oldStrokesByPage[orig].length > 0) {
      studyPageStrokes[newKey] = JSON.parse(JSON.stringify(oldStrokesByPage[orig]));
    }
    if (oldMoldsByPage[orig] && oldMoldsByPage[orig].length > 0) {
      studyPageMoldItems[newKey] = JSON.parse(JSON.stringify(oldMoldsByPage[orig]));
    }
    if (oldBookmarks.has(orig)) {
      newBookmarks.add(newPage);
    }
  });

  if (typeof studyBookmarks === "object" && studyBookmarks) {
    if (newBookmarks.size > 0) {
      studyBookmarks[scoreId] = newBookmarks;
    } else {
      delete studyBookmarks[scoreId];
    }
    if (typeof saveStudyBookmarksToStorage === "function") {
      saveStudyBookmarksToStorage();
    }
  }

  if (typeof persistStudyAnnotationsToStorage === "function") {
    persistStudyAnnotationsToStorage();
  }
}

// ==========================================================================
// BLOQUE C1: RECORTE DE MÁRGENES (CROP ESTILO FORSCORE iOS)
// ==========================================================================
let pdfCropActivePage = 1;
let pdfCropScope = "single"; // 'single' | 'parity' | 'all'
let pdfCropRect = { left: 0.04, top: 0.04, right: 0.96, bottom: 0.96 };
let pdfCropDragBound = false;

function openPdfCropModalFromPreview() {
  const targetP = pdfPreviewActivePage || focusedWorkshopPage || 1;
  closeWorkshopPagePreview();
  openPdfCropModal(targetP);
}

async function openPdfCropModal(pNum = 1) {
  const draft = pdfWorkshopDraft;
  if (!draft) return;
  if (!draft.isRealPdf || !draft.pdfBytes || !window.pdfjsLib || !window.PDFLib) {
    triggerPdfToast("El recorte de márgenes requiere una partitura PDF real");
    return;
  }
  const total = Math.max(1, (draft.pageItems || []).length);
  pdfCropActivePage = Math.max(1, Math.min(total, Number(pNum) || 1));
  pdfCropScope = "single";
  pdfCropRect = { left: 0, top: 0, right: 1, bottom: 1 };

  const backdrop = document.getElementById("pdfCropModalBackdrop");
  if (!backdrop) return;
  backdrop.classList.remove("hidden");

  document.querySelectorAll("#pdfCropModalBackdrop .pdf-scope-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.cropScope === "single");
  });
  bindPdfCropBoxPointerEvents();
  await renderPdfCropCanvas();
}

function closePdfCropModal() {
  const backdrop = document.getElementById("pdfCropModalBackdrop");
  if (backdrop) backdrop.classList.add("hidden");
}

function setPdfCropScope(scope, btnEl) {
  pdfCropScope = scope || "single";
  document.querySelectorAll("#pdfCropModalBackdrop .pdf-scope-pill").forEach((b) => {
    b.classList.toggle("active", b === btnEl || b.dataset.cropScope === pdfCropScope);
  });
}

async function stepPdfCropPage(dir) {
  const draft = pdfWorkshopDraft;
  if (!draft) return;
  const total = Math.max(1, (draft.pageItems || []).length);
  const next = pdfCropActivePage + dir;
  if (next < 1 || next > total) return;
  pdfCropActivePage = next;
  await renderPdfCropCanvas();
}

function resetPdfCropBox() {
  pdfCropRect = { left: 0, top: 0, right: 1, bottom: 1 };
  syncPdfCropBoxOverlay();
}

function syncPdfCropBoxOverlay() {
  const box = document.getElementById("pdfCropBox");
  const veil = document.getElementById("pdfCropVeil");
  if (!box) return;
  const l = Math.max(0, Math.min(0.85, pdfCropRect.left));
  const t = Math.max(0, Math.min(0.85, pdfCropRect.top));
  const r = Math.max(l + 0.12, Math.min(1, pdfCropRect.right));
  const b = Math.max(t + 0.12, Math.min(1, pdfCropRect.bottom));
  pdfCropRect = { left: l, top: t, right: r, bottom: b };

  const lp = (l * 100).toFixed(2);
  const tp = (t * 100).toFixed(2);
  const rp = (r * 100).toFixed(2);
  const bp = (b * 100).toFixed(2);
  box.style.left = `${lp}%`;
  box.style.top = `${tp}%`;
  box.style.width = `${((r - l) * 100).toFixed(2)}%`;
  box.style.height = `${((b - t) * 100).toFixed(2)}%`;

  if (veil) {
    veil.style.clipPath = `polygon(0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% ${tp}%, ${lp}% ${tp}%, ${lp}% ${bp}%, ${rp}% ${bp}%, ${rp}% ${tp}%, 0% ${tp}%)`;
  }
}

function bindPdfCropBoxPointerEvents() {
  if (pdfCropDragBound) return;
  const box = document.getElementById("pdfCropBox");
  const wrap = document.getElementById("pdfCropCanvasWrap");
  if (!box || !wrap) return;
  pdfCropDragBound = true;

  box.addEventListener("pointerdown", (e) => {
    const handleEl = e.target.closest("[data-crop-handle]");
    const mode = handleEl ? handleEl.dataset.cropHandle : "move";
    e.preventDefault();
    e.stopPropagation();
    const rect = wrap.getBoundingClientRect();
    if (rect.width < 20 || rect.height < 20) return;

    const startX = e.clientX;
    const startY = e.clientY;
    const orig = { ...pdfCropRect };
    const minSpan = 0.14;

    const onMove = (ev) => {
      const dx = (ev.clientX - startX) / rect.width;
      const dy = (ev.clientY - startY) / rect.height;
      let { left, top, right, bottom } = orig;

      if (mode === "move") {
        const w = orig.right - orig.left;
        const h = orig.bottom - orig.top;
        left = Math.max(0, Math.min(1 - w, orig.left + dx));
        top = Math.max(0, Math.min(1 - h, orig.top + dy));
        right = left + w;
        bottom = top + h;
      } else {
        if (mode.includes("w")) left = Math.max(0, Math.min(orig.right - minSpan, orig.left + dx));
        if (mode.includes("e")) right = Math.min(1, Math.max(orig.left + minSpan, orig.right + dx));
        if (mode.includes("n")) top = Math.max(0, Math.min(orig.bottom - minSpan, orig.top + dy));
        if (mode.includes("s")) bottom = Math.min(1, Math.max(orig.top + minSpan, orig.bottom + dy));
      }
      pdfCropRect = { left, top, right, bottom };
      syncPdfCropBoxOverlay();
    };

    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  });
}

async function renderPdfCropCanvas() {
  const draft = pdfWorkshopDraft;
  if (!draft || !draft.pdfBytes || !window.pdfjsLib) return;
  const total = Math.max(1, (draft.pageItems || []).length);
  const pNum = Math.max(1, Math.min(total, pdfCropActivePage));
  pdfCropActivePage = pNum;

  const lbl = document.getElementById("pdfCropPageLabel");
  const prevBtn = document.getElementById("btnPdfCropPrev");
  const nextBtn = document.getElementById("btnPdfCropNext");
  const parityBtn = document.getElementById("btnCropScopeParity");
  if (lbl) lbl.textContent = `Pág. ${pNum} / ${total}`;
  if (prevBtn) prevBtn.disabled = pNum <= 1;
  if (nextBtn) nextBtn.disabled = pNum >= total;
  if (parityBtn) parityBtn.textContent = pNum % 2 === 1 ? "Impares" : "Pares";

  const canvas = document.getElementById("pdfCropCanvas");
  if (!canvas) return;
  try {
    const loadingTask = window.pdfjsLib.getDocument({ data: draft.pdfBytes.slice(0) });
    const pdfDoc = await loadingTask.promise;
    const page = await pdfDoc.getPage(pNum);
    const viewport = page.getViewport({ scale: 1.15 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    await page.render({ canvasContext: ctx, viewport }).promise;
    syncPdfCropBoxOverlay();
  } catch (err) {
    console.warn("Error renderizando lienzo de recorte:", err);
  }
}

function autoDetectPdfCropBounds() {
  const canvas = document.getElementById("pdfCropCanvas");
  if (!canvas || canvas.width < 20 || canvas.height < 20) return;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const w = canvas.width;
  const h = canvas.height;
  const imgData = ctx.getImageData(0, 0, w, h).data;

  const rowDark = new Uint32Array(h);
  const colDark = new Uint32Array(w);
  const step = 2;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const i = (y * w + x) * 4;
      const lum = imgData[i] * 0.299 + imgData[i + 1] * 0.587 + imgData[i + 2] * 0.114;
      if (lum < 220) {
        rowDark[y]++;
        colDark[x]++;
      }
    }
  }

  const minColHits = Math.max(2, Math.floor((h / step) * 0.004));
  const minRowHits = Math.max(2, Math.floor((w / step) * 0.004));

  let minX = 0, maxX = w - 1, minY = 0, maxY = h - 1;
  for (let x = 0; x < w; x += step) { if (colDark[x] >= minColHits) { minX = x; break; } }
  for (let x = w - 1; x >= 0; x -= step) { if (colDark[x] >= minColHits) { maxX = x; break; } }
  for (let y = 0; y < h; y += step) { if (rowDark[y] >= minRowHits) { minY = y; break; } }
  for (let y = h - 1; y >= 0; y -= step) { if (rowDark[y] >= minRowHits) { maxY = y; break; } }

  if (maxX - minX < w * 0.15 || maxY - minY < h * 0.15) {
    triggerPdfToast("No se detectaron márgenes extra para recortar");
    return;
  }

  const padX = w * 0.025;
  const padY = h * 0.025;
  pdfCropRect = {
    left: Math.max(0, (minX - padX) / w),
    top: Math.max(0, (minY - padY) / h),
    right: Math.min(1, (maxX + padX) / w),
    bottom: Math.min(1, (maxY + padY) / h)
  };
  syncPdfCropBoxOverlay();
  triggerPdfToast("Márgenes detectados automáticamente");
}

async function applyPdfCropToWorkshop() {
  const draft = pdfWorkshopDraft;
  if (!draft || !draft.isRealPdf || !window.PDFLib || isPdfWorkshopBusy) return;
  isPdfWorkshopBusy = true;
  const applyBtn = document.getElementById("btnApplyPdfCrop");
  const prevLbl = applyBtn ? applyBtn.textContent : "";
  if (applyBtn) {
    applyBtn.disabled = true;
    applyBtn.textContent = "Recortando…";
  }
  const items = draft.pageItems || [];
  const total = items.length;

  const targetPages = [];
  if (pdfCropScope === "all") {
    for (let p = 1; p <= total; p++) targetPages.push(p);
  } else if (pdfCropScope === "parity") {
    const wantOdd = pdfCropActivePage % 2 === 1;
    for (let p = 1; p <= total; p++) {
      if ((p % 2 === 1) === wantOdd) targetPages.push(p);
    }
  } else {
    targetPages.push(pdfCropActivePage);
  }

  // P1: Aviso preventivo si alguna página objetivo ya tiene anotaciones en Modo Estudio
  const annotatedTargets = targetPages.filter((pNum) => {
    const origPage = items[pNum - 1]?.originPage || pNum;
    const key = `${draft.id}:${origPage}`;
    const hasStrokes = typeof studyPageStrokes === "object" && Array.isArray(studyPageStrokes[key]) && studyPageStrokes[key].length > 0;
    const hasMolds = typeof studyPageMoldItems === "object" && Array.isArray(studyPageMoldItems[key]) && studyPageMoldItems[key].length > 0;
    return hasStrokes || hasMolds;
  });
  if (annotatedTargets.length > 0) {
    const cropMsg = `Hay anotaciones guardadas en ${annotatedTargets.length === 1 ? "1 página" : `${annotatedTargets.length} páginas`} que vas a recortar. Al cambiar los márgenes, los trazos previos podrían desplazarse respecto al pentagrama.`;
    const proceed =
      typeof openCadenzaConfirm === "function"
        ? await openCadenzaConfirm({
            title: "Recortar páginas con anotaciones",
            message: cropMsg,
            confirmLabel: "Aplicar recorte",
            cancelLabel: "Cancelar"
          })
        : true;
    if (!proceed) {
      isPdfWorkshopBusy = false;
      if (applyBtn) {
        applyBtn.disabled = false;
        applyBtn.textContent = prevLbl || "Aplicar recorte";
      }
      return;
    }
  }

  pushPdfWorkshopUndoState("Recortar márgenes");

  try {
    if (!pdfWorkingDoc && draft.pdfBytes) {
      pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
    }
    if (!pdfWorkingDoc) return;

    const { left: l, top: t, right: r, bottom: b } = pdfCropRect;
    const docCount = pdfWorkingDoc.getPageCount();

    for (const pNum of targetPages) {
      const idx = pNum - 1;
      if (idx < 0 || idx >= docCount) continue;
      const pdfPage = pdfWorkingDoc.getPage(idx);
      const box =
        (typeof pdfPage.getCropBox === "function" && pdfPage.getCropBox()) ||
        pdfPage.getMediaBox();
      const rot = (((pdfPage.getRotation && pdfPage.getRotation().angle) || 0) % 360 + 360) % 360;

      let nx, ny, nw, nh;
      if (rot === 90) {
        nx = box.x + t * box.width;
        nw = (b - t) * box.width;
        ny = box.y + l * box.height;
        nh = (r - l) * box.height;
      } else if (rot === 180) {
        nx = box.x + (1 - r) * box.width;
        nw = (r - l) * box.width;
        ny = box.y + t * box.height;
        nh = (b - t) * box.height;
      } else if (rot === 270) {
        nx = box.x + (1 - b) * box.width;
        nw = (b - t) * box.width;
        ny = box.y + (1 - r) * box.height;
        nh = (r - l) * box.height;
      } else {
        nx = box.x + l * box.width;
        nw = (r - l) * box.width;
        ny = box.y + (1 - b) * box.height;
        nh = (b - t) * box.height;
      }

      if (nw > 40 && nh > 40) {
        pdfPage.setCropBox(nx, ny, nw, nh);
        if (items[idx]) items[idx].thumbUrl = null;
      }
    }

    await syncWorkingPdfBytesFromDoc();
    closePdfCropModal();
    renderWorkshopPageStrip();
    triggerPdfToast(
      targetPages.length === 1
        ? `Márgenes recortados en Pág. ${targetPages[0]}`
        : `Márgenes recortados en ${targetPages.length} páginas`
    );
  } catch (err) {
    console.warn("Error aplicando recorte de márgenes:", err);
    triggerPdfToast("No se pudo aplicar el recorte");
  } finally {
    isPdfWorkshopBusy = false;
    if (applyBtn) {
      applyBtn.disabled = false;
      applyBtn.textContent = prevLbl || "Aplicar recorte";
    }
  }
}

// ==========================================================================
// BLOQUE C2: ESCANEO DE PARTITURAS CON CÁMARA (ESTILO FORSCORE SCAN)
// ==========================================================================
let pdfScanPages = [];
let pdfScanActiveIdx = 0;
let pdfScanTargetMode = "workshop"; // 'workshop' | 'newdoc'
let pdfScanNewDocTitle = "";

function openPdfScanModal(mode = "workshop", customTitle = "") {
  if (mode === "workshop" && !pdfWorkshopDraft) return;
  pdfScanTargetMode = mode === "newdoc" ? "newdoc" : "workshop";
  pdfScanNewDocTitle = (customTitle || "").trim();
  pdfScanPages = [];
  pdfScanActiveIdx = 0;
  const backdrop = document.getElementById("pdfScanModalBackdrop");
  if (!backdrop) return;
  backdrop.classList.remove("hidden");
  syncPdfScanModalUI();
}

function closePdfScanModal() {
  const backdrop = document.getElementById("pdfScanModalBackdrop");
  if (backdrop) backdrop.classList.add("hidden");
  pdfScanPages = [];
  pdfScanActiveIdx = 0;
}

function triggerPdfScanCamera() {
  const inp = document.getElementById("pdfScanCameraInput");
  if (!inp) return;
  inp.value = "";
  inp.click();
}

function triggerPdfScanGallery() {
  const inp = document.getElementById("pdfScanGalleryInput");
  if (!inp) return;
  inp.value = "";
  inp.click();
}

function loadImageFileToElement(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

async function handlePdfScanCameraFiles(fileList) {
  if (!fileList || fileList.length === 0) return;
  for (const file of Array.from(fileList)) {
    const looksLikeImg = (file.type && file.type.startsWith("image/")) || isSupportedImageFile(file);
    if (!looksLikeImg) continue;
    try {
      const img = await loadImageFileToElement(file);
      pdfScanPages.push({
        id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        img,
        rotation: 0,
        filter: "score",
        corners: null, // { tl:{x,y}, tr:{x,y}, br:{x,y}, bl:{x,y} } normalizados 0..1
        editingCorners: false
      });
      pdfScanActiveIdx = pdfScanPages.length - 1;
    } catch (err) {
      console.warn("Error leyendo imagen escaneada:", err);
    }
  }
  syncPdfScanModalUI();
}

function renderProcessedScanToCanvas(scanItem, targetCanvas, maxDim = 1600) {
  if (!scanItem || !scanItem.img || !targetCanvas) return;
  const img = scanItem.img;
  const rot = ((scanItem.rotation || 0) % 360 + 360) % 360;
  const isSwap = rot === 90 || rot === 270;
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));

  targetCanvas.width = isSwap ? drawH : drawW;
  targetCanvas.height = isSwap ? drawW : drawH;
  const ctx = targetCanvas.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, targetCanvas.width, targetCanvas.height);

  ctx.save();
  ctx.translate(targetCanvas.width / 2, targetCanvas.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();

  if (scanItem.filter === "color") return;

  // Normalización local de iluminación (estilo escáner profesional Adobe Scan / forScore):
  // Estima el mapa de luz/sombras del papel a baja resolución y lo divide para dejar el papel uniforme
  const W = targetCanvas.width;
  const H = targetCanvas.height;
  const bgW = Math.max(24, Math.min(72, Math.round(W / 18)));
  const bgH = Math.max(24, Math.min(72, Math.round(H / 18)));
  const bgCanvas = document.createElement("canvas");
  bgCanvas.width = bgW;
  bgCanvas.height = bgH;
  const bgCtx = bgCanvas.getContext("2d", { willReadFrequently: true });
  bgCtx.imageSmoothingEnabled = true;
  bgCtx.drawImage(targetCanvas, 0, 0, bgW, bgH);

  // Suavizado ligero del mapa de fondo para ignorar líneas de pentagrama y capturar solo sombras del papel
  const bgSmall = bgCtx.getImageData(0, 0, bgW, bgH).data;
  const bgLum = new Float32Array(bgW * bgH);
  for (let i = 0; i < bgW * bgH; i++) {
    bgLum[i] = bgSmall[i * 4] * 0.299 + bgSmall[i * 4 + 1] * 0.587 + bgSmall[i * 4 + 2] * 0.114;
  }
  // Filtro máximo-suave (dilatación + promedio 3x3) para estimar el tono real del papel bajo la tinta
  const bgPaper = new Float32Array(bgW * bgH);
  for (let y = 0; y < bgH; y++) {
    for (let x = 0; x < bgW; x++) {
      let sum = 0;
      let maxV = 0;
      let cnt = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const ny = Math.max(0, Math.min(bgH - 1, y + dy));
        for (let dx = -2; dx <= 2; dx++) {
          const nx = Math.max(0, Math.min(bgW - 1, x + dx));
          const v = bgLum[ny * bgW + nx];
          if (v > maxV) maxV = v;
          sum += v;
          cnt++;
        }
      }
      bgPaper[y * bgW + x] = maxV * 0.65 + (sum / cnt) * 0.35;
    }
  }

  const imgData = ctx.getImageData(0, 0, W, H);
  const d = imgData.data;
  const scaleX = (bgW - 1) / Math.max(1, W - 1);
  const scaleY = (bgH - 1) / Math.max(1, H - 1);
  const isScoreBW = scanItem.filter !== "gray";

  for (let y = 0; y < H; y++) {
    const gy = y * scaleY;
    const y0 = Math.floor(gy);
    const y1 = Math.min(bgH - 1, y0 + 1);
    const fy = gy - y0;
    const row0 = y0 * bgW;
    const row1 = y1 * bgW;

    for (let x = 0; x < W; x++) {
      const gx = x * scaleX;
      const x0 = Math.floor(gx);
      const x1 = Math.min(bgW - 1, x0 + 1);
      const fx = gx - x0;

      // Interpolación bilineal del fondo local de papel
      const b0 = bgPaper[row0 + x0] * (1 - fx) + bgPaper[row0 + x1] * fx;
      const b1 = bgPaper[row1 + x0] * (1 - fx) + bgPaper[row1 + x1] * fx;
      const localPaper = Math.max(48, b0 * (1 - fy) + b1 * fy);

      const idx = (y * W + x) * 4;
      const lum = d[idx] * 0.299 + d[idx + 1] * 0.587 + d[idx + 2] * 0.114;
      // División de iluminación: normaliza papel sombreado y papel iluminado al mismo blanco
      const norm = Math.min(255, (lum / localPaper) * 255);

      let out;
      if (isScoreBW) {
        // Curva editorial "Partitura B/N": papel blanco puro + tinta grafito nítida con suavizado antialiasing
        if (norm >= 224) out = 255;
        else if (norm <= 138) out = Math.max(12, Math.round((norm / 138) * 34));
        else {
          const t = (norm - 138) / (224 - 138);
          const smooth = t * t * (3 - 2 * t);
          out = Math.round(34 + smooth * 221);
        }
      } else {
        // Modo "Grises": limpia sombras de fondo conservando lápiz tenue y matices suaves
        if (norm >= 238) out = 255;
        else if (norm <= 70) out = Math.round(norm * 0.65);
        else out = Math.round(((norm - 70) / (238 - 70)) * 210 + 45);
      }

      d[idx] = d[idx + 1] = d[idx + 2] = out;
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

function getDefaultScanCorners() {
  return {
    tl: { x: 0.05, y: 0.05 },
    tr: { x: 0.95, y: 0.05 },
    br: { x: 0.95, y: 0.95 },
    bl: { x: 0.05, y: 0.95 }
  };
}

function drawRotatedScanSource(img, rotDeg, maxDim) {
  const rot = ((rotDeg || 0) % 360 + 360) % 360;
  const isSwap = rot === 90 || rot === 270;
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
  const drawW = Math.max(1, Math.round(srcW * scale));
  const drawH = Math.max(1, Math.round(srcH * scale));
  const c = document.createElement("canvas");
  c.width = isSwap ? drawH : drawW;
  c.height = isSwap ? drawW : drawH;
  const ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.save();
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((rot * Math.PI) / 180);
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
  return c;
}

// P2: Corrección de perspectiva por mapeo bilineal inverso (4 esquinas → rectángulo limpio)
async function warpScanQuadToCanvasAsync(srcCanvas, corners, targetCanvas) {
  const sw = srcCanvas.width;
  const sh = srcCanvas.height;
  const pTL = { x: corners.tl.x * sw, y: corners.tl.y * sh };
  const pTR = { x: corners.tr.x * sw, y: corners.tr.y * sh };
  const pBR = { x: corners.br.x * sw, y: corners.br.y * sh };
  const pBL = { x: corners.bl.x * sw, y: corners.bl.y * sh };

  const topW = Math.hypot(pTR.x - pTL.x, pTR.y - pTL.y);
  const botW = Math.hypot(pBR.x - pBL.x, pBR.y - pBL.y);
  const leftH = Math.hypot(pBL.x - pTL.x, pBL.y - pTL.y);
  const rightH = Math.hypot(pBR.x - pTR.x, pBR.y - pTR.y);

  const outW = Math.max(32, Math.round(Math.max(topW, botW)));
  const outH = Math.max(32, Math.round(Math.max(leftH, rightH)));
  targetCanvas.width = outW;
  targetCanvas.height = outH;

  const sCtx = srcCanvas.getContext("2d", { willReadFrequently: true });
  const sData = sCtx.getImageData(0, 0, sw, sh).data;
  const dCtx = targetCanvas.getContext("2d", { willReadFrequently: true });
  const dImg = dCtx.createImageData(outW, outH);
  const dData = dImg.data;

  for (let y = 0; y < outH; y++) {
    const v = outH > 1 ? y / (outH - 1) : 0;
    const lx = pTL.x + (pBL.x - pTL.x) * v;
    const ly = pTL.y + (pBL.y - pTL.y) * v;
    const rx = pTR.x + (pBR.x - pTR.x) * v;
    const ry = pTR.y + (pBR.y - pTR.y) * v;

    for (let x = 0; x < outW; x++) {
      const u = outW > 1 ? x / (outW - 1) : 0;
      const sx = Math.max(0, Math.min(sw - 1, Math.round(lx + (rx - lx) * u)));
      const sy = Math.max(0, Math.min(sh - 1, Math.round(ly + (ry - ly) * u)));
      const si = (sy * sw + sx) * 4;
      const di = (y * outW + x) * 4;
      dData[di] = sData[si];
      dData[di + 1] = sData[si + 1];
      dData[di + 2] = sData[si + 2];
      dData[di + 3] = 255;
    }
    if (y > 0 && y % 140 === 0) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }
  dCtx.putImageData(dImg, 0, 0);
}

// P2: Procesamiento progresivo no bloqueante (perspectiva + normalización de iluminación)
async function renderProcessedScanToCanvasAsync(scanItem, targetCanvas, maxDim = 1600, { skipWarp = false } = {}) {
  if (!scanItem || !scanItem.img || !targetCanvas) return;
  const srcCanvas = drawRotatedScanSource(scanItem.img, scanItem.rotation, maxDim);

  if (!skipWarp && scanItem.corners) {
    await warpScanQuadToCanvasAsync(srcCanvas, scanItem.corners, targetCanvas);
    srcCanvas.width = 0;
    srcCanvas.height = 0;
  } else {
    targetCanvas.width = srcCanvas.width;
    targetCanvas.height = srcCanvas.height;
    const tCtx = targetCanvas.getContext("2d", { willReadFrequently: true });
    tCtx.drawImage(srcCanvas, 0, 0);
    srcCanvas.width = 0;
    srcCanvas.height = 0;
  }

  if (skipWarp || scanItem.filter === "color") return;

  const ctx = targetCanvas.getContext("2d", { willReadFrequently: true });
  const W = targetCanvas.width;
  const H = targetCanvas.height;
  const bgW = Math.max(24, Math.min(72, Math.round(W / 18)));
  const bgH = Math.max(24, Math.min(72, Math.round(H / 18)));
  const bgCanvas = document.createElement("canvas");
  bgCanvas.width = bgW;
  bgCanvas.height = bgH;
  const bgCtx = bgCanvas.getContext("2d", { willReadFrequently: true });
  bgCtx.imageSmoothingEnabled = true;
  bgCtx.drawImage(targetCanvas, 0, 0, bgW, bgH);

  const bgSmall = bgCtx.getImageData(0, 0, bgW, bgH).data;
  bgCanvas.width = 0;
  bgCanvas.height = 0;
  const bgLum = new Float32Array(bgW * bgH);
  for (let i = 0; i < bgW * bgH; i++) {
    bgLum[i] = bgSmall[i * 4] * 0.299 + bgSmall[i * 4 + 1] * 0.587 + bgSmall[i * 4 + 2] * 0.114;
  }
  const bgPaper = new Float32Array(bgW * bgH);
  for (let y = 0; y < bgH; y++) {
    for (let x = 0; x < bgW; x++) {
      let sum = 0, maxV = 0, cnt = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const ny = Math.max(0, Math.min(bgH - 1, y + dy));
        for (let dx = -2; dx <= 2; dx++) {
          const nx = Math.max(0, Math.min(bgW - 1, x + dx));
          const v = bgLum[ny * bgW + nx];
          if (v > maxV) maxV = v;
          sum += v;
          cnt++;
        }
      }
      bgPaper[y * bgW + x] = maxV * 0.65 + (sum / cnt) * 0.35;
    }
  }

  const imgData = ctx.getImageData(0, 0, W, H);
  const d = imgData.data;
  const scaleX = (bgW - 1) / Math.max(1, W - 1);
  const scaleY = (bgH - 1) / Math.max(1, H - 1);
  const isScoreBW = scanItem.filter !== "gray";

  for (let y = 0; y < H; y++) {
    const gy = y * scaleY;
    const y0 = Math.floor(gy);
    const y1 = Math.min(bgH - 1, y0 + 1);
    const fy = gy - y0;
    const row0 = y0 * bgW;
    const row1 = y1 * bgW;

    for (let x = 0; x < W; x++) {
      const gx = x * scaleX;
      const x0 = Math.floor(gx);
      const x1 = Math.min(bgW - 1, x0 + 1);
      const fx = gx - x0;
      const b0 = bgPaper[row0 + x0] * (1 - fx) + bgPaper[row0 + x1] * fx;
      const b1 = bgPaper[row1 + x0] * (1 - fx) + bgPaper[row1 + x1] * fx;
      const localPaper = Math.max(48, b0 * (1 - fy) + b1 * fy);

      const idx = (y * W + x) * 4;
      const lum = d[idx] * 0.299 + d[idx + 1] * 0.587 + d[idx + 2] * 0.114;
      const norm = Math.min(255, (lum / localPaper) * 255);

      let out;
      if (isScoreBW) {
        if (norm >= 224) out = 255;
        else if (norm <= 138) out = Math.max(12, Math.round((norm / 138) * 34));
        else {
          const t = (norm - 138) / (224 - 138);
          const smooth = t * t * (3 - 2 * t);
          out = Math.round(34 + smooth * 221);
        }
      } else {
        if (norm >= 238) out = 255;
        else if (norm <= 70) out = Math.round(norm * 0.65);
        else out = Math.round(((norm - 70) / (238 - 70)) * 210 + 45);
      }
      d[idx] = d[idx + 1] = d[idx + 2] = out;
    }
    if (y > 0 && y % 140 === 0) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

function updateScanQuadOverlayUI(corners) {
  const poly = document.getElementById("pdfScanQuadPoly");
  const overlay = document.getElementById("pdfScanQuadOverlay");
  if (!poly || !overlay || !corners) return;
  const pts = [corners.tl, corners.tr, corners.br, corners.bl]
    .map((p) => `${(p.x * 100).toFixed(2)},${(p.y * 100).toFixed(2)}`)
    .join(" ");
  poly.setAttribute("points", pts);

  overlay.querySelectorAll(".pdf-scan-corner-handle").forEach((h) => {
    const k = h.dataset.corner;
    const pt = corners[k];
    if (pt) {
      h.style.left = `${(pt.x * 100).toFixed(2)}%`;
      h.style.top = `${(pt.y * 100).toFixed(2)}%`;
    }
  });
}

function bindScanQuadHandlesOnce() {
  const overlay = document.getElementById("pdfScanQuadOverlay");
  if (!overlay || overlay.dataset.bound === "1") return;
  overlay.dataset.bound = "1";
  overlay.querySelectorAll(".pdf-scan-corner-handle").forEach((handle) => {
    handle.addEventListener("pointerdown", (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const item = pdfScanPages[pdfScanActiveIdx];
      if (!item || !item.corners) return;
      const cornerKey = handle.dataset.corner;
      const stage = document.getElementById("pdfScanCanvasStage");
      if (!stage) return;

      const onMove = (mEv) => {
        const rect = stage.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const nx = Math.max(0.01, Math.min(0.99, (mEv.clientX - rect.left) / rect.width));
        const ny = Math.max(0.01, Math.min(0.99, (mEv.clientY - rect.top) / rect.height));
        item.corners[cornerKey] = { x: nx, y: ny };
        updateScanQuadOverlayUI(item.corners);
      };
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    });
  });
}

function toggleActiveScanPerspectiveMode() {
  const item = pdfScanPages[pdfScanActiveIdx];
  if (!item) return;
  if (!item.editingCorners) {
    if (!item.corners) item.corners = getDefaultScanCorners();
    item.editingCorners = true;
  } else {
    item.editingCorners = false;
  }
  syncPdfScanModalUI();
}

function syncPdfScanModalUI() {
  const count = pdfScanPages.length;
  const emptyEl = document.getElementById("pdfScanEmptyState");
  const prevWrap = document.getElementById("pdfScanPreviewWrap");
  const controlsEl = document.getElementById("pdfScanControls");
  const badge = document.getElementById("pdfScanCountBadge");
  const insertBtn = document.getElementById("btnInsertScannedPages");
  const rotBtn = document.getElementById("btnScanRotateCurrent");
  const delBtn = document.getElementById("btnScanDeleteCurrent");
  const perspBtn = document.getElementById("btnScanPerspectiveMode");
  const quadOverlay = document.getElementById("pdfScanQuadOverlay");

  if (badge) badge.textContent = `${count} ${count === 1 ? "pág." : "págs."}`;
  if (insertBtn) {
    insertBtn.disabled = count === 0;
    insertBtn.textContent =
      pdfScanTargetMode === "newdoc" ? `Crear PDF (${count})` : `Insertar (${count})`;
  }
  if (rotBtn) rotBtn.disabled = count === 0;
  if (delBtn) delBtn.disabled = count === 0;
  if (perspBtn) perspBtn.disabled = count === 0;

  if (count === 0) {
    if (emptyEl) emptyEl.classList.remove("hidden");
    if (prevWrap) prevWrap.classList.add("hidden");
    if (controlsEl) controlsEl.classList.add("hidden");
    if (quadOverlay) quadOverlay.classList.add("hidden");
    return;
  }

  pdfScanActiveIdx = Math.max(0, Math.min(count - 1, pdfScanActiveIdx));
  const activeItem = pdfScanPages[pdfScanActiveIdx];

  if (emptyEl) emptyEl.classList.add("hidden");
  if (prevWrap) prevWrap.classList.remove("hidden");
  if (controlsEl) controlsEl.classList.remove("hidden");

  if (perspBtn) {
    perspBtn.classList.toggle("active", Boolean(activeItem.editingCorners));
    perspBtn.textContent = activeItem.editingCorners ? "Aplicar" : "Esquinas";
  }

  document.querySelectorAll("#pdfScanModalBackdrop .pdf-scope-pill").forEach((b) => {
    b.classList.toggle("active", b.dataset.scanFilter === activeItem.filter);
  });

  const canvas = document.getElementById("pdfScanPreviewCanvas");
  if (canvas) {
    renderProcessedScanToCanvasAsync(activeItem, canvas, 1100, { skipWarp: Boolean(activeItem.editingCorners) }).then(() => {
      if (quadOverlay) {
        const showQuad = Boolean(activeItem.editingCorners);
        quadOverlay.classList.toggle("hidden", !showQuad);
        if (showQuad) {
          if (!activeItem.corners) activeItem.corners = getDefaultScanCorners();
          bindScanQuadHandlesOnce();
          updateScanQuadOverlayUI(activeItem.corners);
        }
      }
    });
  }

  const strip = document.getElementById("pdfScanThumbsStrip");
  if (strip) {
    strip.innerHTML = pdfScanPages
      .map((item, idx) => {
        const mini = document.createElement("canvas");
        renderProcessedScanToCanvas(item, mini, 140);
        const src = mini.toDataURL("image/jpeg", 0.72);
        mini.width = 0;
        mini.height = 0;
        return `<button type="button" class="pdf-scan-mini-thumb ${idx === pdfScanActiveIdx ? "active" : ""}" onclick="selectActiveScanPage(${idx})"><img src="${src}" alt="Escaneo ${idx + 1}" /><span>${idx + 1}</span></button>`;
      })
      .join("");
  }
}

function selectActiveScanPage(idx) {
  pdfScanActiveIdx = idx;
  syncPdfScanModalUI();
}

function setActiveScanFilter(filterName, btnEl) {
  const item = pdfScanPages[pdfScanActiveIdx];
  if (!item) return;
  item.filter = filterName || "score";
  syncPdfScanModalUI();
}

function rotateActiveScanPage(deltaDeg = 90) {
  const item = pdfScanPages[pdfScanActiveIdx];
  if (!item) return;
  item.rotation = ((item.rotation || 0) + deltaDeg + 360) % 360;
  syncPdfScanModalUI();
}

function deleteActiveScanPage() {
  if (pdfScanPages.length === 0) return;
  pdfScanPages.splice(pdfScanActiveIdx, 1);
  pdfScanActiveIdx = Math.max(0, Math.min(pdfScanPages.length - 1, pdfScanActiveIdx));
  syncPdfScanModalUI();
}

async function commitScannedPagesToWorkshop() {
  if (pdfScanPages.length === 0 || isPdfWorkshopBusy) return;
  if (!window.PDFLib) {
    triggerPdfToast("Motor PDF no disponible");
    return;
  }
  isPdfWorkshopBusy = true;
  const insBtn = document.getElementById("btnInsertScannedPages");
  const prevTxt = insBtn ? insBtn.textContent : "";
  if (insBtn) {
    insBtn.disabled = true;
    insBtn.textContent = "Procesando…";
  }
  try {

  // Caso 1: Crear un DOCUMENTO NUEVO desde Biblioteca con las fotos escaneadas
  if (pdfScanTargetMode === "newdoc") {
    const pagesToInsert = [...pdfScanPages];
    try {
      const newDoc = await window.PDFLib.PDFDocument.create();
      const workCanvas = document.createElement("canvas");
      const pageItems = [];

      for (let i = 0; i < pagesToInsert.length; i++) {
        await renderProcessedScanToCanvasAsync(pagesToInsert[i], workCanvas, 1750);
        const dataUrl = workCanvas.toDataURL("image/jpeg", 0.9);
        const base64 = dataUrl.split(",")[1];
        const binStr = atob(base64);
        const jpgBytes = new Uint8Array(binStr.length);
        for (let k = 0; k < binStr.length; k++) jpgBytes[k] = binStr.charCodeAt(k);

        const embeddedImg = await newDoc.embedJpg(jpgBytes);
        const isLandscape = workCanvas.width > workCanvas.height;
        const pageW = isLandscape ? 841.89 : 595.28;
        const pageH = isLandscape ? 595.28 : 841.89;
        const page = newDoc.addPage([pageW, pageH]);
        const scale = Math.min(pageW / embeddedImg.width, pageH / embeddedImg.height);
        const drawW = embeddedImg.width * scale;
        const drawH = embeddedImg.height * scale;
        page.drawImage(embeddedImg, {
          x: (pageW - drawW) / 2,
          y: (pageH - drawH) / 2,
          width: drawW,
          height: drawH
        });
        pageItems.push({
          id: `scan-new-${Date.now()}-${i}`,
          kind: "page",
          sourcePage: i + 1,
          label: `Pág ${i + 1}`,
          rotation: 0,
          thumbUrl: null
        });
      }

      const dateTag = new Date().toLocaleDateString("es-MX", { day: "numeric", month: "short" });
      const title = pdfScanNewDocTitle || `Escaneo — ${dateTag}`;
      newDoc.setTitle(title);
      const pdfBytes = await newDoc.save();
      const preview = await generatePdfThumbnailDataUrl(pdfBytes);

      const newId = Date.now();
      const newScoreObj = {
        id: newId,
        title,
        clean: title,
        composer: "Documento escaneado",
        period: "Cuaderno / Estudio",
        group: "Personal",
        ensemble: "Personal",
        program: "",
        pages: `${pageItems.length} ${pageItems.length === 1 ? "pág." : "págs."}`,
        pageCount: pageItems.length,
        pageItems,
        isRealPdf: true,
        hasPdfBlob: true,
        fileSize: pdfBytes.byteLength,
        thumbDataUrl: preview?.thumbUrl || null,
        raw: false,
        aiData: {
          history: "Partitura escaneada directamente en Cadenza.",
          theory: "Documento creado con el escáner editorial de Cadenza.",
          performance: "Lista para anotar con stylus en Modo Estudio."
        }
      };

      await saveRealPdfToDb(newScoreObj, pdfBytes);
      scores.unshift(newScoreObj);
      saveScoreMetadataOverride(newScoreObj);
      closePdfScanModal();
      refreshDynamicLibraryFilters();
      renderLibrary();
      await openScoreById(newId, "study", 1);
      return;
    } catch (err) {
      console.warn("Error creando nuevo PDF escaneado:", err);
      showPilotBanner(err?.message || "No se pudo guardar el documento escaneado.", { duration: 7500 });
      return;
    }
  }

  // Caso 2: Insertar páginas escaneadas dentro del documento abierto en el Editor PDF
  const draft = pdfWorkshopDraft;
  if (!draft) return;

  const pagesToInsert = [...pdfScanPages];
  pushPdfWorkshopUndoState(`Escanear ${pagesToInsert.length} ${pagesToInsert.length === 1 ? "pág." : "págs."}`);

  const items = draft.pageItems || [];
  const insertAfter =
    focusedWorkshopPage >= 1 && focusedWorkshopPage <= items.length
      ? focusedWorkshopPage
      : items.length;
  let targetIndex = Math.min(items.length, Math.max(0, insertAfter));

  try {
    if (!pdfWorkingDoc) {
      if (draft.isRealPdf && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      } else {
        pdfWorkingDoc = await window.PDFLib.PDFDocument.create();
        draft.isRealPdf = true;
      }
    }

    const workCanvas = document.createElement("canvas");
    for (let i = 0; i < pagesToInsert.length; i++) {
      const scanItem = pagesToInsert[i];
      await renderProcessedScanToCanvasAsync(scanItem, workCanvas, 1750);
      const dataUrl = workCanvas.toDataURL("image/jpeg", 0.9);
      const base64 = dataUrl.split(",")[1];
      const binStr = atob(base64);
      const jpgBytes = new Uint8Array(binStr.length);
      for (let k = 0; k < binStr.length; k++) jpgBytes[k] = binStr.charCodeAt(k);

      const embeddedImg = await pdfWorkingDoc.embedJpg(jpgBytes);
      const isLandscape = workCanvas.width > workCanvas.height;
      const pageW = isLandscape ? 841.89 : 595.28;
      const pageH = isLandscape ? 595.28 : 841.89;
      const newPage =
        targetIndex >= pdfWorkingDoc.getPageCount()
          ? pdfWorkingDoc.addPage([pageW, pageH])
          : pdfWorkingDoc.insertPage(targetIndex, [pageW, pageH]);

      const scale = Math.min(pageW / embeddedImg.width, pageH / embeddedImg.height);
      const drawW = embeddedImg.width * scale;
      const drawH = embeddedImg.height * scale;
      newPage.drawImage(embeddedImg, {
        x: (pageW - drawW) / 2,
        y: (pageH - drawH) / 2,
        width: drawW,
        height: drawH
      });

      items.splice(targetIndex, 0, {
        id: `scanned-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
        kind: "page",
        originPage: null,
        label: `Escaneada ${i + 1}`,
        rotation: 0,
        thumbUrl: null
      });
      targetIndex++;
    }

    await syncWorkingPdfBytesFromDoc();
    draft.pageCount = items.length;
    draft.pages = `${draft.pageCount} págs.`;
    focusedWorkshopPage = targetIndex;
    closePdfScanModal();
    renderWorkshopPageStrip();
    triggerPdfToast(
      pagesToInsert.length === 1
        ? "1 página escaneada insertada"
        : `${pagesToInsert.length} páginas escaneadas insertadas`
    );
    } catch (err) {
      console.warn("Error insertando páginas escaneadas:", err);
      triggerPdfToast("No se pudieron insertar las páginas escaneadas");
    }
  } finally {
    isPdfWorkshopBusy = false;
    if (insBtn) {
      insBtn.disabled = pdfScanPages.length === 0;
      insBtn.textContent = prevTxt || `Insertar (${pdfScanPages.length})`;
    }
  }
}

// ==========================================================================
// NUEVO DOCUMENTO DESDE BIBLIOTECA (PLANTILLAS EDITORIALES + ESCANEAR)
// ==========================================================================
let newDocSelectedTemplate = "staff"; // 'blank' | 'staff' | 'grandstaff' | 'scan'
let newDocPageCount = 1;
let newDocOrientation = "portrait"; // 'portrait' | 'landscape'

function openNewDocumentModal() {
  // Cerrar el menú flotante (+)
  document.getElementById("importPdfMenu")?.classList.add("hidden");
  document.getElementById("floatingImportFab")?.classList.remove("open");

  newDocSelectedTemplate = "staff";
  newDocPageCount = 1;
  newDocOrientation = "portrait";

  const inp = document.getElementById("newDocTitleInput");
  if (inp) inp.value = "";

  document.querySelectorAll("#newDocumentModalBackdrop .new-doc-tpl-card").forEach((c) => {
    c.classList.toggle("active", c.dataset.newdocTpl === "staff");
  });
  document.querySelectorAll("#newDocumentModalBackdrop [data-newdoc-pages]").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.newdocPages) === 1);
  });
  document.querySelectorAll("#newDocumentModalBackdrop [data-newdoc-orient]").forEach((b) => {
    b.classList.toggle("active", b.dataset.newdocOrient === "portrait");
  });

  const optsRow = document.getElementById("newDocOptionsRow");
  const confirmBtn = document.getElementById("btnConfirmNewDoc");
  if (optsRow) optsRow.classList.remove("hidden");
  if (confirmBtn) confirmBtn.textContent = "Crear documento";

  document.getElementById("newDocumentModalBackdrop")?.classList.remove("hidden");
}

function closeNewDocumentModal() {
  document.getElementById("newDocumentModalBackdrop")?.classList.add("hidden");
}

function selectNewDocTemplate(tpl, btnEl) {
  newDocSelectedTemplate = tpl || "staff";
  document.querySelectorAll("#newDocumentModalBackdrop .new-doc-tpl-card").forEach((c) => {
    c.classList.toggle("active", c === btnEl || c.dataset.newdocTpl === newDocSelectedTemplate);
  });

  const isScan = newDocSelectedTemplate === "scan";
  const optsRow = document.getElementById("newDocOptionsRow");
  const confirmBtn = document.getElementById("btnConfirmNewDoc");
  if (optsRow) optsRow.classList.toggle("hidden", isScan);
  if (confirmBtn) confirmBtn.textContent = isScan ? "Abrir escáner" : "Crear documento";
}

function setNewDocPageCount(n, btnEl) {
  newDocPageCount = Math.max(1, Math.min(24, Number(n) || 1));
  document.querySelectorAll("#newDocumentModalBackdrop [data-newdoc-pages]").forEach((b) => {
    b.classList.toggle("active", b === btnEl || Number(b.dataset.newdocPages) === newDocPageCount);
  });
}

function setNewDocOrientation(orient, btnEl) {
  newDocOrientation = orient === "landscape" ? "landscape" : "portrait";
  document.querySelectorAll("#newDocumentModalBackdrop [data-newdoc-orient]").forEach((b) => {
    b.classList.toggle("active", b === btnEl || b.dataset.newdocOrient === newDocOrientation);
  });
}

async function confirmCreateNewDocument() {
  if (isPdfWorkshopBusy) return;
  const customTitle = (document.getElementById("newDocTitleInput")?.value || "").trim();

  if (newDocSelectedTemplate === "scan") {
    closeNewDocumentModal();
    openPdfScanModal("newdoc", customTitle);
    return;
  }

  if (!window.PDFLib) return;
  isPdfWorkshopBusy = true;
  const btn = document.getElementById("btnConfirmNewDoc");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Creando…";
  }

  const isLandscape = newDocOrientation === "landscape";
  const dims = isLandscape ? [841.89, 595.28] : [595.28, 841.89];
  const tpl = newDocSelectedTemplate;
  const count = newDocPageCount;

  const dateTag = new Date().toLocaleDateString("es-MX", { day: "numeric", month: "short" });
  const defaultTitles = {
    blank: `Hoja en blanco — ${dateTag}`,
    staff: `Cuaderno pautado — ${dateTag}`,
    grandstaff: `Doble sistema — ${dateTag}`
  };
  const title = customTitle || defaultTitles[tpl] || `Nuevo documento — ${dateTag}`;

  try {
    const newDoc = await window.PDFLib.PDFDocument.create();
    const pageItems = [];

    for (let i = 0; i < count; i++) {
      const page = newDoc.addPage(dims);
      if (tpl === "staff" || tpl === "grandstaff") {
        drawVectorStavesOnPdfLibPage(page, dims, tpl);
      }
      pageItems.push({
        id: `newdoc-${tpl}-${Date.now()}-${i}`,
        kind: tpl === "blank" ? "blank" : "staff",
        sheetType: tpl,
        sourcePage: i + 1,
        label: `Pág ${i + 1}`,
        rotation: 0,
        thumbUrl: null
      });
    }

    newDoc.setTitle(title);
    const pdfBytes = await newDoc.save();
    const preview = await generatePdfThumbnailDataUrl(pdfBytes);

    const newId = Date.now();
    const newScoreObj = {
      id: newId,
      title,
      clean: title,
      composer:
        tpl === "grandstaff"
          ? "Plantilla doble sistema"
          : tpl === "staff"
          ? "Plantilla pautada"
          : "Cuaderno en blanco",
      period: "Cuaderno / Estudio",
      group: "Personal",
      ensemble: "Personal",
      program: "",
      pages: `${count} ${count === 1 ? "pág." : "págs."}`,
      pageCount: count,
      pageItems,
      isRealPdf: true,
      hasPdfBlob: true,
      fileSize: pdfBytes.byteLength,
      thumbDataUrl: preview?.thumbUrl || null,
      raw: false,
      aiData: {
        history: "Documento creado desde una plantilla editorial en Cadenza.",
        theory: "Cuaderno personal listo para escritura musical y anotaciones.",
        performance: "Usa la pluma o los sellos en Modo Estudio para trabajar sobre tus hojas."
      }
    };

    await saveRealPdfToDb(newScoreObj, pdfBytes);
    scores.unshift(newScoreObj);
    saveScoreMetadataOverride(newScoreObj);

    closeNewDocumentModal();
    refreshDynamicLibraryFilters();
    renderLibrary();
    await openScoreById(newId, "study", 1);
  } catch (err) {
    console.warn("Error creando nuevo documento PDF:", err);
    showPilotBanner(err?.message || "No se pudo guardar el nuevo documento.", { duration: 7500 });
  } finally {
    isPdfWorkshopBusy = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Crear documento";
    }
  }
}

function openPdfSaveAsModal() {
  const draft = pdfWorkshopDraft;
  if (!draft) return;
  const backdrop = document.getElementById("pdfSaveAsModalBackdrop");
  const inp = document.getElementById("saveAsPdfNameInput");
  if (!backdrop || !inp) return;
  const baseTitle = (draft.title || "Partitura").replace(/\.pdf$/i, "").trim();
  inp.value = `${baseTitle} (Copia)`;
  backdrop.classList.remove("hidden");
  setTimeout(() => {
    inp.focus();
    inp.select();
  }, 40);
}

function closePdfSaveAsModal() {
  const backdrop = document.getElementById("pdfSaveAsModalBackdrop");
  if (backdrop) backdrop.classList.add("hidden");
}

let isPdfWorkshopBusy = false;

async function confirmSaveAsPdfCopy() {
  const draft = pdfWorkshopDraft;
  if (!draft || isPdfWorkshopBusy) return;
  isPdfWorkshopBusy = true;
  const inp = document.getElementById("saveAsPdfNameInput");
  const rawName = (inp?.value || "").trim();
  const cleanTitle = (rawName || `${draft.title || "Partitura"} (Copia)`).replace(/\.pdf$/i, "").trim();
  const baseScore = scores.find((item) => item.id === draft.id) || draft;

  const wmCompVal = (document.getElementById("wmComposerInput")?.value || "").trim();
  const wmPerVal = (document.getElementById("wmPeriodInput")?.value || "").trim();
  const wmGrpVal = (document.getElementById("wmGroupInput")?.value || "").trim();
  if (wmCompVal) draft.composer = wmCompVal;
  if (wmPerVal) draft.period = wmPerVal;
  if (wmGrpVal) draft.group = wmGrpVal;

  try {
    let copyBytes = draft.pdfBytes ? draft.pdfBytes.slice(0) : null;
    let copyThumb = draft.thumbDataUrl || null;

    if (draft.isRealPdf && window.PDFLib) {
      try {
        if (!pdfWorkingDoc && draft.pdfBytes) {
          pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
        }
        if (pdfWorkingDoc) {
          pdfWorkingDoc.setTitle(cleanTitle);
          pdfWorkingDoc.setAuthor(draft.composer || "");
          copyBytes = await pdfWorkingDoc.save();
          const preview = await generatePdfThumbnailDataUrl(copyBytes);
          if (preview && preview.thumbUrl) copyThumb = preview.thumbUrl;
        }
      } catch (err) {
        console.warn("Error serializando copia de PDF:", err);
      }
    }

    const newId = Date.now();
    const clonedItems = (draft.pageItems || []).map((it, idx) => {
      const cleanItem = {
        ...it,
        id: `copy-p-${idx + 1}-${newId}`
      };
      delete cleanItem.originPage;
      return cleanItem;
    });

    const newScoreObj = {
      ...baseScore,
      id: newId,
      title: cleanTitle,
      clean: cleanTitle,
      composer: draft.composer ?? baseScore.composer,
      period: draft.period ?? baseScore.period,
      group: draft.group ?? baseScore.group,
      ensemble: draft.group ?? baseScore.group,
      pages: `${clonedItems.length} págs.`,
      pageCount: clonedItems.length,
      pageItems: clonedItems,
      isRealPdf: Boolean(copyBytes),
      hasPdfBlob: Boolean(copyBytes),
      fileSize: copyBytes ? copyBytes.byteLength : 0,
      thumbDataUrl: copyThumb,
      raw: false
    };

    if (newScoreObj.isRealPdf && copyBytes) {
      try {
        await saveRealPdfToDb(newScoreObj, copyBytes);
      } catch (err) {
        triggerPdfToast(err?.message || "No hay espacio suficiente para guardar la copia");
        return;
      }
    }
    scores.unshift(newScoreObj);
    // Clonar anotaciones de estudio y sellos respetando el orden actual de las páginas en la copia
    try {
      let copiedAnyAnnot = false;
      (draft.pageItems || []).forEach((item, idx) => {
        const origPage = item?.originPage || idx + 1;
        const oldKey = `${draft.id}:${origPage}`;
        const newKey = `${newId}:${idx + 1}`;
        if (typeof studyPageStrokes === "object" && Array.isArray(studyPageStrokes[oldKey]) && studyPageStrokes[oldKey].length > 0) {
          studyPageStrokes[newKey] = JSON.parse(JSON.stringify(studyPageStrokes[oldKey]));
          copiedAnyAnnot = true;
        }
        if (typeof studyPageMoldItems === "object" && Array.isArray(studyPageMoldItems[oldKey]) && studyPageMoldItems[oldKey].length > 0) {
          studyPageMoldItems[newKey] = JSON.parse(JSON.stringify(studyPageMoldItems[oldKey]));
          copiedAnyAnnot = true;
        }
      });
      if (copiedAnyAnnot && typeof persistStudyAnnotationsToStorage === "function") {
        persistStudyAnnotationsToStorage();
      }
    } catch (_) {}
    saveScoreMetadataOverride(newScoreObj);

    closePdfSaveAsModal();
    refreshDynamicLibraryFilters();
    renderLibrary();
    if (typeof renderSetlistDrawer === "function") renderSetlistDrawer();
    isPdfWorkshopDirty = false;
    triggerPdfToast(`Copia "${cleanTitle}" guardada en Biblioteca`);
    setTimeout(() => forceClosePdfModalDiscard(), 420);
  } finally {
    isPdfWorkshopBusy = false;
  }
}

async function exportCurrentWorkshopPdf() {
  const draft = pdfWorkshopDraft;
  if (!draft) return;

  let bytesToExport = draft.pdfBytes ? draft.pdfBytes.slice(0) : null;
  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc) {
        pdfWorkingDoc.setTitle(draft.title || "");
        pdfWorkingDoc.setAuthor(draft.composer || "");
        bytesToExport = await pdfWorkingDoc.save();
      }
    } catch (err) {
      console.warn("Error exportando PDF:", err);
    }
  }

  if (!bytesToExport) {
    triggerPdfToast("Esta partitura de muestra no tiene archivo PDF descargable");
    return;
  }

  const safeName = (draft.title || "Partitura_Cadenza")
    .replace(/\.pdf$/i, "")
    .replace(/[\\/:*?"<>|]+/g, "_")
    .trim();
  const blob = new Blob([bytesToExport], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `${safeName || "Partitura"}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
  triggerPdfToast("PDF exportado a tu dispositivo");
}

async function openWorkshopPagePreview(pNum, e) {
  if (e && typeof e.stopPropagation === "function") e.stopPropagation();
  const draft = pdfWorkshopDraft;
  if (!draft) return;
  const total = Math.max(1, (draft.pageItems || []).length);
  pdfPreviewActivePage = Math.max(1, Math.min(total, Number(pNum) || 1));

  const backdrop = document.getElementById("pdfPagePreviewBackdrop");
  if (!backdrop) return;
  backdrop.classList.remove("hidden");
  await renderWorkshopPagePreviewContent();
}

function closeWorkshopPagePreview() {
  const backdrop = document.getElementById("pdfPagePreviewBackdrop");
  if (backdrop) backdrop.classList.add("hidden");
}

async function stepWorkshopPagePreview(dir) {
  const draft = pdfWorkshopDraft;
  if (!draft) return;
  const total = Math.max(1, (draft.pageItems || []).length);
  const next = pdfPreviewActivePage + dir;
  if (next < 1 || next > total) return;
  pdfPreviewActivePage = next;
  await renderWorkshopPagePreviewContent();
}

async function rotatePreviewedWorkshopPage(deltaDeg = 90) {
  await rotateWorkshopPages([pdfPreviewActivePage], deltaDeg);
  await renderWorkshopPagePreviewContent();
}

async function renderWorkshopPagePreviewContent() {
  const draft = pdfWorkshopDraft;
  if (!draft) return;
  const items = draft.pageItems || [];
  const total = Math.max(1, items.length);
  const pNum = Math.max(1, Math.min(total, pdfPreviewActivePage));
  pdfPreviewActivePage = pNum;

  const titleEl = document.getElementById("pdfPreviewTitle");
  const prevBtn = document.getElementById("btnPdfPreviewPrev");
  const nextBtn = document.getElementById("btnPdfPreviewNext");
  const canvas = document.getElementById("pdfPreviewCanvas");
  const fallback = document.getElementById("pdfPreviewFallback");

  if (titleEl) titleEl.textContent = `Página ${pNum} / ${total}`;
  if (prevBtn) prevBtn.disabled = pNum <= 1;
  if (nextBtn) nextBtn.disabled = pNum >= total;

  const item = items[pNum - 1];
  if (!item || item.kind === "blank" || !draft.isRealPdf || !draft.pdfBytes || !window.pdfjsLib) {
    if (canvas) canvas.classList.add("hidden");
    if (fallback) {
      fallback.classList.remove("hidden");
      const rot = item?.rotation || 0;
      fallback.innerHTML = item?.kind === "blank"
        ? `<div class="pdf-preview-blank-box" style="transform: rotate(${rot}deg)">Hoja en blanco — Pág. ${pNum}</div>`
        : `<div class="pdf-preview-blank-box" style="transform: rotate(${rot}deg)"><strong>${draft.title || "Partitura"}</strong><br><small>Página ${pNum}</small></div>`;
    }
    return;
  }

  if (fallback) fallback.classList.add("hidden");
  if (!canvas) return;
  canvas.classList.remove("hidden");

  try {
    const loadingTask = window.pdfjsLib.getDocument({ data: draft.pdfBytes.slice(0) });
    const pdfDoc = await loadingTask.promise;
    const page = await pdfDoc.getPage(pNum);
    const viewport = page.getViewport({ scale: 1.5 });
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport }).promise;
  } catch (err) {
    console.warn("Error renderizando vista previa de página:", err);
  }
}

function onPdfThumbPointerDown(e, initialIdx) {
  if (isPdfExtractMode) return;
  if (e.target.closest("button")) return;
  if (e.button && e.button !== 0) return;
  const draft = pdfWorkshopDraft;
  if (!draft) return;
  const items = draft.pageItems || [];
  if (items.length < 2) return;

  const strip = document.getElementById("workshopPagesStrip");
  const itemEl = e.currentTarget;
  if (!strip || !itemEl) return;

  const isMouse = e.pointerType === "mouse";
  const startX = e.clientX;
  const startY = e.clientY;
  const rect = itemEl.getBoundingClientRect();
  const offsetX = startX - rect.left;
  const offsetY = startY - rect.top;

  let currentIdx = initialIdx;
  let dragStarted = false;
  let gestureCancelled = false;
  let ghost = null;
  let autoScrollRaf = null;
  let lastPointerX = startX;
  let lastPointerY = startY;
  let preDragSnapshot = null;
  const indexPermutation = items.map((_, i) => i);

  const getPageCards = () => [
    ...strip.querySelectorAll(".folio-page-thumb[data-pdf-thumb-idx]")
  ];

  const initialScrollTop = strip.scrollTop;
  const baseSlotRects = getPageCards().map((c) => {
    const r = c.getBoundingClientRect();
    return {
      left: r.left,
      top: r.top,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height
    };
  });

  const getSlotRect = (slotIdx) => {
    const b = baseSlotRects[slotIdx];
    if (!b) return null;
    const scrollDelta = strip.scrollTop - initialScrollTop;
    return {
      left: b.left,
      top: b.top - scrollDelta,
      right: b.right,
      bottom: b.bottom - scrollDelta,
      width: b.width,
      height: b.height
    };
  };

  const syncDomIndicesAndLabels = () => {
    const cards = getPageCards();
    cards.forEach((card, idx) => {
      card.dataset.pdfThumbIdx = String(idx);
      const numEl = card.querySelector(".pdf-thumb-num");
      if (numEl) numEl.textContent = `Pág ${idx + 1}`;
    });
  };

  const updateGhostPosition = (clientX, clientY) => {
    if (!ghost) return;
    ghost.style.left = `${Math.round(clientX - offsetX)}px`;
    ghost.style.top = `${Math.round(clientY - offsetY)}px`;
  };

  const beginGhost = () => {
    if (dragStarted || gestureCancelled) return;
    dragStarted = true;
    // P0: Capturar snapshot de Undo solo cuando inicia realmente el arrastre (evita clonar PDF en taps/scroll)
    preDragSnapshot = capturePdfWorkshopSnapshot("Reordenar páginas");
    document.body.classList.add("is-reordering-drag");
    if (navigator.vibrate) {
      try {
        navigator.vibrate(12);
      } catch (_) {}
    }
    ghost = itemEl.cloneNode(true);
    ghost.classList.add("floating-drag-ghost", "pdf-page-drag-ghost");
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    updateGhostPosition(lastPointerX, lastPointerY);
    document.body.appendChild(ghost);
    itemEl.classList.add("dragging", "is-drag-slot");
  };

  const holdTimer = setTimeout(beginGhost, 200);

  const stepAutoScroll = () => {
    if (!dragStarted || gestureCancelled) return;
    const sr = strip.getBoundingClientRect();
    const edgeZone = 42;
    if (lastPointerY < sr.top + edgeZone && strip.scrollTop > 0) {
      strip.scrollTop -= 7;
    } else if (
      lastPointerY > sr.bottom - edgeZone &&
      strip.scrollTop < strip.scrollHeight - strip.clientHeight
    ) {
      strip.scrollTop += 7;
    }
    autoScrollRaf = requestAnimationFrame(stepAutoScroll);
  };

  const performFlipSwap = (targetIdx) => {
    const cardsBefore = getPageCards();
    const prevSlotByCard = new Map();
    cardsBefore.forEach((c, idx) => prevSlotByCard.set(c, idx));

    const targetCard = cardsBefore[targetIdx];
    if (!targetCard || targetCard === itemEl) return;

    if (targetIdx > currentIdx) {
      strip.insertBefore(itemEl, targetCard.nextSibling);
    } else {
      strip.insertBefore(itemEl, targetCard);
    }

    const [movedItem] = items.splice(currentIdx, 1);
    items.splice(targetIdx, 0, movedItem);
    const [movedOrigIdx] = indexPermutation.splice(currentIdx, 1);
    indexPermutation.splice(targetIdx, 0, movedOrigIdx);
    currentIdx = targetIdx;
    syncDomIndicesAndLabels();

    getPageCards().forEach((c, newSlotIdx) => {
      if (c === itemEl) return;
      const oldSlotIdx = prevSlotByCard.get(c);
      if (oldSlotIdx === undefined || oldSlotIdx === newSlotIdx) return;
      const first = getSlotRect(oldSlotIdx);
      const last = getSlotRect(newSlotIdx);
      if (!first || !last) return;
      const dx = first.left - last.left;
      const dy = first.top - last.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        c.style.transition = "none";
        c.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        requestAnimationFrame(() => {
          c.style.transition = "transform 180ms cubic-bezier(0.22, 1, 0.36, 1)";
          c.style.transform = "";
        });
      }
    });
  };

  const onMove = (ev) => {
    if (gestureCancelled) return;
    lastPointerX = ev.clientX;
    lastPointerY = ev.clientY;
    const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);

    if (!dragStarted) {
      if (isMouse) {
        if (dist < 5) return;
        clearTimeout(holdTimer);
        beginGhost();
        autoScrollRaf = requestAnimationFrame(stepAutoScroll);
      } else {
        if (dist > 9) {
          gestureCancelled = true;
          clearTimeout(holdTimer);
          cleanup();
        }
        return;
      }
    }

    ev.preventDefault();
    if (!autoScrollRaf) {
      autoScrollRaf = requestAnimationFrame(stepAutoScroll);
    }
    updateGhostPosition(ev.clientX, ev.clientY);

    let hitIdx = -1;
    for (let i = 0; i < baseSlotRects.length; i++) {
      if (i === currentIdx) continue;
      const r = getSlotRect(i);
      if (!r) continue;
      if (
        ev.clientX >= r.left + r.width * 0.12 &&
        ev.clientX <= r.right - r.width * 0.12 &&
        ev.clientY >= r.top + r.height * 0.12 &&
        ev.clientY <= r.bottom - r.height * 0.12
      ) {
        hitIdx = i;
        break;
      }
    }

    if (hitIdx !== -1 && hitIdx !== currentIdx) {
      performFlipSwap(hitIdx);
    }
  };

  const cleanup = () => {
    clearTimeout(holdTimer);
    if (autoScrollRaf) {
      cancelAnimationFrame(autoScrollRaf);
      autoScrollRaf = null;
    }
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    document.body.classList.remove("is-reordering-drag");
    if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
    ghost = null;
    itemEl.classList.remove("dragging", "is-drag-slot");
    getPageCards().forEach((c) => {
      c.style.transition = "";
      c.style.transform = "";
      c.classList.remove("dragging", "is-drag-slot");
    });
  };

  const onUp = async () => {
    const wasDragging = dragStarted;
    const finalIdx = currentIdx;
    cleanup();
    if (wasDragging) {
      const suppressClick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      document.addEventListener("click", suppressClick, { capture: true, once: true });
      setTimeout(() => document.removeEventListener("click", suppressClick, true), 250);

      if (finalIdx !== initialIdx) {
        if (preDragSnapshot) {
          pdfWorkshopUndoStack.push(preDragSnapshot);
          trimPdfWorkshopUndoStackByBudget();
          isPdfWorkshopDirty = true;
          updatePdfUndoButtonState();
        }
        focusedWorkshopPage = finalIdx + 1;
        if (draft.isRealPdf && window.PDFLib) {
          try {
            if (!pdfWorkingDoc && draft.pdfBytes) {
              pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
            }
            if (pdfWorkingDoc) {
              const reorderedDoc = await window.PDFLib.PDFDocument.create();
              const copied = await reorderedDoc.copyPages(pdfWorkingDoc, indexPermutation);
              copied.forEach((cp) => reorderedDoc.addPage(cp));
              pdfWorkingDoc = reorderedDoc;
              await syncWorkingPdfBytesFromDoc();
            }
          } catch (err) {
            console.warn("Error reordenando PDFLib.PDFDocument:", err);
          }
        }
        renderWorkshopPageStrip();
        triggerPdfToast(`Pág ${initialIdx + 1} movida a Pág ${finalIdx + 1}`);
      }
    }
  };

  window.addEventListener("pointermove", onMove, { passive: false });
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

async function handleAppendPdfPages(files) {
  if (!files || files.length === 0) return;
  const draft = pdfWorkshopDraft;
  if (!draft) return;

  const items = draft.pageItems;
  const file = files[0];
  let extraBytes = null;
  try {
    const extraBuffer = await file.arrayBuffer();
    extraBytes = new Uint8Array(extraBuffer);
  } catch (err) {
    console.warn("Error leyendo archivo PDF a anexar:", err);
    triggerPdfToast("No se pudo leer el archivo seleccionado.");
    return;
  }

  // Limpiar input para permitir anexar el mismo archivo otra vez si se desea
  const fileInp = document.getElementById("appendPdfFileInput");
  if (fileInp) fileInp.value = "";

  if (!window.PDFLib) {
    triggerPdfToast("El motor de edición PDF no está disponible en este momento.");
    return;
  }

  try {
    const extraDoc = await loadPdfLibDocSafe(extraBytes);
    const indices = extraDoc.getPageIndices();
    if (!indices || indices.length === 0) {
      triggerPdfToast("El PDF seleccionado no contiene páginas válidas.");
      return;
    }

    pushPdfWorkshopUndoState("+ PDF");
    if (!pdfWorkingDoc) {
      if (draft.isRealPdf && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      } else {
        pdfWorkingDoc = await window.PDFLib.PDFDocument.create();
        for (let i = 0; i < items.length; i++) {
          pdfWorkingDoc.addPage([595.28, 841.89]);
        }
        draft.isRealPdf = true;
      }
    }
    const copied = await pdfWorkingDoc.copyPages(extraDoc, indices);
    copied.forEach((cp) => pdfWorkingDoc.addPage(cp));
    await syncWorkingPdfBytesFromDoc();

    indices.forEach((_, idx) => {
      items.push({
        id: `ext-${Date.now()}-${idx}`,
        kind: "pdf",
        label: `${file.name} · Pág ${idx + 1}`,
        rotation: 0,
        thumbUrl: null
      });
    });

    draft.pageCount = items.length;
    draft.pages = `${draft.pageCount} págs.`;
    focusedWorkshopPage = items.length;
    renderWorkshopPageStrip();
    triggerPdfToast(`+${indices.length} ${indices.length === 1 ? "página anexada" : "páginas anexadas"}`);
  } catch (e) {
    console.warn("Error anexando PDF con pdf-lib:", e);
    triggerPdfToast("No se pudo anexar este PDF (puede estar dañado o protegido con contraseña).");
  }
}

// ==========================================================================
// MODO "✂️ EXTRAER" (SELECCIÓN MÚLTIPLE Y CREACIÓN DE NUEVO PDF)
// ==========================================================================
function openExtractNewPdfModal() {
  if (!pdfWorkshopDraft || selectedWorkshopPages.size === 0) return;
  const backdrop = document.getElementById("pdfExtractModalBackdrop");
  const nameInp = document.getElementById("extractNewPdfNameInput");
  const removeChk = document.getElementById("extractRemoveFromCurrentChk");
  if (!backdrop || !nameInp) return;

  const baseTitle = (pdfWorkshopDraft.title || "Partitura").replace(/\.pdf$/i, "").trim();
  nameInp.value = `${baseTitle} - Extracto.pdf`;
  if (removeChk) removeChk.checked = false;

  backdrop.classList.remove("hidden");
  setTimeout(() => {
    nameInp.focus();
    nameInp.select();
  }, 40);
}

function closeExtractNewPdfModal() {
  const backdrop = document.getElementById("pdfExtractModalBackdrop");
  if (backdrop) backdrop.classList.add("hidden");
}

async function confirmCreateExtractedPdf() {
  const draft = pdfWorkshopDraft;
  if (!draft || selectedWorkshopPages.size === 0) return;

  const nameInp = document.getElementById("extractNewPdfNameInput");
  const removeChk = document.getElementById("extractRemoveFromCurrentChk");
  const rawName = (nameInp?.value || "").trim() || `${draft.title} - Extracto.pdf`;
  const cleanTitle = rawName.replace(/\.pdf$/i, "").trim() || "Partitura - Extracto";
  const shouldRemoveFromCurrent = Boolean(removeChk?.checked);

  const sortedPages = Array.from(selectedWorkshopPages).sort((a, b) => a - b);
  const zeroIndices = sortedPages.map((p) => p - 1);
  const newScoreId = Date.now();
  const baseScore = scores.find((item) => item.id === draft.id) || draft;

  let extractedBytes = null;
  let extractedThumb = draft.thumbDataUrl || null;

  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc) {
        const newDoc = await window.PDFLib.PDFDocument.create();
        const validIndices = zeroIndices.filter((idx) => idx >= 0 && idx < pdfWorkingDoc.getPageCount());
        const copiedPages = await newDoc.copyPages(pdfWorkingDoc, validIndices);
        copiedPages.forEach((cp) => newDoc.addPage(cp));
        newDoc.setTitle(cleanTitle);
        if (baseScore.composer) newDoc.setAuthor(String(baseScore.composer));
        if (baseScore.period) newDoc.setSubject(String(baseScore.period));
        extractedBytes = await newDoc.save();
        const preview = await generatePdfThumbnailDataUrl(extractedBytes);
        if (preview && preview.thumbUrl) {
          extractedThumb = preview.thumbUrl;
        }
      }
    } catch (err) {
      console.warn("Error creando nuevo PDF extraído con pdf-lib:", err);
    }
  }

  const extractedItems = sortedPages.map((pNum, idx) => ({
    ...(draft.pageItems[pNum - 1] || {}),
    id: `ext-p-${idx + 1}-${Date.now()}`,
    sourcePage: idx + 1
  }));

  const newScoreObj = {
    ...baseScore,
    id: newScoreId,
    title: cleanTitle,
    clean: cleanTitle,
    subtitle: `Extracto (${sortedPages.length} ${sortedPages.length === 1 ? "pág." : "págs."})`,
    pages: `${sortedPages.length} págs.`,
    pageCount: sortedPages.length,
    pageItems: extractedItems,
    isRealPdf: Boolean(extractedBytes),
    hasPdfBlob: Boolean(extractedBytes),
    fileSize: extractedBytes ? extractedBytes.byteLength : 0,
    thumbDataUrl: extractedThumb,
    raw: false
  };

  if (newScoreObj.isRealPdf && extractedBytes) {
    try {
      await saveRealPdfToDb(newScoreObj, extractedBytes);
    } catch (err) {
      triggerPdfToast(err?.message || "No hay espacio suficiente para extraer este PDF");
      return;
    }
  }
  scores.unshift(newScoreObj);
  // P0: Clonar anotaciones de estudio y sellos de las páginas extraídas al nuevo scoreId
  try {
    let copiedAnyAnnot = false;
    sortedPages.forEach((pNum, idx) => {
      const origPage = draft.pageItems[pNum - 1]?.originPage || pNum;
      const oldKey = `${draft.id}:${origPage}`;
      const newKey = `${newScoreId}:${idx + 1}`;
      if (typeof studyPageStrokes === "object" && Array.isArray(studyPageStrokes[oldKey]) && studyPageStrokes[oldKey].length > 0) {
        studyPageStrokes[newKey] = JSON.parse(JSON.stringify(studyPageStrokes[oldKey]));
        copiedAnyAnnot = true;
      }
      if (typeof studyPageMoldItems === "object" && Array.isArray(studyPageMoldItems[oldKey]) && studyPageMoldItems[oldKey].length > 0) {
        studyPageMoldItems[newKey] = JSON.parse(JSON.stringify(studyPageMoldItems[oldKey]));
        copiedAnyAnnot = true;
      }
    });
    if (copiedAnyAnnot && typeof persistStudyAnnotationsToStorage === "function") {
      persistStudyAnnotationsToStorage();
    }
  } catch (_) {}
  try {
    const savedCustomMeta = JSON.parse(localStorage.getItem("cadenza_extracted_pdfs_meta") || "[]");
    savedCustomMeta.unshift({
      id: newScoreObj.id,
      title: newScoreObj.title,
      pageCount: newScoreObj.pageCount,
      createdAt: new Date().toISOString()
    });
    localStorage.setItem("cadenza_extracted_pdfs_meta", JSON.stringify(savedCustomMeta.slice(0, 50)));
  } catch (_) {}

  // Si el usuario marcó "[x] Borrar del actual" y quedan páginas restantes
  if (shouldRemoveFromCurrent) {
    if (sortedPages.length >= draft.pageItems.length) {
      triggerPdfToast("Se copió el PDF (no se puede vaciar el documento actual)");
    } else {
      pushPdfWorkshopUndoState("Extraer y borrar páginas");
      const descIndices = [...zeroIndices].sort((a, b) => b - a);
      if (draft.isRealPdf && pdfWorkingDoc) {
        try {
          descIndices.forEach((idx) => {
            if (idx >= 0 && idx < pdfWorkingDoc.getPageCount()) {
              pdfWorkingDoc.removePage(idx);
            }
          });
          await syncWorkingPdfBytesFromDoc();
        } catch (err) {
          console.warn("Error removiendo páginas cortadas:", err);
        }
      }
      draft.pageItems = draft.pageItems.filter((_, idx) => !selectedWorkshopPages.has(idx + 1));
      draft.pageCount = draft.pageItems.length;
      draft.pages = `${draft.pageCount} págs.`;
      focusedWorkshopPage = 1;
    }
  }

  closeExtractNewPdfModal();
  togglePdfExtractMode(false);
  renderLibrary();
  triggerPdfToast("Documento creado con éxito");
}

// ==========================================================================
// GUARDADO DEFINITIVO ("💾 Guardar") Y SALIDA NO DESTRUCTIVA ("← Salir")
// ==========================================================================
async function commitAndSavePdfChanges() {
  const draft = pdfWorkshopDraft;
  if (!draft || isPdfWorkshopBusy) return;
  const s = scores.find((item) => item.id === draft.id);
  if (!s) return;
  isPdfWorkshopBusy = true;
  const saveBtn = document.getElementById("btnSavePdfChanges");
  const saveSpan = saveBtn ? saveBtn.querySelector("span") : null;
  if (saveBtn) saveBtn.disabled = true;
  if (saveSpan) saveSpan.textContent = "Guardando…";
  try {

  // Sincronizar campos del popover de metadatos si fueron editados
  const wmTitleVal = (document.getElementById("wmTitleInput")?.value || "").trim();
  const wmCompVal = (document.getElementById("wmComposerInput")?.value || "").trim();
  const wmPerVal = (document.getElementById("wmPeriodInput")?.value || "").trim();
  const wmGrpVal = (document.getElementById("wmGroupInput")?.value || "").trim();

  if (wmTitleVal) draft.title = wmTitleVal.replace(/\.pdf$/i, "");
  if (wmCompVal) draft.composer = wmCompVal;
  if (wmPerVal) draft.period = wmPerVal;
  if (wmGrpVal) draft.group = wmGrpVal;

  if (draft.isRealPdf && window.PDFLib) {
    try {
      if (!pdfWorkingDoc && draft.pdfBytes) {
        pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
      }
      if (pdfWorkingDoc) {
        pdfWorkingDoc.setTitle(draft.title || "");
        pdfWorkingDoc.setAuthor(draft.composer || "");
        pdfWorkingDoc.setSubject(draft.period || "");
        pdfWorkingDoc.setKeywords([draft.period, draft.group || draft.ensemble].filter(Boolean));
        draft.pdfBytes = await pdfWorkingDoc.save();
      }
      if (draft.pdfBytes) {
        const preview = await generatePdfThumbnailDataUrl(draft.pdfBytes);
        if (preview && preview.thumbUrl) {
          draft.thumbDataUrl = preview.thumbUrl;
        }
      }
    } catch (err) {
      console.warn("Error al serializar PDF final con save():", err);
    }
  }

  s.title = draft.title || s.title;
  s.clean = s.title;
  s.composer = draft.composer ?? s.composer;
  s.period = draft.period ?? s.period;
  s.group = draft.group ?? s.group;
  s.ensemble = s.group;
  s.raw = false;
  s.isRealPdf = draft.isRealPdf;
  s.thumbDataUrl = draft.thumbDataUrl || s.thumbDataUrl;
  s.pageItems = draft.pageItems.map((it) => {
    const cleanItem = { ...it };
    delete cleanItem.originPage;
    return cleanItem;
  });
  s.pageCount = s.pageItems.length;
  s.pages = `${s.pageCount} págs.`;

  const updatedBytes = draft.pdfBytes ? draft.pdfBytes.slice(0) : null;

  // Sincronizar automáticamente anotaciones, sellos y páginas favoritas con el nuevo orden de páginas
  remapStudyAnnotationsForScorePages(s.id, draft.pageItems);

  saveScoreMetadataOverride(s);
  if (s.isRealPdf && updatedBytes) {
    try {
      await saveRealPdfToDb(s, updatedBytes);
    } catch (err) {
      triggerPdfToast(err?.message || "No hay espacio suficiente para guardar los cambios");
      return;
    }
  }
  syncActiveReaderHeadersForScore(s);

  // Si la partitura editada es la activa en el visor (Estudio/Concierto), recargar su instancia PDF.js sin salir del visor
  if (typeof activeScore !== "undefined" && activeScore && activeScore.id === s.id) {
    activeScore = s;
    await releaseCurrentPdfDocInstance();
    if (s.isRealPdf && updatedBytes && window.pdfjsLib) {
      try {
        currentPdfLoadingTask = window.pdfjsLib.getDocument({ data: updatedBytes.slice(0) });
        currentPdfDocInstance = await currentPdfLoadingTask.promise;
        s.pageCount = currentPdfDocInstance.numPages;
      } catch (err) {
        console.warn("Error recargando visor con nuevo PDF:", err);
      }
    }
    pageNum = Math.max(1, Math.min(s.pageCount || 1, pageNum || 1));
    if (typeof renderActiveScorePage === "function") {
      await renderActiveScorePage();
    }
  }

  isPdfWorkshopDirty = false;
  pdfWorkshopUndoStack = [];
  updatePdfUndoButtonState();
  refreshDynamicLibraryFilters();
  renderLibrary();
  if (typeof renderSetlistDrawer === "function") renderSetlistDrawer();
  triggerPdfToast("Cambios guardados");
  setTimeout(() => forceClosePdfModalDiscard(), 320);
  } finally {
    isPdfWorkshopBusy = false;
    if (saveBtn) saveBtn.disabled = false;
    if (saveSpan) saveSpan.textContent = "Guardar";
  }
}

async function saveWorkshopMetadata() {
  await commitAndSavePdfChanges();
}

function requestClosePdfModal(e) {
  if (e && e.target && e.target.id && e.target.id !== "pdfModal") return;
  if (isPdfWorkshopDirty) {
    const confirmModal = document.getElementById("pdfExitConfirmBackdrop");
    if (confirmModal) {
      confirmModal.classList.remove("hidden");
      return;
    }
  }
  forceClosePdfModalDiscard();
}

function closePdfExitConfirm() {
  const confirmModal = document.getElementById("pdfExitConfirmBackdrop");
  if (confirmModal) confirmModal.classList.add("hidden");
}

function forceClosePdfModalDiscard() {
  closePdfExitConfirm();
  closePdfSaveAsModal();
  closeWorkshopPagePreview();
  closePdfCropModal();
  closePdfScanModal();
  togglePdfSaveMenu(false);
  closeAllPdfFooterPopovers();
  closeExtractNewPdfModal();
  closePdfMetadataModal();
  isPdfExtractMode = false;
  isPdfWorkshopDirty = false;
  pdfWorkshopDraft = null;
  pdfWorkingDoc = null;
  pdfInitialBackup = null;
  pdfWorkshopUndoStack = [];
  const modal = document.getElementById("pdfModal");
  if (modal) modal.classList.add("hidden");
}

// ==========================================================================
// NAVEGACIÓN GENERAL Y BIBLIOTECA
// ==========================================================================
function syncMonolithicBottomCapsule(active) {
  const dock = document.getElementById("bottomNavDock");
  const capsule = dock?.querySelector(".bottom-mode-capsule");
  const scrubber = document.getElementById("performerScrubberBar");
  const bachFab = document.getElementById("bachGptFab");
  const performer = document.getElementById("mode-performer");
  const penAnchor = document.getElementById("fountainPenAnchor");
  const dockReveal = document.getElementById("dockRevealHandle");
  if (!capsule || !scrubber || !bachFab) return;

  capsule.classList.toggle("monolithic-capsule", Boolean(active));
  if (active) {
    if (scrubber.parentElement !== capsule) capsule.appendChild(scrubber);
    if (bachFab.parentElement !== capsule) capsule.appendChild(bachFab);
  } else {
    if (performer && scrubber.parentElement !== performer) {
      if (penAnchor && penAnchor.parentElement === performer) {
        performer.insertBefore(scrubber, penAnchor);
      } else {
        performer.appendChild(scrubber);
      }
    }
    if (bachFab.parentElement !== document.body) {
      if (dockReveal && dockReveal.parentElement === document.body) {
        document.body.insertBefore(bachFab, dockReveal);
      } else {
        document.body.appendChild(bachFab);
      }
    }
  }
}

function switchMode(mode, opts = {}) {
  // Compatibilidad con llamadas legadas 'study' o 'concert' -> unificadas en 'performer'
  let targetView = mode;
  let targetPerfState = opts.targetPerfState || null;
  if (mode === "study" || mode === "concert") {
    targetView = "performer";
    targetPerfState = mode;
  }
  if (targetView !== "library" && targetView !== "performer") {
    targetView = "library";
  }

  if (targetView === "performer" && !activeScore) {
    targetView = "library";
    if (typeof showPilotBanner === "function") {
      const msg = scores.length === 0
        ? "Tu biblioteca aún está vacía. Importa o crea una partitura para abrir el atril."
        : "Selecciona una partitura de tu Biblioteca para abrir el atril.";
      showPilotBanner(msg, { duration: 4200 });
    }
  }

  document.querySelectorAll(".seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === targetView));
  document.querySelectorAll(".canvas-view").forEach((v) => v.classList.remove("active"));
  document.getElementById(`mode-${targetView}`)?.classList.add("active");

  document.body.classList.remove("writing-focus", "study-immersion");
  document.getElementById("dockRevealHandle")?.classList.add("hidden");

  document.body.classList.toggle("mode-library-active", targetView === "library");
  document.body.classList.toggle("mode-performer-active", targetView === "performer");

  if (targetView === "performer") {
    const desired = targetPerfState || performanceMode || "study";
    setPerformanceMode(desired, opts);
    if (desired === "study" && typeof scheduleStudyFirstTimeTourIfNeeded === "function") {
      scheduleStudyFirstTimeTourIfNeeded();
    }
  } else {
    if (typeof metroIsPlaying !== "undefined" && metroIsPlaying && typeof toggleMetronomePlay === "function") {
      toggleMetronomePlay();
    }
    if (typeof stopReferenceAudioPlayback === "function") {
      stopReferenceAudioPlayback();
    }
    if (typeof closeTunerPopoverAndStop === "function") {
      closeTunerPopoverAndStop();
    }
    if (typeof stopActiveListeningIfRunning === "function") {
      stopActiveListeningIfRunning();
    }
    if (typeof clearPerformerVisualStage === "function") {
      clearPerformerVisualStage({ showLoader: false });
    }
    if (typeof closePerformerListenPopover === "function") {
      closePerformerListenPopover({ force: true });
    }
    document.body.classList.remove("mode-concert-active", "concert-immersion");
    syncMonolithicBottomCapsule(false);
    if (typeof window.refreshIncomingTransferToast === "function") {
      window.refreshIncomingTransferToast();
    }
    if (targetView === "library") {
      renderContinueStudyingBanner();
    }
  }
}

function setPerformanceMode(modeState, opts = {}) {
  const nextState = modeState === "concert" ? "concert" : "study";
  const prevState = performanceMode;

  // Guardar anotaciones actuales antes de redimensionar el lienzo unificado
  if (typeof saveStudyAnnotationsForCurrentPage === "function" && prevState !== nextState) {
    saveStudyAnnotationsForCurrentPage();
  }

  performanceMode = nextState;

  const performerEl = document.getElementById("mode-performer");
  if (performerEl) {
    performerEl.classList.toggle("is-study-mode", nextState === "study");
    performerEl.classList.toggle("is-concert-mode", nextState === "concert");
  }

  const btnStudy = document.getElementById("perfSwitchStudy");
  const btnConcert = document.getElementById("perfSwitchConcert");
  if (btnStudy) {
    btnStudy.classList.toggle("active", nextState === "study");
    btnStudy.setAttribute("aria-selected", nextState === "study" ? "true" : "false");
  }
  if (btnConcert) {
    btnConcert.classList.toggle("active", nextState === "concert");
    btnConcert.setAttribute("aria-selected", nextState === "concert" ? "true" : "false");
  }

  document.body.classList.toggle("mode-concert-active", nextState === "concert");
  document.body.classList.remove("writing-focus", "study-immersion");
  syncMonolithicBottomCapsule(nextState === "study");

  if (nextState === "concert") {
    if (typeof metroIsPlaying !== "undefined" && metroIsPlaying && typeof toggleMetronomePlay === "function") {
      toggleMetronomePlay();
    }
    if (typeof stopReferenceAudioPlayback === "function") {
      stopReferenceAudioPlayback();
    }
    if (typeof dismissSmartInkBox === "function") dismissSmartInkBox();
    if (typeof resetFolioZoom === "function") resetFolioZoom();
    if (typeof clearPerformerVisualStage === "function") {
      clearPerformerVisualStage({ showLoader: false });
    }
    // Zero-Chrome Start: iniciar Concierto directamente limpio
    closePerformerListenPopover({ force: true });
    document.body.classList.add("concert-immersion");
    if (concertAutoHideTimer) {
      clearTimeout(concertAutoHideTimer);
      concertAutoHideTimer = null;
    }
    toggleBachGptChat(false);
    document.getElementById("brushPopover")?.classList.add("hidden");
    document.getElementById("stampPopover")?.classList.add("hidden");
    document.getElementById("metronomePopover")?.classList.add("hidden");
    closePerformerListenPopover();
    document.getElementById("bookmarksPopover")?.classList.add("hidden");
    closeTunerPopoverAndStop();
  } else {
    if (typeof stopActiveListeningIfRunning === "function") {
      stopActiveListeningIfRunning();
    }
    document.body.classList.remove("concert-immersion");
    if (concertAutoHideTimer) {
      clearTimeout(concertAutoHideTimer);
      concertAutoHideTimer = null;
    }
    if (typeof window.refreshIncomingTransferToast === "function") {
      window.refreshIncomingTransferToast();
    }
  }

  // Actualizar pie del folio según el estado
  const footerLeft = document.getElementById("performerFooterLeft");
  if (footerLeft) {
    if (nextState === "concert") {
      const prog = typeof getActiveProgram === "function" ? getActiveProgram() : null;
      footerLeft.textContent = prog ? `Programa: ${prog.name}` : "Modo Concierto • Toca el centro para ocultar controles";
    } else {
      const names = { pen: "Pluma Activa", pencil: "Lápiz Activo", marker: "Marcador Activo", eraser: "Borrador Activo", smarttext: "Texto Activo" };
      footerLeft.textContent = `Modo Estudio • ${names[studyTool] || "Pluma Activa"}`;
    }
  }

  if (!opts.skipRender) {
    setTimeout(() => renderActiveScorePage(), 60);
  }
}

function togglePaletteMenu(e) {
  if (e) e.stopPropagation();
  document.getElementById("paletteMenu")?.classList.toggle("hidden");
}

const CADENZA_PALETTE_STORAGE_KEY = "cadenza_palette_v2";
const CADENZA_THEME_MODE_STORAGE_KEY = "cadenza_theme_mode_v2";
const CADENZA_PDF_PAPER_STORAGE_KEY = "cadenza_pdf_paper_mode_v1";
const CADENZA_PALETTES = ["palette-atelier", "palette-terracotta", "palette-nocturne", "palette-sage"];
const CADENZA_PALETTE_LABELS = {
  "palette-atelier": "Atelier",
  "palette-terracotta": "Terracota",
  "palette-nocturne": "Nocturno",
  "palette-sage": "Salvia",
};
const CADENZA_PDF_PAPER_MODES = ["white", "texture", "ochre", "matte", "dark"];
const CADENZA_PDF_PAPER_LABELS = {
  white: "Papel blanco",
  texture: "Textura",
  ochre: "Papel ocre",
  matte: "Mate",
  dark: "Modo oscuro",
};
const SETTINGS_CATEGORY_TITLES = {
  appearance: "Apariencia y Papel PDF",
  pedal: "Pedal Bluetooth / MIDI",
  account: "Cuenta",
  data: "Biblioteca y Respaldos",
  app: "Aplicación y SebastIAn",
  tour: "Guía visual",
};
const CADENZA_THEME_META_COLORS = {
  "palette-atelier":    { light: "#f5f2ec", dark: "#131210" },
  "palette-terracotta": { light: "#f2ece4", dark: "#171311" },
  "palette-nocturne":   { light: "#eceef2", dark: "#0f121a" },
  "palette-sage":       { light: "#efefe9", dark: "#141715" },
};

function syncMetaThemeColor() {
  const meta = document.getElementById("metaThemeColor") || document.querySelector('meta[name="theme-color"]');
  const activePal = CADENZA_PALETTES.find((p) => document.body.classList.contains(p)) || "palette-atelier";
  const isDark = document.body.classList.contains("theme-dark");
  const entry = CADENZA_THEME_META_COLORS[activePal] || CADENZA_THEME_META_COLORS["palette-atelier"];
  const color = isDark ? entry.dark : entry.light;
  if (meta) meta.setAttribute("content", color);
  document.documentElement.style.backgroundColor = color;
}

const CADENZA_PALETTE_ACCENTS = {
  "palette-atelier":    { light: "#96692b", dark: "#d4a154" },
  "palette-terracotta": { light: "#a84d32", dark: "#e0876a" },
  "palette-nocturne":   { light: "#3a4b8c", dark: "#8ea4e8" },
  "palette-sage":       { light: "#3e6050", dark: "#8ab89f" },
};

let czUiAudioCtx = null;

function createPinkNoiseBuffer(ctx, durationSec) {
  const len = Math.floor(ctx.sampleRate * durationSec);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < len; i++) {
    const white = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + white * 0.0555179;
    b1 = 0.99332 * b1 + white * 0.0750759;
    b2 = 0.96900 * b2 + white * 0.1538520;
    b3 = 0.86650 * b3 + white * 0.3104856;
    b4 = 0.55000 * b4 + white * 0.5329522;
    b5 = -0.7616 * b5 - white * 0.0168980;
    data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.06;
    b6 = white * 0.115926;
  }
  return buf;
}

function playThemeTextureSound(kind, isDarkTarget) {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!czUiAudioCtx) czUiAudioCtx = new AudioCtx();
    if (czUiAudioCtx.state === "suspended") czUiAudioCtx.resume().catch(() => {});

    // Opción F (Ultra-sutil): Seda + Velo de Cuarzo sincronizado a 350ms
    const ctx = czUiAudioCtx;
    const now = ctx.currentTime;
    const isPalette = kind === "palette";

    // 1. Seda inicial casi inaudible (sin estática aguda)
    const src = ctx.createBufferSource();
    src.buffer = createPinkNoiseBuffer(ctx, 0.16);

    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(isPalette ? 1020 : (isDarkTarget ? 700 : 1180), now);
    bp.Q.value = 1.7;

    const noiseLp = ctx.createBiquadFilter();
    noiseLp.type = "lowpass";
    noiseLp.frequency.setValueAtTime(2200, now);

    const ng = ctx.createGain();
    const noisePeak = isPalette ? 0.020 : 0.028;
    ng.gain.setValueAtTime(0.0001, now);
    ng.gain.linearRampToValueAtTime(noisePeak, now + 0.045);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.145);

    src.connect(bp);
    bp.connect(noiseLp);
    noiseLp.connect(ng);
    ng.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.155);

    // 2. Velo armónico de cuarzo muy suave que acompaña los 350ms de la ola
    const freq = isPalette ? 659.25 : (isDarkTarget ? 440.0 : 783.99);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now + 0.03);

    const toneLp = ctx.createBiquadFilter();
    toneLp.type = "lowpass";
    toneLp.frequency.setValueAtTime(1350, now);

    const tonePeak = isPalette ? 0.024 : 0.032;
    g.gain.setValueAtTime(0.0001, now + 0.03);
    g.gain.exponentialRampToValueAtTime(tonePeak, now + 0.115);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.35);

    osc.connect(toneLp);
    toneLp.connect(g);
    g.connect(ctx.destination);
    osc.start(now + 0.03);
    osc.stop(now + 0.365);
  } catch (_) {}
}

let activeThemeViewTransition = null;

function resolveTransitionOrigin(originEventOrEl) {
  let x = window.innerWidth / 2;
  let y = window.innerHeight / 2;
  if (!originEventOrEl) return { x, y };

  if (typeof originEventOrEl.clientX === "number" && (originEventOrEl.clientX > 0 || originEventOrEl.clientY > 0)) {
    return { x: originEventOrEl.clientX, y: originEventOrEl.clientY };
  }
  const el = originEventOrEl.currentTarget || originEventOrEl;
  if (el && typeof el.getBoundingClientRect === "function") {
    const r = el.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) {
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
  }
  return { x, y };
}

function runAtomicThemeTransition(applyChange, originEventOrEl) {
  const prefersReduced =
    typeof window !== "undefined" &&
    window.matchMedia &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  // 1) Respetar prefers-reduced-motion: cambio atómico inmediato sin animación
  if (prefersReduced) {
    applyChange();
    return;
  }

  // 2) Fallback limpio si el navegador no soporta View Transitions API
  if (typeof document.startViewTransition !== "function") {
    document.body.classList.add("theme-fallback-fade");
    applyChange();
    setTimeout(() => document.body.classList.remove("theme-fallback-fade"), 240);
    return;
  }

  // Cancelar transición anterior en curso si el usuario pulsa rápido
  if (activeThemeViewTransition && typeof activeThemeViewTransition.skipTransition === "function") {
    try { activeThemeViewTransition.skipTransition(); } catch (_) {}
  }

  const { x, y } = resolveTransitionOrigin(originEventOrEl);
  const endRadius = Math.hypot(
    Math.max(x, window.innerWidth - x),
    Math.max(y, window.innerHeight - y)
  );

  // Congelar transiciones CSS durante el snapshot para cambio 100% atómico
  document.documentElement.classList.add("vt-theme-transitioning");

  const transition = document.startViewTransition(() => {
    applyChange();
  });
  activeThemeViewTransition = transition;

  transition.ready
    .then(() => {
      document.documentElement.animate(
        {
          clipPath: [
            `circle(0px at ${x}px ${y}px)`,
            `circle(${endRadius}px at ${x}px ${y}px)`,
          ],
          opacity: [0.88, 1],
        },
        {
          duration: 350,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
          pseudoElement: "::view-transition-new(root)",
        }
      );
    })
    .catch(() => {});

  transition.finished
    .catch(() => {})
    .finally(() => {
      document.documentElement.classList.remove("vt-theme-transitioning");
      if (activeThemeViewTransition === transition) activeThemeViewTransition = null;
    });
}

function toggleQuickThemeMode(originEvent) {
  const isDark = document.body.classList.contains("theme-dark");
  setThemeMode(isDark ? "light" : "dark", originEvent, true);
}

function setThemeMode(mode, originEvent = null, persist = true) {
  const normalized = mode === "dark" ? "dark" : "light";
  const alreadyActive =
    (normalized === "dark" && document.body.classList.contains("theme-dark")) ||
    (normalized === "light" && document.body.classList.contains("theme-light"));

  const apply = () => {
    document.body.classList.remove("theme-light", "theme-dark");
    document.body.classList.add(normalized === "dark" ? "theme-dark" : "theme-light");
    document.body.dataset.theme = normalized;

    const sw = document.getElementById("themeModeSwitch");
    if (sw) sw.dataset.activeMode = normalized;

    const quickBtn = document.getElementById("btnQuickThemeToggle");
    if (quickBtn) {
      quickBtn.classList.toggle("is-dark", normalized === "dark");
      quickBtn.setAttribute("aria-pressed", normalized === "dark" ? "true" : "false");
      quickBtn.title = normalized === "dark" ? "Cambiar a modo claro" : "Cambiar a modo oscuro";
    }

    const mobileQuickDark = document.getElementById("mobileQuickDarkToggle");
    if (mobileQuickDark) mobileQuickDark.checked = normalized === "dark";

    document.querySelectorAll(".theme-mode-btn").forEach((btn) => {
      const isActive = btn.dataset.themeMode === normalized;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-checked", isActive ? "true" : "false");
    });

    if (persist) {
      try { localStorage.setItem(CADENZA_THEME_MODE_STORAGE_KEY, normalized); } catch (_) {}
      if (typeof window.syncAppearancePrefsToCloud === "function") window.syncAppearancePrefsToCloud();
    }
    syncMetaThemeColor();
    syncSettingsCategorySummaries();
  };

  if (persist && !alreadyActive && originEvent) {
    playThemeTextureSound("mode", normalized === "dark");
    runAtomicThemeTransition(apply, originEvent);
  } else {
    apply();
  }
}

function setPalette(paletteClass, btn, labelText, persist = true, originEvent = null) {
  const safePalette = CADENZA_PALETTES.includes(paletteClass) ? paletteClass : "palette-atelier";
  const alreadyActive = document.body.classList.contains(safePalette);

  const apply = () => {
    document.body.classList.remove(
      "palette-luthier", "palette-henle", "palette-linen", "palette-velvet", "palette-cadenza",
      "palette-atelier", "palette-terracotta", "palette-nocturne", "palette-sage"
    );
    document.body.classList.add(safePalette);
    document.querySelectorAll(".palette-opt").forEach((c) => {
      c.classList.toggle("active", btn ? c === btn : c.dataset.palette === safePalette);
    });
    const lbl = document.getElementById("paletteTriggerLabel");
    if (lbl && labelText) lbl.textContent = labelText;

    if (persist) {
      try { localStorage.setItem(CADENZA_PALETTE_STORAGE_KEY, safePalette); } catch (_) {}
      if (typeof window.syncAppearancePrefsToCloud === "function") window.syncAppearancePrefsToCloud();
    }
    syncMetaThemeColor();
    syncSettingsCategorySummaries();
  };

  if (persist && !alreadyActive && (originEvent || btn)) {
    playThemeTextureSound("palette", document.body.classList.contains("theme-dark"));
    runAtomicThemeTransition(apply, originEvent || btn);
  } else {
    apply();
  }
}

function setPdfPaperMode(mode, persist = true) {
  const safeMode = CADENZA_PDF_PAPER_MODES.includes(mode) ? mode : "white";
  CADENZA_PDF_PAPER_MODES.forEach((m) => document.body.classList.remove(`pdf-paper-${m}`));
  document.body.classList.add(`pdf-paper-${safeMode}`);
  document.body.dataset.pdfPaper = safeMode;

  document.querySelectorAll(".pdf-paper-opt").forEach((btn) => {
    const isActive = btn.dataset.pdfPaper === safeMode;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-checked", isActive ? "true" : "false");
  });

  if (persist) {
    try { localStorage.setItem(CADENZA_PDF_PAPER_STORAGE_KEY, safeMode); } catch (_) {}
    if (typeof window.syncAppearancePrefsToCloud === "function") window.syncAppearancePrefsToCloud();
  }
  syncSettingsCategorySummaries();
  if (typeof activeScore !== "undefined" && activeScore && typeof redrawStudyCanvas === "function") {
    redrawStudyCanvas();
  }
}

function syncSettingsCategorySummaries() {
  const activePal = CADENZA_PALETTES.find((p) => document.body.classList.contains(p)) || "palette-atelier";
  const palName = CADENZA_PALETTE_LABELS[activePal] || "Atelier";
  const paperKey = document.body.dataset.pdfPaper || "white";
  const paperName = CADENZA_PDF_PAPER_LABELS[paperKey] || "Papel blanco";
  const elApp = document.getElementById("settingsCatSummaryAppearance");
  if (elApp) elApp.textContent = `${palName} · ${paperName}`;

  const pedalEnabled = document.getElementById("pedalEnabledToggle")?.checked;
  const elPedal = document.getElementById("settingsCatSummaryPedal");
  if (elPedal) elPedal.textContent = pedalEnabled ? "Activo · Cambio de página" : "Desactivado";

  const handleEl = document.getElementById("settingsAccountHandle");
  const loggedIn = !document.getElementById("settingsAccountLoggedIn")?.classList.contains("hidden");
  const elAcc = document.getElementById("settingsCatSummaryAccount");
  if (elAcc) elAcc.textContent = loggedIn && handleEl ? handleEl.textContent : "Iniciar sesión / Crear cuenta";
}

function selectSettingsCategory(catKey, enterMobileDetail = false) {
  const drawer = document.getElementById("settingsDrawer");
  if (!drawer) return;
  const safeCat = SETTINGS_CATEGORY_TITLES[catKey] ? catKey : "appearance";
  drawer.dataset.activeCat = safeCat;

  drawer.querySelectorAll(".settings-cat-btn").forEach((btn) => {
    const isActive = btn.dataset.cat === safeCat;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-selected", isActive ? "true" : "false");
  });

  drawer.querySelectorAll(".settings-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.panel === safeCat);
  });

  const titleEl = document.getElementById("settingsDetailTitle");
  if (titleEl) titleEl.textContent = SETTINGS_CATEGORY_TITLES[safeCat];

  if (enterMobileDetail && window.innerWidth <= 768) {
    drawer.dataset.mobileView = "detail";
  }
}

function exitSettingsMobileDetail() {
  const drawer = document.getElementById("settingsDrawer");
  if (drawer) drawer.dataset.mobileView = "root";
}

function loadAppearancePrefs() {
  let savedPalette = "palette-atelier";
  let savedMode = "light";
  let savedPaper = "white";
  try {
    const p = localStorage.getItem(CADENZA_PALETTE_STORAGE_KEY);
    if (p && CADENZA_PALETTES.includes(p)) savedPalette = p;
    const m = localStorage.getItem(CADENZA_THEME_MODE_STORAGE_KEY);
    if (m === "dark" || m === "light") savedMode = m;
    const pp = localStorage.getItem(CADENZA_PDF_PAPER_STORAGE_KEY);
    if (pp && CADENZA_PDF_PAPER_MODES.includes(pp)) savedPaper = pp;
  } catch (_) {}
  setPalette(savedPalette, null, null, false);
  setThemeMode(savedMode, null, false);
  setPdfPaperMode(savedPaper, false);
  selectSettingsCategory("appearance", false);
}

function setLibraryViewMode(mode) {
  libraryViewMode = mode === "list" ? "list" : "folio";
  const singleBtn = document.getElementById("btnViewToggle");
  if (singleBtn) {
    const isList = libraryViewMode === "list";
    singleBtn.classList.toggle("is-list", isList);
    singleBtn.setAttribute("aria-pressed", isList ? "true" : "false");
    singleBtn.title = isList ? "Cambiar a vista Tarjeta" : "Cambiar a vista Lista";
    singleBtn.setAttribute("aria-label", singleBtn.title);
  }
  document.getElementById("btnViewFolio")?.classList.toggle("active", libraryViewMode === "folio");
  document.getElementById("btnViewList")?.classList.toggle("active", libraryViewMode === "list");
  renderLibrary();
}

function toggleLibraryViewMode() {
  setLibraryViewMode(libraryViewMode === "list" ? "folio" : "list");
}

let selectedComposerFilter = "all";
let selectedPeriodFilter = "all";
let selectedGroupFilter = "all";
let activeFilterMenuKind = null;

function closeSharedFilterMenu() {
  document.getElementById("sharedFilterMenu")?.classList.add("hidden");
  activeFilterMenuKind = null;
}

function selectClassification(clsKey, labelText, btn) {
  currentClassification = clsKey;
  document.querySelectorAll(".ribbon-tab[data-cls]").forEach((item) => item.classList.remove("active"));
  if (btn) btn.classList.add("active");
  closeSharedFilterMenu();
  if (clsKey === "all") {
    selectedComposerFilter = "all";
    selectedPeriodFilter = "all";
    selectedGroupFilter = "all";
    const lc = document.getElementById("labelFilterComposer");
    const lp = document.getElementById("labelFilterPeriod");
    const lg = document.getElementById("labelFilterGroup");
    if (lc) lc.textContent = "Compositor";
    if (lp) lp.textContent = "Periodo";
    if (lg) lg.textContent = "Dotación";
  }
  renderLibrary();
}

function getOrganicFilterValues(kind) {
  if (kind === "composer") {
    return [...new Set(scores.map((s) => (s.composer || "").split("(")[0].trim()).filter(Boolean))];
  }
  if (kind === "period") {
    return [...new Set(scores.map((s) => (s.period || "").trim()).filter(Boolean))];
  }
  if (kind === "group") {
    return [...new Set(scores.map((s) => (s.group || s.ensemble || "").trim()).filter(Boolean))];
  }
  return [];
}

function buildFilterMenuOptionsHtml(kind) {
  const vals = getOrganicFilterValues(kind);
  let current = "all";
  let fn = "applyComposerFilter";
  if (kind === "composer") {
    current = selectedComposerFilter;
    fn = "applyComposerFilter";
  } else if (kind === "period") {
    current = selectedPeriodFilter;
    fn = "applyPeriodFilter";
  } else if (kind === "group") {
    current = selectedGroupFilter;
    fn = "applyGroupFilter";
  }
  return [
    `<button class="filter-dd-opt ${current === "all" ? "active" : ""}" onclick="${fn}('all')">Todos</button>`,
    ...vals.map((v) => {
      const safeJsArg = escapeHtmlSafe(String(v).replace(/\\/g, "\\\\").replace(/'/g, "\\'"));
      const safeLabel = escapeHtmlSafe(v);
      return `<button class="filter-dd-opt ${current === v ? "active" : ""}" onclick="${fn}('${safeJsArg}')">${safeLabel}</button>`;
    })
  ].join("");
}

function refreshDynamicLibraryFilters() {
  const composers = getOrganicFilterValues("composer");
  const periods = getOrganicFilterValues("period");
  const groups = getOrganicFilterValues("group");

  if (selectedComposerFilter !== "all" && !composers.some((c) => c.toLowerCase().includes(selectedComposerFilter.toLowerCase()))) {
    selectedComposerFilter = "all";
    const lc = document.getElementById("labelFilterComposer");
    if (lc) lc.textContent = "Compositor";
  }
  if (selectedPeriodFilter !== "all" && !periods.includes(selectedPeriodFilter)) {
    selectedPeriodFilter = "all";
    const lp = document.getElementById("labelFilterPeriod");
    if (lp) lp.textContent = "Periodo";
  }
  if (selectedGroupFilter !== "all" && !groups.includes(selectedGroupFilter)) {
    selectedGroupFilter = "all";
    const lg = document.getElementById("labelFilterGroup");
    if (lg) lg.textContent = "Dotación";
  }

  const menu = document.getElementById("sharedFilterMenu");
  if (menu && !menu.classList.contains("hidden") && activeFilterMenuKind) {
    menu.innerHTML = buildFilterMenuOptionsHtml(activeFilterMenuKind);
  }
  renderLibrary();
}

function toggleFilterDropdown(kind, e) {
  if (e) e.stopPropagation();
  const menu = document.getElementById("sharedFilterMenu");
  if (!menu) return;

  const isAlreadyOpen = !menu.classList.contains("hidden") && activeFilterMenuKind === kind;
  if (isAlreadyOpen) {
    closeSharedFilterMenu();
    return;
  }

  menu.innerHTML = buildFilterMenuOptionsHtml(kind);

  const trigger = e?.currentTarget;
  if (trigger) {
    const rect = trigger.getBoundingClientRect();
    const menuWidth = Math.max(180, rect.width + 32);
    const left = Math.min(Math.max(12, rect.left), window.innerWidth - menuWidth - 12);
    const top = Math.min(rect.bottom + 8, window.innerHeight - 240);
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
    menu.style.minWidth = `${menuWidth}px`;
  }

  activeFilterMenuKind = kind;
  menu.classList.remove("hidden");
}

function applyComposerFilter(val) {
  selectedComposerFilter = val;
  currentClassification = "composer";
  document.querySelectorAll(".ribbon-tab[data-cls]").forEach((item) => item.classList.toggle("active", item.dataset.cls === "composer"));
  const lbl = document.getElementById("labelFilterComposer");
  if (lbl) lbl.textContent = "Compositor";
  const btn = document.getElementById("btnFilterComposer");
  if (btn) btn.title = val === "all" ? "Compositor" : `Compositor: ${val}`;
  closeSharedFilterMenu();
  renderLibrary();
}

function applyPeriodFilter(val) {
  selectedPeriodFilter = val;
  currentClassification = "period";
  document.querySelectorAll(".ribbon-tab[data-cls]").forEach((item) => item.classList.toggle("active", item.dataset.cls === "period"));
  const lbl = document.getElementById("labelFilterPeriod");
  if (lbl) lbl.textContent = "Periodo";
  const btn = document.getElementById("btnFilterPeriod");
  if (btn) btn.title = val === "all" ? "Periodo" : `Periodo: ${val}`;
  closeSharedFilterMenu();
  renderLibrary();
}

function applyGroupFilter(val) {
  selectedGroupFilter = val;
  currentClassification = "instrumentation";
  document.querySelectorAll(".ribbon-tab[data-cls]").forEach((item) => item.classList.toggle("active", item.dataset.cls === "instrumentation"));
  const lbl = document.getElementById("labelFilterGroup");
  if (lbl) lbl.textContent = "Dotación";
  const btn = document.getElementById("btnFilterGroup");
  if (btn) btn.title = val === "all" ? "Dotación" : `Dotación: ${val}`;
  closeSharedFilterMenu();
  renderLibrary();
}

function toggleSettingsDrawer(forceState) {
  const drw = document.getElementById("settingsDrawer");
  if (!drw) return;
  const shouldOpen = typeof forceState === "boolean" ? forceState : drw.classList.contains("hidden");
  drw.classList.toggle("hidden", !shouldOpen);
  document.getElementById("settingsDrawerBackdrop")?.classList.toggle("hidden", !shouldOpen);
  if (shouldOpen) {
    if (window.innerWidth <= 768) {
      drw.dataset.mobileView = "root";
    }
    syncSettingsCategorySummaries();
    refreshSettingsStorageWidget();
    if (typeof refreshPedalSettingsUI === "function") refreshPedalSettingsUI();
  } else {
    if (typeof cancelPedalLearnMode === "function") cancelPedalLearnMode();
  }
}

// ==========================================================================
// BLOQUE 4: GESTOR DE ALMACENAMIENTO Y LIMPIEZA SEGURA
// ==========================================================================
let storageManagerSelectedIds = new Set();

function getLibraryPdfStorageStats() {
  const realPdfs = scores.filter((s) => s && s.isRealPdf);
  const totalBytes = realPdfs.reduce((acc, s) => acc + (Number(s.fileSize) || 0), 0);
  return { count: realPdfs.length, totalBytes, realPdfs };
}

function applyStorageBarVisual(barEl, ratio) {
  if (!barEl) return;
  const pct = Math.max(0, Math.min(100, Math.round((Number(ratio) || 0) * 100)));
  barEl.style.width = `${pct}%`;
  barEl.classList.toggle("is-warn", ratio >= STORAGE_WARN_RATIO && ratio < STORAGE_CRITICAL_RATIO);
  barEl.classList.toggle("is-crit", ratio >= STORAGE_CRITICAL_RATIO);
}

async function refreshSettingsStorageWidget() {
  const summaryEl = document.getElementById("settingsStorageSummary");
  const badgeEl = document.getElementById("settingsStoragePersistBadge");
  const barEl = document.getElementById("settingsStorageBarFill");
  if (!summaryEl && !barEl) return;

  const { count, totalBytes } = getLibraryPdfStorageStats();
  const quota = await getStorageQuotaStatus();

  if (summaryEl) {
    const baseText = `${formatStorageBytes(totalBytes)} en ${count} ${count === 1 ? "PDF" : "PDFs"}`;
    if (quota.supported && quota.quota > 0) {
      const pct = Math.round(quota.ratio * 100);
      summaryEl.textContent = `${baseText} · ${formatStorageBytes(quota.available)} libres (${pct}% usado)`;
    } else {
      summaryEl.textContent = baseText;
    }
  }

  if (badgeEl) {
    badgeEl.classList.toggle("hidden", !quota.persisted);
  }

  if (barEl) {
    const visualRatio =
      quota.supported && quota.quota > 0
        ? quota.ratio
        : Math.min(1, totalBytes / (250 * 1024 * 1024));
    applyStorageBarVisual(barEl, visualRatio);
  }
}

async function openStorageManagerModal() {
  toggleSettingsDrawer(false);
  storageManagerSelectedIds.clear();
  const noteEl = document.getElementById("storageMgrStatusNote");
  if (noteEl) {
    noteEl.textContent = "";
    noteEl.classList.add("hidden");
  }
  const annCheck = document.getElementById("storageMgrDeleteAnnotationsCheck");
  if (annCheck) annCheck.checked = false;

  await renderStorageManagerOverview();
  renderStorageManagerList();
  document.getElementById("storageManagerBackdrop")?.classList.remove("hidden");
}

function closeStorageManagerModal() {
  storageManagerSelectedIds.clear();
  document.getElementById("storageManagerBackdrop")?.classList.add("hidden");
}

async function renderStorageManagerOverview() {
  const subEl = document.getElementById("storageMgrSub");
  const metricsEl = document.getElementById("storageMgrMetrics");
  const barEl = document.getElementById("storageMgrBarFill");
  const { count, totalBytes } = getLibraryPdfStorageStats();
  const quota = await getStorageQuotaStatus();

  if (subEl) {
    subEl.textContent =
      count === 0
        ? "Aún no tienes archivos PDF reales guardados en este dispositivo."
        : `${count} ${count === 1 ? "partitura PDF" : "partituras PDF"} · ${formatStorageBytes(totalBytes)} en total`;
  }

  if (metricsEl) {
    const pills = [`PDFs: ${formatStorageBytes(totalBytes)}`];
    if (quota.supported && quota.quota > 0) {
      pills.push(`Disponible: ${formatStorageBytes(quota.available)}`);
      pills.push(`Uso total: ${Math.round(quota.ratio * 100)}%`);
    }
    if (quota.persisted) {
      pills.push("Almacenamiento protegido");
    }
    metricsEl.innerHTML = pills
      .map((txt) => `<span class="pdf-folder-stat-pill">${escapeHtmlSafe(txt)}</span>`)
      .join("");
  }

  const visualRatio =
    quota.supported && quota.quota > 0
      ? quota.ratio
      : Math.min(1, totalBytes / (250 * 1024 * 1024));
  applyStorageBarVisual(barEl, visualRatio);
}

function renderStorageManagerList() {
  const listEl = document.getElementById("storageMgrList");
  if (!listEl) return;
  const sortMode = document.getElementById("storageMgrSortSelect")?.value || "size_desc";
  const { realPdfs } = getLibraryPdfStorageStats();

  const sorted = [...realPdfs].sort((a, b) => {
    if (sortMode === "recent_desc") {
      return (Number(b.storageUpdatedAt || b.id) || 0) - (Number(a.storageUpdatedAt || a.id) || 0);
    }
    if (sortMode === "name_asc") {
      return String(a.clean || a.title || "").localeCompare(String(b.clean || b.title || ""), "es");
    }
    return (Number(b.fileSize) || 0) - (Number(a.fileSize) || 0);
  });

  if (sorted.length === 0) {
    listEl.innerHTML = `<div class="storage-mgr-empty">No hay PDFs importados para gestionar.</div>`;
    updateStorageManagerActionButtons();
    return;
  }

  listEl.innerHTML = sorted
    .map((s) => {
      const checked = storageManagerSelectedIds.has(Number(s.id));
      const hasAnn = scoreHasStudyAnnotations(s.id);
      const sizeStr = s.fileSize ? formatStorageBytes(s.fileSize) : "—";
      const pagesStr = s.pages || (s.pageCount ? `${s.pageCount} págs.` : "");
      return `
        <label class="storage-mgr-row ${checked ? "is-selected" : ""}">
          <input type="checkbox" ${checked ? "checked" : ""} onchange="toggleStorageManagerScore(${Number(s.id)})" />
          <div class="storage-mgr-row-info">
            <span class="storage-mgr-row-title">${escapeHtmlSafe(s.clean || s.title || s.rawFilename || "Partitura")}</span>
            <span class="storage-mgr-row-meta">
              <span>${escapeHtmlSafe(s.composer || "Sin compositor")}</span>
              ${pagesStr ? `<span>· ${escapeHtmlSafe(pagesStr)}</span>` : ""}
              ${hasAnn ? `<span class="storage-mgr-ann-tag">✎ Anotada</span>` : ""}
            </span>
          </div>
          <span class="storage-mgr-row-size">${escapeHtmlSafe(sizeStr)}</span>
        </label>
      `;
    })
    .join("");

  updateStorageManagerActionButtons();
}

function toggleStorageManagerScore(scoreId) {
  const id = Number(scoreId);
  if (storageManagerSelectedIds.has(id)) storageManagerSelectedIds.delete(id);
  else storageManagerSelectedIds.add(id);
  renderStorageManagerList();
}

function toggleSelectAllStoragePdfs() {
  const { realPdfs } = getLibraryPdfStorageStats();
  if (realPdfs.length === 0) return;
  if (storageManagerSelectedIds.size >= realPdfs.length) {
    storageManagerSelectedIds.clear();
  } else {
    storageManagerSelectedIds = new Set(realPdfs.map((s) => Number(s.id)));
  }
  renderStorageManagerList();
}

function updateStorageManagerActionButtons() {
  const { realPdfs } = getLibraryPdfStorageStats();
  const toggleBtn = document.getElementById("btnStorageToggleAll");
  const delBtn = document.getElementById("btnStorageDeleteSelected");

  if (toggleBtn) {
    toggleBtn.disabled = realPdfs.length === 0;
    toggleBtn.textContent =
      realPdfs.length > 0 && storageManagerSelectedIds.size >= realPdfs.length
        ? "Limpiar selección"
        : "Seleccionar todos";
  }

  let selectedBytes = 0;
  let selectedCount = 0;
  for (const s of realPdfs) {
    if (storageManagerSelectedIds.has(Number(s.id))) {
      selectedCount++;
      selectedBytes += Number(s.fileSize) || 0;
    }
  }

  if (delBtn) {
    delBtn.disabled = selectedCount === 0;
    delBtn.textContent =
      selectedCount === 0
        ? "Eliminar seleccionadas"
        : `Eliminar ${selectedCount} (${formatStorageBytes(selectedBytes)})`;
  }
}

function setStorageManagerStatus(msg) {
  const noteEl = document.getElementById("storageMgrStatusNote");
  if (!noteEl) return;
  if (!msg) {
    noteEl.textContent = "";
    noteEl.classList.add("hidden");
    return;
  }
  noteEl.textContent = msg;
  noteEl.classList.remove("hidden");
}

async function deleteSelectedFromStorageManager() {
  const ids = [...storageManagerSelectedIds];
  if (ids.length === 0) return;

  const removeAnnotations = Boolean(document.getElementById("storageMgrDeleteAnnotationsCheck")?.checked);
  let freedBytes = 0;
  ids.forEach((id) => {
    const found = scores.find((s) => Number(s.id) === id);
    if (found) freedBytes += Number(found.fileSize) || 0;
  });

  const annNote = removeAnnotations
    ? "También se eliminarán sus anotaciones y marcadores."
    : "Sus anotaciones se conservarán por si vuelves a importar la obra.";

  const ok = await openCadenzaConfirm({
    title: "Liberar almacenamiento",
    message: `¿Eliminar ${ids.length} ${ids.length === 1 ? "PDF seleccionado" : "PDFs seleccionados"} (${formatStorageBytes(freedBytes)})? ${annNote}`,
    confirmLabel: "Eliminar",
    danger: true
  });
  if (!ok) return;

  for (const id of ids) {
    const idx = scores.findIndex((s) => Number(s.id) === id);
    if (idx !== -1) {
      const target = scores[idx];
      scores.splice(idx, 1);
      if (target.isRealPdf) await deleteRealPdfFromDb(id);
    }
    await purgeScoreReferences(id, { removeAnnotations });
  }

  storageManagerSelectedIds.clear();
  saveFavoritesState();
  saveProgramsState();
  refreshDynamicLibraryFilters();
  renderLibrary();
  renderSetlistDrawer();
  await renderStorageManagerOverview();
  renderStorageManagerList();
  await refreshSettingsStorageWidget();
  setStorageManagerStatus(
    `✓ ${ids.length} ${ids.length === 1 ? "PDF eliminado" : "PDFs eliminados"} (${formatStorageBytes(freedBytes)} liberados).`
  );
}

async function cleanupOrphanStorageData() {
  const validIds = new Set(scores.map((s) => Number(s.id)));
  let removedBlobs = 0;
  let removedEntries = 0;

  // 1. Limpiar caché de páginas renderizadas en memoria
  if (typeof pdfRenderedPageCache !== "undefined" && pdfRenderedPageCache?.clear) {
    pdfRenderedPageCache.clear();
  }

  // 2. Eliminar blobs huérfanos en IndexedDB (pdfBlobs cuyo id ya no está en scores)
  try {
    const db = await openPilotDb();
    const orphanBlobIds = await new Promise((resolve) => {
      const tx = db.transaction(PDF_BLOBS_STORE, "readonly");
      const req = tx.objectStore(PDF_BLOBS_STORE).getAllKeys();
      req.onsuccess = () => {
        const keys = req.result || [];
        resolve(keys.filter((k) => !validIds.has(Number(k))));
      };
      req.onerror = () => resolve([]);
    });

    if (orphanBlobIds.length > 0) {
      await new Promise((resolve) => {
        const tx = db.transaction(PDF_BLOBS_STORE, "readwrite");
        const store = tx.objectStore(PDF_BLOBS_STORE);
        orphanBlobIds.forEach((k) => store.delete(k));
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      });
      removedBlobs = orphanBlobIds.length;
    }
  } catch (_) {}

  // 3. Limpiar anotaciones, marcadores, pasajes, recientes y metadatos huérfanos
  let annChanged = false;
  if (typeof studyPageStrokes === "object" && studyPageStrokes) {
    Object.keys(studyPageStrokes).forEach((k) => {
      const sid = Number(String(k).split(":")[0]);
      if (Number.isFinite(sid) && !validIds.has(sid)) {
        delete studyPageStrokes[k];
        removedEntries++;
        annChanged = true;
      }
    });
  }
  if (typeof studyPageMoldItems === "object" && studyPageMoldItems) {
    Object.keys(studyPageMoldItems).forEach((k) => {
      const sid = Number(String(k).split(":")[0]);
      if (Number.isFinite(sid) && !validIds.has(sid)) {
        delete studyPageMoldItems[k];
        removedEntries++;
        annChanged = true;
      }
    });
  }
  if (annChanged && typeof persistStudyAnnotationsToStorage === "function") {
    persistStudyAnnotationsToStorage();
  }

  if (typeof studyBookmarks === "object" && studyBookmarks) {
    let bmChanged = false;
    Object.keys(studyBookmarks).forEach((k) => {
      const sid = Number(k);
      if (Number.isFinite(sid) && !validIds.has(sid)) {
        delete studyBookmarks[k];
        removedEntries++;
        bmChanged = true;
      }
    });
    if (bmChanged && typeof saveStudyBookmarksToStorage === "function") {
      saveStudyBookmarksToStorage();
    }
  }

  if (typeof rehearsalPassagesByScore === "object" && rehearsalPassagesByScore) {
    let rpChanged = false;
    Object.keys(rehearsalPassagesByScore).forEach((k) => {
      const sid = Number(k);
      if (Number.isFinite(sid) && !validIds.has(sid)) {
        delete rehearsalPassagesByScore[k];
        removedEntries++;
        rpChanged = true;
      }
    });
    if (rpChanged && typeof saveRehearsalPassagesState === "function") {
      saveRehearsalPassagesState();
    }
  }

  if (typeof recentScoreTimes === "object" && recentScoreTimes) {
    let recChanged = false;
    Object.keys(recentScoreTimes).forEach((k) => {
      const sid = Number(k);
      if (Number.isFinite(sid) && !validIds.has(sid)) {
        delete recentScoreTimes[k];
        removedEntries++;
        recChanged = true;
      }
    });
    if (recChanged) {
      try {
        localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(recentScoreTimes));
      } catch (_) {}
    }
  }

  try {
    const metaMap = JSON.parse(localStorage.getItem(SCORES_META_STORAGE_KEY) || "{}");
    let metaChanged = false;
    Object.keys(metaMap).forEach((k) => {
      const sid = Number(k);
      if (Number.isFinite(sid) && !validIds.has(sid)) {
        delete metaMap[k];
        removedEntries++;
        metaChanged = true;
      }
    });
    if (metaChanged) {
      localStorage.setItem(SCORES_META_STORAGE_KEY, JSON.stringify(metaMap));
    }
  } catch (_) {}

  // 4. Limpiar referencias rotas en programas sin tocar programas válidos
  let progChanged = false;
  programsState.list.forEach((p) => {
    const before = p.scoreIds.length;
    p.scoreIds = p.scoreIds.filter((sid) => validIds.has(Number(sid)));
    if (p.scoreIds.length !== before) {
      removedEntries += before - p.scoreIds.length;
      progChanged = true;
    }
  });
  if (progChanged) {
    saveProgramsState();
    renderSetlistDrawer();
  }

  await renderStorageManagerOverview();
  await refreshSettingsStorageWidget();

  const totalCleaned = removedBlobs + removedEntries;
  setStorageManagerStatus(
    totalCleaned > 0
      ? `✓ Limpieza completada: ${totalCleaned} ${totalCleaned === 1 ? "registro huérfano eliminado" : "registros huérfanos eliminados"}.`
      : "✓ Tu biblioteca ya estaba limpia. Caché temporal renovada."
  );
}

function resetLibraryViewportScroll() {
  ["librarySlidesViewport", "mode-library"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.scrollLeft = 0;
  });
  document.querySelectorAll(".library-workspace, .library-stage, .catalog-slide").forEach((el) => {
    el.scrollLeft = 0;
  });
}

function openProgramsSlideView() {
  refreshProgramRecentSnapshot();
  renderSetlistDrawer();
  document.getElementById("librarySlidesViewport")?.classList.add("is-programs-active");
  document.body.classList.add("programs-slide-open");
  resetLibraryViewportScroll();
}

function closeProgramsSlideView() {
  document.getElementById("librarySlidesViewport")?.classList.remove("is-programs-active");
  document.body.classList.remove("programs-slide-open");
  resetLibraryViewportScroll();
}

function revealBottomNavDock() {
  document.body.classList.remove("writing-focus", "study-immersion");
  document.getElementById("dockRevealHandle")?.classList.add("hidden");
}

function exitAiModeToCatalog() {
  const allBtn = document.querySelector('.ribbon-tab[data-cls="all"]');
  selectClassification("all", "Todo", allBtn);
}

const FAVORITES_STORAGE_KEY = "atrilFavoritesV16";
const RECENTS_STORAGE_KEY = "atrilRecentsV1";
let recentScoreTimes = {};

function loadRecentsState() {
  try {
    const raw = localStorage.getItem(RECENTS_STORAGE_KEY);
    if (raw) {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === "object") recentScoreTimes = obj;
    }
  } catch (_) {}
}

function markScoreRecent(scoreId) {
  recentScoreTimes[Number(scoreId)] = Date.now();
  try {
    localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(recentScoreTimes));
  } catch (_) {}
}
loadRecentsState();
let favoriteScoreIds = new Set([1]);

function loadFavoritesState() {
  try {
    const raw = localStorage.getItem(FAVORITES_STORAGE_KEY);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) favoriteScoreIds = new Set(arr.map(Number));
    }
  } catch (_) {}
}

function saveFavoritesState() {
  try {
    localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([...favoriteScoreIds]));
  } catch (_) {}
}

function isFavoriteScore(scoreId) {
  return favoriteScoreIds.has(Number(scoreId));
}

function triggerSubtleHaptic(ms = 10) {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate(ms);
    }
  } catch (_) {}
}

function clearLibrarySearch() {
  const inp = document.getElementById("searchInput");
  if (!inp) return;
  inp.value = "";
  renderLibrary();
  inp.focus();
}

function toggleFavoriteScore(scoreId) {
  const id = Number(scoreId);
  const willAdd = !favoriteScoreIds.has(id);
  if (willAdd) favoriteScoreIds.add(id);
  else favoriteScoreIds.delete(id);
  triggerSubtleHaptic(10);
  saveFavoritesState();
  renderLibrary();
  if (willAdd) {
    const cardBtn = document.querySelector(`.folio-card[data-score-id="${id}"] .fav-heart-btn, .list-detail-row[data-score-id="${id}"] .fav-heart-btn`);
    if (cardBtn) {
      cardBtn.classList.remove("is-popping");
      void cardBtn.offsetWidth;
      cardBtn.classList.add("is-popping");
    }
  }
}

function renderLibrary() {
  renderContinueStudyingBanner();
  const container = document.getElementById("libraryCatalogContainer");
  const searchEl = document.getElementById("searchInput");
  const rawQ = (searchEl?.value || "").trim();
  const q = rawQ.toLowerCase();
  const clearBtn = document.getElementById("btnClearLibrarySearch");
  if (clearBtn) clearBtn.classList.toggle("hidden", rawQ.length === 0);

  const filtered = scores.filter((s) => {
    if (currentClassification === "favorites" && !isFavoriteScore(s.id)) return false;
    if (currentClassification === "recent" && !recentScoreTimes[s.id]) return false;
    if (currentClassification === "composer" && selectedComposerFilter !== "all") {
      if (!s.composer.toLowerCase().includes(selectedComposerFilter.toLowerCase())) return false;
    }
    if (currentClassification === "period" && selectedPeriodFilter !== "all") {
      if (s.period !== selectedPeriodFilter) return false;
    }
    if (currentClassification === "instrumentation" && selectedGroupFilter !== "all") {
      if (s.group !== selectedGroupFilter) return false;
    }
    return (
      (s.title || "").toLowerCase().includes(q) ||
      (s.clean || "").toLowerCase().includes(q) ||
      (s.composer || "").toLowerCase().includes(q) ||
      (s.period || "").toLowerCase().includes(q) ||
      (s.group || "").toLowerCase().includes(q) ||
      (s.program || "").toLowerCase().includes(q)
    );
  });

  if (currentClassification === "recent") {
    filtered.sort((a, b) => (recentScoreTimes[b.id] || 0) - (recentScoreTimes[a.id] || 0));
  }

  if (filtered.length === 0) {
    let emptyIcon = "♪";
    let emptyTitle = "Tu atril está listo";
    let emptyDesc = 'Toca el botón <strong>+</strong> abajo a la izquierda o importa un PDF para comenzar tu biblioteca.';
    let emptyAction = `<button type="button" class="empty-state-cta" onclick="triggerSinglePdfImport()">＋ Importar PDF</button>`;

    if (rawQ.length > 0) {
      emptyIcon = "⌕";
      emptyTitle = `Sin resultados para "${escapeHtmlSafe(rawQ)}"`;
      emptyDesc = "Prueba con otro título, compositor o limpia la búsqueda para ver todo tu repertorio.";
      emptyAction = `<button type="button" class="empty-state-cta" onclick="clearLibrarySearch()">Limpiar búsqueda</button>`;
    } else if (currentClassification === "favorites") {
      emptyIcon = "♥";
      emptyTitle = "Aún no tienes favoritos";
      emptyDesc = "Toca el corazón en cualquier partitura para tenerla siempre a mano aquí.";
      emptyAction = `<button type="button" class="empty-state-cta" onclick="selectClassification('all', 'Todo', document.querySelector('.ribbon-tab[data-cls=all]'))">Ver toda la biblioteca</button>`;
    } else if (currentClassification === "recent") {
      emptyIcon = "◷";
      emptyTitle = "Sin obras recientes";
      emptyDesc = "Las partituras que abras para estudiar aparecerán aquí automáticamente.";
      emptyAction = `<button type="button" class="empty-state-cta" onclick="selectClassification('all', 'Todo', document.querySelector('.ribbon-tab[data-cls=all]'))">Explorar biblioteca</button>`;
    } else if (
      scores.length > 0 &&
      (currentClassification !== "all" ||
        selectedComposerFilter !== "all" ||
        selectedPeriodFilter !== "all" ||
        selectedGroupFilter !== "all")
    ) {
      emptyIcon = "⌕";
      emptyTitle = "Sin coincidencias para este filtro";
      emptyDesc = "No hay partituras que coincidan con el filtro seleccionado.";
      emptyAction = `<button type="button" class="empty-state-cta" onclick="selectClassification('all', 'Todo', document.querySelector('.ribbon-tab[data-cls=all]'))">Ver toda la biblioteca</button>`;
    }

    container.innerHTML = `
      <div class="empty-pilot-box cadenza-empty-editorial">
        <div class="empty-editorial-icon" aria-hidden="true">${emptyIcon}</div>
        <h4>${emptyTitle}</h4>
        <p>${emptyDesc}</p>
        ${emptyAction}
      </div>
    `;
    return;
  }

  const groups = {};
  filtered.forEach((s) => {
    let key = "Catálogo General";
    if (currentClassification === "composer") key = s.composer;
    else if (currentClassification === "period") key = `Periodo ${s.period}`;
    else if (currentClassification === "instrumentation") key = `Dotación: ${s.group}`;
    else if (currentClassification === "programs") key = `Programa: ${s.program}`;
    else if (currentClassification === "favorites") key = "Obras Favoritas";
    else if (currentClassification === "recent") key = "Abiertas recientemente";

    if (!groups[key]) groups[key] = [];
    groups[key].push(s);
  });

  const groupKeys = Object.keys(groups);
  const showGroupHeaders = currentClassification !== "all";

  let html = "";
  groupKeys.forEach((gName) => {
    const groupItems = groups[gName];
    if (showGroupHeaders) {
      html += `
        <div class="lib-group-header">
          <h4>${escapeHtmlSafe(gName)}</h4>
          <span class="lib-group-count">${groupItems.length} ${groupItems.length === 1 ? "obra" : "obras"}</span>
        </div>
      `;
    }

    if (libraryViewMode === "folio") {
      html += `<div class="folio-grid">${groupItems.map(buildFolioCardHtml).join("")}</div>`;
    } else {
      html += `<div class="editorial-list-table">${groupItems.map(buildListRowHtml).join("")}</div>`;
    }
  });

  container.innerHTML = html;
}

function buildMonochromeBachHeadSvg() {
  return build8BitBachSvg(false);
}

function formatCleanScoreTitle(rawTitle) {
  let t = String(rawTitle || "").trim();
  if (!t) return "Sin título";
  t = t
    .replace(/^\s*[\(\[]\s*(partition|partitura|score|pdf)\s*[\)\]]\s*[-–—:]?\s*/i, "")
    .replace(/\.pdf\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return t || String(rawTitle || "").trim();
}

function buildFolioCardHtml(s) {
  const cleanTitle = escapeHtmlSafe(formatCleanScoreTitle(s.clean || s.title));
  const safeComposer = escapeHtmlSafe(s.composer || "");
  const safeTuning = escapeHtmlSafe(s.tuning || "");
  const safeSubtitle = escapeHtmlSafe(s.subtitle || "");
  const safeStatus = escapeHtmlSafe(s.studyStatus || "");
  const previewInner = s.thumbDataUrl
    ? `<img src="${s.thumbDataUrl}" alt="Portada PDF" class="real-pdf-thumb-img" />`
    : `
        <div class="folio-preview-head">
          <strong>${cleanTitle}</strong>
          <small>${safeComposer}</small>
        </div>
        <div class="mini-staves">
          <div class="mini-staff-bar"></div>
          <div class="mini-staff-bar"></div>
          <div class="mini-staff-bar"></div>
        </div>
        <div class="folio-preview-foot">
          <span>${safeTuning}</span>
        </div>
      `;

  const showSub = s.subtitle && !s.isRealPdf && !s.subtitle.startsWith("Archivo PDF de tu Tablet");
  const dotsSvg = `<svg viewBox="0 0 24 24" class="v-ico"><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/></svg>`;

  const isSelected = multiSelectMode && selectedScoreIds.has(s.id);
  const chkHtml = multiSelectMode
    ? `<span class="multi-select-chk ${isSelected ? "checked" : ""}">${isSelected ? '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>' : ""}</span>`
    : "";
  const cornerBadge =
    s.raw && !s.isRealPdf
      ? `<span class="folio-corner-badge raw-badge">PDF</span>`
      : s.studyStatus
        ? `<span class="folio-corner-badge study-status-badge" data-status="${safeStatus}">${safeStatus}</span>`
        : "";

  return `
    <article class="folio-card ${isSelected ? "is-selected" : ""}"
             onclick="handleScoreCardClick(${s.id})"
             onpointerdown="onScoreCardPointerDown(event, ${s.id})"
             onpointerup="cancelScoreLongPress()"
             onpointercancel="cancelScoreLongPress()"
             onpointerleave="cancelScoreLongPress()">
      ${chkHtml}
      <div class="folio-preview-sheet ${s.thumbDataUrl ? "has-real-thumb" : ""}">
        ${cornerBadge}
        ${previewInner}
      </div>

      <div class="folio-card-body">
        <div class="folio-card-title">
          <span>${cleanTitle}</span>
        </div>
        <span class="folio-card-sub">${safeComposer}</span>
        ${showSub ? `<span class="folio-card-detail">${safeSubtitle}</span>` : ""}
      </div>

      <div class="folio-card-foot" onclick="event.stopPropagation()">
        <div class="folio-quick-btns">
          <button class="mini-action-btn no-box-btn fav-card-btn ${isFavoriteScore(s.id) ? "is-fav" : ""}" onclick="toggleFavoriteScore(${s.id})" title="Marcar como favorita" aria-label="Favorito"><svg viewBox="0 0 24 24" class="heart-ico"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></button>
          <button class="mini-action-btn no-box-btn work-more-btn" onclick="openWorkActionsMenu(event, ${s.id})" title="Más opciones" aria-label="Más opciones">${dotsSvg}</button>
        </div>
      </div>
    </article>
  `;
}

function buildListRowHtml(s) {
  const cleanTitle = escapeHtmlSafe(formatCleanScoreTitle(s.clean || s.title));
  const safeComposer = escapeHtmlSafe(s.composer || "");
  const safeSubtitle = escapeHtmlSafe(s.subtitle || "");
  const safeStatus = escapeHtmlSafe(s.studyStatus || "");
  const safePeriod = escapeHtmlSafe(s.period || "");
  const safeGroup = escapeHtmlSafe(s.group || "");
  const safePages = escapeHtmlSafe(s.pages || "");
  const showSub = s.subtitle && !s.isRealPdf && !s.subtitle.startsWith("Archivo PDF de tu Tablet");
  const dotsSvg = `<svg viewBox="0 0 24 24" class="v-ico"><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none"/></svg>`;

  const isSelected = multiSelectMode && selectedScoreIds.has(s.id);
  const chkHtml = multiSelectMode
    ? `<span class="multi-select-chk ${isSelected ? "checked" : ""}">${isSelected ? '<svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg>' : ""}</span>`
    : "";
  const statusBadge = s.studyStatus
    ? `<span class="study-status-badge" data-status="${safeStatus}">${safeStatus}</span>`
    : "";

  return `
    <div class="list-detail-row ${isSelected ? "is-selected" : ""}"
         onclick="handleScoreCardClick(${s.id})"
         onpointerdown="onScoreCardPointerDown(event, ${s.id})"
         onpointerup="cancelScoreLongPress()"
         onpointercancel="cancelScoreLongPress()"
         onpointerleave="cancelScoreLongPress()">
      ${chkHtml}
      <div class="list-col-main">
        <div class="list-title-line">
          <strong class="list-work-title">${cleanTitle}</strong>
          ${statusBadge}
          ${s.raw && !s.isRealPdf ? `<span class="raw-badge">PDF</span>` : ""}
        </div>
        <span class="list-work-subtitle">${safeComposer}${showSub ? ` — <em>${safeSubtitle}</em>` : ""}</span>
      </div>

      <div class="list-col-meta">
        <span class="list-meta-pill">${safePeriod}</span>
        <span class="list-meta-pill">${safeGroup}</span>
        <span class="list-meta-pages">${safePages}</span>
      </div>

      <div class="list-col-actions" onclick="event.stopPropagation()">
        <button class="mini-action-btn no-box-btn fav-card-btn ${isFavoriteScore(s.id) ? "is-fav" : ""}" onclick="toggleFavoriteScore(${s.id})" title="Marcar como favorita" aria-label="Favorito"><svg viewBox="0 0 24 24" class="heart-ico"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg></button>
        <button class="mini-action-btn no-box-btn work-more-btn" onclick="openWorkActionsMenu(event, ${s.id})" title="Más opciones" aria-label="Más opciones">${dotsSvg}</button>
      </div>
    </div>
  `;
}

let activeWorkMenuScoreId = null;

let lastMobilePdfOpenTs = 0;

function triggerOpenPdfEditorFromMenu(e, id) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  const now = Date.now();
  if (now - lastMobilePdfOpenTs < 350) return;
  lastMobilePdfOpenTs = now;
  closeWorkActionsMenu();
  openPdfModalById(id);
}

function renderWorkActionsMenuItems(menu, id) {
  const aiHead = buildMonochromeBachHeadSvg();
  const addSvg = `<svg viewBox="0 0 24 24" class="v-ico"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
  const cutSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="5.5" cy="6.5" r="2.5"/><circle cx="5.5" cy="17.5" r="2.5"/><path d="M7.6 7.8 21 18.8"/><path d="M7.6 16.2 21 5.2"/><circle cx="12.4" cy="12" r="0.7" fill="currentColor" stroke="none"/></svg>`;
  const shareSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`;
  const trashSvg = `<svg viewBox="0 0 24 24" class="v-ico"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;

  menu.classList.remove("is-prog-mode");
  menu.innerHTML = `
    <button type="button" class="wa-menu-item bach-card-btn" onclick="closeWorkActionsMenu(); openAiForWork(${id})">
      ${aiHead}
      <span>SebastIAn</span>
    </button>
    <button type="button" class="wa-menu-item add-prog-btn" onclick="openProgFromWorkMenu(event, ${id})">
      ${addSvg}
      <span>Programa</span>
    </button>
    <button type="button" class="wa-menu-item wa-edit-pdf-btn" onpointerup="triggerOpenPdfEditorFromMenu(event, ${id})" onclick="triggerOpenPdfEditorFromMenu(event, ${id})">
      ${cutSvg}
      <span>Editar PDF</span>
    </button>
    <button type="button" class="wa-menu-item wa-share-pdf-btn" onclick="openSharePdfFromWorkMenu(event, ${id})">
      ${shareSvg}
      <span>Compartir</span>
    </button>
    <button type="button" class="wa-menu-item wa-danger" onclick="closeWorkActionsMenu(); deleteScoreFromLibrary(${id})">
      ${trashSvg}
      <span>Eliminar</span>
    </button>
  `;
}

// ==========================================================================
// COMPARTIR / EXPORTAR PDF REAL CON ANOTACIONES ESTAMPADAS
// ==========================================================================
let sharePdfTargetScoreId = null;
let sharePdfBusy = false;

function syncShareAnnotationsCheckboxes(checked) {
  const val = Boolean(checked);
  const c1 = document.getElementById("pdfShareIncludeAnnCheck");
  const c2 = document.getElementById("pdfShareUserIncludeAnnCheck");
  if (c1 && !c1.disabled) c1.checked = val;
  if (c2 && !c2.disabled) c2.checked = val;
}

function openSharePdfFromWorkMenu(e, scoreId) {
  if (e) e.stopPropagation();
  const menuEl = document.getElementById("workActionsMenu");
  const rect = menuEl ? menuEl.getBoundingClientRect() : null;
  closeWorkActionsMenu();
  openSharePdfPopover(null, scoreId, rect, "replace");
}

function closeSharePdfPopover() {
  const pop = document.getElementById("pdfSharePopover");
  if (pop) pop.classList.add("hidden");
  sharePdfTargetScoreId = null;
}

function openSharePdfPopover(e, scoreIdOverride = null, anchorRect = null, anchorMode = "below") {
  if (e) e.stopPropagation();
  const pop = document.getElementById("pdfSharePopover");
  if (!pop) return;

  const target =
    scoreIdOverride != null
      ? scores.find((s) => Number(s.id) === Number(scoreIdOverride))
      : typeof activeScore !== "undefined"
      ? activeScore
      : null;

  if (!target) return;

  // Toggle si se pulsa de nuevo el mismo botón
  if (!pop.classList.contains("hidden") && Number(sharePdfTargetScoreId) === Number(target.id)) {
    closeSharePdfPopover();
    return;
  }

  if (!target.isRealPdf) {
    showPilotBanner("Esta obra es una demostración interactiva. Importa un PDF real para compartirlo o exportarlo.");
    return;
  }

  sharePdfTargetScoreId = Number(target.id);
  document.getElementById("pdfShareMainView")?.classList.remove("hidden");
  document.getElementById("pdfShareUserView")?.classList.add("hidden");
  const titleEl = document.getElementById("pdfShareTitle");
  const annWrap = document.getElementById("pdfShareAnnToggleWrap");
  const annCheck = document.getElementById("pdfShareIncludeAnnCheck");
  const annLabel = document.getElementById("pdfShareAnnToggleLabel");
  const userAnnWrap = document.getElementById("pdfShareUserAnnToggleWrap");
  const userAnnCheck = document.getElementById("pdfShareUserIncludeAnnCheck");
  const userAnnLabel = document.getElementById("pdfShareUserAnnToggleLabel");
  const statusEl = document.getElementById("pdfShareStatusText");

  const hasAnn = scoreHasStudyAnnotations(target.id);
  if (titleEl) titleEl.textContent = target.clean || target.title || "Partitura";
  [
    [annWrap, annCheck, annLabel],
    [userAnnWrap, userAnnCheck, userAnnLabel]
  ].forEach(([wrap, chk, lbl]) => {
    if (wrap) {
      wrap.classList.remove("hidden");
      wrap.classList.toggle("is-disabled", !hasAnn);
    }
    if (chk) {
      chk.disabled = !hasAnn;
      chk.checked = hasAnn;
    }
    if (lbl) {
      lbl.textContent = hasAnn ? "Incluir anotaciones" : "Sin anotaciones en esta obra";
    }
  });
  if (statusEl) {
    statusEl.textContent = "";
    statusEl.classList.add("hidden");
  }

  pop.classList.remove("hidden");

  const refRect = anchorRect || (e && e.currentTarget ? e.currentTarget.getBoundingClientRect() : null);
  const popW = Math.min(256, window.innerWidth - 24);
  const popH = Math.max(180, pop.offsetHeight || 220);
  if (refRect) {
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, refRect.left));
    let top = anchorMode === "replace" ? refRect.top : refRect.bottom + 8;
    if (top + popH > window.innerHeight - 16) {
      top =
        anchorMode === "replace"
          ? Math.max(12, window.innerHeight - popH - 16)
          : Math.max(12, refRect.top - popH - 8);
    }
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  } else {
    pop.style.left = `${Math.max(12, Math.round((window.innerWidth - popW) / 2))}px`;
    pop.style.top = `${Math.max(64, Math.round((window.innerHeight - popH) / 2))}px`;
  }
  if (typeof scheduleShareFirstTimeTourIfNeeded === "function") {
    scheduleShareFirstTimeTourIfNeeded();
  }
}

function dataUrlToUint8Array(dataUrl) {
  const base64 = String(dataUrl || "").split(",")[1] || "";
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function renderAnnotationsOverlayPngBytes(strokes, molds, pdfPageW, pdfPageH) {
  const hasStrokes = Array.isArray(strokes) && strokes.length > 0;
  const hasMolds = Array.isArray(molds) && molds.length > 0;
  if (!hasStrokes && !hasMolds) return null;

  // El canvas de exportación representa exactamente la hoja PDF sin márgenes vacíos
  const aspect = pdfPageW > 0 && pdfPageH > 0 ? pdfPageW / pdfPageH : 0.707;
  const refH = 1000;
  const refW = Math.max(320, Math.round(refH * aspect));
  const targetRect = { x: 0, y: 0, w: refW, h: refH };

  const scale = 2;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(refW * scale));
  canvas.height = Math.max(1, Math.round(refH * scale));
  const ctx = canvas.getContext("2d");
  ctx.setTransform(scale, 0, 0, scale, 0, 0);

  // 1. Dibujar trazos proyectados al rectángulo exacto de la página PDF
  if (hasStrokes && typeof renderStrokeToCtx === "function") {
    for (let i = 0; i < strokes.length; i++) {
      const scaled = getScaledStrokeForViewport(strokes[i], targetRect);
      renderStrokeToCtx(ctx, scaled);
    }
  }

  // 2. Dibujar sellos y textos editoriales proyectados al rectángulo exacto de la página PDF
  if (hasMolds) {
    const chosenFont = typeof getSelectedSmartTextFont === "function" ? getSelectedSmartTextFont() : null;
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const rawItem of molds) {
      if (!rawItem || !rawItem.text) continue;
      const item = getScaledMoldForViewport(rawItem, targetRect);
      const fSize = Number(item.fontSize) || 17.5;
      const fStyle = item.fontStyle || (chosenFont && chosenFont.fontStyle) || "normal";
      const fWeight = item.fontWeight || (chosenFont && chosenFont.fontWeight) || (item.isStamp ? "700" : "500");
      const fFamily = item.fontFamily || (chosenFont && chosenFont.fontFamily) || "Georgia, serif";
      ctx.font = `${fStyle} ${fWeight} ${fSize}px ${fFamily}`;
      ctx.fillStyle = item.color || (typeof inkColor !== "undefined" ? inkColor : "#1b1c1f");
      ctx.fillText(String(item.text), Number(item.x) || 0, Number(item.y) || 0);
    }
    ctx.restore();
  }

  const dataUrl = canvas.toDataURL("image/png");
  canvas.width = 0;
  canvas.height = 0;
  return dataUrlToUint8Array(dataUrl);
}

async function buildExportPdfBytesForScore(score, { includeAnnotations = true } = {}) {
  const baseBytes = score.pdfBytes || (await loadRealPdfBytesFromDb(score.id));
  if (!baseBytes) {
    throw new Error("No se encontró el archivo PDF guardado en este dispositivo.");
  }

  if (!includeAnnotations || !window.PDFLib || !scoreHasStudyAnnotations(score.id)) {
    return baseBytes.slice(0);
  }

  const pdfDoc = await loadPdfLibDocSafe(baseBytes.slice(0));
  if (!pdfDoc) return baseBytes.slice(0);
  const pages = pdfDoc.getPages();
  let stampedAny = false;

  for (let i = 0; i < pages.length; i++) {
    const pNum = i + 1;
    const key = `${score.id}:${pNum}`;
    const strokes = (typeof studyPageStrokes === "object" && studyPageStrokes && studyPageStrokes[key]) || [];
    const molds = (typeof studyPageMoldItems === "object" && studyPageMoldItems && studyPageMoldItems[key]) || [];
    if (strokes.length === 0 && molds.length === 0) continue;

    const page = pages[i];
    const box = (typeof page.getCropBox === "function" && page.getCropBox()) || page.getMediaBox();
    const rot = (((page.getRotation && page.getRotation().angle) || 0) % 360 + 360) % 360;
    const isSwap = rot === 90 || rot === 270;
    const visW = isSwap ? box.height : box.width;
    const visH = isSwap ? box.width : box.height;

    const pngBytes = renderAnnotationsOverlayPngBytes(strokes, molds, visW, visH);
    if (!pngBytes) continue;

    const pngImage = await pdfDoc.embedPng(pngBytes);
    let drawOpts = { x: box.x, y: box.y, width: visW, height: visH };
    if (rot === 90) {
      drawOpts = { x: box.x + box.width, y: box.y, width: visW, height: visH, rotate: window.PDFLib.degrees(90) };
    } else if (rot === 180) {
      drawOpts = { x: box.x + box.width, y: box.y + box.height, width: visW, height: visH, rotate: window.PDFLib.degrees(180) };
    } else if (rot === 270) {
      drawOpts = { x: box.x, y: box.y + box.height, width: visW, height: visH, rotate: window.PDFLib.degrees(270) };
    }
    page.drawImage(pngImage, drawOpts);
    stampedAny = true;
  }

  return stampedAny ? await pdfDoc.save() : baseBytes.slice(0);
}

function triggerPdfBlobDownload(uint8, filename) {
  const blob = new Blob([uint8], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function executeShareOrDownloadPdf(mode = "share") {
  if (sharePdfBusy || sharePdfTargetScoreId == null) return;
  const target = scores.find((s) => Number(s.id) === Number(sharePdfTargetScoreId));
  if (!target) {
    closeSharePdfPopover();
    return;
  }

  const includeAnnotations = Boolean(document.getElementById("pdfShareIncludeAnnCheck")?.checked);
  const hasAnn = scoreHasStudyAnnotations(target.id);
  const willStamp = includeAnnotations && hasAnn;

  const shareBtn = document.getElementById("btnPdfShareNative");
  const dlBtn = document.getElementById("btnPdfShareDownload");
  const statusEl = document.getElementById("pdfShareStatusText");

  sharePdfBusy = true;
  if (shareBtn) shareBtn.disabled = true;
  if (dlBtn) dlBtn.disabled = true;
  if (statusEl) {
    statusEl.textContent = willStamp ? "Preparando PDF con anotaciones..." : "Preparando PDF...";
    statusEl.classList.remove("hidden");
  }

  try {
    const outBytes = await buildExportPdfBytesForScore(target, { includeAnnotations: willStamp });
    const rawBase = String(target.clean || target.title || "Partitura")
      .replace(/[\\/:*?"<>|]+/g, " ")
      .replace(/\s{2,}/g, " ")
      .trim();
    const filename = `${rawBase || "Partitura"}${willStamp ? " (anotado)" : ""}.pdf`;

    if (mode === "share" && typeof navigator.share === "function") {
      const pdfFile = new File([outBytes], filename, { type: "application/pdf" });
      if (typeof navigator.canShare === "function" && navigator.canShare({ files: [pdfFile] })) {
        try {
          await navigator.share({
            files: [pdfFile],
            title: target.clean || target.title || "Partitura Cadenza"
          });
          closeSharePdfPopover();
          return;
        } catch (shareErr) {
          if (shareErr && shareErr.name === "AbortError") {
            closeSharePdfPopover();
            return;
          }
          // Si el share nativo falla, caer a descarga directa
        }
      }
    }

    triggerPdfBlobDownload(outBytes, filename);
    closeSharePdfPopover();
    showPilotBanner(
      willStamp ? `✓ PDF guardado con anotaciones (${filename}).` : `✓ PDF guardado (${filename}).`,
      { duration: 4500 }
    );
  } catch (err) {
    console.warn("Error exportando/compartiendo PDF:", err);
    if (statusEl) {
      statusEl.textContent = err?.message || "No se pudo generar el PDF.";
      statusEl.classList.remove("hidden");
    }
  } finally {
    sharePdfBusy = false;
    if (shareBtn) shareBtn.disabled = false;
    if (dlBtn) dlBtn.disabled = false;
  }
}

window.getSharePdfTargetScore = function () {
  if (sharePdfTargetScoreId == null) return null;
  return scores.find((s) => Number(s.id) === Number(sharePdfTargetScoreId)) || null;
};

document.addEventListener("click", (e) => {
  const pop = document.getElementById("pdfSharePopover");
  if (!pop || pop.classList.contains("hidden")) return;
  if (pop.contains(e.target) || e.target.closest("#btnStudySharePdf")) return;
  closeSharePdfPopover();
});

function returnToWorkActionsMenu(e) {
  if (e) e.stopPropagation();
  const menu = document.getElementById("workActionsMenu");
  if (!menu || activeWorkMenuScoreId == null) return;
  renderWorkActionsMenuItems(menu, activeWorkMenuScoreId);
}

function openWorkActionsMenu(e, scoreId) {
  if (e) e.stopPropagation();
  const menu = document.getElementById("workActionsMenu");
  if (!menu) return;
  const id = Number(scoreId);
  activeWorkMenuScoreId = id;
  renderWorkActionsMenuItems(menu, id);

  const cardEl = e?.currentTarget?.closest(".folio-card");
  const mw = cardEl ? Math.max(165, Math.round(cardEl.getBoundingClientRect().width)) : 220;
  menu.style.width = `${mw}px`;

  menu.classList.remove("hidden");
  if (e && e.currentTarget) {
    const rect = e.currentTarget.getBoundingClientRect();
    const menuH = Math.max(176, menu.offsetHeight || 176);
    const bottomSafeEdge = window.innerHeight - 76; // Evita quedar encima del cintillo inferior en celular
    const rawLeft = cardEl ? cardEl.getBoundingClientRect().left : rect.right - mw;
    const left = Math.max(12, Math.min(window.innerWidth - mw - 12, rawLeft));
    let top = rect.bottom + 6;
    if (top + menuH > bottomSafeEdge) {
      top = Math.max(12, rect.top - menuH - 6);
    }
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }
}

let modeTipTimer = null;

function startModeLongPress(btn) {
  endModeLongPress();
  modeTipTimer = setTimeout(() => {
    const tip = document.getElementById("modeLongPressTip");
    if (!tip || !btn) return;
    tip.textContent = btn.dataset.label || "";
    tip.classList.remove("hidden");
    const dockRect = document.getElementById("bottomNavDock")?.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    if (dockRect) {
      tip.style.left = `${btnRect.left - dockRect.left + btnRect.width / 2}px`;
    }
  }, 380);
}

function endModeLongPress() {
  if (modeTipTimer) {
    clearTimeout(modeTipTimer);
    modeTipTimer = null;
  }
  document.getElementById("modeLongPressTip")?.classList.add("hidden");
}

function closeWorkActionsMenu() {
  const menu = document.getElementById("workActionsMenu");
  if (!menu) return;
  menu.classList.add("hidden");
  menu.classList.remove("is-prog-mode");
}

function openProgFromWorkMenu(e, scoreId) {
  if (e) e.stopPropagation();
  const menu = document.getElementById("workActionsMenu");
  if (!menu) return;
  pqTargetScoreIds = [Number(scoreId)];
  pqSelectedProgId = null;
  menu.classList.add("is-prog-mode");
  renderProgQuickListView(menu, true);
}

// ==========================================================================
// BACHGPT EDITORIAL — ASISTENTE MUSICAL DE CONSERVATORIO (BLOQUE 3)
// 4 Modos: General | Obra en Atril | Coach de Estudio | Fuentes PDF
// + Voz neuronal vía Supabase Edge Function + Guía visual de primera vez
// ==========================================================================
let bachContextMode = "general"; // 'general' | 'work' | 'coach' | 'notebook'
let bachSelectedWorkId = 1;
let bachVoiceEnabled = false;
let bachTtsVoice = "ash"; // 'ash' | 'onyx' | 'coral' | 'sage'
let bachTtsRate = 1.0; // 0.85 | 1.0 | 1.25 | 1.5
const BACH_ALLOWED_TTS_RATES = [0.85, 1.0, 1.25, 1.5];
let bachResponseStyle = "concise"; // 'concise' | 'deep'
let bachSideDocked = false;
let bachSpeechRecognition = null;
let isBachListeningMic = false;
let bachMouthAnimTimer = null;
let currentBachHtmlAudio = null;
let currentBachAudioUrl = null;
let bachTtsFetchAbortController = null;
let bachChatAbortController = null;
let bachUnreadBgReply = null;
let bachActiveLoadingEl = null;
const bachTtsAudioCache = new Map();
const BACH_TTS_VOICE_META = {
  ash: { label: "Ash · Maestro" },
  onyx: { label: "Onyx · Clásico" },
  coral: { label: "Coral · Cálida" },
  sage: { label: "Sage · Serena" }
};
let bachSpokenMessagesHistory = [];
let bachLastCloudStatus = null;
let bachThreadMessages = {
  general: [],
  coach: [],
  notebook: []
};
let bachRenderedKey = "";

const BACH_PREFS_STORAGE_KEY = "cadenza_bach_prefs_v1";
const BACH_COACH_STORAGE_KEY = "cadenza_bach_coach_v1";
const BACH_COACH_TRACKER_KEY = "cadenza_bach_coach_tracker_v1";
const BACH_THREADS_STORAGE_KEY = "cadenza_bach_threads_v1";
const BACH_ARCHIVE_STORAGE_KEY = "cadenza_bach_archive_v1";
let bachArchivedConversations = [];

function loadBachArchiveFromStorage() {
  try {
    const raw = localStorage.getItem(BACH_ARCHIVE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) bachArchivedConversations = parsed.slice(0, 30);
  } catch (_) {}
}

function saveBachArchiveToStorage() {
  try {
    const trimmed = (bachArchivedConversations || []).slice(0, 25).map((item) => ({
      id: item.id,
      title: String(item.title || "Conversación").slice(0, 72),
      mode: item.mode || "general",
      workId: item.workId || null,
      updatedAt: item.updatedAt || new Date().toISOString(),
      messages: Array.isArray(item.messages) ? item.messages.slice(-16) : []
    }));
    bachArchivedConversations = trimmed;
    localStorage.setItem(BACH_ARCHIVE_STORAGE_KEY, JSON.stringify(trimmed));
  } catch (_) {}
  scheduleBachCloudSync();
}

function archiveThreadIfNonEmpty(threadKey, mode, workId = null) {
  const arr = bachThreadMessages[threadKey];
  if (!Array.isArray(arr) || arr.length === 0) return;
  const firstUser = arr.find((m) => m.role === "user")?.content || "";
  let title = firstUser.replace(/\s+/g, " ").trim().slice(0, 56);
  if (!title) {
    if (mode === "work") {
      const w = scores.find((s) => s.id === Number(workId));
      title = w ? `Obra: ${w.clean || w.title}` : "Consulta de obra";
    } else if (mode === "coach") title = "Sesión de Coach";
    else if (mode === "notebook") title = "Estudio de Fuentes PDF";
    else title = "Conversación general";
  }
  const entry = {
    id: `arch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    mode,
    workId: mode === "work" ? Number(workId) || null : null,
    updatedAt: new Date().toISOString(),
    messages: arr.slice(-16).map((m) => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: String(m.content || "").slice(0, 2600),
      html: m.html ? String(m.html).slice(0, 4400) : undefined
    }))
  };
  bachArchivedConversations.unshift(entry);
  saveBachArchiveToStorage();
}

function closeBachHistoryPopover() {
  document.getElementById("bachHistoryPopover")?.classList.add("hidden");
  document.getElementById("btnBachHistory")?.classList.remove("active");
}

function toggleBachHistoryPopover(e) {
  if (e) e.stopPropagation();
  closeBachToolsMenu();
  const pop = document.getElementById("bachHistoryPopover");
  const btn = document.getElementById("btnBachHistory");
  if (!pop) return;
  if (!pop.classList.contains("hidden")) {
    closeBachHistoryPopover();
    return;
  }

  const modeLabels = { general: "General", work: "Obra", coach: "Coach", notebook: "Fuentes" };
  if (!bachArchivedConversations.length) {
    pop.innerHTML = `<div class="bach-history-head"><span>Historial</span></div><div class="bach-history-empty">Aún no hay conversaciones archivadas. Al tocar <strong>＋</strong> para iniciar una nueva, la actual se guarda aquí automáticamente.</div>`;
  } else {
    const rows = bachArchivedConversations
      .map((item) => {
        const dt = item.updatedAt
          ? new Date(item.updatedAt).toLocaleDateString("es-MX", { day: "numeric", month: "short" })
          : "";
        const mLbl = modeLabels[item.mode] || "General";
        return `
          <div class="bach-history-row">
            <button type="button" class="bach-history-open" onclick="restoreArchivedBachConversation('${item.id}')">
              <span class="bach-history-title">${escapeBachHtml(item.title)}</span>
              <span class="bach-history-meta">${mLbl}${dt ? ` · ${dt}` : ""}</span>
            </button>
            <button type="button" class="bach-history-del" onclick="deleteArchivedBachConversation('${item.id}', event)" title="Eliminar" aria-label="Eliminar conversación">✕</button>
          </div>
        `;
      })
      .join("");
    pop.innerHTML = `<div class="bach-history-head"><span>Historial (${bachArchivedConversations.length})</span></div><div class="bach-history-list">${rows}</div>`;
  }

  pop.classList.remove("hidden");
  if (btn) btn.classList.add("active");
}

function restoreArchivedBachConversation(archiveId) {
  const idx = bachArchivedConversations.findIndex((c) => c.id === archiveId);
  if (idx < 0) return;
  const chosen = bachArchivedConversations[idx];

  // Archivar la conversación actual si tenía mensajes para no perderla
  const curKey = getCurrentBachThreadKey();
  archiveThreadIfNonEmpty(curKey, bachContextMode, bachSelectedWorkId);

  // Quitar la restaurada del archivo (ahora vuelve a ser la activa)
  bachArchivedConversations = bachArchivedConversations.filter((c) => c.id !== archiveId);
  saveBachArchiveToStorage();

  const targetKey = chosen.mode === "work" && chosen.workId ? `work:${chosen.workId}` : chosen.mode || "general";
  bachThreadMessages[targetKey] = Array.isArray(chosen.messages) ? [...chosen.messages] : [];
  bachRenderedKey = "";
  saveBachThreadsToStorage();
  closeBachHistoryPopover();

  if (chosen.mode === "work" && chosen.workId) openBachGptSpecificWorkMode(chosen.workId);
  else if (chosen.mode === "coach") openBachGptCoachMode();
  else if (chosen.mode === "notebook") openBachGptNotebookMode();
  else openBachGptGeneralMode(false);
}

function deleteArchivedBachConversation(archiveId, e) {
  if (e) e.stopPropagation();
  bachArchivedConversations = bachArchivedConversations.filter((c) => c.id !== archiveId);
  saveBachArchiveToStorage();
  toggleBachHistoryPopover();
  toggleBachHistoryPopover();
}
let bachCoachTracker = { byDate: {} };
let coachTimerInterval = null;
let coachTimerBlockIdx = null;
let coachTimerRemainingSec = 0;

function getTodayIsoLocal() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function buildDefaultCoachBlocksForMinutes(totalMins) {
  const total = Math.max(15, Number(totalMins) || 45);
  const b1 = Math.max(5, Math.round(total * 0.2));
  const b2 = Math.max(8, Math.round(total * 0.5));
  const b3 = Math.max(5, total - b1 - b2);
  return [
    { id: "warmup", label: "Calentamiento consciente", minutes: b1 },
    { id: "passages", label: "Trabajo lento y pasajes", minutes: b2 },
    { id: "runthrough", label: "Pasada musical y fraseo", minutes: b3 }
  ];
}

function loadBachCoachTracker() {
  try {
    const raw = localStorage.getItem(BACH_COACH_TRACKER_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed.byDate === "object") {
        bachCoachTracker = parsed;
      }
    }
  } catch (_) {}
}

function saveBachCoachTracker() {
  try {
    // Conservar los últimos 60 días de historial
    const keys = Object.keys(bachCoachTracker.byDate || {}).sort();
    if (keys.length > 60) {
      keys.slice(0, keys.length - 60).forEach((k) => delete bachCoachTracker.byDate[k]);
    }
    localStorage.setItem(BACH_COACH_TRACKER_KEY, JSON.stringify(bachCoachTracker));
  } catch (_) {}
  scheduleBachCloudSync();
}

function getTodayCoachEntry() {
  const today = getTodayIsoLocal();
  if (!bachCoachTracker.byDate) bachCoachTracker.byDate = {};
  if (!bachCoachTracker.byDate[today]) {
    bachCoachTracker.byDate[today] = { minutes: 0, doneIds: [] };
  }
  return bachCoachTracker.byDate[today];
}

function computeCoachStreakDays() {
  const byDate = bachCoachTracker.byDate || {};
  let streak = 0;
  const cursor = new Date();
  for (let i = 0; i < 60; i++) {
    const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
    const entry = byDate[iso];
    if (entry && Number(entry.minutes) > 0) {
      streak++;
    } else if (i > 0) {
      break;
    }
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

function computeCoachWeeklyMinutes() {
  const byDate = bachCoachTracker.byDate || {};
  let total = 0;
  const cursor = new Date();
  for (let i = 0; i < 7; i++) {
    const iso = `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}-${String(cursor.getDate()).padStart(2, "0")}`;
    total += Number(byDate[iso]?.minutes || 0);
    cursor.setDate(cursor.getDate() - 1);
  }
  return total;
}

function formatTimerMMSS(sec) {
  const s = Math.max(0, Math.floor(sec));
  const mm = String(Math.floor(s / 60)).padStart(2, "0");
  const ss = String(s % 60).padStart(2, "0");
  return `${mm}:${ss}`;
}

function stopActiveCoachTimer() {
  if (coachTimerInterval) {
    clearInterval(coachTimerInterval);
    coachTimerInterval = null;
  }
  coachTimerBlockIdx = null;
  coachTimerRemainingSec = 0;
}

function renderBachCoachTrackerUi() {
  const targetMins = Number(bachCoachConfig.dailyMinutes) || 45;
  const blocks = buildDefaultCoachBlocksForMinutes(targetMins);
  const entry = getTodayCoachEntry();
  const doneSet = new Set(Array.isArray(entry.doneIds) ? entry.doneIds : []);

  // Recalcular minutos completados hoy según bloques palomeados
  const doneMins = blocks.reduce((acc, b) => (doneSet.has(b.id) ? acc + b.minutes : acc), 0);
  entry.minutes = doneMins;

  const pct = Math.min(100, Math.round((doneMins / Math.max(1, targetMins)) * 100));
  const streak = computeCoachStreakDays();
  const weekMins = computeCoachWeeklyMinutes();

  const kpiToday = document.getElementById("coachKpiToday");
  const kpiStreak = document.getElementById("coachKpiStreak");
  const kpiWeek = document.getElementById("coachKpiWeek");
  const fill = document.getElementById("coachProgressFill");
  const listEl = document.getElementById("bachCoachBlocksList");

  if (kpiToday) kpiToday.textContent = `Hoy: ${doneMins} / ${targetMins} min`;
  if (kpiStreak) kpiStreak.textContent = `Racha: ${streak} ${streak === 1 ? "día" : "días"}`;
  if (kpiWeek) kpiWeek.textContent = `Semana: ${weekMins} min`;
  if (fill) fill.style.width = `${pct}%`;

  if (listEl) {
    listEl.innerHTML = blocks
      .map((b, idx) => {
        const isDone = doneSet.has(b.id);
        const isRunning = coachTimerBlockIdx === idx && coachTimerInterval !== null;
        const timerLabel = isRunning ? `⏸ ${formatTimerMMSS(coachTimerRemainingSec)}` : `▶ ${b.minutes}m`;
        return `
          <div class="bach-coach-block-item ${isDone ? "is-done" : ""}">
            <label class="bach-coach-block-check">
              <input type="checkbox" ${isDone ? "checked" : ""} onchange="toggleCoachBlockDone('${b.id}')" />
              <span>${escapeBachHtml(b.label)}</span>
            </label>
            <button type="button" class="bach-coach-timer-btn ${isRunning ? "is-running" : ""}" onclick="toggleCoachBlockTimer(${idx}, ${b.minutes}, '${b.id}')">${timerLabel}</button>
          </div>
        `;
      })
      .join("");
  }
}

function toggleBachCoachTrackerPanel() {
  const panel = document.getElementById("bachCoachTrackerPanel");
  const btn = document.getElementById("btnToggleCoachTracker");
  if (!panel) return;
  const nowHidden = panel.classList.toggle("hidden");
  if (btn) btn.classList.toggle("is-active", !nowHidden);
  if (!nowHidden) renderBachCoachTrackerUi();
}

function toggleCoachBlockDone(blockId) {
  const entry = getTodayCoachEntry();
  const set = new Set(Array.isArray(entry.doneIds) ? entry.doneIds : []);
  if (set.has(blockId)) set.delete(blockId);
  else set.add(blockId);
  entry.doneIds = [...set];
  renderBachCoachTrackerUi();
  saveBachCoachTracker();
}

function toggleCoachBlockTimer(blockIdx, minutes, blockId) {
  if (coachTimerBlockIdx === blockIdx && coachTimerInterval !== null) {
    stopActiveCoachTimer();
    renderBachCoachTrackerUi();
    return;
  }
  stopActiveCoachTimer();
  coachTimerBlockIdx = blockIdx;
  coachTimerRemainingSec = Math.max(1, Number(minutes) || 10) * 60;
  renderBachCoachTrackerUi();

  coachTimerInterval = setInterval(() => {
    coachTimerRemainingSec -= 1;
    if (coachTimerRemainingSec <= 0) {
      stopActiveCoachTimer();
      const entry = getTodayCoachEntry();
      const set = new Set(Array.isArray(entry.doneIds) ? entry.doneIds : []);
      set.add(blockId);
      entry.doneIds = [...set];
      renderBachCoachTrackerUi();
      saveBachCoachTracker();
      if (typeof showPilotBanner === "function") {
        showPilotBanner("✓ Bloque de estudio completado");
      }
      return;
    }
    renderBachCoachTrackerUi();
  }, 1000);
}
const CADENZA_TOUR_DONE_KEY = "cadenza_onboarding_tour_done_v1";
const CADENZA_STUDY_TOUR_DONE_KEY = "cadenza_study_tour_done_v1";
const CADENZA_PDF_TOUR_DONE_KEY = "cadenza_pdf_workshop_tour_done_v1";
const CADENZA_SHARE_TOUR_DONE_KEY = "cadenza_share_tour_done_v1";
let activeBachSpeakingMsgIdx = null;
let activeBachVoiceState = "idle"; // 'idle' | 'loading' | 'playing'

function loadBachThreadsFromStorage() {
  try {
    const raw = localStorage.getItem(BACH_THREADS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      bachThreadMessages = {
        general: Array.isArray(parsed.general) ? parsed.general.slice(-20) : [],
        coach: Array.isArray(parsed.coach) ? parsed.coach.slice(-20) : [],
        notebook: Array.isArray(parsed.notebook) ? parsed.notebook.slice(-20) : []
      };
      Object.keys(parsed).forEach((k) => {
        if (k.startsWith("work:") && Array.isArray(parsed[k])) {
          bachThreadMessages[k] = parsed[k].slice(-20);
        }
      });
    }
  } catch (_) {}
}

function saveBachThreadsToStorage() {
  try {
    const pruned = {};
    const keys = Object.keys(bachThreadMessages);
    for (const k of keys) {
      const arr = Array.isArray(bachThreadMessages[k]) ? bachThreadMessages[k].slice(-18) : [];
      if (arr.length > 0) {
        pruned[k] = arr.map((m) => ({
          role: m.role === "assistant" ? "assistant" : "user",
          content: String(m.content || "").slice(0, 3200),
          html: m.html ? String(m.html).slice(0, 5200) : undefined
        }));
      }
    }
    let serialized = JSON.stringify(pruned);
    // Evitar exceder cuota de localStorage recortando los hilos más largos si supera ~140 KB
    if (serialized.length > 140000) {
      Object.keys(pruned).forEach((k) => {
        pruned[k] = pruned[k].slice(-8);
      });
      serialized = JSON.stringify(pruned);
    }
    localStorage.setItem(BACH_THREADS_STORAGE_KEY, serialized);
  } catch (_) {}
  scheduleBachCloudSync();
}

function getBachLocalSyncSnapshot() {
  const prunedThreads = {};
  Object.keys(bachThreadMessages || {}).forEach((k) => {
    const arr = Array.isArray(bachThreadMessages[k]) ? bachThreadMessages[k].slice(-14) : [];
    if (arr.length > 0) {
      prunedThreads[k] = arr.map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: String(m.content || "").slice(0, 2600),
        html: m.html ? String(m.html).slice(0, 4400) : undefined
      }));
    }
  });
  if (bachArchivedConversations.length > 0) {
    prunedThreads.__archive = bachArchivedConversations.slice(0, 20);
  }
  return {
    threads: prunedThreads,
    coach_config: { ...bachCoachConfig },
    coach_tracker: { byDate: bachCoachTracker?.byDate || {} },
    prefs: {
      responseStyle: bachResponseStyle,
      voiceAuto: bachVoiceEnabled,
      ttsVoice: bachTtsVoice,
      ttsRate: bachTtsRate,
      sideDocked: bachSideDocked,
      pageNotes: bachPageNotesByKey,
      workProgress: workProgressByScore
    }
  };
}

// Fase 1B — Notas dictadas por voz por obra/página + Bibliotecario inteligente + Bienestar ergonómico
const BACH_PAGE_NOTES_STORAGE_KEY = "cadenza_sebastian_page_notes_v1";
let bachPageNotesByKey = {};
let bachWorkPageNotesExpanded = false;
let sebastianContinuousStudyMin = 0;
let sebastianLastActivityTs = Date.now();
let sebastianWellnessDismissedAtMin = -1;
let sebastianWellnessIntervalId = null;

function loadBachPageNotes() {
  try {
    const raw = localStorage.getItem(BACH_PAGE_NOTES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") bachPageNotesByKey = parsed;
    }
  } catch (_) {
    bachPageNotesByKey = {};
  }
}

function saveBachPageNotes() {
  try {
    localStorage.setItem(BACH_PAGE_NOTES_STORAGE_KEY, JSON.stringify(bachPageNotesByKey));
  } catch (_) {}
  scheduleBachCloudSync();
}

function getBachPageNoteKey(scoreId, pageNumber) {
  return `${Number(scoreId) || 0}:${Math.max(1, Number(pageNumber) || 1)}`;
}

function getNotesForWorkPage(scoreId, pageNumber) {
  const key = getBachPageNoteKey(scoreId, pageNumber);
  const arr = bachPageNotesByKey[key];
  return Array.isArray(arr) ? arr : [];
}

function addSebastianPageNote(scoreId, pageNumber, rawNoteText) {
  const clean = String(rawNoteText || "").trim().slice(0, 260);
  if (!clean) return null;
  const key = getBachPageNoteKey(scoreId, pageNumber);
  if (!Array.isArray(bachPageNotesByKey[key])) bachPageNotesByKey[key] = [];
  const item = {
    id: `n-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    text: clean,
    createdAt: new Date().toISOString()
  };
  bachPageNotesByKey[key].push(item);
  bachPageNotesByKey[key] = bachPageNotesByKey[key].slice(-12);
  saveBachPageNotes();
  renderSebastianWorkPageNotesUi(scoreId, pageNumber);
  return item;
}

function deleteSebastianPageNote(scoreId, pageNumber, noteId) {
  const key = getBachPageNoteKey(scoreId, pageNumber);
  const arr = Array.isArray(bachPageNotesByKey[key]) ? bachPageNotesByKey[key] : [];
  bachPageNotesByKey[key] = arr.filter((n) => n && n.id !== noteId);
  if (bachPageNotesByKey[key].length === 0) delete bachPageNotesByKey[key];
  saveBachPageNotes();
  renderSebastianWorkPageNotesUi(scoreId, pageNumber);
}

function toggleSebastianWorkPageNotesPanel() {
  bachWorkPageNotesExpanded = !bachWorkPageNotesExpanded;
  const listEl = document.getElementById("bachWorkPageNotesList");
  const caretEl = document.getElementById("bachWorkNotesCaret");
  if (listEl) listEl.classList.toggle("hidden", !bachWorkPageNotesExpanded);
  if (caretEl) caretEl.textContent = bachWorkPageNotesExpanded ? "▴" : "▾";
}

function renderSebastianWorkPageNotesUi(scoreId, pageNumber) {
  const wrap = document.getElementById("bachWorkPageNotesWrap");
  const lbl = document.getElementById("bachWorkNotesSummaryLbl");
  const listEl = document.getElementById("bachWorkPageNotesList");
  const caretEl = document.getElementById("bachWorkNotesCaret");
  if (!wrap || !lbl || !listEl) return;

  const notes = getNotesForWorkPage(scoreId, pageNumber);
  if (notes.length === 0) {
    wrap.classList.add("hidden");
    listEl.innerHTML = "";
    return;
  }

  wrap.classList.remove("hidden");
  lbl.textContent = `Notas de esta página (${notes.length})`;
  listEl.classList.toggle("hidden", !bachWorkPageNotesExpanded);
  if (caretEl) caretEl.textContent = bachWorkPageNotesExpanded ? "▴" : "▾";

  listEl.innerHTML = notes
    .map(
      (n) => `
      <div class="bach-work-note-item">
        <span>${escapeBachHtml(n.text)}</span>
        <button type="button" class="bach-work-note-del" onclick="deleteSebastianPageNote(${Number(scoreId)}, ${Number(pageNumber)}, '${String(n.id).replace(/'/g, "")}')" title="Eliminar nota" aria-label="Eliminar nota">×</button>
      </div>`
    )
    .join("");
}

function buildSebastianWellnessStretchHtml() {
  const profile =
    typeof window.getCadenzaMusicalProfile === "function"
      ? window.getCadenzaMusicalProfile()
      : { instrument: "" };
  const inst = String(profile?.instrument || "").trim();
  const instLow = normalizeSebastianCmdText(inst);

  let title = inst ? `Pausa activa de 2 min para ${inst}` : "Pausa activa de 2 min para músicos";
  let tips = [
    "<strong>Muñecas y antebrazos (40 s):</strong> Extiende un brazo al frente con la palma hacia arriba y flexiona suavemente los dedos hacia ti con la otra mano sin dolor; repite del otro lado.",
    "<strong>Hombros y cuello (40 s):</strong> Haz 5 círculos lentos de hombros hacia atrás, deja caer los brazos pesados e inclina la oreja hacia cada hombro durante 15 s.",
    "<strong>Respiración y vista (40 s):</strong> Mira un punto lejano para relajar la vista del atril y haz 4 exhalaciones largas soltando la mandíbula."
  ];

  if (/(guitarra|laud|vihuela|arpa|ukelele)/.test(instLow)) {
    tips = [
      "<strong>Flexores y extensores de dedos (40 s):</strong> Abre ambas manos como abanico 5 segundos y suéltalas completamente flojas; luego estira suavemente la palma hacia atrás sin forzar.",
      "<strong>Espalda dorsal y hombro derecho (40 s):</strong> Entrelaza los dedos al frente, redondea suavemente la espalda alta y haz 5 rotaciones lentas de hombros hacia atrás.",
      "<strong>Cuello y vista (40 s):</strong> Gira lentamente la cabeza hacia ambos lados y enfoca un punto lejano por 20 segundos antes de volver a la partitura."
    ];
  } else if (/(piano|teclado|organo|clavecin|acordeon)/.test(instLow)) {
    tips = [
      "<strong>Antebrazos y muñecas (40 s):</strong> Sacude suavemente las manos hacia abajo como secando agua y estira flexores de muñeca con presión muy suave (15 s por lado).",
      "<strong>Zona lumbar y escápulas (40 s):</strong> Ponte de pie, junta suavemente los omóplatos atrás y estira los brazos hacia arriba tomando aire profundo.",
      "<strong>Cuello y vista (40 s):</strong> Relaja mandíbula y hombros, realiza 3 exhalaciones lentas mirando lejos del atril."
    ];
  } else if (/(violin|viola|chelo|violonchelo|contrabajo)/.test(instLow)) {
    tips = [
      "<strong>Cuello, trapecio y mandíbula (45 s):</strong> Suelta el instrumento, inclina suavemente la cabeza hacia el lado contrario al apoyo y haz círculos amplios de hombros hacia atrás.",
      "<strong>Mano izquierda y brazo de arco (40 s):</strong> Estira suavemente los dedos de la mano izquierda y rota lentamente el antebrazo derecho con el brazo relajado al costado.",
      "<strong>Espalda y respiración (35 s):</strong> Ponte de pie, suelta la tensión de rodillas y realiza 4 respiraciones diafragmáticas profundas."
    ];
  } else if (/(canto|voz|flauta|clarinete|oboe|fagot|saxofon|trompeta|trombon|corno|tuba)/.test(instLow)) {
    tips = [
      "<strong>Mandíbula y cuello (40 s):</strong> Masajea suavemente las mejillas y la articulación mandibular, bosteza de forma relajada y moviliza el cuello sin tensión.",
      "<strong>Costillas y diafragma (45 s):</strong> De pie, eleva un brazo e inclínate suavemente hacia el lado contrario respirando profundo para abrir las costillas (20 s por lado).",
      "<strong>Hidratación y descanso visual (35 s):</strong> Toma un sorbo de agua a temperatura ambiente y mira un punto lejano durante 20 segundos."
    ];
  }

  return `
    <p class="bach-md-p"><strong>${escapeBachHtml(title)}</strong></p>
    <ul class="bach-md-list">
      ${tips.map((t) => `<li>${t}</li>`).join("")}
    </ul>
    <p class="bach-md-p">He reiniciado tu contador de estudio continuo. Cuando vuelvas al instrumento, retoma con 2 compases lentos para recuperar relajación.</p>
  `;
}

function dismissSebastianWellnessBanner() {
  document.getElementById("bachWellnessBanner")?.classList.add("hidden");
  document.getElementById("bachGptFab")?.classList.remove("has-wellness-dot");
  sebastianWellnessDismissedAtMin = sebastianContinuousStudyMin;
}

function openSebastianWellnessStretch() {
  dismissSebastianWellnessBanner();
  sebastianContinuousStudyMin = 0;
  sebastianWellnessDismissedAtMin = -1;
  toggleBachGptChat(true);
  appendBachMessage(buildSebastianWellnessStretchHtml(), false);
}

function startSebastianWellnessMonitorOnce() {
  if (sebastianWellnessIntervalId !== null) return;
  const markActive = () => { sebastianLastActivityTs = Date.now(); };
  window.addEventListener("pointerdown", markActive, { passive: true });
  window.addEventListener("keydown", markActive, { passive: true });

  sebastianWellnessIntervalId = setInterval(() => {
    if (document.body.classList.contains("mode-concert-active")) return;
    const isStudying =
      Boolean(typeof metroIsPlaying !== "undefined" && metroIsPlaying) ||
      Boolean(typeof coachTimerInterval !== "undefined" && coachTimerInterval !== null) ||
      (isPerformerViewActive() && Date.now() - sebastianLastActivityTs < 180000);

    if (!isStudying) {
      if (Date.now() - sebastianLastActivityTs > 300000) {
        sebastianContinuousStudyMin = 0;
        sebastianWellnessDismissedAtMin = -1;
      }
      return;
    }

    sebastianContinuousStudyMin += 1;
    if (
      sebastianContinuousStudyMin >= 45 &&
      (sebastianWellnessDismissedAtMin < 0 || sebastianContinuousStudyMin - sebastianWellnessDismissedAtMin >= 25)
    ) {
      const banner = document.getElementById("bachWellnessBanner");
      const txt = document.getElementById("bachWellnessBannerText");
      if (txt) txt.textContent = `Llevas ${sebastianContinuousStudyMin} min de estudio · ¿Pausa activa de 2 min?`;
      if (banner) banner.classList.remove("hidden");
      document.getElementById("bachGptFab")?.classList.add("has-wellness-dot");
    }
  }, 60000);
}

function createProgramFromSebastianSearch(programName, scoreIds) {
  if (typeof ensureAndAttachScoresToProgram !== "function") return;
  const res = ensureAndAttachScoresToProgram(programName, scoreIds);
  if (res && res.prog) {
    if (typeof renderProgramsGrid === "function") renderProgramsGrid();
    if (typeof showPilotBanner === "function") {
      showPilotBanner(`✓ Programa "${res.prog.name}" listo (${res.prog.scoreIds.length} obras)`);
    }
    appendBachMessage(
      `<p class="bach-md-p">✓ Programa <strong>"${escapeBachHtml(res.prog.name)}"</strong> creado/actualizado con <strong>${res.prog.scoreIds.length}</strong> obras en tu Biblioteca.</p>`,
      false
    );
  }
}

function promptSebastianLibrarySearch() {
  const inp = document.getElementById("bachUserInput");
  if (!inp) return;
  inp.value = "Qué obras tengo de ";
  inp.focus();
  try { inp.setSelectionRange(inp.value.length, inp.value.length); } catch (_) {}
}

function tryHandleSebastianLibrarianQuery(norm, rawText) {
  const isCreateProgram = /^(arma|armame|crea|creame|haz|hazme)\s+(un\s+)?programa\s+(con|de)\s+(.+)$/.test(norm);
  const isSearchQuery =
    isCreateProgram ||
    /^(que obras|cuales obras|que partituras|que piezas|muestrame mis obras|busca en mi biblioteca|buscar en mi biblioteca|mis obras|mis partituras|mis piezas)\b/.test(norm);

  if (!isSearchQuery) return null;
  if (!Array.isArray(scores) || scores.length === 0) {
    return {
      html: `<p class="bach-md-p">Tu biblioteca aún no tiene obras cargadas. Puedes importar un PDF con el botón <strong>＋</strong>.</p>`,
      spoken: "Tu biblioteca aún no tiene obras cargadas."
    };
  }

  let filterText = norm
    .replace(/^(arma|armame|crea|creame|haz|hazme)\s+(un\s+)?programa\s+(con|de)\s+/, "")
    .replace(/^(que obras|cuales obras|que partituras|que piezas|muestrame mis obras|busca en mi biblioteca|buscar en mi biblioteca|mis obras|mis partituras|mis piezas)\s*/, "")
    .replace(/\b(tengo|hay|en mi biblioteca|en cadenza|mis|las|los|de|del|sobre|con|para|obras|partituras|piezas)\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const periodAliases = [
    [/barroc[oa]s?/, "barroco"],
    [/renacim/, "renacimiento"],
    [/clasic[oa]s?/, "clasicismo"],
    [/romantic[oa]s?/, "romanticismo"],
    [/siglo\s*(xx|20)|contemporane[oa]s?|modern[oa]s?/, "siglo xx"]
  ];
  let matchedPeriod = "";
  for (const [rx, label] of periodAliases) {
    if (rx.test(filterText)) {
      matchedPeriod = label;
      break;
    }
  }

  let matchedStatus = "";
  if (/\b(en estudio|estudiando)\b/.test(norm)) matchedStatus = "en estudio";
  else if (/\b(dominad[oa]s?|list[oa]s?|concierto)\b/.test(norm)) matchedStatus = "dominada";
  else if (/\b(pendientes?|por estudiar)\b/.test(norm)) matchedStatus = "pendiente";

  const tokens = filterText
    .split(" ")
    .filter((t) => t.length >= 2 && !["barroco", "barroca", "barrocas", "barrocos", "clasico", "clasica", "clasicas", "romantico", "romantica", "romanticas", "renacimiento", "estudio", "dominada", "dominadas", "pendiente", "pendientes"].includes(t));

  const results = scores.filter((s) => {
    const titleN = normalizeSebastianCmdText(s.title || "");
    const compN = normalizeSebastianCmdText(s.composer || "");
    const perN = normalizeSebastianCmdText(s.period || "");
    const grpN = normalizeSebastianCmdText(s.group || "");
    const stN = normalizeSebastianCmdText(s.studyStatus || "");
    const hay = `${titleN} ${compN} ${perN} ${grpN} ${stN}`;

    if (matchedPeriod && !perN.includes(matchedPeriod)) return false;
    if (matchedStatus && !stN.includes(matchedStatus)) return false;
    if (tokens.length > 0) {
      return tokens.every((tok) => hay.includes(tok));
    }
    return Boolean(matchedPeriod || matchedStatus || !filterText);
  });

  if (results.length === 0) {
    return {
      html: `<p class="bach-md-p">No encontré obras que coincidan con <strong>"${escapeBachHtml(filterText || rawText)}"</strong> en tu biblioteca (${scores.length} obras en total).</p>`,
      spoken: "No encontré obras con ese criterio en tu biblioteca."
    };
  }

  const labelPretty = filterText
    ? filterText.charAt(0).toUpperCase() + filterText.slice(1)
    : matchedPeriod
      ? matchedPeriod.charAt(0).toUpperCase() + matchedPeriod.slice(1)
      : "Selección SebastIAn";
  const progName = `Programa · ${labelPretty}`.slice(0, 48);
  const topIds = results.slice(0, 12).map((s) => Number(s.id));

  let autoCreatedMsg = "";
  if (isCreateProgram && typeof ensureAndAttachScoresToProgram === "function") {
    const created = ensureAndAttachScoresToProgram(progName, topIds);
    if (created && created.prog) {
      if (typeof renderProgramsGrid === "function") renderProgramsGrid();
      autoCreatedMsg = `<p class="bach-md-p">✓ Programa <strong>"${escapeBachHtml(created.prog.name)}"</strong> creado con <strong>${created.prog.scoreIds.length}</strong> obras.</p>`;
    }
  }

  const cardsHtml = results
    .slice(0, 8)
    .map((s) => {
      const metaParts = [s.composer, s.period, s.group].filter(Boolean).join(" · ");
      return `
        <button type="button" class="bach-lib-card-btn" onclick="openScoreById(${Number(s.id)}, 'study', 1); closeSebastianFloatingIfNotDocked();">
          <span>
            <span class="bach-lib-card-title">${escapeBachHtml(s.title || "Obra")}</span>
            <span class="bach-lib-card-meta">${escapeBachHtml(metaParts || "Biblioteca Cadenza")}</span>
          </span>
          <span class="bach-lib-card-go">Abrir →</span>
        </button>`;
    })
    .join("");

  const moreTxt = results.length > 8 ? `<p class="bach-md-p"><small>Mostrando 8 de ${results.length} obras encontradas.</small></p>` : "";
  const createBtnHtml = !isCreateProgram
    ? `<div class="bach-stand-actions"><button type="button" class="bach-stand-action-pill" onclick='createProgramFromSebastianSearch(${JSON.stringify(progName)}, ${JSON.stringify(topIds)})'>＋ Crear Programa con estas ${topIds.length} obras</button></div>`
    : "";

  return {
    html: `${autoCreatedMsg}<p class="bach-md-p">Encontré <strong>${results.length}</strong> ${results.length === 1 ? "obra" : "obras"} en tu biblioteca:</p><div class="bach-lib-results">${cardsHtml}</div>${moreTxt}${createBtnHtml}`,
    spoken: isCreateProgram
      ? `Creé el programa ${progName} con ${topIds.length} obras.`
      : `Encontré ${results.length} obras en tu biblioteca.`
  };
}

let isApplyingBachCloudState = false;

function scheduleBachCloudSync() {
  if (isApplyingBachCloudState) return;
  if (typeof window.pushBachCloudState === "function") {
    window.pushBachCloudState(getBachLocalSyncSnapshot(), false);
  }
}

function applyBachCloudStateFromSupabase(remote) {
  if (!remote || typeof remote !== "object") return;
  isApplyingBachCloudState = true;
  try {
    // 1. Fusionar historial del tablero del Coach (conserva el mayor avance por día)
    if (remote.coach_tracker && typeof remote.coach_tracker.byDate === "object") {
      if (!bachCoachTracker.byDate) bachCoachTracker.byDate = {};
      Object.entries(remote.coach_tracker.byDate).forEach(([dateKey, rEntry]) => {
        if (!rEntry || typeof rEntry !== "object") return;
        const lEntry = bachCoachTracker.byDate[dateKey];
        if (!lEntry) {
          bachCoachTracker.byDate[dateKey] = {
            minutes: Number(rEntry.minutes) || 0,
            doneIds: Array.isArray(rEntry.doneIds) ? [...rEntry.doneIds] : []
          };
        } else {
          const mergedIds = new Set([
            ...(Array.isArray(lEntry.doneIds) ? lEntry.doneIds : []),
            ...(Array.isArray(rEntry.doneIds) ? rEntry.doneIds : [])
          ]);
          bachCoachTracker.byDate[dateKey] = {
            minutes: Math.max(Number(lEntry.minutes) || 0, Number(rEntry.minutes) || 0),
            doneIds: [...mergedIds]
          };
        }
      });
      try { localStorage.setItem(BACH_COACH_TRACKER_KEY, JSON.stringify(bachCoachTracker)); } catch (_) {}
    }

    // 2. Fusionar configuración de metas del Coach
    if (remote.coach_config && typeof remote.coach_config === "object" && Object.keys(remote.coach_config).length > 0) {
      bachCoachConfig = {
        dailyMinutes: Number(remote.coach_config.dailyMinutes) || bachCoachConfig.dailyMinutes || 45,
        goalTitle: String(remote.coach_config.goalTitle || bachCoachConfig.goalTitle || "").slice(0, 100),
        targetDate: String(remote.coach_config.targetDate || bachCoachConfig.targetDate || "").slice(0, 20),
        focusArea: String(remote.coach_config.focusArea || bachCoachConfig.focusArea || "Equilibrado (técnica y repertorio)"),
        recentEvaluation: String(remote.coach_config.recentEvaluation || bachCoachConfig.recentEvaluation || "").slice(0, 400)
      };
      try { localStorage.setItem(BACH_COACH_STORAGE_KEY, JSON.stringify(bachCoachConfig)); } catch (_) {}
    }

    // 3. Fusionar preferencias de SebastIAn
    if (remote.prefs && typeof remote.prefs === "object") {
      if (remote.prefs.responseStyle) {
        bachResponseStyle = normalizeBachResponseStyle(remote.prefs.responseStyle);
      }
      if (typeof remote.prefs.voiceAuto === "boolean") bachVoiceEnabled = remote.prefs.voiceAuto;
      if (remote.prefs.ttsVoice && BACH_TTS_VOICE_META[remote.prefs.ttsVoice]) {
        bachTtsVoice = remote.prefs.ttsVoice;
      }
      if (BACH_ALLOWED_TTS_RATES.includes(Number(remote.prefs.ttsRate))) {
        bachTtsRate = Number(remote.prefs.ttsRate);
      }
      if (typeof remote.prefs.sideDocked === "boolean") bachSideDocked = remote.prefs.sideDocked;
      if (remote.prefs.pageNotes && typeof remote.prefs.pageNotes === "object") {
        let deletedNoteIds = new Set();
        try {
          const rawDel = JSON.parse(localStorage.getItem("cadenza_deleted_page_note_ids_v1") || "[]");
          if (Array.isArray(rawDel)) deletedNoteIds = new Set(rawDel.map(String));
        } catch (_) {}
        Object.entries(remote.prefs.pageNotes).forEach(([k, arr]) => {
          if (!Array.isArray(arr)) return;
          const localArr = Array.isArray(bachPageNotesByKey[k]) ? bachPageNotesByKey[k] : [];
          const seen = new Set(localArr.map((n) => n && n.id));
          arr.forEach((item) => {
            if (item && item.id && !seen.has(item.id) && !deletedNoteIds.has(String(item.id))) {
              localArr.push(item);
              seen.add(item.id);
            }
          });
          if (localArr.length > 0) bachPageNotesByKey[k] = localArr.slice(-12);
        });
        try { localStorage.setItem(BACH_PAGE_NOTES_STORAGE_KEY, JSON.stringify(bachPageNotesByKey)); } catch (_) {}
      }
      if (remote.prefs.workProgress && typeof remote.prefs.workProgress === "object") {
        loadWorkProgressMap();
        Object.entries(remote.prefs.workProgress).forEach(([k, entry]) => {
          if (!entry || typeof entry !== "object") return;
          const localEntry = workProgressByScore[k];
          if (!localEntry || (Number(entry.updatedAt) || 0) > (Number(localEntry.updatedAt) || 0)) {
            workProgressByScore[k] = {
              lastPage: Math.max(1, Number(entry.lastPage) || 1),
              bpm: Math.max(30, Math.min(240, Number(entry.bpm) || 76)),
              note: String(entry.note || "").slice(0, 180),
              updatedAt: Number(entry.updatedAt) || Date.now()
            };
          }
        });
        saveWorkProgressMap();
      }
      try {
        localStorage.setItem(
          BACH_PREFS_STORAGE_KEY,
          JSON.stringify({
            responseStyle: bachResponseStyle,
            voiceAuto: bachVoiceEnabled,
            ttsVoice: bachTtsVoice,
            ttsRate: bachTtsRate,
            sideDocked: bachSideDocked
          })
        );
      } catch (_) {}
      syncBachSettingsUi();
    }

    // 4. Fusionar conversaciones (si la nube tiene más mensajes en un hilo, adoptarlo sin perder hilos locales)
    if (remote.threads && typeof remote.threads === "object") {
      Object.entries(remote.threads).forEach(([k, rArr]) => {
        if (k === "__archive" && Array.isArray(rArr)) {
          const seen = new Set(bachArchivedConversations.map((c) => c.id));
          rArr.forEach((item) => {
            if (item && item.id && !seen.has(item.id)) {
              bachArchivedConversations.push(item);
              seen.add(item.id);
            }
          });
          bachArchivedConversations.sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
          bachArchivedConversations = bachArchivedConversations.slice(0, 25);
          try { localStorage.setItem(BACH_ARCHIVE_STORAGE_KEY, JSON.stringify(bachArchivedConversations)); } catch (_) {}
          return;
        }
        if (!Array.isArray(rArr) || rArr.length === 0) return;
        const lArr = Array.isArray(bachThreadMessages[k]) ? bachThreadMessages[k] : [];
        if (rArr.length >= lArr.length) {
          bachThreadMessages[k] = rArr.slice(-18);
        }
      });
      try { localStorage.setItem(BACH_THREADS_STORAGE_KEY, JSON.stringify(bachThreadMessages)); } catch (_) {}
    }

    syncBachSettingsUi();
    syncBachCoachSummaryUi();
    syncBachSideDockUi();

    // Si la ventana de BachGPT está abierta, refrescar el hilo actual suavemente
    const win = document.getElementById("bachGptWindow");
    if (win && !win.classList.contains("hidden")) {
      bachRenderedKey = "";
      if (bachContextMode === "work") openBachGptSpecificWorkMode(bachSelectedWorkId);
      else if (bachContextMode === "coach") openBachGptCoachMode();
      else if (bachContextMode === "notebook") openBachGptNotebookMode();
      else openBachGptGeneralMode(false);
    }
  } finally {
    isApplyingBachCloudState = false;
  }
}

window.getBachLocalSyncSnapshot = getBachLocalSyncSnapshot;
window.applyBachCloudStateFromSupabase = applyBachCloudStateFromSupabase;

let bachCoachConfig = {
  dailyMinutes: 45,
  goalTitle: "",
  targetDate: "",
  focusArea: "Equilibrado (técnica y repertorio)",
  recentEvaluation: ""
};

// Limpieza de llaves heredadas en navegador (Bloque 3 usa exclusivamente Supabase Secrets)
function clearLegacyClientAiKeys() {
  try {
    localStorage.removeItem("CADENZA_GEMINI_API_KEY");
    localStorage.removeItem("ATRIL_GEMINI_KEY");
  } catch (_) {}
}

function normalizeBachResponseStyle(val) {
  if (val === "conservatory" || val === "deep") return "conservatory";
  if (val === "pedagogical") return "pedagogical";
  return "concise";
}

function getBachStyleMeta(style) {
  const norm = normalizeBachResponseStyle(style);
  if (norm === "conservatory") {
    return {
      key: "conservatory",
      label: "Conservatorio",
      hint: "Rigor académico completo, cifrado armónico, técnica detallada y referencias históricas."
    };
  }
  if (norm === "pedagogical") {
    return {
      key: "pedagogical",
      label: "Pedagógico",
      hint: "Tono cercano y motivador, explicaciones paso a paso ideales para estudio guiado."
    };
  }
  return {
    key: "concise",
    label: "Conciso",
    hint: "Respuestas ultracortas de 2–3 líneas pensadas para leer en el atril sin perder tiempo."
  };
}

function loadBachPrefs() {
  try {
    const raw = localStorage.getItem(BACH_PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      bachResponseStyle = normalizeBachResponseStyle(parsed.responseStyle);
      bachVoiceEnabled = Boolean(parsed.voiceAuto);
      if (parsed.ttsVoice && BACH_TTS_VOICE_META[parsed.ttsVoice]) {
        bachTtsVoice = parsed.ttsVoice;
      }
      if (BACH_ALLOWED_TTS_RATES.includes(Number(parsed.ttsRate))) {
        bachTtsRate = Number(parsed.ttsRate);
      }
      bachSideDocked = Boolean(parsed.sideDocked);
    }
  } catch (_) {}
  try {
    const rawCoach = localStorage.getItem(BACH_COACH_STORAGE_KEY);
    if (rawCoach) {
      const parsedCoach = JSON.parse(rawCoach);
      bachCoachConfig = {
        dailyMinutes: Number(parsedCoach.dailyMinutes) || 45,
        goalTitle: String(parsedCoach.goalTitle || "").slice(0, 100),
        targetDate: String(parsedCoach.targetDate || "").slice(0, 20),
        focusArea: String(parsedCoach.focusArea || "Equilibrado (técnica y repertorio)"),
        recentEvaluation: String(parsedCoach.recentEvaluation || "").slice(0, 400)
      };
    }
  } catch (_) {}
  loadBachThreadsFromStorage();
  loadBachArchiveFromStorage();
  loadBachCoachTracker();
  loadBachPageNotes();
  startSebastianWellnessMonitorOnce();
}

function saveBachPrefs() {
  try {
    localStorage.setItem(
      BACH_PREFS_STORAGE_KEY,
      JSON.stringify({
        responseStyle: bachResponseStyle,
        voiceAuto: bachVoiceEnabled,
        ttsVoice: bachTtsVoice,
        ttsRate: bachTtsRate,
        sideDocked: bachSideDocked
      })
    );
  } catch (_) {}
  scheduleBachCloudSync();
}

function saveBachCoachConfig() {
  const minEl = document.getElementById("coachDailyMinutes");
  const focusEl = document.getElementById("coachFocusArea");
  const goalEl = document.getElementById("coachGoalInput");
  const dateEl = document.getElementById("coachDateInput");

  if (minEl) bachCoachConfig.dailyMinutes = Number(minEl.value) || 45;
  if (focusEl) bachCoachConfig.focusArea = focusEl.value || "Equilibrado (técnica y repertorio)";
  if (goalEl) bachCoachConfig.goalTitle = String(goalEl.value || "").trim().slice(0, 100);
  if (dateEl) bachCoachConfig.targetDate = String(dateEl.value || "").trim().slice(0, 20);

  try {
    localStorage.setItem(BACH_COACH_STORAGE_KEY, JSON.stringify(bachCoachConfig));
  } catch (_) {}
  syncBachCoachSummaryUi();
  scheduleBachCloudSync();
}

function syncBachCoachSummaryUi() {
  const lbl = document.getElementById("bachCoachSummaryLbl");
  const minEl = document.getElementById("coachDailyMinutes");
  const focusEl = document.getElementById("coachFocusArea");
  const goalEl = document.getElementById("coachGoalInput");
  const dateEl = document.getElementById("coachDateInput");

  if (minEl) minEl.value = String(bachCoachConfig.dailyMinutes || 45);
  if (focusEl && [...focusEl.options].some((o) => o.value === bachCoachConfig.focusArea)) {
    focusEl.value = bachCoachConfig.focusArea;
  }
  if (goalEl && document.activeElement !== goalEl) goalEl.value = bachCoachConfig.goalTitle || "";
  if (dateEl && document.activeElement !== dateEl) dateEl.value = bachCoachConfig.targetDate || "";

  if (lbl) {
    const goalPart = bachCoachConfig.goalTitle ? ` · ${bachCoachConfig.goalTitle}` : ` · ${bachCoachConfig.focusArea.split("(")[0].trim()}`;
    const datePart = bachCoachConfig.targetDate ? ` (${bachCoachConfig.targetDate})` : "";
    lbl.textContent = `${bachCoachConfig.dailyMinutes || 45} min/día${goalPart}${datePart}`;
  }
  renderBachCoachTrackerUi();
}

function toggleBachCoachParamsForm() {
  const form = document.getElementById("bachCoachParamsForm");
  const btn = document.getElementById("btnToggleCoachParams");
  if (!form) return;
  const nowHidden = form.classList.toggle("hidden");
  if (btn) btn.classList.toggle("is-active", !nowHidden);
}

function setBachResponseStyle(style) {
  bachResponseStyle = normalizeBachResponseStyle(style);
  saveBachPrefs();
  syncBachSettingsUi();
}

function cycleSebastianStyleFromMenu() {
  const order = ["concise", "conservatory", "pedagogical"];
  const idx = order.indexOf(normalizeBachResponseStyle(bachResponseStyle));
  const next = order[(idx + 1) % order.length];
  setBachResponseStyle(next);
  const meta = getBachStyleMeta(next);
  appendBachMessage(
    `<p class="bach-md-p">✓ Estilo de SebastIAn cambiado a <strong>${escapeBachHtml(meta.label)}</strong>: ${escapeBachHtml(meta.hint)}</p>`,
    false
  );
}

function promptSebastianGlossaryLookup() {
  const inp = document.getElementById("bachUserInput");
  if (!inp) return;
  inp.value = "Qué significa ";
  inp.focus();
  try {
    inp.setSelectionRange(inp.value.length, inp.value.length);
  } catch (_) {}
}

function setBachVoiceEnabledFromSettings(enabled) {
  bachVoiceEnabled = Boolean(enabled);
  if (bachVoiceEnabled) {
    unlockSebastianAudioPlayer();
  } else {
    stopActiveBachAudio();
  }
  saveBachPrefs();
  syncBachVoiceToggleUi();
}

function syncBachVoiceToggleUi() {
  const btn = document.getElementById("bachVoiceToggleBtn");
  const chk = document.getElementById("settingsBachVoiceToggle");
  if (chk) chk.checked = Boolean(bachVoiceEnabled);
  if (btn) {
    btn.classList.toggle("active", bachVoiceEnabled);
    btn.title = bachVoiceEnabled ? "Silenciar voz neuronal de SebastIAn" : "Activar voz neuronal de SebastIAn";
    btn.innerHTML = bachVoiceEnabled
      ? `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`
      : `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;
  }
}

function setBachTtsVoice(voiceId) {
  const norm = String(voiceId || "").toLowerCase();
  if (!BACH_TTS_VOICE_META[norm]) return;
  bachTtsVoice = norm;
  saveBachPrefs();
  syncBachSettingsUi();
  if (typeof showPilotBanner === "function") {
    showPilotBanner(`Voz neuronal: ${BACH_TTS_VOICE_META[norm].label}`);
  }
}

function setBachTtsRate(rateVal) {
  const r = Number(rateVal);
  if (!BACH_ALLOWED_TTS_RATES.includes(r)) return;
  bachTtsRate = r;
  saveBachPrefs();
  syncBachSettingsUi();
  if (currentBachHtmlAudio) {
    try {
      currentBachHtmlAudio.defaultPlaybackRate = bachTtsRate;
      currentBachHtmlAudio.playbackRate = bachTtsRate;
      currentBachHtmlAudio.preservesPitch = true;
      currentBachHtmlAudio.webkitPreservesPitch = true;
    } catch (_) {}
  }
  if (typeof showPilotBanner === "function") {
    showPilotBanner(`Velocidad de voz: ${r}×`);
  }
}

function syncBachSettingsUi() {
  const norm = normalizeBachResponseStyle(bachResponseStyle);
  document.getElementById("btnBachStyleConservatory")?.classList.toggle("active", norm === "conservatory");
  document.getElementById("btnBachStyleConcise")?.classList.toggle("active", norm === "concise");
  document.getElementById("btnBachStylePedagogical")?.classList.toggle("active", norm === "pedagogical");
  const hintEl = document.getElementById("settingsBachStyleHint");
  if (hintEl) hintEl.textContent = getBachStyleMeta(norm).hint;
  document.getElementById("btnBachVoiceAsh")?.classList.toggle("active", bachTtsVoice === "ash");
  document.getElementById("btnBachVoiceOnyx")?.classList.toggle("active", bachTtsVoice === "onyx");
  document.getElementById("btnBachVoiceCoral")?.classList.toggle("active", bachTtsVoice === "coral");
  document.getElementById("btnBachVoiceSage")?.classList.toggle("active", bachTtsVoice === "sage");
  document.getElementById("btnBachRate085")?.classList.toggle("active", bachTtsRate === 0.85);
  document.getElementById("btnBachRate100")?.classList.toggle("active", bachTtsRate === 1.0);
  document.getElementById("btnBachRate125")?.classList.toggle("active", bachTtsRate === 1.25);
  document.getElementById("btnBachRate150")?.classList.toggle("active", bachTtsRate === 1.5);
  syncBachVoiceToggleUi();
}

function updateBachCloudStatusIndicators(statusObj) {
  bachLastCloudStatus = statusObj || null;
  const headerPill = document.getElementById("bachCloudStatusPill");
  const settingsBadge = document.getElementById("settingsBachStatusBadge");
  const settingsQuota = document.getElementById("settingsBachQuotaLabel");
  const loginBtn = document.getElementById("btnSettingsBachLogin");

  const isOffline = typeof navigator !== "undefined" && navigator.onLine === false;
  const isSignedIn = typeof window.isCadenzaCloudSignedIn === "function" && window.isCadenzaCloudSignedIn();

  let pillText = "Local";
  let pillConnected = false;
  let badgeText = "Modo local";
  let quotaText = "Disponible sin conexión";
  let showLogin = false;

  if (isOffline) {
    pillText = "Sin red";
    badgeText = "Sin conexión · Local";
    quotaText = "Modo local inteligente activo en tu atril";
  } else if (!isSignedIn) {
    pillText = "Local";
    badgeText = "Cuenta requerida para IA";
    quotaText = "Inicia sesión para activar IA en la nube y voz neuronal";
    showLogin = true;
  } else if (statusObj && statusObj.ok && statusObj.configured) {
    const prov = statusObj.provider === "gemini" ? "Gemini" : "OpenAI";
    pillText = "IA · Nube";
    pillConnected = true;
    badgeText = `Conectado · ${prov}`;
    const q = statusObj.quota;
    if (q) {
      const visPart = typeof q.visionRemaining === "number" ? ` · ${q.visionRemaining}/${q.visionLimit} compases` : "";
      quotaText = `${q.chatRemaining}/${q.chatLimit} consultas${visPart} hoy`;
    } else {
      quotaText = "Cadenza Cloud activo";
    }
  } else if (statusObj && statusObj.ok && !statusObj.configured) {
    pillText = "Local";
    badgeText = "Servicio en preparación";
    quotaText = "Modo local disponible mientras tanto";
  } else if (statusObj && statusObj.ok === false) {
    pillConnected = false;
    if (statusObj.code === "DAILY_QUOTA_EXCEEDED") {
      pillText = "Límite";
      badgeText = "Límite diario alcanzado";
      quotaText = "Modo local disponible · Se renueva mañana";
    } else if (statusObj.code === "RATE_LIMITED") {
      pillText = "Espera";
      badgeText = "Demasiadas consultas seguidas";
      quotaText = "Intenta de nuevo en unos segundos";
    } else if (statusObj.code === "INVALID_SESSION" || statusObj.status === 401) {
      pillText = "Sesión";
      badgeText = "Sesión expirada";
      quotaText = "Vuelve a iniciar sesión para usar la nube";
      showLogin = true;
    } else {
      pillText = "Local";
      badgeText = "Modo local temporal";
      quotaText = "Sin respuesta de la nube · Modo local activo";
    }
  } else {
    pillText = "IA · Nube";
    pillConnected = true;
    badgeText = "Conectado · Cadenza Cloud";
    quotaText = "Listo para consultar";
  }

  if (headerPill) {
    headerPill.textContent = pillText;
    headerPill.classList.toggle("is-connected", pillConnected);
  }
  if (settingsBadge) {
    settingsBadge.textContent = badgeText;
    settingsBadge.classList.toggle("is-connected", pillConnected);
  }
  if (settingsQuota) settingsQuota.textContent = quotaText;
  if (loginBtn) loginBtn.classList.toggle("hidden", !showLogin);
}

async function refreshBachSettingsStatus() {
  syncBachSettingsUi();
  if (typeof window.fetchBachGptStatus !== "function") {
    updateBachCloudStatusIndicators(null);
    return;
  }
  const res = await window.fetchBachGptStatus();
  updateBachCloudStatusIndicators(res);
}

// Compatibilidad con hook de inicio existente
function syncSettingsGeminiKeyInput() {
  clearLegacyClientAiKeys();
  refreshBachSettingsStatus();
}

// Estado del Libro de Texto / Teoría (Modo Fuentes PDF / Notebook)
let activeTheoryBook = {
  loaded: false,
  title: "",
  pages: 0,
  pageChunks: [],
  extractedText: ""
};

// Escape HTML seguro + Markdown editorial limpio (anti-XSS)
function escapeBachHtml(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatBachMarkdownSafe(rawText) {
  const safe = escapeBachHtml(rawText);
  const lines = safe.split(/\r?\n/);
  const out = [];
  let inList = false;

  const formatInline = (line) =>
    line
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      continue;
    }
    const headingMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      if (inList) {
        out.push("</ul>");
        inList = false;
      }
      out.push(`<div class="bach-md-heading">${formatInline(headingMatch[1])}</div>`);
      continue;
    }
    const bulletMatch = trimmed.match(/^[-•*]\s+(.+)$/);
    if (bulletMatch) {
      if (!inList) {
        out.push('<ul class="bach-md-list">');
        inList = true;
      }
      out.push(`<li>${formatInline(bulletMatch[1])}</li>`);
      continue;
    }
    const numMatch = trimmed.match(/^(\d+\.)\s+(.+)$/);
    if (numMatch) {
      if (!inList) {
        out.push('<ul class="bach-md-list bach-md-num">');
        inList = true;
      }
      out.push(`<li><strong>${numMatch[1]}</strong> ${formatInline(numMatch[2])}</li>`);
      continue;
    }
    if (inList) {
      out.push("</ul>");
      inList = false;
    }
    out.push(`<p class="bach-md-p">${formatInline(trimmed)}</p>`);
  }
  if (inList) out.push("</ul>");
  return out.join("");
}

// Generador de Retrato Editorial Pixel Art 20x20 de J. S. Bach (inspirado en el retrato Haussmann 1746)
// Colores naturales invariantes en claro/oscuro + botones en var(--accent) para armonizar con las 4 paletas
function build8BitBachSvg(mouthOpen = false) {
  const mouthRow = mouthOpen ? ".OWWGHSDSOODSDSGWWO." : ".OWWGHSDSMMDSDSGWWO.";
  const grid = [
    "......OOOOOOOO......",
    "....OOWWWWGWWWOO....",
    "...OWWWWGWGWWWWWO...",
    "..OWWGGWWWWWWGGWWO..",
    ".OWWGGHSSSSSSHGGWWO.",
    ".OWWGHSSSSSSSSHGWWO.",
    ".OWGHSKKSSSSKKSHGWO.",
    ".OWGGSEESSSSEESGGWO.",
    ".OWGGSSSSDDSSSSGGWO.",
    ".OWWGHSSSDDSSSHGWWO.",
    mouthRow,
    "..OWWGHDSSSSDHGGWO..",
    "..OWGGHODDDDOHGWWO..",
    "...OOGHORRRROHGOO...",
    "....OOKCRRRRCKOO....",
    "...OKCCCRGRRCCCKO...",
    "..OKCCCCRBRRCCCCKO..",
    ".OKCCCCCRGRRCCCCCKO.",
    ".OKCCCCCKBKKCCCCCKO.",
    ".OKCCCCCCCCCCCCCCKO."
  ];

  const palette = {
    O: "#181411", // contorno nítido barroco
    W: "#f6f2e9", // peluca empolvada blanca-marfil (invariante)
    G: "#cfc8bc", // rizos plateados de la peluca
    H: "#9a9286", // sombra profunda de rizos
    S: "#ecc39c", // piel clásica cálida (invariante)
    D: "#cf9e75", // sombra de nariz, pómulos y mentón
    E: "#1c1714", // ojos expresivos
    K: "#3b3029", // cejas y solapas oscuras
    M: "#9e5c48", // boca serena
    R: "#ffffff", // jabot / pañuelo blanco barroco
    C: "#2b2420", // casaca de terciopelo oscura
    B: "var(--accent, #d4a154)" // botones dorados/acento de la paleta activa
  };

  let rects = "";
  for (let y = 0; y < grid.length; y++) {
    const row = grid[y];
    for (let x = 0; x < row.length; x++) {
      const ch = row[x];
      if (ch !== "." && palette[ch]) {
        rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${palette[ch]}" />`;
      }
    }
  }

  return `<svg viewBox="0 0 20 20" width="100%" height="100%" class="bach-head-mono-svg" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">${rects}</svg>`;
}

function setBach8BitTalkingAnimation(isTalking) {
  const fabIcon = document.getElementById("bachFabIcon");
  const headerAvatar = document.getElementById("bachHeaderAvatar");
  if (bachMouthAnimTimer) {
    clearInterval(bachMouthAnimTimer);
    bachMouthAnimTimer = null;
  }
  if (!isTalking) {
    const closedSvg = build8BitBachSvg(false);
    if (fabIcon) fabIcon.innerHTML = closedSvg;
    if (headerAvatar) headerAvatar.innerHTML = closedSvg;
    return;
  }
  let openState = false;
  bachMouthAnimTimer = setInterval(() => {
    openState = !openState;
    const frameSvg = build8BitBachSvg(openState);
    if (fabIcon) fabIcon.innerHTML = frameSvg;
    if (headerAvatar) headerAvatar.innerHTML = frameSvg;
  }, 165);
}

// ==========================================================================
// VOZ NEURONAL (OpenAI vía Supabase Edge Function) + Respaldo local offline
// ==========================================================================
const BACH_SPEAKER_ICO_SVG = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>`;
const BACH_PAUSE_ICO_SVG = `<svg viewBox="0 0 24 24" class="v-ico" fill="currentColor" stroke="none"><rect x="6" y="5" width="4" height="14" rx="1.2"/><rect x="14" y="5" width="4" height="14" rx="1.2"/></svg>`;
const BACH_PLAY_ICO_SVG = `<svg viewBox="0 0 24 24" class="v-ico" fill="currentColor" stroke="none"><polygon points="7 5 19 12 7 19 7 5"/></svg>`;
const BACH_STOP_ICO_SVG = `<svg viewBox="0 0 24 24" class="v-ico" fill="currentColor" stroke="none"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>`;
const BACH_SEND_ICO_SVG = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>`;
const BACH_LOADING_ICO_SVG = `<svg viewBox="0 0 24 24" class="v-ico bach-spin-ico" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.219-8.56"/></svg>`;

function decodeBachHtmlEntities(str) {
  return String(str || "")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

const SEBASTIAN_SILENT_WAV_URI = "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";
let sebastianPersistentAudio = null;
let sebastianAudioUnlocked = false;

function getSebastianPersistentAudio() {
  if (!sebastianPersistentAudio) {
    sebastianPersistentAudio = new Audio();
    sebastianPersistentAudio.preload = "auto";
    sebastianPersistentAudio.setAttribute("playsinline", "");
  }
  return sebastianPersistentAudio;
}

function unlockSebastianAudioPlayer() {
  primeSebastianAudioForSafari();
  try {
    const a = getSebastianPersistentAudio();
    if (activeBachVoiceState === "playing" || activeBachVoiceState === "paused") return;
    // Reproducir 1 muestra de silencio dentro del gesto real del usuario desbloquea autoplay futuro en Chrome/Edge/Safari
    a.muted = true;
    a.src = SEBASTIAN_SILENT_WAV_URI;
    const p = a.play();
    if (p && typeof p.then === "function") {
      p.then(() => {
        try {
          a.pause();
          a.muted = false;
          sebastianAudioUnlocked = true;
        } catch (_) {}
      }).catch(() => {
        try { a.muted = false; } catch (_) {}
      });
    } else {
      a.muted = false;
      sebastianAudioUnlocked = true;
    }
  } catch (_) {}
}

function primeSebastianAudioForSafari() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!window._sebastianChimeCtx) window._sebastianChimeCtx = new AudioCtx();
    if (window._sebastianChimeCtx.state === "suspended") {
      window._sebastianChimeCtx.resume().catch(() => {});
    }
  } catch (_) {}
}

function syncBachBubbleVoiceButtons() {
  document.querySelectorAll(".bach-listen-btn").forEach((btn) => {
    const idx = Number(btn.dataset.msgIdx);
    const isTarget = activeBachSpeakingMsgIdx !== null && idx === activeBachSpeakingMsgIdx;
    btn.classList.toggle("is-loading", isTarget && activeBachVoiceState === "loading");
    btn.classList.toggle("is-playing", isTarget && (activeBachVoiceState === "playing" || activeBachVoiceState === "paused"));
    if (isTarget && activeBachVoiceState === "loading") {
      btn.innerHTML = `${BACH_LOADING_ICO_SVG}<span class="bach-listen-status">Preparando voz…</span>`;
      btn.title = "Preparando voz neuronal… (toca para cancelar)";
      btn.setAttribute("aria-label", "Cancelar carga de voz");
    } else if (isTarget && activeBachVoiceState === "playing") {
      btn.innerHTML = BACH_PAUSE_ICO_SVG;
      btn.title = "Pausar voz";
      btn.setAttribute("aria-label", "Pausar voz");
    } else if (isTarget && activeBachVoiceState === "paused") {
      btn.innerHTML = BACH_PLAY_ICO_SVG;
      btn.title = "Reanudar voz";
      btn.setAttribute("aria-label", "Reanudar voz");
    } else {
      btn.innerHTML = BACH_SPEAKER_ICO_SVG;
      btn.title = "Escuchar respuesta";
      btn.setAttribute("aria-label", "Escuchar respuesta");
    }
  });
}

function stopActiveBachAudio() {
  if (bachTtsFetchAbortController) {
    try { bachTtsFetchAbortController.abort(); } catch (_) {}
    bachTtsFetchAbortController = null;
  }
  if (currentBachHtmlAudio) {
    try {
      currentBachHtmlAudio.onended = null;
      currentBachHtmlAudio.onerror = null;
      currentBachHtmlAudio.onplay = null;
      currentBachHtmlAudio.onpause = null;
      currentBachHtmlAudio.onloadedmetadata = null;
      currentBachHtmlAudio.pause();
    } catch (_) {}
    currentBachHtmlAudio = null;
  }
  if (currentBachAudioUrl) {
    try { URL.revokeObjectURL(currentBachAudioUrl); } catch (_) {}
    currentBachAudioUrl = null;
  }
  if ("speechSynthesis" in window) {
    window.speechSynthesis.cancel();
  }
  activeBachSpeakingMsgIdx = null;
  activeBachVoiceState = "idle";
  syncBachBubbleVoiceButtons();
  setBach8BitTalkingAnimation(false);
}

function cleanHtmlForTtsReading(htmlMessage) {
  const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
  let clean = decodeBachHtmlEntities(
    String(htmlMessage || "")
      .replace(/<button[\s\S]*?<\/button>/gi, "")
      .replace(/<a[\s\S]*?<\/a>/gi, "")
      .replace(/<small[\s\S]*?<\/small>/gi, "")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/\[[^\]]{3,85}\]/g, " ")
    .replace(/\bOp\.\s*/gi, "Opus ")
    .replace(/\bNo\.\s*/gi, isEn ? "number " : "número ")
    .replace(/\bNúm\.\s*/gi, isEn ? "number " : "número ")
    .replace(/\bpágs?\.\s*/gi, isEn ? "page " : "página ")
    .replace(/\bpág\.\s*/gi, isEn ? "page " : "página ")
    .replace(/\bcc\.\s*/gi, isEn ? "measures " : "compases ")
    .replace(/\bc\.\s*(\d+)/gi, isEn ? "measure $1" : "compás $1")
    .replace(/\bmov\.\s*/gi, isEn ? "movement " : "movimiento ")
    .replace(/\bp\.\s*ej\./gi, isEn ? "for example" : "por ejemplo")
    .replace(/[📜🎼🎸▶🏛️✦💬🔊🎙️↗🌐📖🧭📑🔑❓•★♩♪✓☁]/g, "")
    .replace(/\s+/g, " ")
    .trim();

  if (clean.length > 1350) {
    const sub = clean.slice(0, 1350);
    const lastEnd = Math.max(sub.lastIndexOf(". "), sub.lastIndexOf("! "), sub.lastIndexOf("? "));
    if (lastEnd > 140) clean = sub.slice(0, lastEnd + 1);
  }
  return clean;
}

function splitTextForProgressiveTts(cleanText) {
  const txt = String(cleanText || "").trim();
  if (txt.length <= 130) return [txt];
  const windowStr = txt.slice(0, 130);
  let cut = -1;
  for (const sep of [". ", "! ", "? ", "; ", ": "]) {
    const idx = windowStr.lastIndexOf(sep);
    if (idx >= 45) {
      cut = Math.max(cut, idx + sep.length);
    }
  }
  if (cut < 45) {
    const commaIdx = windowStr.lastIndexOf(", ");
    if (commaIdx >= 55) cut = commaIdx + 2;
  }
  if (cut < 45) {
    const spaceIdx = windowStr.lastIndexOf(" ");
    cut = spaceIdx > 55 ? spaceIdx + 1 : 105;
  }
  const part1 = txt.slice(0, cut).trim();
  const part2 = txt.slice(cut).trim();
  return part2.length > 15 ? [part1, part2] : [txt];
}

function applyBachPlaybackRateToAudio(audio) {
  if (!audio) return;
  const rate = Number(bachTtsRate) || 1.0;
  try {
    audio.defaultPlaybackRate = rate;
    audio.playbackRate = rate;
    audio.preservesPitch = true;
    audio.webkitPreservesPitch = true;
  } catch (_) {}
}

function playCachedOrFetchedBachMp3(audioPayload, mimeType, win, onDoneCallback = null) {
  const audio = getSebastianPersistentAudio();
  try {
    audio.onended = null;
    audio.onerror = null;
    audio.onplay = null;
    audio.onpause = null;
    audio.onloadedmetadata = null;
    audio.pause();
  } catch (_) {}
  if (currentBachAudioUrl) {
    try { URL.revokeObjectURL(currentBachAudioUrl); } catch (_) {}
    currentBachAudioUrl = null;
  }

  let blob = null;
  if (audioPayload instanceof Blob) {
    blob = audioPayload;
  } else if (typeof audioPayload === "string" && audioPayload.length > 0) {
    const binStr = atob(audioPayload);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
    blob = new Blob([bytes], { type: mimeType || "audio/mpeg" });
  }
  if (!blob) {
    stopActiveBachAudio();
    return Promise.resolve();
  }

  const url = URL.createObjectURL(blob);
  currentBachAudioUrl = url;
  audio.muted = false;
  audio.src = url;
  applyBachPlaybackRateToAudio(audio);
  currentBachHtmlAudio = audio;
  audio.onloadedmetadata = () => applyBachPlaybackRateToAudio(audio);
  audio.onplay = () => {
    applyBachPlaybackRateToAudio(audio);
    activeBachVoiceState = "playing";
    syncBachBubbleVoiceButtons();
    setBach8BitTalkingAnimation(true);
  };
  audio.onpause = () => {
    if (!audio.ended && currentBachHtmlAudio === audio && activeBachVoiceState === "playing") {
      activeBachVoiceState = "paused";
      syncBachBubbleVoiceButtons();
      setBach8BitTalkingAnimation(false);
    }
  };
  audio.onended = () => {
    if (typeof onDoneCallback === "function") {
      onDoneCallback();
    } else {
      stopActiveBachAudio();
    }
  };
  audio.onerror = () => stopActiveBachAudio();
  if (win && win.classList.contains("hidden")) {
    stopActiveBachAudio();
    return Promise.resolve();
  }
  return audio.play();
}

async function fetchOrCacheBachTtsChunk(chunkText, voiceId, controller, isContinuation = false) {
  const cacheKey = `${voiceId}::${chunkText}`;
  const cached = bachTtsAudioCache.get(cacheKey);
  if (cached && (cached.audioBlob || cached.audioBase64)) return cached;

  const res = await window.requestBachGptTtsCloud(chunkText, {
    signal: controller.signal,
    voice: voiceId,
    isContinuation
  });
  if (controller.signal.aborted) return null;
  if (res && res.ok && (res.audioBlob || res.audioBase64)) {
    if (bachTtsAudioCache.size >= 24) {
      const oldestKey = bachTtsAudioCache.keys().next().value;
      if (oldestKey) bachTtsAudioCache.delete(oldestKey);
    }
    const entry = {
      audioBlob: res.audioBlob || null,
      audioBase64: res.audioBase64 || null,
      mimeType: res.mimeType || "audio/mpeg"
    };
    bachTtsAudioCache.set(cacheKey, entry);
    return entry;
  }
  return null;
}

async function speakAsBachGpt(htmlMessage, forceReplay = false, msgIndex = null) {
  if (!bachVoiceEnabled && !forceReplay) return;
  const cleanText = cleanHtmlForTtsReading(htmlMessage);
  if (!cleanText) return;

  stopActiveBachAudio();
  const win = document.getElementById("bachGptWindow");
  if (!win || win.classList.contains("hidden")) return;

  activeBachSpeakingMsgIdx = msgIndex;
  activeBachVoiceState = "loading";
  syncBachBubbleVoiceButtons();

  // 1. Voz neuronal progresiva de OpenAI vía Supabase (bloque 1 ultracorto ~95 chars en binario directo + bloque 2 en paralelo)
  if (
    typeof window.requestBachGptTtsCloud === "function" &&
    typeof window.isCadenzaCloudSignedIn === "function" &&
    window.isCadenzaCloudSignedIn() &&
    navigator.onLine !== false
  ) {
    try {
      const controller = new AbortController();
      bachTtsFetchAbortController = controller;
      const chunks = splitTextForProgressiveTts(cleanText);
      const voiceId = bachTtsVoice || "ash";

      const p1 = fetchOrCacheBachTtsChunk(chunks[0], voiceId, controller, false);
      const p2 = chunks.length > 1
        ? fetchOrCacheBachTtsChunk(chunks[1], voiceId, controller, true).catch(() => null)
        : null;

      const firstEntry = await p1;
      if (controller.signal.aborted) return;
      const firstPayload = firstEntry?.audioBlob || firstEntry?.audioBase64;
      if (firstPayload && !win.classList.contains("hidden")) {
        if (p2) {
          await playCachedOrFetchedBachMp3(firstPayload, firstEntry.mimeType, win, async () => {
            if (controller.signal.aborted || win.classList.contains("hidden")) {
              stopActiveBachAudio();
              return;
            }
            const secondEntry = await p2;
            const secondPayload = secondEntry?.audioBlob || secondEntry?.audioBase64;
            if (controller.signal.aborted || win.classList.contains("hidden") || !secondPayload) {
              stopActiveBachAudio();
              return;
            }
            playCachedOrFetchedBachMp3(secondPayload, secondEntry.mimeType, win).catch(() => stopActiveBachAudio());
          });
        } else {
          await playCachedOrFetchedBachMp3(firstPayload, firstEntry.mimeType, win);
        }
        return;
      }
    } catch (_) {
      if (activeBachVoiceState === "idle") return;
      // Fallback limpio a síntesis local del navegador
    }
  }

  // 2. Respaldo gratuito offline del navegador
  if ("speechSynthesis" in window && !win.classList.contains("hidden")) {
    const utter = new SpeechSynthesisUtterance(cleanText);
    const activeLang = typeof window.getCadenzaLang === "function" ? window.getCadenzaLang() : "es";
    utter.lang = activeLang === "en" ? "en-US" : "es-MX";
    try {
      const voices = window.speechSynthesis.getVoices() || [];
      const targetPrefix = activeLang === "en" ? "en" : "es";
      const matchedVoice = voices.find((v) => v && v.lang && v.lang.toLowerCase().startsWith(targetPrefix));
      if (matchedVoice) utter.voice = matchedVoice;
    } catch (_) {}
    utter.pitch = 0.92;
    utter.rate = Math.min(1.6, Math.max(0.8, Number(bachTtsRate) || 1.0));
    utter.onstart = () => {
      activeBachVoiceState = "playing";
      syncBachBubbleVoiceButtons();
      setBach8BitTalkingAnimation(true);
    };
    utter.onend = () => stopActiveBachAudio();
    utter.onerror = () => stopActiveBachAudio();
    window.speechSynthesis.speak(utter);
  } else {
    stopActiveBachAudio();
  }
}

function replaySpecificBachMessage(msgIndex) {
  if (activeBachSpeakingMsgIdx === msgIndex) {
    if (activeBachVoiceState === "loading") {
      stopActiveBachAudio();
      return;
    }
    if (activeBachVoiceState === "playing" && currentBachHtmlAudio) {
      try { currentBachHtmlAudio.pause(); } catch (_) {}
      return;
    }
    if (activeBachVoiceState === "paused" && currentBachHtmlAudio) {
      try {
        currentBachHtmlAudio.playbackRate = bachTtsRate || 1.0;
        currentBachHtmlAudio.play();
      } catch (_) {}
      return;
    }
    if (activeBachVoiceState !== "idle") {
      stopActiveBachAudio();
      return;
    }
  }
  unlockSebastianAudioPlayer();
  const htmlToReplay = bachSpokenMessagesHistory[msgIndex];
  if (htmlToReplay) {
    speakAsBachGpt(htmlToReplay, true, msgIndex);
  }
}

async function copyBachMessageText(msgIndex, btnEl) {
  const html = bachSpokenMessagesHistory[msgIndex] || "";
  const plain = decodeBachHtmlEntities(
    html
      .replace(/<div class="bach-links-stack">[\s\S]*?<\/div>/gi, "")
      .replace(/<div class="bach-stand-actions">[\s\S]*?<\/div>/gi, "")
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(p|li|div)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
  try {
    await navigator.clipboard.writeText(plain);
    if (btnEl) {
      btnEl.classList.add("is-copied");
      setTimeout(() => btnEl.classList.remove("is-copied"), 1400);
    }
  } catch (_) {}
}

function toggleBachVoiceOutput() {
  bachVoiceEnabled = !bachVoiceEnabled;
  saveBachPrefs();
  syncBachVoiceToggleUi();
  if (!bachVoiceEnabled) {
    stopActiveBachAudio();
    if (typeof showPilotBanner === "function") {
      showPilotBanner("Voz neuronal silenciada");
    }
  } else {
    unlockSebastianAudioPlayer();
    playSebastianVoiceChime("ok");
    const vLabel = BACH_TTS_VOICE_META[bachTtsVoice]?.label || "Ash · Maestro";
    if (typeof showPilotBanner === "function") {
      showPilotBanner(`Voz neuronal activa (${vLabel})`);
    }
  }
}

// ENTRADA POR VOZ DEL USUARIO (Micrófono nativo — modo limpio "Escuchando..." sin tipeo intermedio)
let bachVoiceDraftTranscript = "";

function toggleBachSpeechRecognition() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  const micBtn = document.getElementById("bachMicBtn");
  const input = document.getElementById("bachUserInput");
  const composerBar = input?.closest(".bach-chat-input-bar");

  if (!SpeechRec) {
    appendBachMessage(
      "Este navegador no admite dictado directo con micrófono, pero puedes usar el micrófono del teclado de tu teléfono o tablet, o escribir tu consulta.",
      false
    );
    return;
  }

  if (isBachListeningMic && bachSpeechRecognition) {
    bachSpeechRecognition.stop();
    return;
  }

  stopActiveBachAudio();
  if (typeof closeTunerPopoverAndStop === "function") closeTunerPopoverAndStop();
  if (typeof stopActiveListeningIfRunning === "function") stopActiveListeningIfRunning();
  if (isSebastianQuickListening && sebastianQuickRecognition) {
    try { sebastianQuickRecognition.abort(); } catch (_) {}
  }
  unlockSebastianAudioPlayer();
  bachVoiceDraftTranscript = "";

  bachSpeechRecognition = new SpeechRec();
  bachSpeechRecognition.lang = (typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en") ? "en-US" : "es-MX";
  bachSpeechRecognition.interimResults = true;
  bachSpeechRecognition.continuous = false;

  bachSpeechRecognition.onstart = () => {
    isBachListeningMic = true;
    bachVoiceDraftTranscript = "";
    if (micBtn) micBtn.classList.add("listening");
    if (composerBar) composerBar.classList.add("is-voice-listening");
    if (input) {
      input.value = "";
      input.readOnly = true;
      input.placeholder = "Escuchando...";
    }
  };

  bachSpeechRecognition.onresult = (event) => {
    let transcript = "";
    for (let i = 0; i < event.results.length; i++) {
      transcript += event.results[i][0].transcript;
    }
    bachVoiceDraftTranscript = transcript.trim();
  };

  bachSpeechRecognition.onend = () => {
    isBachListeningMic = false;
    if (micBtn) micBtn.classList.remove("listening");
    if (composerBar) composerBar.classList.remove("is-voice-listening");
    if (input) {
      input.readOnly = false;
      updateBachInputPlaceholder();
    }
    const spoken = bachVoiceDraftTranscript.trim();
    bachVoiceDraftTranscript = "";
    if (spoken.length > 0) {
      sendPromptToBach(spoken);
    }
  };

  bachSpeechRecognition.onerror = (ev) => {
    isBachListeningMic = false;
    bachVoiceDraftTranscript = "";
    if (micBtn) micBtn.classList.remove("listening");
    if (composerBar) composerBar.classList.remove("is-voice-listening");
    if (input) {
      input.readOnly = false;
      updateBachInputPlaceholder();
    }
    const errCode = ev && ev.error ? String(ev.error) : "";
    if (errCode && errCode !== "aborted" && typeof showPilotBanner === "function") {
      const msg =
        errCode === "not-allowed" || errCode === "service-not-allowed"
          ? "Permite el acceso al micrófono para dictar a SebastIAn."
          : errCode === "network"
          ? "El dictado por voz necesita conexión a internet en este navegador."
          : errCode === "no-speech"
          ? "No se detectó voz. Intenta hablar de nuevo."
          : "No se pudo iniciar el dictado por voz.";
      showPilotBanner(msg, { duration: 3600 });
    }
  };

  try {
    bachSpeechRecognition.start();
  } catch (err) {
    isBachListeningMic = false;
    if (micBtn) micBtn.classList.remove("listening");
    if (composerBar) composerBar.classList.remove("is-voice-listening");
    if (input) {
      input.readOnly = false;
      updateBachInputPlaceholder();
    }
    if (typeof showPilotBanner === "function") {
      showPilotBanner("No se pudo activar el micrófono. Intenta de nuevo.", { duration: 3200 });
    }
  }
}

// ==========================================================================
// VOZ DIRECTA DESDE CÁPSULA UNIFICADA + PASTILLA HUD + 4 BLINDAJES (V235)
// ==========================================================================
let sebastianQuickRecognition = null;
let isSebastianQuickListening = false;
let sebastianQuickVoiceDraft = "";
let sebastianQuickVoiceCancelled = false;
let sebastianQuickVoiceSilenceTimer = null;
let sebastianVoiceHudTimer = null;
let sebastianVoiceHudUndoFn = null;
let sebastianVoiceHudActionFn = null;
let sebastianVoiceHudExtraActionFn = null;

function playSebastianVoiceChime(kind = "start") {
  if (document.body.classList.contains("mode-concert-active")) return;
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!window._sebastianChimeCtx) window._sebastianChimeCtx = new AudioCtx();
    const ctx = window._sebastianChimeCtx;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    if (kind === "start") {
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.085);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.032, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.15);
    } else if (kind === "ready") {
      // Intervalo cálido de 2 notas (Sol5 → Si5) para respuesta lista en segundo plano
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc.frequency.setValueAtTime(587.33, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.026, now + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);

      osc2.type = "sine";
      osc2.frequency.setValueAtTime(880, now + 0.085);
      gain2.gain.setValueAtTime(0.0001, now + 0.085);
      gain2.gain.linearRampToValueAtTime(0.024, now + 0.105);
      gain2.gain.exponentialRampToValueAtTime(0.0001, now + 0.30);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.085);
      osc2.stop(now + 0.32);
    } else if (kind === "ok") {
      osc.frequency.setValueAtTime(659.25, now);
      osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.09);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.03, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.17);
    } else {
      osc.frequency.setValueAtTime(440, now);
      osc.frequency.exponentialRampToValueAtTime(349.23, now + 0.08);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.022, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.13);
    }
  } catch (_) {}
}

function dismissSebastianVoiceHud() {
  clearTimeout(sebastianVoiceHudTimer);
  sebastianVoiceHudTimer = null;
  sebastianVoiceHudUndoFn = null;
  sebastianVoiceHudActionFn = null;
  sebastianVoiceHudExtraActionFn = null;
  const hud = document.getElementById("sebastianVoiceHud");
  if (hud) {
    hud.classList.add("hidden");
    hud.classList.remove("is-listening", "is-success", "is-muted");
  }
  if (isSebastianQuickListening) {
    cancelSebastianQuickVoice();
  }
}

function showSebastianVoiceHud(text, opts = {}) {
  if (document.body.classList.contains("mode-concert-active")) return;
  const hud = document.getElementById("sebastianVoiceHud");
  const txtEl = document.getElementById("sebastianVoiceHudText");
  const actionsEl = document.getElementById("sebastianVoiceHudActions");
  if (!hud || !txtEl || !actionsEl) return;

  clearTimeout(sebastianVoiceHudTimer);
  sebastianVoiceHudTimer = null;
  sebastianVoiceHudUndoFn = typeof opts.undoFn === "function" ? opts.undoFn : null;
  sebastianVoiceHudActionFn = typeof opts.actionFn === "function" ? opts.actionFn : null;
  sebastianVoiceHudExtraActionFn = typeof opts.extraActionFn === "function" ? opts.extraActionFn : null;

  hud.classList.remove("hidden", "is-listening", "is-success", "is-muted");
  if (opts.state) hud.classList.add(opts.state);
  txtEl.textContent = String(text || "");

  let buttonsHtml = "";
  if (sebastianVoiceHudActionFn && opts.actionLabel) {
    buttonsHtml += `<button type="button" class="svh-action-btn" onclick="runSebastianVoiceHudAction()">${escapeBachHtml(opts.actionLabel)}</button>`;
  }
  if (sebastianVoiceHudExtraActionFn && opts.extraActionLabel) {
    buttonsHtml += `<button type="button" class="svh-action-btn" onclick="runSebastianVoiceHudExtraAction()">${escapeBachHtml(opts.extraActionLabel)}</button>`;
  }
  if (sebastianVoiceHudUndoFn) {
    buttonsHtml += `<button type="button" class="svh-action-btn" onclick="runSebastianVoiceHudUndo()">Deshacer</button>`;
  }
  if (opts.showOpenChat) {
    buttonsHtml += `<button type="button" class="svh-action-btn" onclick="openSebastianChatFromHud()">Abrir chat</button>`;
  }
  actionsEl.innerHTML = buttonsHtml;

  if (opts.autoHideMs && opts.autoHideMs > 0) {
    sebastianVoiceHudTimer = setTimeout(() => {
      hud.classList.add("hidden");
      hud.classList.remove("is-listening", "is-success", "is-muted");
      sebastianVoiceHudUndoFn = null;
      sebastianVoiceHudActionFn = null;
      sebastianVoiceHudExtraActionFn = null;
    }, opts.autoHideMs);
  }
}

function runSebastianVoiceHudAction() {
  const fn = sebastianVoiceHudActionFn;
  dismissSebastianVoiceHud();
  if (typeof fn === "function") {
    try { fn(); } catch (_) {}
  }
}

function runSebastianVoiceHudExtraAction() {
  const fn = sebastianVoiceHudExtraActionFn;
  dismissSebastianVoiceHud();
  if (typeof fn === "function") {
    try { fn(); } catch (_) {}
  }
}

function runSebastianVoiceHudUndo() {
  const fn = sebastianVoiceHudUndoFn;
  sebastianVoiceHudUndoFn = null;
  if (typeof fn === "function") {
    try { fn(); } catch (_) {}
  }
  playSebastianVoiceChime("cancel");
  showSebastianVoiceHud("Cambio deshecho", { state: "is-muted", autoHideMs: 2000 });
}

function openSebastianChatFromHud() {
  dismissSebastianVoiceHud();
  const performerActive = isPerformerViewActive();
  if (performerActive && activeScore) {
    openBachGptSpecificWorkMode(activeScore.id);
  } else {
    openBachGptGeneralMode(false);
  }
  refreshBachSettingsStatus();
}

function cancelSebastianQuickVoice() {
  sebastianQuickVoiceCancelled = true;
  clearTimeout(sebastianQuickVoiceSilenceTimer);
  sebastianQuickVoiceSilenceTimer = null;
  isSebastianQuickListening = false;
  document.getElementById("bachGptFab")?.classList.remove("is-quick-listening");
  if (sebastianQuickRecognition) {
    try { sebastianQuickRecognition.abort(); } catch (_) {
      try { sebastianQuickRecognition.stop(); } catch (__) {}
    }
    sebastianQuickRecognition = null;
  }
}

function extractPlainHudSummaryFromHtml(html, fallback = "Listo") {
  const clean = String(html || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return fallback;
  return clean.length > 54 ? clean.slice(0, 52) + "…" : clean;
}

function openSebastianForContextIfNeeded() {
  const win = document.getElementById("bachGptWindow");
  if (win && !win.classList.contains("hidden")) return;
  if (isPerformerViewActive() && activeScore) {
    openBachGptSpecificWorkMode(activeScore.id);
  } else {
    openBachGptGeneralMode(false);
  }
  refreshBachSettingsStatus();
}

function toggleSebastianQuickVoice(e) {
  if (e) e.stopPropagation();

  // Blindaje 1: cancelar en 1 toque si ya está escuchando
  if (isSebastianQuickListening) {
    cancelSebastianQuickVoice();
    playSebastianVoiceChime("cancel");
    showSebastianVoiceHud("Escucha cancelada", { state: "is-muted", autoHideMs: 1600 });
    return;
  }

  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showSebastianVoiceHud("Dictado no disponible en este navegador", {
      state: "is-muted",
      showOpenChat: true,
      autoHideMs: 3600
    });
    return;
  }

  // Pre-desbloquear AudioContext de Cadenza durante el toque real del usuario (iOS/Android)
  // para que metrónomo y diapasón suenen de inmediato al terminar el dictado.
  if (typeof getPerformerAudioCtx === "function") {
    try {
      const pCtx = getPerformerAudioCtx();
      if (pCtx && pCtx.state === "suspended") pCtx.resume().catch(() => {});
    } catch (_) {}
  }

  // Detener audio del asistente o dictado del chat si estaban activos
  stopActiveBachAudio();
  if (isBachListeningMic && bachSpeechRecognition) {
    try { bachSpeechRecognition.stop(); } catch (_) {}
  }

  // Blindaje 3: pausar el afinador si está usando el micrófono para evitar conflictos en iOS/Android
  if (typeof tunerListening !== "undefined" && tunerListening && typeof stopClipTunerListening === "function") {
    try { stopClipTunerListening(); } catch (_) {}
  }

  sebastianQuickVoiceDraft = "";
  sebastianQuickVoiceCancelled = false;

  const rec = new SpeechRec();
  sebastianQuickRecognition = rec;
  rec.lang = (typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en") ? "en-US" : "es-MX";
  rec.interimResults = true;
  rec.continuous = false;

  const armSilenceTimeout = () => {
    clearTimeout(sebastianQuickVoiceSilenceTimer);
    sebastianQuickVoiceSilenceTimer = setTimeout(() => {
      if (!isSebastianQuickListening) return;
      if (!sebastianQuickVoiceDraft.trim()) {
        cancelSebastianQuickVoice();
        playSebastianVoiceChime("cancel");
        showSebastianVoiceHud("No te escuché · Toca el micrófono", {
          state: "is-muted",
          autoHideMs: 2600
        });
      } else {
        try { rec.stop(); } catch (_) {}
      }
    }, 5800);
  };

  rec.onstart = () => {
    isSebastianQuickListening = true;
    sebastianQuickVoiceDraft = "";
    document.getElementById("bachGptFab")?.classList.add("is-quick-listening");
    playSebastianVoiceChime("start");
    showSebastianVoiceHud("Escuchando...", { state: "is-listening" });
    armSilenceTimeout();
  };

  rec.onresult = (event) => {
    let transcript = "";
    for (let i = 0; i < event.results.length; i++) {
      transcript += event.results[i][0].transcript;
    }
    sebastianQuickVoiceDraft = transcript.trim();
    armSilenceTimeout();
  };

  rec.onerror = (ev) => {
    clearTimeout(sebastianQuickVoiceSilenceTimer);
    sebastianQuickVoiceSilenceTimer = null;
    isSebastianQuickListening = false;
    sebastianQuickRecognition = null;
    document.getElementById("bachGptFab")?.classList.remove("is-quick-listening");
    if (sebastianQuickVoiceCancelled) return;
    const msg = ev?.error === "not-allowed"
      ? "Permite el micrófono en tu navegador"
      : "No te escuché bien · Intenta de nuevo";
    showSebastianVoiceHud(msg, { state: "is-muted", autoHideMs: 2800 });
  };

  rec.onend = async () => {
    clearTimeout(sebastianQuickVoiceSilenceTimer);
    sebastianQuickVoiceSilenceTimer = null;
    isSebastianQuickListening = false;
    sebastianQuickRecognition = null;
    document.getElementById("bachGptFab")?.classList.remove("is-quick-listening");

    if (sebastianQuickVoiceCancelled) {
      sebastianQuickVoiceCancelled = false;
      return;
    }

    const spoken = sebastianQuickVoiceDraft.trim();
    sebastianQuickVoiceDraft = "";

    // Blindaje 4: filtro anti-ruido / anti-gasto ($0 OpenAI si fue ruido o sílaba suelta)
    const alnumCount = spoken.replace(/[^a-zA-Z0-9áéíóúüñÁÉÍÓÚÜÑ]/g, "").length;
    if (alnumCount < 2) {
      playSebastianVoiceChime("cancel");
      showSebastianVoiceHud("No te escuché bien · Intenta de nuevo", {
        state: "is-muted",
        autoHideMs: 2400
      });
      return;
    }

    // Intentar orden local instantánea SIN abrir la ventana de chat
    try {
      const localCmd = await tryHandleSebastianLocalCommand(spoken, { fromQuickVoice: true });
      if (localCmd && localCmd.html) {
        if (localCmd.needsChatOpen) {
          dismissSebastianVoiceHud();
          openSebastianForContextIfNeeded();
          appendUserMessage(spoken, true);
          appendBachMessage(localCmd.html, true, localCmd.spoken || "");
          return;
        }
        // Registrar silenciosamente en el hilo activo por si luego toca "Abrir chat"
        try {
          if (isPerformerViewActive() && activeScore) {
            bachContextMode = "work";
            bachSelectedWorkId = activeScore.id;
          }
          appendUserMessage(spoken, true);
          appendBachMessage(localCmd.html, true, "");
        } catch (_) {}

        playSebastianVoiceChime("ok");
        const summary = localCmd.hudText || extractPlainHudSummaryFromHtml(localCmd.html, "Acción ejecutada");
        showSebastianVoiceHud(summary, {
          state: "is-success",
          undoFn: localCmd.undoFn || null,
          actionLabel: localCmd.actionLabel || "",
          actionFn: localCmd.actionFn || null,
          showOpenChat: !localCmd.actionFn,
          autoHideMs: localCmd.actionFn ? 6000 : 3200
        });
        return;
      }
    } catch (_) {}

    // No fue orden física: es una pregunta musical o de diccionario -> abrir chat y enviar a SebastIAn
    dismissSebastianVoiceHud();
    openSebastianForContextIfNeeded();
    sendPromptToBach(spoken, { skipLocalCommand: true });
  };

  try {
    rec.start();
  } catch (_) {
    isSebastianQuickListening = false;
    sebastianQuickRecognition = null;
    document.getElementById("bachGptFab")?.classList.remove("is-quick-listening");
    showSebastianVoiceHud("No se pudo activar el micrófono", { state: "is-muted", autoHideMs: 2600 });
  }
}

// ==========================================================================
// CONTEXTO VIVO DEL ATRIL, PERFIL MUSICAL Y ENLACES EXTERNOS
// ==========================================================================
function getCurrentBachThreadKey() {
  if (bachContextMode === "work") return `work:${Number(bachSelectedWorkId) || 1}`;
  return bachContextMode;
}

function getBachThreadArray(key) {
  if (!bachThreadMessages[key]) bachThreadMessages[key] = [];
  return bachThreadMessages[key];
}

function getWorkBookmarkList(scoreId, coverOffset = 0) {
  if (typeof studyBookmarks !== "object" || !studyBookmarks || !studyBookmarks[scoreId]) return [];
  const raw = studyBookmarks[scoreId] instanceof Set
    ? [...studyBookmarks[scoreId]]
    : Array.isArray(studyBookmarks[scoreId])
    ? studyBookmarks[scoreId]
    : [];
  return raw
    .map((p) => Number(p) - coverOffset)
    .filter((p) => p > 0)
    .sort((a, b) => a - b);
}

function buildExternalReferenceLinksHtml(work, extraQuery = "") {
  if (!work) return "";
  const title = work.clean || work.title || "";
  const composerShort = (work.composer || "").split("(")[0].trim();
  const baseQuery = `${composerShort} ${title} ${extraQuery}`.trim();
  const enc = encodeURIComponent(baseQuery);
  const imslpEnc = encodeURIComponent(`${title} ${composerShort}`.trim());

  const curated = Array.isArray(work.aiData?.links) ? work.aiData.links.slice(0, 2) : [];
  const links = [
    ...curated,
    { label: `YouTube — Interpretaciones de ${title}`, url: `https://www.youtube.com/results?search_query=${enc}` },
    { label: `Spotify — Grabaciones de referencia`, url: `https://open.spotify.com/search/${enc}` },
    { label: `Apple Music Classical / Web`, url: `https://music.apple.com/search?term=${enc}` },
    { label: `IMSLP — Partituras y ediciones`, url: `https://imslp.org/index.php?search=${imslpEnc}` }
  ];

  // Quitar duplicados por URL
  const seen = new Set();
  const unique = links.filter((l) => {
    if (!l?.url || seen.has(l.url)) return false;
    seen.add(l.url);
    return true;
  }).slice(0, 4);

  return `<div class="bach-links-stack">${unique
    .map(
      (lnk) =>
        `<a href="${escapeBachHtml(lnk.url)}" target="_blank" rel="noopener noreferrer" class="bach-chat-link">${escapeBachHtml(lnk.label)} ↗</a>`
    )
    .join("")}</div>`;
}

function selectRelevantBookExcerpts(query, maxChars = 6200) {
  if (!activeTheoryBook.loaded) return "";
  const chunks = Array.isArray(activeTheoryBook.pageChunks) ? activeTheoryBook.pageChunks : [];
  if (chunks.length === 0) return String(activeTheoryBook.extractedText || "").slice(0, maxChars);

  const terms = String(query || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4);

  if (terms.length === 0) {
    return chunks.map((c) => `[Pág. ${c.page}]: ${c.text}`).join("\n\n").slice(0, maxChars);
  }

  const scored = chunks.map((c, idx) => {
    const norm = c.text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    let score = idx < 2 ? 0.5 : 0; // leve prioridad a portada/índice
    for (const t of terms) {
      if (norm.includes(t)) score += 2;
    }
    return { ...c, score };
  });

  scored.sort((a, b) => b.score - a.score || a.page - b.page);
  const picked = [];
  let total = 0;
  for (const item of scored) {
    const prefix = item.bookTitle ? `[${item.bookTitle} · Pág. ${item.page}]` : `[Pág. ${item.page}]`;
    const entry = `${prefix}: ${item.text}`;
    if (total + entry.length > maxChars && picked.length > 0) break;
    picked.push(item);
    total += entry.length;
  }
  picked.sort((a, b) => (a.bookTitle || "").localeCompare(b.bookTitle || "") || a.page - b.page);
  return picked
    .map((c) => `${c.bookTitle ? `[${c.bookTitle} · Pág. ${c.page}]` : `[Pág. ${c.page}]`}: ${c.text}`)
    .join("\n\n")
    .slice(0, maxChars);
}

async function extractCurrentViewerPageTextExcerpt() {
  try {
    if (!pdfDoc || typeof pdfDoc.getPage !== "function") return "";
    const p = await pdfDoc.getPage(Math.max(1, Number(pageNum) || 1));
    const tc = await p.getTextContent();
    return tc.items.map((it) => it.str).join(" ").replace(/\s+/g, " ").trim().slice(0, 1400);
  } catch (_) {
    return "";
  }
}

async function buildBachContextPayload(userQuestion) {
  const profile =
    typeof window.getCadenzaMusicalProfile === "function"
      ? window.getCadenzaMusicalProfile()
      : { displayName: "", username: "", instrument: "", role: "concertista", institution: "" };

  const payload = {
    action: "chat",
    mode: bachContextMode,
    responseStyle: normalizeBachResponseStyle(bachResponseStyle),
    glossaryQuery: isSebastianGlossaryQuery(userQuestion),
    message: userQuestion,
    profile,
    history: getBachThreadArray(getCurrentBachThreadKey()).slice(-6)
  };

  if (bachContextMode === "work") {
    const work = scores.find((s) => s.id === Number(bachSelectedWorkId)) || activeScore || scores[0];
    if (work) {
      const isCurrentActive = Boolean(activeScore && activeScore.id === work.id);
      const coverOffset = typeof getScoreCoverOffset === "function" ? getScoreCoverOffset(work.id) : 0;
      const rawPage = isCurrentActive ? Number(pageNum) || 1 : 1;
      const displayPage = Math.max(1, rawPage - coverOffset);
      const totalP = Math.max(1, (work.pageCount || 10) - coverOffset);
      const bookmarks = getWorkBookmarkList(work.id, coverOffset);
      const passages = (typeof rehearsalPassagesByScore === "object" && rehearsalPassagesByScore[String(work.id)]) || [];
      const pageTextExcerpt = isCurrentActive ? await extractCurrentViewerPageTextExcerpt() : "";
      const pageNotes = getNotesForWorkPage(work.id, displayPage).map((n) => n.text);

      payload.scoreContext = {
        title: work.clean || work.title || "",
        composer: work.composer || "",
        period: work.period || "",
        group: work.group || "",
        currentPage: displayPage,
        totalPages: totalP,
        isBookmarked: bookmarks.includes(displayPage),
        bookmarks,
        bpm: typeof metroBpm === "number" ? metroBpm : 76,
        studyStatus: work.studyStatus || "En estudio",
        passages,
        pageNotes,
        pageTextExcerpt
      };
    }
  } else if (bachContextMode === "coach") {
    const activeWorks = (Array.isArray(scores) ? scores : [])
      .slice(0, 8)
      .map((s) => ({
        title: s.clean || s.title || "",
        composer: (s.composer || "").split("(")[0].trim(),
        studyStatus: s.studyStatus || "En estudio",
        passagesCount: ((typeof rehearsalPassagesByScore === "object" && rehearsalPassagesByScore[String(s.id)]) || []).length
      }));
    const todayEntry = getTodayCoachEntry();
    const trackerSummary = `Progreso real registrado en Cadenza: hoy ${todayEntry.minutes || 0}/${bachCoachConfig.dailyMinutes || 45} min, racha actual ${computeCoachStreakDays()} días, últimos 7 días ${computeCoachWeeklyMinutes()} min.`;
    payload.coachContext = {
      ...bachCoachConfig,
      recentEvaluation: [trackerSummary, bachCoachConfig.recentEvaluation].filter(Boolean).join(" | "),
      activeWorks
    };
  } else if (bachContextMode === "notebook") {
    payload.notebookContext = {
      title: activeTheoryBook.title || "",
      pages: activeTheoryBook.pages || 0,
      excerpt: selectRelevantBookExcerpts(userQuestion, 6200)
    };
  }

  return payload;
}

// ==========================================================================
// INICIALIZACIÓN Y NAVEGACIÓN DE LOS 4 MODOS DE BACHGPT
// ==========================================================================
function initBachGptWidget() {
  clearLegacyClientAiKeys();
  loadBachPrefs();
  loadLocalNotebookSources();
  const fabIcon = document.getElementById("bachFabIcon");
  const headerAvatar = document.getElementById("bachHeaderAvatar");
  const svg8Bit = build8BitBachSvg(false);
  if (fabIcon) fabIcon.innerHTML = svg8Bit;
  if (headerAvatar) headerAvatar.innerHTML = svg8Bit;
  if ("speechSynthesis" in window) {
    window.speechSynthesis.getVoices();
  }
  syncBachSettingsUi();
  syncBachCoachSummaryUi();
  populateBachWorkSelect();
  updateBachCloudStatusIndicators(null);
  scheduleFirstTimeOnboardingIfNeeded();
}

function closeSebastianNativePickers() {
  ["nbSourcePickerPopover", "bachWorkPickerPopover"].forEach((id) => {
    document.getElementById(id)?.classList.add("hidden");
  });
  ["nbSourcePickerBtn", "bachWorkPickerBtn"].forEach((id) => {
    document.getElementById(id)?.setAttribute("aria-expanded", "false");
  });
}

function toggleBachWorkPicker(e) {
  if (e) e.stopPropagation();
  closeBachToolsMenu();
  closeBachHistoryPopover();
  document.getElementById("nbSourcePickerPopover")?.classList.add("hidden");
  document.getElementById("nbSourcePickerBtn")?.setAttribute("aria-expanded", "false");

  const pop = document.getElementById("bachWorkPickerPopover");
  const btn = document.getElementById("bachWorkPickerBtn");
  if (!pop || !btn) return;
  const willOpen = pop.classList.contains("hidden");
  if (!willOpen) {
    closeSebastianNativePickers();
    return;
  }

  if (!scores.length) {
    pop.innerHTML = `<div class="seb-native-select-empty">Aún no tienes obras importadas.</div>`;
  } else {
    pop.innerHTML = scores
      .map((s) => {
        const isSel = Number(s.id) === Number(bachSelectedWorkId);
        const title = s.clean || s.title || "Partitura";
        const comp = (s.composer || "").split("(")[0].trim();
        return `
          <div class="seb-native-select-row${isSel ? " is-selected" : ""}">
            <button type="button" class="seb-native-select-opt" role="option" aria-selected="${isSel ? "true" : "false"}" onclick="selectBachWorkFromPicker(${Number(s.id)})">
              <span class="seb-native-select-opt-main">
                <span class="seb-native-select-opt-title">${escapeBachHtml(title)}</span>
                ${comp ? `<span class="seb-native-select-opt-meta">${escapeBachHtml(comp)}</span>` : ""}
              </span>
              ${isSel ? `<span class="seb-native-select-check" aria-hidden="true">✓</span>` : ""}
            </button>
          </div>
        `;
      })
      .join("");
  }

  pop.classList.remove("hidden");
  btn.setAttribute("aria-expanded", "true");
}

function selectBachWorkFromPicker(scoreId) {
  closeSebastianNativePickers();
  changeBachConversationWork(scoreId);
}

function populateBachWorkSelect() {
  const sel = document.getElementById("bachWorkSelect");
  const lbl = document.getElementById("bachWorkPickerLabel");
  const btn = document.getElementById("bachWorkPickerBtn");
  if (!scores.length) {
    if (sel) sel.innerHTML = `<option value="">Sin obras importadas</option>`;
    if (lbl) lbl.textContent = "Sin obras importadas";
    if (btn) btn.disabled = true;
    return;
  }
  if (btn) btn.disabled = false;
  if (sel) {
    sel.innerHTML = scores
      .map(
        (s) =>
          `<option value="${s.id}" ${s.id === bachSelectedWorkId ? "selected" : ""}>${escapeBachHtml(s.clean || s.title)} (${escapeBachHtml((s.composer || "").split("(")[0].trim())})</option>`
      )
      .join("");
  }
  const activeW = scores.find((s) => Number(s.id) === Number(bachSelectedWorkId)) || scores[0];
  if (lbl && activeW) {
    const comp = (activeW.composer || "").split("(")[0].trim();
    lbl.textContent = comp ? `${activeW.clean || activeW.title} (${comp})` : (activeW.clean || activeW.title);
  }
}

function updateBachInputPlaceholder() {
  const input = document.getElementById("bachUserInput");
  if (!input) return;
  if (bachContextMode === "work") {
    const work = scores.find((s) => s.id === Number(bachSelectedWorkId)) || scores[0];
    const title = work ? work.clean || work.title : "esta obra";
    input.placeholder = `Pregunta sobre "${title}"...`;
  } else if (bachContextMode === "coach") {
    input.placeholder = "Cuéntame cómo fue tu sesión o qué meta buscas...";
  } else if (bachContextMode === "notebook") {
    input.placeholder = activeTheoryBook.loaded
      ? `Pregunta sobre "${activeTheoryBook.title}"...`
      : "Sube un libro PDF o haz una consulta teórica...";
  } else {
    input.placeholder = "Teoría, historia, técnica o cómo usar Cadenza...";
  }
}

function handleMainBachFabClick() {
  const win = document.getElementById("bachGptWindow");
  if (!win) return;
  if (!win.classList.contains("hidden")) {
    toggleBachGptChat(false);
    return;
  }
  if (bachUnreadBgReply) {
    openSebastianUnreadReply();
    return;
  }
  // Si hay una consulta en curso en segundo plano, reabrir sin destruir la burbuja de carga ni cambiar de pestaña
  if (bachChatAbortController) {
    toggleBachGptChat(true);
    return;
  }
  const performerActive =
    document.getElementById("mode-performer")?.classList.contains("active") ||
    document.body.classList.contains("mode-performer-active");
  if (bachContextMode === "coach") {
    openBachGptCoachMode();
  } else if (bachContextMode === "notebook") {
    openBachGptNotebookMode();
  } else if (bachContextMode === "general" && bachRenderedKey) {
    openBachGptGeneralMode(false);
  } else if (performerActive && activeScore) {
    openBachGptSpecificWorkMode(activeScore.id);
  } else {
    openBachGptGeneralMode(false);
  }
  refreshBachSettingsStatus();
}

function syncBachSideDockUi() {
  const win = document.getElementById("bachGptWindow");
  const btn = document.getElementById("btnBachDockSide");
  const isOpen = Boolean(win && !win.classList.contains("hidden"));
  const canDock = window.innerWidth >= 900 && !document.body.classList.contains("mode-concert-active");
  const activeDock = Boolean(bachSideDocked && isOpen && canDock);

  document.body.classList.toggle("bach-side-docked", activeDock);
  if (btn) {
    btn.classList.toggle("active", Boolean(bachSideDocked));
    btn.title = bachSideDocked
      ? "Volver a ventana flotante"
      : "Fijar como panel lateral (sin tapar la partitura)";
  }
}

function toggleBachSideDock() {
  bachSideDocked = !bachSideDocked;
  saveBachPrefs();
  syncBachSideDockUi();
  // Reajustar suavemente el lienzo de la partitura al nuevo ancho disponible
  setTimeout(() => {
    try {
      window.dispatchEvent(new Event("resize"));
    } catch (_) {}
  }, 180);
}

function openSebastianUnreadReply() {
  const pending = bachUnreadBgReply;
  bachUnreadBgReply = null;
  document.getElementById("bachGptFab")?.classList.remove("has-unread-reply");
  dismissSebastianVoiceHud();
  if (pending && pending.mode === "work" && pending.workId) {
    openBachGptSpecificWorkMode(pending.workId);
  } else if (pending && pending.mode === "coach") {
    openBachGptCoachMode();
  } else if (pending && pending.mode === "notebook") {
    openBachGptNotebookMode();
  } else {
    openBachGptGeneralMode(false);
  }
}

function toggleBachGptChat(forceState) {
  const win = document.getElementById("bachGptWindow");
  if (!win) return;
  const shouldOpen = typeof forceState === "boolean" ? forceState : win.classList.contains("hidden");
  if (shouldOpen) {
    win.classList.remove("hidden");
    bachUnreadBgReply = null;
    const fab = document.getElementById("bachGptFab");
    if (fab) {
      fab.classList.remove("has-unread-reply");
      fab.classList.remove("is-bg-thinking");
    }
    refreshBachSettingsStatus();
  } else {
    win.classList.add("hidden");
    closeSebastianNativePickers();
    closeBachToolsMenu();
    closeBachHistoryPopover();
    stopActiveBachAudio();
    if (isBachListeningMic && bachSpeechRecognition) {
      try { bachSpeechRecognition.abort(); } catch (_) {}
      isBachListeningMic = false;
    }
    // NO abortamos bachChatAbortController al cerrar: SebastIAn termina en segundo plano y avisa discretamente
    if (bachChatAbortController) {
      document.getElementById("bachGptFab")?.classList.add("is-bg-thinking");
    }
  }
  syncBachSideDockUi();
  if (bachSideDocked && window.innerWidth >= 900) {
    setTimeout(() => {
      try { window.dispatchEvent(new Event("resize")); } catch (_) {}
    }, 180);
  }
}

function closeBachToolsMenu() {
  document.getElementById("bachToolsPopover")?.classList.add("hidden");
  document.getElementById("btnBachToolsMenu")?.classList.remove("is-open");
  closeSebastianNativePickers();
}

function toggleBachToolsMenu(e) {
  if (e) e.stopPropagation();
  const pop = document.getElementById("bachToolsPopover");
  const btn = document.getElementById("btnBachToolsMenu");
  if (!pop) return;
  const willOpen = pop.classList.contains("hidden");
  if (!willOpen) {
    closeBachToolsMenu();
    return;
  }

  let items = [];
  const styleLabel = getBachStyleMeta(bachResponseStyle).label;
  if (bachContextMode === "work") {
    items = [
      { label: "Ver compás · Beta (3/día)", action: "closeBachToolsMenu(); startBachVisualCropSelection();" },
      { label: "Diccionario estilístico de atril", action: "closeBachToolsMenu(); promptSebastianGlossaryLookup();" },
      { label: "Armonía y Forma", action: "closeBachToolsMenu(); runCadenzaAiQuickAction('harmony');" },
      { label: "Plan de Ensayo", action: "closeBachToolsMenu(); runCadenzaAiQuickAction('studyplan');" },
      { label: "Técnica y Digitación", action: "closeBachToolsMenu(); runCadenzaAiQuickAction('fingering');" },
      { label: "Audios de referencia y Estilo", action: "closeBachToolsMenu(); runCadenzaAiQuickAction('references');" },
      { label: "Pausa activa y ergonomía (2 min)", action: "closeBachToolsMenu(); openSebastianWellnessStretch();" },
      { label: `Estilo: ${styleLabel} (cambiar)`, action: "closeBachToolsMenu(); cycleSebastianStyleFromMenu();" }
    ];
  } else if (bachContextMode === "coach") {
    items = [
      { label: "Rutina de hoy", action: "closeBachToolsMenu(); runBachCoachAction('today');" },
      { label: "Plan semanal", action: "closeBachToolsMenu(); runBachCoachAction('weekly');" },
      { label: "Evaluar sesión", action: "closeBachToolsMenu(); runBachCoachAction('evaluate');" },
      { label: "Abrir / ocultar Tablero", action: "closeBachToolsMenu(); toggleBachCoachTrackerPanel();" },
      { label: "Ajustar metas diarias", action: "closeBachToolsMenu(); toggleBachCoachParamsForm();" },
      { label: "Pausa activa y ergonomía (2 min)", action: "closeBachToolsMenu(); openSebastianWellnessStretch();" },
      { label: `Estilo: ${styleLabel} (cambiar)`, action: "closeBachToolsMenu(); cycleSebastianStyleFromMenu();" }
    ];
  } else if (bachContextMode === "notebook") {
    items = [
      { label: "Subir libro o tratado PDF", action: "closeBachToolsMenu(); document.getElementById('theoryBookPdfInput').click();" },
      { label: "Resumen estructurado", action: "closeBachToolsMenu(); askBachNotebook('summary');" },
      { label: "Conceptos teóricos clave", action: "closeBachToolsMenu(); askBachNotebook('concepts');" },
      { label: "Preguntas de repaso", action: "closeBachToolsMenu(); askBachNotebook('quiz');" },
      { label: `Estilo: ${styleLabel} (cambiar)`, action: "closeBachToolsMenu(); cycleSebastianStyleFromMenu();" }
    ];
  } else {
    items = [
      { label: "Buscar en mi biblioteca", action: "closeBachToolsMenu(); promptSebastianLibrarySearch();" },
      { label: "Diccionario estilístico de atril", action: "closeBachToolsMenu(); promptSebastianGlossaryLookup();" },
      { label: "Comandos de voz de Cadenza", action: "closeBachToolsMenu(); sendPromptToBach('Comandos de voz');" },
      { label: "Pausa activa y ergonomía (2 min)", action: "closeBachToolsMenu(); openSebastianWellnessStretch();" },
      { label: `Estilo: ${styleLabel} (cambiar)`, action: "closeBachToolsMenu(); cycleSebastianStyleFromMenu();" },
      { label: "Guía visual de Cadenza", action: "closeBachToolsMenu(); startCadenzaOnboardingTour(true);" }
    ];
  }

  pop.innerHTML = items
    .map(
      (it) => `<button type="button" class="bach-tool-menu-item" onclick="${it.action}">${escapeBachHtml(it.label)}</button>`
    )
    .join("");
  pop.classList.remove("hidden");
  if (btn) btn.classList.add("is-open");
}

function setActiveBachTabUi(mode) {
  closeBachToolsMenu();
  document.getElementById("bctxGeneralBtn")?.classList.toggle("active", mode === "general");
  document.getElementById("bctxWorkBtn")?.classList.toggle("active", mode === "work");
  document.getElementById("bctxCoachBtn")?.classList.toggle("active", mode === "coach");
  document.getElementById("bctxNotebookBtn")?.classList.toggle("active", mode === "notebook");

  document.getElementById("cadenzaAiLiveBanner")?.classList.toggle("hidden", mode !== "work");
  document.getElementById("bachCoachBar")?.classList.toggle("hidden", mode !== "coach");
  document.getElementById("bachNotebookBar")?.classList.toggle("hidden", mode !== "notebook");
  document.getElementById("bachQuickPrompts")?.classList.add("hidden");
}

function renderBachThreadOrWelcome(key, welcomeHtml) {
  const box = document.getElementById("bachChatMessages");
  if (!box) return;
  const thread = getBachThreadArray(key);
  if (bachRenderedKey === key && box.children.length > 0) return;

  bachRenderedKey = key;
  box.innerHTML = "";
  if (thread.length === 0) {
    const emptyWrap = document.createElement("div");
    emptyWrap.className = "bach-empty-state";
    emptyWrap.innerHTML = welcomeHtml;
    box.appendChild(emptyWrap);
    if (typeof window.applyCadenzaI18n === "function") {
      try { window.applyCadenzaI18n(emptyWrap); } catch (_) {}
    }
    return;
  }
  for (const item of thread) {
    if (item.role === "user") {
      appendUserMessage(item.content, false);
    } else {
      appendBachMessage(item.html || formatBachMarkdownSafe(item.content), false);
    }
  }
}

function clearCurrentBachConversation() {
  const key = getCurrentBachThreadKey();
  archiveThreadIfNonEmpty(key, bachContextMode, bachSelectedWorkId);
  bachThreadMessages[key] = [];
  bachRenderedKey = "";
  saveBachThreadsToStorage();
  closeBachHistoryPopover();
  if (bachContextMode === "work") openBachGptSpecificWorkMode(bachSelectedWorkId);
  else if (bachContextMode === "coach") openBachGptCoachMode();
  else if (bachContextMode === "notebook") openBachGptNotebookMode();
  else openBachGptGeneralMode(true);
}

function clearAllBachConversations() {
  bachThreadMessages = { general: [], coach: [], notebook: [] };
  bachArchivedConversations = [];
  bachRenderedKey = "";
  try {
    localStorage.removeItem(BACH_THREADS_STORAGE_KEY);
    localStorage.removeItem(BACH_ARCHIVE_STORAGE_KEY);
  } catch (_) {}
  scheduleBachCloudSync();
  closeBachHistoryPopover();
  const box = document.getElementById("bachChatMessages");
  if (box) box.innerHTML = "";
  if (typeof showPilotBanner === "function") {
    showPilotBanner("Historial de SebastIAn borrado ✓");
  }
}

// MODO 1: GENERAL + GUÍA DE CADENZA
function openBachGptGeneralMode(forceReset = false) {
  bachContextMode = "general";
  toggleBachGptChat(true);
  setActiveBachTabUi("general");

  const profile = typeof window.getCadenzaMusicalProfile === "function" ? window.getCadenzaMusicalProfile() : null;
  const instNote = profile?.instrument ? ` · ${profile.instrument}` : "";

  document.getElementById("bachModeTag").textContent = "General";
  document.getElementById("bachCurrentWorkLabel").textContent = `Teoría, historia, técnica y guía de Cadenza${instNote}`;
  updateBachInputPlaceholder();

  const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
  const quick = document.getElementById("bachQuickPrompts");
  if (quick) {
    const pHow = isEn
      ? "Briefly explain how to get the most out of Cadenza (Library, Study Mode, Concert Mode, and shortcuts)."
      : "Explícame brevemente cómo sacar el máximo provecho a Cadenza (Biblioteca, Estudio, Concierto y atajos).";
    const pHarm = isEn
      ? "Give me a practical guide to harmonic analysis and voice leading that I can apply to my repertoire."
      : "Dame una guía práctica de análisis armónico y conducción de voces aplicable a mi repertorio.";
    const pTech = isEn
      ? "Suggest 3 core principles of mindful practice to improve technique and musicality."
      : "Sugiere 3 principios fundamentales de estudio consciente para mejorar técnica y musicalidad.";
    quick.innerHTML = `
      <button type="button" class="bach-chip" onclick="startCadenzaOnboardingTour(true)">${isEn ? "✦ Cadenza visual guide" : "✦ Guía visual de Cadenza"}</button>
      <button type="button" class="bach-chip" onclick="sendPromptToBach('${pHow.replace(/'/g, "\\'")}')">${isEn ? "How to use the App" : "Cómo usar la App"}</button>
      <button type="button" class="bach-chip" onclick="sendPromptToBach('${pHarm.replace(/'/g, "\\'")}')">${isEn ? "Harmony & Theory" : "Armonía y Teoría"}</button>
      <button type="button" class="bach-chip" onclick="sendPromptToBach('${pTech.replace(/'/g, "\\'")}')">${isEn ? "Technique & Practice" : "Técnica y Estudio"}</button>
    `;
  }

  if (forceReset) {
    bachThreadMessages.general = [];
    bachRenderedKey = "";
  }

  const instDisplay = profile?.instrument
    ? (isEn && typeof window.trCadenza === "function" ? window.trCadenza(profile.instrument) : profile.instrument)
    : "";
  const instGreeting = instDisplay
    ? (isEn ? `Tailored to <strong>${escapeBachHtml(instDisplay)}</strong>.` : `Adaptado a <strong>${escapeBachHtml(instDisplay)}</strong>.`)
    : (isEn ? "Your conservatory musical assistant." : "Tu asistente musical de conservatorio.");

  const pHarmChip = isEn
    ? "Give me a practical guide to harmonic analysis and voice leading that I can apply to my repertoire."
    : "Dame una guía práctica de análisis armónico y conducción de voces aplicable a mi repertorio.";
  const pStudyChip = isEn
    ? "Suggest 3 concrete principles of mindful practice to improve technique and musicality."
    : "Sugiere 3 principios concretos de estudio consciente para mejorar técnica y musicalidad.";

  renderBachThreadOrWelcome(
    "general",
    `<div class="bach-empty-title">${isEn ? "What shall we practice today?" : "¿Qué estudiamos hoy?"}</div>
     <div class="bach-empty-sub">${instGreeting}</div>
     <div class="bach-empty-chips">
       <button type="button" class="bach-suggest-chip" onclick="startCadenzaOnboardingTour(true)">${isEn ? "Cadenza visual guide" : "Guía visual de Cadenza"}</button>
       <button type="button" class="bach-suggest-chip" onclick="sendPromptToBach('${pHarmChip.replace(/'/g, "\\'")}')">${isEn ? "Harmony & voice leading" : "Armonía y conducción de voces"}</button>
       <button type="button" class="bach-suggest-chip" onclick="sendPromptToBach('${pStudyChip.replace(/'/g, "\\'")}')">${isEn ? "Practice principles" : "Principios de estudio"}</button>
     </div>`
  );
}

// MODO 2: OBRA EN ATRIL
function openAiForWork(scoreId) {
  openBachGptSpecificWorkMode(scoreId);
}

function openBachGptSpecificWorkMode(scoreId) {
  const targetId = Number(scoreId) || (activeScore ? activeScore.id : 1);
  bachContextMode = "work";
  bachSelectedWorkId = targetId;
  toggleBachGptChat(true);
  setActiveBachTabUi("work");

  populateBachWorkSelect();
  const sel = document.getElementById("bachWorkSelect");
  if (sel) sel.value = String(bachSelectedWorkId);
  syncCadenzaAiLiveBanner(targetId);

  const work = scores.find((s) => s.id === bachSelectedWorkId) || scores[0];
  if (!work) {
    openBachGptGeneralMode();
    return;
  }
  const title = work.clean || work.title;
  const shortComposer = ((work?.composer || "Compositor").split("(")[0]).trim();
  const isCurrentActive = Boolean(activeScore && work && activeScore.id === work.id);
  const coverOffset = work && typeof getScoreCoverOffset === "function" ? getScoreCoverOffset(work.id) : 0;
  const displayPage = isCurrentActive ? Math.max(1, (pageNum || 1) - coverOffset) : 1;

  document.getElementById("bachModeTag").textContent = "Obra";
  document.getElementById("bachCurrentWorkLabel").textContent = `${title} — ${shortComposer} · Pág. ${displayPage}`;
  updateBachInputPlaceholder();

  renderBachThreadOrWelcome(
    `work:${targetId}`,
    `<div class="bach-empty-title">${escapeBachHtml(title)}</div>
     <div class="bach-empty-sub">${escapeBachHtml(work?.composer || shortComposer)} · Pág. ${displayPage}</div>
     <div class="bach-empty-chips">
       <button type="button" class="bach-suggest-chip" onclick="runCadenzaAiQuickAction('harmony')">Armonía y Forma</button>
       <button type="button" class="bach-suggest-chip" onclick="runCadenzaAiQuickAction('studyplan')">Plan de Ensayo</button>
       <button type="button" class="bach-suggest-chip" onclick="runCadenzaAiQuickAction('fingering')">Técnica y Digitación</button>
       <button type="button" class="bach-suggest-chip" onclick="startBachVisualCropSelection()">Ver compás · Beta</button>
     </div>`
  );
}

function changeBachConversationWork(scoreId) {
  openBachGptSpecificWorkMode(Number(scoreId));
}

function syncCadenzaAiLiveBanner(scoreId) {
  const summaryEl = document.getElementById("cadenzaAiLiveSummary");
  if (!summaryEl) return;
  const work = scores.find((s) => s.id === Number(scoreId)) || activeScore || scores[0];
  if (!work) return;
  const isCurrentActive = Boolean(activeScore && activeScore.id === work.id);
  const coverOffset = typeof getScoreCoverOffset === "function" ? getScoreCoverOffset(work.id) : 0;
  const p = isCurrentActive ? Math.max(1, (pageNum || 1) - coverOffset) : 1;
  const totalP = Math.max(1, (work.pageCount || 10) - coverOffset);
  const bpmVal = typeof metroBpm === "number" ? metroBpm : 76;
  const bookmarks = getWorkBookmarkList(work.id, coverOffset);
  const starStr = bookmarks.includes(p) ? " · ★" : "";
  const passages = (typeof rehearsalPassagesByScore === "object" && rehearsalPassagesByScore[String(work.id)]) || [];
  const passageStr = passages.length > 0 ? ` · ${passages.length} pas.` : "";
  summaryEl.textContent = `Pág. ${p}/${totalP}${starStr} · ♩=${bpmVal}${passageStr}`;
  renderSebastianWorkPageNotesUi(work.id, p);
}

function runCadenzaAiQuickAction(actionKey) {
  const work = scores.find((s) => s.id === Number(bachSelectedWorkId)) || activeScore || scores[0];
  if (!work) return;
  const title = work.clean || work.title;
  const coverOffset = typeof getScoreCoverOffset === "function" ? getScoreCoverOffset(work.id) : 0;
  const p = activeScore && activeScore.id === work.id ? Math.max(1, (pageNum || 1) - coverOffset) : 1;
  const bpmVal = typeof metroBpm === "number" ? metroBpm : 76;

  const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
  if (actionKey === "harmony") {
    sendPromptToBach(
      isEn
        ? `Analyze the harmony, formal structure, and phrasing direction of "${title}" (focusing on what's most relevant to page ${p}).`
        : `Analiza la armonía, estructura formal y dirección del fraseo de "${title}" (enfocándote en lo relevante para la página ${p}).`
    );
  } else if (actionKey === "studyplan") {
    sendPromptToBach(
      isEn
        ? `Design a practical practice plan for today on "${title}" (Page ${p}), starting from my current tempo of ${bpmVal} BPM and my saved passages.`
        : `Diseña un plan de ensayo práctico para hoy en "${title}" (Pág. ${p}), partiendo de mi tempo actual de ${bpmVal} BPM y mis pasajes guardados.`
    );
  } else if (actionKey === "fingering") {
    sendPromptToBach(
      isEn
        ? `Give me technique, fingering, and articulation recommendations tailored to my instrument for practicing "${title}" (Page ${p}).`
        : `Dame recomendaciones de técnica, digitación y articulación adaptadas a mi instrumento para estudiar "${title}" (Pág. ${p}).`
    );
  } else if (actionKey === "references") {
    sendPromptToBach(
      isEn
        ? `Explain the historical context, historically informed performance (HIP) criteria, and what details to listen for in reference recordings of "${title}".`
        : `Explica el contexto histórico, criterios de interpretación estilística (HIP) y qué detalles escuchar en grabaciones de referencia de "${title}".`,
      { includeRefLinks: true }
    );
  }
}

// MODO 3: COACH DE ESTUDIO MUSICAL ("FITNESS PARA MÚSICOS")
function openBachGptCoachMode() {
  bachContextMode = "coach";
  toggleBachGptChat(true);
  setActiveBachTabUi("coach");
  syncBachCoachSummaryUi();

  document.getElementById("bachModeTag").textContent = "Coach";
  document.getElementById("bachCurrentWorkLabel").textContent = "Rutinas, metas y seguimiento de estudio";
  updateBachInputPlaceholder();

  renderBachThreadOrWelcome(
    "coach",
    `<div class="bach-empty-title">Coach de Estudio</div>
     <div class="bach-empty-sub">Rutinas, metas y seguimiento con tu repertorio de Cadenza.</div>
     <div class="bach-empty-chips">
       <button type="button" class="bach-suggest-chip" onclick="runBachCoachAction('today')">Rutina de hoy</button>
       <button type="button" class="bach-suggest-chip" onclick="runBachCoachAction('weekly')">Plan semanal</button>
       <button type="button" class="bach-suggest-chip" onclick="runBachCoachAction('evaluate')">Evaluar sesión</button>
     </div>`
  );
}

function runBachCoachAction(actionKey) {
  const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
  const mins = bachCoachConfig.dailyMinutes || 45;
  const goal = bachCoachConfig.goalTitle || (isEn ? "improve my current repertoire" : "mejorar mi repertorio actual");
  if (actionKey === "today") {
    sendPromptToBach(
      isEn
        ? `Design my exact practice routine for today (${mins} minutes), broken into clear blocks to progress toward "${goal}".`
        : `Diseña mi rutina de estudio exacta para hoy (${mins} minutos), repartida por bloques claros para avanzar hacia "${goal}".`
    );
  } else if (actionKey === "weekly") {
    sendPromptToBach(
      isEn
        ? `Organize a weekly plan of short- and medium-term goals (${mins} min/day) integrating my active repertoire and difficult passages.`
        : `Organiza un plan semanal de objetivos a corto y mediano plazo (${mins} min/día) integrando mi repertorio activo y pasajes difíciles.`
    );
  } else if (actionKey === "evaluate") {
    sendPromptToBach(
      isEn
        ? `Give me a brief guided evaluation with 3 concrete questions about my recent practice (tempo, technical cleanliness, and memory) to recalibrate my next routine.`
        : `Hazme una breve evaluación guiada de 3 preguntas concretas sobre mi estudio reciente (tempo, limpieza técnica y memoria) para recalibrar mi siguiente rutina.`
    );
  }
}

// MODO 4: FUENTES PDF — NOTEBOOK PRO EN LA NUBE (MULTI-FUENTE SINCRONIZADA · V238)
const NOTEBOOK_SOURCES_STORAGE_KEY = "cadenza_notebook_sources_v1";
const NOTEBOOK_MAX_SOURCES = 10;
let notebookSourcesLibrary = [];
let selectedNotebookSourceId = "";

function saveLocalNotebookSources() {
  try {
    localStorage.setItem(NOTEBOOK_SOURCES_STORAGE_KEY, JSON.stringify(notebookSourcesLibrary.slice(0, NOTEBOOK_MAX_SOURCES)));
  } catch (_) {}
}

function loadLocalNotebookSources() {
  try {
    const raw = localStorage.getItem(NOTEBOOK_SOURCES_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    if (Array.isArray(parsed)) {
      notebookSourcesLibrary = parsed.slice(0, NOTEBOOK_MAX_SOURCES);
    }
  } catch (_) {
    notebookSourcesLibrary = [];
  }
  if (!selectedNotebookSourceId && notebookSourcesLibrary.length > 0) {
    selectedNotebookSourceId = notebookSourcesLibrary.length > 1 ? "all" : notebookSourcesLibrary[0].id;
  }
  syncActiveTheoryBookFromSelection();
}

function syncActiveTheoryBookFromSelection() {
  if (!Array.isArray(notebookSourcesLibrary) || notebookSourcesLibrary.length === 0) {
    activeTheoryBook = { loaded: false, title: "", pages: 0, pageChunks: [], extractedText: "" };
    selectedNotebookSourceId = "";
    renderNotebookSourceSelectorUi();
    return;
  }

  if (selectedNotebookSourceId === "all" && notebookSourcesLibrary.length > 1) {
    const mergedChunks = [];
    let totalPages = 0;
    for (const src of notebookSourcesLibrary) {
      totalPages += Number(src.pages) || 0;
      const chunks = Array.isArray(src.pageChunks) ? src.pageChunks : [];
      for (const ch of chunks) {
        mergedChunks.push({
          page: Number(ch.page) || 1,
          text: String(ch.text || ""),
          bookTitle: src.title
        });
      }
    }
    activeTheoryBook = {
      loaded: true,
      title: `Todas mis fuentes (${notebookSourcesLibrary.length} PDFs)`,
      pages: totalPages,
      pageChunks: mergedChunks,
      extractedText: mergedChunks.map((c) => `[${c.bookTitle} · Pág. ${c.page}]: ${c.text}`).join("\n\n")
    };
  } else {
    let found = notebookSourcesLibrary.find((s) => s.id === selectedNotebookSourceId);
    if (!found) {
      found = notebookSourcesLibrary[0];
      selectedNotebookSourceId = found.id;
    }
    const chunks = Array.isArray(found.pageChunks) ? found.pageChunks : [];
    activeTheoryBook = {
      loaded: true,
      title: found.title,
      pages: Number(found.pages) || 1,
      pageChunks: chunks,
      extractedText: chunks.map((c) => `[Pág. ${c.page}]: ${c.text}`).join("\n\n")
    };
  }
  renderNotebookSourceSelectorUi();
}

function toggleNotebookSourcePicker(e) {
  if (e) e.stopPropagation();
  closeBachToolsMenu();
  closeBachHistoryPopover();
  document.getElementById("bachWorkPickerPopover")?.classList.add("hidden");
  document.getElementById("bachWorkPickerBtn")?.setAttribute("aria-expanded", "false");

  const pop = document.getElementById("nbSourcePickerPopover");
  const btn = document.getElementById("nbSourcePickerBtn");
  if (!pop || !btn) return;
  const willOpen = pop.classList.contains("hidden");
  if (!willOpen) {
    closeSebastianNativePickers();
    return;
  }

  if (notebookSourcesLibrary.length === 0) {
    pop.innerHTML = `<div class="seb-native-select-empty">Sin fuentes PDF guardadas. Usa <strong>＋ Subir PDF</strong> para agregar tus tratados o apuntes.</div>`;
  } else {
    let html = "";
    if (notebookSourcesLibrary.length > 1) {
      const isAll = selectedNotebookSourceId === "all";
      html += `
        <div class="seb-native-select-row${isAll ? " is-selected" : ""}">
          <button type="button" class="seb-native-select-opt" role="option" aria-selected="${isAll ? "true" : "false"}" onclick="selectNotebookSourceFromPicker('all')">
            <span class="seb-native-select-opt-main">
              <span class="seb-native-select-opt-title">Todas mis fuentes (${notebookSourcesLibrary.length})</span>
              <span class="seb-native-select-opt-meta">Busca en toda tu biblioteca personal</span>
            </span>
            ${isAll ? `<span class="seb-native-select-check" aria-hidden="true">✓</span>` : ""}
          </button>
        </div>
      `;
    }
    const trashSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;
    for (const s of notebookSourcesLibrary) {
      const isSel = selectedNotebookSourceId === s.id;
      const meta = `${s.cloudId ? "☁ Sincronizado · " : ""}${Number(s.pages) || 1} págs.`;
      const safeId = escapeBachHtml(s.id).replace(/'/g, "\\'");
      html += `
        <div class="seb-native-select-row${isSel ? " is-selected" : ""}">
          <button type="button" class="seb-native-select-opt" role="option" aria-selected="${isSel ? "true" : "false"}" onclick="selectNotebookSourceFromPicker('${safeId}')">
            <span class="seb-native-select-opt-main">
              <span class="seb-native-select-opt-title">${escapeBachHtml(s.title)}</span>
              <span class="seb-native-select-opt-meta">${meta}</span>
            </span>
            ${isSel ? `<span class="seb-native-select-check" aria-hidden="true">✓</span>` : ""}
          </button>
          <button type="button" class="seb-native-select-del" onclick="deleteNotebookSourceById('${safeId}', event)" title="Eliminar fuente" aria-label="Eliminar fuente">
            ${trashSvg}
          </button>
        </div>
      `;
    }
    pop.innerHTML = html;
  }

  pop.classList.remove("hidden");
  btn.setAttribute("aria-expanded", "true");
}

function selectNotebookSourceFromPicker(id) {
  closeSebastianNativePickers();
  selectNotebookBookById(id);
}

const NB_PENDING_DELETES_KEY = "cadenza_nb_pending_deletes_v1";

function loadPendingNotebookDeletes() {
  try {
    const arr = JSON.parse(localStorage.getItem(NB_PENDING_DELETES_KEY) || "[]");
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch (_) {
    return [];
  }
}

function savePendingNotebookDeletes(ids) {
  try {
    localStorage.setItem(NB_PENDING_DELETES_KEY, JSON.stringify(Array.from(new Set(ids.map(String))).slice(-40)));
  } catch (_) {}
}

async function deleteNotebookSourceById(sourceId, e) {
  if (e) e.stopPropagation();
  const target = notebookSourcesLibrary.find((s) => s.id === String(sourceId));
  if (!target) return;
  closeSebastianNativePickers();

  if (typeof openCadenzaConfirm === "function") {
    const ok = await openCadenzaConfirm({
      title: "Eliminar fuente",
      message: `¿Deseas eliminar "${target.title}" de tus fuentes de SebastIAn?`,
      confirmLabel: "Eliminar",
      cancelLabel: "Cancelar",
      danger: true
    });
    if (!ok) return;
  }

  notebookSourcesLibrary = notebookSourcesLibrary.filter((s) => s.id !== target.id);
  saveLocalNotebookSources();
  if (selectedNotebookSourceId === target.id) {
    selectedNotebookSourceId = notebookSourcesLibrary.length > 1 ? "all" : (notebookSourcesLibrary[0]?.id || "");
  } else if (notebookSourcesLibrary.length <= 1) {
    selectedNotebookSourceId = notebookSourcesLibrary[0]?.id || "";
  }
  syncActiveTheoryBookFromSelection();
  updateBachInputPlaceholder();

  if (target.cloudId) {
    let deletedCloud = false;
    if (typeof window.deleteCadenzaNotebookSourceCloud === "function" && navigator.onLine !== false) {
      try {
        const res = await window.deleteCadenzaNotebookSourceCloud(target.cloudId);
        deletedCloud = res !== false;
      } catch (_) {}
    }
    if (!deletedCloud) {
      const pending = loadPendingNotebookDeletes();
      pending.push(String(target.cloudId));
      savePendingNotebookDeletes(pending);
    }
  }
  appendBachMessage(
    `<p class="bach-md-p">✓ Fuente <strong>"${escapeBachHtml(target.title)}"</strong> eliminada de tu biblioteca personal.</p>`,
    false
  );
}

function renderNotebookSourceSelectorUi() {
  const sel = document.getElementById("nbSourceSelect");
  const lbl = document.getElementById("nbSourcePickerLabel");
  const btn = document.getElementById("nbSourcePickerBtn");
  const delBtn = document.getElementById("btnDeleteNotebookSource");
  const headerLbl = document.getElementById("bachCurrentWorkLabel");
  if (sel) {
    if (notebookSourcesLibrary.length === 0) {
      sel.innerHTML = `<option value="">Sin fuentes PDF guardadas</option>`;
      sel.disabled = true;
    } else {
      sel.disabled = false;
      let opts = "";
      if (notebookSourcesLibrary.length > 1) {
        opts += `<option value="all"${selectedNotebookSourceId === "all" ? " selected" : ""}>Todas mis fuentes (${notebookSourcesLibrary.length})</option>`;
      }
      for (const s of notebookSourcesLibrary) {
        const cloudMark = s.cloudId ? "☁ " : "";
        opts += `<option value="${escapeBachHtml(s.id)}"${selectedNotebookSourceId === s.id ? " selected" : ""}>${cloudMark}${escapeBachHtml(s.title)} (${Number(s.pages) || 1} págs.)</option>`;
      }
      sel.innerHTML = opts;
    }
  }
  if (lbl) {
    if (notebookSourcesLibrary.length === 0) {
      lbl.textContent = "Sin fuentes PDF guardadas";
    } else if (selectedNotebookSourceId === "all") {
      lbl.textContent = `Todas mis fuentes (${notebookSourcesLibrary.length})`;
    } else {
      const cur = notebookSourcesLibrary.find((s) => s.id === selectedNotebookSourceId) || notebookSourcesLibrary[0];
      const cloudMark = cur && cur.cloudId ? "☁ " : "";
      lbl.textContent = cur ? `${cloudMark}${cur.title} (${Number(cur.pages) || 1} págs.)` : "Seleccionar fuente...";
    }
  }
  if (btn) {
    btn.disabled = notebookSourcesLibrary.length === 0;
  }
  if (delBtn) {
    delBtn.classList.add("hidden");
  }
  if (bachContextMode === "notebook" && headerLbl) {
    headerLbl.textContent = activeTheoryBook.loaded
      ? `${activeTheoryBook.title}`
      : "Notebook Pro · Tus libros y apuntes PDF";
  }
}

function selectNotebookBookById(id) {
  selectedNotebookSourceId = String(id || "");
  syncActiveTheoryBookFromSelection();
  updateBachInputPlaceholder();
}

async function syncNotebookSourcesFromCloud() {
  if (typeof window.listCadenzaNotebookSourcesCloud !== "function") return;
  if (navigator.onLine === false) return;

  // 1. Vaciar eliminaciones pendientes hechas sin conexión antes de leer la nube
  const pendingDeletes = loadPendingNotebookDeletes();
  if (pendingDeletes.length > 0 && typeof window.deleteCadenzaNotebookSourceCloud === "function") {
    const remaining = [];
    for (const cid of pendingDeletes) {
      try {
        const res = await window.deleteCadenzaNotebookSourceCloud(cid);
        if (res === false) remaining.push(cid);
      } catch (_) {
        remaining.push(cid);
      }
    }
    savePendingNotebookDeletes(remaining);
  }
  const blockedIds = new Set(loadPendingNotebookDeletes());

  // 2. Subir a la nube fuentes locales aún no sincronizadas
  if (typeof window.saveCadenzaNotebookSourceCloud === "function") {
    for (const local of notebookSourcesLibrary) {
      if (!local.cloudId) {
        try {
          const saved = await window.saveCadenzaNotebookSourceCloud(local);
          if (saved && saved.id) {
            local.id = String(saved.id);
            local.cloudId = String(saved.id);
          }
        } catch (_) {}
      }
    }
  }

  const rows = await window.listCadenzaNotebookSourcesCloud();
  if (!Array.isArray(rows)) return;

  const mergedByKey = new Map();
  for (const r of rows) {
    if (blockedIds.has(String(r.id))) continue;
    const entry = {
      id: String(r.id),
      cloudId: String(r.id),
      title: String(r.title || "Documento PDF"),
      pages: Number(r.total_pages) || 1,
      pageChunks: Array.isArray(r.page_chunks) ? r.page_chunks : [],
      updatedAt: r.updated_at || new Date().toISOString()
    };
    mergedByKey.set(entry.title.toLowerCase(), entry);
  }
  for (const local of notebookSourcesLibrary) {
    // Conservar fuentes puramente locales (aún sin cloudId); si tenía cloudId y ya no viene de la nube, fue borrada en otro dispositivo
    if (!local.cloudId) {
      const k = String(local.title || "").toLowerCase();
      if (!mergedByKey.has(k)) {
        mergedByKey.set(k, local);
      }
    }
  }

  notebookSourcesLibrary = Array.from(mergedByKey.values()).slice(0, NOTEBOOK_MAX_SOURCES);
  saveLocalNotebookSources();
  if (!selectedNotebookSourceId || (selectedNotebookSourceId !== "all" && !notebookSourcesLibrary.some((s) => s.id === selectedNotebookSourceId))) {
    selectedNotebookSourceId = notebookSourcesLibrary.length > 1 ? "all" : (notebookSourcesLibrary[0]?.id || "");
  }
  syncActiveTheoryBookFromSelection();
}
window.syncNotebookSourcesFromCloud = syncNotebookSourcesFromCloud;

async function deleteSelectedNotebookSource() {
  if (!selectedNotebookSourceId || selectedNotebookSourceId === "all") return;
  const target = notebookSourcesLibrary.find((s) => s.id === selectedNotebookSourceId);
  if (!target) return;

  notebookSourcesLibrary = notebookSourcesLibrary.filter((s) => s.id !== target.id);
  saveLocalNotebookSources();
  selectedNotebookSourceId = notebookSourcesLibrary.length > 1 ? "all" : (notebookSourcesLibrary[0]?.id || "");
  syncActiveTheoryBookFromSelection();
  updateBachInputPlaceholder();

  if (target.cloudId && typeof window.deleteCadenzaNotebookSourceCloud === "function") {
    await window.deleteCadenzaNotebookSourceCloud(target.cloudId);
  }
  appendBachMessage(
    `<p class="bach-md-p">✓ Fuente <strong>"${escapeBachHtml(target.title)}"</strong> eliminada de tu biblioteca personal.</p>`,
    false
  );
}

function openBachGptNotebookMode() {
  bachContextMode = "notebook";
  toggleBachGptChat(true);
  setActiveBachTabUi("notebook");

  document.getElementById("bachModeTag").textContent = "Fuentes";
  renderNotebookSourceSelectorUi();
  updateBachInputPlaceholder();

  if (typeof window.isCadenzaCloudSignedIn === "function" && window.isCadenzaCloudSignedIn()) {
    syncNotebookSourcesFromCloud().catch(() => {});
  }

  renderBachThreadOrWelcome(
    "notebook",
    `<div class="bach-empty-title">Notebook Pro · Fuentes PDF</div>
     <div class="bach-empty-sub">Guarda hasta ${NOTEBOOK_MAX_SOURCES} tratados o apuntes PDF en tu cuenta y consúltalos sincronizados en todos tus dispositivos.</div>
     <div class="bach-empty-chips">
       <button type="button" class="bach-suggest-chip" onclick="document.getElementById('theoryBookPdfInput').click()">＋ Subir libro PDF</button>
       <button type="button" class="bach-suggest-chip" onclick="askBachNotebook('summary')">Resumen</button>
       <button type="button" class="bach-suggest-chip" onclick="askBachNotebook('concepts')">Conceptos clave</button>
     </div>`
  );
}

async function handleTheoryBookUpload(files) {
  if (!files || files.length === 0) return;
  const file = files[0];
  const inp = document.getElementById("theoryBookPdfInput");

  const previewTitle = file.name.replace(/\.pdf$/i, "").trim() || "Documento PDF";
  const willReplaceExisting = notebookSourcesLibrary.some(
    (s) => s.title.toLowerCase() === previewTitle.toLowerCase()
  );
  if (!willReplaceExisting && notebookSourcesLibrary.length >= NOTEBOOK_MAX_SOURCES) {
    if (inp) inp.value = "";
    appendBachMessage(
      `<p class="bach-md-p">Has alcanzado el límite de <strong>${NOTEBOOK_MAX_SOURCES} fuentes guardadas</strong>. Abre el selector de fuentes arriba y elimina una antes de subir otra.</p>`,
      false
    );
    return;
  }

  const headerLbl = document.getElementById("bachCurrentWorkLabel");
  if (headerLbl) headerLbl.textContent = `Analizando "${file.name}"...`;

  const pageChunks = [];
  let totalPages = 1;

  if (window.pdfjsLib) {
    try {
      const buf = await file.arrayBuffer();
      const pdf = await window.pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise;
      totalPages = pdf.numPages;
      const maxPagesToRead = Math.min(totalPages, 40);
      for (let p = 1; p <= maxPagesToRead; p++) {
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        const pageText = content.items.map((it) => it.str).join(" ").replace(/\s+/g, " ").trim();
        if (pageText.length > 15) {
          pageChunks.push({ page: p, text: pageText.slice(0, 1400) });
        }
      }
      if (typeof pdf.destroy === "function") await pdf.destroy();
    } catch (e) {
      console.warn("Error leyendo texto del libro PDF:", e);
    }
  }

  const cleanTitle = file.name.replace(/\.pdf$/i, "").trim() || "Documento PDF";
  const localId = `nb_${Date.now()}`;
  const newEntry = {
    id: localId,
    cloudId: null,
    title: cleanTitle,
    pages: totalPages,
    pageChunks,
    updatedAt: new Date().toISOString()
  };

  // Reemplazar si ya existe uno con el mismo título o agregar al inicio
  const existingIdx = notebookSourcesLibrary.findIndex((s) => s.title.toLowerCase() === cleanTitle.toLowerCase());
  if (existingIdx >= 0) {
    newEntry.cloudId = notebookSourcesLibrary[existingIdx].cloudId || null;
    notebookSourcesLibrary[existingIdx] = newEntry;
  } else {
    notebookSourcesLibrary.unshift(newEntry);
  }

  selectedNotebookSourceId = newEntry.id;
  saveLocalNotebookSources();
  syncActiveTheoryBookFromSelection();
  if (inp) inp.value = "";
  updateBachInputPlaceholder();

  let cloudSynced = false;
  if (typeof window.saveCadenzaNotebookSourceCloud === "function" && typeof window.isCadenzaCloudSignedIn === "function" && window.isCadenzaCloudSignedIn()) {
    const saved = await window.saveCadenzaNotebookSourceCloud(newEntry);
    if (saved && saved.id) {
      newEntry.id = String(saved.id);
      newEntry.cloudId = String(saved.id);
      selectedNotebookSourceId = newEntry.id;
      saveLocalNotebookSources();
      syncActiveTheoryBookFromSelection();
      cloudSynced = true;
    }
  }

  const isSignedInNow = typeof window.isCadenzaCloudSignedIn === "function" && window.isCadenzaCloudSignedIn();
  const syncNote = cloudSynced
    ? " y <strong>sincronizado en tu nube</strong> para todos tus dispositivos"
    : isSignedInNow
    ? " localmente (se sincronizará en tu nube al volver a conectarte)"
    : " localmente (inicia sesión en <strong>Cuenta</strong> para sincronizarlo entre dispositivos)";

  const note =
    pageChunks.length > 0
      ? `He indexado <strong>${pageChunks.length} páginas con texto</strong> de <strong>"${escapeBachHtml(cleanTitle)}"</strong> (${totalPages} págs.)${syncNote}. Puedes consultar solo este libro o elegir <em>Todas mis fuentes</em> arriba.`
      : `Guardé <strong>"${escapeBachHtml(cleanTitle)}"</strong> (${totalPages} págs.)${syncNote}, pero parece un PDF escaneado sin capa de texto seleccionable. Aún puedo ayudarte si me indicas el capítulo o concepto.`;

  appendBachMessage(`<p class="bach-md-p">${note}</p>`, false);
}

function askBachNotebook(action) {
  const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
  if (!activeTheoryBook.loaded) {
    appendBachMessage(
      isEn
        ? `<p class="bach-md-p">First upload a PDF book or treatise using the <strong>＋ Upload PDF</strong> button above.</p>`
        : `<p class="bach-md-p">Primero carga un libro o tratado en PDF con el botón <strong>＋ Subir PDF</strong> de arriba.</p>`,
      false
    );
    return;
  }
  const title = activeTheoryBook.title;
  if (action === "summary") {
    sendPromptToBach(
      isEn
        ? `Write a clear, structured summary of the main ideas in "${title}", citing the available pages.`
        : `Haz un resumen estructurado y claro de las ideas principales del libro "${title}", citando las páginas disponibles.`
    );
  } else if (action === "concepts") {
    sendPromptToBach(
      isEn
        ? `Extract and explain the most important theoretical and musical concepts in "${title}".`
        : `Extrae y explica los conceptos teóricos y musicales más importantes presentes en "${title}".`
    );
  } else if (action === "quiz") {
    sendPromptToBach(
      isEn
        ? `Create 4 conservatory-level study questions based on "${title}" so I can test my understanding.`
        : `Crea 4 preguntas de estudio de nivel conservatorio basadas en "${title}" para autoevaluar mi comprensión.`
    );
  }
}

// ==========================================================================
// MENSAJES, MOTOR DE IA EN LA NUBE Y RESPALDO LOCAL INTELIGENTE
// ==========================================================================
function extractSuggestedBpmsFromText(plainText) {
  const found = [];
  const str = String(plainText || "");
  const patterns = [
    /(?:♩|♪)\s*=\s*(\d{2,3})/gi,
    /\b(\d{2,3})\s*bpm\b/gi
  ];
  for (const rx of patterns) {
    let m;
    while ((m = rx.exec(str)) !== null) {
      const n = parseInt(m[1], 10);
      if (n >= 36 && n <= 220 && !found.includes(n)) {
        found.push(n);
        if (found.length >= 2) return found;
      }
    }
  }
  return found;
}

function buildBachStandActionsHtml(plainText) {
  const txt = String(plainText || "");
  const pills = [];

  // 1) BPM sugerido (hasta 2)
  const bpms = extractSuggestedBpmsFromText(txt).slice(0, 2);
  for (const b of bpms) {
    pills.push(
      `<button type="button" class="bach-stand-action-pill" onclick="applyBachSuggestedBpm(${b})">♩ Fijar metrónomo a ${b} BPM</button>`
    );
  }

  // 2) Afinación histórica sugerida (415 / 432 / 440 / 442 Hz)
  const hzMatch = txt.match(/\b(415|432|440|442)\s*hz\b/i) || (/\bafinaci[oó]n\s+barroca\b/i.test(txt) ? [null, "415"] : null);
  if (hzMatch && hzMatch[1]) {
    const hz = Number(hzMatch[1]);
    pills.push(
      `<button type="button" class="bach-stand-action-pill" onclick="applyBachSuggestedTunerHz(${hz})">♪ Afinador a ${hz} Hz</button>`
    );
  }

  // 3) Marcar página actual con ★ (si hay obra abierta y sugiere marcar/destacar página o pasaje)
  if (
    activeScore &&
    /\b(marcar|señalar|destacar|pasaje\s+dif[ií]cil|p[aá]gina\s+clave|favorit|estrella|★)\b/i.test(txt)
  ) {
    pills.push(
      `<button type="button" class="bach-stand-action-pill" onclick="applyBachMarkCurrentPageStar()">★ Marcar pág. actual</button>`
    );
  }

  // 4) Abrir / iniciar bloque en el Coach (cuando sugiere rutina, sesión o bloque de estudio)
  if (
    bachContextMode !== "coach" &&
    /\b(rutina|plan\s+de\s+(estudio|ensayo)|sesi[oó]n\s+de\s+(estudio|pr[aá]ctica)|bloque\s+de\s+\d+\s*min|coach)\b/i.test(txt)
  ) {
    pills.push(
      `<button type="button" class="bach-stand-action-pill" onclick="applyBachOpenCoachBlock()">⏱ Abrir Coach</button>`
    );
  }

  if (pills.length === 0) return "";
  return `<div class="bach-stand-actions">${pills.slice(0, 4).join("")}</div>`;
}

function applyBachSuggestedTunerHz(hz) {
  const cleanHz = Math.max(415, Math.min(466, parseInt(hz, 10) || 440));
  if (typeof setTunerFreq === "function") {
    setTunerFreq(cleanHz);
  }
  if (typeof showPilotBanner === "function") {
    showPilotBanner(`♪ Afinador ajustado a La ${cleanHz} Hz`);
  }
}

function applyBachMarkCurrentPageStar() {
  if (!activeScore) return;
  if (typeof togglePageBookmark === "function") {
    togglePageBookmark();
  }
  syncCadenzaAiLiveBanner(activeScore.id);
}

function applyBachOpenCoachBlock() {
  if (typeof openBachGptCoachMode === "function") {
    openBachGptCoachMode();
  }
}

function applyBachSuggestedBpm(bpm) {
  const cleanBpm = Math.max(30, Math.min(240, parseInt(bpm, 10) || 76));
  if (typeof setMetronomeBpm === "function") {
    setMetronomeBpm(cleanBpm);
  } else {
    metroBpm = cleanBpm;
  }
  syncCadenzaAiLiveBanner(bachSelectedWorkId);
  if (typeof showPilotBanner === "function") {
    showPilotBanner(`♩ Metrónomo fijado a ${cleanBpm} BPM`);
  }
}

function appendUserMessage(text, recordInThread = true) {
  const box = document.getElementById("bachChatMessages");
  if (!box) return;
  box.querySelector(".bach-empty-state")?.remove();
  const msg = document.createElement("div");
  msg.className = "chat-bubble user-bubble";
  msg.textContent = text;
  box.appendChild(msg);
  box.scrollTop = box.scrollHeight;
  if (recordInThread) {
    getBachThreadArray(getCurrentBachThreadKey()).push({ role: "user", content: text });
    saveBachThreadsToStorage();
  }
}

function appendBachMessage(htmlContent, shouldSpeak = true, recordPlainText = null) {
  const box = document.getElementById("bachChatMessages");
  if (!box) return;
  box.querySelector(".bach-empty-state")?.remove();
  const msgIdx = bachSpokenMessagesHistory.length;
  bachSpokenMessagesHistory.push(htmlContent);

  const wrap = document.createElement("div");
  wrap.className = "bach-msg-row";
  wrap.innerHTML = `
    <div class="bach-mini-8bit">${build8BitBachSvg(false)}</div>
    <div class="chat-bubble bach-bubble">
      <div class="bach-bubble-content">${htmlContent}</div>
      <div class="bach-bubble-actions">
        <button type="button" class="bach-mini-action" onclick="copyBachMessageText(${msgIdx}, this)" title="Copiar respuesta" aria-label="Copiar respuesta">
          <svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
        </button>
        <button type="button" class="bach-mini-action bach-listen-btn" data-msg-idx="${msgIdx}" onclick="replaySpecificBachMessage(${msgIdx})" title="Escuchar respuesta" aria-label="Escuchar respuesta">
          ${BACH_SPEAKER_ICO_SVG}
        </button>
      </div>
    </div>
  `;
  box.appendChild(wrap);
  box.scrollTop = box.scrollHeight;

  if (recordPlainText !== null) {
    getBachThreadArray(getCurrentBachThreadKey()).push({
      role: "assistant",
      content: recordPlainText,
      html: htmlContent
    });
    saveBachThreadsToStorage();
  }
  if (shouldSpeak && bachVoiceEnabled) {
    speakAsBachGpt(htmlContent, false, msgIdx);
  }
}

function appendBachLoadingBubble() {
  const box = document.getElementById("bachChatMessages");
  if (!box) return null;
  const wrap = document.createElement("div");
  wrap.className = "bach-msg-row";
  wrap.innerHTML = `
    <div class="bach-mini-8bit">${build8BitBachSvg(true)}</div>
    <div class="chat-bubble bach-bubble bach-loading-bubble"><em>Analizando en tu atril...</em></div>
  `;
  box.appendChild(wrap);
  box.scrollTop = box.scrollHeight;
  return wrap;
}

function buildLocalFallbackReplyHtml(text, reasonCode, extraLinksHtml = "") {
  const profile = typeof window.getCadenzaMusicalProfile === "function" ? window.getCadenzaMusicalProfile() : {};
  const inst = profile.instrument || "tu instrumento";
  let notice = "";
  if (reasonCode === "AUTH_REQUIRED") {
    notice = `<div class="bach-local-notice">Modo local · <button type="button" class="bach-inline-link" onclick="openCadenzaAuthModal('login')">Inicia sesión</button> para activar IA en la nube.</div>`;
  } else if (reasonCode === "OFFLINE" || reasonCode === "NETWORK_ERROR") {
    notice = `<div class="bach-local-notice">Sin conexión · Respuesta generada en modo local.</div>`;
  } else if (reasonCode === "DAILY_QUOTA_EXCEEDED" || reasonCode === "RATE_LIMITED") {
    notice = `<div class="bach-local-notice">Límite temporal alcanzado · Modo local activo.</div>`;
  } else if (reasonCode === "AI_NOT_CONFIGURED") {
    notice = `<div class="bach-local-notice">IA en la nube pendiente de llave en Supabase · Modo local activo.</div>`;
  }

  if (bachContextMode === "notebook") {
    const snippet = selectRelevantBookExcerpts(text, 420);
    return `${notice}<p class="bach-md-p"><strong>Extracto relevante de "${escapeBachHtml(activeTheoryBook.title || "tu documento")}":</strong></p>
      <p class="bach-md-p">${escapeBachHtml(snippet || "Sube un libro PDF con texto seleccionable para consultar fragmentos directos.")}</p>`;
  }

  if (bachContextMode === "coach") {
    const mins = bachCoachConfig.dailyMinutes || 45;
    const b1 = Math.max(5, Math.round(mins * 0.2));
    const b2 = Math.max(10, Math.round(mins * 0.45));
    const b3 = Math.max(5, mins - b1 - b2);
    return `${notice}<p class="bach-md-p"><strong>Rutina sugerida (${mins} min · ${escapeBachHtml(inst)}):</strong></p>
      <ul class="bach-md-list">
        <li><strong>${b1} min — Calentamiento consciente:</strong> sonido, postura y pulso estable a tempo cómodo.</li>
        <li><strong>${b2} min — Pasajes difíciles:</strong> trabaja por fragmentos cortos en escalera de BPM (+2 BPM cada 4 repeticiones limpias).</li>
        <li><strong>${b3} min — Pasada musical:</strong> enlaza la sección completa cuidando respiración y fraseo.</li>
      </ul>`;
  }

  if (bachContextMode === "work") {
    const work = scores.find((s) => s.id === Number(bachSelectedWorkId)) || activeScore || scores[0];
    const title = work ? work.clean || work.title : "tu obra";
    const coverOffset = work && typeof getScoreCoverOffset === "function" ? getScoreCoverOffset(work.id) : 0;
    const p = activeScore && work && activeScore.id === work.id ? Math.max(1, (pageNum || 1) - coverOffset) : 1;
    const bpmVal = typeof metroBpm === "number" ? metroBpm : 76;
    const theory = work?.aiData?.theory || "Observa la línea del bajo, las cadencias principales y el balance entre melodía y acompañamiento.";
    const perf = work?.aiData?.performance || `Estudia la Pág. ${p} a ${Math.max(40, bpmVal - 10)} BPM cuidando relajación y articulación en ${inst}.`;
    return `${notice}<p class="bach-md-p"><strong>${escapeBachHtml(title)}</strong> (Pág. ${p} · ♩=${bpmVal}):</p>
      <p class="bach-md-p">${escapeBachHtml(theory)}</p>
      <p class="bach-md-p">${escapeBachHtml(perf)}</p>${extraLinksHtml}`;
  }

  const lower = text.toLowerCase();
  const offlineGlossaryHtml = buildOfflineGlossaryReplyHtml(text, notice);
  if (offlineGlossaryHtml) return offlineGlossaryHtml;
  if (lower.includes("app") || lower.includes("cadenza") || lower.includes("funciona") || lower.includes("atajo")) {
    return `${notice}<p class="bach-md-p"><strong>Guía rápida de Cadenza:</strong></p>
      <ul class="bach-md-list">
        <li><strong>Biblioteca:</strong> importa PDFs o carpetas (+), filtra por compositor/periodo/dotación, organiza Programas y edita hojas en el Taller PDF (✂).</li>
        <li><strong>Modo Estudio:</strong> elige entre 5 tonos de papel PDF, anota con lápiz óptico, usa sellos, marcadores ★, metrónomo con escalera y Anotaciones en vivo.</li>
        <li><strong>Modo Concierto:</strong> lectura 100% limpia compatible con pedal Bluetooth.</li>
      </ul>`;
  }

  return `${notice}<p class="bach-md-p">Sobre <strong>"${escapeBachHtml(text)}"</strong> en ${escapeBachHtml(inst)}: analiza primero la estructura tonal y el pulso interno antes de aumentar la velocidad, manteniendo la claridad de voces y una articulación coherente con el estilo de la obra.</p>`;
}

function spanishWordsToDigits(text) {
  let s = String(text || "");
  if (!s) return "";
  s = s.replace(/\bcuatrocientos\s+cuarenta\b/g, "440");
  s = s.replace(/\bcuatrocientos\s+quince\b/g, "415");
  s = s.replace(/\bcuatrocientos\s+treinta\s+y\s+dos\b/g, "432");
  s = s.replace(/\bcuatrocientos\s+cuarenta\s+y\s+dos\b/g, "442");

  const units = {
    uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5,
    seis: 6, siete: 7, ocho: 8, nueve: 9
  };
  const teens = {
    diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
    dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
    veinte: 20, veintiuno: 21, veintiuna: 21, veintidos: 22, veintitres: 23,
    veinticuatro: 24, veinticinco: 25, veintiseis: 26, veintisiete: 27,
    veintiocho: 28, veintinueve: 29
  };
  const tens = {
    treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60,
    setenta: 70, ochenta: 80, noventa: 90
  };

  // Centenas compuestas (100-260): "ciento veinte", "ciento cuarenta y cuatro", "doscientos diez"
  s = s.replace(/\b(doscientos|ciento)\s+(treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)\s+y\s+(uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b/g,
    (_, h, t, u) => String((h === "doscientos" ? 200 : 100) + tens[t] + units[u])
  );
  s = s.replace(/\b(doscientos|ciento)\s+(diez|once|doce|trece|catorce|quince|dieciseis|diecisiete|dieciocho|diecinueve|veinte|veintiuno|veintiuna|veintidos|veintitres|veinticuatro|veinticinco|veintiseis|veintisiete|veintiocho|veintinueve|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)\b/g,
    (_, h, n) => String((h === "doscientos" ? 200 : 100) + (teens[n] ?? tens[n]))
  );
  s = s.replace(/\b(doscientos|ciento)\s+(uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b/g,
    (_, h, u) => String((h === "doscientos" ? 200 : 100) + units[u])
  );
  s = s.replace(/\bdoscientos\b/g, "200");
  s = s.replace(/\bcien\b/g, "100");

  // Decenas + unidad: "setenta y dos" -> "72"
  s = s.replace(/\b(treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)\s+y\s+(uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b/g,
    (_, t, u) => String(tens[t] + units[u])
  );
  // Decenas simples y 10-29
  s = s.replace(/\b(treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)\b/g, (_, t) => String(tens[t]));
  s = s.replace(/\b(diez|once|doce|trece|catorce|quince|dieciseis|diecisiete|dieciocho|diecinueve|veinte|veintiuno|veintiuna|veintidos|veintitres|veinticuatro|veinticinco|veintiseis|veintisiete|veintiocho|veintinueve)\b/g,
    (_, n) => String(teens[n])
  );
  // Unidades solo en contextos numéricos (página, bpm, metrónomo, vista) para no alterar "una obra" o "uno de bach"
  s = s.replace(/\b(pagina|bpm|metronomo|tempo|sube|baja|aumenta|reduce|vista de)\s+(uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b/g,
    (_, ctx, u) => `${ctx} ${units[u]}`
  );
  s = s.replace(/\b(uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\s+(paginas?|bpm|pulsos?)\b/g,
    (_, u, ctx) => `${units[u]} ${ctx}`
  );
  return s;
}

function stripSebastianPoliteFillers(norm) {
  let s = String(norm || "").trim();
  // Quitar vocativos al inicio: "oye sebastian ...", "sebastian ..."
  s = s.replace(/^(?:oye|hola|hey|maestro)?\s*sebastian\s+/i, "");
  // Quitar "por favor" al inicio o al final
  s = s.replace(/^por favor\s+/i, "").replace(/\s+por favor$/i, "");
  // Quitar peticiones corteses solo si van seguidas de un verbo de acción física (no preguntas académicas)
  s = s.replace(
    /^(?:me\s+)?(?:puedes|podrias|quiero|necesito|quisiera)\s+(?=(?:poner|pon|ponme|abrir|abre|cerrar|cierra|activar|activa|desactivar|desactiva|cambiar|cambia|subir|sube|bajar|baja|iniciar|inicia|parar|para|detener|deten|apagar|apaga|encender|enciende|ir|ve|pasar|pasa|saltar|salta|volver|vuelve|regresar|regresa|marcar|marca|guardar|guarda|anotar|anota|borrar|borra|ver|leer|lee|tocar|toca|importar|importa|escanear|escanea|usar|usa)\b)/i,
    ""
  );
  // Normalizar infinitivos iniciales tras quitar "puedes/quiero": "poner el..." -> "pon el..."
  s = s
    .replace(/^poner\b/, "pon")
    .replace(/^abrir\b/, "abre")
    .replace(/^cerrar\b/, "cierra")
    .replace(/^activar\b/, "activa")
    .replace(/^desactivar\b/, "desactiva")
    .replace(/^cambiar\b/, "cambia")
    .replace(/^subir\b/, "sube")
    .replace(/^bajar\b/, "baja")
    .replace(/^iniciar\b/, "inicia")
    .replace(/^parar\b/, "para")
    .replace(/^detener\b/, "deten")
    .replace(/^apagar\b/, "apaga")
    .replace(/^encender\b/, "enciende")
    .replace(/^saltar\b/, "salta")
    .replace(/^pasar\b/, "pasa")
    .replace(/^volver\b/, "vuelve")
    .replace(/^regresar\b/, "regresa")
    .replace(/^marcar\b/, "marca")
    .replace(/^guardar\b/, "guarda")
    .replace(/^anotar\b/, "anota")
    .replace(/^borrar\b/, "borra")
    .replace(/^tocar\b/, "toca")
    .replace(/^usar\b/, "usa");
  return s.trim();
}

function normalizeSebastianCmdText(str) {
  const base = String(str || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[¡!¿?.,;:"'()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return spanishWordsToDigits(base);
}

function findScoreByVoiceQuery(rawQuery) {
  if (!Array.isArray(scores) || scores.length === 0) return null;
  const q = normalizeSebastianCmdText(rawQuery)
    .replace(/^(la|el|los|las|un|una|de|del|con|obra|partitura|pieza|pdf)\s+/g, "")
    .trim();
  if (!q || q.length < 2) return null;

  const tokens = q.split(" ").filter((t) => t.length >= 2 && !["de", "la", "el", "en", "con", "para", "del", "las", "los"].includes(t));
  let best = null;
  let bestScore = 0;

  for (const s of scores) {
    const titleNorm = normalizeSebastianCmdText(s.title || "");
    const compNorm = normalizeSebastianCmdText(s.composer || "");
    const hay = `${titleNorm} ${compNorm}`.trim();
    if (!hay) continue;

    let score = 0;
    if (titleNorm === q) score += 120;
    else if (titleNorm.includes(q)) score += 80;
    else if (hay.includes(q)) score += 60;

    if (tokens.length > 0) {
      let matched = 0;
      for (const tok of tokens) {
        if (titleNorm.includes(tok)) {
          score += 22;
          matched++;
        } else if (compNorm.includes(tok)) {
          score += 14;
          matched++;
        }
      }
      if (matched === tokens.length) score += 25;
    }

    if (score > bestScore) {
      bestScore = score;
      best = s;
    }
  }
  return bestScore >= 22 ? best : null;
}

function closeSebastianFloatingIfNotDocked(hudSummary = "", undoFn = null) {
  const win = document.getElementById("bachGptWindow");
  if (!win || win.classList.contains("hidden")) return;
  const isDocked = document.body.classList.contains("bach-side-docked") && window.innerWidth >= 900;
  if (!isDocked && typeof toggleBachGptChat === "function") {
    setTimeout(() => {
      toggleBachGptChat(false);
      if (hudSummary) {
        showSebastianVoiceHud(hudSummary, {
          state: "is-success",
          undoFn: typeof undoFn === "function" ? undoFn : null,
          showOpenChat: true,
          autoHideMs: 3000
        });
      }
    }, 300);
  }
}

function isPerformerViewActive() {
  return Boolean(
    document.getElementById("mode-performer")?.classList.contains("active") ||
    document.body.classList.contains("mode-performer-active")
  );
}

const SEBASTIAN_OFFLINE_GLOSSARY = {
  morendo: ["Muriendo (italiano)", "Desvanecimiento conjunto de volumen y pulso al cierre de una frase o movimiento.", "Reduce intensidad y cede levemente el tempo sin cortar el sonido de golpe."],
  smorzando: ["Apagándose (italiano)", "Pérdida gradual de energía sonora y agógica, más íntima que un simple diminuendo.", "Disminuye peso y velocidad de ataque manteniendo el timbre cálido."],
  perdendosi: ["Perdiéndose (italiano)", "Sensación de alejamiento hasta casi el silencio absoluto.", "Sostén el apoyo interno mientras llevas la dinámica al límite de lo audible."],
  rubato: ["Robado (italiano)", "Flexibilidad expresiva del pulso que cede y recupera tiempo dentro de la frase.", "Mantén el pulso estructural estable en el acompañamiento y flexibiliza la melodía."],
  "senza rigore": ["Sin rigor estricto (italiano)", "Libertad agógica y declamatoria propia de introducciones o pasajes líricos.", "Prioriza la respiración de la frase sobre la subdivisión mecánica."],
  "sotto voce": ["A media voz (italiano)", "Carácter confidencial y contenido, con tensión expresiva interna.", "Toca suave pero con articulación definida para que no suene vacío."],
  leggiero: ["Ligero (italiano)", "Articulación ágil, despejada y sin pesadez en los acentos.", "Aligera el ataque y evita apoyar en exceso los tiempos débiles."],
  cantabile: ["Cantable (italiano)", "Conducción melódica ligada que imita el fraseo vocal.", "Proyecta la voz principal sobre el acompañamiento cuidando las respiraciones."],
  pesante: ["Pesado (italiano)", "Carácter grave, sólido y con apoyo pleno en cada nota.", "Usa peso completo y separa ligeramente para dar densidad sin perder pulso."],
  marcato: ["Marcado (italiano)", "Énfasis claro en el ataque de cada nota o motivo destacado.", "Define el inicio de cada nota sin endurecer ni acelerar el tempo."],
  tenuto: ["Sostenido (italiano)", "Valor completo de la nota con una leve intención expresiva.", "Respeta toda la duración escrita y evita acortar el final de la figura."],
  espressivo: ["Expresivo (italiano)", "Mayor implicación cantabile, color tímbrico y micro-inflexión de frase.", "Dirige la frase hacia su punto culminante armónico y relaja la resolución."],
  "con fuoco": ["Con fuego (italiano)", "Energía apasionada, impulso rítmico y contraste dinámico marcado.", "Aumenta proyección y claridad rítmica sin perder control técnico."],
  subito: ["De repente (italiano)", "Cambio inmediato de dinámica o carácter sin transición gradual.", "Prepara el cambio físico una fracción antes para que el contraste sea nítido."],
  "mit innigster empfindung": ["Con el sentimiento más íntimo (alemán)", "Indicativo romántico (Schumann/Beethoven) de máxima sinceridad interior sin grandilocuencia.", "Busca un legato cálido, dinámica contenida y fraseo muy vocal."],
  "sehr ruhig": ["Muy tranquilo (alemán)", "Calma estable y respiración amplia, sin apresurar las subdivisiones.", "Siente el pulso en unidades largas y evita micro-aceleraciones."],
  bewegt: ["Movido / agitado (alemán)", "Impulso fluido hacia adelante con carácter vivo.", "Mantén dirección constante hacia los puntos de apoyo de cada frase."],
  langsam: ["Lento (alemán)", "Tempo reposado con peso expresivo en cada armonía.", "Subdivide internamente para sostener la línea sin que se estanque."],
  ausdrucksvoll: ["Lleno de expresión (alemán)", "Equivalente alemán a espressivo, con énfasis en el relieve cantabile.", "Diferencia claramente planos sonoros entre melodía y voces internas."],
  cedant: ["Cediendo (francés)", "Retención sutil y elegante del tempo (frecuente en Debussy y Ravel).", "Abre espacio antes de la nueva armonía sin volverlo pesado."],
  "en retenant": ["Reteniendo (francés)", "Frenado progresivo controlado que prepara una transición o cadencia.", "Gradúa el rallentando de forma pareja hasta el punto de reposo."],
  "tres doux": ["Muy dulce (francés)", "Sonoridad aterciopelada, íntima y transparente.", "Suaviza el ataque y privilegia el color tímbrico sobre el volumen."]
};

function isSebastianGlossaryQuery(rawText) {
  const norm = normalizeSebastianCmdText(rawText);
  return /^(que significa|que quiere decir|significado de|diccionario( musical)?|termino musical|traduce|traduccion de|como se toca|que indica)\s+.{2,}/.test(norm);
}

function buildOfflineGlossaryReplyHtml(rawText, notice = "") {
  if (!isSebastianGlossaryQuery(rawText)) return "";
  const norm = normalizeSebastianCmdText(rawText);
  for (const [term, [tr, style, stand]] of Object.entries(SEBASTIAN_OFFLINE_GLOSSARY)) {
    if (norm.includes(term)) {
      return `${notice}<p class="bach-md-p"><strong>${escapeBachHtml(term)}</strong></p>
        <p class="bach-md-p"><strong>Traducción:</strong> ${escapeBachHtml(tr)}</p>
        <p class="bach-md-p"><strong>Sentido estilístico:</strong> ${escapeBachHtml(style)}</p>
        <p class="bach-md-p"><strong>En el atril ahora:</strong> ${escapeBachHtml(stand)}</p>`;
    }
  }
  return "";
}

function buildSebastianCommandsHelpHtml() {
  return `
    <p class="bach-md-p"><strong>Comandos rápidos de SebastIAn</strong> (ejecución instantánea · sin consumo de IA · funcionan sin internet):</p>
    <ul class="bach-md-list">
      <li><strong>Órdenes compuestas:</strong> Combina varias en una sola frase, ej. <em>"Abre Bach, ve a la página 3 y pon el metrónomo a 66"</em>.</li>
      <li><strong>Metrónomo:</strong> "Pon el metrónomo a 60", "Inicia metrónomo", "Para el metrónomo", "Sube 5 BPM", "Baja 10 BPM", "Activa halo visual".</li>
      <li><strong>Afinador y diapasón:</strong> "Abre el afinador", "Cierra el afinador", "Pon el afinador en 415 / 432 / 440 / 442", "Afinación barroca", "Toca La 440" / "Diapasón".</li>
      <li><strong>Obras y páginas:</strong> "Abre [nombre de tu obra]", "Ve a la página 4", "Página siguiente", "Página anterior", "Marca esta página", "Vuelve a la biblioteca".</li>
      <li><strong>Creación y PDF:</strong> "Abre una hoja en blanco", "Abre el editor de PDF [con obra]", "Abre el escáner", "Importar PDF".</li>
      <li><strong>Vista, apariencia y estilo:</strong> "Modo concierto", "Modo estudio", "Vista de 1/2 páginas", "Modo oscuro/claro", "Papel ocre/textura/mate/blanco/oscuro", "Paleta Atelier/Terracota/Nocturno/Salvia", "Estilo conservatorio/conciso/pedagógico", "Abre configuración".</li>
      <li><strong>Notas dictadas por voz:</strong> "Guarda nota: no acelerar en compás 12", "Ver notas de esta página", "Borra las notas de esta página".</li>
      <li><strong>Bibliotecario inteligente:</strong> "¿Qué obras barrocas tengo?", "Mis obras de Bach", "Ármame un programa con mis obras de Chopin".</li>
      <li><strong>Bienestar:</strong> "Pausa activa" / "Estiramientos".</li>
      <li><strong>Coach:</strong> "Inicia bloque de estudio".</li>
    </ul>
  `;
}

async function tryHandleSingleSebastianCommand(normRaw, rawText, opts = {}) {
  const norm = stripSebastianPoliteFillers(normRaw);
  if (!norm) return null;
  const deferClose = Boolean(opts.deferClose);
  const fromQuickVoice = Boolean(opts.fromQuickVoice);
  const maybeClose = () => {
    if (!deferClose) closeSebastianFloatingIfNotDocked();
  };

  // -1) Cerrar ventana de SebastIAn explícitamente
  if (/^(cierra|oculta|minimiza)\s+(a\s+)?(sebastian|el\s+asistente|el\s+chat)$/.test(norm) || /^cierrate$/.test(norm)) {
    if (typeof toggleBachGptChat === "function") toggleBachGptChat(false);
    return {
      html: `<p class="bach-md-p">✓ Ventana de SebastIAn cerrada.</p>`,
      spoken: "",
      hudText: "✓ SebastIAn minimizado",
      wantsForceClose: true
    };
  }

  // 0) Lista de comandos de voz disponibles
  if (
    /^(comandos( de voz)?|lista de comandos|que comandos|que puedes controlar|que acciones puedes hacer|que funciones puedes operar)/.test(norm)
  ) {
    return {
      html: buildSebastianCommandsHelpHtml(),
      spoken: "Aquí tienes la lista de comandos físicos que puedo operar al instante en Cadenza sin consumir tu cuota.",
      needsChatOpen: true
    };
  }

  // 0.1) BIBLIOTECARIO INTELIGENTE (permite preguntas naturales sobre la biblioteca real del usuario)
  const libRes = tryHandleSebastianLibrarianQuery(norm, rawText);
  if (libRes) {
    libRes.needsChatOpen = true;
    return libRes;
  }

  // Guardia temprana: si es una pregunta musical o académica (ES o EN), dejar que responda SebastIAn IA
  const isQuestionText = String(rawText || "").includes("?");
  const startsInterrogative = /^(por que|porque|como|cual|cuales|que es|que son|que significa|que quiere decir|explicame|explica|analiza|dime sobre|cuentame|quien|cuando|donde|cual es|sugiere|dame una guia|recomiendame|what|why|how|should|could|would|is it|are there|do i|does|did|explain|tell me|suggest|recommend|compare|difference)\b/i.test(norm);

  // 0.2) NOTAS DICTADAS POR VOZ EN LA PÁGINA ACTUAL (solo órdenes explícitas, nunca preguntas musicales)
  const saveNoteMatch = !isQuestionText && !startsInterrogative
    ? String(rawText || "").trim().match(
        /^(?:(?:guarda(?:r)?\s+(?:una\s+)?nota|anota(?:r)?)(?:\s+en\s+esta\s+p[aá]gina)?(?:\s*[:,-]\s*|\s+)|(?:nota|recu[eé]rdame)\s*[:,-]\s*)(.+)$/i
      )
    : null;
  if (saveNoteMatch && saveNoteMatch[1].trim().length >= 3) {
    const work = activeScore || scores.find((s) => s.id === Number(bachSelectedWorkId)) || scores[0];
    if (!work) {
      return { html: `<p class="bach-md-p">Abre o selecciona primero una obra para guardar notas de página.</p>`, spoken: "Abre primero una obra." };
    }
    const coverOffset = typeof getScoreCoverOffset === "function" ? getScoreCoverOffset(work.id) : 0;
    const p = activeScore && activeScore.id === work.id ? Math.max(1, (pageNum || 1) - coverOffset) : 1;
    const noteText = saveNoteMatch[1].trim();
    addSebastianPageNote(work.id, p, noteText);
    bachWorkPageNotesExpanded = true;
    renderSebastianWorkPageNotesUi(work.id, p);
    return {
      html: `<p class="bach-md-p">✓ Nota guardada en <strong>${escapeBachHtml(work.title)}</strong> (Pág. ${p}): <em>“${escapeBachHtml(noteText)}”</em>.</p>`,
      spoken: `Nota guardada en la página ${p}.`
    };
  }

  if (/^(ver|lee|leer|muestra|cuales son|que)\s+(las\s+|mis\s+)?notas(\s+de\s+esta\s+pagina|\s+aqui|\s+tengo)?$/.test(norm)) {
    const work = activeScore || scores.find((s) => s.id === Number(bachSelectedWorkId)) || scores[0];
    if (!work) {
      return { html: `<p class="bach-md-p">No hay ninguna obra seleccionada todavía.</p>`, spoken: "No hay obra seleccionada." };
    }
    const coverOffset = typeof getScoreCoverOffset === "function" ? getScoreCoverOffset(work.id) : 0;
    const p = activeScore && activeScore.id === work.id ? Math.max(1, (pageNum || 1) - coverOffset) : 1;
    const notes = getNotesForWorkPage(work.id, p);
    if (notes.length === 0) {
      return {
        html: `<p class="bach-md-p">Aún no tienes notas dictadas en <strong>${escapeBachHtml(work.title)}</strong> (Pág. ${p}). Puedes decir: <em>"Guarda nota: cuidar articulación en el compás 8"</em>.</p>`,
        spoken: `No tienes notas en la página ${p}.`
      };
    }
    return {
      html: `<p class="bach-md-p"><strong>Notas en ${escapeBachHtml(work.title)} (Pág. ${p}):</strong></p><ul class="bach-md-list">${notes.map((n) => `<li>${escapeBachHtml(n.text)}</li>`).join("")}</ul>`,
      spoken: notes.map((n) => n.text).join(". "),
      needsChatOpen: true
    };
  }

  if (/^(borra|elimina|limpia)\s+(las\s+|mis\s+)?notas(\s+de\s+esta\s+pagina)?$/.test(norm)) {
    const work = activeScore || scores.find((s) => s.id === Number(bachSelectedWorkId)) || scores[0];
    if (work) {
      const coverOffset = typeof getScoreCoverOffset === "function" ? getScoreCoverOffset(work.id) : 0;
      const p = activeScore && activeScore.id === work.id ? Math.max(1, (pageNum || 1) - coverOffset) : 1;
      const deletedList = bachPageNotesByKey[getBachPageNoteKey(work.id, p)] || [];
      if (Array.isArray(deletedList) && deletedList.length > 0) {
        try {
          const prevDel = JSON.parse(localStorage.getItem("cadenza_deleted_page_note_ids_v1") || "[]");
          const merged = Array.from(new Set([...(Array.isArray(prevDel) ? prevDel : []), ...deletedList.map((n) => String(n.id))])).slice(-80);
          localStorage.setItem("cadenza_deleted_page_note_ids_v1", JSON.stringify(merged));
        } catch (_) {}
      }
      delete bachPageNotesByKey[getBachPageNoteKey(work.id, p)];
      saveBachPageNotes();
      renderSebastianWorkPageNotesUi(work.id, p);
      return {
        html: `<p class="bach-md-p">✓ Notas de la <strong>página ${p}</strong> eliminadas.</p>`,
        spoken: `Notas de la página ${p} eliminadas.`
      };
    }
  }

  // 0.3) BIENESTAR Y ERGONOMÍA DEL MÚSICO
  if (/^(pausa activa|estiramientos|bienestar|ergonomia|descanso activo|hacer pausa|pausa de estudio)$/.test(norm)) {
    dismissSebastianWellnessBanner();
    sebastianContinuousStudyMin = 0;
    sebastianWellnessDismissedAtMin = -1;
    return {
      html: buildSebastianWellnessStretchHtml(),
      spoken: "Aquí tienes una pausa activa de dos minutos adaptada a tu instrumento.",
      needsChatOpen: true
    };
  }

  // Guardia: si es una pregunta musical o académica, dejar que responda la IA
  if (startsInterrogative || isQuestionText) {
    return null;
  }

  // 0.5) ESTILO DE MAESTRO DE SEBASTIAN
  const styleMatch = norm.match(/^(?:pon|cambia a|usa|activa)?\s*(?:estilo|modo|tono)\s+(conservatorio|conciso|atril|pedagogico|estudiante)$/);
  if (styleMatch) {
    const rawKey = styleMatch[1];
    const nextKey = rawKey === "conservatorio" ? "conservatory" : (rawKey === "pedagogico" || rawKey === "estudiante") ? "pedagogical" : "concise";
    setBachResponseStyle(nextKey);
    const meta = getBachStyleMeta(nextKey);
    return {
      html: `<p class="bach-md-p">✓ Estilo de SebastIAn cambiado a <strong>${escapeBachHtml(meta.label)}</strong>.</p>`,
      spoken: `Estilo ${meta.label} activado.`
    };
  }

  // 1) METRÓNOMO — BPM específico (anclado para no interceptar preguntas o frases sobre tempo)
  const metroSetMatch = norm.match(
    /^(?:pon|pone|ponme|ajusta|fija|cambia|coloca|inicia|enciende|prende|activa|arranca|toca)?\s*(?:el\s+)?(?:metronomo|tempo|pulso|bpm)\s*(?:a|en)?\s*(\d{2,3})\s*(?:bpm)?$/
  ) || norm.match(/^(\d{2,3})\s*bpm$/);
  if (metroSetMatch) {
    const prevBpm = typeof metroBpm === "number" ? metroBpm : 76;
    const wasPlaying = Boolean(metroIsPlaying);
    const bpm = Math.max(30, Math.min(240, parseInt(metroSetMatch[1], 10)));
    if (typeof setMetronomeBpm === "function") setMetronomeBpm(bpm);
    const onlyAdjust = /\b(ajusta|fija|cambia|coloca)\b/.test(norm);
    if (!onlyAdjust && !metroIsPlaying && typeof toggleMetronomePlay === "function") {
      toggleMetronomePlay();
    }
    const playingTxt = metroIsPlaying ? " y en marcha" : "";
    return {
      html: `<p class="bach-md-p">✓ Metrónomo ajustado a <strong>${bpm} BPM</strong>${playingTxt}.</p>`,
      spoken: `Metrónomo en ${bpm} pulsos por minuto.`,
      hudText: `✓ Metrónomo en ${bpm} BPM${playingTxt}`,
      wantsClose: true,
      undoFn: () => {
        if (typeof setMetronomeBpm === "function") setMetronomeBpm(prevBpm);
        if (metroIsPlaying !== wasPlaying && typeof toggleMetronomePlay === "function") toggleMetronomePlay();
      }
    };
  }

  // Metrónomo — subir / bajar BPM relativo (acepta "sube el metrónomo", "baja 10 bpm", "sube 5 al metrónomo")
  const metroDeltaMatch = norm.match(/\b(sube|aumenta|acelera|baja|reduce|disminuye|frena)\b(?:.*?\b(\d{1,2})\b)?/);
  if (metroDeltaMatch && /\b(metronomo|tempo|bpm|pulso)\b/.test(norm)) {
    const isUp = /^(sube|aumenta|acelera)$/.test(metroDeltaMatch[1]);
    const delta = metroDeltaMatch[2] ? parseInt(metroDeltaMatch[2], 10) : 5;
    const current = typeof metroBpm === "number" ? metroBpm : 76;
    const nextBpm = Math.max(30, Math.min(240, current + (isUp ? delta : -delta)));
    if (typeof setMetronomeBpm === "function") setMetronomeBpm(nextBpm);
    return {
      html: `<p class="bach-md-p">✓ Metrónomo ${isUp ? "subido" : "bajado"} a <strong>${nextBpm} BPM</strong>.</p>`,
      spoken: `Metrónomo en ${nextBpm} BPM.`,
      hudText: `✓ Metrónomo en ${nextBpm} BPM`,
      wantsClose: true,
      undoFn: () => { if (typeof setMetronomeBpm === "function") setMetronomeBpm(current); }
    };
  }

  // Metrónomo — encender / iniciar
  if (/^(inicia|enciende|prende|activa|arranca|empieza|pon|ponme|toca)\s+(el\s+)?metronomo$/.test(norm)) {
    if (!metroIsPlaying && typeof toggleMetronomePlay === "function") {
      toggleMetronomePlay();
    }
    const current = typeof metroBpm === "number" ? metroBpm : 76;
    return {
      html: `<p class="bach-md-p">✓ Metrónomo iniciado a <strong>${current} BPM</strong>.</p>`,
      spoken: `Metrónomo iniciado a ${current} BPM.`
    };
  }

  // Metrónomo — parar / detener / apagar
  if (/^(para|deten|detener|apaga|silencia|pausa|quita|cierra)\s+(el\s+)?metronomo$/.test(norm)) {
    if (metroIsPlaying && typeof toggleMetronomePlay === "function") {
      toggleMetronomePlay();
    }
    if (norm.startsWith("cierra")) {
      document.getElementById("metronomePopover")?.classList.add("hidden");
    }
    return {
      html: `<p class="bach-md-p">✓ Metrónomo detenido.</p>`,
      spoken: "Metrónomo detenido."
    };
  }

  // Metrónomo — abrir panel
  if (/^(abre|muestra)\s+(el\s+)?metronomo$/.test(norm)) {
    if (!isPerformerViewActive() && scores.length > 0 && typeof openScoreById === "function") {
      await openScoreById((activeScore || scores[0]).id, "study", pageNum || 1);
    }
    const pop = document.getElementById("metronomePopover");
    if (pop && pop.classList.contains("hidden") && typeof toggleMetronomePopover === "function") {
      toggleMetronomePopover();
    }
    maybeClose();
    return {
      html: `<p class="bach-md-p">✓ Panel del <strong>Metrónomo</strong> abierto.</p>`,
      spoken: "Metrónomo abierto.",
      wantsClose: true
    };
  }

  // Metrónomo — halo visual (anclado para no interceptar preguntas sobre "halo sonoro")
  if (/^(?:enciende|prende|activa|pon|apaga|quita|desactiva|oculta|alterna)?\s*(?:el\s+)?halo(?:\s+visual)?(?:\s+del\s+metronomo)?$/.test(norm)) {
    const turnOff = /\b(apaga|quita|desactiva|oculta)\b/.test(norm);
    if (typeof toggleMetronomeVisualHalo === "function") {
      toggleMetronomeVisualHalo(!turnOff);
    }
    return {
      html: `<p class="bach-md-p">✓ Halo visual del metrónomo <strong>${turnOff ? "desactivado" : "activado"}</strong>.</p>`,
      spoken: turnOff ? "Halo visual desactivado." : "Halo visual activado."
    };
  }

  // 2) AFINADOR, AFINACIÓN HISTÓRICA (415 / 432 / 440 / 442 Hz) Y DIAPASÓN
  const tunerHzPresetMatch =
    norm.match(/(?:pon|cambia|ajusta|fija|usa|activa|abre)?\s*(?:el\s+)?(?:afinador|diapason|la|afinacion)\s*(?:a|en)?\s*(4\d{2})\s*(?:hz|hercios)?$/) ||
    norm.match(/^afinacion\s+(barroca|historica|verdi|estandar|moderna|orquestal|orquesta)$/);
  if (tunerHzPresetMatch) {
    const rawVal = tunerHzPresetMatch[1];
    let targetHz = 440;
    let labelHz = "440 Hz (estándar)";
    if (rawVal === "barroca" || rawVal === "historica") {
      targetHz = 415;
      labelHz = "415 Hz (barroca)";
    } else if (rawVal === "verdi") {
      targetHz = 432;
      labelHz = "432 Hz";
    } else if (rawVal === "orquestal" || rawVal === "orquesta") {
      targetHz = 442;
      labelHz = "442 Hz (orquestal)";
    } else if (rawVal === "estandar" || rawVal === "moderna") {
      targetHz = 440;
      labelHz = "440 Hz (estándar)";
    } else {
      targetHz = Math.max(415, Math.min(466, parseInt(rawVal, 10) || 440));
      labelHz = targetHz === 415 ? "415 Hz (barroca)" : targetHz === 442 ? "442 Hz (orquestal)" : `${targetHz} Hz`;
    }
    const prevHz = typeof tunerHz === "number" ? tunerHz : 440;
    if (typeof setTunerFreq === "function") setTunerFreq(targetHz);
    maybeClose();
    return {
      html: `<p class="bach-md-p">✓ Referencia del afinador ajustada a <strong>La ${labelHz}</strong>.</p>`,
      spoken: `Afinador en ${targetHz} hercios.`,
      hudText: `✓ Afinador: La ${labelHz}`,
      wantsClose: true,
      undoFn: () => { if (typeof setTunerFreq === "function") setTunerFreq(prevHz); }
    };
  }

  if (/^(apaga|para|deten|silencia|quita)\s+(el\s+)?(diapason|la 440|tono de referencia|tono)$/.test(norm)) {
    if (typeof stopTunerForkTone === "function") stopTunerForkTone();
    return {
      html: `<p class="bach-md-p">✓ Diapasón silenciado.</p>`,
      spoken: "Diapasón silenciado.",
      hudText: "✓ Diapasón silenciado",
      wantsClose: true
    };
  }
  if (/^(toca|suena|pon|ponme|dame|activa|enciende|abre)?\s*(el\s+|un\s+)?(diapason|la 440|la|tono la 440|tono de referencia)$/.test(norm)) {
    if (typeof toggleTunerForkTone === "function") toggleTunerForkTone();
    const curHz = typeof tunerHz === "number" ? tunerHz : 440;
    return {
      html: `<p class="bach-md-p">✓ Diapasón <strong>La ${curHz} Hz</strong> alternado.</p>`,
      spoken: "",
      hudText: `✓ Diapasón La ${curHz} Hz`,
      wantsClose: true
    };
  }
  if (/^(cierra|apaga|deten|para|quita|oculta)\s+(el\s+)?afinador$/.test(norm)) {
    if (typeof closeTunerPopoverAndStop === "function") closeTunerPopoverAndStop();
    return {
      html: `<p class="bach-md-p">✓ Afinador cerrado.</p>`,
      spoken: "Afinador cerrado.",
      hudText: "✓ Afinador cerrado",
      wantsClose: true
    };
  }
  if (/^(abre|enciende|prende|activa|pon|ponme|muestra)\s+(el\s+)?afinador$/.test(norm)) {
    if (!isPerformerViewActive() && scores.length > 0 && typeof openScoreById === "function") {
      await openScoreById((activeScore || scores[0]).id, "study", pageNum || 1);
    }
    const openTunerSafe = () => {
      const pop = document.getElementById("tunerPopover");
      if (pop && pop.classList.contains("hidden") && typeof toggleTunerPopover === "function") {
        toggleTunerPopover();
      }
    };
    // Si vino de voz, esperar 320ms para que el navegador libere el micrófono del dictado antes de abrir el afinador
    if (fromQuickVoice) {
      setTimeout(openTunerSafe, 320);
    } else {
      openTunerSafe();
    }
    maybeClose();
    return {
      html: `<p class="bach-md-p">✓ <strong>Afinador</strong> abierto y escuchando.</p>`,
      spoken: "",
      hudText: "✓ Afinador abierto",
      wantsClose: true
    };
  }

  // 3) CREACIÓN Y TALLER PDF (anclado para no interceptar preguntas sobre papel pautado)
  if (/^(?:abre|crea|crear|pon|quiero)?\s*(?:una?\s+)?(?:hoja en blanco|documento nuevo|nueva hoja|nueva partitura|partitura en blanco|papel pautado|hoja pautada|crear documento)$/.test(norm)) {
    if (typeof openNewDocumentModal === "function") openNewDocumentModal();
    maybeClose();
    return {
      html: `<p class="bach-md-p">✓ Abriendo <strong>Hoja en blanco / Nuevo documento</strong>.</p>`,
      spoken: "Abriendo hoja en blanco.",
      hudText: "✓ Abriendo Hoja en blanco",
      wantsClose: true
    };
  }

  if (/^(abre|inicia|pon|activa)?\s*(el\s+)?escaner(\s+pdf|\s+de\s+partituras)?$/.test(norm) || /^escanear?\s+(una\s+)?(partitura|hoja|pdf)$/.test(norm)) {
    if (typeof openPdfScanModal === "function") openPdfScanModal("workshop");
    maybeClose();
    return {
      html: `<p class="bach-md-p">✓ Abriendo el <strong>Escáner de partituras</strong>.</p>`,
      spoken: "Escáner abierto.",
      hudText: "✓ Escáner abierto",
      wantsClose: true
    };
  }

  if (/^(importa|importar|sube|subir|anade|anadir|agrega|agregar)\s+(un\s+|una\s+)?(pdf|partitura)$/.test(norm)) {
    // En móviles/Chrome, el navegador puede bloquear input.click() desde un callback de voz asíncrono;
    // lo intentamos y además mostramos un botón directo en la pastilla por si se requiere 1 toque.
    if (!fromQuickVoice && typeof triggerSinglePdfImport === "function") {
      try { triggerSinglePdfImport(); } catch (_) {}
    }
    return {
      html: `<p class="bach-md-p">✓ Toca para elegir tu archivo PDF: <button type="button" class="bach-inline-act-btn" onclick="triggerSinglePdfImport()">Elegir PDF</button></p>`,
      spoken: "Toca Elegir PDF para seleccionar tu archivo.",
      hudText: "Listo para importar PDF",
      actionLabel: "Elegir PDF",
      actionFn: () => { if (typeof triggerSinglePdfImport === "function") triggerSinglePdfImport(); },
      wantsClose: true
    };
  }

  const pdfEditorMatch = norm.match(/^(?:abre|abrir|edita|editar|pon)\s+(?:el\s+)?(?:editor|taller)(?:\s+de)?\s+pdf(?:\s+(?:con|de|para)\s+(.+))?$/);
  if (pdfEditorMatch) {
    const query = (pdfEditorMatch[1] || "").trim();
    let target = query ? findScoreByVoiceQuery(query) : activeScore || scores[0];
    if (!target) {
      return {
        html: `<p class="bach-md-p">No encontré ninguna obra que coincida con <strong>"${escapeBachHtml(query)}"</strong> en tu biblioteca.</p>`,
        spoken: "No encontré esa obra en tu biblioteca."
      };
    }
    if (typeof openPdfModalById === "function") {
      await openPdfModalById(target.id);
    }
    maybeClose();
    return {
      html: `<p class="bach-md-p">✓ Abriendo <strong>Taller PDF</strong> con <strong>${escapeBachHtml(target.title)}</strong>.</p>`,
      spoken: `Abriendo el editor de PDF con ${target.title}.`,
      wantsClose: true
    };
  }

  // 4) NAVEGACIÓN DE PÁGINAS, MARCADORES Y BIBLIOTECA
  if (/^(vuelve|volver|ve|ir|regresa|regresar|abre)\s+(a\s+)?(la\s+)?biblioteca$/.test(norm)) {
    if (typeof switchMode === "function") switchMode("library");
    maybeClose();
    return {
      html: `<p class="bach-md-p">✓ De vuelta en tu <strong>Biblioteca</strong>.</p>`,
      spoken: "Volviendo a la biblioteca.",
      wantsClose: true
    };
  }

  if (/^(pagina siguiente|siguiente pagina|siguiente|pasa(r)?( la| de)? pagina|avanza(r)?( la| de)? pagina|avanza)$/.test(norm)) {
    if (!isPerformerViewActive() || !activeScore) {
      return { html: `<p class="bach-md-p">Abre primero una partitura para pasar de página.</p>`, spoken: "Abre primero una partitura." };
    }
    const prevPage = pageNum || 1;
    const step = layoutIdx === 1 ? 2 : 1;
    if (typeof jumpToPage === "function") await jumpToPage(prevPage + step);
    return {
      html: `<p class="bach-md-p">✓ Página <strong>${pageNum}</strong>.</p>`,
      spoken: `Página ${pageNum}.`,
      hudText: `✓ Página ${pageNum}`,
      wantsClose: true,
      undoFn: () => { if (typeof jumpToPage === "function") jumpToPage(prevPage); }
    };
  }

  if (/^(pagina anterior|anterior pagina|anterior|atras|regresa(r)?( una| la| de)? pagina|retrocede(r)?( una| la| de)? pagina)$/.test(norm)) {
    if (!isPerformerViewActive() || !activeScore) {
      return { html: `<p class="bach-md-p">Abre primero una partitura para cambiar de página.</p>`, spoken: "Abre primero una partitura." };
    }
    const prevPage = pageNum || 1;
    const step = layoutIdx === 1 ? 2 : 1;
    if (typeof jumpToPage === "function") await jumpToPage(Math.max(1, prevPage - step));
    return {
      html: `<p class="bach-md-p">✓ Página <strong>${pageNum}</strong>.</p>`,
      spoken: `Página ${pageNum}.`,
      hudText: `✓ Página ${pageNum}`,
      wantsClose: true,
      undoFn: () => { if (typeof jumpToPage === "function") jumpToPage(prevPage); }
    };
  }

  const pageJumpMatch = norm.match(/^(?:ve a|ir a|salta a|pasa a|abre)?\s*(?:la\s+)?pagina\s+(\d{1,4})$/);
  if (pageJumpMatch) {
    if (!isPerformerViewActive() || !activeScore) {
      return { html: `<p class="bach-md-p">Abre primero una partitura para ir a una página específica.</p>`, spoken: "Abre primero una partitura." };
    }
    const prevPage = pageNum || 1;
    const targetPage = Math.max(1, parseInt(pageJumpMatch[1], 10));
    if (typeof jumpToPage === "function") await jumpToPage(targetPage);
    return {
      html: `<p class="bach-md-p">✓ Saltando a la <strong>página ${pageNum}</strong>.</p>`,
      spoken: `Página ${pageNum}.`,
      hudText: `✓ Página ${pageNum}`,
      wantsClose: true,
      undoFn: () => { if (typeof jumpToPage === "function") jumpToPage(prevPage); }
    };
  }

  if (/^(marca|marcar|pon estrella|agrega marcador|guarda marcador|quita estrella|desmarca)\s*(en\s+)?(esta\s+)?(pagina)?$/.test(norm)) {
    if (!isPerformerViewActive() || !activeScore) {
      return { html: `<p class="bach-md-p">Abre una partitura en Modo Estudio para marcar una página.</p>`, spoken: "Abre primero una partitura." };
    }
    if (typeof togglePageBookmark === "function") togglePageBookmark();
    return {
      html: `<p class="bach-md-p">✓ Marcador ★ actualizado en la <strong>página ${pageNum}</strong>.</p>`,
      spoken: `Marcador actualizado en la página ${pageNum}.`
    };
  }

  // 5) MODOS DE LECTURA Y APARIENCIA
  if (/^(pon|activa|cambia a|ve a|abre|entra a|ir a)?\s*modo concierto$/.test(norm)) {
    if (!activeScore && scores.length > 0 && typeof openScoreById === "function") {
      await openScoreById(scores[0].id, "concert", 1);
    } else if (typeof switchMode === "function") {
      switchMode("performer", { targetPerfState: "concert" });
    }
    if (!deferClose && typeof toggleBachGptChat === "function") setTimeout(() => toggleBachGptChat(false), 320);
    return {
      html: `<p class="bach-md-p">✓ Activando <strong>Modo Concierto</strong> (pantalla limpia).</p>`,
      spoken: "Modo concierto activado.",
      wantsForceClose: true
    };
  }

  if (/^(pon|activa|cambia a|ve a|abre|entra a|ir a)?\s*modo estudio$/.test(norm)) {
    if (!activeScore && scores.length > 0 && typeof openScoreById === "function") {
      await openScoreById(scores[0].id, "study", 1);
    } else if (typeof switchMode === "function") {
      switchMode("performer", { targetPerfState: "study" });
    }
    return {
      html: `<p class="bach-md-p">✓ Activando <strong>Modo Estudio</strong>.</p>`,
      spoken: "Modo estudio activado."
    };
  }

  if (/^(vista de |pon |cambia a )?(1|una) pagina$/.test(norm) || /^pagina individual$/.test(norm)) {
    if (typeof setPageLayoutMode === "function") await setPageLayoutMode(0);
    return {
      html: `<p class="bach-md-p">✓ Vista cambiada a <strong>1 página</strong>.</p>`,
      spoken: "Vista de una página."
    };
  }

  if (/^(vista de |pon |cambia a )?(2|dos) paginas$/.test(norm) || /^doble pagina$/.test(norm)) {
    if (typeof setPageLayoutMode === "function") await setPageLayoutMode(1);
    return {
      html: `<p class="bach-md-p">✓ Vista cambiada a <strong>2 páginas</strong>.</p>`,
      spoken: "Vista de dos páginas."
    };
  }

  if (/^(pon|activa|cambia a)?\s*(modo|tema) oscuro$/.test(norm)) {
    const wasDark = document.body.classList.contains("theme-dark");
    if (typeof setThemeMode === "function") setThemeMode("dark");
    return {
      html: `<p class="bach-md-p">✓ <strong>Modo oscuro</strong> activado.</p>`,
      spoken: "Modo oscuro activado.",
      hudText: "✓ Modo oscuro activado",
      wantsClose: true,
      undoFn: wasDark ? null : () => { if (typeof setThemeMode === "function") setThemeMode("light"); }
    };
  }

  if (/^(pon|activa|cambia a)?\s*(modo|tema) claro$/.test(norm)) {
    const wasDark = document.body.classList.contains("theme-dark");
    if (typeof setThemeMode === "function") setThemeMode("light");
    return {
      html: `<p class="bach-md-p">✓ <strong>Modo claro</strong> activado.</p>`,
      spoken: "Modo claro activado.",
      hudText: "✓ Modo claro activado",
      wantsClose: true,
      undoFn: wasDark ? () => { if (typeof setThemeMode === "function") setThemeMode("dark"); } : null
    };
  }

  const paperMatch = norm.match(/^(?:pon|cambia(?:\s+el)?|usa|activa)?\s*(?:el\s+)?papel(?:\s+pdf)?(?:\s+a|\s+en)?\s+(blanco|textura|ocre|mate|oscuro)$/);
  if (paperMatch) {
    const prevPaper = document.body.dataset.pdfPaper || "white";
    const map = { blanco: "white", textura: "texture", ocre: "ochre", mate: "matte", oscuro: "dark" };
    const mode = map[paperMatch[1]];
    if (mode && typeof setPdfPaperMode === "function") setPdfPaperMode(mode);
    return {
      html: `<p class="bach-md-p">✓ Papel PDF cambiado a <strong>${paperMatch[1]}</strong>.</p>`,
      spoken: `Papel ${paperMatch[1]} activado.`,
      hudText: `✓ Papel PDF: ${paperMatch[1]}`,
      wantsClose: true,
      undoFn: () => { if (typeof setPdfPaperMode === "function") setPdfPaperMode(prevPaper); }
    };
  }

  const paletteMatch = norm.match(/^(?:pon|cambia(?:\s+a)?|usa|activa)?\s*(?:la\s+)?paleta\s+(atelier|oro|terracota|piedra|nocturno|plata|salvia)(?:\s+y\s+(?:oro|piedra|plata|papel\s+mate))?$/);
  if (paletteMatch) {
    const prevPal = (typeof CADENZA_PALETTES !== "undefined" && CADENZA_PALETTES.find((p) => document.body.classList.contains(p))) || "palette-atelier";
    const k = paletteMatch[1];
    const pMap = {
      atelier: ["palette-atelier", "Atelier & Oro"],
      oro: ["palette-atelier", "Atelier & Oro"],
      terracota: ["palette-terracotta", "Terracota & Piedra"],
      piedra: ["palette-terracotta", "Terracota & Piedra"],
      nocturno: ["palette-nocturne", "Nocturno & Plata"],
      plata: ["palette-nocturne", "Nocturno & Plata"],
      salvia: ["palette-sage", "Salvia & Papel Mate"]
    };
    const [cls, lbl] = pMap[k];
    if (typeof setPalette === "function") setPalette(cls, null, lbl);
    return {
      html: `<p class="bach-md-p">✓ Paleta cambiada a <strong>${lbl}</strong>.</p>`,
      spoken: `Paleta ${lbl} activada.`,
      hudText: `✓ Paleta ${lbl}`,
      wantsClose: true,
      undoFn: () => { if (typeof setPalette === "function") setPalette(prevPal, null, null); }
    };
  }

  if (/^(cierra|oculta)\s+(la\s+)?(configuracion|ajustes|preferencias)$/.test(norm)) {
    if (typeof toggleSettingsDrawer === "function") toggleSettingsDrawer(false);
    return {
      html: `<p class="bach-md-p">✓ Configuración cerrada.</p>`,
      spoken: "Configuración cerrada.",
      hudText: "✓ Configuración cerrada",
      wantsClose: true
    };
  }

  if (/^(abre|muestra)\s+(la\s+)?(configuracion|ajustes|preferencias)$/.test(norm)) {
    if (typeof toggleSettingsDrawer === "function") toggleSettingsDrawer(true);
    maybeClose();
    return {
      html: `<p class="bach-md-p">✓ Abriendo <strong>Configuración</strong>.</p>`,
      spoken: "Configuración abierta.",
      wantsClose: true
    };
  }

  // 6) COACH — iniciar bloque de estudio
  if (/^(inicia|empieza|arranca|pon)\s+(el\s+)?(bloque|temporizador|rutina)(\s+de\s+estudio)?$/.test(norm)) {
    const entry = typeof getTodayCoachEntry === "function" ? getTodayCoachEntry() : null;
    const blocks = Array.isArray(entry?.blocks) ? entry.blocks : [];
    const doneSet = new Set(Array.isArray(entry?.doneIds) ? entry.doneIds : []);
    const nextIdx = blocks.findIndex((b) => !doneSet.has(b.id));
    if (nextIdx >= 0 && typeof toggleCoachBlockTimer === "function") {
      const blk = blocks[nextIdx];
      if (typeof openBachGptCoachMode === "function") openBachGptCoachMode();
      toggleCoachBlockTimer(nextIdx, blk.minutes || 15, blk.id);
      return {
        html: `<p class="bach-md-p">✓ Temporizador iniciado para <strong>${escapeBachHtml(blk.label || "Bloque de estudio")}</strong> (${blk.minutes || 15} min).</p>`,
        spoken: `Temporizador iniciado para ${blk.label || "tu bloque de estudio"}.`
      };
    }
    return {
      html: `<p class="bach-md-p">Todos tus bloques de estudio de hoy ya están completados. ¡Gran trabajo!</p>`,
      spoken: "Todos tus bloques de estudio de hoy ya están completados."
    };
  }

  // 7) ABRIR OBRA POR NOMBRE / COMPOSITOR
  const openScoreMatch = norm.match(/^(?:abre|abrir|pon|ponme|carga|cargar|muestra)\s+(?:la\s+obra\s+|la\s+partitura\s+|el\s+pdf\s+)?(.+)$/);
  if (openScoreMatch) {
    const query = openScoreMatch[1].trim();
    const matched = findScoreByVoiceQuery(query);
    if (matched && typeof openScoreById === "function") {
      await openScoreById(matched.id, "study", 1);
      maybeClose();
      return {
        html: `<p class="bach-md-p">✓ Abriendo <strong>${escapeBachHtml(matched.title)}</strong>${matched.composer ? ` (${escapeBachHtml(matched.composer)})` : ""} en Modo Estudio.</p>`,
        spoken: `Abriendo ${matched.title}.`,
        wantsClose: true
      };
    }
  }

  return null;
}

function translateEnglishSebastianCmd(norm) {
  let s = String(norm || "");
  if (!s) return s;
  const rules = [
    [/^(?:save|add)\s+(?:a\s+)?note(?:\s+on\s+this\s+page)?\s*[:,-]?\s*(.+)$/i, "guardar nota: $1"],
    [/^(?:show|read|view|list)\s+(?:my\s+)?notes(?:\s+on\s+this\s+page)?$/i, "ver mis notas"],
    [/^(?:clear|delete|remove)\s+(?:my\s+)?notes(?:\s+on\s+this\s+page)?$/i, "borrar mis notas"],
    [/^(?:active\s+break|stretches|stretch|wellness|take\s+a\s+break)$/i, "pausa activa"],
    [/^(?:voice\s+commands|commands|help\s+commands)$/i, "comandos de voz"],
    [/\b(?:go to|jump to|open)\s+page\s+(\d+)\b/gi, "ir a pagina $1"],
    [/\bpage\s+(\d+)\b/gi, "pagina $1"],
    [/\b(?:next page|turn page)\b/gi, "pagina siguiente"],
    [/\b(?:previous page|prev page|last page|back page)\b/gi, "pagina anterior"],
    [/\b(?:two|2)\s+pages?\b/gi, "2 paginas"],
    [/\b(?:one|1|single)\s+page\b/gi, "1 pagina"],
    [/\b(?:increase|raise|speed up)\s+(?:the\s+)?(?:metronome|tempo|bpm)(?:\s+by)?\s*(\d{1,2})?\b/gi, "sube el metronomo $1"],
    [/\b(?:decrease|lower|slow down)\s+(?:the\s+)?(?:metronome|tempo|bpm)(?:\s+by)?\s*(\d{1,2})?\b/gi, "baja el metronomo $1"],
    [/\b(?:start|play|turn on)\s+(?:the\s+)?metronome\b/gi, "iniciar metronomo"],
    [/\b(?:stop|pause|turn off)\s+(?:the\s+)?metronome\b/gi, "detener metronomo"],
    [/\bmetronome\s+(?:at\s+|to\s+)?(\d{2,3})\b/gi, "metronomo a $1"],
    [/\b(?:set\s+)?tempo\s+(?:at\s+|to\s+)?(\d{2,3})\b/gi, "metronomo a $1"],
    [/\bmetronome\b/gi, "metronomo"],
    [/\b(?:baroque|historical)\s+tuning\b/gi, "afinacion barroca"],
    [/\b(?:orchestral|orchestra)\s+tuning\b/gi, "afinacion orquestal"],
    [/\b(?:standard|modern)\s+tuning\b/gi, "afinacion estandar"],
    [/\b(?:stop|mute|turn off)\s+(?:the\s+)?tuning\s+fork\b/gi, "apaga el diapason"],
    [/\b(?:play|start|turn on)?\s*(?:the\s+)?tuning\s+fork\b/gi, "toca el diapason"],
    [/\b(?:open|start|turn on)\s+(?:the\s+)?tuner\b/gi, "abrir afinador"],
    [/\b(?:close|stop|turn off)\s+(?:the\s+)?tuner\b/gi, "cerrar afinador"],
    [/\btuner\s+(?:at\s+|to\s+)?(\d{3})\b/gi, "afinador a $1"],
    [/\btuner\b/gi, "afinador"],
    [/\bdark\s+mode\b/gi, "modo oscuro"],
    [/\blight\s+mode\b/gi, "modo claro"],
    [/\bconcert\s+mode\b/gi, "modo concierto"],
    [/\bstudy\s+mode\b/gi, "modo estudio"],
    [/\b(?:go to|open)\s+library\b/gi, "abrir biblioteca"],
    [/\bopen\s+settings\b/gi, "abrir configuracion"],
    [/\bclose\s+settings\b/gi, "cerrar configuracion"],
    [/\bclose\s+sebastian\b/gi, "cerrar sebastian"],
    [/\bbookmark\s+(?:this\s+)?page\b/gi, "marcar pagina"],
    [/^open\s+(.+)$/i, "abrir $1"]
  ];
  for (let i = 0; i < rules.length; i++) {
    s = s.replace(rules[i][0], rules[i][1]);
  }
  return s.replace(/\s+/g, " ").trim();
}

function localizeSebastianLocalTextEn(str) {
  if (!str || typeof str !== "string") return str;
  return str
    .replace(/Metrónomo ajustado a <strong>(\d+) BPM<\/strong> y en marcha/g, "Metronome set to <strong>$1 BPM</strong> and running")
    .replace(/Metrónomo ajustado a <strong>(\d+) BPM<\/strong>/g, "Metronome set to <strong>$1 BPM</strong>")
    .replace(/Metrónomo en (\d+) BPM y en marcha/g, "Metronome at $1 BPM and running")
    .replace(/Metrónomo en (\d+) BPM/g, "Metronome set to $1 BPM")
    .replace(/Metrónomo en (\d+) pulsos por minuto/g, "Metronome set to $1 BPM")
    .replace(/Metrónomo subido a <strong>(\d+) BPM<\/strong>/g, "Metronome increased to <strong>$1 BPM</strong>")
    .replace(/Metrónomo bajado a <strong>(\d+) BPM<\/strong>/g, "Metronome decreased to <strong>$1 BPM</strong>")
    .replace(/Metrónomo detenido/g, "Metronome stopped")
    .replace(/Metrónomo iniciado a <strong>(\d+) BPM<\/strong>/g, "Metronome started at <strong>$1 BPM</strong>")
    .replace(/Metrónomo iniciado/g, "Metronome started")
    .replace(/Metrónomo abierto/g, "Metronome opened")
    .replace(/Metrónomo cerrado/g, "Metronome closed")
    .replace(/Referencia del afinador ajustada a <strong>La ([^<]+)<\/strong>/g, "Tuner reference set to <strong>A $1</strong>")
    .replace(/Afinador:\s*La\s*(\d+\s*Hz[^<"]*)/g, "Tuner: A $1")
    .replace(/Diapasón silenciado/g, "Tuning fork muted")
    .replace(/Diapasón <strong>La (\d+) Hz<\/strong> alternado/g, "Tuning fork <strong>A $1 Hz</strong> toggled")
    .replace(/Diapasón La (\d+) Hz/g, "Tuning fork A $1 Hz")
    .replace(/Afinador cerrado/g, "Tuner closed")
    .replace(/Afinador abierto/g, "Tuner opened")
    .replace(/Saltando a la página (\d+)/g, "Jumping to page $1")
    .replace(/De vuelta en tu Biblioteca/g, "Back in your Library")
    .replace(/Marcador ★ actualizado en la página (\d+)/g, "Bookmark ★ updated on page $1")
    .replace(/Nota guardada en la página (\d+)/g, "Note saved on page $1")
    .replace(/Nota guardada en/g, "Note saved on")
    .replace(/Abriendo Hoja en blanco/g, "Opening Blank sheet")
    .replace(/Hoja en blanco \/ Nuevo documento/g, "Blank sheet / New document")
    .replace(/Escáner abierto/g, "Scanner opened")
    .replace(/Listo para importar PDF/g, "Ready to import PDF")
    .replace(/Página (\d+)/g, "Page $1")
    .replace(/Pág\.\s*(\d+)/g, "Page $1")
    .replace(/Modo oscuro activado/g, "Dark mode enabled")
    .replace(/Modo claro activado/g, "Light mode enabled")
    .replace(/Modo Concierto activado/g, "Concert Mode enabled")
    .replace(/Modo Estudio activado/g, "Study Mode enabled")
    .replace(/Papel PDF:/g, "PDF Paper:")
    .replace(/Configuración cerrada/g, "Settings closed")
    .replace(/Configuración abierta/g, "Settings opened")
    .replace(/Abriendo <strong>/g, "Opening <strong>")
    .replace(/en Modo Estudio/g, "in Study Mode")
    .replace(/Acción ejecutada/g, "Action executed")
    .replace(/(\d+) acciones ejecutadas/g, "$1 actions executed");
}

function localizeSebastianLocalResult(res) {
  if (!res) return res;
  const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
  if (!isEn) return res;
  return {
    ...res,
    html: typeof res.html === "string" ? localizeSebastianLocalTextEn(res.html) : res.html,
    spoken: typeof res.spoken === "string" ? localizeSebastianLocalTextEn(res.spoken) : res.spoken,
    hudText: typeof res.hudText === "string" ? localizeSebastianLocalTextEn(res.hudText) : res.hudText
  };
}

async function tryHandleSebastianLocalCommand(rawText, opts = {}) {
  const raw = String(rawText || "").trim();
  const norm = translateEnglishSebastianCmd(normalizeSebastianCmdText(raw));
  if (!norm) return null;
  const fromQuickVoice = Boolean(opts.fromQuickVoice);

  // Primero intentar como orden simple completa (evita partir títulos como "Preludio y Fuga")
  const singleRaw = await tryHandleSingleSebastianCommand(norm, raw, { deferClose: fromQuickVoice, fromQuickVoice });
  const single = localizeSebastianLocalResult(singleRaw);
  if (single) {
    if (!fromQuickVoice && !single.needsChatOpen) {
      const summary = single.hudText || extractPlainHudSummaryFromHtml(single.html, "Acción ejecutada");
      if (single.wantsForceClose && typeof toggleBachGptChat === "function") {
        setTimeout(() => toggleBachGptChat(false), 300);
      } else {
        closeSebastianFloatingIfNotDocked(summary, single.undoFn || null);
      }
    }
    return single;
  }

  // Guardia: si es una pregunta musical o de diccionario, no intentar partir en comandos compuestos
  if (raw.includes("?") || isSebastianGlossaryQuery(raw)) return null;

  // Órdenes compuestas en una sola frase (usando norm ya convertido de palabras a dígitos para no partir "setenta y dos")
  const rawClauses = norm
    .split(/\s*(?:,|;|\b(?:y|luego|despues|tambien|and|then|also)\b)\s+/i)
    .map((c) => c.trim())
    .filter((c) => c.length >= 3);

  if (rawClauses.length < 2 || rawClauses.length > 5) return null;

  const executed = [];
  let wantsForceClose = false;
  let needsChatOpen = false;

  for (const clause of rawClauses) {
    const cNorm = normalizeSebastianCmdText(clause);
    const res = await tryHandleSingleSebastianCommand(cNorm, clause, { deferClose: true, fromQuickVoice });
    if (res) {
      executed.push(res);
      if (res.wantsForceClose) wantsForceClose = true;
      if (res.needsChatOpen) needsChatOpen = true;
    }
  }

  // Solo aceptar como orden compuesta si se ejecutaron al menos 2 acciones válidas;
  // si solo 1 se ejecutó (ej. "pon metrónomo a 80 y dime cómo estudiar"), deshacer el efecto secundario parcial
  if (executed.length < 2) {
    executed.forEach((r) => {
      if (r && typeof r.undoFn === "function") {
        try { r.undoFn(); } catch (_) {}
      }
    });
    return null;
  }

  const combinedHtml = executed.map((r) => r.html).join("");
  const combinedSpoken = executed.map((r) => r.spoken).filter(Boolean).join(" ");
  const combinedHud = `✓ ${executed.length} acciones ejecutadas`;
  const localizedCombined = localizeSebastianLocalResult({
    html: combinedHtml,
    spoken: combinedSpoken,
    hudText: combinedHud,
    needsChatOpen
  });

  if (!fromQuickVoice && !needsChatOpen) {
    if (wantsForceClose && typeof toggleBachGptChat === "function") {
      setTimeout(() => toggleBachGptChat(false), 320);
    } else {
      closeSebastianFloatingIfNotDocked(localizedCombined.hudText, null);
    }
  }

  return localizedCombined;
}

function setBachSendButtonMode(isGenerating) {
  const sendBtn = document.getElementById("bachSendBtn");
  if (!sendBtn) return;
  sendBtn.disabled = false;
  sendBtn.classList.toggle("is-stop-mode", Boolean(isGenerating));
  if (isGenerating) {
    sendBtn.innerHTML = BACH_STOP_ICO_SVG;
    sendBtn.title = "Detener respuesta";
    sendBtn.setAttribute("aria-label", "Detener respuesta");
  } else {
    sendBtn.innerHTML = BACH_SEND_ICO_SVG;
    sendBtn.title = "Enviar";
    sendBtn.setAttribute("aria-label", "Enviar");
  }
}

function stopBachActiveGeneration() {
  if (!bachChatAbortController) return;
  try { bachChatAbortController.abort(); } catch (_) {}
  bachChatAbortController = null;
  if (bachActiveLoadingEl) {
    try { bachActiveLoadingEl.remove(); } catch (_) {}
    bachActiveLoadingEl = null;
  }
  document.getElementById("bachGptFab")?.classList.remove("is-bg-thinking");
  setBachSendButtonMode(false);
  appendBachMessage(`<p class="bach-md-p"><em>Consulta detenida.</em></p>`, false);
}

function handleBachSendOrStopClick() {
  if (bachChatAbortController) {
    stopBachActiveGeneration();
    return;
  }
  sendUserMessageToBach();
}

function notifySebastianBgReplyReady(originMode, originWorkId) {
  const win = document.getElementById("bachGptWindow");
  if (!win || !win.classList.contains("hidden")) return;
  bachUnreadBgReply = { mode: originMode, workId: originWorkId };
  const fab = document.getElementById("bachGptFab");
  if (fab) {
    fab.classList.remove("is-bg-thinking");
    fab.classList.add("has-unread-reply");
  }
  playSebastianVoiceChime("ready");
  showSebastianVoiceHud("SebastIAn respondió", {
    state: "is-success",
    autoHideMs: 7500,
    actionLabel: "Ver",
    actionFn: () => openSebastianUnreadReply()
  });
}

async function sendPromptToBach(text, opts = {}) {
  const clean = String(text || "").trim();
  if (!clean) return;
  if (bachVoiceEnabled) unlockSebastianAudioPlayer();
  appendUserMessage(clean, true);

  // Router local instantáneo: opera funciones físicas de Cadenza a $0 consumo OpenAI
  if (!opts.skipLocalCommand) {
    try {
      const localCmd = await tryHandleSebastianLocalCommand(clean);
      if (localCmd && localCmd.html) {
        appendBachMessage(localCmd.html, true, localCmd.spoken || "");
        return;
      }
    } catch (_) {}
  }

  if (bachContextMode === "coach" && !opts.skipCoachEvalSave) {
    bachCoachConfig.recentEvaluation = clean.slice(0, 380);
    try { localStorage.setItem(BACH_COACH_STORAGE_KEY, JSON.stringify(bachCoachConfig)); } catch (_) {}
  }

  const originThreadKey = getCurrentBachThreadKey();
  const originMode = bachContextMode;
  const originWorkId = bachSelectedWorkId;

  const loadingEl = appendBachLoadingBubble();
  bachActiveLoadingEl = loadingEl;
  setBachSendButtonMode(true);

  if (bachChatAbortController) {
    try { bachChatAbortController.abort(); } catch (_) {}
  }
  const myController = new AbortController();
  bachChatAbortController = myController;

  const work = originMode === "work"
    ? scores.find((s) => s.id === Number(originWorkId)) || activeScore || scores[0]
    : null;
  const extraLinksHtml = opts.includeRefLinks && work ? buildExternalReferenceLinksHtml(work) : "";

  const deliverReplyToOrigin = (htmlOut, plainOut, shouldSpeak) => {
    const win = document.getElementById("bachGptWindow");
    const isWindowClosed = Boolean(win && win.classList.contains("hidden"));
    const sameThreadVisible = getCurrentBachThreadKey() === originThreadKey;
    if (sameThreadVisible) {
      appendBachMessage(htmlOut, shouldSpeak && !isWindowClosed, plainOut);
    } else {
      getBachThreadArray(originThreadKey).push({
        role: "assistant",
        content: plainOut,
        html: htmlOut
      });
      saveBachThreadsToStorage();
    }
    if (isWindowClosed) {
      notifySebastianBgReplyReady(originMode, originWorkId);
    }
  };

  try {
    const payload = await buildBachContextPayload(clean);
    // Quitar el último mensaje de history porque ya va en payload.message
    if (Array.isArray(payload.history) && payload.history.length > 0) {
      payload.history = payload.history.slice(0, -1);
    }

    let cloudRes = null;
    if (typeof window.invokeBachGptCloud === "function") {
      cloudRes = await window.invokeBachGptCloud(payload, {
        signal: myController.signal,
        timeoutMs: 26000
      });
    }

    if (loadingEl) loadingEl.remove();
    if (bachActiveLoadingEl === loadingEl) bachActiveLoadingEl = null;

    if (myController.signal.aborted || (cloudRes && cloudRes.code === "ABORTED")) {
      return;
    }

    if (cloudRes && cloudRes.ok && cloudRes.reply) {
      updateBachCloudStatusIndicators({
        ok: true,
        configured: true,
        provider: cloudRes.provider,
        quota: cloudRes.quota
      });
      const formatted = formatBachMarkdownSafe(cloudRes.reply);
      const standActionsHtml = buildBachStandActionsHtml(cloudRes.reply);
      deliverReplyToOrigin(`${formatted}${standActionsHtml}${extraLinksHtml}`, cloudRes.reply, true);
      return;
    }

    // Fallback local transparente
    if (cloudRes) {
      updateBachCloudStatusIndicators(cloudRes);
    }
    const fallbackHtml = buildLocalFallbackReplyHtml(clean, cloudRes?.code || "OFFLINE", extraLinksHtml);
    deliverReplyToOrigin(fallbackHtml, cleanHtmlForTtsReading(fallbackHtml), true);
  } catch (_) {
    if (loadingEl) loadingEl.remove();
    if (bachActiveLoadingEl === loadingEl) bachActiveLoadingEl = null;
    if (myController.signal.aborted) return;
    const fallbackHtml = buildLocalFallbackReplyHtml(clean, "NETWORK_ERROR", extraLinksHtml);
    deliverReplyToOrigin(fallbackHtml, cleanHtmlForTtsReading(fallbackHtml), true);
  } finally {
    if (bachChatAbortController === myController) {
      bachChatAbortController = null;
      setBachSendButtonMode(false);
    }
    document.getElementById("bachGptFab")?.classList.remove("is-bg-thinking");
  }
}

async function sendUserMessageToBach() {
  const input = document.getElementById("bachUserInput");
  if (!input) return;
  const text = (input.value || "").trim();
  if (!text) return;
  input.value = "";
  await sendPromptToBach(text);
}

// ==========================================================================
// BLOQUE 2D — VISTA DE COMPÁS CON IA / VISIÓN (BETA · 3 RECORTES/DÍA)
// Recorta solo 2–4 compases en el dispositivo · Cero almacenamiento en nube
// ==========================================================================
let bachVisionDragState = null;

function startBachVisualCropSelection() {
  const performerActive =
    document.getElementById("mode-performer")?.classList.contains("active") ||
    document.body.classList.contains("mode-performer-active");

  const leftCanvas = document.getElementById("performerPdfRenderCanvas");
  const rightCanvas = document.getElementById("performerPdfRenderCanvasRight");
  const hasVisiblePdf =
    performerActive &&
    ((leftCanvas && !leftCanvas.classList.contains("hidden") && leftCanvas.width > 0) ||
      (rightCanvas && !rightCanvas.classList.contains("hidden") && rightCanvas.width > 0));

  if (!hasVisiblePdf) {
    appendBachMessage(
      `<p class="bach-md-p">Abre primero una partitura PDF en <strong>Modo Estudio</strong> para recortar 2–4 compases y consultarlos visualmente.</p>`,
      false
    );
    return;
  }

  if (typeof window.isCadenzaCloudSignedIn !== "function" || !window.isCadenzaCloudSignedIn()) {
    appendBachMessage(
      `<div class="bach-local-notice">Vista de compás (Beta) requiere cuenta activa · <button type="button" class="bach-inline-link" onclick="openCadenzaAuthModal('login')">Iniciar sesión</button></div>`,
      false
    );
    return;
  }

  if (navigator.onLine === false) {
    appendBachMessage(
      `<p class="bach-md-p">La Vista de Compás requiere conexión a internet para analizar el fragmento.</p>`,
      false
    );
    return;
  }

  const overlay = document.getElementById("bachVisionCropOverlay");
  const box = document.getElementById("bachVisionCropBox");
  if (!overlay || !box) return;

  // Ocultar temporalmente el chat para despejar la partitura
  document.getElementById("bachGptWindow")?.classList.add("hidden");
  document.body.classList.remove("bach-side-docked");

  box.classList.add("hidden");
  overlay.classList.remove("hidden");
  bachVisionDragState = null;

  overlay.onpointerdown = (e) => {
    if (e.target.closest(".bach-vision-hud")) return;
    e.preventDefault();
    overlay.setPointerCapture?.(e.pointerId);
    bachVisionDragState = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      curX: e.clientX,
      curY: e.clientY
    };
    box.style.left = `${e.clientX}px`;
    box.style.top = `${e.clientY}px`;
    box.style.width = "0px";
    box.style.height = "0px";
    box.classList.remove("hidden");
  };

  overlay.onpointermove = (e) => {
    if (!bachVisionDragState) return;
    e.preventDefault();
    bachVisionDragState.curX = e.clientX;
    bachVisionDragState.curY = e.clientY;
    const x = Math.min(bachVisionDragState.startX, e.clientX);
    const y = Math.min(bachVisionDragState.startY, e.clientY);
    const w = Math.abs(e.clientX - bachVisionDragState.startX);
    const h = Math.abs(e.clientY - bachVisionDragState.startY);
    box.style.left = `${x}px`;
    box.style.top = `${y}px`;
    box.style.width = `${w}px`;
    box.style.height = `${h}px`;
  };

  overlay.onpointerup = (e) => {
    if (!bachVisionDragState) return;
    const x = Math.min(bachVisionDragState.startX, e.clientX);
    const y = Math.min(bachVisionDragState.startY, e.clientY);
    const w = Math.abs(e.clientX - bachVisionDragState.startX);
    const h = Math.abs(e.clientY - bachVisionDragState.startY);
    bachVisionDragState = null;
    overlay.classList.add("hidden");
    box.classList.add("hidden");
    overlay.onpointerdown = null;
    overlay.onpointermove = null;
    overlay.onpointerup = null;

    if (w < 28 || h < 24) {
      openBachGptSpecificWorkMode(activeScore ? activeScore.id : bachSelectedWorkId);
      if (typeof showPilotBanner === "function") {
        showPilotBanner("Arrastra un recuadro más amplio sobre los compases.");
      }
      return;
    }

    const croppedDataUrl = cropScoreCanvasFromViewportRect({ left: x, top: y, right: x + w, bottom: y + h });
    openBachGptSpecificWorkMode(activeScore ? activeScore.id : bachSelectedWorkId);
    if (!croppedDataUrl) {
      appendBachMessage(
        `<p class="bach-md-p">No se detectó partitura dentro del recuadro seleccionado. Intenta arrastrar directamente sobre el pentagrama.</p>`,
        false
      );
      return;
    }
    sendCroppedPassageToBachVision(croppedDataUrl);
  };
}

function cancelBachVisualCropSelection() {
  bachVisionDragState = null;
  const overlay = document.getElementById("bachVisionCropOverlay");
  const box = document.getElementById("bachVisionCropBox");
  if (overlay) {
    overlay.classList.add("hidden");
    overlay.onpointerdown = null;
    overlay.onpointermove = null;
    overlay.onpointerup = null;
  }
  if (box) box.classList.add("hidden");
  openBachGptSpecificWorkMode(activeScore ? activeScore.id : bachSelectedWorkId);
}

function cropScoreCanvasFromViewportRect(sel) {
  const candidates = [
    document.getElementById("performerPdfRenderCanvas"),
    document.getElementById("performerPdfRenderCanvasRight")
  ].filter((c) => c && !c.classList.contains("hidden") && c.width > 0 && c.height > 0);

  let bestCanvas = null;
  let bestIntersection = null;
  let bestArea = 0;

  for (const canvas of candidates) {
    const r = canvas.getBoundingClientRect();
    const ix1 = Math.max(sel.left, r.left);
    const iy1 = Math.max(sel.top, r.top);
    const ix2 = Math.min(sel.right, r.right);
    const iy2 = Math.min(sel.bottom, r.bottom);
    const iw = ix2 - ix1;
    const ih = iy2 - iy1;
    if (iw > 20 && ih > 20 && iw * ih > bestArea) {
      bestArea = iw * ih;
      bestCanvas = canvas;
      bestIntersection = { ix1, iy1, iw, ih, rect: r };
    }
  }

  if (!bestCanvas || !bestIntersection) return null;

  const { ix1, iy1, iw, ih, rect } = bestIntersection;
  const scaleX = bestCanvas.width / rect.width;
  const scaleY = bestCanvas.height / rect.height;
  const sx = Math.max(0, Math.round((ix1 - rect.left) * scaleX));
  const sy = Math.max(0, Math.round((iy1 - rect.top) * scaleY));
  const sw = Math.min(bestCanvas.width - sx, Math.round(iw * scaleX));
  const sh = Math.min(bestCanvas.height - sy, Math.round(ih * scaleY));
  if (sw < 20 || sh < 20) return null;

  const maxOutW = 1024;
  const ratio = sw > maxOutW ? maxOutW / sw : 1;
  const outW = Math.max(1, Math.round(sw * ratio));
  const outH = Math.max(1, Math.round(sh * ratio));

  const outCanvas = document.createElement("canvas");
  outCanvas.width = outW;
  outCanvas.height = outH;
  const ctx = outCanvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(bestCanvas, sx, sy, sw, sh, 0, 0, outW, outH);
  return outCanvas.toDataURL("image/jpeg", 0.84);
}

async function sendCroppedPassageToBachVision(imageDataUrl) {
  const box = document.getElementById("bachChatMessages");
  if (box) {
    const userWrap = document.createElement("div");
    userWrap.className = "chat-bubble user-bubble bach-vision-user-bubble";
    userWrap.innerHTML = `<img src="${imageDataUrl}" alt="Fragmento de partitura" class="bach-vision-thumb" /><span>Analiza este pasaje (Vista visual · Beta)</span>`;
    box.appendChild(userWrap);
    box.scrollTop = box.scrollHeight;
  }

  const loadingEl = appendBachLoadingBubble();
  try {
    const basePayload = await buildBachContextPayload("Analiza este pasaje recortado de mi partitura.");
    const res =
      typeof window.requestBachGptVisionCloud === "function"
        ? await window.requestBachGptVisionCloud({
            mode: "work",
            responseStyle: bachResponseStyle,
            profile: basePayload.profile,
            scoreContext: basePayload.scoreContext,
            message:
              "Analiza este fragmento recortado de mi partitura: indicaciones visibles, textura, criterio musical/estilístico y cómo estudiarlo técnicamente en mi instrumento.",
            imageDataUrl
          })
        : null;

    if (loadingEl) loadingEl.remove();

    if (res && res.ok && res.reply) {
      updateBachCloudStatusIndicators({
        ok: true,
        configured: true,
        provider: res.provider,
        quota: res.quota
      });
      const rem = res.quota && typeof res.quota.visionRemaining === "number"
        ? `<div class="bach-local-notice">Vista de compás (Beta) · La imagen no se almacena · Te quedan <strong>${res.quota.visionRemaining}/${res.quota.visionLimit}</strong> recortes hoy.</div>`
        : "";
      const formatted = formatBachMarkdownSafe(res.reply);
      const standActionsHtml = buildBachStandActionsHtml(res.reply);
      appendBachMessage(`${rem}${formatted}${standActionsHtml}`, true, res.reply);
      return;
    }

    const errMsg = res?.message || "No se pudo completar el análisis visual en este momento.";
    appendBachMessage(`<div class="bach-local-notice">${escapeBachHtml(errMsg)}</div>`, false);
  } catch (_) {
    if (loadingEl) loadingEl.remove();
    appendBachMessage(
      `<div class="bach-local-notice">Error de conexión al analizar el recorte visual.</div>`,
      false
    );
  }
}

// ==========================================================================
// GUÍA VISUAL v3 (V223 — SPOTLIGHT REAL NÍTIDO + TARJETA ANCLADA + 2 RECORRIDOS INTELIGENTES)
// ==========================================================================
const CADENZA_ONBOARDING_STEPS = [
  {
    id: "welcome",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
    title: "Bienvenido a Cadenza",
    desc: () =>
      "Tu atril digital editorial para estudiar, anotar y tocar en concierto desde computadora, tablet o celular.",
    selector: null,
    preferSide: "center"
  },
  {
    id: "import",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`,
    title: "Importa tus partituras",
    desc: () =>
      Array.isArray(scores) && scores.length === 0
        ? "Tu biblioteca está lista para estrenarse: toca (+) para importar tus primeros PDFs, carpetas completas o crear hojas pautadas. Desde el menú de cada obra podrás editar páginas o compartirla."
        : "Toca (+) para sumar nuevos PDFs, importar carpetas completas o crear hojas pautadas. Desde el menú de cada obra también puedes editar el PDF o compartirla.",
    selector: "#floatingImportFab",
    preferSide: "top",
    pad: 8
  },
  {
    id: "modes",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="14" height="4" rx="1"/><rect x="6" y="10" width="14" height="4" rx="1"/><rect x="4" y="16" width="14" height="4" rx="1"/></svg>`,
    title: "Alterna entre Biblioteca y Atril",
    desc: () =>
      activeScore
        ? "Usa esta barra para pasar al instante entre tu Biblioteca y tu partitura abierta en el Atril."
        : "Cuando abras tu primera partitura, usa esta barra para alternar al instante entre la Biblioteca y el Atril.",
    selector: ".bottom-mode-capsule",
    preferSide: "top",
    pad: 8
  },
  {
    id: "appearance",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/></svg>`,
    title: "Apariencia, papel PDF y perfil",
    desc: () =>
      "Cambia al instante entre modo claro y oscuro, o abre Configuración para elegir entre 4 paletas, tono de papel PDF y tu perfil musical.",
    selector: ".hud-right-cluster",
    preferSide: "bottom",
    pad: 8
  },
  {
    id: "bachgpt",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
    title: "SebastIAn, tu asistente musical",
    desc: () =>
      "Consulta armonía, digitación y forma, arma rutinas de práctica y activa la lectura con voz neuronal cuando lo necesites.",
    selector: "#bachGptFab",
    preferSide: "top",
    pad: 8
  }
];

const CADENZA_STUDY_TOUR_STEPS = [
  {
    id: "pen",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`,
    title: "Pluma óptica, palma y sellos",
    desc: () =>
      "Toca la pluma para escribir sobre tu partitura con rechazo automático de palma, colocar sellos de digitación o borrar trazos.",
    selector: "#btnToggleToolRail",
    preferSide: "right",
    pad: 8
  },
  {
    id: "pdf-workshop",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/></svg>`,
    title: "Editor de páginas PDF (✂)",
    desc: () =>
      "Reordena, rota, elimina, inserta hojas pautadas o extrae piezas sueltas de un libro PDF sin salir de tu atril.",
    selector: "#btnStudyQuickPdfEdit",
    preferSide: "bottom",
    pad: 8
  },
  {
    id: "share-pdf",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`,
    title: "Compartir y exportar PDF",
    desc: () =>
      "Exporta o comparte tu partitura limpia o con tus anotaciones estampadas, o envíala directamente a otro @usuario de Cadenza.",
    selector: "#btnStudySharePdf",
    preferSide: "bottom",
    pad: 8
  },
  {
    id: "bookmarks",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
    title: "Marcadores estrella ★",
    desc: () =>
      "Marca páginas clave con una estrella para volver rápido a los pasajes que más estás trabajando.",
    selector: "#bookmarkStarChip",
    preferSide: "bottom",
    pad: 8
  },
  {
    id: "utils",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>`,
    title: "Audio, metrónomo y afinador",
    desc: () =>
      "Escucha audio de referencia o YouTube, practica con el metrónomo y afina tu instrumento sin salir de la partitura.",
    selector: ".perf-quick-utils",
    preferSide: "bottom",
    pad: 8
  },
  {
    id: "concert",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>`,
    title: "Modo Estudio y Modo Concierto",
    desc: () =>
      "Cambia a Modo Concierto cuando quieras lectura 100% limpia y sin distracciones, lista para usar con pedal.",
    selector: ".perf-mode-switch",
    preferSide: "bottom",
    pad: 8
  }
];

const CADENZA_PDF_WORKSHOP_TOUR_STEPS = [
  {
    id: "pdf-select",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 11 12 14 22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`,
    title: "Seleccionar y editar en lote",
    desc: () =>
      "Activa Seleccionar para rotar, duplicar o borrar varias páginas a la vez, o extraer una pieza aparte en un nuevo PDF. También puedes arrastrar páginas para reordenarlas.",
    selector: "#btnEnterExtractMode",
    preferSide: "top",
    pad: 8
  },
  {
    id: "pdf-add",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/></svg>`,
    title: "Insertar hojas o sumar otro PDF",
    desc: () =>
      "Agrega hojas en blanco, pautadas o escaneadas desde (+ Hoja), o une otro archivo completo con (+ PDF).",
    selector: "#pdfAddSheetWrap",
    preferSide: "top",
    pad: 8
  },
  {
    id: "pdf-more",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/><circle cx="5" cy="12" r="1.2"/></svg>`,
    title: "Recortar, dividir y revertir",
    desc: () =>
      "En Más (⋯) puedes recortar márgenes, dividir páginas dobles (2-up), invertir el orden o revertir los cambios al estado original.",
    selector: "#pdfMoreToolsWrap",
    preferSide: "top",
    pad: 8
  },
  {
    id: "pdf-save",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>`,
    title: "Guardar cambios o copia",
    desc: () =>
      "Guarda sobre tu partitura actual, crea una copia aparte o exporta el PDF final desde este botón.",
    selector: "#pdfSaveSplitWrap",
    preferSide: "bottom",
    pad: 8
  }
];

const CADENZA_SHARE_TOUR_STEPS = [
  {
    id: "share-ann",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>`,
    title: "Incluir tus anotaciones",
    desc: () =>
      "Elige si quieres enviar la partitura limpia o con tus trazos y digitaciones estampados directamente en el PDF.",
    selector: "#pdfShareAnnToggleWrap",
    preferSide: "right",
    pad: 6
  },
  {
    id: "share-native",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/></svg>`,
    title: "Compartir o guardar PDF",
    desc: () =>
      "Usa Compartir para enviarla por WhatsApp, correo o AirDrop, o Guardar PDF para descargar una copia a tu dispositivo.",
    selector: "#btnPdfShareNative",
    preferSide: "right",
    pad: 6
  },
  {
    id: "share-user",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><polyline points="17 11 21 15 17 19"/><line x1="21" y1="15" x2="14" y2="15"/></svg>`,
    title: "Enviar a otro @usuario",
    desc: () =>
      "Manda la partitura directamente a la biblioteca de otro músico en Cadenza usando su @usuario.",
    selector: "#btnPdfShareToUser",
    preferSide: "right",
    pad: 6
  },
  {
    id: "share-live",
    iconSvg: `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"/><circle cx="19" cy="19" r="2.2" fill="currentColor" stroke="none"/></svg>`,
    title: "Anotaciones en vivo",
    desc: () =>
      "Invita a tu maestro, alumno o ensamble a ver o escribir anotaciones sincronizadas en tiempo real sobre la misma partitura.",
    selector: "#btnPdfShareLive",
    preferSide: "right",
    pad: 6
  }
];

let cadenzaTourIndex = 0;
let cadenzaActiveTourKey = "main"; // 'main' | 'study' | 'pdf' | 'share'
let cadenzaResolvedTourSteps = [];
let cadenzaTourRafId = 0;
let cadenzaTourCloseTimer = 0;
let cadenzaTourLastMode = "welcome";
let cadenzaTourTouchStartX = 0;
let cadenzaTourTouchStartY = 0;
let cadenzaTourListenersBound = false;
let cadenzaTourPrevFocus = null;

function getCadenzaTourConfig(tourKey) {
  if (tourKey === "study") {
    return {
      key: "study",
      steps: CADENZA_STUDY_TOUR_STEPS,
      storageKey: CADENZA_STUDY_TOUR_DONE_KEY,
      prefix: "Modo Estudio · ",
      doneLabel: "Entendido ✓"
    };
  }
  if (tourKey === "pdf") {
    return {
      key: "pdf",
      steps: CADENZA_PDF_WORKSHOP_TOUR_STEPS,
      storageKey: CADENZA_PDF_TOUR_DONE_KEY,
      prefix: "Editor PDF · ",
      doneLabel: "Entendido ✓"
    };
  }
  if (tourKey === "share") {
    return {
      key: "share",
      steps: CADENZA_SHARE_TOUR_STEPS,
      storageKey: CADENZA_SHARE_TOUR_DONE_KEY,
      prefix: "Compartir · ",
      doneLabel: "Entendido ✓"
    };
  }
  return {
    key: "main",
    steps: CADENZA_ONBOARDING_STEPS,
    storageKey: CADENZA_TOUR_DONE_KEY,
    prefix: "",
    doneLabel: "Empezar ✓"
  };
}

function isCadenzaTourOpen() {
  const overlay = document.getElementById("cadenzaOnboardingOverlay");
  return !!(overlay && !overlay.classList.contains("hidden"));
}

function isCadenzaInStudyContext() {
  return (
    document.body.classList.contains("mode-performer-active") &&
    !document.body.classList.contains("mode-concert-active")
  );
}

function isTourTargetVisible(el) {
  if (!el || !el.isConnected) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") < 0.08) {
    return false;
  }
  const rect = el.getBoundingClientRect();
  if (rect.width < 6 || rect.height < 6) return false;
  if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= window.innerWidth || rect.top >= window.innerHeight) {
    return false;
  }
  return true;
}

function resolveCadenzaTourSteps(tourKey) {
  const raw = getCadenzaTourConfig(tourKey).steps;
  return raw.filter((step) => {
    if (!step.selector) return true;
    const el = document.querySelector(step.selector);
    return isTourTargetVisible(el);
  });
}

function getActiveCadenzaTourSteps() {
  if (Array.isArray(cadenzaResolvedTourSteps) && cadenzaResolvedTourSteps.length > 0) {
    return cadenzaResolvedTourSteps;
  }
  return getCadenzaTourConfig(cadenzaActiveTourKey).steps;
}

function clearCadenzaTourHighlight() {
  document.querySelectorAll(".cadenza-tour-spotlight").forEach((el) => {
    el.classList.remove("cadenza-tour-spotlight");
  });
}

function positionCadenzaTourElements() {
  if (!isCadenzaTourOpen()) return;
  const steps = getActiveCadenzaTourSteps();
  const step = steps[cadenzaTourIndex];
  if (!step) return;

  const overlay = document.getElementById("cadenzaOnboardingOverlay");
  const hole = document.getElementById("cadenzaTourHole");
  const card = document.getElementById("cadenzaTourCard");
  const arrow = document.getElementById("cadenzaTourArrow");
  if (!overlay || !hole || !card) return;

  const prevMode = overlay.dataset.mode || "welcome";
  const target = step.selector ? document.querySelector(step.selector) : null;
  if (!target || !isTourTargetVisible(target)) {
    if (prevMode !== "welcome") {
      card.classList.add("no-move-transition");
      requestAnimationFrame(() => card.classList.remove("no-move-transition"));
    }
    overlay.dataset.mode = "welcome";
    cadenzaTourLastMode = "welcome";
    card.removeAttribute("data-side");
    card.removeAttribute("data-sheet");
    card.style.top = "";
    card.style.left = "";
    card.style.bottom = "";
    card.style.transform = "";
    return;
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const pad = typeof step.pad === "number" ? step.pad : 8;
  const rawRect = target.getBoundingClientRect();

  // Recorte nítido alrededor del control real
  const holeLeft = Math.max(4, rawRect.left - pad);
  const holeTop = Math.max(4, rawRect.top - pad);
  const holeRight = Math.min(vw - 4, rawRect.right + pad);
  const holeBottom = Math.min(vh - 4, rawRect.bottom + pad);
  const holeW = Math.max(24, holeRight - holeLeft);
  const holeH = Math.max(24, holeBottom - holeTop);

  const compRadius = parseFloat(window.getComputedStyle(target).borderRadius || "14") || 14;
  const holeRadius =
    compRadius >= Math.min(rawRect.width, rawRect.height) * 0.45
      ? 999
      : Math.min(26, Math.max(12, Math.round(compRadius + pad * 0.6)));

  const comingFromWelcome = cadenzaTourLastMode === "welcome";
  if (comingFromWelcome) {
    // Posicionar el spotlight directamente sobre el primer botón sin volar desde el centro
    hole.classList.add("no-move-transition");
    card.classList.add("no-move-transition");
  }

  hole.style.left = `${Math.round(holeLeft)}px`;
  hole.style.top = `${Math.round(holeTop)}px`;
  hole.style.width = `${Math.round(holeW)}px`;
  hole.style.height = `${Math.round(holeH)}px`;
  hole.style.borderRadius = `${holeRadius}px`;

  const isMobile = vw <= 680;
  if (isMobile) {
    overlay.dataset.mode = "sheet";
    cadenzaTourLastMode = "sheet";
    card.removeAttribute("data-side");
    card.style.left = "";
    card.style.top = "";
    card.style.bottom = "";
    card.style.transform = "";
    const targetCenterY = holeTop + holeH / 2;
    card.dataset.sheet = targetCenterY > vh * 0.48 ? "top" : "bottom";
    if (comingFromWelcome) {
      void hole.offsetWidth;
      requestAnimationFrame(() => {
        hole.classList.remove("no-move-transition");
        card.classList.remove("no-move-transition");
      });
    }
    return;
  }

  // PC / Tablet: tarjeta anclada cerca del botón con flecha indicadora
  overlay.dataset.mode = "anchored";
  cadenzaTourLastMode = "anchored";
  card.removeAttribute("data-sheet");
  card.style.bottom = "";
  card.style.transform = "none";

  const margin = 16;
  const gap = 16;
  const cardW = card.offsetWidth || Math.min(376, vw - 28);
  const cardH = card.offsetHeight || 220;

  const spaces = {
    bottom: vh - holeBottom - margin,
    top: holeTop - margin,
    right: vw - holeRight - margin,
    left: holeLeft - margin
  };

  const fits = {
    bottom: spaces.bottom >= cardH + gap,
    top: spaces.top >= cardH + gap,
    right: spaces.right >= cardW + gap,
    left: spaces.left >= cardW + gap
  };

  const order = [step.preferSide || "bottom", "bottom", "top", "left", "right"];
  let chosen = order.find((s) => fits[s]);
  if (!chosen) {
    chosen = Object.entries(spaces).sort((a, b) => b[1] - a[1])[0][0];
  }

  const targetCx = holeLeft + holeW / 2;
  const targetCy = holeTop + holeH / 2;
  let cardLeft = margin;
  let cardTop = margin;

  if (chosen === "bottom") {
    cardTop = Math.min(vh - cardH - margin, holeBottom + gap);
    cardLeft = Math.max(margin, Math.min(vw - cardW - margin, targetCx - cardW / 2));
  } else if (chosen === "top") {
    cardTop = Math.max(margin, holeTop - gap - cardH);
    cardLeft = Math.max(margin, Math.min(vw - cardW - margin, targetCx - cardW / 2));
  } else if (chosen === "right") {
    cardLeft = Math.min(vw - cardW - margin, holeRight + gap);
    cardTop = Math.max(margin, Math.min(vh - cardH - margin, targetCy - cardH / 2));
  } else {
    cardLeft = Math.max(margin, holeLeft - gap - cardW);
    cardTop = Math.max(margin, Math.min(vh - cardH - margin, targetCy - cardH / 2));
  }

  card.dataset.side = chosen;
  card.style.left = `${Math.round(cardLeft)}px`;
  card.style.top = `${Math.round(cardTop)}px`;

  if (arrow) {
    arrow.style.left = "";
    arrow.style.top = "";
    if (chosen === "bottom" || chosen === "top") {
      const arrowX = Math.max(22, Math.min(cardW - 34, targetCx - cardLeft - 6));
      arrow.style.left = `${Math.round(arrowX)}px`;
    } else {
      const arrowY = Math.max(22, Math.min(cardH - 34, targetCy - cardTop - 6));
      arrow.style.top = `${Math.round(arrowY)}px`;
    }
  }

  if (comingFromWelcome) {
    void hole.offsetWidth;
    requestAnimationFrame(() => {
      hole.classList.remove("no-move-transition");
      card.classList.remove("no-move-transition");
    });
  }
}

function scheduleCadenzaTourReposition() {
  if (!isCadenzaTourOpen()) return;
  if (cadenzaTourRafId) cancelAnimationFrame(cadenzaTourRafId);
  cadenzaTourRafId = requestAnimationFrame(() => {
    cadenzaTourRafId = 0;
    positionCadenzaTourElements();
  });
}

function bindCadenzaTourInteractionsOnce() {
  if (cadenzaTourListenersBound) return;
  cadenzaTourListenersBound = true;

  window.addEventListener("resize", scheduleCadenzaTourReposition, { passive: true });
  window.addEventListener("orientationchange", () => {
    setTimeout(scheduleCadenzaTourReposition, 180);
  });

  window.addEventListener(
    "keydown",
    (e) => {
      if (!isCadenzaTourOpen()) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeCadenzaOnboardingTour(true);
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        const activeId = document.activeElement?.id || "";
        if (e.key === "Enter" && (activeId === "cadenzaTourSkipBtn" || activeId === "cadenzaTourPrevBtn")) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        stepCadenzaOnboardingTour(1);
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopImmediatePropagation();
        stepCadenzaOnboardingTour(-1);
      }
    },
    true
  );

  const overlay = document.getElementById("cadenzaOnboardingOverlay");
  if (overlay) {
    overlay.addEventListener(
      "touchstart",
      (e) => {
        if (!e.touches || e.touches.length !== 1) return;
        cadenzaTourTouchStartX = e.touches[0].clientX;
        cadenzaTourTouchStartY = e.touches[0].clientY;
      },
      { passive: true }
    );
    overlay.addEventListener(
      "touchend",
      (e) => {
        if (!isCadenzaTourOpen() || !e.changedTouches || e.changedTouches.length !== 1) return;
        const dx = e.changedTouches[0].clientX - cadenzaTourTouchStartX;
        const dy = e.changedTouches[0].clientY - cadenzaTourTouchStartY;
        if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.35) {
          stepCadenzaOnboardingTour(dx < 0 ? 1 : -1);
        }
      },
      { passive: true }
    );
  }
}

function goToCadenzaTourStep(index) {
  const steps = getActiveCadenzaTourSteps();
  if (index < 0 || index >= steps.length) return;
  cadenzaTourIndex = index;
  renderCadenzaTourStep();
}

function renderCadenzaTourStep() {
  const steps = getActiveCadenzaTourSteps();
  const step = steps[cadenzaTourIndex];
  if (!step) return;
  clearCadenzaTourHighlight();

  const stepLbl = document.getElementById("cadenzaTourStepLbl");
  const iconEl = document.getElementById("cadenzaTourIcon");
  const titleEl = document.getElementById("cadenzaTourTitle");
  const descEl = document.getElementById("cadenzaTourDesc");
  const dotsEl = document.getElementById("cadenzaTourDots");
  const prevBtn = document.getElementById("cadenzaTourPrevBtn");
  const nextBtn = document.getElementById("cadenzaTourNextBtn");

  const contentEl = document.getElementById("cadenzaTourContent");
  if (contentEl) {
    contentEl.classList.remove("is-stepping");
    void contentEl.offsetWidth;
    contentEl.classList.add("is-stepping");
  }

  const tourCfg = getCadenzaTourConfig(cadenzaActiveTourKey);
  if (stepLbl) stepLbl.textContent = `${tourCfg.prefix}Paso ${cadenzaTourIndex + 1} de ${steps.length}`;
  if (iconEl) iconEl.innerHTML = step.iconSvg || "✦";
  if (titleEl) titleEl.textContent = step.title;
  if (descEl) {
    descEl.textContent = typeof step.desc === "function" ? step.desc() : step.desc || "";
  }
  if (dotsEl) {
    dotsEl.innerHTML = steps
      .map(
        (s, i) =>
          `<button type="button" class="cadenza-tour-dot ${i === cadenzaTourIndex ? "active" : ""}" role="tab" aria-selected="${i === cadenzaTourIndex ? "true" : "false"}" aria-label="Ir al paso ${i + 1}: ${s.title}" onclick="goToCadenzaTourStep(${i})"></button>`
      )
      .join("");
  }
  if (prevBtn) {
    prevBtn.disabled = cadenzaTourIndex === 0;
    prevBtn.style.visibility = cadenzaTourIndex === 0 ? "hidden" : "visible";
  }
  if (nextBtn) {
    nextBtn.textContent =
      cadenzaTourIndex === steps.length - 1
        ? tourCfg.doneLabel
        : cadenzaTourIndex === 0 && !step.selector
          ? "Comenzar →"
          : "Siguiente →";
  }

  // Posicionar en el siguiente frame y reajustar tras transiciones CSS (resize/drawer)
  requestAnimationFrame(() => {
    positionCadenzaTourElements();
  });
  setTimeout(scheduleCadenzaTourReposition, 260);
}

function startCadenzaOnboardingTour(manualTrigger = false, tourKey = "auto") {
  const effectiveKey =
    tourKey === "study" || tourKey === "main" || tourKey === "pdf" || tourKey === "share"
      ? tourKey
      : isCadenzaInStudyContext()
        ? "study"
        : "main";

  const storageKey = getCadenzaTourConfig(effectiveKey).storageKey;
  if (!manualTrigger) {
    try {
      if (localStorage.getItem(storageKey) === "1") return;
    } catch (_) {}
  }

  const resolved = resolveCadenzaTourSteps(effectiveKey);
  if (!resolved.length) return;

  if (typeof toggleBachGptChat === "function") toggleBachGptChat(false);
  bindCadenzaTourInteractionsOnce();

  cadenzaTourPrevFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  cadenzaActiveTourKey = effectiveKey;
  cadenzaResolvedTourSteps = resolved;
  cadenzaTourIndex = 0;

  const overlay = document.getElementById("cadenzaOnboardingOverlay");
  if (!overlay) return;
  if (cadenzaTourCloseTimer) {
    clearTimeout(cadenzaTourCloseTimer);
    cadenzaTourCloseTimer = 0;
  }
  cadenzaTourLastMode = "welcome";
  overlay.dataset.mode = "welcome";
  document.body.classList.add("cadenza-tour-open");
  overlay.classList.remove("hidden", "is-visible");
  renderCadenzaTourStep();
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      overlay.classList.add("is-visible");
    });
  });

  const nextBtn = document.getElementById("cadenzaTourNextBtn");
  if (nextBtn) setTimeout(() => nextBtn.focus({ preventScroll: true }), 80);
}

function stepCadenzaOnboardingTour(delta) {
  const steps = getActiveCadenzaTourSteps();
  const next = cadenzaTourIndex + delta;
  if (next < 0) return;
  if (next >= steps.length) {
    closeCadenzaOnboardingTour(true);
    return;
  }
  cadenzaTourIndex = next;
  renderCadenzaTourStep();
}

function closeCadenzaOnboardingTour(markDone = true) {
  clearCadenzaTourHighlight();
  document.body.classList.remove("cadenza-tour-open");
  const overlay = document.getElementById("cadenzaOnboardingOverlay");
  if (overlay) {
    overlay.classList.remove("is-visible");
    if (cadenzaTourCloseTimer) clearTimeout(cadenzaTourCloseTimer);
    cadenzaTourCloseTimer = setTimeout(() => {
      cadenzaTourCloseTimer = 0;
      if (!overlay.classList.contains("is-visible")) {
        overlay.classList.add("hidden");
      }
    }, 220);
  }
  if (markDone) {
    const storageKey = getCadenzaTourConfig(cadenzaActiveTourKey).storageKey;
    try {
      localStorage.setItem(storageKey, "1");
    } catch (_) {}
  }
  if (cadenzaTourPrevFocus && cadenzaTourPrevFocus.isConnected) {
    try {
      cadenzaTourPrevFocus.focus({ preventScroll: true });
    } catch (_) {}
  }
  cadenzaTourPrevFocus = null;
}

function scheduleFirstTimeOnboardingIfNeeded() {
  try {
    if (localStorage.getItem(CADENZA_TOUR_DONE_KEY) === "1") return;
  } catch (_) {
    return;
  }
  setTimeout(() => {
    const anyModalOpen =
      !document.getElementById("settingsDrawer")?.classList.contains("hidden") ||
      !document.getElementById("cadenzaAuthBackdrop")?.classList.contains("hidden") ||
      (typeof isAnyBlockingModalOpen === "function" && isAnyBlockingModalOpen());
    const inLibrary = !document.body.classList.contains("mode-performer-active");
    if (!anyModalOpen && inLibrary) startCadenzaOnboardingTour(false, "main");
  }, 1400);
}

function scheduleStudyFirstTimeTourIfNeeded() {
  try {
    if (localStorage.getItem(CADENZA_STUDY_TOUR_DONE_KEY) === "1") return;
  } catch (_) {
    return;
  }
  setTimeout(() => {
    const stillStudy = isCadenzaInStudyContext();
    const overlayOpen = isCadenzaTourOpen();
    if (stillStudy && !overlayOpen) {
      startCadenzaOnboardingTour(false, "study");
    }
  }, 950);
}

function schedulePdfWorkshopFirstTimeTourIfNeeded() {
  try {
    if (localStorage.getItem(CADENZA_PDF_TOUR_DONE_KEY) === "1") return;
  } catch (_) {
    return;
  }
  setTimeout(() => {
    const modalOpen = !document.getElementById("pdfModal")?.classList.contains("hidden");
    if (modalOpen && !isCadenzaTourOpen()) {
      startCadenzaOnboardingTour(false, "pdf");
    }
  }, 520);
}

function scheduleShareFirstTimeTourIfNeeded() {
  try {
    if (localStorage.getItem(CADENZA_SHARE_TOUR_DONE_KEY) === "1") return;
  } catch (_) {
    return;
  }
  setTimeout(() => {
    const popOpen = !document.getElementById("pdfSharePopover")?.classList.contains("hidden");
    const mainViewOpen = !document.getElementById("pdfShareMainView")?.classList.contains("hidden");
    if (popOpen && mainViewOpen && !isCadenzaTourOpen()) {
      startCadenzaOnboardingTour(false, "share");
    }
  }, 260);
}

function launchCadenzaTourFromSettings(tourKey = "main") {
  if (typeof toggleSettingsDrawer === "function") toggleSettingsDrawer(false);

  if (tourKey === "main") {
    if (document.body.classList.contains("mode-performer-active") && typeof switchMode === "function") {
      switchMode("library");
      setTimeout(() => startCadenzaOnboardingTour(true, "main"), 240);
    } else {
      setTimeout(() => startCadenzaOnboardingTour(true, "main"), 100);
    }
    return;
  }

  if (tourKey === "study") {
    if (isCadenzaInStudyContext()) {
      setTimeout(() => startCadenzaOnboardingTour(true, "study"), 100);
      return;
    }
    // Si estamos en Concierto, pasar a Modo Estudio
    if (document.body.classList.contains("mode-performer-active") && typeof setPerformanceMode === "function") {
      setPerformanceMode("study");
      setTimeout(() => startCadenzaOnboardingTour(true, "study"), 260);
      return;
    }
    // Si hay obra activa o alguna obra en la biblioteca, abrirla en Estudio y lanzar la guía
    if (activeScore && typeof switchMode === "function") {
      switchMode("performer", { targetPerfState: "study" });
      setTimeout(() => startCadenzaOnboardingTour(true, "study"), 340);
      return;
    }
    if (Array.isArray(scores) && scores.length > 0 && typeof openScoreById === "function") {
      openScoreById(scores[0].id, "study");
      setTimeout(() => startCadenzaOnboardingTour(true, "study"), 580);
      return;
    }
    if (typeof showPilotBanner === "function") {
      showPilotBanner("Importa o crea primero una partitura para recorrer el Modo Estudio y Concierto.");
    }
  }
}

function resetCadenzaContextualTours() {
  try {
    localStorage.removeItem(CADENZA_PDF_TOUR_DONE_KEY);
    localStorage.removeItem(CADENZA_SHARE_TOUR_DONE_KEY);
  } catch (_) {}
  if (typeof showPilotBanner === "function") {
    showPilotBanner("✓ Las guías del Editor PDF y Compartir se mostrarán al abrirlos.");
  }
}

async function extractRealPdfTextAndMeta(pdfBytes) {
  if (!window.pdfjsLib || !pdfBytes) return { infoTitle: "", infoAuthor: "", page1Text: "" };
  let pdfDoc = null;
  let loadingTask = null;
  try {
    loadingTask = window.pdfjsLib.getDocument({ data: pdfBytes.slice(0) });
    pdfDoc = await loadingTask.promise;
    let infoTitle = "";
    let infoAuthor = "";
    try {
      const meta = await pdfDoc.getMetadata();
      infoTitle = (meta?.info?.Title || "").trim();
      infoAuthor = (meta?.info?.Author || "").trim();
    } catch (_) {}

    let page1Text = "";
    try {
      const page1 = await pdfDoc.getPage(1);
      const tc = await page1.getTextContent();
      page1Text = tc.items.map((it) => it.str).join(" ").replace(/\s+/g, " ").trim().slice(0, 700);
    } catch (_) {}

    return { infoTitle, infoAuthor, page1Text };
  } catch (_) {
    return { infoTitle: "", infoAuthor: "", page1Text: "" };
  } finally {
    if (pdfDoc && typeof pdfDoc.destroy === "function") {
      try {
        await pdfDoc.destroy();
      } catch (_) {}
    } else if (loadingTask && typeof loadingTask.destroy === "function") {
      try {
        await loadingTask.destroy();
      } catch (_) {}
    }
  }
}

async function normalizePdfMetadataWithGemini(rawName, pdfMeta, _thumbDataUrl) {
  if (typeof window.normalizePdfMetadataCloud !== "function") return null;
  if (typeof window.isCadenzaCloudSignedIn !== "function" || !window.isCadenzaCloudSignedIn()) return null;
  try {
    const res = await window.normalizePdfMetadataCloud({
      rawName: rawName || "",
      infoTitle: pdfMeta?.infoTitle || "",
      infoAuthor: pdfMeta?.infoAuthor || "",
      page1Text: pdfMeta?.page1Text || ""
    });
    if (res && res.ok && res.metadata && res.metadata.title) {
      return res.metadata;
    }
    return null;
  } catch (_) {
    return null;
  }
}

async function normalizeSingleScoreRecord(s) {
  if (!s) return false;
  if (!s.isRealPdf) {
    if (s.clean && s.title !== s.clean) {
      s.title = s.clean;
      s.raw = false;
      return true;
    }
    const fallback = inferMusicMetadataFromFilename(s.rawFilename || s.title);
    if (fallback.title && fallback.title !== s.title) {
      s.title = fallback.title;
      s.clean = fallback.title;
    }
    if (fallback.composer && (!s.composer || s.composer === "Compositor por clasificar")) {
      s.composer = fallback.composer;
    }
    s.raw = false;
    return true;
  }

  const rawName = s.rawFilename || s.title;
  const pdfBytes = s.isRealPdf ? (s.pdfBytes || (await loadRealPdfBytesFromDb(s.id))) : null;
  const pdfMeta = await extractRealPdfTextAndMeta(pdfBytes);
  const aiMeta = await normalizePdfMetadataWithGemini(rawName, pdfMeta, s.thumbDataUrl);
  const fallback = inferMusicMetadataFromFilename(rawName);

  s.title = (aiMeta && aiMeta.title) ? aiMeta.title : fallback.title;
  s.clean = s.title;
  if (aiMeta && aiMeta.composer) s.composer = aiMeta.composer;
  else if (fallback.composer && s.composer === "Compositor por clasificar") s.composer = fallback.composer;

  const validPeriods = ["Renacimiento", "Barroco", "Clasicismo", "Romanticismo", "Siglo XX"];
  if (aiMeta && validPeriods.includes(aiMeta.period)) s.period = aiMeta.period;

  const validGroups = ["Guitarra Sola", "Dúo / Cámara", "Guitarra y Orquesta", "Otro Instrumento"];
  if (aiMeta && validGroups.includes(aiMeta.group)) s.group = aiMeta.group;

  s.raw = false;
  await saveRealPdfToDb(s);
  return true;
}

async function normalizeSingleScoreWithAI(scoreId) {
  const s = scores.find((item) => item.id === Number(scoreId));
  if (!s) return;
  showPilotBanner(`✦ Normalizando "${s.clean || s.title}"...`);
  await normalizeSingleScoreRecord(s);
  renderLibrary();
  renderSetlistDrawer();
  showPilotBanner(`✓ "${s.clean || s.title}" normalizada (${s.composer}).`);
}

async function cleanLibraryWithAI() {
  showPilotBanner("✦ Analizando archivos PDF de tu biblioteca...");
  let updatedCount = 0;

  for (const s of scores) {
    if ((s.raw && s.clean && !s.isRealPdf) || s.isRealPdf) {
      const changed = await normalizeSingleScoreRecord(s);
      if (changed) updatedCount++;
    }
  }

  renderLibrary();
  renderSetlistDrawer();
  showPilotBanner(`✓ ${updatedCount} ${updatedCount === 1 ? "obra normalizada" : "obras normalizadas"} y guardadas.`);
}

// ==========================================================================
// P2: DIVIDIR PÁGINA DOBLE APAISADA (SPLIT 2-UP) Y REEMPLAZAR PÁGINA INDIVIDUAL
// ==========================================================================
async function splitDoubleWorkshopPages() {
  const draft = pdfWorkshopDraft;
  if (!draft || !draft.isRealPdf || !window.PDFLib || isPdfWorkshopBusy) {
    triggerPdfToast("Abre un PDF real para dividir páginas dobles");
    return;
  }
  isPdfWorkshopBusy = true;
  try {
    if (!pdfWorkingDoc && draft.pdfBytes) {
      pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
    }
    if (!pdfWorkingDoc) return;

    const total = pdfWorkingDoc.getPageCount();
    const landscapeIndices = [];
    for (let i = 0; i < total; i++) {
      const pg = pdfWorkingDoc.getPage(i);
      const box = (typeof pg.getCropBox === "function" && pg.getCropBox()) || pg.getMediaBox();
      const rot = (((pg.getRotation && pg.getRotation().angle) || 0) % 360 + 360) % 360;
      const visW = rot === 90 || rot === 270 ? box.height : box.width;
      const visH = rot === 90 || rot === 270 ? box.width : box.height;
      if (visW > visH * 1.05) landscapeIndices.push(i);
    }

    let targets = landscapeIndices;
    if (targets.length === 0) {
      const fIdx = Math.max(0, Math.min(total - 1, (focusedWorkshopPage || 1) - 1));
      const ok =
        typeof openCadenzaConfirm === "function"
          ? await openCadenzaConfirm({
              title: "Dividir página actual",
              message: `No se detectaron páginas horizontales (2-up). ¿Deseas dividir la página actual (Pág. ${fIdx + 1}) en mitad izquierda y mitad derecha?`,
              confirmLabel: "Dividir página",
              cancelLabel: "Cancelar"
            })
          : true;
      if (!ok) return;
      targets = [fIdx];
    }

    pushPdfWorkshopUndoState("Dividir página doble (2-up)");

    // Procesar de atrás hacia adelante para no desplazar índices pendientes
    for (let t = targets.length - 1; t >= 0; t--) {
      const idx = targets[t];
      const [rightCopy] = await pdfWorkingDoc.copyPages(pdfWorkingDoc, [idx]);
      pdfWorkingDoc.insertPage(idx + 1, rightCopy);

      const leftPg = pdfWorkingDoc.getPage(idx);
      const rightPg = pdfWorkingDoc.getPage(idx + 1);
      const box = (typeof leftPg.getCropBox === "function" && leftPg.getCropBox()) || leftPg.getMediaBox();
      const rot = (((leftPg.getRotation && leftPg.getRotation().angle) || 0) % 360 + 360) % 360;

      if (rot === 90) {
        const halfH = box.height / 2;
        leftPg.setCropBox(box.x, box.y, box.width, halfH);
        rightPg.setCropBox(box.x, box.y + halfH, box.width, halfH);
      } else if (rot === 180) {
        const halfW = box.width / 2;
        leftPg.setCropBox(box.x + halfW, box.y, halfW, box.height);
        rightPg.setCropBox(box.x, box.y, halfW, box.height);
      } else if (rot === 270) {
        const halfH = box.height / 2;
        leftPg.setCropBox(box.x, box.y + halfH, box.width, halfH);
        rightPg.setCropBox(box.x, box.y, box.width, halfH);
      } else {
        const halfW = box.width / 2;
        leftPg.setCropBox(box.x, box.y, halfW, box.height);
        rightPg.setCropBox(box.x + halfW, box.y, halfW, box.height);
      }

      const baseItem = draft.pageItems[idx] || { kind: "page", rotation: 0 };
      const leftItem = { ...baseItem, id: `split-l-${Date.now()}-${idx}`, thumbUrl: null };
      const rightItem = { ...baseItem, id: `split-r-${Date.now()}-${idx}`, thumbUrl: null, originPage: null };
      draft.pageItems.splice(idx, 1, leftItem, rightItem);
    }

    draft.pageCount = draft.pageItems.length;
    draft.pages = `${draft.pageCount} págs.`;
    await syncWorkingPdfBytesFromDoc();
    renderWorkshopPageStrip();
    triggerPdfToast(
      targets.length === 1
        ? "Página dividida en izquierda y derecha"
        : `${targets.length} páginas dobles divididas (2-up)`
    );
  } catch (err) {
    console.warn("Error dividiendo páginas 2-up:", err);
    triggerPdfToast("No se pudo dividir la página");
  } finally {
    isPdfWorkshopBusy = false;
  }
}

let pendingReplaceWorkshopPageNum = 1;

function triggerReplaceWorkshopPage(pNum) {
  const draft = pdfWorkshopDraft;
  if (!draft || !draft.isRealPdf || isPdfWorkshopBusy) return;
  pendingReplaceWorkshopPageNum = Math.max(1, Math.min(draft.pageItems.length, Number(pNum) || focusedWorkshopPage || 1));
  const inp = document.getElementById("replacePdfPageFileInput");
  if (inp) {
    inp.value = "";
    inp.click();
  }
}

async function handleReplaceWorkshopPageFile(fileList) {
  const file = fileList && fileList[0];
  const draft = pdfWorkshopDraft;
  if (!file || !draft || !draft.isRealPdf || !window.PDFLib || isPdfWorkshopBusy) return;

  isPdfWorkshopBusy = true;
  try {
    if (!pdfWorkingDoc && draft.pdfBytes) {
      pdfWorkingDoc = await loadPdfLibDocSafe(draft.pdfBytes);
    }
    if (!pdfWorkingDoc) return;

    const idx = Math.max(0, Math.min(pdfWorkingDoc.getPageCount() - 1, pendingReplaceWorkshopPageNum - 1));
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
    const isImg = file.type && file.type.startsWith("image/");
    if (!isPdf && !isImg) {
      triggerPdfToast("Elige un archivo PDF o una imagen");
      return;
    }

    pushPdfWorkshopUndoState(`Reemplazar Pág. ${idx + 1}`);

    if (isPdf) {
      const buf = await file.arrayBuffer();
      const srcDoc = await loadPdfLibDocSafe(new Uint8Array(buf));
      if (!srcDoc || srcDoc.getPageCount() === 0) {
        triggerPdfToast("El PDF seleccionado no tiene páginas");
        return;
      }
      const [copied] = await pdfWorkingDoc.copyPages(srcDoc, [0]);
      pdfWorkingDoc.insertPage(idx, copied);
      pdfWorkingDoc.removePage(idx + 1);
    } else {
      const imgEl = await loadImageFileToElement(file);
      const workCanvas = document.createElement("canvas");
      await renderProcessedScanToCanvasAsync({ img: imgEl, rotation: 0, filter: "score", corners: null }, workCanvas, 1750);
      const dataUrl = workCanvas.toDataURL("image/jpeg", 0.9);
      const jpgBytes = dataUrlToUint8Array(dataUrl);
      const embeddedImg = await pdfWorkingDoc.embedJpg(jpgBytes);
      const oldPage = pdfWorkingDoc.getPage(idx);
      const { width: refW, height: refH } = oldPage.getSize();
      const newPage = pdfWorkingDoc.insertPage(idx, [refW || 595.28, refH || 841.89]);
      const scale = Math.min(newPage.getWidth() / embeddedImg.width, newPage.getHeight() / embeddedImg.height);
      const drawW = embeddedImg.width * scale;
      const drawH = embeddedImg.height * scale;
      newPage.drawImage(embeddedImg, {
        x: (newPage.getWidth() - drawW) / 2,
        y: (newPage.getHeight() - drawH) / 2,
        width: drawW,
        height: drawH
      });
      pdfWorkingDoc.removePage(idx + 1);
      workCanvas.width = 0;
      workCanvas.height = 0;
    }

    if (draft.pageItems[idx]) {
      draft.pageItems[idx] = {
        ...draft.pageItems[idx],
        id: `repl-${Date.now()}-${idx}`,
        thumbUrl: null
      };
    }

    await syncWorkingPdfBytesFromDoc();
    renderWorkshopPageStrip();
    const previewBackdrop = document.getElementById("pdfPagePreviewBackdrop");
    if (previewBackdrop && !previewBackdrop.classList.contains("hidden") && typeof renderWorkshopPagePreviewContent === "function") {
      renderWorkshopPagePreviewContent();
    }
    triggerPdfToast(`Página ${idx + 1} reemplazada`);
  } catch (err) {
    console.warn("Error reemplazando página:", err);
    triggerPdfToast("No se pudo reemplazar la página");
  } finally {
    isPdfWorkshopBusy = false;
  }
}

function closePdfModal(e) {
  requestClosePdfModal(e);
}

function triggerPdfToast(msg) {
  const el = document.getElementById("pdfToast");
  if (!el) return;
  clearTimeout(pdfToastClearTimer);
  el.textContent = msg || "";
  el.classList.toggle("is-visible", Boolean(msg));
  if (msg) {
    pdfToastClearTimer = setTimeout(() => {
      el.classList.remove("is-visible");
    }, 2800);
  }
}

// ==========================================================================
// GENERADOR SVG DEMO (Para obras sin PDF real)
// ==========================================================================
function buildPortraitScoreSvg(activeSys = -1) {
  const systems = 6;
  let svg = `<svg viewBox="0 0 820 980" width="100%" height="100%" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">`;

  for (let s = 0; s < systems; s++) {
    const y0 = 40 + s * 156;
    if (activeSys === s) {
      svg += `<rect x="16" y="${y0 - 20}" width="788" height="90" rx="10" fill="rgba(46, 107, 78, 0.14)" stroke="#2e6b4e" stroke-width="1.5"/>`;
    }
    for (let l = 0; l < 5; l++) {
      const y = y0 + l * 12;
      svg += `<line x1="28" y1="${y}" x2="792" y2="${y}" stroke="currentColor" stroke-width="1.1" opacity="0.82"/>`;
    }
    svg += `<text x="34" y="${y0 + 42}" font-size="50" font-family="serif" fill="currentColor">𝄞</text>`;
    svg += `<text x="72" y="${y0 + 14}" font-size="21" font-family="serif" fill="currentColor">♯</text>`;
    [290, 540, 792].forEach((xb) => {
      svg += `<line x1="${xb}" y1="${y0}" x2="${xb}" y2="${y0 + 48}" stroke="currentColor" stroke-width="1.3"/>`;
    });
    svg += `<text x="28" y="${y0 - 9}" font-size="10.5" font-style="italic" opacity="0.7" fill="currentColor">${s * 3 + 1}</text>`;
    if (s % 2 === 0) {
      svg += `<text x="135" y="${y0 - 10}" font-size="12.5" font-weight="bold" font-family="serif" fill="currentColor">C.VII ────</text>`;
    }
    const xs = [115, 155, 195, 240, 330, 375, 425, 480, 580, 635, 690, 745];
    xs.forEach((nx, i) => {
      const ny = y0 + 12 + ((i * 7 + s * 5) % 30);
      svg += `<ellipse cx="${nx}" cy="${ny}" rx="6.3" ry="4.6" transform="rotate(-18 ${nx} ${ny})" fill="currentColor"/>`;
      svg += `<line x1="${nx + 5.6}" y1="${ny}" x2="${nx + 5.6}" y2="${ny - 29}" stroke="currentColor" stroke-width="1.3"/>`;
    });
  }
  svg += `</svg>`;
  return svg;
}

// ==========================================================================
// 2. MODO ESTUDIO
// ==========================================================================
const STAMP_ORDER_STORAGE_KEY = "cadenza_stamp_category_order_v1";
const STAMP_RECENT_STORAGE_KEY = "cadenza_stamp_recent_v1";
const STAMP_CUSTOM_STORAGE_KEY = "cadenza_stamp_custom_v1";
const STAMP_PREFS_STORAGE_KEY = "cadenza_stamp_prefs_v1";

const STAMP_SIZE_MAP = { sm: 13.5, md: 18, lg: 24 };
const STAMP_DEFAULT_RECENT = ["p", "mf", "f", "rit.", "//", "V.S."];

const STAMP_CATEGORY_LABELS = {
  recent: "Recientes",
  accidentals: "Alteraciones y Octavas",
  dynamics: "Dinámicas",
  agogic: "Agógica y Tempo",
  navigation: "Navegación y Ensayo",
  articulation: "Articulación",
  expression: "Expresión",
  guitar: "Guitarra",
  strings: "Cuerdas",
  piano: "Piano",
  winds: "Vientos y Voz"
};

const STAMP_DEFAULT_ORDER = [
  "accidentals",
  "dynamics",
  "agogic",
  "navigation",
  "articulation",
  "expression",
  "guitar",
  "strings",
  "piano",
  "winds"
];

const stampProfiles = {
  // ALTERACIONES Y OCTAVAS
  accidentals: [
    "♯", "♭", "♮",
    "(♯)", "(♭)", "(♮)",
    "×", "♭♭", "8va",
    "8vb", "15ma", "loco"
  ],

  // DINÁMICAS (Intensidad y volumen sonoro)
  dynamics: [
    "ppp", "pp", "p", "mp", "mf", "f", "ff", "fff",
    "sfz", "sffz", "sfp", "fp", "fz", "rfz",
    "cresc.", "dim.", "decresc.", "morendo",
    "<", ">", "sub. p", "sub. f"
  ],

  // AGÓGICA Y TEMPO
  agogic: [
    "rit.", "poco rit.", "rall.",
    "accel.", "string.", "a tempo",
    "meno mosso", "più mosso", "allarg.",
    "smorz.", "calando", "rubato",
    "ad lib.", "senza rit."
  ],

  // NAVEGACIÓN Y ENSAYO
  navigation: [
    "V.S.", "D.C.", "D.S.",
    "Al Coda", "Fine", "Segno",
    "Coda", "attacca", "tacet",
    "G.P.", "solo", "tutti",
    "sim.", "//", "’",
    "(!)", "★", "→"
  ],

  // ARTICULACIÓN Y ADORNOS
  articulation: [
    "•", "▾", "—", "•—",
    ">", "^", "tr", "tr~",
    "arpeg.", "gliss.", "portato",
    "non leg.", "sim."
  ],

  // EXPRESIÓN Y CARÁCTER
  expression: [
    "dolce", "espress.", "cantab.", "legato",
    "pesante", "leggiero", "sotto voce", "marcato"
  ],

  // GUITARRA
  guitar: [
    "p", "i", "m", "a", "e",
    "1", "2", "3", "4", "0",
    "①", "②", "③", "④", "⑤", "⑥",
    "C.I", "C.II", "C.III", "C.IV", "C.V", "C.VI",
    "C.VII", "C.VIII", "C.IX", "C.X", "C.XII", "½C",
    "arm.", "s.t.", "s.p.", "ord.",
    "rasg.", "apoy.", "tir.", "tamb.", "golpe"
  ],

  // CUERDAS (Violín, Viola, Chelo, Contrabajo)
  strings: [
    "Π", "V", "0", "1", "2", "3", "4",
    "I Pos.", "II Pos.", "III Pos.", "IV Pos.", "V Pos.",
    "pizz.", "arco", "s.p.", "s.t.",
    "col legno", "con sord.", "senza sord.",
    "nat.", "ord.", "div.", "unis.",
    "talón", "punta", "vib.", "senza vib.", "◇"
  ],

  // PIANO
  piano: [
    "Ped.", "*", "sost.", "senza Ped.",
    "u.c.", "t.c.", "m.d.", "m.s.",
    "1", "2", "3", "4", "5",
    "8va", "8vb", "loco", "sim."
  ],

  // VIENTOS Y VOZ
  winds: [
    "’", "O", "+", "T-K", "T-K-T", "frull.",
    "con sord.", "senza sord.", "aperto",
    "vib.", "senza vib.", "mezza voce",
    "bocca ch.", "solo", "tutti"
  ]
};

const STAMP_ITALIC_EDITORIAL_SET = new Set([
  "ppp", "pp", "p", "mp", "mf", "f", "ff", "fff",
  "sfz", "sffz", "sfp", "fp", "fz", "rfz",
  "cresc.", "dim.", "decresc.", "morendo", "sub. p", "sub. f",
  "rit.", "poco rit.", "rall.", "accel.", "string.", "a tempo",
  "meno mosso", "più mosso", "allarg.", "smorz.", "calando", "rubato", "ad lib.", "senza rit.",
  "dolce", "espress.", "cantab.", "legato", "pesante", "leggiero", "sotto voce", "marcato",
  "mezza voce", "bocca ch.", "gliss.", "arpeg.", "portato", "non leg.", "sim.",
  "attacca", "tacet", "pizz.", "arco", "con sord.", "senza sord.", "col legno",
  "Ped.", "u.c.", "t.c.", "m.d.", "m.s.", "sost.", "senza Ped.", "tr", "tr~"
]);

let stampCategoryOrder = [...STAMP_DEFAULT_ORDER];
let stampRecentList = [];
let stampCustomList = [];
let currentStampCategory = "dynamics";
let stampSizeKey = "md";
let stampCategoryMenuOpen = false;

let studyTool = "pen";
let inkColor = "#201c19";
let autoMold = false;
let selectedStamp = null;

const WRITING_INPUT_MODE_STORAGE_KEY = "cadenza_writing_input_mode_v1";
const PEN_PALM_GUARD_MS = 2200; // Ventana de rechazo de palma tras detectar stylus (hover o trazo)
const PRE_PEN_PALM_RETRO_MS = 280; // Si la palma apoya justo antes del stylus, descartar la mancha
const PALM_CONTACT_MAX_DIM_PX = 24; // Contacto táctil ancho típico de palma/canto de mano
const PALM_CONTACT_MAX_AREA = 420;

const ERASER_PREFS_STORAGE_KEY = "cadenza_eraser_prefs_v1";
const ERASER_SIZE_RADII = { sm: 8, md: 16, lg: 30 };

let eraserMode = "stroke"; // 'stroke' | 'pixel'
let eraserSize = "md"; // 'sm' | 'md' | 'lg'
let eraserOnlyMarker = false;
let eraserIncludeMolds = true;
let writingInputMode = "auto"; // 'auto' (Auto-Palma) | 'pen' (Solo Stylus) | 'all' (Stylus y dedo)
let strictPenMode = false;
let fingerDrawAllowed = true;
let penHardwareDetected = false;
let lastPenActivityAt = 0;
const activePenPointerIds = new Set();
let lastCommittedTouchStrokeMeta = null;

function getEraserRadius() {
  return ERASER_SIZE_RADII[eraserSize] || 16;
}

function saveEraserPrefs() {
  try {
    localStorage.setItem(
      ERASER_PREFS_STORAGE_KEY,
      JSON.stringify({
        mode: eraserMode,
        size: eraserSize,
        onlyMarker: eraserOnlyMarker,
        includeMolds: eraserIncludeMolds
      })
    );
  } catch (_) {}
}

function syncEraserControlsUI() {
  document.getElementById("btnEraserStroke")?.classList.toggle("active", eraserMode === "stroke");
  document.getElementById("btnEraserPixel")?.classList.toggle("active", eraserMode === "pixel");
  document.getElementById("btnEraserSm")?.classList.toggle("active", eraserSize === "sm");
  document.getElementById("btnEraserMd")?.classList.toggle("active", eraserSize === "md");
  document.getElementById("btnEraserLg")?.classList.toggle("active", eraserSize === "lg");
  const chkMarker = document.getElementById("chkEraserOnlyMarker");
  if (chkMarker) chkMarker.checked = eraserOnlyMarker;
  const chkMolds = document.getElementById("chkEraserIncludeMolds");
  if (chkMolds) chkMolds.checked = eraserIncludeMolds;
}

function loadEraserPrefs() {
  try {
    const raw = localStorage.getItem(ERASER_PREFS_STORAGE_KEY);
    if (raw) {
      const p = JSON.parse(raw);
      if (p.mode === "stroke" || p.mode === "pixel") eraserMode = p.mode;
      if (p.size === "sm" || p.size === "md" || p.size === "lg") eraserSize = p.size;
      if (typeof p.onlyMarker === "boolean") eraserOnlyMarker = p.onlyMarker;
      if (typeof p.includeMolds === "boolean") eraserIncludeMolds = p.includeMolds;
    }
  } catch (_) {}
  syncEraserControlsUI();
}

function setEraserMode(mode, btn) {
  eraserMode = mode === "pixel" ? "pixel" : "stroke";
  syncEraserControlsUI();
  if (btn) btn.classList.add("active");
  saveEraserPrefs();
}

function setEraserSize(size, btn) {
  eraserSize = size === "sm" || size === "lg" ? size : "md";
  syncEraserControlsUI();
  if (btn) btn.classList.add("active");
  saveEraserPrefs();
}

function setEraserOnlyMarker(enabled) {
  eraserOnlyMarker = Boolean(enabled);
  syncEraserControlsUI();
  saveEraserPrefs();
}

function setEraserIncludeMolds(enabled) {
  eraserIncludeMolds = Boolean(enabled);
  syncEraserControlsUI();
  saveEraserPrefs();
}

function setWritingInputMode(mode, btn, opts = {}) {
  const normalized = mode === "pen" || mode === "all" ? mode : "auto";
  writingInputMode = normalized;
  strictPenMode = normalized === "pen";
  fingerDrawAllowed = normalized !== "pen";

  document.getElementById("btnPalmAuto")?.classList.toggle("active", normalized === "auto");
  document.getElementById("btnPalmPen")?.classList.toggle("active", normalized === "pen");
  document.getElementById("btnPalmFinger")?.classList.toggle("active", normalized === "all");
  if (btn) btn.classList.add("active");

  if (!opts.silent) {
    try {
      localStorage.setItem(WRITING_INPUT_MODE_STORAGE_KEY, normalized);
    } catch (_) {}
    const fl = document.getElementById("performerFooterLeft");
    if (fl && performanceMode === "study") {
      const labels = {
        auto: "Modo Estudio • Auto-Palma activo",
        pen: "Modo Estudio • Solo Stylus activo",
        all: "Modo Estudio • Stylus y dedo activos"
      };
      fl.textContent = labels[normalized];
    }
  }
}

function loadWritingInputModePref() {
  let saved = "auto";
  try {
    const raw = localStorage.getItem(WRITING_INPUT_MODE_STORAGE_KEY);
    if (raw === "auto" || raw === "pen" || raw === "all") saved = raw;
  } catch (_) {}
  setWritingInputMode(saved, null, { silent: true });
}

function setFingerDrawAllowed(allowed, btn) {
  setWritingInputMode(allowed ? "all" : "pen", btn);
}

function isPalmLikeTouchEvent(e) {
  if (!e || e.pointerType !== "touch") return false;
  const w = Number(e.width) || 0;
  const h = Number(e.height) || 0;
  if (w >= PALM_CONTACT_MAX_DIM_PX || h >= PALM_CONTACT_MAX_DIM_PX) return true;
  if (w > 1 && h > 1 && w * h >= PALM_CONTACT_MAX_AREA) return true;
  return false;
}

function registerPenActivity(e) {
  if (!e || e.pointerType !== "pen") return;
  penHardwareDetected = true;
  lastPenActivityAt = performance.now();
  if (e.type === "pointerdown") {
    activePenPointerIds.add(e.pointerId);
  } else if (e.type === "pointerup" || e.type === "pointercancel" || e.type === "pointerleave") {
    activePenPointerIds.delete(e.pointerId);
  }
}

function shouldOneFingerTouchPan(e) {
  if (!e || e.pointerType !== "touch") return false;
  if (zoomScale <= 1.02) return false;
  if (isPalmLikeTouchEvent(e)) return false;
  if (!isWritingAllowed()) return true;
  return writingInputMode === "pen" || (writingInputMode === "auto" && penHardwareDetected);
}

function shouldRejectTouchForWriting(e) {
  if (!e || e.pointerType !== "touch") return false;
  if (isMultiTouchPinching) return true;
  if (shouldOneFingerTouchPan(e)) return true;
  if (writingInputMode === "pen" || strictPenMode || !fingerDrawAllowed) return true;
  if (writingInputMode === "auto") {
    if (activePenPointerIds.size > 0) return true;
    if (penHardwareDetected && performance.now() - lastPenActivityAt < PEN_PALM_GUARD_MS) return true;
    if (isPalmLikeTouchEvent(e)) return true;
  }
  return false;
}

function discardRecentAccidentalPalmTouch() {
  // 1. Cancelar cualquier trazo táctil aún en curso (palma que apoyó instantes antes del stylus)
  window.dispatchEvent(new CustomEvent("cadenza:cancel-active-stroke", { detail: { reason: "pen-takeover", onlyTouch: true } }));

  // 2. Si hace <= 280ms se cerró un toque táctil muy corto/pequeño (típica mancha de apoyo de palma), retirarlo
  const meta = lastCommittedTouchStrokeMeta;
  if (!meta) return;
  lastCommittedTouchStrokeMeta = null;
  if (performance.now() - meta.committedAt > PRE_PEN_PALM_RETRO_MS) return;
  if (meta.pathLen > 28 && meta.pointCount > 12) return;

  const list = studyPageStrokes[meta.key];
  if (!Array.isArray(list) || list.length === 0) return;
  const idx = list.findIndex((s) => s && s.id === meta.strokeId);
  if (idx === -1) return;

  list.splice(idx, 1);
  const undoStack = studyUndoStacks[meta.key];
  if (Array.isArray(undoStack) && undoStack.length > 0) {
    undoStack.pop();
  }
  if (meta.liveActive && window.CadenzaLiveSession?.emitStrokeRemove) {
    window.CadenzaLiveSession.emitStrokeRemove(meta.targetPage, meta.strokeId);
  }
  redrawSingleFolioCanvas(meta.pageOffset);
  saveStudyAnnotationsForCurrentPage();
}

function loadStampPreferences() {
  try {
    const rawOrder = localStorage.getItem(STAMP_ORDER_STORAGE_KEY);
    if (rawOrder) {
      const parsed = JSON.parse(rawOrder);
      if (Array.isArray(parsed)) {
        const valid = parsed.filter((k) => STAMP_DEFAULT_ORDER.includes(k));
        const missing = STAMP_DEFAULT_ORDER.filter((k) => !valid.includes(k));
        stampCategoryOrder = [...valid, ...missing];
      }
    }
  } catch (_) {
    stampCategoryOrder = [...STAMP_DEFAULT_ORDER];
  }
  try {
    const rawRecent = localStorage.getItem(STAMP_RECENT_STORAGE_KEY);
    if (rawRecent) {
      const parsed = JSON.parse(rawRecent);
      if (Array.isArray(parsed)) {
        stampRecentList = parsed.filter((s) => typeof s === "string" && s.trim()).slice(0, 6);
      }
    }
  } catch (_) {
    stampRecentList = [];
  }
  try {
    const rawCustom = localStorage.getItem(STAMP_CUSTOM_STORAGE_KEY);
    if (rawCustom) {
      const parsed = JSON.parse(rawCustom);
      if (Array.isArray(parsed)) {
        stampCustomList = parsed.filter((s) => typeof s === "string" && s.trim()).slice(0, 18);
      }
    }
  } catch (_) {
    stampCustomList = [];
  }
  try {
    const rawPrefs = localStorage.getItem(STAMP_PREFS_STORAGE_KEY);
    if (rawPrefs) {
      const p = JSON.parse(rawPrefs);
      if (p.sizeKey && STAMP_SIZE_MAP[p.sizeKey]) stampSizeKey = p.sizeKey;
      if (p.lastCat && (p.lastCat === "recent" || stampProfiles[p.lastCat])) {
        currentStampCategory = p.lastCat;
      }
    }
  } catch (_) {}
  syncStampSizeUI();
}

function saveStampPreferences() {
  try {
    localStorage.setItem(STAMP_PREFS_STORAGE_KEY, JSON.stringify({
      sizeKey: stampSizeKey,
      lastCat: currentStampCategory
    }));
  } catch (_) {}
}

function saveStampCategoryOrder() {
  try {
    localStorage.setItem(STAMP_ORDER_STORAGE_KEY, JSON.stringify(stampCategoryOrder));
  } catch (_) {}
}

function isStampOrderCustomized() {
  return stampCategoryOrder.some((k, idx) => STAMP_DEFAULT_ORDER[idx] !== k);
}

function getEditorialStampFontOverride(text) {
  const clean = String(text || "").trim();
  const isItalic = STAMP_ITALIC_EDITORIAL_SET.has(clean);
  return {
    fontFamily: "'EB Garamond', Georgia, serif",
    fontStyle: isItalic ? "italic" : "normal",
    fontWeight: "700",
    letterSpacing: isItalic ? "0.01em" : "0.015em",
    isItalic
  };
}

function getStampListForCategory(key) {
  if (key === "recent") {
    const baseRecents = stampRecentList.length > 0 ? stampRecentList : STAMP_DEFAULT_RECENT;
    const merged = [];
    const seen = new Set();
    for (const s of [...stampCustomList, ...baseRecents]) {
      if (!seen.has(s)) {
        seen.add(s);
        merged.push(s);
      }
    }
    return merged;
  }
  return stampProfiles[key] || [];
}

function recordRecentStamp(text) {
  const clean = String(text || "").trim();
  if (!clean) return;
  stampRecentList = [clean, ...stampRecentList.filter((s) => s !== clean)].slice(0, 6);
  try {
    localStorage.setItem(STAMP_RECENT_STORAGE_KEY, JSON.stringify(stampRecentList));
  } catch (_) {}
  if (currentStampCategory === "recent") {
    switchStampTab("recent");
  }
}

function syncStampSizeUI() {
  document.querySelectorAll(".stamp-size-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.stampSize === stampSizeKey);
  });
}

function setStampSize(sizeKey) {
  if (!STAMP_SIZE_MAP[sizeKey]) return;
  stampSizeKey = sizeKey;
  syncStampSizeUI();
  saveStampPreferences();
  resetToolRailInactivityTimer();
}

async function promptAddCustomStamp() {
  closeStampCategoryMenu();
  const val = await openCadenzaPrompt({
    title: "Nuevo sello personalizado",
    message: "Escribe un símbolo o indicación breve (ej. V.S., respirar, sul tasto):",
    placeholder: "Ej. respirar",
    defaultValue: "",
    confirmText: "Agregar sello"
  });
  const clean = typeof val === "string" ? val.trim().slice(0, 14) : "";
  if (!clean) return;
  if (!stampCustomList.includes(clean)) {
    stampCustomList.unshift(clean);
    stampCustomList = stampCustomList.slice(0, 18);
    try {
      localStorage.setItem(STAMP_CUSTOM_STORAGE_KEY, JSON.stringify(stampCustomList));
    } catch (_) {}
  }
  currentStampCategory = "recent";
  selectedStamp = clean;
  studyTool = "stamp";
  saveStampPreferences();
  switchStampTab("recent");
  if (typeof showCadenzaToast === "function") {
    showCadenzaToast(`Sello "${clean}" agregado en Recientes`, { duration: 2400 });
  }
}

function deleteCustomStamp(idx, e) {
  if (e) {
    e.preventDefault();
    e.stopPropagation();
  }
  const list = getStampListForCategory("recent");
  const target = list[idx];
  if (!target) return;
  stampCustomList = stampCustomList.filter((s) => s !== target);
  try {
    localStorage.setItem(STAMP_CUSTOM_STORAGE_KEY, JSON.stringify(stampCustomList));
  } catch (_) {}
  if (selectedStamp === target) selectedStamp = null;
  switchStampTab("recent");
}

function ensureStampCategoryMenuPortal() {
  const menu = document.getElementById("stampCategoryMenu");
  if (menu && menu.parentElement !== document.body) {
    document.body.appendChild(menu);
  }
  return menu;
}

function positionStampCategoryMenu() {
  const trigger = document.getElementById("stampCategoryTrigger");
  const menu = ensureStampCategoryMenuPortal();
  if (!trigger || !menu) return;
  const r = trigger.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const menuW = Math.max(226, Math.round(r.width + 20));
  menu.style.width = `${menuW}px`;

  const estH = Math.min(440, menu.scrollHeight || 395);
  let left = r.left;
  if (left + menuW > vw - 10) left = Math.max(10, vw - menuW - 10);

  let top = r.bottom + 5;
  if (top + estH > vh - 12 && r.top - estH - 5 >= 10) {
    top = r.top - estH - 5;
  } else if (top + estH > vh - 12) {
    top = Math.max(10, vh - estH - 12);
  }

  menu.style.left = `${Math.round(left)}px`;
  menu.style.top = `${Math.round(top)}px`;
}

function renderStampCategoryMenu() {
  const menu = ensureStampCategoryMenuPortal();
  if (!menu) return;

  const orderedKeys = ["recent", ...stampCategoryOrder];
  const rowsHtml = orderedKeys.map((key, idx) => {
    const label = STAMP_CATEGORY_LABELS[key] || key;
    const isSel = currentStampCategory === key;
    const isPinned = key === "recent";
    const handleHtml = isPinned
      ? `<span class="stamp-cat-pin" title="Fija arriba" aria-hidden="true">★</span>`
      : `<span class="stamp-cat-grip" data-cat-grip="${key}" title="Arrastra para reordenar" aria-label="Reordenar ${label}">⋮⋮</span>`;
    const divider = idx === 0 ? `<div class="stamp-cat-menu-divider" aria-hidden="true"></div>` : "";
    return `<div class="stamp-cat-option${isSel ? " is-selected" : ""}" role="option" aria-selected="${isSel ? "true" : "false"}" data-cat-key="${key}" data-pinned="${isPinned ? "1" : "0"}">${handleHtml}<span class="stamp-cat-name">${label}</span>${isSel ? '<span class="stamp-cat-check" aria-hidden="true">✓</span>' : ""}</div>${divider}`;
  }).join("");

  const resetHtml = isStampOrderCustomized()
    ? `<button type="button" class="stamp-cat-reset-btn" onclick="resetStampCategoryOrder()">Restablecer orden</button>`
    : "";

  menu.innerHTML = rowsHtml + resetHtml;

  menu.querySelectorAll(".stamp-cat-option").forEach((row) => {
    row.addEventListener("click", (e) => {
      if (e.target.closest(".stamp-cat-grip")) return;
      const key = row.dataset.catKey;
      if (!key) return;
      switchStampTab(key);
      closeStampCategoryMenu();
    });
  });

  bindStampCategoryDrag(menu);
}

function bindStampCategoryDrag(menu) {
  menu.querySelectorAll(".stamp-cat-grip").forEach((grip) => {
    grip.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      const dragRow = grip.closest(".stamp-cat-option");
      if (!dragRow) return;
      const dragKey = dragRow.dataset.catKey;
      if (!dragKey || dragKey === "recent") return;

      dragRow.classList.add("is-dragging");
      let dropTargetKey = null;
      let dropPosition = "before";

      const clearIndicators = () => {
        menu.querySelectorAll(".stamp-cat-option").forEach((r) => {
          r.classList.remove("is-drop-before", "is-drop-after");
        });
      };

      const onMove = (ev) => {
        ev.preventDefault();
        const rows = Array.from(menu.querySelectorAll('.stamp-cat-option[data-pinned="0"]'));
        clearIndicators();
        dropTargetKey = null;

        for (let i = 0; i < rows.length; i++) {
          const row = rows[i];
          const rect = row.getBoundingClientRect();
          if (ev.clientY <= rect.bottom || i === rows.length - 1) {
            const midY = rect.top + rect.height / 2;
            const pos = ev.clientY < midY ? "before" : "after";
            if (row !== dragRow) {
              dropTargetKey = row.dataset.catKey;
              dropPosition = pos;
              row.classList.add(pos === "before" ? "is-drop-before" : "is-drop-after");
            }
            break;
          }
        }
      };

      const onUp = () => {
        dragRow.classList.remove("is-dragging");
        clearIndicators();
        window.removeEventListener("pointermove", onMove, true);
        window.removeEventListener("pointerup", onUp, true);
        window.removeEventListener("pointercancel", onUp, true);

        if (dropTargetKey && dropTargetKey !== dragKey) {
          const nextOrder = stampCategoryOrder.filter((k) => k !== dragKey);
          const targetIdx = nextOrder.indexOf(dropTargetKey);
          if (targetIdx >= 0) {
            const insertIdx = dropPosition === "before" ? targetIdx : targetIdx + 1;
            nextOrder.splice(insertIdx, 0, dragKey);
            stampCategoryOrder = nextOrder;
            saveStampCategoryOrder();
            renderStampCategoryMenu();
            positionStampCategoryMenu();
          }
        }
      };

      window.addEventListener("pointermove", onMove, true);
      window.addEventListener("pointerup", onUp, true);
      window.addEventListener("pointercancel", onUp, true);
    });
  });
}

function resetStampCategoryOrder() {
  stampCategoryOrder = [...STAMP_DEFAULT_ORDER];
  saveStampCategoryOrder();
  renderStampCategoryMenu();
  if (typeof showCadenzaToast === "function") {
    showCadenzaToast("Orden de sellos restablecido", { duration: 2000 });
  }
}

function toggleStampCategoryMenu(e) {
  if (e) e.stopPropagation();
  const menu = ensureStampCategoryMenuPortal();
  const trigger = document.getElementById("stampCategoryTrigger");
  if (!menu || !trigger) return;
  if (stampCategoryMenuOpen) {
    closeStampCategoryMenu();
    return;
  }
  renderStampCategoryMenu();
  menu.classList.remove("hidden");
  stampCategoryMenuOpen = true;
  trigger.setAttribute("aria-expanded", "true");
  positionStampCategoryMenu();
}

function closeStampCategoryMenu() {
  const menu = document.getElementById("stampCategoryMenu");
  const trigger = document.getElementById("stampCategoryTrigger");
  if (menu) menu.classList.add("hidden");
  if (trigger) trigger.setAttribute("aria-expanded", "false");
  stampCategoryMenuOpen = false;
}

function switchStampTab(key) {
  const safeCat = key === "recent" || stampProfiles[key] ? key : "dynamics";
  currentStampCategory = safeCat;
  saveStampPreferences();

  const lbl = document.getElementById("stampCategoryLabel");
  if (lbl) lbl.textContent = STAMP_CATEGORY_LABELS[safeCat] || "Dinámicas";

  const grid = document.getElementById("stampGrid");
  if (!grid) return;
  const list = getStampListForCategory(safeCat);
  if (studyTool === "stamp" && (!selectedStamp || !list.includes(selectedStamp))) {
    selectedStamp = list[0] || "mf";
  }

  grid.innerHTML = list
    .map((st, idx) => {
      const activeCls = selectedStamp === st && studyTool === "stamp" ? " active" : "";
      const ed = getEditorialStampFontOverride(st);
      const italicCls = ed.isItalic ? " is-editorial-italic" : "";
      const longAttr = st.length >= 6 ? ' data-long="true"' : "";
      const safeKey = String(safeCat).replace(/'/g, "\\'");
      const isCustomInRecent = safeCat === "recent" && stampCustomList.includes(st);
      const delHtml = isCustomInRecent
        ? `<span class="stamp-custom-del" onclick="deleteCustomStamp(${idx}, event)" title="Quitar sello personalizado">×</span>`
        : "";
      return `<button type="button" class="stamp-btn${activeCls}${italicCls}"${longAttr} data-stamp-idx="${idx}" onclick="chooseStampByIndex('${safeKey}', ${idx}, this)">${st}${delHtml}</button>`;
    })
    .join("");
}

function chooseStampByIndex(catKey, idx, btn) {
  const list = getStampListForCategory(catKey);
  const st = list[idx];
  if (!st) return;
  chooseStamp(st, btn);
}

function toggleStampPopover(forceState) {
  document.getElementById("brushPopover")?.classList.add("hidden");
  document.getElementById("smartFontPopover")?.classList.add("hidden");
  closeStampCategoryMenu();
  const pop = document.getElementById("stampPopover");
  if (!pop) return;
  const show = typeof forceState === "boolean" ? forceState : pop.classList.contains("hidden");
  pop.classList.toggle("hidden", !show);
  document.getElementById("btnStamps")?.classList.toggle("active", show);
  if (show) {
    studyTool = "stamp";
    if (!selectedStamp) {
      const list = getStampListForCategory(currentStampCategory);
      selectedStamp = list[0] || "mf";
    }
    syncStampSizeUI();
    switchStampTab(currentStampCategory);
    const fl = document.getElementById("performerFooterLeft");
    if (fl && performanceMode === "study") {
      fl.textContent = `Modo Estudio • Sello activo: ${selectedStamp}`;
    }
  } else if (studyTool === "stamp") {
    setStudyTool("pen");
  }
}

function chooseStamp(st, btn) {
  selectedStamp = st;
  studyTool = "stamp";
  document.querySelectorAll("#stampGrid .stamp-btn").forEach((b) => b.classList.remove("active"));
  if (btn) btn.classList.add("active");
  document.getElementById("btnStamps")?.classList.add("active");
  const fl = document.getElementById("performerFooterLeft");
  if (fl && performanceMode === "study") {
    fl.textContent = `Modo Estudio • Sello activo: ${selectedStamp}`;
  }
  // Multi-Stamp: mantener la paleta abierta para estampar continuamente
  resetToolRailInactivityTimer();
}

function setStampInk(color, btn) {
  inkColor = color;
  document.querySelectorAll(".stamp-ink-dot").forEach((d) => d.classList.toggle("active", d === btn));
  const dot = document.getElementById("brushSwatchDot");
  if (dot) dot.style.background = color;
  resetToolRailInactivityTimer();
}

// ==========================================================================
// 6 TIPOGRAFÍAS EDITORIALES MUSICALES PARA EL BOTÓN T (TRAZO LIBRE A TEXTO)
// ==========================================================================
const SMART_TEXT_FONT_STORAGE_KEY = "cadenza_smart_text_font_v1";
const SMART_TEXT_FONTS = [
  {
    id: "garamond",
    name: "Urtext Clásica",
    fontFamily: "'EB Garamond', Georgia, serif",
    fontStyle: "normal",
    fontWeight: "600",
    letterSpacing: "0.01em"
  },
  {
    id: "cormorant-italic",
    name: "Agógica Italiana",
    fontFamily: "'Cormorant Garamond', Georgia, serif",
    fontStyle: "italic",
    fontWeight: "700",
    letterSpacing: "0.015em"
  },
  {
    id: "playfair",
    name: "Edición Romántica",
    fontFamily: "'Playfair Display', Georgia, serif",
    fontStyle: "normal",
    fontWeight: "600",
    letterSpacing: "0.01em"
  },
  {
    id: "crimson",
    name: "Conservatorio",
    fontFamily: "'Crimson Pro', Georgia, serif",
    fontStyle: "normal",
    fontWeight: "600",
    letterSpacing: "0.01em"
  },
  {
    id: "cinzel",
    name: "Versalitas",
    fontFamily: "'Cinzel', Georgia, serif",
    fontStyle: "normal",
    fontWeight: "600",
    letterSpacing: "0.05em"
  },
  {
    id: "inter",
    name: "Estudio Contemporáneo",
    fontFamily: "'Inter', system-ui, sans-serif",
    fontStyle: "normal",
    fontWeight: "600",
    letterSpacing: "-0.01em"
  }
];

let selectedSmartTextFontId = "garamond";

function loadSmartTextFontPref() {
  try {
    const saved = localStorage.getItem(SMART_TEXT_FONT_STORAGE_KEY);
    if (saved && SMART_TEXT_FONTS.some((f) => f.id === saved)) {
      selectedSmartTextFontId = saved;
    }
  } catch (_) {}
}

function getSelectedSmartTextFont() {
  return SMART_TEXT_FONTS.find((f) => f.id === selectedSmartTextFontId) || SMART_TEXT_FONTS[0];
}

function selectSmartTextFont(fontId) {
  if (!SMART_TEXT_FONTS.some((f) => f.id === fontId)) return;
  selectedSmartTextFontId = fontId;
  try {
    localStorage.setItem(SMART_TEXT_FONT_STORAGE_KEY, fontId);
  } catch (_) {}
  renderSmartFontPopover();
  switchStampTab(currentStampCategory || "dynamics");
  if (selectedMoldId) {
    const chosenFont = getSelectedSmartTextFont();
    [0, 1].forEach((offset) => {
      const key = getStudyPageKey(offset);
      const list = studyPageMoldItems[key] || [];
      const found = list.find((m) => m.id === selectedMoldId);
      if (found) {
        found.fontFamily = chosenFont.fontFamily;
        found.fontStyle = chosenFont.fontStyle;
        found.fontWeight = chosenFont.fontWeight;
        found.letterSpacing = chosenFont.letterSpacing;
      }
    });
    renderMoldLayer();
    saveStudyAnnotationsForCurrentPage();
  }
  resetToolRailInactivityTimer();
}

function renderSmartFontPopover() {
  const pop = document.getElementById("smartFontPopover");
  if (!pop) return;
  pop.innerHTML = `
    <div class="smart-font-list">
      ${SMART_TEXT_FONTS.map((f) => {
        const isActive = f.id === selectedSmartTextFontId;
        return `
          <button type="button" class="smart-font-opt ${isActive ? "active" : ""}" onclick="selectSmartTextFont('${f.id}')" title="${f.name}">
            <span class="sf-word" style="font-family:${f.fontFamily};font-style:${f.fontStyle};font-weight:${f.fontWeight};letter-spacing:${f.letterSpacing};">Cadenza</span>
          </button>
        `;
      }).join("")}
    </div>
  `;
}

function toggleSmartFontPopover(forceState) {
  const pop = document.getElementById("smartFontPopover");
  if (!pop) return;
  const show = typeof forceState === "boolean" ? forceState : pop.classList.contains("hidden");
  if (show) {
    document.getElementById("brushPopover")?.classList.add("hidden");
    document.getElementById("stampPopover")?.classList.add("hidden");
    renderSmartFontPopover();
    pop.classList.remove("hidden");
  } else {
    pop.classList.add("hidden");
  }
}

function resetFloatingPopoverPosition(popoverId) {
  const pop = document.getElementById(popoverId);
  if (!pop) return;
  pop.classList.remove("is-user-dragged");
  pop.style.removeProperty("left");
  pop.style.removeProperty("top");
  pop.style.removeProperty("right");
  pop.style.removeProperty("bottom");
  pop.style.removeProperty("transform");
  pop.style.removeProperty("width");
}

function bindFloatingPopoverDrag(popoverId, headerId, gripSelector) {
  const pop = document.getElementById(popoverId);
  const header = document.getElementById(headerId);
  if (!pop || !header) return;

  let isDragging = false;
  let hasMoved = false;
  let startedOnGrip = false;
  let activePointerId = null;
  let startX = 0;
  let startY = 0;
  let origLeft = 0;
  let origTop = 0;

  header.style.touchAction = "none";
  header.style.cursor = "grab";

  header.addEventListener("pointerdown", (e) => {
    if (e.target.closest("button, input, select, a, .metro-beat-node")) return;
    isDragging = true;
    hasMoved = false;
    startedOnGrip = Boolean(
      (gripSelector && e.target.closest(gripSelector)) ||
      e.target.closest(".stamp-drag-grip, .metro-drag-grip, .study-audio-drag-grip")
    );
    activePointerId = e.pointerId;
    header.style.cursor = "grabbing";
    try {
      header.setPointerCapture(e.pointerId);
    } catch (_) {}

    const rect = pop.getBoundingClientRect();
    origLeft = rect.left;
    origTop = rect.top;
    startX = e.clientX;
    startY = e.clientY;
    e.preventDefault();
    e.stopPropagation();
  });

  header.addEventListener("pointermove", (e) => {
    if (!isDragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;

    if (!hasMoved) {
      if (Math.hypot(dx, dy) < 5) return;
      hasMoved = true;
      const rect = pop.getBoundingClientRect();
      pop.classList.add("is-user-dragged");
      pop.style.setProperty("left", `${origLeft}px`, "important");
      pop.style.setProperty("top", `${origTop}px`, "important");
      pop.style.setProperty("right", "auto", "important");
      pop.style.setProperty("bottom", "auto", "important");
      pop.style.setProperty("transform", "none", "important");
      pop.style.setProperty("width", `${rect.width}px`, "important");
    }

    const w = pop.offsetWidth || 240;
    const h = pop.offsetHeight || 180;
    const newX = Math.max(6, Math.min(window.innerWidth - w - 6, origLeft + dx));
    const newY = Math.max(6, Math.min(window.innerHeight - Math.min(h, 96) - 6, origTop + dy));

    pop.style.setProperty("left", `${Math.round(newX)}px`, "important");
    pop.style.setProperty("top", `${Math.round(newY)}px`, "important");
    pop.style.setProperty("right", "auto", "important");
    pop.style.setProperty("bottom", "auto", "important");
    pop.style.setProperty("transform", "none", "important");
    e.preventDefault();
  });

  const endDrag = (e) => {
    if (!isDragging || (activePointerId !== null && e.pointerId !== activePointerId)) return;
    const wasTapWithoutMove = !hasMoved;
    const shouldResetPosition = wasTapWithoutMove && (startedOnGrip || pop.classList.contains("is-user-dragged"));
    isDragging = false;
    hasMoved = false;
    startedOnGrip = false;
    activePointerId = null;
    header.style.cursor = "grab";
    try {
      header.releasePointerCapture(e.pointerId);
    } catch (_) {}

    if (shouldResetPosition) {
      resetFloatingPopoverPosition(popoverId);
    }
  };

  header.addEventListener("pointerup", endDrag);
  header.addEventListener("pointercancel", endDrag);
}

function initStampPaletteDrag() {
  loadStampPreferences();
  switchStampTab(currentStampCategory || "dynamics");
  bindFloatingPopoverDrag("stampPopover", "stampPaletteHeader", ".stamp-drag-grip");
  bindFloatingPopoverDrag("performerListenPopover", "studyAudioHeader", ".study-audio-drag-grip");
  document.addEventListener("pointerdown", (e) => {
    if (!stampCategoryMenuOpen) return;
    if (e.target.closest("#stampCategoryMenu, #stampCategoryTrigger")) return;
    closeStampCategoryMenu();
  });
  window.addEventListener("resize", closeStampCategoryMenu);
}

let brushWidth = 2.4;
let brushOpacity = 1.0;
const ANNOTATIONS_STORAGE_KEY = "cadenza_annotations_v1";
const studyPageStrokes = {};
const studyPageMoldItems = {};
const studyUndoStacks = {};
const studyRedoStacks = {};
const studyBookmarks = {};

let activeAnnotationOffset = 0; // 0 = folio izquierdo (pageNum), 1 = folio derecho (pageNum + 1)

function getStudyPageKey(pageOffset = activeAnnotationOffset) {
  const targetPage = Math.max(1, (pageNum || 1) + (pageOffset || 0));
  return `${activeScore ? activeScore.id : 1}:${targetPage}`;
}

function getFolioElements(pageOffset = 0) {
  const isRight = pageOffset === 1;
  return {
    pageOffset: isRight ? 1 : 0,
    wrap: document.getElementById(isRight ? "performerWrapRight" : "performerWrap"),
    transformLayer: document.getElementById(isRight ? "folioTransformLayerRight" : "folioTransformLayer"),
    canvas: document.getElementById(isRight ? "performerCanvasRight" : "performerCanvas"),
    moldLayer: document.getElementById(isRight ? "performerMoldLayerRight" : "performerMoldLayer")
  };
}

async function loadStudyAnnotationsFromStorage() {
  // 1. Cargar primero de localStorage por retrocompatibilidad inmediata
  try {
    const raw = localStorage.getItem(ANNOTATIONS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.strokes) Object.assign(studyPageStrokes, parsed.strokes);
      if (parsed && parsed.molds) Object.assign(studyPageMoldItems, parsed.molds);
    }
  } catch (_) {}

  // 2. Hidratar desde IndexedDB (Fase D - E2: capacidad ilimitada de páginas anotadas)
  try {
    const db = await openPilotDb();
    await new Promise((resolve) => {
      const tx = db.transaction(ANNOTATIONS_IDB_STORE, "readonly");
      const req = tx.objectStore(ANNOTATIONS_IDB_STORE).get("master_annotations_v1");
      req.onsuccess = () => {
        const record = req.result;
        if (record) {
          if (record.strokes) Object.assign(studyPageStrokes, record.strokes);
          if (record.molds) Object.assign(studyPageMoldItems, record.molds);
        } else if (Object.keys(studyPageStrokes).length > 0 || Object.keys(studyPageMoldItems).length > 0) {
          // Migrar automáticamente datos existentes de localStorage hacia IndexedDB
          persistStudyAnnotationsToStorage();
        }
        resolve();
      };
      req.onerror = () => resolve();
    });
  } catch (_) {}
}

function persistStudyAnnotationsToStorage() {
  const payload = {
    id: "master_annotations_v1",
    strokes: studyPageStrokes,
    molds: studyPageMoldItems,
    updatedAt: Date.now()
  };

  // Guardar en IndexedDB sin límite de 5MB
  openPilotDb()
    .then((db) => {
      const tx = db.transaction(ANNOTATIONS_IDB_STORE, "readwrite");
      tx.objectStore(ANNOTATIONS_IDB_STORE).put(payload);
    })
    .catch(() => {});

  // Espejo ligero en localStorage mientras quepa en cuota
  try {
    localStorage.setItem(
      ANNOTATIONS_STORAGE_KEY,
      JSON.stringify({ strokes: studyPageStrokes, molds: studyPageMoldItems })
    );
  } catch (_) {}
}

let activePerformerContext = "read"; // 'read' | 'annotate' | 'rehearse' | 'listen' | 'ai' | 'more'

function syncPerformerContextButtonsUI() {
  const map = {
    annotate: "btnCtxAnnotate",
    rehearse: "btnCtxRehearse",
    listen: "btnCtxListen",
    ai: "btnCtxAi",
    more: "btnCtxMore"
  };
  Object.entries(map).forEach(([ctxKey, btnId]) => {
    const btn = document.getElementById(btnId);
    if (btn) btn.classList.toggle("active", activePerformerContext === ctxKey);
  });
  const performer = document.getElementById("mode-performer");
  if (performer) {
    performer.dataset.activeContext = activePerformerContext;
  }
}

function closePerformerMorePopover() {
  document.getElementById("performerMorePopover")?.classList.add("hidden");
  if (activePerformerContext === "more") {
    activePerformerContext = "read";
    syncPerformerContextButtonsUI();
  }
}

function closePerformerListenPopover(opts = {}) {
  // En modo video de YouTube: solo se cierra al pulsar el botón de Audio de estudio (o forzado al salir de Modo Estudio)
  if (typeof refYtActive !== "undefined" && refYtActive && !opts.force) {
    return;
  }
  document.getElementById("performerListenPopover")?.classList.add("hidden");
  if (typeof pauseYouTubeIfHidden === "function") pauseYouTubeIfHidden();
  if (activePerformerContext === "listen") {
    activePerformerContext = "read";
    syncPerformerContextButtonsUI();
  }
  syncListenChipActiveState();
}

function toggleListenPopover(e) {
  if (e) e.stopPropagation();
  document.getElementById("metronomePopover")?.classList.add("hidden");
  document.getElementById("bookmarksPopover")?.classList.add("hidden");
  closeTunerPopoverAndStop();
  const pop = document.getElementById("performerListenPopover");
  if (!pop) return;
  const willShow = pop.classList.contains("hidden");
  pop.classList.toggle("hidden", !willShow);
  if (!willShow) {
    closeMetroSoundMenu();
    if (typeof pauseYouTubeIfHidden === "function") pauseYouTubeIfHidden();
  }
  syncListenChipActiveState();
}

function openCurrentScoreInPdfWorkshop() {
  closePerformerMorePopover();
  document.getElementById("metronomePopover")?.classList.add("hidden");
  document.getElementById("performerListenPopover")?.classList.add("hidden");
  document.getElementById("bookmarksPopover")?.classList.add("hidden");
  closeTunerPopoverAndStop();
  if (typeof saveStudyAnnotationsForCurrentPage === "function") {
    saveStudyAnnotationsForCurrentPage();
  }
  const sId = activeScore ? activeScore.id : (scores[0] ? scores[0].id : 1);
  openPdfModalById(sId);
}

function toggleAudioFollowFromContext() {
  toggleAudioFollow();
  const btn = document.getElementById("btnStudyAudioFollowToggle");
  if (btn) {
    btn.textContent = audioTimer ? "Detener Escucha Activa" : "Activar Escucha Activa";
    btn.classList.toggle("active", Boolean(audioTimer));
  }
}

function togglePerformerContext(ctxName, e) {
  if (e) e.stopPropagation();

  // Si toca el contexto ya activo, vuelve a Modo Lectura limpia
  const isTogglingOff = activePerformerContext === ctxName;
  const nextCtx = isTogglingOff ? "read" : ctxName;

  // Cerrar paneles secundarios antes de abrir el nuevo contexto
  document.getElementById("performerListenPopover")?.classList.add("hidden");
  document.getElementById("performerMorePopover")?.classList.add("hidden");
  document.getElementById("brushPopover")?.classList.add("hidden");
  document.getElementById("stampPopover")?.classList.add("hidden");

  if (nextCtx !== "annotate") {
    const rail = document.getElementById("performerToolRail");
    if (rail && !rail.classList.contains("rail-collapsed")) {
      toggleToolRailCollapse(false);
    }
  }
  if (nextCtx !== "rehearse") {
    document.getElementById("metronomePopover")?.classList.add("hidden");
    closeTunerPopoverAndStop();
  }
  if (nextCtx !== "ai") {
    toggleBachGptChat(false);
  }

  activePerformerContext = nextCtx;
  syncPerformerContextButtonsUI();

  if (nextCtx === "annotate") {
    toggleToolRailCollapse(true);
  } else if (nextCtx === "rehearse") {
    syncRehearsalContextBanner();
    document.getElementById("metronomePopover")?.classList.remove("hidden");
  } else if (nextCtx === "listen") {
    const btn = document.getElementById("btnStudyAudioFollowToggle");
    if (btn) {
      btn.textContent = audioTimer ? "Detener Escucha Activa" : "Activar Escucha Activa";
      btn.classList.toggle("active", Boolean(audioTimer));
    }
    document.getElementById("performerListenPopover")?.classList.remove("hidden");
  } else if (nextCtx === "ai") {
    const sId = activeScore ? activeScore.id : 1;
    openBachGptSpecificWorkMode(sId);
    toggleBachGptChat(true);
  } else if (nextCtx === "more") {
    document.getElementById("performerMorePopover")?.classList.remove("hidden");
  }

  const fl = document.getElementById("performerFooterLeft");
  if (fl && performanceMode === "study") {
    const ctxLabels = {
      read: "Modo Lectura • Toca laterales o usa pedal para pasar página",
      annotate: "Modo Anotar • Pluma y sellos activos",
      rehearse: `Modo Estudio • ♩ = ${metroBpm} BPM`,
      listen: "Modo Escucha • Seguimiento de partitura",
      ai: "Cadenza AI • Asistencia musical contextual",
      more: "Opciones de partitura"
    };
    fl.textContent = ctxLabels[nextCtx] || ctxLabels.read;
  }
}

function isWritingAllowed() {
  if (window.CadenzaLiveSession?.isViewerForScore?.(activeScore?.id)) return false;
  const performer = document.getElementById("mode-performer");
  if (!performer) return false;
  if (performer.classList.contains("rail-open-drawing")) return true;
  const stampPop = document.getElementById("stampPopover");
  if (stampPop && !stampPop.classList.contains("hidden")) return true;
  if (studyTool === "stamp" && selectedStamp) return true;
  return false;
}

let committedLayerCanvas = null;
let committedLayerCanvasRight = null;

function getDrawingCanvasDpr() {
  return Math.min(3, Math.max(1.5, window.devicePixelRatio || 1.5));
}

function ensureCommittedLayer(width, height, pageOffset = 0) {
  const dpr = getDrawingCanvasDpr();
  if (pageOffset === 1) {
    if (!committedLayerCanvasRight) committedLayerCanvasRight = document.createElement("canvas");
    if (committedLayerCanvasRight.width !== width || committedLayerCanvasRight.height !== height) {
      committedLayerCanvasRight.width = width;
      committedLayerCanvasRight.height = height;
    }
    const cCtx = committedLayerCanvasRight.getContext("2d");
    cCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return committedLayerCanvasRight;
  }
  if (!committedLayerCanvas) committedLayerCanvas = document.createElement("canvas");
  if (committedLayerCanvas.width !== width || committedLayerCanvas.height !== height) {
    committedLayerCanvas.width = width;
    committedLayerCanvas.height = height;
  }
  const cCtx = committedLayerCanvas.getContext("2d");
  cCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return committedLayerCanvas;
}

function calcDynamicWidth(baseWidth, pressure, tool = "pen") {
  // Curva de tinta profesional tipo forScore / Apple PencilKit: fluida, expresiva y sin saltos bruscos
  const p = Math.max(0.12, Math.min(1.0, pressure || 0.62));
  if (tool === "pencil") {
    return baseWidth * (0.44 + 0.86 * Math.pow(p, 0.92));
  }
  return baseWidth * (0.50 + 0.92 * Math.pow(p, 0.85));
}

function applyStrokeContextStyle(ctx, stroke) {
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.imageSmoothingEnabled = true;
  if (stroke.tool === "marker") {
    const isDarkPaper = document.body && document.body.classList.contains("pdf-paper-dark");
    ctx.globalCompositeOperation = isDarkPaper ? "source-over" : "multiply";
    ctx.globalAlpha = Math.min(0.85, Math.max(0.12, stroke.opacity ?? 0.35));
    ctx.fillStyle = stroke.color || "#d4af37";
    ctx.strokeStyle = stroke.color || "#d4af37";
    return Math.max(14, (stroke.baseWidth || 2.4) * 5.2);
  }
  if (stroke.tool === "pencil") {
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = Math.min(0.86, (stroke.opacity ?? 1) * 0.86);
    ctx.fillStyle = stroke.color || "#201c19";
    ctx.strokeStyle = stroke.color || "#201c19";
    return (stroke.baseWidth || 2.2) * 0.90;
  }
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = Math.min(1.0, Math.max(0.25, stroke.opacity ?? 1.0));
  ctx.fillStyle = stroke.color || "#23426e";
  ctx.strokeStyle = stroke.color || "#23426e";
  return (stroke.baseWidth || 2.4) * 1.08;
}

function subdivideStrokeSpine(pts) {
  if (pts.length <= 2) return pts;
  // Filtrar puntos casi duplicados para evitar normales degeneradas en curvas cerradas
  const clean = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = clean[clean.length - 1];
    const cur = pts[i];
    if (i === pts.length - 1 || Math.hypot(cur.x - prev.x, cur.y - prev.y) >= 0.35) {
      clean.push(cur);
    }
  }
  if (clean.length <= 2) return clean;

  const spine = [clean[0]];
  for (let i = 1; i < clean.length - 1; i++) {
    const p0 = clean[i - 1];
    const p1 = clean[i];
    const p2 = clean[i + 1];
    const m1x = (p0.x + p1.x) / 2;
    const m1y = (p0.y + p1.y) / 2;
    const m1p = (p0.p + p1.p) / 2;
    const m1t = ((p0.tilt || 0) + (p1.tilt || 0)) / 2;
    const m2x = (p1.x + p2.x) / 2;
    const m2y = (p1.y + p2.y) / 2;
    const m2p = (p1.p + p2.p) / 2;
    const m2t = ((p1.tilt || 0) + (p2.tilt || 0)) / 2;

    const dist = Math.hypot(m2x - m1x, m2y - m1y);
    const steps = Math.max(2, Math.min(12, Math.ceil(dist / 1.5)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const it = 1 - t;
      spine.push({
        x: it * it * m1x + 2 * it * t * p1.x + t * t * m2x,
        y: it * it * m1y + 2 * it * t * p1.y + t * t * m2y,
        p: it * it * m1p + 2 * it * t * p1.p + t * t * m2p,
        tilt: it * it * m1t + 2 * it * t * (p1.tilt || 0) + t * t * m2t
      });
    }
  }
  spine.push(clean[clean.length - 1]);
  return spine;
}

function renderStrokeToCtx(ctx, stroke) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;
  const baseW = applyStrokeContextStyle(ctx, stroke);

  if (pts.length === 1) {
    const r = Math.max(0.75, calcDynamicWidth(baseW, pts[0].p, stroke.tool) / 2);
    ctx.beginPath();
    ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    return;
  }

  // Resaltador (marker): trazo uniforme continuo con mezcla multiply sin manchas por solapamiento
  if (stroke.tool === "marker") {
    ctx.lineWidth = baseW;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    if (pts.length === 2) {
      ctx.lineTo(pts[1].x, pts[1].y);
    } else {
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i].x + pts[i + 1].x) / 2;
        const my = (pts[i].y + pts[i + 1].y) / 2;
        ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my);
      }
      ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = "source-over";
    return;
  }

  // Pluma / Lápiz / Texto inteligente: espina Bézier suave + normales suavizadas + afilado orgánico en puntas
  const spine = subdivideStrokeSpine(pts);
  const n = spine.length;
  const cumLen = new Array(n);
  cumLen[0] = 0;
  for (let i = 1; i < n; i++) {
    cumLen[i] = cumLen[i - 1] + Math.hypot(spine[i].x - spine[i - 1].x, spine[i].y - spine[i - 1].y);
  }
  const totalLen = cumLen[n - 1];
  const useTaper = totalLen > 12;
  const taperIn = Math.min(8, totalLen * 0.16);
  const taperOut = Math.min(14, totalLen * 0.24);

  // Calcular tangentes suavizadas para evitar picos o cruces en curvas cerradas (bucles, digitaciones, ligaduras)
  const rawTx = new Array(n);
  const rawTy = new Array(n);
  let lastTx = 1;
  let lastTy = 0;
  for (let i = 0; i < n; i++) {
    const prev = spine[Math.max(0, i - 1)];
    const next = spine[Math.min(n - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len > 0.001) {
      lastTx = dx / len;
      lastTy = dy / len;
    }
    rawTx[i] = lastTx;
    rawTy[i] = lastTy;
  }

  const leftPts = new Array(n);
  const rightPts = new Array(n);
  const halfWidths = new Array(n);

  for (let i = 0; i < n; i++) {
    // Promediar tangente con vecinos inmediatos para giros suaves sin pliegues
    let tx = rawTx[i] * 2;
    let ty = rawTy[i] * 2;
    if (i > 0) { tx += rawTx[i - 1]; ty += rawTy[i - 1]; }
    if (i < n - 1) { tx += rawTx[i + 1]; ty += rawTy[i + 1]; }
    const tLen = Math.hypot(tx, ty) || 1;
    tx /= tLen;
    ty /= tLen;
    const nx = -ty;
    const ny = tx;

    let taper = 1;
    if (useTaper) {
      const dStart = cumLen[i];
      const dEnd = totalLen - dStart;
      if (dStart < taperIn) {
        const u = dStart / taperIn;
        const s = u * u * (3 - 2 * u);
        taper = Math.min(taper, 0.68 + 0.32 * s);
      }
      if (dEnd < taperOut) {
        const u = dEnd / taperOut;
        const s = u * u * (3 - 2 * u);
        taper = Math.min(taper, 0.42 + 0.58 * s);
      }
    }

    const tiltFactor =
      stroke.tool === "pencil" && (spine[i].tilt || 0) > 0.35
        ? 1 + ((spine[i].tilt || 0) - 0.35) * 1.15
        : 1;
    const hw = Math.max(0.32, (calcDynamicWidth(baseW, spine[i].p, stroke.tool) * taper * tiltFactor) / 2);
    halfWidths[i] = hw;
    leftPts[i] = { x: spine[i].x + nx * hw, y: spine[i].y + ny * hw };
    rightPts[i] = { x: spine[i].x - nx * hw, y: spine[i].y - ny * hw };
  }

  ctx.beginPath();
  ctx.moveTo(leftPts[0].x, leftPts[0].y);
  for (let i = 1; i < n; i++) {
    ctx.lineTo(leftPts[i].x, leftPts[i].y);
  }
  const endCur = spine[n - 1];
  const endR = halfWidths[n - 1];
  const endAngle = Math.atan2(rightPts[n - 1].y - endCur.y, rightPts[n - 1].x - endCur.x);
  ctx.arc(endCur.x, endCur.y, endR, endAngle + Math.PI, endAngle, false);

  for (let i = n - 1; i >= 0; i--) {
    ctx.lineTo(rightPts[i].x, rightPts[i].y);
  }
  const startCur = spine[0];
  const startR = halfWidths[0];
  const startAngle = Math.atan2(leftPts[0].y - startCur.y, leftPts[0].x - startCur.x);
  ctx.arc(startCur.x, startCur.y, startR, startAngle + Math.PI, startAngle, false);

  ctx.closePath();
  ctx.fill();

  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}

function getActivePdfContentRect(pageOffset = 0) {
  const { wrap, canvas } = getFolioElements(pageOffset);
  const dpr = typeof getDrawingCanvasDpr === "function" ? getDrawingCanvasDpr() : 1;
  const wrapW = (wrap && wrap.clientWidth > 20 ? wrap.clientWidth : canvas ? canvas.width / dpr : 0) || 0;
  const wrapH = (wrap && wrap.clientHeight > 20 ? wrap.clientHeight : canvas ? canvas.height / dpr : 0) || 0;
  if (wrapW <= 20 || wrapH <= 20) return { x: 0, y: 0, w: wrapW, h: wrapH };

  const pdfCanvas = document.getElementById(
    pageOffset === 1 ? "performerPdfRenderCanvasRight" : "performerPdfRenderCanvas"
  );
  if (pdfCanvas && !pdfCanvas.classList.contains("hidden") && pdfCanvas.width > 0 && pdfCanvas.height > 0) {
    const pdfAspect = pdfCanvas.width / pdfCanvas.height;
    const wrapAspect = wrapW / wrapH;
    let pdfW, pdfH, pdfX, pdfY;
    if (wrapAspect > pdfAspect) {
      pdfH = wrapH;
      pdfW = wrapH * pdfAspect;
      pdfX = (wrapW - pdfW) / 2;
      pdfY = 0;
    } else {
      pdfW = wrapW;
      pdfH = wrapW / pdfAspect;
      pdfX = 0;
      pdfY = (wrapH - pdfH) / 2;
    }
    return { x: pdfX, y: pdfY, w: pdfW, h: pdfH };
  }

  return { x: 0, y: 0, w: wrapW, h: wrapH };
}

function getScaledStrokeForViewport(stroke, targetRectOrW, maybeH) {
  if (!stroke || !Array.isArray(stroke.points)) return stroke;
  const rect =
    typeof targetRectOrW === "object" && targetRectOrW !== null
      ? targetRectOrW
      : { x: 0, y: 0, w: Number(targetRectOrW) || 0, h: Number(maybeH) || 0 };

  const rw = Number(stroke.refW) || 0;
  const rh = Number(stroke.refH) || 0;
  const rx = Number(stroke.refX) || 0;
  const ry = Number(stroke.refY) || 0;
  if (rw <= 20 || rh <= 20 || rect.w <= 20 || rect.h <= 20) return stroke;
  if (
    Math.abs(rx - rect.x) <= 0.5 &&
    Math.abs(ry - rect.y) <= 0.5 &&
    Math.abs(rw - rect.w) <= 0.5 &&
    Math.abs(rh - rect.h) <= 0.5
  ) {
    return stroke;
  }

  const sx = rect.w / rw;
  const sy = rect.h / rh;
  const sw = Math.min(sx, sy);
  return {
    ...stroke,
    baseWidth: Math.max(0.6, (Number(stroke.baseWidth ?? stroke.width) || 2.2) * sw),
    width: Math.max(0.6, (Number(stroke.width ?? stroke.baseWidth) || 2.2) * sw),
    points: stroke.points.map((pt) => ({
      ...pt,
      x: rect.x + (pt.x - rx) * sx,
      y: rect.y + (pt.y - ry) * sy
    }))
  };
}

function getScaledMoldForViewport(item, targetRectOrW, maybeH) {
  if (!item) return item;
  const rect =
    typeof targetRectOrW === "object" && targetRectOrW !== null
      ? targetRectOrW
      : { x: 0, y: 0, w: Number(targetRectOrW) || 0, h: Number(maybeH) || 0 };

  const rw = Number(item.refW) || 0;
  const rh = Number(item.refH) || 0;
  const rx = Number(item.refX) || 0;
  const ry = Number(item.refY) || 0;
  if (rw <= 20 || rh <= 20 || rect.w <= 20 || rect.h <= 20) return item;
  if (
    Math.abs(rx - rect.x) <= 0.5 &&
    Math.abs(ry - rect.y) <= 0.5 &&
    Math.abs(rw - rect.w) <= 0.5 &&
    Math.abs(rh - rect.h) <= 0.5
  ) {
    return item;
  }

  const sx = rect.w / rw;
  const sy = rect.h / rh;
  return {
    ...item,
    x: rect.x + ((Number(item.x) || 0) - rx) * sx,
    y: rect.y + ((Number(item.y) || 0) - ry) * sy,
    fontSize: Math.max(8, (Number(item.fontSize) || 17.5) * Math.min(sx, sy))
  };
}

const liveRemoteInProgressStrokes = new Map();
let liveRemoteRedrawRaf = 0;

function renderRemoteLivePreviewsOnCtx(ctx, pageOffset = 0) {
  if (!ctx || liveRemoteInProgressStrokes.size === 0) return;
  const targetPage = Math.max(1, (pageNum || 1) + (pageOffset || 0));
  const pdfRect = getActivePdfContentRect(pageOffset);

  liveRemoteInProgressStrokes.forEach((entry) => {
    if (!entry || entry.page !== targetPage || !entry.stroke) return;
    const scaled = getScaledStrokeForViewport(entry.stroke, pdfRect);
    renderStrokeToCtx(ctx, scaled);

    // Puntito sutil con halo suave en la punta del gesto del compañero
    const pts = scaled.points || [];
    if (pts.length > 0) {
      const tip = pts[pts.length - 1];
      const tipColor = scaled.color || "#9e3b33";
      ctx.save();
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = tipColor;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.92;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  });
}

function scheduleRemoteLiveRedraw() {
  if (liveRemoteRedrawRaf) return;
  liveRemoteRedrawRaf = requestAnimationFrame(() => {
    liveRemoteRedrawRaf = 0;
    redrawStudyCanvas();
  });
}

window.applyRemoteLiveStrokeProgress = function (page, strokeObj) {
  if (!strokeObj || !strokeObj.id) return;
  liveRemoteInProgressStrokes.set(strokeObj.id, {
    page: Math.max(1, Number(page) || 1),
    stroke: strokeObj
  });
  scheduleRemoteLiveRedraw();
};

window.clearRemoteLiveStrokeProgress = function (strokeId) {
  if (strokeId) {
    if (!liveRemoteInProgressStrokes.delete(strokeId)) return;
  } else {
    if (liveRemoteInProgressStrokes.size === 0) return;
    liveRemoteInProgressStrokes.clear();
  }
  scheduleRemoteLiveRedraw();
};

function redrawSingleFolioCanvas(pageOffset = 0) {
  const { canvas } = getFolioElements(pageOffset);
  if (!canvas || canvas.width === 0 || canvas.height === 0) return;
  const dpr = getDrawingCanvasDpr();
  const pdfRect = getActivePdfContentRect(pageOffset);
  const ctx = canvas.getContext("2d");
  const cache = ensureCommittedLayer(canvas.width, canvas.height, pageOffset);
  const cCtx = cache.getContext("2d");
  cCtx.save();
  cCtx.setTransform(1, 0, 0, 1, 0, 0);
  cCtx.clearRect(0, 0, cache.width, cache.height);
  cCtx.restore();
  cCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  const key = getStudyPageKey(pageOffset);
  const list = studyPageStrokes[key] || [];
  for (let i = 0; i < list.length; i++) {
    renderStrokeToCtx(cCtx, getScaledStrokeForViewport(list[i], pdfRect));
  }

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(cache, 0, 0);
  ctx.restore();

  if (liveRemoteInProgressStrokes.size > 0) {
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    renderRemoteLivePreviewsOnCtx(ctx, pageOffset);
    ctx.restore();
  }
}

function redrawStudyCanvas() {
  redrawSingleFolioCanvas(0);
  redrawSingleFolioCanvas(1);
}

function renderSingleMoldLayer(pageOffset = 0) {
  const { moldLayer } = getFolioElements(pageOffset);
  if (!moldLayer) return;
  moldLayer.innerHTML = "";
  const key = getStudyPageKey(pageOffset);
  const items = studyPageMoldItems[key] || [];
  items.forEach((item) => {
    const el = createEditorialMoldElement(item, pageOffset);
    moldLayer.appendChild(el);
  });
}

function renderMoldLayer() {
  renderSingleMoldLayer(0);
  renderSingleMoldLayer(1);
}

let selectedMoldId = null;

function selectMoldItem(moldId) {
  selectedMoldId = moldId;
  document.querySelectorAll("#performerMoldLayer .mold-item, #performerMoldLayerRight .mold-item").forEach((el) => {
    el.classList.toggle("selected-mold", el.dataset.moldId === moldId);
  });
}

function createEditorialMoldElement(item, pageOffset = 0) {
  const pdfRect = getActivePdfContentRect(pageOffset);
  const disp = getScaledMoldForViewport(item, pdfRect);

  const el = document.createElement("div");
  el.className = "mold-item editorial-note";
  if (item.isStamp) el.classList.add("is-stamp-badge");
  if (selectedMoldId === item.id) el.classList.add("selected-mold");
  el.dataset.moldId = item.id;
  el.dataset.pageOffset = String(pageOffset);
  el.style.left = `${disp.x}px`;
  el.style.top = `${disp.y}px`;
  el.style.color = item.color || inkColor;
  el.style.fontSize = `${disp.fontSize || 17.5}px`;
  const chosenFont = typeof getSelectedSmartTextFont === "function" ? getSelectedSmartTextFont() : null;
  const effFamily = item.fontFamily || (chosenFont && chosenFont.fontFamily) || "";
  const effStyle = item.fontStyle || (chosenFont && chosenFont.fontStyle) || "";
  const effWeight = item.fontWeight || (chosenFont && chosenFont.fontWeight) || "";
  const effSpacing = item.letterSpacing || (chosenFont && chosenFont.letterSpacing) || "";
  if (effFamily) el.style.fontFamily = effFamily;
  if (effStyle) el.style.fontStyle = effStyle;
  if (effWeight) el.style.fontWeight = effWeight;
  if (effSpacing) el.style.letterSpacing = effSpacing;

  const textSpan = document.createElement("span");
  textSpan.className = "mold-text-span";
  textSpan.textContent = item.text;
  el.appendChild(textSpan);

  const delBtn = document.createElement("button");
  delBtn.type = "button";
  delBtn.className = "mold-delete-btn";
  delBtn.title = "Eliminar texto";
  delBtn.setAttribute("aria-label", "Eliminar texto");
  delBtn.textContent = "✕";
  delBtn.addEventListener("pointerdown", (e) => e.stopPropagation());
  delBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const liveActive = Boolean(
      window.CadenzaLiveSession &&
        window.CadenzaLiveSession.isActiveForScore?.(activeScore?.id)
    );
    const allowPartnerErase =
      !liveActive || window.CadenzaLiveSession.isPartnerEraseAllowed?.() !== false;
    if (liveActive && item.liveAuthor === "partner" && !allowPartnerErase) {
      if (typeof showCadenzaToast === "function") {
        showCadenzaToast("El borrado de marcas de otros está desactivado en esta sesión.", { duration: 3000 });
      }
      return;
    }
    activeAnnotationOffset = pageOffset;
    pushStudyUndoSnapshot(pageOffset);
    const key = getStudyPageKey(pageOffset);
    studyPageMoldItems[key] = (studyPageMoldItems[key] || []).filter((m) => m.id !== item.id);
    if (selectedMoldId === item.id) selectedMoldId = null;
    renderMoldLayer();
    saveStudyAnnotationsForCurrentPage();
    if (liveActive) {
      const targetPage = Math.max(1, (pageNum || 1) + (pageOffset || 0));
      window.CadenzaLiveSession.emitMoldRemove(targetPage, item.id);
    }
  });
  el.appendChild(delBtn);

  const resizeHandle = document.createElement("span");
  resizeHandle.className = "mold-resize-handle";
  resizeHandle.title = "Redimensionar texto";
  resizeHandle.textContent = "⤡";
  let resizing = false;
  let resizeStartY = 0;
  let origFontSize = item.fontSize || 17.5;
  let resizeUndoPushed = false;

  resizeHandle.addEventListener("pointerdown", (e) => {
    if (!isWritingAllowed()) return;
    e.stopPropagation();
    resetToolRailInactivityTimer();
    resizeHandle.setPointerCapture(e.pointerId);
    resizing = true;
    resizeUndoPushed = false;
    resizeStartY = e.clientY;
    const liveRect = getActivePdfContentRect(pageOffset);
    const liveDisp = getScaledMoldForViewport(item, liveRect);
    origFontSize = liveDisp.fontSize || item.fontSize || 17.5;
  });

  resizeHandle.addEventListener("pointermove", (e) => {
    if (!resizing) return;
    const dy = (e.clientY - resizeStartY) / (zoomScale || 1);
    if (!resizeUndoPushed && Math.abs(dy) > 2) {
      pushStudyUndoSnapshot(pageOffset);
      resizeUndoPushed = true;
    }
    const nextSize = Math.max(11, Math.min(44, Math.round((origFontSize + dy * 0.25) * 2) / 2));
    const liveRect = getActivePdfContentRect(pageOffset);
    if (liveRect.w > 20 && liveRect.h > 20) {
      const liveDisp = getScaledMoldForViewport(item, liveRect);
      item.x = liveDisp.x;
      item.y = liveDisp.y;
      item.refX = liveRect.x;
      item.refY = liveRect.y;
      item.refW = liveRect.w;
      item.refH = liveRect.h;
    }
    item.fontSize = nextSize;
    el.style.fontSize = `${nextSize}px`;
  });

  resizeHandle.addEventListener("pointerup", () => {
    if (!resizing) return;
    resizing = false;
    if (resizeUndoPushed) saveStudyAnnotationsForCurrentPage();
  });
  el.appendChild(resizeHandle);

  // Arrastrar nota editorial con precisión y seleccionar caja al tocar
  let dragging = false;
  let moved = false;
  let dragUndoPushed = false;
  let startX = 0;
  let startY = 0;
  let origX = item.x;
  let origY = item.y;

  el.addEventListener("pointerdown", (e) => {
    if (!isWritingAllowed()) return;
    if (textSpan.isContentEditable) return;
    e.stopPropagation();
    resetToolRailInactivityTimer();
    selectMoldItem(item.id);
    el.setPointerCapture(e.pointerId);
    dragging = true;
    moved = false;
    dragUndoPushed = false;
    startX = e.clientX;
    startY = e.clientY;
    const liveRect = getActivePdfContentRect(pageOffset);
    const liveDisp = getScaledMoldForViewport(item, liveRect);
    origX = liveDisp.x;
    origY = liveDisp.y;
  });

  el.addEventListener("pointermove", (e) => {
    if (!dragging) return;
    const dx = (e.clientX - startX) / (zoomScale || 1);
    const dy = (e.clientY - startY) / (zoomScale || 1);
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) {
      if (!dragUndoPushed) {
        pushStudyUndoSnapshot(pageOffset);
        dragUndoPushed = true;
      }
      moved = true;
    }
    const nextX = origX + dx;
    const nextY = origY + dy;
    const liveRect = getActivePdfContentRect(pageOffset);
    if (liveRect.w > 20 && liveRect.h > 20) {
      if (item.refH > 20 && Math.abs(item.refH - liveRect.h) > 0.5) {
        item.fontSize = Math.max(8, (Number(item.fontSize) || 17.5) * (liveRect.h / item.refH));
      }
      item.refX = liveRect.x;
      item.refY = liveRect.y;
      item.refW = liveRect.w;
      item.refH = liveRect.h;
    }
    item.x = nextX;
    item.y = nextY;
    el.style.left = `${nextX}px`;
    el.style.top = `${nextY}px`;
  });

  el.addEventListener("pointerup", () => {
    if (!dragging) return;
    dragging = false;
    if (moved) {
      saveStudyAnnotationsForCurrentPage();
      if (window.CadenzaLiveSession?.isActiveForScore?.(activeScore?.id) && item.liveAuthor !== "partner") {
        const targetPage = Math.max(1, (pageNum || 1) + (pageOffset || 0));
        window.CadenzaLiveSession.emitMoldAdd(targetPage, item);
      }
    }
  });

  // Doble toque / doble clic: edición inline directa (cero ventanas/modales)
  el.addEventListener("dblclick", (e) => {
    if (!isWritingAllowed()) return;
    e.stopPropagation();
    resetToolRailInactivityTimer();
    selectMoldItem(item.id);
    textSpan.contentEditable = "true";
    textSpan.focus();
    const range = document.createRange();
    range.selectNodeContents(textSpan);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
  });

  textSpan.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      textSpan.blur();
    }
  });

  textSpan.addEventListener("blur", () => {
    textSpan.contentEditable = "false";
    const updated = textSpan.textContent.trim();
    if (updated && updated !== item.text) {
      pushStudyUndoSnapshot(pageOffset);
      item.text = updated;
      saveStudyAnnotationsForCurrentPage();
    } else {
      textSpan.textContent = item.text;
    }
  });

  return el;
}

function saveStudyAnnotationsForCurrentPage() {
  persistStudyAnnotationsToStorage();
  notifySilentSave("Guardado");
}

function restoreStudyAnnotationsForCurrentPage() {
  redrawStudyCanvas();
  renderMoldLayer();
}

function clonePageSnapshot(pageOffset = activeAnnotationOffset) {
  const key = getStudyPageKey(pageOffset);
  return {
    pageOffset,
    strokes: JSON.parse(JSON.stringify(studyPageStrokes[key] || [])),
    molds: JSON.parse(JSON.stringify(studyPageMoldItems[key] || []))
  };
}

function pushStudyUndoSnapshot(pageOffset = activeAnnotationOffset) {
  const key = getStudyPageKey(pageOffset);
  if (!studyUndoStacks[key]) studyUndoStacks[key] = [];
  studyUndoStacks[key].push(clonePageSnapshot(pageOffset));
  if (studyUndoStacks[key].length > 30) studyUndoStacks[key].shift();
  studyRedoStacks[key] = [];
}

function applyStudySnapshot(snap, pageOffset = activeAnnotationOffset) {
  if (!snap) return;
  const targetOffset = typeof snap.pageOffset === "number" ? snap.pageOffset : pageOffset;
  const key = getStudyPageKey(targetOffset);

  const prevStrokes = Array.isArray(studyPageStrokes[key]) ? studyPageStrokes[key] : [];
  const prevMolds = Array.isArray(studyPageMoldItems[key]) ? studyPageMoldItems[key] : [];
  const nextStrokes = JSON.parse(JSON.stringify(snap.strokes || []));
  const nextMolds = JSON.parse(JSON.stringify(snap.molds || []));

  studyPageStrokes[key] = nextStrokes;
  studyPageMoldItems[key] = nextMolds;
  redrawStudyCanvas();
  renderMoldLayer();
  saveStudyAnnotationsForCurrentPage();

  // Sincronizar Deshacer/Rehacer en tiempo real durante Anotaciones en vivo
  const liveActive = Boolean(
    window.CadenzaLiveSession &&
      window.CadenzaLiveSession.isActiveForScore?.(activeScore?.id)
  );
  if (liveActive) {
    const targetPage = Math.max(1, (pageNum || 1) + (targetOffset || 0));
    const prevStrokeIds = new Set(prevStrokes.map((s) => s && s.id).filter(Boolean));
    const nextStrokeIds = new Set(nextStrokes.map((s) => s && s.id).filter(Boolean));
    prevStrokes.forEach((s) => {
      if (s && s.id && !nextStrokeIds.has(s.id)) {
        window.CadenzaLiveSession.emitStrokeRemove?.(targetPage, s.id);
      }
    });
    nextStrokes.forEach((s) => {
      if (s && s.id && !prevStrokeIds.has(s.id)) {
        window.CadenzaLiveSession.emitStrokeAdd?.(targetPage, s);
      }
    });

    const prevMoldIds = new Set(prevMolds.map((m) => m && m.id).filter(Boolean));
    const nextMoldIds = new Set(nextMolds.map((m) => m && m.id).filter(Boolean));
    prevMolds.forEach((m) => {
      if (m && m.id && !nextMoldIds.has(m.id)) {
        window.CadenzaLiveSession.emitMoldRemove?.(targetPage, m.id);
      }
    });
    nextMolds.forEach((m) => {
      if (m && m.id && !prevMoldIds.has(m.id)) {
        window.CadenzaLiveSession.emitMoldAdd?.(targetPage, m);
      }
    });
  }
}

function undoStudyAction() {
  let targetOffset = activeAnnotationOffset;
  let key = getStudyPageKey(targetOffset);
  let stack = studyUndoStacks[key];
  if ((!stack || stack.length === 0) && layouts[layoutIdx] === "2 Págs") {
    const altOffset = targetOffset === 1 ? 0 : 1;
    const altKey = getStudyPageKey(altOffset);
    if (studyUndoStacks[altKey] && studyUndoStacks[altKey].length > 0) {
      targetOffset = altOffset;
      key = altKey;
      stack = studyUndoStacks[altKey];
      activeAnnotationOffset = altOffset;
    }
  }
  if (!stack || stack.length === 0) return;
  if (!studyRedoStacks[key]) studyRedoStacks[key] = [];
  studyRedoStacks[key].push(clonePageSnapshot(targetOffset));
  const prev = stack.pop();
  applyStudySnapshot(prev, targetOffset);
}

function redoStudyAction() {
  let targetOffset = activeAnnotationOffset;
  let key = getStudyPageKey(targetOffset);
  let rStack = studyRedoStacks[key];
  if ((!rStack || rStack.length === 0) && layouts[layoutIdx] === "2 Págs") {
    const altOffset = targetOffset === 1 ? 0 : 1;
    const altKey = getStudyPageKey(altOffset);
    if (studyRedoStacks[altKey] && studyRedoStacks[altKey].length > 0) {
      targetOffset = altOffset;
      key = altKey;
      rStack = studyRedoStacks[altKey];
      activeAnnotationOffset = altOffset;
    }
  }
  if (!rStack || rStack.length === 0) return;
  if (!studyUndoStacks[key]) studyUndoStacks[key] = [];
  studyUndoStacks[key].push(clonePageSnapshot(targetOffset));
  const next = rStack.pop();
  applyStudySnapshot(next, targetOffset);
}

function toggleBrushPopover() {
  document.getElementById("stampPopover")?.classList.add("hidden");
  document.getElementById("brushPopover")?.classList.toggle("hidden");
}

const TOOL_PROFILES_STORAGE_KEY = "cadenza_tool_profiles_v1";
const toolBrushProfiles = {
  pen: { color: "#201c19", width: 2.4, opacity: 1.0 },
  pencil: { color: "#201c19", width: 1.8, opacity: 0.85 },
  marker: { color: "#d4af37", width: 4.0, opacity: 0.35 }
};

function saveToolBrushProfiles() {
  try {
    localStorage.setItem(TOOL_PROFILES_STORAGE_KEY, JSON.stringify(toolBrushProfiles));
  } catch (_) {}
}

function loadToolBrushProfiles() {
  try {
    const raw = localStorage.getItem(TOOL_PROFILES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      ["pen", "pencil", "marker"].forEach((t) => {
        if (parsed && parsed[t]) {
          if (typeof parsed[t].color === "string") toolBrushProfiles[t].color = parsed[t].color;
          if (typeof parsed[t].width === "number" && parsed[t].width >= 1.0 && parsed[t].width <= 10) {
            toolBrushProfiles[t].width = parsed[t].width;
          }
          if (typeof parsed[t].opacity === "number" && parsed[t].opacity >= 0.2 && parsed[t].opacity <= 1.0) {
            toolBrushProfiles[t].opacity = parsed[t].opacity;
          }
        }
      });
    }
  } catch (_) {}
  applyToolBrushProfileToUI(studyTool);
}

function syncWidthPresetButtons(w) {
  document.getElementById("btnWidthFine")?.classList.toggle("active", Math.abs(w - 1.6) <= 0.25);
  document.getElementById("btnWidthMed")?.classList.toggle("active", Math.abs(w - 2.4) <= 0.35);
  document.getElementById("btnWidthThick")?.classList.toggle("active", w >= 3.6);
}

function applyToolBrushProfileToUI(tool) {
  const prof = toolBrushProfiles[tool];
  if (!prof) return;
  inkColor = prof.color;
  brushWidth = prof.width;
  brushOpacity = prof.opacity;

  const lbl = document.getElementById("brushWidthLabel");
  const rng = document.getElementById("brushWidthRange");
  if (lbl) lbl.textContent = `${brushWidth.toFixed(1)} px`;
  if (rng) rng.value = String(brushWidth);
  syncWidthPresetButtons(brushWidth);

  const pct = Math.round(brushOpacity * 100);
  const opLbl = document.getElementById("brushOpacityLabel");
  const opRng = document.getElementById("brushOpacityRange");
  if (opLbl) opLbl.textContent = `${pct}%`;
  if (opRng) opRng.value = String(pct);

  const dot = document.getElementById("brushSwatchDot");
  if (dot) dot.style.background = inkColor;
}

function setBrushWidthPreset(val) {
  setBrushWidth(val);
  const rng = document.getElementById("brushWidthRange");
  if (rng) rng.value = String(brushWidth);
}

function setBrushWidth(val) {
  brushWidth = parseFloat(val) || 2.4;
  const lbl = document.getElementById("brushWidthLabel");
  if (lbl) lbl.textContent = `${brushWidth.toFixed(1)} px`;
  syncWidthPresetButtons(brushWidth);
  if (toolBrushProfiles[studyTool]) {
    toolBrushProfiles[studyTool].width = brushWidth;
    saveToolBrushProfiles();
  }
}

function setBrushOpacity(val) {
  const pct = parseInt(val, 10) || 100;
  brushOpacity = pct / 100;
  const lbl = document.getElementById("brushOpacityLabel");
  if (lbl) lbl.textContent = `${pct}%`;
  if (toolBrushProfiles[studyTool]) {
    toolBrushProfiles[studyTool].opacity = brushOpacity;
    saveToolBrushProfiles();
  }
}

const BOOKMARKS_STORAGE_KEY = "cadenza_study_bookmarks_v1";

function loadStudyBookmarksFromStorage() {
  try {
    const raw = localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return;
    Object.entries(parsed).forEach(([k, arr]) => {
      if (Array.isArray(arr)) {
        studyBookmarks[k] = new Set(arr.map((n) => parseInt(n, 10)).filter((n) => n > 0));
      }
    });
  } catch (_) {}
}

function saveStudyBookmarksToStorage() {
  try {
    const serialized = {};
    Object.entries(studyBookmarks).forEach(([k, setObj]) => {
      if (setObj && setObj.size > 0) {
        serialized[k] = [...setObj].sort((a, b) => a - b);
      }
    });
    localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(serialized));
  } catch (_) {}
}

function togglePageBookmark() {
  const sId = activeScore ? activeScore.id : 1;
  if (!studyBookmarks[sId]) studyBookmarks[sId] = new Set();
  if (studyBookmarks[sId].has(pageNum)) {
    studyBookmarks[sId].delete(pageNum);
  } else {
    studyBookmarks[sId].add(pageNum);
  }
  saveStudyBookmarksToStorage();
  notifySilentSave("Guardado");
  triggerSubtleHaptic(10);
  updateBookmarkButton();
  const starBtn = document.getElementById("btnPerformerBookmark");
  if (starBtn) {
    starBtn.classList.remove("is-popping");
    void starBtn.offsetWidth;
    starBtn.classList.add("is-popping");
  }
  renderStudyPageScrubber();
  const pop = document.getElementById("bookmarksPopover");
  if (pop && !pop.classList.contains("hidden")) {
    renderBookmarksPopover();
  }
}

function updateBookmarkButton() {
  const btn = document.getElementById("btnPerformerBookmark");
  const chip = document.getElementById("bookmarkStarChip");
  if (!btn) return;
  const sId = activeScore ? activeScore.id : 1;
  const isBm = Boolean(studyBookmarks[sId]?.has(pageNum));
  const hasAny = Boolean(studyBookmarks[sId] && studyBookmarks[sId].size > 0);
  btn.classList.toggle("bookmarked", isBm);
  btn.textContent = isBm ? "★" : "☆";
  if (chip) {
    chip.classList.toggle("is-bookmarked", isBm);
    chip.classList.toggle("has-bookmarks", hasAny);
  }
}

function renderBookmarksPopover() {
  const pop = document.getElementById("bookmarksPopover");
  if (!pop) return;
  const sId = activeScore ? activeScore.id : 1;
  const total = Math.max(1, activeScore?.pageCount || 10);
  const coverShown = typeof isScoreCoverShown === "function" ? isScoreCoverShown() : true;
  const offset = !coverShown && total > 1 ? 1 : 0;
  const bms = studyBookmarks[sId]
    ? [...studyBookmarks[sId]].filter((p) => p > offset).sort((a, b) => a - b)
    : [];

  if (bms.length === 0) {
    pop.innerHTML = `<span class="bm-pop-empty">☆ —</span>`;
    return;
  }

  pop.innerHTML = bms
    .map(
      (p) =>
        `<button type="button" class="bm-pop-item ${p === pageNum ? "active" : ""}" onclick="jumpToBookmarkedPage(${p})" aria-label="Ir a página ${p - offset}">★ ${p - offset}</button>`
    )
    .join("");
}

function toggleBookmarksPopover(e) {
  if (e) e.stopPropagation();
  const pop = document.getElementById("bookmarksPopover");
  if (!pop) return;
  const willShow = pop.classList.contains("hidden");
  if (willShow) {
    document.getElementById("layoutOptionsPopover")?.classList.add("hidden");
    document.getElementById("metronomePopover")?.classList.add("hidden");
    closePerformerListenPopover();
    closeTunerPopoverAndStop();
    renderBookmarksPopover();
    pop.classList.remove("hidden");
  } else {
    pop.classList.add("hidden");
  }
}

async function jumpToBookmarkedPage(targetPage) {
  document.getElementById("bookmarksPopover")?.classList.add("hidden");
  await jumpToPage(targetPage);
}

function renderStudyPageScrubber() {
  const rawTotal = Math.max(1, activeScore?.pageCount || 10);
  const coverShown = typeof isScoreCoverShown === "function" ? isScoreCoverShown() : true;
  const offset = !coverShown && rawTotal > 1 ? 1 : 0;
  const dispTotal = Math.max(1, rawTotal - offset);
  const dispPage = Math.max(1, Math.min(dispTotal, (pageNum || 1) - offset));

  const pill = document.getElementById("scrubberPagePill");
  const fill = document.getElementById("scrubberFill");
  const bmContainer = document.getElementById("scrubberBookmarks");
  const rng = document.getElementById("scrubberRangeInput");
  const cFill = document.getElementById("concertProgressFill");
  const cThumb = document.getElementById("concertProgressThumb");
  const cInput = document.getElementById("concertProgressInput");
  const cLabel = document.getElementById("concertProgressLabel");

  const pct = dispTotal <= 1 ? 100 : ((dispPage - 1) / (dispTotal - 1)) * 100;
  if (pill) pill.textContent = `Pág. ${dispPage} / ${dispTotal}`;
  if (rng) {
    rng.min = "1";
    rng.max = String(dispTotal);
    rng.value = String(dispPage);
  }
  if (fill) fill.style.width = `${Math.max(2, pct)}%`;

  if (cLabel) cLabel.textContent = `Pág. ${dispPage} / ${dispTotal}`;
  if (cInput) {
    cInput.min = "1";
    cInput.max = String(dispTotal);
    cInput.value = String(dispPage);
  }
  if (cFill) cFill.style.width = `${Math.max(2, pct)}%`;
  if (cThumb) cThumb.style.left = `${pct}%`;

  const cBmContainer = document.getElementById("concertBookmarks");
  if (bmContainer || cBmContainer) {
    const sId = activeScore ? activeScore.id : 1;
    const bms = studyBookmarks[sId] || new Set();
    let ticks = "";
    bms.forEach((p) => {
      if (p <= offset) return;
      const dp = p - offset;
      const pos = dispTotal <= 1 ? 50 : ((dp - 1) / (dispTotal - 1)) * 100;
      ticks += `<span class="scrubber-bm-tick" style="left:${pos}%"></span>`;
    });
    if (bmContainer) bmContainer.innerHTML = ticks;
    if (cBmContainer) cBmContainer.innerHTML = ticks;
  }
}

function previewScrubberPage(val) {
  const rawTotal = Math.max(1, activeScore?.pageCount || 10);
  const coverShown = typeof isScoreCoverShown === "function" ? isScoreCoverShown() : true;
  const offset = !coverShown && rawTotal > 1 ? 1 : 0;
  const dispTotal = Math.max(1, rawTotal - offset);
  const target = Math.max(1, Math.min(dispTotal, parseInt(val, 10) || 1));
  const pill = document.getElementById("scrubberPagePill");
  const fill = document.getElementById("scrubberFill");
  const tip = document.getElementById("scrubberHoverTip");
  const cFill = document.getElementById("concertProgressFill");
  const cThumb = document.getElementById("concertProgressThumb");
  const cLabel = document.getElementById("concertProgressLabel");
  const pct = dispTotal <= 1 ? 100 : ((target - 1) / (dispTotal - 1)) * 100;

  if (pill) pill.textContent = `Pág. ${target} / ${dispTotal}`;
  if (fill) fill.style.width = `${Math.max(2, pct)}%`;
  if (cLabel) cLabel.textContent = `Pág. ${target} / ${dispTotal}`;
  if (cFill) cFill.style.width = `${Math.max(2, pct)}%`;
  if (cThumb) cThumb.style.left = `${pct}%`;
  if (performanceMode === "concert") scheduleConcertAutoHide();
  if (tip) {
    tip.textContent = `Pág. ${target}`;
    tip.style.left = `${pct}%`;
    tip.classList.remove("hidden");
  }
  const cTip = document.getElementById("concertHoverTip");
  if (cTip) {
    cTip.textContent = `Pág. ${target}`;
    cTip.style.left = `${pct}%`;
    cTip.classList.remove("hidden");
  }
}

function commitScrubberPage(val) {
  document.getElementById("scrubberHoverTip")?.classList.add("hidden");
  document.getElementById("concertHoverTip")?.classList.add("hidden");
  const rawTotal = Math.max(1, activeScore?.pageCount || 10);
  const coverShown = typeof isScoreCoverShown === "function" ? isScoreCoverShown() : true;
  const offset = !coverShown && rawTotal > 1 ? 1 : 0;
  const dispTarget = parseInt(val, 10) || 1;
  jumpToPage(dispTarget + offset);
}

let toolRailAutoCollapseTimer = null;

function resetToolRailInactivityTimer() {
  // La barra de anotación permanece abierta durante toda la sesión de estudio hasta que el músico decida cerrarla
  if (toolRailAutoCollapseTimer) {
    clearTimeout(toolRailAutoCollapseTimer);
    toolRailAutoCollapseTimer = null;
  }
}

function toggleToolRailCollapse(forceOpen) {
  const rail = document.getElementById("performerToolRail");
  const btn = document.getElementById("btnToggleToolRail");
  const performer = document.getElementById("mode-performer");
  if (!rail) return;

  const shouldOpen = typeof forceOpen === "boolean" ? forceOpen : rail.classList.contains("rail-collapsed");
  if (shouldOpen && window.CadenzaLiveSession?.isViewerForScore?.(activeScore?.id)) {
    if (typeof showCadenzaToast === "function") {
      showCadenzaToast("Estás en Modo Espectador (solo lectura)", { icon: "👁", duration: 2600 });
    }
    return;
  }
  rail.classList.toggle("rail-collapsed", !shouldOpen);
  if (btn) btn.classList.toggle("active", shouldOpen);
  if (performer) performer.classList.toggle("rail-open-drawing", shouldOpen);

  if (shouldOpen) {
    document.body.classList.remove("study-immersion");
    activePerformerContext = "annotate";
    syncPerformerContextButtonsUI();
    resetToolRailInactivityTimer();
  } else {
    if (activePerformerContext === "annotate") {
      activePerformerContext = "read";
      syncPerformerContextButtonsUI();
    }
    if (toolRailAutoCollapseTimer) {
      clearTimeout(toolRailAutoCollapseTimer);
      toolRailAutoCollapseTimer = null;
    }
    document.getElementById("brushPopover")?.classList.add("hidden");
    document.getElementById("stampPopover")?.classList.add("hidden");
    document.getElementById("smartFontPopover")?.classList.add("hidden");
    closeStampCategoryMenu();
    if (studyTool === "stamp" || selectedStamp) {
      setStudyTool("pen");
    }
  }
}

function applyInkPreset(color, width, tool, btn) {
  const targetTool = tool || "pen";
  if (toolBrushProfiles[targetTool]) {
    toolBrushProfiles[targetTool].color = color;
    toolBrushProfiles[targetTool].width = width;
    saveToolBrushProfiles();
  }
  setStudyTool(targetTool);
  inkColor = color;
  brushWidth = width;
  document.querySelectorAll(".ink-preset-dot").forEach((d) => d.classList.toggle("active", d === btn));
  const dot = document.getElementById("brushSwatchDot");
  if (dot) dot.style.background = color;
  const lbl = document.getElementById("brushWidthLabel");
  const rng = document.getElementById("brushWidthRange");
  if (lbl) lbl.textContent = `${width.toFixed(1)} px`;
  if (rng) rng.value = String(width);
  syncWidthPresetButtons(width);
  resetToolRailInactivityTimer();
}

async function jumpToPage(targetPage) {
  saveStudyAnnotationsForCurrentPage();
  if (typeof dismissSmartInkBox === "function") dismissSmartInkBox();
  if (typeof resetFolioZoom === "function") resetFolioZoom();
  activeAnnotationOffset = 0;
  const total = activeScore?.pageCount || 10;
  pageNum = Math.max(1, Math.min(total, targetPage));
  await renderActiveScorePage();
}

function setStudyTool(tool) {
  const wasAlreadySmartText = studyTool === "smarttext" && tool === "smarttext";
  const wasAlreadyEraser = studyTool === "eraser" && tool === "eraser";
  studyTool = tool;
  selectedStamp = null;
  if (tool !== "smarttext") dismissSmartInkBox();
  if (toolBrushProfiles[tool]) {
    applyToolBrushProfileToUI(tool);
  }
  document.getElementById("btnPen")?.classList.toggle("active", tool === "pen");
  document.getElementById("btnPencil")?.classList.toggle("active", tool === "pencil");
  document.getElementById("btnMarker")?.classList.toggle("active", tool === "marker");
  document.getElementById("btnEraser")?.classList.toggle("active", tool === "eraser");
  document.getElementById("btnSmartText")?.classList.toggle("active", tool === "smarttext");
  document.getElementById("btnStamps")?.classList.remove("active");
  document.getElementById("btnBrushStyle")?.classList.remove("active");
  document.getElementById("stampPopover")?.classList.add("hidden");
  if (wasAlreadyEraser) {
    document.getElementById("brushPopover")?.classList.toggle("hidden");
  } else {
    document.getElementById("brushPopover")?.classList.add("hidden");
  }
  if (tool === "smarttext") {
    const fontPop = document.getElementById("smartFontPopover");
    const shouldShowFontMenu = wasAlreadySmartText ? Boolean(fontPop && fontPop.classList.contains("hidden")) : true;
    toggleSmartFontPopover(shouldShowFontMenu);
  } else {
    document.getElementById("smartFontPopover")?.classList.add("hidden");
  }
  const fl = document.getElementById("performerFooterLeft");
  if (fl && performanceMode === "study") {
    const names = {
      pen: "Pluma Activa",
      pencil: "Lápiz Activo",
      marker: "Resaltador Activo",
      eraser: "Borrador Activo",
      smarttext: "Texto / Tinta Activo"
    };
    fl.textContent = `Modo Estudio • ${names[tool] || "Pluma"}`;
  }
}

function toggleAutoMold() {
  autoMold = !autoMold;
  document.getElementById("btnMoldToggle")?.classList.toggle("magic-active", autoMold);
}

function setInk(color, btn) {
  inkColor = color;
  document.querySelectorAll(".ink-well").forEach((d) => d.classList.remove("active"));
  if (btn) btn.classList.add("active");
  const dot = document.getElementById("brushSwatchDot");
  if (dot) dot.style.background = color;
  if (toolBrushProfiles[studyTool]) {
    toolBrushProfiles[studyTool].color = color;
    saveToolBrushProfiles();
  }
}

function setupStudyCanvas() {
  const dpr = getDrawingCanvasDpr();
  [0, 1].forEach((offset) => {
    const { canvas, wrap } = getFolioElements(offset);
    if (!canvas || !wrap) return;
    if (wrap.clientWidth > 0 && wrap.clientHeight > 0) {
      const targetW = Math.round(wrap.clientWidth * dpr);
      const targetH = Math.round(wrap.clientHeight * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
    }
  });
}

// Smart Ink Box state
const SMART_INK_CONVERT_DELAY_MS = 1050;
let smartBatchId = null;
let smartBatchPageOffset = 0;
let smartBatchStartTime = 0;
let smartInkTimer = null;
let smartInkBBox = null;
let editingMoldItem = null;
let smartInkBarHideTimer = null;

const SMART_INK_MUSICAL_CANONICAL = {
  ppp: "ppp", pp: "pp", p: "p", mp: "mp", mf: "mf", f: "f", ff: "ff", fff: "fff",
  fp: "fp", sf: "sf", sfz: "sfz", rfz: "rfz", sffz: "sffz",
  rit: "rit.", "rit.": "rit.", ritard: "rit.",
  rall: "rall.", "rall.": "rall.",
  accel: "accel.", "accel.": "accel.",
  "a tempo": "a tempo", atempo: "a tempo",
  rubato: "rubato", molto: "molto", poco: "poco", piu: "più", "più": "più", meno: "meno", subito: "subito",
  cresc: "cresc.", "cresc.": "cresc.", dim: "dim.", "dim.": "dim.", decresc: "decresc.", "decresc.": "decresc.",
  dolce: "dolce", espress: "espress.", "espress.": "espress.", legato: "legato", staccato: "staccato",
  marcato: "marcato", tenuto: "tenuto", cantabile: "cantabile", "sotto voce": "sotto voce",
  pesante: "pesante", leggiero: "leggiero",
  pizz: "pizz.", "pizz.": "pizz.", arco: "arco",
  "sul tasto": "sul tasto", "sul pont": "sul pont.", "sul pont.": "sul pont.",
  "con sord": "con sord.", "con sord.": "con sord.", "senza sord": "senza sord.", "senza sord.": "senza sord.",
  div: "div.", "div.": "div.", unis: "unis.", "unis.": "unis.",
  md: "m.d.", "m.d": "m.d.", "m.d.": "m.d.",
  ms: "m.s.", "m.s": "m.s.", "m.s.": "m.s.",
  ped: "Ped.", "ped.": "Ped.", sim: "sim.", "sim.": "sim.", loco: "loco",
  "8va": "8va", "8vb": "8vb",
  "c.i": "C.I", "c.ii": "C.II", "c.iii": "C.III", "c.iv": "C.IV", "c.v": "C.V",
  "c.vi": "C.VI", "c.vii": "C.VII", "c.viii": "C.VIII", "c.ix": "C.IX"
};

function normalizeAndRankMusicalCandidates(rawCandidates) {
  const seen = new Set();
  const musicalHits = [];
  const regularHits = [];

  for (const raw of rawCandidates || []) {
    const clean = String(raw || "").trim();
    if (!clean) continue;
    const low = clean.toLowerCase();
    const canon = SMART_INK_MUSICAL_CANONICAL[low];
    if (canon) {
      if (!seen.has(canon)) {
        seen.add(canon);
        musicalHits.push(canon);
      }
      if (clean !== canon && !seen.has(clean)) {
        seen.add(clean);
        regularHits.push(clean);
      }
    } else if (!seen.has(clean)) {
      seen.add(clean);
      regularHits.push(clean);
    }
  }

  return [...musicalHits, ...regularHits].slice(0, 5);
}

function hideSmartInkCandidateBar() {
  if (smartInkBarHideTimer) {
    clearTimeout(smartInkBarHideTimer);
    smartInkBarHideTimer = null;
  }
  const bar = document.getElementById("smartInkCandidateBar");
  if (bar) bar.classList.add("hidden");
}

function showSmartInkCandidateBar(moldItem, candidates, pageOffset = 0) {
  hideSmartInkCandidateBar();
  if (!moldItem) return;
  let bar = document.getElementById("smartInkCandidateBar");
  if (!bar) {
    bar = document.createElement("div");
    bar.id = "smartInkCandidateBar";
    bar.className = "smart-ink-candidate-bar hidden";
    bar.addEventListener("pointerdown", (e) => e.stopPropagation());
    document.body.appendChild(bar);
  }

  const key = getStudyPageKey(pageOffset);
  const opts = (Array.isArray(candidates) && candidates.length > 0 ? candidates : [moldItem.text]).slice(0, 4);

  const applyNewText = (nextText) => {
    const clean = String(nextText || "").trim();
    if (!clean) return;
    const list = studyPageMoldItems[key] || [];
    const target = list.find((m) => m.id === moldItem.id);
    if (!target) {
      hideSmartInkCandidateBar();
      return;
    }
    target.text = clean;
    renderMoldLayer();
    saveStudyAnnotationsForCurrentPage();
    bar.querySelectorAll(".smart-ink-chip[data-cand]").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.cand === clean);
    });
    if (smartInkBarHideTimer) clearTimeout(smartInkBarHideTimer);
    smartInkBarHideTimer = setTimeout(hideSmartInkCandidateBar, 3500);
  };

  bar.innerHTML = "";
  opts.forEach((cand) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `smart-ink-chip${cand === moldItem.text ? " active" : ""}`;
    btn.dataset.cand = cand;
    btn.textContent = cand;
    btn.addEventListener("click", () => applyNewText(cand));
    bar.appendChild(btn);
  });

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "smart-ink-chip icon-btn";
  editBtn.title = "Editar texto manualmente";
  editBtn.textContent = "✎";
  editBtn.addEventListener("click", () => {
    if (smartInkBarHideTimer) clearTimeout(smartInkBarHideTimer);
    bar.innerHTML = "";
    const inp = document.createElement("input");
    inp.type = "text";
    inp.className = "smart-ink-quick-input";
    inp.value = moldItem.text;
    const okBtn = document.createElement("button");
    okBtn.type = "button";
    okBtn.className = "smart-ink-chip active";
    okBtn.textContent = "OK";
    const commitEdit = () => {
      applyNewText(inp.value);
      hideSmartInkCandidateBar();
    };
    okBtn.addEventListener("click", commitEdit);
    inp.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") commitEdit();
      if (ev.key === "Escape") hideSmartInkCandidateBar();
    });
    bar.appendChild(inp);
    bar.appendChild(okBtn);
    inp.focus();
    inp.select();
  });
  bar.appendChild(editBtn);

  const undoBtn = document.createElement("button");
  undoBtn.type = "button";
  undoBtn.className = "smart-ink-chip icon-btn";
  undoBtn.title = "Deshacer conversión y mantener tinta original";
  undoBtn.textContent = "↩";
  undoBtn.addEventListener("click", () => {
    hideSmartInkCandidateBar();
    if (typeof undoStudyAction === "function") undoStudyAction();
  });
  bar.appendChild(undoBtn);

  // Posicionar la barra discretamente debajo (o arriba si está cerca del borde inferior) del texto recién creado
  const { moldLayer } = getFolioElements(pageOffset);
  const el = moldLayer?.querySelector(`.mold-item[data-mold-id="${moldItem.id}"]`);
  if (el) {
    const r = el.getBoundingClientRect();
    const cx = Math.max(96, Math.min(window.innerWidth - 96, r.left + r.width / 2));
    const preferBelow = r.bottom + 54 < window.innerHeight;
    bar.style.left = `${cx}px`;
    bar.style.top = `${preferBelow ? r.bottom + 10 : Math.max(12, r.top - 44)}px`;
  } else {
    bar.style.left = `${Math.round(window.innerWidth / 2)}px`;
    bar.style.top = `${Math.round(window.innerHeight * 0.78)}px`;
  }

  bar.classList.remove("hidden");
  smartInkBarHideTimer = setTimeout(hideSmartInkCandidateBar, 6000);
}

function distPointToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 0.0001) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function subdivideStrokeForPrecisionErase(pts, maxStep = 3.2) {
  if (!pts || pts.length <= 1) return pts || [];
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d > maxStep) {
      const steps = Math.min(40, Math.ceil(d / maxStep));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        out.push({
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          p: (a.p || 0.6) + ((b.p || 0.6) - (a.p || 0.6)) * t,
          tilt: (a.tilt || 0) + ((b.tilt || 0) - (a.tilt || 0)) * t,
          t: a.t || 0
        });
      }
    }
    out.push(b);
  }
  return out;
}

function buildEraserSweepSamples(fromPt, toPt, radius) {
  if (!fromPt) return [toPt];
  const dist = Math.hypot(toPt.x - fromPt.x, toPt.y - fromPt.y);
  const step = Math.max(3.5, radius * 0.42);
  if (dist <= step) return [toPt];
  const count = Math.min(48, Math.ceil(dist / step));
  const samples = [];
  for (let i = 1; i <= count; i++) {
    const t = i / count;
    samples.push({
      x: fromPt.x + (toPt.x - fromPt.x) * t,
      y: fromPt.y + (toPt.y - fromPt.y) * t
    });
  }
  return samples;
}

function eraseSegmentOnPage(fromPt, toPt, pageOffset = activeAnnotationOffset) {
  const key = getStudyPageKey(pageOffset);
  const radius = getEraserRadius();
  const samples = buildEraserSweepSamples(fromPt, toPt, radius);
  const pdfRect = getActivePdfContentRect(pageOffset);

  const liveActive = Boolean(
    window.CadenzaLiveSession &&
      window.CadenzaLiveSession.isActiveForScore?.(activeScore?.id)
  );
  const allowPartnerErase =
    !liveActive || window.CadenzaLiveSession.isPartnerEraseAllowed?.() !== false;
  const targetPage = Math.max(1, (pageNum || 1) + (pageOffset || 0));

  let strokesChanged = false;
  let moldsChanged = false;
  const removedStrokeIds = [];
  const addedSplitStrokes = [];

  // 1. Borrado de trazos (detección exacta por segmento + barrido continuo + recorte limpio)
  const list = studyPageStrokes[key];
  if (Array.isArray(list) && list.length > 0) {
    let sweepMinX = Infinity, sweepMinY = Infinity, sweepMaxX = -Infinity, sweepMaxY = -Infinity;
    for (const s of samples) {
      if (s.x < sweepMinX) sweepMinX = s.x;
      if (s.y < sweepMinY) sweepMinY = s.y;
      if (s.x > sweepMaxX) sweepMaxX = s.x;
      if (s.y > sweepMaxY) sweepMaxY = s.y;
    }

    if (eraserMode === "stroke") {
      const filtered = list.filter((stroke) => {
        if (liveActive && stroke.liveAuthor === "partner" && !allowPartnerErase) return true;
        if (eraserOnlyMarker && stroke.tool !== "marker") return true;
        const scaled = getScaledStrokeForViewport(stroke, pdfRect);
        const pts = scaled.points || [];
        if (pts.length === 0) return true;

        const halfW =
          stroke.tool === "marker"
            ? Math.max(7, (scaled.baseWidth || 2.4) * 2.6)
            : Math.max(1.5, (scaled.baseWidth || 2.4) * 0.65);
        const hitRadius = radius + halfW;

        let hit = false;
        if (pts.length === 1) {
          hit = samples.some((sp) => Math.hypot(pts[0].x - sp.x, pts[0].y - sp.y) <= hitRadius);
        } else {
          outer: for (let i = 1; i < pts.length; i++) {
            const a = pts[i - 1];
            const b = pts[i];
            // Descarte rápido por bounding box del segmento
            if (
              Math.max(a.x, b.x) < sweepMinX - hitRadius ||
              Math.min(a.x, b.x) > sweepMaxX + hitRadius ||
              Math.max(a.y, b.y) < sweepMinY - hitRadius ||
              Math.min(a.y, b.y) > sweepMaxY + hitRadius
            ) {
              continue;
            }
            for (const sp of samples) {
              if (distPointToSegment(sp.x, sp.y, a.x, a.y, b.x, b.y) <= hitRadius) {
                hit = true;
                break outer;
              }
            }
          }
        }
        if (hit) {
          strokesChanged = true;
          if (stroke.id) removedStrokeIds.push(stroke.id);
        }
        return !hit;
      });
      if (strokesChanged) studyPageStrokes[key] = filtered;
    } else {
      const nextList = [];
      for (const stroke of list) {
        if (liveActive && stroke.liveAuthor === "partner" && !allowPartnerErase) {
          nextList.push(stroke);
          continue;
        }
        if (eraserOnlyMarker && stroke.tool !== "marker") {
          nextList.push(stroke);
          continue;
        }
        const scaled = getScaledStrokeForViewport(stroke, pdfRect);
        const rawPts = scaled.points || [];
        if (rawPts.length === 0) {
          nextList.push(stroke);
          continue;
        }

        // Descarte rápido por bounding box del trazo completo antes de subdividir
        let sMinX = Infinity, sMinY = Infinity, sMaxX = -Infinity, sMaxY = -Infinity;
        for (const p of rawPts) {
          if (p.x < sMinX) sMinX = p.x;
          if (p.y < sMinY) sMinY = p.y;
          if (p.x > sMaxX) sMaxX = p.x;
          if (p.y > sMaxY) sMaxY = p.y;
        }
        const hitPad = radius + (stroke.tool === "marker" ? 12 : 4);
        if (
          sMaxX < sweepMinX - hitPad ||
          sMinX > sweepMaxX + hitPad ||
          sMaxY < sweepMinY - hitPad ||
          sMinY > sweepMaxY + hitPad
        ) {
          nextList.push(stroke);
          continue;
        }

        // Subdividir para recortes circulares limpios y suaves
        const densePts = subdivideStrokeForPrecisionErase(rawPts, 3.0);
        let currentSeg = [];
        let strokeTouched = false;
        for (const p of densePts) {
          let erased = false;
          for (const sp of samples) {
            if (Math.hypot(p.x - sp.x, p.y - sp.y) <= radius) {
              erased = true;
              break;
            }
          }
          if (erased) {
            strokeTouched = true;
            strokesChanged = true;
            if (currentSeg.length > 1) {
              const splitPart = {
                ...scaled,
                id: `${stroke.id}-${nextList.length}`,
                refX: pdfRect.x,
                refY: pdfRect.y,
                refW: pdfRect.w,
                refH: pdfRect.h,
                points: currentSeg
              };
              nextList.push(splitPart);
              if (liveActive) addedSplitStrokes.push(splitPart);
            }
            currentSeg = [];
          } else {
            currentSeg.push(p);
          }
        }
        if (!strokeTouched) {
          nextList.push(stroke);
        } else {
          if (stroke.id) removedStrokeIds.push(stroke.id);
          if (currentSeg.length > 1) {
            const splitPart = {
              ...scaled,
              id: `${stroke.id}-${nextList.length}`,
              refX: pdfRect.x,
              refY: pdfRect.y,
              refW: pdfRect.w,
              refH: pdfRect.h,
              points: currentSeg
            };
            nextList.push(splitPart);
            if (liveActive) addedSplitStrokes.push(splitPart);
          }
        }
      }
      if (strokesChanged) studyPageStrokes[key] = nextList;
    }
  }

  // 2. Borrado de sellos y textos moldeados si está habilitado
  if (eraserIncludeMolds && !eraserOnlyMarker) {
    const molds = studyPageMoldItems[key];
    if (Array.isArray(molds) && molds.length > 0) {
      const { canvas, moldLayer } = getFolioElements(pageOffset);
      const cRect = canvas?.getBoundingClientRect();
      const kept = molds.filter((item) => {
        if (liveActive && item.liveAuthor === "partner" && !allowPartnerErase) return true;
        let box = null;
        if (moldLayer && cRect) {
          const el = moldLayer.querySelector(`.mold-item[data-mold-id="${item.id}"]`);
          if (el) {
            const r = el.getBoundingClientRect();
            const scale = zoomScale || 1;
            box = {
              left: (r.left - cRect.left) / scale,
              top: (r.top - cRect.top) / scale,
              right: (r.right - cRect.left) / scale,
              bottom: (r.bottom - cRect.top) / scale
            };
          }
        }
        if (!box) {
          const disp = getScaledMoldForViewport(item, pdfRect);
          const halfW = Math.max(14, (String(item.text || "").length * (disp.fontSize || 16)) * 0.34);
          const halfH = Math.max(12, (disp.fontSize || 16) * 0.65);
          box = { left: disp.x - halfW, right: disp.x + halfW, top: disp.y - halfH, bottom: disp.y + halfH };
        }
        const hit = samples.some(
          (sp) =>
            sp.x >= box.left - radius * 0.6 &&
            sp.x <= box.right + radius * 0.6 &&
            sp.y >= box.top - radius * 0.6 &&
            sp.y <= box.bottom + radius * 0.6
        );
        if (hit) {
          moldsChanged = true;
          if (selectedMoldId === item.id) selectedMoldId = null;
          if (liveActive && item.id) {
            window.CadenzaLiveSession.emitMoldRemove?.(targetPage, item.id);
          }
        }
        return !hit;
      });
      if (moldsChanged) {
        studyPageMoldItems[key] = kept;
        renderMoldLayer();
      }
    }
  }

  if (liveActive && removedStrokeIds.length > 0) {
    removedStrokeIds.forEach((sid) => window.CadenzaLiveSession.emitStrokeRemove(targetPage, sid));
  }
  if (liveActive && addedSplitStrokes.length > 0) {
    addedSplitStrokes.forEach((seg) => window.CadenzaLiveSession.emitStrokeAdd(targetPage, seg));
  }

  if (strokesChanged) redrawSingleFolioCanvas(pageOffset);
  return strokesChanged || moldsChanged;
}

function eraseAtPoint(pt, pageOffset = activeAnnotationOffset) {
  return eraseSegmentOnPage(pt, pt, pageOffset);
}

function scheduleSmartInkBox() {
  if (smartInkTimer) clearTimeout(smartInkTimer);
  const fl = document.getElementById("performerFooterLeft");
  if (fl && performanceMode === "study" && studyTool === "smarttext") {
    fl.textContent = "Texto inteligente • Convirtiendo al pausar…";
  }
  smartInkTimer = setTimeout(() => {
    convertSmartBatchDirectly();
  }, SMART_INK_CONVERT_DELAY_MS);
}

async function recognizeHandwritingInk(inkStrokes, width, height) {
  const url = "https://www.google.com/inputtools/request?ime=handwriting&app=mobilesearch&cs=1&oe=UTF-8";
  const body = {
    app_version: 0.4,
    api_level: "537.36",
    device: navigator.userAgent,
    input_type: "0",
    options: "enable_pre_space",
    requests: [{
      writing_guide: {
        writing_area_width: Math.max(100, Math.round(width)),
        writing_area_height: Math.max(60, Math.round(height))
      },
      ink: inkStrokes,
      language: "es"
    }]
  };

  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timeoutId = controller ? setTimeout(() => controller.abort(), 3500) : null;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller ? controller.signal : undefined
    });
    const data = await res.json();
    if (data[0] === "SUCCESS" && Array.isArray(data[1]?.[0]?.[1]) && data[1][0][1].length > 0) {
      return normalizeAndRankMusicalCandidates(data[1][0][1].slice(0, 6));
    }
  } catch (err) {
    console.warn("Fallo en reconocimiento online, usando fallback local:", err);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
  return null;
}

function recognizeHandwritingFallback(batchStrokes, minX, minY, maxX, maxY) {
  const w = Math.max(1, maxX - minX);
  const h = Math.max(1, maxY - minY);
  const ratio = w / h;

  // Signo horizontal corto (ej. tenuto / guion)
  if (batchStrokes.length === 1 && ratio > 2.4 && h < 20) return ["—", "-"];

  // Análisis geométrico offline para digitaciones (0-5), dinámicas (p, f, m) y articulaciones (>, V)
  if (batchStrokes.length === 1) {
    const pts = batchStrokes[0].points || [];
    if (pts.length >= 4) {
      const start = pts[0];
      const mid = pts[Math.floor(pts.length / 2)];
      const end = pts[pts.length - 1];
      const closedDist = Math.hypot(end.x - start.x, end.y - start.y);
      const diag = Math.hypot(w, h);
      const startTop = (start.y - minY) / h < 0.35;
      const endBottom = (end.y - minY) / h > 0.65;
      const endTop = (end.y - minY) / h < 0.38;

      // Bucle cerrado -> 0 / o
      if (closedDist < diag * 0.28 && ratio >= 0.45 && ratio <= 1.25) return ["0", "o", "O"];
      // Trazo vertical descendente -> 1 / i
      if (ratio < 0.38 && startTop && endBottom) return ["1", "i", "I"];
      // Acento '>' (empieza arriba izq, pico derecha al medio, termina abajo izq)
      if ((mid.x - minX) / w > 0.72 && (start.x - minX) / w < 0.4 && (end.x - minX) / w < 0.4 && endBottom) {
        return [">", "3"];
      }
      // Respiración 'V' (empieza arriba izq, pico abajo al medio, termina arriba der)
      if (startTop && endTop && (mid.y - minY) / h > 0.72) return ["V", "v"];
      // Curva superior hacia base derecha -> 2
      if (startTop && endBottom && (end.x - minX) / w > 0.55 && (start.x - minX) / w < 0.6) return ["2", "3", "5"];
      // Bucle superior + cola -> p
      if (startTop && endBottom && (end.x - minX) / w < 0.45) return ["p", "f", "1"];
    }
  }

  if (batchStrokes.length === 2) {
    if (ratio < 0.85) return ["4", "f", "t"];
    return ["+", "f", "mf"];
  }

  if (batchStrokes.length === 3) return ["m", "mf", "mp"];
  return ["mf", "p", "f"];
}

async function convertSmartBatchDirectly(forcedBatchId = null, forcedOffset = null) {
  const targetBatchId = forcedBatchId || smartBatchId;
  const targetOffset = typeof forcedOffset === "number" ? forcedOffset : smartBatchPageOffset;
  if (!targetBatchId) return;
  if (smartBatchId === targetBatchId) {
    smartBatchId = null;
  }

  const key = getStudyPageKey(targetOffset);
  const allStrokes = studyPageStrokes[key] || [];
  const batchStrokes = allStrokes.filter((s) => s.smartBatchId === targetBatchId);
  if (batchStrokes.length === 0) return;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  batchStrokes.forEach((s) => {
    (s.points || []).forEach((p) => {
      if (p.x < minX) minX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    });
  });

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const boxW = Math.max(60, maxX - minX + 40);
  const boxH = Math.max(40, maxY - minY + 40);
  const estSize = Math.max(14, Math.min(28, Math.round((maxY - minY) * 0.52) || 18));
  const color = batchStrokes[0]?.color || inkColor;

  // Formato estándar de reconocimiento de tinta: [ [x...], [y...], [t...] ]
  const inkData = batchStrokes.map((stroke) => [
    stroke.points.map((p) => Math.round(p.x - minX + 20)),
    stroke.points.map((p) => Math.round(p.y - minY + 20)),
    stroke.points.map((p, idx) => (typeof p.t === "number" ? p.t : idx * 16))
  ]);

  const onlineCandidates = await recognizeHandwritingInk(inkData, boxW, boxH);
  const candidates =
    Array.isArray(onlineCandidates) && onlineCandidates.length > 0
      ? onlineCandidates
      : recognizeHandwritingFallback(batchStrokes, minX, minY, maxX, maxY);
  const text = candidates[0] || "mf";

  pushStudyUndoSnapshot(targetOffset);
  const currentStrokes = studyPageStrokes[key] || [];
  studyPageStrokes[key] = currentStrokes.filter((s) => s.smartBatchId !== targetBatchId);
  redrawSingleFolioCanvas(targetOffset);

  if (!studyPageMoldItems[key]) studyPageMoldItems[key] = [];
  const chosenFont = getSelectedSmartTextFont();
  const smartRect = getActivePdfContentRect(targetOffset);
  const newItem = {
    id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    x: cx,
    y: cy,
    refX: smartRect.x,
    refY: smartRect.y,
    refW: smartRect.w,
    refH: smartRect.h,
    text,
    color,
    fontSize: estSize,
    fontFamily: chosenFont.fontFamily,
    fontStyle: chosenFont.fontStyle,
    fontWeight: chosenFont.fontWeight,
    letterSpacing: chosenFont.letterSpacing
  };
  studyPageMoldItems[key].push(newItem);
  selectedMoldId = newItem.id;
  renderMoldLayer();
  saveStudyAnnotationsForCurrentPage();
  showSmartInkCandidateBar(newItem, candidates, targetOffset);

  const fl = document.getElementById("performerFooterLeft");
  if (fl && performanceMode === "study" && studyTool === "smarttext") {
    fl.textContent = `Modo Estudio • Texto convertido: "${text}"`;
  }
}

function dismissSmartInkBox() {
  if (smartInkTimer) {
    clearTimeout(smartInkTimer);
    smartInkTimer = null;
  }
  smartBatchId = null;
  smartInkBBox = null;
  hideSmartInkCandidateBar();
}

function tryApplyPenGesture(stroke, pageOffset = activeAnnotationOffset) {
  if (!stroke || !stroke.points || stroke.points.length === 0) return false;
  if (stroke.tool !== "pen" && stroke.tool !== "pencil" && stroke.tool !== "smarttext") return false;

  const { canvas, moldLayer: layer } = getFolioElements(pageOffset);
  if (!canvas || !layer) return false;

  const key = getStudyPageKey(pageOffset);
  const items = studyPageMoldItems[key] || [];
  if (items.length === 0) return false;

  const pts = stroke.points;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let pathLen = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
    if (i > 0) pathLen += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y);
  }

  const w = maxX - minX;
  const h = maxY - minY;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const start = pts[0];
  const end = pts[pts.length - 1];
  const dxTotal = end.x - start.x;
  const dyTotal = end.y - start.y;

  // Contar cambios de dirección horizontal (para Gesto 1: Zigzag)
  let hReversals = 0;
  let lastDir = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x;
    if (Math.abs(dx) < 2.5) continue;
    const dir = dx > 0 ? 1 : -1;
    if (lastDir !== 0 && dir !== lastDir) hReversals++;
    lastDir = dir;
  }

  const cRect = canvas.getBoundingClientRect();
  const invScale = 1 / (zoomScale || 1);
  const moldEls = Array.from(layer.querySelectorAll(".mold-item"));

  for (const el of moldEls) {
    const r = el.getBoundingClientRect();
    const box = {
      left: (r.left - cRect.left) * invScale,
      top: (r.top - cRect.top) * invScale,
      right: (r.right - cRect.left) * invScale,
      bottom: (r.bottom - cRect.top) * invScale,
      width: Math.max(12, r.width * invScale),
      height: Math.max(12, r.height * invScale)
    };

    const margin = 16;
    const overlaps =
      maxX >= box.left - margin &&
      minX <= box.right + margin &&
      maxY >= box.top - margin &&
      minY <= box.bottom + margin;
    if (!overlaps) continue;

    const item = items.find((m) => m.id === el.dataset.moldId);
    if (!item) continue;

    // Gesto 1: Tachar para Borrar (Scratch-out / Zigzag horizontal >= 2 inversiones)
    if (hReversals >= 2 && w >= 16) {
      pushStudyUndoSnapshot(pageOffset);
      studyPageMoldItems[key] = items.filter((m) => m.id !== item.id);
      if (selectedMoldId === item.id) selectedMoldId = null;
      renderMoldLayer();
      saveStudyAnnotationsForCurrentPage();
      return true;
    }

    // En modo Smart Ink (trazo libre a texto), no interceptar letras/números cercanos como acentos o puntuación
    if (stroke.tool === "smarttext") continue;

    // Gesto 2: Insertar Espacio (Línea vertical descendente | entre letras)
    if (h >= 12 && h > w * 1.75 && dyTotal > 8 && cx > box.left + 4 && cx < box.right - 4) {
      const ratio = Math.max(0.05, Math.min(0.95, (cx - box.left) / box.width));
      const idx = Math.round(ratio * item.text.length);
      if (idx > 0 && idx < item.text.length && item.text[idx - 1] !== " " && item.text[idx] !== " ") {
        pushStudyUndoSnapshot();
        item.text = item.text.slice(0, idx) + " " + item.text.slice(idx);
        renderMoldLayer();
        saveStudyAnnotationsForCurrentPage();
        return true;
      }
    }

    // Gesto 3: Añadir Acentos (Pequeña línea oblicua descendente ´ sobre una vocal)
    if (pathLen >= 5 && pathLen <= 28 && w >= 2 && h >= 2 && cy <= box.top + box.height * 0.55) {
      const ratio = Math.max(0, Math.min(1, (cx - box.left) / box.width));
      const approxIdx = Math.min(item.text.length - 1, Math.max(0, Math.floor(ratio * item.text.length)));
      const accentMap = { a: "á", e: "é", i: "í", o: "ó", u: "ú", A: "Á", E: "É", I: "Í", O: "Ó", U: "Ú" };
      let bestIdx = -1;
      let bestDist = Infinity;
      for (let i = 0; i < item.text.length; i++) {
        if (accentMap[item.text[i]]) {
          const d = Math.abs(i - approxIdx);
          if (d <= 2 && d < bestDist) {
            bestDist = d;
            bestIdx = i;
          }
        }
      }
      if (bestIdx !== -1) {
        pushStudyUndoSnapshot();
        item.text = item.text.slice(0, bestIdx) + accentMap[item.text[bestIdx]] + item.text.slice(bestIdx + 1);
        renderMoldLayer();
        saveStudyAnnotationsForCurrentPage();
        return true;
      }
    }

    // Gesto 4: Puntuación Directa (. tap corto o , pequeño arco descendente al final)
    if (cx >= box.right - 14 && cx <= box.right + 22) {
      if (Math.max(w, h) < 4.5 && pts.length <= 4) {
        if (!item.text.endsWith(".")) {
          pushStudyUndoSnapshot();
          item.text = `${item.text}.`;
          renderMoldLayer();
          saveStudyAnnotationsForCurrentPage();
          return true;
        }
      } else if (h >= 5 && h <= 20 && w <= 12 && dyTotal > 3) {
        if (!item.text.endsWith(",")) {
          pushStudyUndoSnapshot();
          item.text = `${item.text},`;
          renderMoldLayer();
          saveStudyAnnotationsForCurrentPage();
          return true;
        }
      }
    }

    // Gesto 5: Unir Palabras (Arco inferior ‿ por debajo de dos palabras separadas)
    if (w >= 14 && cy >= box.bottom - 10 && item.text.includes(" ")) {
      const midPt = pts[Math.floor(pts.length / 2)];
      const endAvgY = (start.y + end.y) / 2;
      if (midPt && midPt.y > endAvgY + 1.5) {
        const spaceIndices = [];
        for (let i = 0; i < item.text.length; i++) {
          if (item.text[i] === " ") spaceIndices.push(i);
        }
        const targetPos = Math.round(((cx - box.left) / box.width) * item.text.length);
        let nearestSpace = spaceIndices[0];
        let bestD = Infinity;
        for (const si of spaceIndices) {
          const d = Math.abs(si - targetPos);
          if (d < bestD) {
            bestD = d;
            nearestSpace = si;
          }
        }
        if (typeof nearestSpace === "number") {
          pushStudyUndoSnapshot();
          item.text = item.text.slice(0, nearestSpace) + item.text.slice(nearestSpace + 1);
          renderMoldLayer();
          saveStudyAnnotationsForCurrentPage();
          return true;
        }
      }
    }
  }
  return false;
}

// ==========================================================================
// MOTOR DE ZOOM TÁCTIL A DOS DEDOS (PINCH-TO-ZOOM + PANEO + COORDENADAS DOC)
// ==========================================================================
let zoomScale = 1.0;
let panX = 0;
let panY = 0;
const MIN_ZOOM = 1.0;
const MAX_ZOOM = 3.5;
let pdfZoomSharpTimer = null;
let isMultiTouchPinching = false;

function applyFolioTransform() {
  const isZoomed = zoomScale > 1.02;
  const layer = document.getElementById("folioTransformLayer");
  if (layer) {
    layer.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${zoomScale})`;
  }
  const layerRight = document.getElementById("folioTransformLayerRight");
  if (layerRight) {
    layerRight.style.transform = `translate3d(${panX}px, ${panY}px, 0) scale(${zoomScale})`;
  }
  document.getElementById("performerSpreadWrap")?.classList.toggle("is-folio-zoomed", isZoomed);
  document.getElementById("performerWrap")?.classList.toggle("is-folio-zoomed", isZoomed);
  document.getElementById("performerWrapRight")?.classList.toggle("is-folio-zoomed", isZoomed);
}

function resetFolioZoom() {
  zoomScale = 1.0;
  panX = 0;
  panY = 0;
  applyFolioTransform();
}

function getDocPtFromClient(clientX, clientY, pageOffset = 0) {
  const { wrap } = getFolioElements(pageOffset);
  if (!wrap) return { x: 0, y: 0 };
  const r = wrap.getBoundingClientRect();
  return {
    x: (clientX - r.left - panX) / (zoomScale || 1),
    y: (clientY - r.top - panY) / (zoomScale || 1)
  };
}

function scheduleAdaptivePdfSharpness() {
  if (pdfZoomSharpTimer) clearTimeout(pdfZoomSharpTimer);
  if (zoomScale <= 1.2 || !activeScore?.isRealPdf || !currentPdfDocInstance) return;
  pdfZoomSharpTimer = setTimeout(async () => {
    try {
      const page = await currentPdfDocInstance.getPage(pageNum);
      const pdfCanvas = document.getElementById("performerPdfRenderCanvas");
      await renderPdfPageToCanvas(page, pdfCanvas, document.getElementById("performerWrap"), zoomScale);
      const isTwoPages = layouts[layoutIdx] === "2 Págs";
      if (isTwoPages && pageNum + 1 <= (activeScore.pageCount || 10)) {
        const page2 = await currentPdfDocInstance.getPage(pageNum + 1);
        const pdfCanvasRight = document.getElementById("performerPdfRenderCanvasRight");
        await renderPdfPageToCanvas(page2, pdfCanvasRight, document.getElementById("performerWrapRight"), zoomScale);
      }
    } catch (_) {}
  }, 260);
}

function initFolioZoomAndPan() {
  const stage = document.getElementById("performerSpreadWrap") || document.getElementById("performerWrap");
  if (!stage) return;
  const activeTouches = new Map();
  let lastDist = 0;
  let lastMid = null;
  let wasPinching = false;
  let singleFingerPanId = null;
  let singleFingerLast = null;

  const canSinglePointerPan = (e) => {
    if (zoomScale <= 1.02) return false;
    if (e.pointerType === "touch") {
      return activeTouches.size === 1 && shouldOneFingerTouchPan(e);
    }
    if (e.pointerType === "mouse" && !isWritingAllowed() && e.button === 0) {
      return true;
    }
    return false;
  };

  const getActiveBoundsWrap = () => {
    const spread = document.getElementById("performerSpreadWrap");
    if (spread && spread.classList.contains("two-pages")) return spread;
    return document.getElementById("performerWrap") || stage;
  };

  const clampPan = () => {
    if (zoomScale <= 1.01) {
      zoomScale = 1.0;
      panX = 0;
      panY = 0;
      return;
    }
    const refEl = document.getElementById("performerWrap") || getActiveBoundsWrap();
    const maxPanX = 0;
    const minPanX = refEl.clientWidth * (1 - zoomScale);
    const maxPanY = 0;
    const minPanY = refEl.clientHeight * (1 - zoomScale);
    panX = Math.max(minPanX, Math.min(maxPanX, panX));
    panY = Math.max(minPanY, Math.min(maxPanY, panY));
  };

  stage.addEventListener("pointerdown", (e) => {
    // 1 Stylus nunca activa zoom ni paneo
    if (e.pointerType === "pen") return;
    if (e.target.closest("button, input, select, .floating-bottom-bar, .concepts-popover, .perf-utility-popover")) return;

    if (e.pointerType === "touch") {
      activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (canSinglePointerPan(e)) {
      singleFingerPanId = e.pointerId;
      singleFingerLast = { x: e.clientX, y: e.clientY };
      if (e.pointerType === "touch") {
        e.preventDefault();
      }
      return;
    }

    if (e.pointerType === "touch" && activeTouches.size >= 2) {
      isMultiTouchPinching = true;
      wasPinching = true;
      singleFingerPanId = null;
      singleFingerLast = null;
      window.dispatchEvent(new CustomEvent("cadenza:cancel-active-stroke"));
      const pts = Array.from(activeTouches.values());
      lastDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      lastMid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };
    }
  }, { capture: true });

  stage.addEventListener("pointermove", (e) => {
    if (e.pointerType === "pen") return;
    if (e.pointerType === "touch" && activeTouches.has(e.pointerId)) {
      activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    // Paneo fluido con 1 dedo (en zoom, Modo Lectura, Solo Stylus o Auto-Palma) o ratón en Modo Lectura
    if (singleFingerPanId === e.pointerId && singleFingerLast && zoomScale > 1.02 && activeTouches.size <= 1) {
      e.preventDefault();
      panX += e.clientX - singleFingerLast.x;
      panY += e.clientY - singleFingerLast.y;
      singleFingerLast = { x: e.clientX, y: e.clientY };
      clampPan();
      applyFolioTransform();
      return;
    }

    if (e.pointerType === "touch" && activeTouches.size >= 2) {
      e.preventDefault();
      const pts = Array.from(activeTouches.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2 };

      if (lastDist > 8 && lastMid) {
        const refEl = document.getElementById("performerWrap") || stage;
        const r = refEl.getBoundingClientRect();
        const rawFactor = dist / lastDist;
        // Limitar saltos bruscos de hardware táctil para evitar que el zoom se regrese de golpe
        const factor = Math.max(0.82, Math.min(1.22, rawFactor));
        const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoomScale * factor));
        const scaleRatio = nextScale / zoomScale;

        const anchorX = mid.x - r.left;
        const anchorY = mid.y - r.top;
        panX = anchorX - (anchorX - panX) * scaleRatio + (mid.x - lastMid.x);
        panY = anchorY - (anchorY - panY) * scaleRatio + (mid.y - lastMid.y);
        zoomScale = nextScale;
        clampPan();
        applyFolioTransform();
      }
      lastDist = dist;
      lastMid = mid;
    }
  }, { capture: true });

  const endTouch = (e) => {
    if (e.pointerType === "pen") return;
    if (e.pointerType === "touch") {
      activeTouches.delete(e.pointerId);
    }
    if (singleFingerPanId === e.pointerId) {
      singleFingerPanId = null;
      singleFingerLast = null;
    }
    if (activeTouches.size < 2) {
      lastDist = 0;
      lastMid = null;
      if (activeTouches.size === 1 && zoomScale > 1.02) {
        // Al levantar un dedo tras hacer pinch-to-zoom, permitir seguir moviendo la hoja con el dedo restante
        const [remId, remPos] = Array.from(activeTouches.entries())[0];
        if (!isWritingAllowed() || writingInputMode === "pen" || (writingInputMode === "auto" && penHardwareDetected)) {
          singleFingerPanId = remId;
          singleFingerLast = { x: remPos.x, y: remPos.y };
        }
      }
      if (activeTouches.size === 0) {
        isMultiTouchPinching = false;
      }
      if (wasPinching) {
        wasPinching = false;
        scheduleAdaptivePdfSharpness();
      }
    }
  };

  stage.addEventListener("pointerup", endTouch, { capture: true });
  stage.addEventListener("pointercancel", endTouch, { capture: true });
}

let palmRejectionToastShown = false;

function showPalmRejectionAutoToast() {
  if (palmRejectionToastShown) return;
  palmRejectionToastShown = true;
  const fl = document.getElementById("performerFooterLeft");
  if (fl && performanceMode === "study") {
    fl.textContent = "Stylus y dedo activos para escritura";
  }
}

function buildStraightLinePoints(startPt, endPt, pressure = 0.65) {
  const pts = [];
  const steps = 16;
  const p = Math.max(0.25, Math.min(0.95, pressure || 0.65));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    pts.push({
      x: startPt.x + (endPt.x - startPt.x) * t,
      y: startPt.y + (endPt.y - startPt.y) * t,
      p,
      t: 0
    });
  }
  return pts;
}

function trySnapActiveStrokeShape(stroke) {
  if (!stroke || !Array.isArray(stroke.points) || stroke.points.length < 5) return null;
  if (stroke.tool === "smarttext" || stroke.tool === "eraser") return null;

  const pts = stroke.points;
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let pathLen = 0;
  let avgP = 0;
  for (let i = 0; i < pts.length; i++) {
    const pt = pts[i];
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
    avgP += pt.p || 0.65;
    if (i > 0) pathLen += Math.hypot(pt.x - pts[i - 1].x, pt.y - pts[i - 1].y);
  }
  if (pathLen < 22) return null;
  avgP = Math.max(0.28, Math.min(0.92, avgP / pts.length));

  const start = pts[0];
  const end = pts[pts.length - 1];
  const directDist = Math.hypot(end.x - start.x, end.y - start.y);
  const w = maxX - minX;
  const h = maxY - minY;
  const diag = Math.hypot(w, h);

  // 1. Detectar óvalo o círculo cerrado (ej. rodear una alteración o nota difícil)
  if (w >= 14 && h >= 14 && directDist <= Math.max(26, diag * 0.42) && pathLen >= diag * 2.1) {
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    let rx = w / 2;
    let ry = h / 2;
    const aspect = rx / Math.max(1, ry);
    if (aspect >= 0.80 && aspect <= 1.25) {
      const r = (rx + ry) / 2;
      rx = r;
      ry = r;
    }
    const ellipsePts = [];
    const segs = 48;
    for (let i = 0; i <= segs; i++) {
      const ang = (i / segs) * Math.PI * 2;
      ellipsePts.push({
        x: cx + Math.cos(ang) * rx,
        y: cy + Math.sin(ang) * ry,
        p: avgP,
        t: 0
      });
    }
    stroke.points = ellipsePts;
    return { type: "ellipse", start, avgP };
  }

  // 2. Detectar línea recta (subrayado, línea de compás, guía)
  if (directDist >= 20) {
    let maxPerp = 0;
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    for (let i = 1; i < pts.length - 1; i++) {
      const num = Math.abs(dy * pts[i].x - dx * pts[i].y + end.x * start.y - end.y * start.x);
      const d = num / directDist;
      if (d > maxPerp) maxPerp = d;
    }
    if (directDist / pathLen >= 0.78 || maxPerp <= Math.max(12, directDist * 0.14)) {
      stroke.points = buildStraightLinePoints(start, end, avgP);
      return { type: "line", start: { x: start.x, y: start.y }, avgP };
    }
  }

  return null;
}

function renderEraserGuideOnCanvas(canvas, pt, pageOffset = 0, radius = getEraserRadius()) {
  if (!canvas || !pt) return;
  const dpr = getDrawingCanvasDpr();
  const ctx = canvas.getContext("2d");
  const cache = ensureCommittedLayer(canvas.width, canvas.height, pageOffset);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(cache, 0, 0);
  ctx.restore();

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.beginPath();
  ctx.arc(pt.x, pt.y, radius, 0, Math.PI * 2);
  ctx.fillStyle = eraserOnlyMarker ? "rgba(212, 175, 55, 0.16)" : "rgba(180, 70, 58, 0.09)";
  ctx.fill();
  // Anillo interior claro + anillo exterior definido (visible sobre papel blanco y sobre tinta oscura)
  ctx.lineWidth = 2.0;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
  ctx.stroke();
  ctx.lineWidth = 1.25;
  ctx.setLineDash(eraserMode === "pixel" ? [3, 2.5] : []);
  ctx.strokeStyle = eraserOnlyMarker ? "rgba(168, 124, 14, 0.88)" : "rgba(140, 47, 39, 0.82)";
  ctx.stroke();
  ctx.restore();
}

function bindFolioCanvasDrawing(canvas, pageOffset = 0) {
  if (!canvas) return;
  let drawing = false;
  let activeStroke = null;
  let activePointerId = null;
  let activePointerType = null;
  let stylusEraserOverride = false;
  let eraserUndoPushed = false;
  let lastEraserPt = null;
  let eraserHoverVisible = false;
  let lastPt = null;
  let lastPressure = 0.62;
  let lastTilt = 0;
  let predictedPreviewPts = [];
  let rafDrawPending = false;
  let holdSnapTimer = null;
  let holdSnapAnchor = null;
  let snappedShape = null;

  const clearHoldSnapTimer = () => {
    if (holdSnapTimer) {
      clearTimeout(holdSnapTimer);
      holdSnapTimer = null;
    }
  };

  const getPt = (e) => getDocPtFromClient(e.clientX, e.clientY, pageOffset);

  const isStylusEraserEvent = (e) =>
    e.pointerType === "pen" && (e.button === 5 || (typeof e.buttons === "number" && (e.buttons & 32) === 32));

  const computeTiltMagnitude = (e) => {
    if (!e || e.pointerType !== "pen") return 0;
    const tx = Number(e.tiltX) || 0;
    const ty = Number(e.tiltY) || 0;
    if (tx === 0 && ty === 0) return 0;
    const raw = Math.min(1, Math.hypot(tx, ty) / 70);
    lastTilt = lastTilt * 0.55 + raw * 0.45;
    return lastTilt;
  };

  const scheduleHoldSnap = (pt) => {
    clearHoldSnapTimer();
    if (!activeStroke || snappedShape || activeStroke.tool === "smarttext") return;
    holdSnapAnchor = { x: pt.x, y: pt.y };
    holdSnapTimer = setTimeout(() => {
      holdSnapTimer = null;
      if (!drawing || !activeStroke || snappedShape) return;
      const result = trySnapActiveStrokeShape(activeStroke);
      if (result) {
        snappedShape = result;
        predictedPreviewPts = [];
        try { navigator.vibrate?.(10); } catch (_) {}
        flushActiveStrokeFrame();
        if (window.CadenzaLiveSession?.isActiveForScore?.(activeScore?.id)) {
          const targetPage = Math.max(1, (pageNum || 1) + (pageOffset || 0));
          window.CadenzaLiveSession.emitStrokeProgress(targetPage, activeStroke);
        }
      }
    }, 420);
  };

  // Estabilizador adaptativo por velocidad: suave en micro-curvas lentas, respuesta directa en trazos rápidos
  const smoothInputPoint = (rawPt, prevPt, now) => {
    if (!prevPt) return rawPt;
    const dt = Math.max(4, now - prevPt.t);
    const dist = Math.hypot(rawPt.x - prevPt.x, rawPt.y - prevPt.y);
    const vel = dist / dt; // px/ms
    const vNorm = Math.max(0, Math.min(1, (vel - 0.14) / 1.05));
    const alpha = 0.46 + vNorm * 0.44; // 0.46 (lento y estable) -> 0.90 (rápido sin latencia)
    return {
      x: prevPt.x + (rawPt.x - prevPt.x) * alpha,
      y: prevPt.y + (rawPt.y - prevPt.y) * alpha
    };
  };

  const computePressure = (e, pt, now = performance.now()) => {
    let vel = 0;
    if (lastPt) {
      const dt = Math.max(4, now - lastPt.t);
      const dist = Math.hypot(pt.x - lastPt.x, pt.y - lastPt.y);
      vel = dist / dt;
    }

    if (e.pointerType === "pen" && typeof e.pressure === "number" && e.pressure > 0) {
      // Suavizar la presión real del stylus y combinar con un leve adelgazamiento por velocidad (sensación forScore)
      const penP = Math.max(0.14, Math.min(1.0, e.pressure));
      const velBias = Math.max(0.84, Math.min(1.04, 1.03 - vel * 0.08));
      const target = Math.max(0.14, Math.min(1.0, penP * velBias));
      lastPressure = lastPt ? lastPressure * 0.56 + target * 0.44 : target;
      return lastPressure;
    }

    if (!lastPt) {
      lastPressure = 0.65;
      return lastPressure;
    }
    const raw = Math.max(0.28, Math.min(0.92, 0.88 - vel * 0.17));
    lastPressure = lastPressure * 0.62 + raw * 0.38;
    return lastPressure;
  };

  const flushActiveStrokeFrame = () => {
    rafDrawPending = false;
    if (!activeStroke) return;
    const dpr = getDrawingCanvasDpr();
    const ctx = canvas.getContext("2d");
    const cache = ensureCommittedLayer(canvas.width, canvas.height, pageOffset);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(cache, 0, 0);
    ctx.restore();
    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (liveRemoteInProgressStrokes.size > 0) {
      renderRemoteLivePreviewsOnCtx(ctx, pageOffset);
    }
    if (predictedPreviewPts.length > 0 && activeStroke.tool !== "marker" && !snappedShape) {
      renderStrokeToCtx(ctx, {
        ...activeStroke,
        points: activeStroke.points.concat(predictedPreviewPts)
      });
    } else {
      renderStrokeToCtx(ctx, activeStroke);
    }
    ctx.restore();
  };

  const cancelActiveStroke = () => {
    clearHoldSnapTimer();
    if (!drawing && !activeStroke) return;
    if (activePointerId !== null) {
      try {
        if (canvas.hasPointerCapture?.(activePointerId)) {
          canvas.releasePointerCapture(activePointerId);
        }
      } catch (_) {}
    }
    drawing = false;
    activePointerId = null;
    activePointerType = null;
    stylusEraserOverride = false;
    activeStroke = null;
    eraserUndoPushed = false;
    predictedPreviewPts = [];
    holdSnapAnchor = null;
    snappedShape = null;
    lastPt = null;
    lastTilt = 0;
    redrawSingleFolioCanvas(pageOffset);
  };

  // Si el usuario apoya un segundo dedo (zoom) o aterriza el stylus sobre un toque de palma, cancelar sin manchar
  window.addEventListener("cadenza:cancel-active-stroke", (ev) => {
    if (!drawing && !activeStroke) return;
    if (ev?.detail?.onlyTouch && activePointerType !== "touch") return;
    cancelActiveStroke();
  });

  const down = (e) => {
    if (e.pointerType === "pen") {
      registerPenActivity(e);
      if (writingInputMode === "auto") {
        discardRecentAccidentalPalmTouch();
      }
    }
    if (!isWritingAllowed()) return;
    if (isMultiTouchPinching) return;
    if (shouldRejectTouchForWriting(e)) return;

    // Si ya hay un trazo de stylus en curso, ignorar cualquier otro puntero secundario
    if (drawing && activePointerType === "pen" && e.pointerId !== activePointerId) return;

    activeAnnotationOffset = pageOffset;
    if (selectedMoldId) selectMoldItem(null);

    resetToolRailInactivityTimer();
    hideSmartInkCandidateBar();
    clearHoldSnapTimer();
    snappedShape = null;
    holdSnapAnchor = null;
    if (smartInkTimer) {
      clearTimeout(smartInkTimer);
      smartInkTimer = null;
    }
    e.preventDefault();
    try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
    activePointerId = e.pointerId;
    activePointerType = e.pointerType;
    stylusEraserOverride = isStylusEraserEvent(e);
    predictedPreviewPts = [];
    lastTilt = 0;

    document.body.classList.add("writing-focus");
    document.getElementById("dockRevealHandle")?.classList.remove("hidden");
    document.getElementById("brushPopover")?.classList.add("hidden");
    // Al comenzar el trazo libre en la partitura, cerrar automáticamente el menú de tipografías (Punto 4)
    document.getElementById("smartFontPopover")?.classList.add("hidden");
    document.getElementById("layoutOptionsPopover")?.classList.add("hidden");

    const pt = getPt(e);

    if (!stylusEraserOverride && (studyTool === "stamp" || selectedStamp)) {
      pushStudyUndoSnapshot(pageOffset);
      const stampText = selectedStamp || "mf";
      studyTool = "stamp";
      addMoldBadge(pt.x, pt.y, stampText, inkColor, pageOffset, { isStamp: true });
      saveStudyAnnotationsForCurrentPage();
      activePointerId = null;
      activePointerType = null;
      return;
    }

    if (studyTool === "eraser" || stylusEraserOverride) {
      drawing = true;
      eraserUndoPushed = false;
      lastEraserPt = pt;
      const beforeSnapshot = clonePageSnapshot(pageOffset);
      if (eraseSegmentOnPage(pt, pt, pageOffset)) {
        const key = getStudyPageKey(pageOffset);
        if (!studyUndoStacks[key]) studyUndoStacks[key] = [];
        studyUndoStacks[key].push(beforeSnapshot);
        if (studyUndoStacks[key].length > 30) studyUndoStacks[key].shift();
        eraserUndoPushed = true;
      }
      renderEraserGuideOnCanvas(canvas, pt, pageOffset, getEraserRadius());
      return;
    }

    if (studyTool === "smarttext") {
      if (smartBatchId && smartBatchPageOffset !== pageOffset) {
        const prevId = smartBatchId;
        const prevOff = smartBatchPageOffset;
        smartBatchId = null;
        convertSmartBatchDirectly(prevId, prevOff);
      }
      if (!smartBatchId) {
        smartBatchId = `sb-${Date.now()}`;
        smartBatchPageOffset = pageOffset;
        smartBatchStartTime = performance.now();
      }
    }

    const now = performance.now();
    lastPt = null;
    const p = computePressure(e, pt, now);
    const tilt = studyTool === "pencil" ? computeTiltMagnitude(e) : 0;
    const relT = studyTool === "smarttext" ? Math.max(0, Math.round(now - smartBatchStartTime)) : 0;
    lastPt = { x: pt.x, y: pt.y, p, tilt, t: now };
    const startRect = getActivePdfContentRect(pageOffset);
    activeStroke = {
      id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tool: studyTool,
      color: inkColor,
      baseWidth: brushWidth,
      opacity: brushOpacity,
      refX: startRect.x,
      refY: startRect.y,
      refW: startRect.w,
      refH: startRect.h,
      smartBatchId: studyTool === "smarttext" ? smartBatchId : null,
      points: [{ x: pt.x, y: pt.y, p, tilt, t: relT }]
    };

    ensureCommittedLayer(canvas.width, canvas.height, pageOffset);
    drawing = true;
    flushActiveStrokeFrame();
    if (window.CadenzaLiveSession?.isActiveForScore?.(activeScore?.id)) {
      const targetPage = Math.max(1, (pageNum || 1) + (pageOffset || 0));
      window.CadenzaLiveSession.emitStrokeProgress(targetPage, activeStroke);
    }
  };

  const move = (e) => {
    if (e.pointerType === "pen") {
      registerPenActivity(e);
    }
    if (!drawing) {
      // Previsualización en vivo del tamaño exacto del borrador al acercar el stylus o pasar el cursor
      if (
        isWritingAllowed() &&
        studyTool === "eraser" &&
        (e.pointerType === "pen" || e.pointerType === "mouse")
      ) {
        eraserHoverVisible = true;
        renderEraserGuideOnCanvas(canvas, getPt(e), pageOffset, getEraserRadius());
      } else if (eraserHoverVisible) {
        eraserHoverVisible = false;
        redrawSingleFolioCanvas(pageOffset);
      }
      return;
    }
    if (e.pointerId !== activePointerId) return;
    if (isMultiTouchPinching) {
      cancelActiveStroke();
      return;
    }
    if (!isWritingAllowed()) return;
    if (activePointerType === "touch" && shouldRejectTouchForWriting(e)) {
      cancelActiveStroke();
      return;
    }

    e.preventDefault();

    if (studyTool === "eraser" || stylusEraserOverride) {
      const ePt = getPt(e);
      if (!eraserUndoPushed) {
        const beforeSnapshot = clonePageSnapshot(pageOffset);
        if (eraseSegmentOnPage(lastEraserPt || ePt, ePt, pageOffset)) {
          const key = getStudyPageKey(pageOffset);
          if (!studyUndoStacks[key]) studyUndoStacks[key] = [];
          studyUndoStacks[key].push(beforeSnapshot);
          if (studyUndoStacks[key].length > 30) studyUndoStacks[key].shift();
          eraserUndoPushed = true;
        }
      } else {
        eraseSegmentOnPage(lastEraserPt || ePt, ePt, pageOffset);
      }
      lastEraserPt = ePt;
      renderEraserGuideOnCanvas(canvas, ePt, pageOffset, getEraserRadius());
      return;
    }
    if (!activeStroke) return;

    // Si ya se enderezó a línea recta con Hold-to-Snap, permitir arrastrar el extremo final con precisión
    if (snappedShape && snappedShape.type === "line") {
      const endPt = getPt(e);
      activeStroke.points = buildStraightLinePoints(snappedShape.start, endPt, snappedShape.avgP);
      lastPt = { x: endPt.x, y: endPt.y, p: snappedShape.avgP, t: performance.now() };
      flushActiveStrokeFrame();
      return;
    }
    if (snappedShape && snappedShape.type === "ellipse") {
      return;
    }

    const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
    let added = false;
    const baseNow = performance.now();
    for (let idx = 0; idx < events.length; idx++) {
      const ev = events[idx];
      const rawPt = getPt(ev);
      if (lastPt && Math.hypot(rawPt.x - lastPt.x, rawPt.y - lastPt.y) < 0.75) continue;
      const evNow = typeof ev.timeStamp === "number" && ev.timeStamp > 0 ? ev.timeStamp : baseNow;
      const pt = smoothInputPoint(rawPt, lastPt, evNow);
      if (lastPt && Math.hypot(pt.x - lastPt.x, pt.y - lastPt.y) < 0.55) continue;
      const p = computePressure(ev, pt, evNow);
      const tilt = studyTool === "pencil" ? computeTiltMagnitude(ev) : 0;
      const relT = studyTool === "smarttext" ? Math.max(0, Math.round(baseNow - smartBatchStartTime)) : 0;
      lastPt = { x: pt.x, y: pt.y, p, tilt, t: evNow };
      activeStroke.points.push({ x: pt.x, y: pt.y, p, tilt, t: relT });
      added = true;
    }

    if (added && lastPt) {
      if (!holdSnapAnchor || Math.hypot(lastPt.x - holdSnapAnchor.x, lastPt.y - holdSnapAnchor.y) > 4.5) {
        scheduleHoldSnap(lastPt);
      }
    }

    // Predicción visual en vivo para stylus (latencia casi cero sin alterar los puntos guardados)
    predictedPreviewPts = [];
    if (e.pointerType === "pen" && typeof e.getPredictedEvents === "function" && lastPt) {
      const preds = e.getPredictedEvents();
      let prevPred = lastPt;
      for (let i = 0; i < Math.min(2, preds.length); i++) {
        const prPt = getPt(preds[i]);
        const d = Math.hypot(prPt.x - prevPred.x, prPt.y - prevPred.y);
        if (d > 0.6 && d < 28) {
          predictedPreviewPts.push({ x: prPt.x, y: prPt.y, p: lastPressure, tilt: lastTilt });
          prevPred = prPt;
        }
      }
    }

    if (added) {
      // Para stylus ('pen'), renderizar sincrónicamente en el evento para latencia cero
      if (e.pointerType === "pen") {
        flushActiveStrokeFrame();
      } else if (!rafDrawPending) {
        rafDrawPending = true;
        requestAnimationFrame(flushActiveStrokeFrame);
      }
      if (window.CadenzaLiveSession?.isActiveForScore?.(activeScore?.id)) {
        const targetPage = Math.max(1, (pageNum || 1) + (pageOffset || 0));
        window.CadenzaLiveSession.emitStrokeProgress(targetPage, activeStroke);
      }
    }
  };

  const up = (e) => {
    clearHoldSnapTimer();
    if (e.pointerType === "pen") {
      registerPenActivity(e);
    }
    if (!drawing || (activePointerId !== null && e.pointerId !== activePointerId)) return;
    const finishedPointerType = activePointerType;
    const wasStylusEraser = stylusEraserOverride || studyTool === "eraser";
    const wasSnapped = Boolean(snappedShape);
    drawing = false;
    activePointerId = null;
    activePointerType = null;
    stylusEraserOverride = false;
    eraserUndoPushed = false;
    predictedPreviewPts = [];
    holdSnapAnchor = null;
    snappedShape = null;

    if (wasStylusEraser && !activeStroke) {
      // Limpiar la guía circular del borrador al levantar la punta
      lastEraserPt = null;
      redrawSingleFolioCanvas(pageOffset);
      lastPt = null;
      resetToolRailInactivityTimer();
      saveStudyAnnotationsForCurrentPage();
      return;
    }

    if (activeStroke && !wasStylusEraser) {
      // Anclar el punto final exacto al levantar la punta (salvo si ya se enderezó con Hold-to-Snap)
      if (!wasSnapped) {
        const endPt = getPt(e);
        if (lastPt && Math.hypot(endPt.x - lastPt.x, endPt.y - lastPt.y) >= 0.8) {
          const relT = studyTool === "smarttext" ? Math.max(0, Math.round(performance.now() - smartBatchStartTime)) : 0;
          activeStroke.points.push({ x: endPt.x, y: endPt.y, p: Math.max(0.18, lastPressure * 0.82), tilt: lastTilt, t: relT });
        }
      }
      const completed = activeStroke;
      activeStroke = null;

      // Si el contacto táctil se ensanchó como palma en modo Auto-Palma, descartarlo sin manchar
      if (finishedPointerType === "touch" && writingInputMode === "auto" && isPalmLikeTouchEvent(e)) {
        redrawSingleFolioCanvas(pageOffset);
        lastPt = null;
        resetToolRailInactivityTimer();
        return;
      }

      if (tryApplyPenGesture(completed, pageOffset)) {
        if (smartInkTimer) {
          clearTimeout(smartInkTimer);
          smartInkTimer = null;
        }
        smartBatchId = null;
        redrawSingleFolioCanvas(pageOffset);
        lastPt = null;
        resetToolRailInactivityTimer();
        return;
      }

      const key = getStudyPageKey(pageOffset);
      pushStudyUndoSnapshot(pageOffset);
      if (!completed.id) {
        completed.id = `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      }
      const strokeRect = getActivePdfContentRect(pageOffset);
      if (strokeRect.w > 20 && strokeRect.h > 20) {
        completed.refX = strokeRect.x;
        completed.refY = strokeRect.y;
        completed.refW = strokeRect.w;
        completed.refH = strokeRect.h;
      }
      const liveMeta = window.CadenzaLiveSession?.getActiveMetaForScore?.(activeScore?.id);
      if (liveMeta) {
        completed.liveSessionId = liveMeta.sessionId;
        completed.liveAuthor = "me";
      }
      if (!studyPageStrokes[key]) studyPageStrokes[key] = [];
      studyPageStrokes[key].push(completed);

      let pathLen = 0;
      for (let i = 1; i < completed.points.length; i++) {
        pathLen += Math.hypot(
          completed.points[i].x - completed.points[i - 1].x,
          completed.points[i].y - completed.points[i - 1].y
        );
      }
      if (finishedPointerType === "touch") {
        lastCommittedTouchStrokeMeta = {
          key,
          pageOffset,
          strokeId: completed.id,
          committedAt: performance.now(),
          pathLen,
          pointCount: completed.points.length,
          liveActive: Boolean(liveMeta),
          targetPage: Math.max(1, (pageNum || 1) + (pageOffset || 0))
        };
      } else {
        lastCommittedTouchStrokeMeta = null;
      }

      if (liveMeta) {
        const targetPage = Math.max(1, (pageNum || 1) + (pageOffset || 0));
        window.CadenzaLiveSession.emitStrokeAdd(targetPage, completed);
      }

      const dpr = getDrawingCanvasDpr();
      const cache = ensureCommittedLayer(canvas.width, canvas.height, pageOffset);
      const cCtx = cache.getContext("2d");
      cCtx.save();
      cCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderStrokeToCtx(cCtx, completed);
      cCtx.restore();

      const ctx = canvas.getContext("2d");
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(cache, 0, 0);
      ctx.restore();
    }

    lastPt = null;
    resetToolRailInactivityTimer();

    if (studyTool === "smarttext") {
      scheduleSmartInkBox();
    }
    saveStudyAnnotationsForCurrentPage();
  };

  const cancel = (e) => {
    if (e.pointerType === "pen") {
      registerPenActivity(e);
    }
    if (activePointerId !== null && e.pointerId !== activePointerId) return;
    cancelActiveStroke();
  };

  const penHover = (e) => {
    if (e.pointerType === "pen") {
      registerPenActivity(e);
    }
    if (e.type === "pointerleave" && eraserHoverVisible && !drawing) {
      eraserHoverVisible = false;
      redrawSingleFolioCanvas(pageOffset);
    }
  };

  canvas.addEventListener("pointerenter", penHover);
  canvas.addEventListener("pointerleave", penHover);
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", cancel);
}

function initStudyInteraction() {
  const canvasLeft = document.getElementById("performerCanvas");
  const canvasRight = document.getElementById("performerCanvasRight");
  const wrapLeft = document.getElementById("performerWrap");
  const wrapRight = document.getElementById("performerWrapRight");
  const stage = document.getElementById("performerStage");
  bindFolioCanvasDrawing(canvasLeft, 0);
  bindFolioCanvasDrawing(canvasRight, 1);

  // Respaldo táctil para Sellos Especializados sobre el contenedor del folio (garantiza estampado inmediato al primer toque)
  [
    { wrap: wrapLeft, offset: 0 },
    { wrap: wrapRight, offset: 1 }
  ].forEach(({ wrap, offset }) => {
    if (!wrap) return;
    wrap.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "pen") registerPenActivity(e);
      if (!isWritingAllowed() || isMultiTouchPinching) return;
      if (shouldRejectTouchForWriting(e)) return;
      if (e.target.closest(".mold-item, button")) return;
      if (e.target.id === "performerCanvas" || e.target.id === "performerCanvasRight") return;
      if (studyTool === "stamp" || selectedStamp) {
        e.preventDefault();
        e.stopPropagation();
        activeAnnotationOffset = offset;
        const pt = getDocPtFromClient(e.clientX, e.clientY, offset);
        pushStudyUndoSnapshot(offset);
        addMoldBadge(pt.x, pt.y, selectedStamp || "mf", inkColor, offset, { isStamp: true });
        saveStudyAnnotationsForCurrentPage();
      }
    });
  });

  // Gestos táctiles en Modo Estudio (cuando la pluma/sellos no están abiertos) y en Modo Concierto:
  // Deslizamiento horizontal para cambio de página manual:
  //   - Deslizamiento hacia la izquierda (dx < 0) -> página anterior (turnPage(-1))
  //   - Deslizamiento hacia la derecha (dx > 0) -> siguiente página (turnPage(1))
  if (stage) {
    let swipeStartX = 0;
    let swipeStartY = 0;
    let swipePointerId = null;

    stage.addEventListener("pointerdown", (e) => {
      if (isWritingAllowed() || isMultiTouchPinching) {
        swipePointerId = null;
        return;
      }
      if (e.target.closest("button, .floating-bottom-bar, .concert-exit-overlay, .concert-audio-satellite, .mold-item, .perf-utility-popover, .concepts-popover")) {
        swipePointerId = null;
        return;
      }
      swipePointerId = e.pointerId;
      swipeStartX = e.clientX;
      swipeStartY = e.clientY;
    });

    stage.addEventListener("pointerup", (e) => {
      if (swipePointerId === null || e.pointerId !== swipePointerId) return;
      swipePointerId = null;
      if (isWritingAllowed() || isMultiTouchPinching || zoomScale > 1.05) return;

      const dx = e.clientX - swipeStartX;
      const dy = e.clientY - swipeStartY;

      // En Modo Concierto: deslizar desde la base hacia arriba revela el HUD
      if (performanceMode === "concert" && swipeStartY >= window.innerHeight - 90 && dy < -32 && Math.abs(dy) > Math.abs(dx)) {
        document.body.classList.remove("concert-immersion");
        scheduleConcertAutoHide();
        return;
      }

      // Deslizamiento horizontal: Izquierda (dx < 0) -> Siguiente página (+1) | Derecha (dx > 0) -> Página anterior (-1)
      if (Math.abs(dx) > 42 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        lastPageSwipeTimestamp = performance.now();
        turnPage(dx < 0 ? 1 : -1);
      }
    });

    stage.addEventListener("pointercancel", () => {
      swipePointerId = null;
    });
  }
}

function addMoldBadge(x, y, text, color, pageOffset = activeAnnotationOffset, opts = {}) {
  const key = getStudyPageKey(pageOffset);
  if (!studyPageMoldItems[key]) studyPageMoldItems[key] = [];
  const chosenFont = typeof getSelectedSmartTextFont === "function" ? getSelectedSmartTextFont() : null;
  const stampFont = opts.isStamp ? getEditorialStampFontOverride(text) : null;
  const badgeRect = getActivePdfContentRect(pageOffset);
  const item = {
    id: `m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    x,
    y,
    refX: badgeRect.x,
    refY: badgeRect.y,
    refW: badgeRect.w,
    refH: badgeRect.h,
    text,
    color: color || inkColor,
    fontSize: opts.isStamp ? (STAMP_SIZE_MAP[stampSizeKey] || 18) : 17.5,
    isStamp: Boolean(opts.isStamp),
    fontFamily: opts.fontFamily || (stampFont ? stampFont.fontFamily : (chosenFont ? chosenFont.fontFamily : "'EB Garamond', Georgia, serif")),
    fontStyle: opts.fontStyle || (stampFont ? stampFont.fontStyle : (chosenFont ? chosenFont.fontStyle : "normal")),
    fontWeight: opts.fontWeight || (stampFont ? stampFont.fontWeight : (chosenFont ? chosenFont.fontWeight : "600")),
    letterSpacing: opts.letterSpacing || (stampFont ? stampFont.letterSpacing : (chosenFont ? chosenFont.letterSpacing : "0.01em"))
  };
  if (opts.isStamp) {
    recordRecentStamp(text);
  }
  const liveMeta = window.CadenzaLiveSession?.getActiveMetaForScore?.(activeScore?.id);
  if (liveMeta) {
    item.liveSessionId = liveMeta.sessionId;
    item.liveAuthor = "me";
  }
  studyPageMoldItems[key].push(item);
  renderMoldLayer();
  if (liveMeta) {
    const targetPage = Math.max(1, (pageNum || 1) + (pageOffset || 0));
    window.CadenzaLiveSession.emitMoldAdd(targetPage, item);
  }
}

function confirmClearStudyLayer() {
  const liveActive = Boolean(
    window.CadenzaLiveSession &&
      window.CadenzaLiveSession.isActiveForScore?.(activeScore?.id)
  );
  pushStudyUndoSnapshot();
  if (liveActive) {
    // En Anotaciones en vivo: "Limpiar página" limpia solo tus marcas para proteger las del compañero
    const key = getStudyPageKey();
    const targetPage = Math.max(1, (pageNum || 1) + (activeAnnotationOffset || 0));
    const prevStrokes = Array.isArray(studyPageStrokes[key]) ? studyPageStrokes[key] : [];
    const prevMolds = Array.isArray(studyPageMoldItems[key]) ? studyPageMoldItems[key] : [];
    const removedStrokes = prevStrokes.filter((s) => s && s.liveAuthor !== "partner");
    const removedMolds = prevMolds.filter((m) => m && m.liveAuthor !== "partner");
    studyPageStrokes[key] = prevStrokes.filter((s) => s && s.liveAuthor === "partner");
    studyPageMoldItems[key] = prevMolds.filter((m) => m && m.liveAuthor === "partner");
    dismissSmartInkBox();
    redrawStudyCanvas();
    renderMoldLayer();
    saveStudyAnnotationsForCurrentPage();
    removedStrokes.forEach((s) => s.id && window.CadenzaLiveSession.emitStrokeRemove?.(targetPage, s.id));
    removedMolds.forEach((m) => m.id && window.CadenzaLiveSession.emitMoldRemove?.(targetPage, m.id));
    showCadenzaToast("Tus anotaciones de esta página limpiadas", {
      actionLabel: "Deshacer",
      onAction: () => {
        undoStudyAction();
        showCadenzaToast("Tus anotaciones restauradas", { duration: 2400 });
      }
    });
    return;
  }
  clearStudyLayer();
  saveStudyAnnotationsForCurrentPage();
  showCadenzaToast("Anotaciones de esta página limpiadas", {
    actionLabel: "Deshacer",
    onAction: () => {
      undoStudyAction();
      showCadenzaToast("Anotaciones restauradas", { duration: 2400 });
    }
  });
}

function clearStudyLayer() {
  const key = getStudyPageKey();
  studyPageStrokes[key] = [];
  studyPageMoldItems[key] = [];
  dismissSmartInkBox();
  redrawStudyCanvas();
  renderMoldLayer();
}

// ==========================================================================
// 3. CONTROLES DE ESCENARIO, LAYOUT (1/2 PÁGS), PORTADA PDF Y UTILIDADES DE ENSAYO
// ==========================================================================
let audioTimer = null;
let followedSys = 0;
let layoutIdx = 0;
let halfPagePhase = 0;
let concertAutoHideTimer = null;
let pageToastTimer = null;
const layouts = ["1 Pág", "2 Págs"];

const PDF_COVER_PREFS_STORAGE_KEY = "cadenza_pdf_cover_prefs_v1";
let pdfCoverPrefsByScore = {};

function loadPdfCoverPrefsFromStorage() {
  try {
    const raw = localStorage.getItem(PDF_COVER_PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        pdfCoverPrefsByScore = parsed;
      }
    }
  } catch (_) {}
}

function savePdfCoverPrefsToStorage() {
  try {
    localStorage.setItem(PDF_COVER_PREFS_STORAGE_KEY, JSON.stringify(pdfCoverPrefsByScore));
  } catch (_) {}
}

function getActiveScoreCoverPref() {
  const sid = activeScore ? String(activeScore.id) : "default";
  if (!pdfCoverPrefsByScore[sid]) {
    pdfCoverPrefsByScore[sid] = { showCover: true, coverAlone: false };
  }
  return pdfCoverPrefsByScore[sid];
}

function isScoreCoverShown() {
  return getActiveScoreCoverPref().showCover !== false;
}

function isScoreCoverAlone() {
  return Boolean(getActiveScoreCoverPref().coverAlone);
}

async function setScoreCoverVisibility(showCover) {
  const pref = getActiveScoreCoverPref();
  pref.showCover = Boolean(showCover);
  pref.coverAlone = false;
  savePdfCoverPrefsToStorage();
  const total = activeScore?.pageCount || 1;
  if (!pref.showCover && pageNum === 1 && total > 1) {
    pageNum = 2;
  } else if (pref.showCover && pageNum === 2) {
    pageNum = 1;
  }
  renderLayoutOptionsPopover();
  document.getElementById("layoutOptionsPopover")?.classList.add("hidden");
  await renderActiveScorePage();
}

async function setScoreCoverPairing(coverAlone) {
  const pref = getActiveScoreCoverPref();
  pref.coverAlone = Boolean(coverAlone);
  savePdfCoverPrefsToStorage();
  renderLayoutOptionsPopover();
  await renderActiveScorePage();
}

async function setPageLayoutMode(targetIdx) {
  const nextIdx = targetIdx === 1 ? 1 : 0;
  if (layoutIdx !== nextIdx) {
    saveStudyAnnotationsForCurrentPage();
    if (typeof dismissSmartInkBox === "function") dismissSmartInkBox();
    if (typeof resetFolioZoom === "function") resetFolioZoom();
    activeAnnotationOffset = 0;
    layoutIdx = nextIdx;
    halfPagePhase = 0;
    syncHalfPageVisual();
    updateLayoutButtonIcon();
    await renderActiveScorePage();
  }
  renderLayoutOptionsPopover();
}

function toggleLayoutOptionsPopover(e) {
  if (e) e.stopPropagation();
  const pop = document.getElementById("layoutOptionsPopover");
  if (!pop) return;
  const willOpen = pop.classList.contains("hidden");
  document.getElementById("bookmarksPopover")?.classList.add("hidden");
  document.getElementById("metronomePopover")?.classList.add("hidden");
  if (typeof closeTunerPopoverAndStop === "function") closeTunerPopoverAndStop();
  else document.getElementById("tunerPopover")?.classList.add("hidden");
  closePerformerListenPopover();
  if (willOpen) {
    renderLayoutOptionsPopover();
    pop.classList.remove("hidden");
  } else {
    pop.classList.add("hidden");
  }
}

function renderLayoutOptionsPopover() {
  const pop = document.getElementById("layoutOptionsPopover");
  if (!pop) return;
  const showCover = isScoreCoverShown();

  pop.innerHTML = `
    <button type="button" class="bm-pop-item layout-cover-opt ${showCover ? "active" : ""}" onclick="setScoreCoverVisibility(true)">
      <span>Con portada</span>
    </button>
    <button type="button" class="bm-pop-item layout-cover-opt ${!showCover ? "active" : ""}" onclick="setScoreCoverVisibility(false)">
      <span>Sin portada</span>
    </button>
  `;
}

function triggerPageTurnFlash(dir) {
  const el = document.getElementById(dir < 0 ? "pageTurnFlashLeft" : "pageTurnFlashRight");
  if (!el) return;
  el.classList.add("active");
  setTimeout(() => el.classList.remove("active"), 180);
}

function triggerFolioTurnAnimation(dir) {
  const cls = dir < 0 ? "folio-turning-prev" : "folio-turning-next";
  [document.getElementById("performerSheet"), document.getElementById("performerSheetRight")].forEach((sheet) => {
    if (!sheet || sheet.classList.contains("hidden")) return;
    sheet.classList.remove("folio-turning-prev", "folio-turning-next");
    void sheet.offsetWidth;
    sheet.classList.add(cls);
    setTimeout(() => sheet.classList.remove(cls), 230);
  });
}

function showConcertPageToast() {
  if (performanceMode !== "concert") return;
  const toast = document.getElementById("performerPageToast");
  if (!toast) return;
  const total = activeScore?.pageCount || 10;
  toast.textContent = `${pageNum} / ${total}`;
  toast.classList.remove("hidden");
  if (pageToastTimer) clearTimeout(pageToastTimer);
  pageToastTimer = setTimeout(() => toast.classList.add("hidden"), 1200);
}

function syncHalfPageVisual() {
  const wrap = document.getElementById("performerWrap");
  if (!wrap) return;
  wrap.classList.remove("half-page-bottom");
}

async function turnPage(dir, opts = {}) {
  if (!activeScore) return false;
  const total = activeScore.pageCount || 10;
  const coverShown = isScoreCoverShown();
  const coverAlone = isScoreCoverAlone();
  const minPage = !coverShown && total > 1 ? 2 : 1;

  const isTwoPages = layouts[layoutIdx] === "2 Págs";
  let nextPageNum = pageNum;
  if (isTwoPages && coverShown && coverAlone) {
    if (dir > 0) {
      nextPageNum = pageNum === 1 ? Math.min(total, 2) : Math.min(total, pageNum + 2);
    } else {
      nextPageNum = pageNum <= 2 ? 1 : Math.max(1, pageNum - 2);
    }
  } else {
    const step = isTwoPages ? 2 : 1;
    nextPageNum = Math.max(minPage, Math.min(total, pageNum + dir * step));
  }

  // En límite de obra dentro de Modo Concierto: si el pedal tiene activado el salto de repertorio, avanzar/retroceder de obra
  if (nextPageNum === pageNum) {
    if (opts && opts.fromPedal && typeof pedalConfig !== "undefined" && pedalConfig.setlistAutoNext && performanceMode === "concert") {
      const prog = typeof getActiveProgram === "function" ? getActiveProgram() : null;
      if (prog && Array.isArray(prog.scoreIds) && prog.scoreIds.length > 1) {
        const curIdx = prog.scoreIds.indexOf(activeScore.id);
        const idx = curIdx >= 0 ? curIdx : activeProgramScoreIndex;
        const targetIdx = idx + (dir > 0 ? 1 : -1);
        if (targetIdx >= 0 && targetIdx < prog.scoreIds.length) {
          activeProgramScoreIndex = idx;
          await stepProgramPiece(dir > 0 ? 1 : -1);
          return true;
        }
      }
    }
    return false;
  }

  saveStudyAnnotationsForCurrentPage();
  if (typeof dismissSmartInkBox === "function") dismissSmartInkBox();
  resetFolioZoom();
  activeAnnotationOffset = 0;
  triggerPageTurnFlash(dir);
  triggerFolioTurnAnimation(dir);

  halfPagePhase = 0;
  syncHalfPageVisual();
  pageNum = nextPageNum;

  await renderActiveScorePage();
  showConcertPageToast();
  return true;
}

function updateLayoutButtonIcon() {
  const iconEl = document.getElementById("performerLayoutIcon");
  const btnEl = document.getElementById("btnPerformerLayout");
  const lbl = document.getElementById("pageModeLabel");
  const mode = layouts[layoutIdx] || "1 Pág";
  const isTwoPages = mode === "2 Págs";
  if (lbl) lbl.textContent = mode;

  const titles = {
    "1 Pág": "Vista: 1 Página",
    "2 Págs": "Vista: 2 Páginas"
  };

  if (iconEl) iconEl.classList.toggle("is-two-pages", isTwoPages);
  const concertIconEl = document.getElementById("concertLayoutIcon");
  if (concertIconEl) concertIconEl.classList.toggle("is-two-pages", isTwoPages);
  if (btnEl) {
    btnEl.title = titles[mode] || "Cambiar vista de página";
    btnEl.setAttribute("aria-label", btnEl.title);
  }
}

let lastDetectedIsLandscape = window.innerWidth > window.innerHeight;

async function cyclePageLayout() {
  saveStudyAnnotationsForCurrentPage();
  if (typeof dismissSmartInkBox === "function") dismissSmartInkBox();
  if (typeof resetFolioZoom === "function") resetFolioZoom();
  activeAnnotationOffset = 0;
  layoutIdx = (layoutIdx + 1) % layouts.length;
  halfPagePhase = 0;
  syncHalfPageVisual();
  updateLayoutButtonIcon();
  renderLayoutOptionsPopover();
  await renderActiveScorePage();
}

function autoAdaptLayoutForTabletOrientation(forceFromOrientationChange = false) {
  const isLandscape = window.innerWidth > window.innerHeight;
  const orientationChanged = isLandscape !== lastDetectedIsLandscape;
  lastDetectedIsLandscape = isLandscape;

  if (!forceFromOrientationChange && !orientationChanged) return false;

  const desiredIdx = isLandscape ? 1 : 0; // 1 = '2 Págs' en horizontal, 0 = '1 Pág' en vertical
  if (layoutIdx !== desiredIdx) {
    layoutIdx = desiredIdx;
    halfPagePhase = 0;
    syncHalfPageVisual();
    updateLayoutButtonIcon();
    renderLayoutOptionsPopover();
    return true;
  }
  return false;
}

function scheduleConcertAutoHide() {
  if (concertAutoHideTimer) clearTimeout(concertAutoHideTimer);
  if (performanceMode !== "concert") return;
  concertAutoHideTimer = setTimeout(() => {
    if (performanceMode === "concert") {
      document.body.classList.add("concert-immersion");
    }
  }, 3500);
}

let lastPageSwipeTimestamp = 0;

function setStudyImmersion(active) {
  const enable = Boolean(active) && performanceMode === "study" && !isWritingAllowed();
  document.body.classList.toggle("study-immersion", enable);
  if (enable) {
    toggleBachGptChat(false);
    document.getElementById("brushPopover")?.classList.add("hidden");
    document.getElementById("stampPopover")?.classList.add("hidden");
    document.getElementById("metronomePopover")?.classList.add("hidden");
    closePerformerListenPopover();
    document.getElementById("bookmarksPopover")?.classList.add("hidden");
    document.getElementById("layoutOptionsPopover")?.classList.add("hidden");
    if (typeof closeTunerPopoverAndStop === "function") closeTunerPopoverAndStop();
  }
}

function hasOpenPerformerOverlay() {
  const ids = [
    "metronomePopover",
    "tunerPopover",
    "performerListenPopover",
    "bookmarksPopover",
    "layoutOptionsPopover",
    "brushPopover",
    "stampPopover",
    "settingsDrawer",
    "bachGptWindow"
  ];
  return ids.some((id) => {
    if (id === "performerListenPopover" && typeof refYtActive !== "undefined" && refYtActive) {
      return false;
    }
    const el = document.getElementById(id);
    return el && !el.classList.contains("hidden");
  });
}

function handlePerformerStageTap(e) {
  if (isWritingAllowed()) return;
  if (typeof zoomScale === "number" && zoomScale > 1.05) return;
  if (performance.now() - lastPageSwipeTimestamp < 320) return;
  if (e.target.closest("button, .floating-bottom-bar, .concert-exit-overlay, .concert-audio-satellite, .mold-item")) {
    if (performanceMode === "concert") scheduleConcertAutoHide();
    return;
  }

  // En modo Lectura (Estudio sin pluma/sellos abiertos) o Concierto: Lateral izquierdo (<= 32%) retrocede, Lateral derecho (>= 65%) avanza
  const xRatio = (e.clientX || 0) / Math.max(1, window.innerWidth);
  if (xRatio <= 0.32) {
    turnPage(-1);
    return;
  }
  if (xRatio >= 0.65) {
    turnPage(1);
    return;
  }

  // En Modo Estudio: 1 toque en el tercio central despeja/restaura la pantalla (estilo forScore / Apple Books)
  if (performanceMode === "study") {
    if (!document.body.classList.contains("study-immersion") && hasOpenPerformerOverlay()) {
      return;
    }
    const willHide = !document.body.classList.contains("study-immersion");
    setStudyImmersion(willHide);
    return;
  }

  if (performanceMode !== "concert") return;

  const willShow = document.body.classList.contains("concert-immersion");
  document.body.classList.toggle("concert-immersion", !willShow);
  if (willShow) {
    scheduleConcertAutoHide();
  } else if (concertAutoHideTimer) {
    clearTimeout(concertAutoHideTimer);
    concertAutoHideTimer = null;
  }
}

let acousticMicTriggerEnabled = true;
let acousticTriggerSensitivity = "med"; // 'low' | 'med' | 'high'
let acousticTriggerStream = null;
let acousticTriggerRaf = null;
let isWaitingForFirstNote = false;

function toggleAcousticMicTriggerPref(enabled) {
  acousticMicTriggerEnabled = Boolean(enabled);
}

function setAcousticTriggerSensitivity(level, btn) {
  acousticTriggerSensitivity = level || "med";
  document.querySelectorAll("#acousticSensGroup .metro-pill-btn").forEach((b) => {
    b.classList.toggle("active", b === btn);
  });
}

function stopAcousticMicTriggerWait() {
  isWaitingForFirstNote = false;
  if (acousticTriggerRaf) {
    cancelAnimationFrame(acousticTriggerRaf);
    acousticTriggerRaf = null;
  }
  if (acousticTriggerStream) {
    acousticTriggerStream.getTracks().forEach((t) => t.stop());
    acousticTriggerStream = null;
  }
  const pill = document.getElementById("acousticMicStatusPill");
  if (pill) {
    pill.textContent = "Listo";
    pill.classList.remove("is-waiting", "is-triggered");
  }
}

function startActiveScoreFollowLoop() {
  const btn = document.getElementById("btnAudioFollow");
  const lbl = document.getElementById("audioFollowLabel");
  const svgEl = document.getElementById("performerSvg");
  const pill = document.getElementById("acousticMicStatusPill");

  if (btn) btn.classList.add("listening");
  if (pill) {
    pill.textContent = "En seguimiento";
    pill.classList.remove("is-waiting");
    pill.classList.add("is-triggered");
  }

  followedSys = 0;
  if (lbl) lbl.textContent = "Compás 1";
  if (!activeScore.isRealPdf && svgEl) {
    svgEl.innerHTML = buildPortraitScoreSvg(followedSys);
  }

  // Avance calculado según el BPM real de la obra (3 compases de 4/4 por sistema)
  const effectiveBpm = Math.max(40, Math.min(220, metroBpm || 76));
  const msPerSystem = Math.round((60000 / effectiveBpm) * (metroBeatsPerBar || 4) * 2.5);

  if (audioTimer) clearInterval(audioTimer);
  audioTimer = setInterval(() => {
    followedSys = (followedSys + 1) % 6;
    if (lbl) lbl.textContent = `Compás ${followedSys * 3 + 1}`;
    if (!activeScore.isRealPdf && svgEl) {
      svgEl.innerHTML = buildPortraitScoreSvg(followedSys);
    }
    if (followedSys === 5) {
      setTimeout(() => {
        if (audioTimer) turnPage(1);
      }, 900);
    }
  }, msPerSystem);
}

function stopActiveListeningIfRunning() {
  if (!audioTimer && !isWaitingForFirstNote) return;
  if (audioTimer) {
    clearInterval(audioTimer);
    audioTimer = null;
  }
  stopAcousticMicTriggerWait();
  const btn = document.getElementById("btnAudioFollow");
  const lbl = document.getElementById("audioFollowLabel");
  const svgEl = document.getElementById("performerSvg");
  if (btn) btn.classList.remove("listening");
  if (lbl) lbl.textContent = "Escucha";
  if (activeScore && !activeScore.isRealPdf && svgEl) {
    svgEl.innerHTML = buildPortraitScoreSvg(-1);
  }
}

async function toggleAudioFollow() {
  const btn = document.getElementById("btnAudioFollow");
  const lbl = document.getElementById("audioFollowLabel");
  const svgEl = document.getElementById("performerSvg");
  const pill = document.getElementById("acousticMicStatusPill");

  if (audioTimer || isWaitingForFirstNote) {
    if (audioTimer) {
      clearInterval(audioTimer);
      audioTimer = null;
    }
    stopAcousticMicTriggerWait();
    if (btn) btn.classList.remove("listening");
    if (lbl) lbl.textContent = "Escucha";
    if (!activeScore.isRealPdf && svgEl) {
      svgEl.innerHTML = buildPortraitScoreSvg(-1);
    }
    return;
  }

  // Si está activo el Disparo Acústico por Micrófono (Fase D - H2), esperar en silencio la 1ª nota real
  if (acousticMicTriggerEnabled && navigator.mediaDevices?.getUserMedia) {
    try {
      acousticTriggerStream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      const ctx = getPerformerAudioCtx();
      const source = ctx.createMediaStreamSource(acousticTriggerStream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const buf = new Float32Array(analyser.fftSize);

      isWaitingForFirstNote = true;
      if (btn) btn.classList.add("listening");
      if (lbl) lbl.textContent = "Esperando 1ª nota...";
      if (pill) {
        pill.textContent = "Escuchando entrada...";
        pill.classList.add("is-waiting");
      }

      const thresholds = { low: 0.045, med: 0.022, high: 0.01 };
      const rmsTarget = thresholds[acousticTriggerSensitivity] || 0.022;

      const checkAcousticOnset = () => {
        if (!isWaitingForFirstNote) return;
        analyser.getFloatTimeDomainData(buf);
        let sumSq = 0;
        for (let i = 0; i < buf.length; i++) {
          sumSq += buf[i] * buf[i];
        }
        const rms = Math.sqrt(sumSq / buf.length);
        if (rms >= rmsTarget) {
          stopAcousticMicTriggerWait();
          startActiveScoreFollowLoop();
          const ctxBtn = document.getElementById("btnStudyAudioFollowToggle");
          if (ctxBtn) {
            ctxBtn.textContent = "Detener Seguimiento";
            ctxBtn.classList.add("active");
          }
          return;
        }
        acousticTriggerRaf = requestAnimationFrame(checkAcousticOnset);
      };

      acousticTriggerRaf = requestAnimationFrame(checkAcousticOnset);
      return;
    } catch (_) {
      // Si el usuario deniega el micrófono, iniciar bucle por tempo directamente
    }
  }

  startActiveScoreFollowLoop();
}

// ==========================================================================
// AUDIO DE ESTUDIO: ARCHIVO LOCAL (WEB AUDIO API TEMPO + AFINACIÓN + BUCLE A-B)
// Y ENLACE EXTERNO SEGURO (YOUTUBE / SPOTIFY IFRAME)
// ==========================================================================
let refAudioElement = null;
let refAudioObjectUrl = null;
let refAudioLoopA = null;
let refAudioLoopB = null;
let refAudioSpeed = 1.0;
let refAudioPitchSemitones = 0;
let refSynthTimer = null;
let refSynthPositionSec = 0;
let refExternalAudioActive = false;
let refWebAudioNodes = null;
const REF_SYNTH_DURATION_SEC = 32;

function syncListenChipActiveState() {
  const chip = document.getElementById("listenLiveChip");
  const pop = document.getElementById("performerListenPopover");
  if (!chip) return;
  const localPlaying = Boolean((refAudioElement && refAudioElement.src && !refAudioElement.paused) || refSynthTimer);
  const popOpen = Boolean(pop && !pop.classList.contains("hidden"));
  chip.classList.toggle("active", localPlaying || refExternalAudioActive || popOpen);
}

function createWebAudioDualDelayPitchShifter(ctx) {
  const input = ctx.createGain();
  const output = ctx.createGain();
  const dryGain = ctx.createGain();
  const wetGain = ctx.createGain();
  dryGain.gain.value = 1;
  wetGain.gain.value = 0;

  // Shifter granular dual-delay (Jungle topology) 100% nativo en Web Audio API
  const windowSec = 0.085;
  const delay1 = ctx.createDelay(0.5);
  const delay2 = ctx.createDelay(0.5);
  const modGain1 = ctx.createGain();
  const modGain2 = ctx.createGain();
  const fadeGain1 = ctx.createGain();
  const fadeGain2 = ctx.createGain();

  const sr = ctx.sampleRate || 44100;
  const len = Math.max(256, Math.floor(sr * windowSec));
  const sawBuf1 = ctx.createBuffer(1, len, sr);
  const sawBuf2 = ctx.createBuffer(1, len, sr);
  const winBuf1 = ctx.createBuffer(1, len, sr);
  const winBuf2 = ctx.createBuffer(1, len, sr);
  const s1 = sawBuf1.getChannelData(0);
  const s2 = sawBuf2.getChannelData(0);
  const w1 = winBuf1.getChannelData(0);
  const w2 = winBuf2.getChannelData(0);

  for (let i = 0; i < len; i++) {
    const p1 = i / len;
    const p2 = (p1 + 0.5) % 1;
    s1[i] = 1 - p1;
    s2[i] = 1 - p2;
    w1[i] = Math.sin(Math.PI * p1);
    w2[i] = Math.sin(Math.PI * p2);
  }

  const saw1 = ctx.createBufferSource();
  const saw2 = ctx.createBufferSource();
  const win1 = ctx.createBufferSource();
  const win2 = ctx.createBufferSource();
  saw1.buffer = sawBuf1;
  saw2.buffer = sawBuf2;
  win1.buffer = winBuf1;
  win2.buffer = winBuf2;
  saw1.loop = saw2.loop = win1.loop = win2.loop = true;

  fadeGain1.gain.value = 0;
  fadeGain2.gain.value = 0;
  modGain1.gain.value = 0;
  modGain2.gain.value = 0;

  saw1.connect(modGain1);
  saw2.connect(modGain2);
  modGain1.connect(delay1.delayTime);
  modGain2.connect(delay2.delayTime);
  win1.connect(fadeGain1.gain);
  win2.connect(fadeGain2.gain);

  input.connect(dryGain);
  dryGain.connect(output);

  input.connect(delay1);
  input.connect(delay2);
  delay1.connect(fadeGain1);
  delay2.connect(fadeGain2);
  fadeGain1.connect(wetGain);
  fadeGain2.connect(wetGain);
  wetGain.connect(output);

  saw1.start();
  saw2.start();
  win1.start();
  win2.start();

  const setSemitones = (semitones) => {
    const st = Number(semitones) || 0;
    if (Math.abs(st) < 0.01) {
      dryGain.gain.setTargetAtTime(1, ctx.currentTime, 0.015);
      wetGain.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
      return;
    }
    const pitchRatio = Math.pow(2, st / 12);
    // d(delay)/dt = 1 - pitchRatio; con rampa descendente s(t) = 1 - t/W => pendiente = -modGain / W
    // Para obtener pitchRatio > 1 necesitamos d(delay)/dt < 0 => rampa decreciente con signo positivo
    const slope = pitchRatio - 1;
    const rate = Math.max(0.08, Math.abs(slope));
    saw1.playbackRate.setValueAtTime(rate, ctx.currentTime);
    saw2.playbackRate.setValueAtTime(rate, ctx.currentTime);
    win1.playbackRate.setValueAtTime(rate, ctx.currentTime);
    win2.playbackRate.setValueAtTime(rate, ctx.currentTime);

    if (slope >= 0) {
      delay1.delayTime.setValueAtTime(0.004, ctx.currentTime);
      delay2.delayTime.setValueAtTime(0.004, ctx.currentTime);
      modGain1.gain.setValueAtTime(windowSec, ctx.currentTime);
      modGain2.gain.setValueAtTime(windowSec, ctx.currentTime);
    } else {
      delay1.delayTime.setValueAtTime(windowSec + 0.004, ctx.currentTime);
      delay2.delayTime.setValueAtTime(windowSec + 0.004, ctx.currentTime);
      modGain1.gain.setValueAtTime(-windowSec, ctx.currentTime);
      modGain2.gain.setValueAtTime(-windowSec, ctx.currentTime);
    }
    dryGain.gain.setTargetAtTime(0, ctx.currentTime, 0.015);
    wetGain.gain.setTargetAtTime(1, ctx.currentTime, 0.015);
  };

  return { input, output, setSemitones };
}

function ensureReferenceWebAudioRouting() {
  if (!refAudioElement || refWebAudioNodes) return;
  try {
    const ctx = getPerformerAudioCtx();
    if (!ctx) return;
    const mediaSource = ctx.createMediaElementSource(refAudioElement);
    const shifter = createWebAudioDualDelayPitchShifter(ctx);
    mediaSource.connect(shifter.input);
    shifter.output.connect(ctx.destination);
    shifter.setSemitones(refAudioPitchSemitones);
    refWebAudioNodes = { mediaSource, shifter };
  } catch (err) {
    console.warn("Web Audio routing fallback:", err);
  }
}

function formatAudioSeconds(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

const STUDY_AUDIO_PREFS_KEY = "cadenza_study_audio_prefs_v1";
const STUDY_AUDIO_COMPACT_KEY = "cadenza_study_audio_compact_v1";
let refAudioVolume = 1.0;
let refAudioCompactMode = false;
let refAudioHasSource = false;
let refAudioSavedExternalUrl = "";
let refYtActive = false;
let refYtPlayer = null;
let refYtPlayerReady = false;
let refYtPollTimer = null;
let ytIframeApiPromise = null;

function ensureYouTubeIframeApi() {
  if (window.YT && typeof window.YT.Player === "function") {
    return Promise.resolve(window.YT);
  }
  if (ytIframeApiPromise) return ytIframeApiPromise;
  ytIframeApiPromise = new Promise((resolve) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prevReady === "function") {
        try { prevReady(); } catch (_) {}
      }
      resolve(window.YT);
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    tag.async = true;
    document.head.appendChild(tag);
  });
  return ytIframeApiPromise;
}

function stopYouTubePollTimer() {
  if (refYtPollTimer) {
    clearInterval(refYtPollTimer);
    refYtPollTimer = null;
  }
}

function startYouTubePollTimer() {
  stopYouTubePollTimer();
  refYtPollTimer = setInterval(() => {
    if (!refYtActive || !refYtPlayer || !refYtPlayerReady) return;
    try {
      const cur = Number(refYtPlayer.getCurrentTime?.() || 0);
      const dur = Number(refYtPlayer.getDuration?.() || 0);
      if (refAudioLoopB !== null && cur >= refAudioLoopB) {
        refYtPlayer.seekTo(refAudioLoopA !== null ? refAudioLoopA : 0, true);
      }
      updateReferenceAudioTimeUI(cur, dur);
    } catch (_) {}
  }, 200);
}

function destroyYouTubeStudyPlayer() {
  stopYouTubePollTimer();
  refYtActive = false;
  refYtPlayerReady = false;
  if (refYtPlayer) {
    try { refYtPlayer.destroy(); } catch (_) {}
    refYtPlayer = null;
  }
}

function pauseYouTubeIfHidden() {
  if (refYtActive && refYtPlayer && refYtPlayerReady) {
    try {
      refYtPlayer.pauseVideo();
      stopYouTubePollTimer();
      syncRefAudioPlayButtonsUI(false);
    } catch (_) {}
  }
}

function syncRefAudioPlayButtonsUI(isPlaying) {
  const btn = document.getElementById("btnRefAudioPlay");
  const simpleBtn = document.getElementById("btnRefAudioSimplePlay");
  const active = Boolean(isPlaying);
  if (btn) {
    btn.classList.toggle("is-playing", active);
    btn.setAttribute("aria-pressed", active ? "true" : "false");
  }
  if (simpleBtn) {
    simpleBtn.classList.toggle("is-playing", active);
    simpleBtn.setAttribute("aria-pressed", active ? "true" : "false");
  }
}

function syncRefAudioPanelsVisibility() {
  const emptyEl = document.getElementById("refAudioEmptyState");
  const localBox = document.getElementById("refAudioPlayerBox");
  const extWrap = document.getElementById("refExternalPlayerWrap");
  const pitchRow = document.getElementById("refAudioPitchRow");
  const ytNote = document.getElementById("refAudioYtPitchNote");
  const pop = document.getElementById("performerListenPopover");

  pop?.classList.toggle("has-yt-player", Boolean(refYtActive));
  if (pitchRow) pitchRow.classList.toggle("hidden", Boolean(refYtActive));
  if (ytNote) ytNote.classList.toggle("hidden", !refYtActive);

  if (refYtActive) {
    emptyEl?.classList.add("hidden");
    extWrap?.classList.remove("hidden");
    localBox?.classList.remove("hidden");
  } else if (refExternalAudioActive) {
    emptyEl?.classList.add("hidden");
    localBox?.classList.add("hidden");
    extWrap?.classList.remove("hidden");
  } else if (refAudioHasSource) {
    emptyEl?.classList.add("hidden");
    extWrap?.classList.add("hidden");
    localBox?.classList.remove("hidden");
  } else {
    extWrap?.classList.add("hidden");
    localBox?.classList.add("hidden");
    emptyEl?.classList.remove("hidden");
  }
}

function enableSynthReferenceMode() {
  refAudioHasSource = true;
  const fnLbl = document.getElementById("refAudioFilenameLabel");
  if (fnLbl) fnLbl.textContent = "Síntesis de referencia";
  syncRefAudioPanelsVisibility();
  updateReferenceAudioTimeUI(refSynthPositionSec || 0, REF_SYNTH_DURATION_SEC);
}

function saveStudyAudioPrefsForCurrentScore() {
  if (!activeScore || !activeScore.id) return;
  try {
    const raw = localStorage.getItem(STUDY_AUDIO_PREFS_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[activeScore.id] = {
      speed: refAudioSpeed,
      pitch: refAudioPitchSemitones,
      volume: Math.round(refAudioVolume * 100),
      externalUrl: refAudioSavedExternalUrl || ""
    };
    localStorage.setItem(STUDY_AUDIO_PREFS_KEY, JSON.stringify(map));
  } catch (_) {}
}

function loadStudyAudioPrefsForScore(scoreId) {
  if (!scoreId) return;
  try {
    const raw = localStorage.getItem(STUDY_AUDIO_PREFS_KEY);
    const map = raw ? JSON.parse(raw) : {};
    const pref = map[scoreId];
    if (!pref) {
      refAudioSavedExternalUrl = "";
      if (refExternalAudioActive) clearExternalStudyAudio({ skipSave: true });
      syncRefAudioPanelsVisibility();
      return;
    }
    if (typeof pref.speed === "number") {
      setReferenceAudioSpeed(pref.speed, null, { skipSave: true });
    }
    if (typeof pref.pitch === "number") {
      setReferenceAudioPitch(pref.pitch, null, { skipSave: true });
    }
    if (typeof pref.volume === "number") {
      setReferenceAudioVolume(pref.volume, { skipSave: true });
    }
    if (pref.externalUrl) {
      refAudioSavedExternalUrl = pref.externalUrl;
      const inp = document.getElementById("refExternalUrlInput");
      if (inp) inp.value = pref.externalUrl;
      loadExternalStudyAudioUrl({ skipSave: true });
    } else {
      refAudioSavedExternalUrl = "";
      if (refExternalAudioActive) clearExternalStudyAudio({ skipSave: true });
      syncRefAudioPanelsVisibility();
    }
  } catch (_) {}
}

function toggleRefAudioCompactMode(forceState) {
  const pop = document.getElementById("performerListenPopover");
  const btn = document.getElementById("btnRefAudioCompactToggle");
  refAudioCompactMode = typeof forceState === "boolean" ? forceState : !refAudioCompactMode;
  if (pop) pop.classList.toggle("is-compact-mode", refAudioCompactMode);
  if (btn) {
    btn.title = refAudioCompactMode ? "Abrir Vista Completa" : "Cambiar a Vista Simple";
    btn.innerHTML = refAudioCompactMode
      ? '<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>'
      : '<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  }
  try {
    localStorage.setItem(STUDY_AUDIO_COMPACT_KEY, refAudioCompactMode ? "1" : "0");
  } catch (_) {}
}

function setReferenceAudioVolume(pct, opts = {}) {
  const clamped = Math.max(0, Math.min(100, parseInt(pct, 10) || 0));
  refAudioVolume = clamped / 100;
  const lbl = document.getElementById("refAudioVolumeLabel");
  const rng = document.getElementById("refAudioVolumeRange");
  if (lbl) lbl.textContent = `${clamped}%`;
  if (rng && String(rng.value) !== String(clamped)) rng.value = String(clamped);
  if (refAudioElement) {
    refAudioElement.volume = refAudioVolume;
  }
  if (refYtActive && refYtPlayer && refYtPlayerReady) {
    try { refYtPlayer.setVolume(clamped); } catch (_) {}
  }
  if (!opts.skipSave) saveStudyAudioPrefsForCurrentScore();
}

function skipReferenceAudio(deltaSec) {
  if (refYtActive && refYtPlayer && refYtPlayerReady) {
    try {
      const dur = Number(refYtPlayer.getDuration?.() || 0);
      const cur = Number(refYtPlayer.getCurrentTime?.() || 0);
      const next = Math.max(0, Math.min(dur || 0, cur + deltaSec));
      refYtPlayer.seekTo(next, true);
      updateReferenceAudioTimeUI(next, dur);
    } catch (_) {}
    return;
  }
  const total = refAudioElement && refAudioElement.src && refAudioElement.duration
    ? refAudioElement.duration
    : REF_SYNTH_DURATION_SEC;
  const cur = getCurrentReferenceAudioTime();
  const next = Math.max(0, Math.min(total || 0, cur + deltaSec));
  if (refAudioElement && refAudioElement.src) {
    refAudioElement.currentTime = next;
    updateReferenceAudioTimeUI(next, total);
  } else {
    refSynthPositionSec = next;
    updateReferenceAudioTimeUI(next, total);
  }
}

function updateRefAudioLoopVisualUI() {
  const hl = document.getElementById("refAudioLoopHighlight");
  const info = document.getElementById("refAudioLoopInfo");
  let total = REF_SYNTH_DURATION_SEC;
  if (refYtActive && refYtPlayer && refYtPlayerReady) {
    try { total = Number(refYtPlayer.getDuration?.() || 0); } catch (_) { total = 0; }
  } else if (refAudioElement && refAudioElement.src && refAudioElement.duration) {
    total = refAudioElement.duration;
  }

  if (hl) {
    if (refAudioLoopA !== null && refAudioLoopB !== null && total > 0) {
      const leftPct = Math.max(0, Math.min(100, (refAudioLoopA / total) * 100));
      const rightPct = Math.max(leftPct, Math.min(100, (refAudioLoopB / total) * 100));
      hl.style.left = `${leftPct}%`;
      hl.style.width = `${Math.max(1.5, rightPct - leftPct)}%`;
      hl.classList.remove("hidden");
    } else {
      hl.classList.add("hidden");
    }
  }
  if (info) {
    if (refAudioLoopA !== null && refAudioLoopB !== null) {
      info.textContent = `Bucle A–B: ${formatAudioSeconds(refAudioLoopA)} – ${formatAudioSeconds(refAudioLoopB)}`;
      info.classList.remove("hidden");
    } else if (refAudioLoopA !== null) {
      info.textContent = `Inicio A: ${formatAudioSeconds(refAudioLoopA)} (marca B para repetir)`;
      info.classList.remove("hidden");
    } else {
      info.classList.add("hidden");
    }
  }
}

function updateReferenceAudioTimeUI(curSec, totalSec) {
  const lbl = document.getElementById("refAudioTimeLabel");
  const simpleTime = document.getElementById("refAudioSimpleTime");
  const rng = document.getElementById("refAudioSeekRange");
  if (lbl) lbl.textContent = `${formatAudioSeconds(curSec)} / ${formatAudioSeconds(totalSec)}`;
  if (simpleTime) simpleTime.textContent = formatAudioSeconds(curSec);
  if (rng && totalSec > 0) {
    rng.value = String(Math.min(100, (curSec / totalSec) * 100));
  }
}

function handleReferenceAudioUpload(fileList) {
  if (!fileList || fileList.length === 0) return;
  const file = fileList[0];
  clearExternalStudyAudio();
  stopReferenceAudioPlayback();

  if (refAudioObjectUrl) {
    try { URL.revokeObjectURL(refAudioObjectUrl); } catch (_) {}
  }
  refAudioObjectUrl = URL.createObjectURL(file);
  if (!refAudioElement) {
    refAudioElement = new Audio();
    refAudioElement.preservesPitch = true;
    refAudioElement.mozPreservesPitch = true;
    refAudioElement.webkitPreservesPitch = true;
    refAudioElement.addEventListener("timeupdate", () => {
      if (!refAudioElement) return;
      const cur = refAudioElement.currentTime || 0;
      const dur = refAudioElement.duration || 0;
      if (refAudioLoopB !== null && cur >= refAudioLoopB) {
        refAudioElement.currentTime = refAudioLoopA !== null ? refAudioLoopA : 0;
      }
      updateReferenceAudioTimeUI(refAudioElement.currentTime, dur);
    });
    refAudioElement.addEventListener("ended", () => {
      if (refAudioLoopA !== null) {
        refAudioElement.currentTime = refAudioLoopA;
        refAudioElement.play();
      } else {
        const btn = document.getElementById("btnRefAudioPlay");
        if (btn) btn.textContent = "▶ Reproducir";
        syncListenChipActiveState();
      }
    });
    refAudioElement.addEventListener("loadedmetadata", () => {
      updateReferenceAudioTimeUI(0, refAudioElement.duration || 0);
    });
  }

  refAudioElement.src = refAudioObjectUrl;
  refAudioElement.playbackRate = refAudioSpeed;
  refAudioElement.volume = refAudioVolume;
  refAudioHasSource = true;
  ensureReferenceWebAudioRouting();
  if (refWebAudioNodes?.shifter) {
    refWebAudioNodes.shifter.setSemitones(refAudioPitchSemitones);
  }
  clearReferenceAudioLoop();

  const fnLbl = document.getElementById("refAudioFilenameLabel");
  if (fnLbl) fnLbl.textContent = file.name;
  syncRefAudioPanelsVisibility();
  syncListenChipActiveState();
}

function stopReferenceAudioPlayback() {
  if (refYtActive && refYtPlayer && refYtPlayerReady) {
    try { refYtPlayer.pauseVideo(); } catch (_) {}
    stopYouTubePollTimer();
  }
  if (refAudioElement && !refAudioElement.paused) {
    refAudioElement.pause();
  }
  if (refSynthTimer) {
    clearInterval(refSynthTimer);
    refSynthTimer = null;
  }
  syncRefAudioPlayButtonsUI(false);
  syncListenChipActiveState();
}

function playSynthReferenceNote(noteIdx) {
  const ctx = getPerformerAudioCtx();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  // Motivo barroco de referencia (Adagio BWV 1034 en Mi menor) con desplazamiento de afinación
  const motifFreqs = [329.63, 392.0, 493.88, 659.25, 587.33, 493.88, 440.0, 392.0, 369.99, 493.88, 329.63, 246.94];
  const pitchFactor = Math.pow(2, (refAudioPitchSemitones || 0) / 12);
  const freq = motifFreqs[noteIdx % motifFreqs.length] * pitchFactor;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "triangle";
  osc.frequency.setValueAtTime(freq, ctx.currentTime);
  gain.gain.setValueAtTime(0.001, ctx.currentTime);
  gain.gain.linearRampToValueAtTime(Math.max(0.001, 0.14 * refAudioVolume), ctx.currentTime + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0008, ctx.currentTime + 0.45);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start();
  osc.stop(ctx.currentTime + 0.48);
}

function toggleReferenceAudioPlay() {
  if (refYtActive && refYtPlayer && refYtPlayerReady) {
    try {
      const st = refYtPlayer.getPlayerState?.();
      if (st === 1) {
        refYtPlayer.pauseVideo();
        stopYouTubePollTimer();
        syncRefAudioPlayButtonsUI(false);
      } else {
        refYtPlayer.setPlaybackRate(refAudioSpeed);
        refYtPlayer.setVolume(Math.round(refAudioVolume * 100));
        refYtPlayer.playVideo();
        startYouTubePollTimer();
        syncRefAudioPlayButtonsUI(true);
      }
      syncListenChipActiveState();
    } catch (_) {}
    return;
  }

  const btn = document.getElementById("btnRefAudioPlay");
  const ctx = getPerformerAudioCtx();
  if (ctx && ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }

  if (refAudioElement && refAudioElement.src) {
    ensureReferenceWebAudioRouting();
    if (refAudioElement.paused) {
      refAudioElement.playbackRate = refAudioSpeed;
      if (refWebAudioNodes?.shifter) {
        refWebAudioNodes.shifter.setSemitones(refAudioPitchSemitones);
      }
      refAudioElement.play();
      syncRefAudioPlayButtonsUI(true);
    } else {
      refAudioElement.pause();
      syncRefAudioPlayButtonsUI(false);
    }
    syncListenChipActiveState();
    return;
  }

  // Modo síntesis de referencia integrada cuando no se ha cargado un archivo local
  if (refSynthTimer) {
    stopReferenceAudioPlayback();
    return;
  }

  let stepCount = Math.floor(refSynthPositionSec * 2);
  syncRefAudioPlayButtonsUI(true);
  playSynthReferenceNote(stepCount);

  refSynthTimer = setInterval(() => {
    refSynthPositionSec += 0.5 * refAudioSpeed;
    if (refAudioLoopB !== null && refSynthPositionSec >= refAudioLoopB) {
      refSynthPositionSec = refAudioLoopA !== null ? refAudioLoopA : 0;
    } else if (refSynthPositionSec >= REF_SYNTH_DURATION_SEC) {
      refSynthPositionSec = refAudioLoopA !== null ? refAudioLoopA : 0;
    }
    stepCount++;
    playSynthReferenceNote(stepCount);
    updateReferenceAudioTimeUI(refSynthPositionSec, REF_SYNTH_DURATION_SEC);
  }, Math.max(180, Math.round(500 / refAudioSpeed)));
  syncListenChipActiveState();
}

function seekReferenceAudio(pctVal) {
  const pct = Math.max(0, Math.min(100, parseFloat(pctVal) || 0)) / 100;
  if (refYtActive && refYtPlayer && refYtPlayerReady) {
    try {
      const dur = Number(refYtPlayer.getDuration?.() || 0);
      if (dur > 0) {
        const next = pct * dur;
        refYtPlayer.seekTo(next, true);
        updateReferenceAudioTimeUI(next, dur);
      }
    } catch (_) {}
    return;
  }
  if (refAudioElement && refAudioElement.src && refAudioElement.duration) {
    refAudioElement.currentTime = pct * refAudioElement.duration;
    updateReferenceAudioTimeUI(refAudioElement.currentTime, refAudioElement.duration);
  } else {
    refSynthPositionSec = pct * REF_SYNTH_DURATION_SEC;
    updateReferenceAudioTimeUI(refSynthPositionSec, REF_SYNTH_DURATION_SEC);
  }
}

function getCurrentReferenceAudioTime() {
  if (refYtActive && refYtPlayer && refYtPlayerReady) {
    try { return Number(refYtPlayer.getCurrentTime?.() || 0); } catch (_) { return 0; }
  }
  if (refAudioElement && refAudioElement.src) {
    return refAudioElement.currentTime || 0;
  }
  return refSynthPositionSec || 0;
}

function setReferenceAudioLoopPoint(point) {
  const cur = getCurrentReferenceAudioTime();
  const btnA = document.getElementById("btnRefLoopA");
  const btnB = document.getElementById("btnRefLoopB");

  if (point === "A") {
    refAudioLoopA = cur;
    if (refAudioLoopB !== null && refAudioLoopB <= refAudioLoopA) {
      refAudioLoopB = null;
      if (btnB) btnB.classList.remove("active");
    }
    if (btnA) btnA.classList.add("active");
  } else if (point === "B") {
    if (refAudioLoopA === null) {
      refAudioLoopA = Math.max(0, cur - 4);
      if (btnA) btnA.classList.add("active");
    }
    if (cur > refAudioLoopA + 0.5) {
      refAudioLoopB = cur;
      if (btnB) btnB.classList.add("active");
    }
  }
  updateRefAudioLoopVisualUI();
}

function clearReferenceAudioLoop() {
  refAudioLoopA = null;
  refAudioLoopB = null;
  const btnA = document.getElementById("btnRefLoopA");
  const btnB = document.getElementById("btnRefLoopB");
  if (btnA) btnA.classList.remove("active");
  if (btnB) btnB.classList.remove("active");
  updateRefAudioLoopVisualUI();
}

function setReferenceAudioSpeed(speed, btn, opts = {}) {
  refAudioSpeed = parseFloat(speed) || 1.0;
  document.querySelectorAll("#refAudioSpeedGroup .metro-pill-btn").forEach((b) => {
    const matches = btn ? b === btn : Math.abs(parseFloat(b.dataset.speed) - refAudioSpeed) < 0.01;
    b.classList.toggle("active", matches);
  });
  const simpleSpd = document.getElementById("refAudioSimpleSpeed");
  if (simpleSpd) simpleSpd.textContent = `${refAudioSpeed}×`;
  if (refAudioElement) {
    refAudioElement.playbackRate = refAudioSpeed;
  }
  if (refYtActive && refYtPlayer && refYtPlayerReady) {
    try { refYtPlayer.setPlaybackRate(refAudioSpeed); } catch (_) {}
  }
  if (refSynthTimer) {
    stopReferenceAudioPlayback();
    toggleReferenceAudioPlay();
  }
  if (!opts.skipSave) saveStudyAudioPrefsForCurrentScore();
}

function setReferenceAudioPitch(semitones, btn, opts = {}) {
  refAudioPitchSemitones = parseInt(semitones, 10) || 0;
  document.querySelectorAll("#refAudioPitchGroup .metro-pill-btn").forEach((b) => {
    const matches = btn ? b === btn : parseInt(b.dataset.pitch, 10) === refAudioPitchSemitones;
    b.classList.toggle("active", matches);
  });
  if (refAudioElement && refAudioElement.src) {
    ensureReferenceWebAudioRouting();
    if (refWebAudioNodes?.shifter) {
      refWebAudioNodes.shifter.setSemitones(refAudioPitchSemitones);
    }
  }
  if (!opts.skipSave) saveStudyAudioPrefsForCurrentScore();
}

function toggleExternalAudioUrlInput(e) {
  if (e) e.stopPropagation();
  const bar = document.getElementById("refExternalUrlBar");
  const btn = document.getElementById("btnToggleExternalAudioUrl");
  if (!bar) return;
  const willShow = bar.classList.contains("hidden");
  bar.classList.toggle("hidden", !willShow);
  btn?.classList.toggle("active", willShow);
  if (willShow) {
    setTimeout(() => document.getElementById("refExternalUrlInput")?.focus(), 40);
  }
}

function parseExternalStudyAudioUrl(rawUrl) {
  const str = (rawUrl || "").trim();
  if (!str) return null;

  // 1. Spotify URI (spotify:track:ID)
  const spUri = str.match(/^spotify:(track|album|playlist|episode):([a-zA-Z0-9]+)/i);
  if (spUri) {
    const kind = spUri[1].toLowerCase();
    const id = spUri[2];
    return {
      provider: "Spotify",
      embedUrl: `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&theme=0`,
      height: 80
    };
  }

  try {
    const u = new URL(str.startsWith("http") ? str : `https://${str}`);
    const host = u.hostname.toLowerCase();

    // 2. YouTube / YouTube Music / youtu.be
    if (host.includes("youtu.be")) {
      const vid = u.pathname.replace(/^\/+/, "").split("/")[0];
      if (vid && /^[a-zA-Z0-9_-]{6,15}$/.test(vid)) {
        return {
          provider: "YouTube",
          videoId: vid,
          embedUrl: `https://www.youtube-nocookie.com/embed/${vid}?playsinline=1&rel=0`,
          height: 168
        };
      }
    }
    if (host.includes("youtube.com")) {
      let vid = u.searchParams.get("v") || "";
      if (!vid) {
        const parts = u.pathname.split("/").filter(Boolean);
        if ((parts[0] === "embed" || parts[0] === "shorts" || parts[0] === "live") && parts[1]) {
          vid = parts[1];
        }
      }
      const listId = u.searchParams.get("list") || "";
      if (vid && /^[a-zA-Z0-9_-]{6,15}$/.test(vid)) {
        const listQuery = listId ? `&list=${encodeURIComponent(listId)}` : "";
        return {
          provider: "YouTube",
          videoId: vid,
          embedUrl: `https://www.youtube-nocookie.com/embed/${vid}?playsinline=1&rel=0${listQuery}`,
          height: 168
        };
      }
      if (listId) {
        return {
          provider: "YouTube",
          videoId: "",
          embedUrl: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(listId)}&playsinline=1&rel=0`,
          height: 168
        };
      }
    }

    // 3. Spotify Web URL (open.spotify.com/[intl-xx/]track|album|playlist|episode/ID)
    if (host.includes("spotify.com")) {
      const spMatch = u.pathname.match(/\/(track|album|playlist|episode)\/([a-zA-Z0-9]+)/i);
      if (spMatch) {
        const kind = spMatch[1].toLowerCase();
        const id = spMatch[2];
        return {
          provider: "Spotify",
          embedUrl: `https://open.spotify.com/embed/${kind}/${id}?utm_source=generator&theme=0`,
          height: 80
        };
      }
    }
  } catch (_) {}

  return null;
}

async function loadExternalStudyAudioUrl(opts = {}) {
  const inp = document.getElementById("refExternalUrlInput");
  const slot = document.getElementById("refExternalIframeSlot");
  const wrap = document.getElementById("refExternalPlayerWrap");
  const badge = document.getElementById("refExternalSourceBadge");
  const pop = document.getElementById("performerListenPopover");
  if (!inp || !slot || !wrap) return;

  const parsed = parseExternalStudyAudioUrl(inp.value);
  if (!parsed) {
    inp.classList.add("is-invalid");
    inp.placeholder = "Ingresa un enlace válido de YouTube o Spotify";
    setTimeout(() => inp.classList.remove("is-invalid"), 1400);
    return;
  }

  stopReferenceAudioPlayback();
  destroyYouTubeStudyPlayer();
  clearReferenceAudioLoop();
  refExternalAudioActive = true;
  refAudioSavedExternalUrl = inp.value.trim();

  if (badge) badge.textContent = `${parsed.provider} (Enlace externo)`;
  document.getElementById("refExternalUrlBar")?.classList.add("hidden");
  document.getElementById("btnToggleExternalAudioUrl")?.classList.remove("active");
  pop?.classList.add("has-external-embed");

  if (parsed.provider === "YouTube" && parsed.videoId) {
    refYtActive = true;
    const fnLbl = document.getElementById("refAudioFilenameLabel");
    if (fnLbl) fnLbl.textContent = "YouTube · Reproductor oficial";
    syncRefAudioPanelsVisibility();
    slot.innerHTML = `<div id="cadenzaYtPlayerMount" class="cadenza-yt-mount"></div>`;
    if (!opts.skipSave) saveStudyAudioPrefsForCurrentScore();
    syncListenChipActiveState();

    try {
      const YT = await ensureYouTubeIframeApi();
      if (!refYtActive || !document.getElementById("cadenzaYtPlayerMount")) return;
      refYtPlayer = new YT.Player("cadenzaYtPlayerMount", {
        videoId: parsed.videoId,
        width: "100%",
        height: "168",
        playerVars: {
          playsinline: 1,
          rel: 0,
          modestbranding: 1
        },
        events: {
          onReady: (ev) => {
            refYtPlayerReady = true;
            try {
              ev.target.setPlaybackRate(refAudioSpeed);
              ev.target.setVolume(Math.round(refAudioVolume * 100));
              const dur = Number(ev.target.getDuration?.() || 0);
              const title = ev.target.getVideoData?.()?.title;
              if (title && fnLbl) fnLbl.textContent = title;
              updateReferenceAudioTimeUI(0, dur);
            } catch (_) {}
          },
          onStateChange: (ev) => {
            if (ev.data === 1) {
              syncRefAudioPlayButtonsUI(true);
              startYouTubePollTimer();
            } else if (ev.data === 2 || ev.data === 0) {
              syncRefAudioPlayButtonsUI(false);
              stopYouTubePollTimer();
              if (ev.data === 0 && refAudioLoopA !== null) {
                try {
                  refYtPlayer.seekTo(refAudioLoopA, true);
                  refYtPlayer.playVideo();
                } catch (_) {}
              }
            }
            syncListenChipActiveState();
          }
        }
      });
    } catch (_) {
      slot.innerHTML = `<iframe src="${parsed.embedUrl}" height="${parsed.height}" frameborder="0" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy" title="Reproductor externo YouTube"></iframe>`;
    }
    return;
  }

  slot.innerHTML = `<iframe src="${parsed.embedUrl}" height="${parsed.height}" frameborder="0" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture" loading="lazy" title="Reproductor externo ${parsed.provider}"></iframe>`;
  syncRefAudioPanelsVisibility();
  if (!opts.skipSave) saveStudyAudioPrefsForCurrentScore();
  syncListenChipActiveState();
}

function clearExternalStudyAudio(opts = {}) {
  const slot = document.getElementById("refExternalIframeSlot");
  const pop = document.getElementById("performerListenPopover");
  destroyYouTubeStudyPlayer();
  refExternalAudioActive = false;
  refAudioSavedExternalUrl = "";
  if (slot) slot.innerHTML = "";
  pop?.classList.remove("has-external-embed", "has-yt-player");
  syncRefAudioPlayButtonsUI(false);
  syncRefAudioPanelsVisibility();
  if (!opts.skipSave) saveStudyAudioPrefsForCurrentScore();
  syncListenChipActiveState();
}

// ==========================================================================
// 5. PROGRAMAS DE CONCIERTO (SETLISTS) & QUICK-PEN EN ESCENARIO
// ==========================================================================
const PROGRAMS_STORAGE_KEY = "atrilProgramsV13";
let programsState = {
  activeId: null,
  list: []
};
let activeProgramScoreIndex = 0;

function loadProgramsState() {
  try {
    const raw = localStorage.getItem(PROGRAMS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.list)) {
        const validIds = new Set(scores.map((s) => Number(s.id)));
        parsed.list = parsed.list.map((p) => ({
          ...p,
          scoreIds: Array.isArray(p.scoreIds) ? p.scoreIds.filter((id) => validIds.has(Number(id))) : []
        }));
        programsState = parsed;
      }
    }
  } catch (_) {}
}

let setlistAutosaveFeedbackTimer = null;

function flashSetlistAutosaveFeedback(msg = "Guardado automáticamente") {
  const pill = document.getElementById("setlistAutosavePill");
  const lbl = document.getElementById("setlistAutosaveLabel");
  if (!pill) return;
  if (lbl) lbl.textContent = msg;
  pill.classList.add("is-flashing");
  if (setlistAutosaveFeedbackTimer) clearTimeout(setlistAutosaveFeedbackTimer);
  setlistAutosaveFeedbackTimer = setTimeout(() => {
    pill.classList.remove("is-flashing");
  }, 1800);
}

function saveProgramsState() {
  try {
    localStorage.setItem(PROGRAMS_STORAGE_KEY, JSON.stringify(programsState));
    flashSetlistAutosaveFeedback();
  } catch (_) {}
}

function getActiveProgram() {
  if (!Array.isArray(programsState.list) || programsState.list.length === 0) return null;
  return programsState.list.find((p) => p.id === programsState.activeId) || programsState.list[0] || null;
}

function toggleMobileProgramsDropdown(e, forceState) {
  if (e) e.stopPropagation();
  const listEl = document.getElementById("programsMasterList");
  const btn = document.getElementById("btnMobileProgListToggle");
  if (!listEl) return;
  const shouldOpen =
    typeof forceState === "boolean" ? forceState : !listEl.classList.contains("mobile-dropdown-open");
  listEl.classList.toggle("mobile-dropdown-open", shouldOpen);
  if (btn) {
    btn.classList.toggle("active", shouldOpen);
    btn.setAttribute("aria-expanded", shouldOpen ? "true" : "false");
  }
  if (shouldOpen) {
    document.getElementById("newProgInline")?.classList.add("hidden");
  }
}

function closeMobileProgramsDropdown() {
  toggleMobileProgramsDropdown(null, false);
}

function onProgSidebarSearchInput() {
  renderSetlistDrawer();
  if (window.innerWidth <= 760) {
    toggleMobileProgramsDropdown(null, true);
  }
}

function toggleSetlistDrawer(forceState) {
  if (forceState === true) openProgramsSlideView();
  else if (forceState === false) closeProgramsSlideView();
  else {
    const vp = document.getElementById("librarySlidesViewport");
    if (vp?.classList.contains("is-programs-active")) closeProgramsSlideView();
    else openProgramsSlideView();
  }
}

function toggleNewProgramInput(show) {
  const row = document.getElementById("newProgInline");
  const inp = document.getElementById("newProgNameInput");
  if (!row) return;
  if (show) closeMobileProgramsDropdown();
  row.classList.toggle("hidden", !show);
  if (show && inp) {
    inp.value = "";
    setTimeout(() => inp.focus(), 40);
  }
}

function confirmNewProgram() {
  const inp = document.getElementById("newProgNameInput");
  const name = inp ? inp.value.trim() : "";
  if (!name) return;
  const newProg = {
    id: `prog-${Date.now()}`,
    name,
    scoreIds: [],
    pinned: false,
    updatedAt: Date.now()
  };
  programsState.list.push(newProg);
  programsState.activeId = newProg.id;
  saveProgramsState();
  refreshProgramRecentSnapshot();
  toggleNewProgramInput(false);
  renderSetlistDrawer();
}

async function renameActiveProgramPrompt() {
  const prog = getActiveProgram();
  if (!prog) return;
  const next = await openCadenzaPrompt({
    title: "Renombrar programa",
    message: "Escribe el nuevo nombre para este programa:",
    defaultValue: prog.name,
    placeholder: "Nombre del programa",
    confirmLabel: "Guardar"
  });
  if (!next || !next.trim()) return;
  prog.name = next.trim();
  prog.updatedAt = Date.now();
  saveProgramsState();
  renderSetlistDrawer();
  showCadenzaToast(`Programa renombrado a "${prog.name}"`, { duration: 2600 });
}

function deleteActiveProgramPrompt() {
  const prog = getActiveProgram();
  if (!prog) return;
  const removedIndex = programsState.list.findIndex((p) => p.id === prog.id);
  const removedCopy = JSON.parse(JSON.stringify(prog));
  const prevActiveId = programsState.activeId;
  const prevScoreIdx = activeProgramScoreIndex;

  programsState.list = programsState.list.filter((p) => p.id !== prog.id);
  programsState.activeId = programsState.list[0] ? programsState.list[0].id : null;
  activeProgramScoreIndex = 0;
  saveProgramsState();
  refreshProgramRecentSnapshot();
  renderSetlistDrawer();

  showCadenzaToast(`Programa "${removedCopy.name}" eliminado`, {
    actionLabel: "Deshacer",
    onAction: () => {
      const insertAt = removedIndex >= 0 && removedIndex <= programsState.list.length ? removedIndex : programsState.list.length;
      programsState.list.splice(insertAt, 0, removedCopy);
      programsState.activeId = prevActiveId || removedCopy.id;
      activeProgramScoreIndex = prevScoreIdx || 0;
      saveProgramsState();
      refreshProgramRecentSnapshot();
      renderSetlistDrawer();
      showCadenzaToast(`Programa "${removedCopy.name}" restaurado`, { duration: 2400 });
    }
  });
}

function quickAddSelectedScoreToProgram() {
  const sel = document.getElementById("quickAddScoreSelect");
  if (!sel || !sel.value) return;
  addScoreToActiveProgram(Number(sel.value));
}

function switchActiveProgram(progId) {
  programsState.activeId = progId;
  activeProgramScoreIndex = 0;
  const p = programsState.list.find((item) => item.id === progId);
  if (p) p.updatedAt = Date.now();
  saveProgramsState();
  closeMobileProgramsDropdown();
  renderSetlistDrawer();
}

function addScoreToActiveProgram(scoreId) {
  const prog = getActiveProgram();
  if (!prog) return;
  const numId = Number(scoreId);
  if (!prog.scoreIds.includes(numId)) {
    prog.scoreIds.push(numId);
    prog.updatedAt = Date.now();
    saveProgramsState();
    renderSetlistDrawer();
  }
  toggleSetlistDrawer(true);
}

function moveProgramItem(idx, dir) {
  const prog = getActiveProgram();
  if (!prog) return;
  const target = idx + dir;
  if (target < 0 || target >= prog.scoreIds.length) return;
  const tmp = prog.scoreIds[idx];
  prog.scoreIds[idx] = prog.scoreIds[target];
  prog.scoreIds[target] = tmp;
  saveProgramsState();
  renderSetlistDrawer();
}

function removeProgramItem(idx) {
  const prog = getActiveProgram();
  if (!prog) return;
  prog.scoreIds.splice(idx, 1);
  saveProgramsState();
  renderSetlistDrawer();
}

function filterProgramAddSuggestions() {
  const input = document.getElementById("progScoreSearchInput");
  const box = document.getElementById("progScoreSuggestions");
  if (!input || !box) return;

  const q = (input.value || "").trim().toLowerCase();
  const prog = getActiveProgram();
  const existingIds = new Set(prog ? prog.scoreIds : []);

  const matches = scores.filter((s) => {
    const t = (s.clean || s.title || "").toLowerCase();
    const c = (s.composer || "").toLowerCase();
    return !q || t.includes(q) || c.includes(q);
  });

  if (matches.length === 0) {
    box.innerHTML = `<div class="prog-sug-empty">Sin coincidencias en tu biblioteca</div>`;
    box.classList.remove("hidden");
    return;
  }

  box.innerHTML = matches
    .map((s) => {
      const already = existingIds.has(s.id);
      return `
        <button class="prog-sug-item ${already ? "is-added" : ""}" onclick="selectProgramAddSuggestion(${s.id})">
          <div class="prog-sug-text">
            <strong>${s.clean || s.title}</strong>
            <small>${(s.composer || "").split("(")[0].trim()}</small>
          </div>
          <span class="prog-sug-badge">${already ? "En programa" : "＋"}</span>
        </button>
      `;
    })
    .join("");
  box.classList.remove("hidden");
}

function selectProgramAddSuggestion(scoreId) {
  addScoreToActiveProgram(scoreId);
  const input = document.getElementById("progScoreSearchInput");
  const box = document.getElementById("progScoreSuggestions");
  if (input) input.value = "";
  if (box) box.classList.add("hidden");
}

let progSidebarFilter = "all";
let progSidebarSort = "recent";
let progRecentOrderSnapshot = [];

function refreshProgramRecentSnapshot() {
  progRecentOrderSnapshot = [...programsState.list]
    .sort((a, b) => {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      return (b.updatedAt || 0) - (a.updatedAt || 0);
    })
    .map((p) => p.id);
}

function setProgramSidebarFilter(filterKey) {
  progSidebarFilter = filterKey;
  document.querySelectorAll(".prog-filter-btn[data-pfilter]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.pfilter === filterKey);
  });
  refreshProgramRecentSnapshot();
  renderSetlistDrawer();
}

function toggleProgramSidebarSort() {
  progSidebarSort = progSidebarSort === "recent" ? "az" : "recent";
  const lbl = document.getElementById("progSortLabel");
  if (lbl) lbl.textContent = progSidebarSort === "recent" ? "Recientes" : "A–Z";
  if (progSidebarSort === "recent") refreshProgramRecentSnapshot();
  renderSetlistDrawer();
}

function togglePinProgram(e, progId) {
  if (e) e.stopPropagation();
  const prog = programsState.list.find((p) => p.id === progId);
  if (!prog) return;
  prog.pinned = !prog.pinned;
  saveProgramsState();
  refreshProgramRecentSnapshot();
  renderSetlistDrawer();
}

function renderSetlistDrawer() {
  const sel = document.getElementById("activeProgramSelect");
  const masterListEl = document.getElementById("programsMasterList");
  const mobilePillsEl = document.getElementById("mobileProgramsPillCarousel");
  const detailTitleEl = document.getElementById("progDetailTitle");
  const itemsEl = document.getElementById("setlistItems");
  const sumEl = document.getElementById("setlistSummary");
  const launchBtn = document.getElementById("btnLaunchProgram");
  const startConcertBtn = document.getElementById("btnStartProgramConcert");
  const quickSel = document.getElementById("quickAddScoreSelect");
  if (!sel || !itemsEl) return;

  sel.innerHTML = programsState.list
    .map((p) => `<option value="${p.id}" ${p.id === programsState.activeId ? "selected" : ""}>${p.name}</option>`)
    .join("");

  if (mobilePillsEl) {
    const plusSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;
    mobilePillsEl.innerHTML =
      programsState.list
        .map((p) => {
          const isActive = p.id === programsState.activeId;
          return `<button type="button" class="mobile-prog-pill ${isActive ? "active" : ""}" role="tab" aria-selected="${isActive}" onclick="switchActiveProgram('${p.id}')">${p.name}</button>`;
        })
        .join("") +
      `<button type="button" class="mobile-prog-pill mobile-prog-pill-new" onclick="toggleNewProgramInput(true)">${plusSvg}<span>Nuevo</span></button>`;

    const activeChip = mobilePillsEl.querySelector(".mobile-prog-pill.active");
    if (activeChip && document.body.classList.contains("programs-slide-open")) {
      requestAnimationFrame(() => {
        try {
          mobilePillsEl.scrollLeft = Math.max(
            0,
            activeChip.offsetLeft - mobilePillsEl.clientWidth / 2 + activeChip.clientWidth / 2
          );
        } catch (_) {}
      });
    }
  }

  if (masterListEl) {
    const qProg = (document.getElementById("progSidebarSearchInput")?.value || "").trim().toLowerCase();
    const starSvg = `<svg viewBox="0 0 24 24" class="v-ico"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;

    const filteredProgs = programsState.list
      .filter((p) => {
        if (progSidebarFilter === "pinned" && !p.pinned) return false;
        if (!qProg) return true;
        if ((p.name || "").toLowerCase().includes(qProg)) return true;
        return (p.scoreIds || []).some((sid) => {
          const sc = scores.find((item) => item.id === sid);
          if (!sc) return false;
          return (
            (sc.clean || sc.title || "").toLowerCase().includes(qProg) ||
            (sc.composer || "").toLowerCase().includes(qProg)
          );
        });
      })
      .sort((a, b) => {
        if (progSidebarSort === "az") {
          return (a.name || "").localeCompare(b.name || "", "es");
        }
        const idxA = progRecentOrderSnapshot.indexOf(a.id);
        const idxB = progRecentOrderSnapshot.indexOf(b.id);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
        if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
        return (b.updatedAt || 0) - (a.updatedAt || 0);
      });

    masterListEl.innerHTML = filteredProgs
      .map((p) => {
        const isActive = p.id === programsState.activeId;
        return `
          <div class="prog-master-item ${isActive ? "active" : ""}" onclick="switchActiveProgram('${p.id}')">
            <span class="prog-master-name">${p.name}</span>
            <div class="prog-master-right">
              <button class="prog-pin-btn no-box-btn ${p.pinned ? "is-pinned" : ""}" onclick="togglePinProgram(event, '${p.id}')" title="${p.pinned ? "Desfijar programa" : "Fijar programa"}" aria-label="Fijar programa">
                ${starSvg}
              </button>
            </div>
          </div>
        `;
      })
      .join("");
  }

  if (quickSel) {
    quickSel.innerHTML = scores
      .map((s) => `<option value="${s.id}">${s.clean || s.title}</option>`)
      .join("");
  }

  const prog = getActiveProgram();
  const hasProg = Boolean(prog);
  if (detailTitleEl) {
    detailTitleEl.textContent = prog ? prog.name : "Sin programas";
  }
  const addSearchRow = document.getElementById("progScoreSearchWrap");
  if (addSearchRow) addSearchRow.classList.toggle("hidden", !hasProg);
  const mobileAddBtn = document.getElementById("btnMobileOpenAddScoreSheet");
  if (mobileAddBtn) mobileAddBtn.classList.toggle("hidden", !hasProg);
  const detailActions = document.querySelector(".prog-detail-actions");
  if (detailActions) detailActions.classList.toggle("hidden", !hasProg);

  const validScores = (prog ? prog.scoreIds : [])
    .map((id) => scores.find((s) => s.id === id))
    .filter(Boolean);

  const totalProgramPages = validScores.reduce((acc, sc) => acc + (sc.pageCount || 10), 0);
  if (sumEl) {
    sumEl.textContent = hasProg
      ? `Obras (${validScores.length}) · ${totalProgramPages} págs. en total`
      : "Crea tu primer programa de concierto";
  }
  if (launchBtn) launchBtn.disabled = !hasProg;
  if (startConcertBtn) startConcertBtn.disabled = validScores.length === 0;

  const perfFooterLeft = document.getElementById("performerFooterLeft");
  if (perfFooterLeft && prog && performanceMode === "concert") {
    perfFooterLeft.textContent = `Programa: ${prog.name}`;
  }

  if (validScores.length === 0) {
    itemsEl.innerHTML = hasProg
      ? `
      <div class="setlist-empty-state">
        <span>No hay obras en este programa aún</span>
      </div>
    `
      : `
      <div class="setlist-empty-state">
        <span>Aún no tienes programas</span>
        <button type="button" class="empty-state-cta" onclick="toggleNewProgramInput(true)" style="margin-top:10px">＋ Crear primer programa</button>
      </div>
    `;
    return;
  }

  const gripSvg = `<svg viewBox="0 0 24 24" class="pq-drag-ico" fill="currentColor" stroke="none" aria-hidden="true"><circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/></svg>`;
  const peekSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>`;
  const dotsSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="none"><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/><circle cx="5" cy="12" r="1.5" fill="currentColor"/></svg>`;

  const notesMap = (prog && prog.notes) || {};

  itemsEl.innerHTML = validScores
    .map((s, idx) => {
      const pieceNote = (notesMap[String(s.id)] || "").trim();
      const noteHtml = pieceNote ? `<span class="sl-piece-note">${pieceNote}</span>` : "";
      return `
      <div class="setlist-item"
           data-sl-idx="${idx}"
           onpointerdown="onSlPointerDown(event, ${idx})">
        ${gripSvg}
        <span class="setlist-num">${idx + 1}</span>
        <div class="setlist-item-info" onclick="openScoreById(${s.id}, 'study')" title="Abrir partitura">
          <strong>${s.clean || s.title}</strong>
          <small>${[(s.composer || "").split("(")[0].trim(), s.period, s.group || s.ensemble].filter(Boolean).join(" · ")}</small>
          ${noteHtml}
        </div>
        <div class="setlist-item-controls" onclick="event.stopPropagation()">
          <button type="button" class="sl-item-peek-btn no-box-btn" onclick="openProgramQuickPeek(event, ${s.id})" title="Vista previa rápida" aria-label="Vista previa rápida">${peekSvg}</button>
          <button type="button" class="sl-item-more-btn no-box-btn" onclick="openSetlistItemContextMenu(event, ${idx}, ${s.id})" title="Opciones de pieza" aria-label="Opciones de pieza">${dotsSvg}</button>
        </div>
      </div>
    `;
    })
    .join("");
}

// ==========================================================================
// MÓVIL: BOTTOM SHEET PARA AGREGAR OBRAS + TABLET: MENÚ CONTEXTUAL Y QUICK PEEK
// ==========================================================================
function openMobileAddScoreSheet() {
  const sheet = document.getElementById("progAddScoreBottomSheet");
  const inp = document.getElementById("mobileProgSheetSearchInput");
  if (!sheet) return;
  if (inp) inp.value = "";
  renderMobileAddScoreSheetList();
  sheet.classList.remove("hidden");
  requestAnimationFrame(() => sheet.classList.add("is-open"));
}

function closeMobileAddScoreSheet() {
  const sheet = document.getElementById("progAddScoreBottomSheet");
  if (!sheet) return;
  sheet.classList.remove("is-open");
  sheet.classList.add("hidden");
}

function renderMobileAddScoreSheetList() {
  const listEl = document.getElementById("mobileProgSheetScoreList");
  const inp = document.getElementById("mobileProgSheetSearchInput");
  if (!listEl) return;
  const q = (inp?.value || "").trim().toLowerCase();
  const prog = getActiveProgram();
  const existingIds = new Set(prog ? prog.scoreIds : []);

  const matches = scores.filter((s) => {
    const t = (s.clean || s.title || "").toLowerCase();
    const c = (s.composer || "").toLowerCase();
    const p = (s.period || "").toLowerCase();
    const g = (s.group || s.ensemble || "").toLowerCase();
    return !q || t.includes(q) || c.includes(q) || p.includes(q) || g.includes(q);
  });

  if (matches.length === 0) {
    listEl.innerHTML = `<div class="prog-sug-empty">Sin coincidencias en tu biblioteca</div>`;
    return;
  }

  const checkSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`;
  const plusSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>`;

  listEl.innerHTML = matches
    .map((s) => {
      const added = existingIds.has(s.id);
      return `
        <button type="button" class="prog-sheet-score-row ${added ? "is-added" : ""}" onclick="toggleScoreInActiveProgramFromSheet(${s.id})">
          <div class="prog-sheet-score-meta">
            <strong>${s.clean || s.title}</strong>
            <small>${[(s.composer || "").split("(")[0].trim(), s.period, s.group || s.ensemble].filter(Boolean).join(" · ")}</small>
          </div>
          <span class="prog-sheet-row-badge">${added ? checkSvg : plusSvg}</span>
        </button>
      `;
    })
    .join("");
}

function toggleScoreInActiveProgramFromSheet(scoreId) {
  const prog = getActiveProgram();
  if (!prog) return;
  const numId = Number(scoreId);
  const idx = prog.scoreIds.indexOf(numId);
  if (idx === -1) {
    prog.scoreIds.push(numId);
  } else {
    prog.scoreIds.splice(idx, 1);
  }
  prog.updatedAt = Date.now();
  saveProgramsState();
  renderSetlistDrawer();
  renderMobileAddScoreSheetList();
}

function openSetlistItemContextMenu(e, idx, scoreId) {
  if (e) e.stopPropagation();
  const menu = document.getElementById("setlistItemContextMenu");
  const prog = getActiveProgram();
  if (!menu || !prog) return;
  const total = prog.scoreIds.length;

  const upSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>`;
  const downSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>`;
  const noteSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>`;
  const trashSvg = `<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>`;

  menu.innerHTML = `
    <button type="button" class="wa-menu-item" ${idx === 0 ? "disabled" : ""} onclick="closeSetlistItemContextMenu(); moveProgramItem(${idx}, -1)">
      ${upSvg}
      <span>Subir</span>
    </button>
    <button type="button" class="wa-menu-item" ${idx >= total - 1 ? "disabled" : ""} onclick="closeSetlistItemContextMenu(); moveProgramItem(${idx}, 1)">
      ${downSvg}
      <span>Bajar</span>
    </button>
    <button type="button" class="wa-menu-item" onclick="closeSetlistItemContextMenu(); openProgramPieceNoteModal(${idx}, ${scoreId})">
      ${noteSvg}
      <span>Nota rápida</span>
    </button>
    <button type="button" class="wa-menu-item wa-danger" onclick="closeSetlistItemContextMenu(); removeProgramItem(${idx})">
      ${trashSvg}
      <span>Quitar del programa</span>
    </button>
  `;

  menu.classList.remove("hidden");
  if (e && e.currentTarget) {
    const rect = e.currentTarget.getBoundingClientRect();
    const mw = 210;
    const mh = Math.max(176, menu.offsetHeight || 176);
    const left = Math.max(12, Math.min(window.innerWidth - mw - 12, rect.right - mw));
    let top = rect.bottom + 6;
    if (top + mh > window.innerHeight - 24) {
      top = Math.max(12, rect.top - mh - 6);
    }
    menu.style.width = `${mw}px`;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;
  }
}

function closeSetlistItemContextMenu() {
  const menu = document.getElementById("setlistItemContextMenu");
  if (menu) menu.classList.add("hidden");
}

let activeProgNoteScoreId = null;

function openProgramPieceNoteModal(idx, scoreId) {
  const prog = getActiveProgram();
  const s = scores.find((item) => item.id === Number(scoreId));
  const modal = document.getElementById("progPieceNoteModal");
  const inp = document.getElementById("progPieceNoteInput");
  const titleEl = document.getElementById("progNoteModalTitle");
  if (!prog || !modal || !inp) return;

  activeProgNoteScoreId = Number(scoreId);
  if (titleEl) {
    titleEl.textContent = s ? `Nota: ${s.clean || s.title}` : "Nota rápida";
  }
  inp.value = (prog.notes && prog.notes[String(activeProgNoteScoreId)]) || "";
  modal.classList.remove("hidden");
  setTimeout(() => {
    inp.focus();
    inp.select();
  }, 40);
}

function closeProgramPieceNoteModal() {
  const modal = document.getElementById("progPieceNoteModal");
  if (modal) modal.classList.add("hidden");
  activeProgNoteScoreId = null;
}

function saveProgramPieceNote() {
  const prog = getActiveProgram();
  const inp = document.getElementById("progPieceNoteInput");
  if (!prog || activeProgNoteScoreId == null || !inp) return;
  if (!prog.notes || typeof prog.notes !== "object") prog.notes = {};
  const val = inp.value.trim();
  if (val) {
    prog.notes[String(activeProgNoteScoreId)] = val;
  } else {
    delete prog.notes[String(activeProgNoteScoreId)];
  }
  prog.updatedAt = Date.now();
  saveProgramsState();
  closeProgramPieceNoteModal();
  renderSetlistDrawer();
}

async function openProgramQuickPeek(e, scoreId) {
  if (e) e.stopPropagation();
  const s = scores.find((item) => item.id === Number(scoreId));
  const modal = document.getElementById("progQuickPeekModal");
  const titleEl = document.getElementById("progPeekTitle");
  const subEl = document.getElementById("progPeekSub");
  const box = document.getElementById("progPeekPreviewBox");
  const openBtn = document.getElementById("progPeekOpenStudyBtn");
  if (!s || !modal || !box) return;

  if (titleEl) titleEl.textContent = s.clean || s.title;
  if (subEl) {
    subEl.textContent = [s.composer, s.period, s.group || s.ensemble, s.pages].filter(Boolean).join(" · ");
  }
  if (openBtn) {
    openBtn.onclick = () => {
      closeProgramQuickPeek();
      openScoreById(s.id, "study");
    };
  }

  let thumbUrl = s.thumbDataUrl || null;
  if (!thumbUrl && s.isRealPdf && typeof generatePdfThumbnailDataUrl === "function") {
    const bytes = s.pdfBytes || (await loadRealPdfBytesFromDb(s.id));
    if (bytes) {
      box.innerHTML = `<div class="prog-peek-loading">Renderizando primera página...</div>`;
      modal.classList.remove("hidden");
      try {
        const prev = await generatePdfThumbnailDataUrl(bytes);
        if (prev && prev.thumbUrl) {
          thumbUrl = prev.thumbUrl;
          s.thumbDataUrl = thumbUrl;
          saveRealPdfToDb(s).catch(() => {});
        }
      } catch (_) {}
    }
  }

  if (thumbUrl) {
    box.innerHTML = `<img src="${thumbUrl}" alt="${s.clean || s.title}" class="prog-peek-img" />`;
  } else {
    box.innerHTML = `
      <div class="prog-peek-folio-mock">
        <div class="folio-preview-head">
          <strong>${s.clean || s.title}</strong>
          <small>${s.composer || ""}</small>
        </div>
        <div class="mini-staves">
          <div class="mini-staff-bar"></div>
          <div class="mini-staff-bar"></div>
          <div class="mini-staff-bar"></div>
          <div class="mini-staff-bar"></div>
        </div>
        <div class="folio-preview-foot">
          <span>${s.tuning || ""}</span>
          <span>${s.pages || ""}</span>
        </div>
      </div>
    `;
  }
  modal.classList.remove("hidden");
}

function closeProgramQuickPeek() {
  const modal = document.getElementById("progQuickPeekModal");
  if (modal) modal.classList.add("hidden");
}

let slDragIndex = null;

function reorderSetlist(fromIdx, toIdx) {
  const prog = getActiveProgram();
  if (!prog || fromIdx === null || fromIdx === toIdx) return;
  if (fromIdx < 0 || toIdx < 0 || fromIdx >= prog.scoreIds.length || toIdx >= prog.scoreIds.length) return;
  const [moved] = prog.scoreIds.splice(fromIdx, 1);
  prog.scoreIds.splice(toIdx, 0, moved);
  saveProgramsState();
  renderSetlistDrawer();
}

function onSlDragStart(e, idx) {
  slDragIndex = idx;
  e.currentTarget.classList.add("dragging");
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
}

function onSlDragOver(e, idx) {
  e.preventDefault();
  if (slDragIndex !== null && slDragIndex !== idx) {
    e.currentTarget.classList.add("drag-over");
  }
}

function onSlDragLeave(e) {
  e.currentTarget.classList.remove("drag-over");
}

function onSlDrop(e, idx) {
  e.preventDefault();
  e.currentTarget.classList.remove("drag-over");
  reorderSetlist(slDragIndex, idx);
  slDragIndex = null;
}

function onSlDragEnd(e) {
  e.currentTarget.classList.remove("dragging");
  slDragIndex = null;
}

function startFloatingReorderDrag(e, { itemSelector, idxAttr, initialIdx, onReorder }) {
  if (e.target.closest("button")) return;
  const itemEl = e.currentTarget;
  const isHandle = Boolean(e.target.closest(".pq-drag-ico"));
  const startX = e.clientX;
  const startY = e.clientY;
  const rect = itemEl.getBoundingClientRect();
  const offsetX = startX - rect.left;
  const offsetY = startY - rect.top;

  let currentIdx = initialIdx;
  let dragStarted = false;
  let gestureCancelled = false;
  let ghost = null;

  const beginGhost = () => {
    if (dragStarted || gestureCancelled) return;
    dragStarted = true;
    // P0: Capturar snapshot de Undo solo cuando inicia realmente el arrastre (evita clonar PDF en taps/scroll)
    preDragSnapshot = capturePdfWorkshopSnapshot("Reordenar páginas");
    document.body.classList.add("is-reordering-drag");
    if (navigator.vibrate) {
      try { navigator.vibrate(12); } catch (_) {}
    }
    ghost = itemEl.cloneNode(true);
    ghost.classList.add("floating-drag-ghost");
    ghost.style.left = `${rect.left}px`;
    ghost.style.top = `${rect.top}px`;
    ghost.style.width = `${rect.width}px`;
    ghost.style.height = `${rect.height}px`;
    document.body.appendChild(ghost);
    itemEl.classList.add("dragging", "is-drag-slot");
  };

  // Si toca el icono ≡ inicia al arrastrar; si toca el cuerpo de la fila, requiere mantener presionado 280ms sin deslizar (para no chocar con el scroll)
  const holdTimer = isHandle ? null : setTimeout(beginGhost, 280);

  const onMove = (ev) => {
    if (gestureCancelled) return;
    const dist = Math.hypot(ev.clientX - startX, ev.clientY - startY);

    if (!dragStarted) {
      if (isHandle) {
        if (dist < 4) return;
        beginGhost();
      } else {
        // Si desliza antes de cumplir los 280ms, es gesto de scroll del menú: cancelar arrastre
        if (dist > 8) {
          gestureCancelled = true;
          clearTimeout(holdTimer);
          cleanup();
        }
        return;
      }
    }

    ev.preventDefault();
    if (ghost) {
      ghost.style.left = `${ev.clientX - offsetX}px`;
      ghost.style.top = `${ev.clientY - offsetY}px`;
    }
    const elUnder = document.elementFromPoint(ev.clientX, ev.clientY)?.closest(itemSelector);
    if (elUnder) {
      const targetIdx = Number(elUnder.dataset[idxAttr]);
      if (!Number.isNaN(targetIdx) && targetIdx !== currentIdx) {
        onReorder(currentIdx, targetIdx);
        currentIdx = targetIdx;
        document.querySelectorAll(`${itemSelector}[data-${idxAttr.replace(/[A-Z]/g, (m) => "-" + m.toLowerCase())}="${currentIdx}"]`)
          .forEach((el) => el.classList.add("dragging", "is-drag-slot"));
      }
    }
  };

  const cleanup = () => {
    clearTimeout(holdTimer);
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    window.removeEventListener("pointercancel", onUp);
    document.body.classList.remove("is-reordering-drag");
    if (ghost && ghost.parentNode) ghost.parentNode.removeChild(ghost);
    ghost = null;
    document.querySelectorAll(`${itemSelector}.dragging, ${itemSelector}.is-drag-slot`)
      .forEach((el) => el.classList.remove("dragging", "is-drag-slot"));
  };

  const onUp = () => {
    const wasDragging = dragStarted;
    cleanup();
    if (wasDragging) {
      const suppressClick = (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      };
      document.addEventListener("click", suppressClick, { capture: true, once: true });
      setTimeout(() => document.removeEventListener("click", suppressClick, true), 250);
    }
  };

  window.addEventListener("pointermove", onMove, { passive: false });
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onUp);
}

function onSlPointerDown(e, idx) {
  startFloatingReorderDrag(e, {
    itemSelector: ".setlist-item",
    idxAttr: "slIdx",
    initialIdx: idx,
    onReorder: (from, to) => reorderSetlist(from, to)
  });
}

function saveSetlistDrawerChanges() {
  saveProgramsState();
  renderSetlistDrawer();
  closeProgramsSlideView();
}

async function launchActiveProgramInConcert() {
  const prog = getActiveProgram();
  if (!prog || prog.scoreIds.length === 0) return;
  activeProgramScoreIndex = 0;
  await openScoreById(prog.scoreIds[0], "concert");
}

async function stepProgramPiece(dir) {
  const prog = getActiveProgram();
  if (!prog || prog.scoreIds.length === 0) return;
  activeProgramScoreIndex = Math.max(0, Math.min(prog.scoreIds.length - 1, activeProgramScoreIndex + dir));
  const nextId = prog.scoreIds[activeProgramScoreIndex];
  if (nextId) await openScoreById(nextId, "concert");
}

// ==========================================================================
// UTILIDADES DE ENSAYO: METRÓNOMO ESPECIALIZADO Y AFINADOR (WEB AUDIO API)
// ==========================================================================
let performerAudioCtx = null;
let metroBpm = 76;
let metroIsPlaying = false;
let metroLookaheadTimer = null;
let metroNextNoteTime = 0;
let metroCurrentBeat = 0;
let metroCurrentSub = 0;
let metroBarCount = 0;
let metroCountInRemainingBars = 0;

// Configuración musical del metrónomo
let metroMeter = "4/4";
let metroBeatsPerBar = 4;
// Niveles de acento por pulso: 3 = Fuerte (Downbeat), 2 = Medio, 1 = Débil, 0 = Silencio
let metroBeatAccents = [3, 1, 1, 1];
let metroSubdiv = 1; // 1 | 2 | 3 | 4 | 'dotted'
let metroSound = "wood"; // 'wood' | 'mech' | 'soft' | 'click' | 'silent'
let metroVolume = 1.0; // 0.0 a 1.0
let metroVisualHalo = false;

// Entrenador de estudio (Escalera progresiva / Compás mudo / Pre-cuenta)
let metroTrainerMode = "off"; // 'off' | 'ladder' | 'mute'
let metroTrainerBaseBpm = 76;
let metroLadderStep = 2;
let metroLadderBars = 4;
let metroLadderTarget = 108;
let metroMutePlayBars = 3;
let metroMuteSilentBars = 1;
let metroCountInBars = 0;

// Tap Tempo
let metroTapTimestamps = [];
let metroNoiseBuffer = null;

// Afinador
let tunerOsc = null;
let tunerHz = 440;

const METRO_STORAGE_KEY = "cadenza_metronome_score_presets_v1";
const REHEARSAL_PASSAGES_STORAGE_KEY = "cadenza_rehearsal_passages_v1";
const REHEARSAL_SESSIONS_STORAGE_KEY = "cadenza_rehearsal_sessions_v1";

let rehearsalPassagesByScore = {};
let rehearsalSessionElapsedSeconds = 0;
let rehearsalSessionInterval = null;
let rehearsalSessionStartBpm = 76;

function loadRehearsalPassagesState() {
  try {
    const raw = localStorage.getItem(REHEARSAL_PASSAGES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") rehearsalPassagesByScore = parsed;
    }
  } catch (_) {}
}

function saveRehearsalPassagesState() {
  try {
    localStorage.setItem(REHEARSAL_PASSAGES_STORAGE_KEY, JSON.stringify(rehearsalPassagesByScore));
  } catch (_) {}
}

function formatRehearsalTimer(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

let metroLadderGoalNotified = false;

function syncMetroTrainerLiveStatus(liveOpts = {}) {
  const banner = document.getElementById("metroTrainerLiveBanner");
  const textEl = document.getElementById("metroTrainerLiveText");
  const resetBtn = document.getElementById("btnMetroResetBase");
  const progTrack = document.getElementById("metroLadderProgressTrack");
  const progFill = document.getElementById("metroLadderProgressFill");
  const simpleBadge = document.getElementById("metroSimpleTrainerBadge");

  if (simpleBadge) {
    if (metroTrainerMode === "ladder") {
      simpleBadge.textContent = `+${metroLadderStep}/${metroLadderBars}c`;
      simpleBadge.classList.remove("hidden");
    } else if (metroTrainerMode === "mute") {
      simpleBadge.textContent = `${metroMutePlayBars}+${metroMuteSilentBars}m`;
      simpleBadge.classList.remove("hidden");
    } else {
      simpleBadge.classList.add("hidden");
    }
  }

  if (!banner || !textEl) return;

  if (liveOpts.isCountIn) {
    banner.classList.remove("hidden", "is-muted-state");
    banner.classList.add("is-countin-state");
    textEl.textContent = `Pre-cuenta · Compás ${liveOpts.countInBar || 1}`;
    if (resetBtn) resetBtn.classList.add("hidden");
    if (progTrack) progTrack.classList.add("hidden");
    return;
  }

  banner.classList.remove("is-countin-state");

  if (metroTrainerMode === "ladder") {
    const startVal = metroTrainerBaseBpm || metroBpm;
    const goal = metroLadderTarget || metroBpm;
    const span = Math.max(1, goal - startVal);
    const pct = goal <= startVal ? 100 : Math.max(0, Math.min(100, Math.round(((metroBpm - startVal) / span) * 100)));
    banner.classList.remove("hidden", "is-muted-state");
    textEl.textContent =
      metroBpm >= goal && goal > startVal
        ? `✓ Meta alcanzada · ${goal} BPM`
        : `Progresivo · ${startVal} → ${goal} BPM`;
    if (resetBtn) resetBtn.classList.toggle("hidden", metroBpm === startVal);
    if (progTrack) progTrack.classList.remove("hidden");
    if (progFill) progFill.style.width = `${pct}%`;
    return;
  }

  if (metroTrainerMode === "mute") {
    banner.classList.remove("hidden");
    if (resetBtn) resetBtn.classList.add("hidden");
    if (progTrack) progTrack.classList.add("hidden");
    if (metroIsPlaying) {
      const cycle = metroMutePlayBars + metroMuteSilentBars;
      const pos = metroBarCount % cycle;
      const isSilent = typeof liveOpts.isMutedByTrainer === "boolean" ? liveOpts.isMutedByTrainer : pos >= metroMutePlayBars;
      banner.classList.toggle("is-muted-state", isSilent);
      textEl.textContent = isSilent
        ? `En silencio · ${pos - metroMutePlayBars + 1}/${metroMuteSilentBars} (mantén el pulso)`
        : `Sonando · ${pos + 1}/${metroMutePlayBars}`;
    } else {
      banner.classList.remove("is-muted-state");
      textEl.textContent = `Compás Mudo · ${metroMutePlayBars} suena / ${metroMuteSilentBars} calla`;
    }
    return;
  }

  banner.classList.add("hidden");
  banner.classList.remove("is-muted-state");
}

function renderWorkPracticeSummary() {
  const el = document.getElementById("metroWorkPracticeSummary");
  if (!el || !activeScore) return;
  try {
    const raw = localStorage.getItem(REHEARSAL_SESSIONS_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayMs = todayStart.getTime();
    const relevant = list.filter((s) => Number(s.scoreId) === Number(activeScore.id));
    if (relevant.length === 0) {
      el.classList.add("hidden");
      return;
    }
    const todaySec = relevant
      .filter((s) => Number(s.timestamp || 0) >= todayMs)
      .reduce((acc, s) => acc + (Number(s.durationSec) || 0), 0);
    const maxBpm = relevant.reduce((mx, s) => Math.max(mx, Number(s.endBpm) || Number(s.startBpm) || 0), 0);
    const minStr = todaySec >= 60 ? `${Math.round(todaySec / 60)} min` : todaySec > 0 ? `${todaySec} s` : "";
    const parts = [];
    if (minStr) parts.push(`Esta obra hoy: ${minStr}`);
    else parts.push(`Sesiones en esta obra: ${relevant.length}`);
    if (maxBpm > 0) parts.push(`Máx. ${maxBpm} BPM`);
    el.textContent = parts.join(" · ");
    el.classList.remove("hidden");
  } catch (_) {
    el.classList.add("hidden");
  }
}

function syncRehearsalContextBanner() {
  syncMetroTrainerLiveStatus();
  renderRehearsalPassagesList();
  renderWorkPracticeSummary();
}

function renderRehearsalPassagesList() {
  const listEl = document.getElementById("rehearsalPassagesList");
  if (!listEl) return;
  const sId = activeScore ? String(activeScore.id) : "1";
  const items = rehearsalPassagesByScore[sId] || [];
  if (items.length === 0) {
    listEl.innerHTML = `<span class="rp-empty">Guarda un pasaje difícil para practicar su progresión de BPM.</span>`;
    return;
  }
  listEl.innerHTML = items
    .map(
      (p, idx) => {
        const titleTxt = p.label ? escapeHtmlSafe(p.label) : `Pág. ${p.page}`;
        const metaParts = [];
        if (p.label) metaParts.push(`Pág. ${p.page}`);
        if (p.meter) metaParts.push(p.meter);
        metaParts.push(`${p.startBpm} → ${p.targetBpm} BPM`);
        return `
      <div class="rp-item" onclick="loadRehearsalPassage(${idx})" title="Cargar pasaje (Pág. ${p.page}, ${p.meter || metroMeter}, ${p.currentBpm} BPM)">
        <div class="rp-item-main">
          <strong>${titleTxt}</strong>
          <span>${metaParts.join(" · ")}</span>
        </div>
        <button type="button" class="rp-del-btn" onclick="deleteRehearsalPassage(event, ${idx})" aria-label="Eliminar pasaje">✕</button>
      </div>
    `;
      }
    )
    .join("");
}

async function addRehearsalPassageForCurrentPage() {
  const sId = activeScore ? String(activeScore.id) : "1";
  const curPage = pageNum || 1;
  let label = "";
  if (typeof openCadenzaPrompt === "function") {
    const res = await openCadenzaPrompt({
      title: "Guardar pasaje de estudio",
      message: `Guarda Pág. ${curPage} (${metroMeter} · ${metroBpm} BPM) con un nombre opcional:`,
      defaultValue: `Pág. ${curPage}`,
      placeholder: "Ej. c. 14–20 o Arpegios",
      confirmLabel: "Guardar"
    });
    if (res === null) return;
    label = String(res || "").trim();
  }
  if (!rehearsalPassagesByScore[sId]) rehearsalPassagesByScore[sId] = [];
  const startBpm = metroTrainerBaseBpm || metroBpm;
  const targetBpm = metroTrainerMode === "ladder" ? metroLadderTarget : Math.min(240, metroBpm + 12);
  rehearsalPassagesByScore[sId].unshift({
    id: `rp-${Date.now()}`,
    label: label && label !== `Pág. ${curPage}` ? label : "",
    page: curPage,
    meter: metroMeter,
    subdiv: metroSubdiv,
    startBpm,
    currentBpm: metroBpm,
    targetBpm,
    updatedAt: Date.now()
  });
  saveRehearsalPassagesState();
  renderRehearsalPassagesList();
  if (typeof showCadenzaToast === "function") {
    showCadenzaToast(`Pasaje guardado (${label || `Pág. ${curPage}`})`, { duration: 2400 });
  }
}

async function loadRehearsalPassage(idx) {
  const sId = activeScore ? String(activeScore.id) : "1";
  const items = rehearsalPassagesByScore[sId] || [];
  const p = items[idx];
  if (!p) return;
  metroTrainerBaseBpm = p.startBpm || p.currentBpm || 76;
  metroLadderTarget = p.targetBpm || 108;
  const targetInp = document.getElementById("metroLadderTarget");
  if (targetInp) targetInp.value = String(metroLadderTarget);
  if (p.meter) setMetronomeMeter(p.meter);
  if (p.subdiv !== undefined) {
    metroSubdiv = p.subdiv;
    const subMap = { 1: "♩", 2: "♫", 3: "3", 4: "♬", dotted: "♩.♪" };
    document.querySelectorAll("#metroSubdivGroup .metro-pill-btn").forEach((b) => {
      b.classList.toggle("active", b.textContent.trim() === subMap[metroSubdiv]);
    });
  }
  setMetronomeBpm(p.currentBpm || p.startBpm || 76);
  if (p.page && p.page !== pageNum) {
    await jumpToPage(p.page);
  }
  syncRehearsalContextBanner();
}

function deleteRehearsalPassage(e, idx) {
  if (e) e.stopPropagation();
  const sId = activeScore ? String(activeScore.id) : "1";
  if (!rehearsalPassagesByScore[sId]) return;
  rehearsalPassagesByScore[sId].splice(idx, 1);
  saveRehearsalPassagesState();
  renderRehearsalPassagesList();
}

function recordCompletedRehearsalSession() {
  if (rehearsalSessionElapsedSeconds < 5 || !activeScore) return;
  try {
    const raw = localStorage.getItem(REHEARSAL_SESSIONS_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    list.unshift({
      scoreId: activeScore.id,
      page: pageNum || 1,
      durationSec: rehearsalSessionElapsedSeconds,
      startBpm: rehearsalSessionStartBpm,
      endBpm: metroBpm,
      targetBpm: metroTrainerMode === "ladder" ? metroLadderTarget : metroBpm,
      timestamp: Date.now()
    });
    if (list.length > 60) list.length = 60;
    localStorage.setItem(REHEARSAL_SESSIONS_STORAGE_KEY, JSON.stringify(list));
    renderWorkPracticeSummary();
  } catch (_) {}
}

function getPerformerAudioCtx() {
  if (!performerAudioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) performerAudioCtx = new Ctx();
  }
  if (performerAudioCtx && performerAudioCtx.state === "suspended") {
    performerAudioCtx.resume();
  }
  return performerAudioCtx;
}

function getMetronomeNoiseBuffer(ctx) {
  if (metroNoiseBuffer && metroNoiseBuffer.sampleRate === ctx.sampleRate) {
    return metroNoiseBuffer;
  }
  const bufferSize = Math.floor(ctx.sampleRate * 0.06);
  const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < bufferSize; i++) {
    data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (ctx.sampleRate * 0.012));
  }
  metroNoiseBuffer = buffer;
  return buffer;
}

function getClassicalAgogicName(bpm) {
  if (bpm < 45) return "Grave";
  if (bpm < 55) return "Largo";
  if (bpm < 66) return "Larghetto";
  if (bpm < 78) return "Adagio";
  if (bpm < 98) return "Andante";
  if (bpm < 116) return "Moderato";
  if (bpm < 132) return "Allegretto";
  if (bpm < 168) return "Allegro";
  if (bpm < 200) return "Vivace";
  return "Presto";
}

const METRO_COMPACT_PREF_KEY = "cadenza_metro_compact_v1";
const METRO_QUICK_METERS = new Set(["2/4", "3/4", "4/4", "6/8"]);
let metroCompactMode = false;

function parseMeterFraction(meter) {
  const parts = String(meter || "4/4").split("/");
  const num = Math.max(1, Math.min(16, parseInt(parts[0], 10) || 4));
  const rawDen = parseInt(parts[1], 10) || 4;
  const den = [2, 4, 8, 16].includes(rawDen) ? rawDen : 4;
  return { num, den };
}

function getDefaultAccentsForMeter(meter) {
  switch (meter) {
    case "2/4":
    case "2/2":
      return [3, 1];
    case "3/4":
    case "3/8":
      return [3, 1, 1];
    case "4/4":
      return [3, 1, 2, 1];
    case "6/8":
      return [3, 1, 1, 2, 1, 1];
    case "9/8":
      return [3, 1, 1, 2, 1, 1, 2, 1, 1];
    case "12/8":
      return [3, 1, 1, 2, 1, 1, 2, 1, 1, 2, 1, 1];
    case "5/4":
    case "5/8":
      return [3, 1, 1, 2, 1];
    case "7/8":
    case "7/4":
      return [3, 1, 1, 2, 1, 2, 1];
    case "11/8":
      return [3, 1, 1, 2, 1, 1, 2, 1, 1, 2, 1];
    default: {
      const { num, den } = parseMeterFraction(meter);
      const arr = new Array(num).fill(1);
      arr[0] = 3;
      // Compuestos (divisibles por 3 con corchea/semicorchea): acento medio cada 3
      if ((den === 8 || den === 16) && num >= 6 && num % 3 === 0) {
        for (let i = 3; i < num; i += 3) arr[i] = 2;
      } else if (num >= 4 && num % 2 === 0) {
        arr[Math.floor(num / 2)] = 2;
      } else if (num > 3) {
        for (let i = 3; i < num; i += 2) arr[i] = 2;
      }
      return arr;
    }
  }
}

function renderMetronomeBeatsStrip() {
  const strip = document.getElementById("metroBeatsStrip");
  if (!strip) return;
  strip.innerHTML = "";
  metroBeatAccents.forEach((acc, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "metro-beat-node";
    btn.dataset.index = String(idx);
    btn.dataset.accent = String(acc);
    const labels = ["Silencio", "Débil", "Medio", "Fuerte"];
    btn.title = `Tiempo ${idx + 1}: ${labels[acc] || "Normal"} (toca para cambiar)`;
    btn.onclick = (e) => {
      e.stopPropagation();
      // Ciclo: 3 (Fuerte) -> 2 (Medio) -> 1 (Débil) -> 0 (Silencio) -> 3
      const next = acc === 3 ? 2 : acc === 2 ? 1 : acc === 1 ? 0 : 3;
      metroBeatAccents[idx] = next;
      renderMetronomeBeatsStrip();
      saveMetronomePresetForCurrentScore();
    };
    strip.appendChild(btn);
  });
}

function toggleMetronomePopover(e) {
  if (e) e.stopPropagation();
  closeTunerPopoverAndStop();
  closePerformerListenPopover();
  document.getElementById("bookmarksPopover")?.classList.add("hidden");
  syncListenChipActiveState();
  syncRehearsalContextBanner();
  const pop = document.getElementById("metronomePopover");
  if (!pop) return;
  const willShow = pop.classList.contains("hidden");
  pop.classList.toggle("hidden", !willShow);
  if (!willShow) closeMetroSoundMenu();
  if (willShow) {
    activePerformerContext = "rehearse";
  } else if (activePerformerContext === "rehearse") {
    activePerformerContext = "read";
  }
  syncPerformerContextButtonsUI();
}

function setMetronomeBpm(val, { fromTrainer = false } = {}) {
  metroBpm = Math.max(30, Math.min(240, parseInt(val, 10) || 76));
  if (!fromTrainer) {
    metroTrainerBaseBpm = metroBpm;
  }
  const lbl = document.getElementById("metroBpmValue");
  const simpleLbl = document.getElementById("metroSimpleBpmValue");
  const chipLbl = document.getElementById("metroChipLabel");
  const rng = document.getElementById("metroBpmRange");
  const agogicLbl = document.getElementById("metroAgogicLabel");
  if (lbl) lbl.textContent = `${metroBpm}`;
  if (simpleLbl) simpleLbl.textContent = `${metroBpm}`;
  if (chipLbl) chipLbl.textContent = `${metroBpm}`;
  if (rng) rng.value = String(metroBpm);
  if (agogicLbl) agogicLbl.textContent = getClassicalAgogicName(metroBpm);
  syncRehearsalContextBanner();
  if (!fromTrainer) {
    saveMetronomePresetForCurrentScore();
    saveLastStudySessionState();
  }
}

function resetMetronomeTrainerBase() {
  metroBarCount = 0;
  metroLadderGoalNotified = false;
  if (metroTrainerMode === "ladder" && metroBpm !== metroTrainerBaseBpm) {
    setMetronomeBpm(metroTrainerBaseBpm);
    if (typeof showCadenzaToast === "function") {
      showCadenzaToast(`Tempo reiniciado a ${metroTrainerBaseBpm} BPM`, { duration: 2200 });
    }
  }
  syncMetroTrainerLiveStatus();
}

function stepMetroLadderTarget(delta) {
  const inp = document.getElementById("metroLadderTarget");
  const next = Math.max(40, Math.min(240, (metroLadderTarget || 108) + delta));
  metroLadderTarget = next;
  if (inp) inp.value = String(next);
  metroLadderGoalNotified = false;
  updateMetronomeTrainerParams();
}

function stepMetronomeBpm(delta) {
  setMetronomeBpm(metroBpm + delta);
}

function tapMetronomeTempo() {
  const now = performance.now();
  triggerSubtleHaptic(8);
  const tapBtn = document.getElementById("btnMetroTap");
  if (tapBtn) {
    tapBtn.classList.add("tap-flash");
    setTimeout(() => tapBtn.classList.remove("tap-flash"), 110);
  }
  // Si pasaron más de 2.4 segundos desde el último tap, reiniciar ventana
  if (metroTapTimestamps.length > 0 && now - metroTapTimestamps[metroTapTimestamps.length - 1] > 2400) {
    metroTapTimestamps = [];
  }
  metroTapTimestamps.push(now);
  if (metroTapTimestamps.length > 5) {
    metroTapTimestamps.shift();
  }
  if (metroTapTimestamps.length >= 2) {
    let totalDiff = 0;
    for (let i = 1; i < metroTapTimestamps.length; i++) {
      totalDiff += metroTapTimestamps[i] - metroTapTimestamps[i - 1];
    }
    const avgMs = totalDiff / (metroTapTimestamps.length - 1);
    const computedBpm = Math.round(60000 / avgMs);
    setMetronomeBpm(computedBpm);
  }
}

function syncCustomMeterUI() {
  const { num, den } = parseMeterFraction(metroMeter);
  const numEl = document.getElementById("metroCustomNumVal");
  if (numEl) numEl.textContent = String(num);
  document.querySelectorAll("#metroCustomDenGroup .metro-den-btn").forEach((b) => {
    b.classList.toggle("active", Number(b.dataset.den) === den);
  });
  document.querySelectorAll("#metroCustomMeterTray .metro-extra-chip").forEach((b) => {
    b.classList.toggle("active", b.textContent.trim() === metroMeter);
  });
  const isQuick = METRO_QUICK_METERS.has(metroMeter);
  document.querySelectorAll("#metroMeterGroup .metro-pill-btn[data-meter]").forEach((b) => {
    b.classList.toggle("active", b.dataset.meter === metroMeter);
  });
  const customBtn = document.getElementById("btnMetroCustomMeterToggle");
  if (customBtn) {
    customBtn.classList.toggle("active", !isQuick);
    customBtn.textContent = isQuick ? "Otro ▾" : `${metroMeter} ▾`;
  }
  const simpleBadge = document.getElementById("metroSimpleMeterBadge");
  if (simpleBadge) simpleBadge.textContent = metroMeter;
}

function toggleCustomMeterTray(forceState) {
  const tray = document.getElementById("metroCustomMeterTray");
  if (!tray) return;
  const shouldOpen = typeof forceState === "boolean" ? forceState : tray.classList.contains("hidden");
  tray.classList.toggle("hidden", !shouldOpen);
  if (shouldOpen) syncCustomMeterUI();
}

function stepCustomMeterNum(delta) {
  const { num, den } = parseMeterFraction(metroMeter);
  const nextNum = Math.max(1, Math.min(16, num + delta));
  setMetronomeMeter(`${nextNum}/${den}`);
}

function setCustomMeterDen(den) {
  const { num } = parseMeterFraction(metroMeter);
  const safeDen = [2, 4, 8, 16].includes(Number(den)) ? Number(den) : 4;
  setMetronomeMeter(`${num}/${safeDen}`);
}

function toggleMetronomeCompactMode(forceState) {
  closeMetroSoundMenu();
  const pop = document.getElementById("metronomePopover");
  const btn = document.getElementById("btnMetroCompactToggle");
  metroCompactMode = typeof forceState === "boolean" ? forceState : !metroCompactMode;
  if (pop) pop.classList.toggle("is-compact-mode", metroCompactMode);
  if (btn) {
    btn.title = metroCompactMode ? "Abrir Vista Completa" : "Cambiar a Vista Simple";
    btn.innerHTML = metroCompactMode
      ? '<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>'
      : '<svg viewBox="0 0 24 24" class="v-ico" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';
  }
  try {
    localStorage.setItem(METRO_COMPACT_PREF_KEY, metroCompactMode ? "1" : "0");
  } catch (_) {}
}

function setMetronomeMeter(meter, btn) {
  const { num, den } = parseMeterFraction(meter);
  metroMeter = `${num}/${den}`;
  metroBeatAccents = getDefaultAccentsForMeter(metroMeter);
  metroBeatsPerBar = metroBeatAccents.length;
  metroCurrentBeat = 0;
  metroCurrentSub = 0;

  syncCustomMeterUI();
  if (btn && btn.dataset && btn.dataset.meter) {
    toggleCustomMeterTray(false);
  }
  renderMetronomeBeatsStrip();
  saveMetronomePresetForCurrentScore();
}

function setMetronomeSubdiv(subdiv, btn) {
  metroSubdiv = subdiv;
  metroCurrentSub = 0;
  document.querySelectorAll("#metroSubdivGroup .metro-pill-btn").forEach((b) => {
    if (btn) {
      b.classList.toggle("active", b === btn);
    }
  });
  saveMetronomePresetForCurrentScore();
}

const METRO_SOUND_LABELS = {
  wood: "Madera",
  mech: "Mecánico",
  soft: "Suave",
  elec: "Electrónico",
  click: "Seco",
  silent: "Silencio (Solo Visual)"
};

function syncMetronomeSoundUI(sound) {
  const key = METRO_SOUND_LABELS[sound] ? sound : "wood";
  const sel = document.getElementById("metroSoundSelect");
  if (sel && sel.value !== key) sel.value = key;
  const lbl = document.getElementById("metroSoundLabel");
  if (lbl) lbl.textContent = METRO_SOUND_LABELS[key];
  document.querySelectorAll("#metroSoundMenu .metro-sound-opt").forEach((b) => {
    b.classList.toggle("active", b.dataset.sound === key);
  });
}

function positionMetroSoundMenu() {
  const menu = document.getElementById("metroSoundMenu");
  const btn = document.getElementById("btnMetroSoundTrigger");
  if (!menu || !btn || menu.classList.contains("hidden")) return;

  // Mover al body si aún está dentro del popover para que jamás sea recortado por overflow
  if (menu.parentElement !== document.body) {
    document.body.appendChild(menu);
  }

  const rect = btn.getBoundingClientRect();
  const menuW = Math.max(176, Math.round(rect.width));
  const estMenuH = 212;
  const spaceBelow = window.innerHeight - rect.bottom - 12;
  const openUpward = spaceBelow < estMenuH && rect.top > estMenuH;

  let left = Math.round(rect.left);
  if (left + menuW > window.innerWidth - 10) {
    left = Math.max(10, window.innerWidth - menuW - 10);
  }

  menu.style.left = `${left}px`;
  menu.style.width = `${menuW}px`;
  if (openUpward) {
    menu.style.top = "auto";
    menu.style.bottom = `${Math.round(window.innerHeight - rect.top + 6)}px`;
  } else {
    menu.style.bottom = "auto";
    menu.style.top = `${Math.round(rect.bottom + 6)}px`;
  }
}

function toggleMetroSoundMenu(e) {
  if (e) e.stopPropagation();
  const menu = document.getElementById("metroSoundMenu");
  const btn = document.getElementById("btnMetroSoundTrigger");
  if (!menu) return;
  const willOpen = menu.classList.contains("hidden");
  menu.classList.toggle("hidden", !willOpen);
  if (btn) btn.setAttribute("aria-expanded", willOpen ? "true" : "false");
  if (willOpen) {
    positionMetroSoundMenu();
  }
}

function closeMetroSoundMenu() {
  const menu = document.getElementById("metroSoundMenu");
  const btn = document.getElementById("btnMetroSoundTrigger");
  if (menu) menu.classList.add("hidden");
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function selectMetronomeSoundOption(sound) {
  setMetronomeSound(sound);
  closeMetroSoundMenu();
}

function setMetronomeSound(sound) {
  metroSound = METRO_SOUND_LABELS[sound] ? sound : "wood";
  syncMetronomeSoundUI(metroSound);
  saveMetronomePresetForCurrentScore();
}

function setMetronomeVolume(pct) {
  const clamped = Math.max(0, Math.min(100, parseInt(pct, 10) || 0));
  metroVolume = clamped / 100;
  const lbl = document.getElementById("metroVolumeLabel");
  const rng = document.getElementById("metroVolumeRange");
  if (lbl) lbl.textContent = `${clamped}%`;
  if (rng && String(rng.value) !== String(clamped)) rng.value = String(clamped);
  if (metroMasterInputNode && metroMasterCtxRef) {
    try {
      metroMasterInputNode.gain.setTargetAtTime(1.45 * metroVolume, metroMasterCtxRef.currentTime, 0.015);
    } catch (_) {}
  }
  saveMetronomePresetForCurrentScore();
}

function switchMetronomeTab(tabName) {
  closeMetroSoundMenu();
  const isStudy = tabName === "study";
  document.getElementById("metroTabRhythm")?.classList.toggle("hidden", isStudy);
  document.getElementById("metroTabStudy")?.classList.toggle("hidden", !isStudy);
  const btnR = document.getElementById("btnMetroTabRhythm");
  const btnS = document.getElementById("btnMetroTabStudy");
  if (btnR) {
    btnR.classList.toggle("active", !isStudy);
    btnR.setAttribute("aria-selected", !isStudy ? "true" : "false");
  }
  if (btnS) {
    btnS.classList.toggle("active", isStudy);
    btnS.setAttribute("aria-selected", isStudy ? "true" : "false");
  }
}

function openMetroBpmInlineEditor() {
  const valEl = document.getElementById("metroBpmValue");
  const inp = document.getElementById("metroBpmInlineInput");
  if (!valEl || !inp) return;
  inp.value = String(metroBpm);
  valEl.classList.add("hidden");
  inp.classList.remove("hidden");
  setTimeout(() => {
    inp.focus();
    inp.select();
  }, 10);
}

function handleMetroBpmInlineKey(e) {
  if (e.key === "Enter") {
    e.preventDefault();
    commitMetroBpmInlineEditor();
  } else if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    const valEl = document.getElementById("metroBpmValue");
    const inp = document.getElementById("metroBpmInlineInput");
    if (inp) inp.classList.add("hidden");
    if (valEl) valEl.classList.remove("hidden");
  }
}

function commitMetroBpmInlineEditor() {
  const valEl = document.getElementById("metroBpmValue");
  const inp = document.getElementById("metroBpmInlineInput");
  if (!inp || inp.classList.contains("hidden")) return;
  const parsed = parseInt(inp.value, 10);
  if (!Number.isNaN(parsed)) {
    setMetronomeBpm(parsed);
  }
  inp.classList.add("hidden");
  if (valEl) valEl.classList.remove("hidden");
}

function toggleMetronomeVisualHalo(forceState) {
  metroVisualHalo = typeof forceState === "boolean" ? forceState : !metroVisualHalo;
  document.getElementById("btnMetroVisualHalo")?.classList.toggle("active", metroVisualHalo);
  saveMetronomePresetForCurrentScore();
}

function toggleMetronomeTrainerPanel() {
  const body = document.getElementById("metroTrainerBody");
  const caret = document.getElementById("metroTrainerCaret");
  if (!body) return;
  const isHidden = body.classList.toggle("hidden");
  if (caret) caret.textContent = isHidden ? "▸" : "▾";
}

function setMetronomeTrainerMode(mode, btn) {
  metroTrainerMode = mode;
  metroBarCount = 0;
  if (btn) {
    document.querySelectorAll(".metro-tmode-btn").forEach((b) => b.classList.toggle("active", b === btn));
  }
  document.getElementById("metroCfgLadder")?.classList.toggle("hidden", mode !== "ladder");
  document.getElementById("metroCfgMute")?.classList.toggle("hidden", mode !== "mute");
  updateMetronomeTrainerParams();
}

function updateMetronomeTrainerParams() {
  metroLadderStep = parseInt(document.getElementById("metroLadderStep")?.value || "2", 10);
  metroLadderBars = parseInt(document.getElementById("metroLadderBars")?.value || "4", 10);
  metroLadderTarget = Math.max(35, Math.min(240, parseInt(document.getElementById("metroLadderTarget")?.value || "108", 10)));
  metroMutePlayBars = parseInt(document.getElementById("metroMutePlayBars")?.value || "3", 10);
  metroMuteSilentBars = parseInt(document.getElementById("metroMuteSilentBars")?.value || "1", 10);

  const badge = document.getElementById("metroTrainerBadge");
  if (badge) {
    if (metroTrainerMode === "ladder") {
      badge.textContent = `+${metroLadderStep}/${metroLadderBars}c`;
      badge.classList.add("active");
    } else if (metroTrainerMode === "mute") {
      badge.textContent = `${metroMutePlayBars}+${metroMuteSilentBars}m`;
      badge.classList.add("active");
    } else {
      badge.textContent = "Off";
      badge.classList.remove("active");
    }
  }
  syncRehearsalContextBanner();
}

function setMetronomeCountIn(bars, btn) {
  metroCountInBars = parseInt(bars, 10) || 0;
  if (btn) {
    btn.parentElement?.querySelectorAll(".metro-pill-btn").forEach((b) => b.classList.toggle("active", b === btn));
  }
}

// Bus maestro del metrónomo con limitador suave (máximo volumen limpio sin distorsión)
let metroMasterInputNode = null;
let metroMasterCtxRef = null;

function getMetronomeMasterBus(ctx) {
  if (metroMasterInputNode && metroMasterCtxRef === ctx) {
    return metroMasterInputNode;
  }
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(1.45 * metroVolume, ctx.currentTime);

  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(-4, ctx.currentTime);
  limiter.knee.setValueAtTime(6, ctx.currentTime);
  limiter.ratio.setValueAtTime(12, ctx.currentTime);
  limiter.attack.setValueAtTime(0.001, ctx.currentTime);
  limiter.release.setValueAtTime(0.045, ctx.currentTime);

  masterGain.connect(limiter);
  limiter.connect(ctx.destination);

  metroMasterInputNode = masterGain;
  metroMasterCtxRef = ctx;
  return masterGain;
}

// Síntesis acústica especializada Web Audio API (Cero latencia, alta proyección y cero distorsión)
function scheduleMetronomeGrain(ctx, time, accentLevel, isSubdivision, isCountIn) {
  if (metroSound === "silent" || accentLevel === 0) return;

  const out = getMetronomeMasterBus(ctx);

  // Ganancia y frecuencia base con alta proyección para ambientes con ruido o ensamble
  let freq = 860;
  let peakGain = 0.68;

  if (isCountIn) {
    freq = 1320;
    peakGain = 0.62;
  } else if (isSubdivision) {
    freq = 660;
    peakGain = 0.34;
  } else if (accentLevel === 3) {
    freq = 1220;
    peakGain = 0.96;
  } else if (accentLevel === 2) {
    freq = 960;
    peakGain = 0.74;
  } else {
    freq = 790;
    peakGain = 0.54;
  }

  // Micro-transitorio de presencia (2.4–3.6 kHz, 4ms) para que el pulso corte sobre el instrumento
  const addPresenceTransient = (amount = 0.35, centerHz = 2800) => {
    const snap = ctx.createBufferSource();
    snap.buffer = getMetronomeNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.setValueAtTime(accentLevel === 3 ? centerHz * 1.2 : centerHz, time);
    bp.Q.setValueAtTime(2.0, time);
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(peakGain * amount, time);
    sGain.gain.exponentialRampToValueAtTime(0.001, time + 0.008);
    snap.connect(bp);
    bp.connect(sGain);
    sGain.connect(out);
    snap.start(time);
    snap.stop(time + 0.01);
  };

  if (metroSound === "wood") {
    // Madera Lutier (Clave / Woodblock resonante de alta proyección)
    const osc = ctx.createOscillator();
    const subOsc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = "triangle";
    subOsc.type = "sine";
    osc.frequency.setValueAtTime(freq * 1.18, time);
    osc.frequency.exponentialRampToValueAtTime(freq * 0.86, time + 0.032);

    subOsc.frequency.setValueAtTime(freq * 0.72, time);
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peakGain, time + 0.0015);
    gain.gain.exponentialRampToValueAtTime(0.0008, time + 0.044);

    osc.connect(gain);
    subOsc.connect(gain);
    gain.connect(out);
    osc.start(time);
    subOsc.start(time);
    osc.stop(time + 0.048);
    subOsc.stop(time + 0.048);
    addPresenceTransient(0.42, 2650);
  } else if (metroSound === "mech") {
    // Mecánico Wittner (Transitorio metálico potente + cuerpo de madera)
    const noise = ctx.createBufferSource();
    noise.buffer = getMetronomeNoiseBuffer(ctx);
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(accentLevel === 3 ? 2450 : 1800, time);
    filter.Q.setValueAtTime(2.6, time);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(peakGain * 1.2, time);
    nGain.gain.exponentialRampToValueAtTime(0.001, time + 0.028);

    const bodyOsc = ctx.createOscillator();
    const bGain = ctx.createGain();
    bodyOsc.type = "triangle";
    bodyOsc.frequency.setValueAtTime(accentLevel === 3 ? 720 : 520, time);
    bGain.gain.setValueAtTime(peakGain * 0.68, time);
    bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.025);

    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(out);

    bodyOsc.connect(bGain);
    bGain.connect(out);

    noise.start(time);
    noise.stop(time + 0.032);
    bodyOsc.start(time);
    bodyOsc.stop(time + 0.028);
  } else if (metroSound === "soft") {
    // Fieltro Suave (Cálido pero con presencia clara y sin perderse)
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    const softFreq = freq * 0.65;
    osc.frequency.setValueAtTime(softFreq, time);
    osc.frequency.exponentialRampToValueAtTime(softFreq * 0.80, time + 0.052);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peakGain * 0.88, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0008, time + 0.058);

    osc.connect(gain);
    gain.connect(out);
    osc.start(time);
    osc.stop(time + 0.062);
  } else if (metroSound === "elec") {
    // Electrónico (Estilo metrónomo analógico/electrónico clásico Korg/Seiko/Boss)
    const osc = ctx.createOscillator();
    const bp = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    const elecFreq = isCountIn
      ? 2093
      : isSubdivision
      ? 660
      : accentLevel === 3
      ? 1760
      : accentLevel === 2
      ? 1320
      : 880;

    osc.type = "square";
    osc.frequency.setValueAtTime(elecFreq, time);

    bp.type = "bandpass";
    bp.frequency.setValueAtTime(elecFreq, time);
    bp.Q.setValueAtTime(1.6, time);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peakGain * 0.78, time + 0.0012);
    gain.gain.setValueAtTime(peakGain * 0.74, time + 0.016);
    gain.gain.exponentialRampToValueAtTime(0.0008, time + 0.032);

    osc.connect(bp);
    bp.connect(gain);
    gain.connect(out);
    osc.start(time);
    osc.stop(time + 0.036);
  } else {
    // Estudio Seco (Click de máxima definición y corte en ambientes ruidosos)
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "square";
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(3800, time);

    osc.frequency.setValueAtTime(freq * 1.4, time);
    osc.frequency.exponentialRampToValueAtTime(380, time + 0.018);

    gain.gain.setValueAtTime(peakGain * 0.82, time);
    gain.gain.exponentialRampToValueAtTime(0.0008, time + 0.022);

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(out);
    osc.start(time);
    osc.stop(time + 0.025);
    addPresenceTransient(0.50, 3200);
  }
}

function triggerMetronomeVisualPulse(beatIndex, accentLevel, isSubdivision) {
  if (isSubdivision) return;

  const topIcon = document.getElementById("metroTopIcon");
  if (topIcon) {
    topIcon.classList.add("beat-flash");
    setTimeout(() => topIcon.classList.remove("beat-flash"), 95);
  }

  const nodes = document.querySelectorAll("#metroBeatsStrip .metro-beat-node");
  nodes.forEach((node, idx) => {
    if (idx === beatIndex) {
      node.classList.add("is-beating");
      setTimeout(() => node.classList.remove("is-beating"), 115);
    } else {
      node.classList.remove("is-beating");
    }
  });

  if (metroVisualHalo || metroSound === "silent") {
    const stage = document.getElementById("performerStage");
    if (stage) {
      const cls = accentLevel === 3 ? "metro-halo-downbeat" : "metro-halo-beat";
      stage.classList.add(cls);
      setTimeout(() => stage.classList.remove("metro-halo-downbeat", "metro-halo-beat"), 110);
    }
  }
}

function advanceMetronomeNote() {
  const secondsPerBeat = 60.0 / metroBpm;
  const subCount = metroSubdiv === "dotted" ? 2 : Number(metroSubdiv) || 1;

  if (metroSubdiv === "dotted") {
    // 75% para la primera figura (corchea con puntillo), 25% para la semicorchea
    const factor = metroCurrentSub === 0 ? 0.75 : 0.25;
    metroNextNoteTime += secondsPerBeat * factor;
  } else {
    metroNextNoteTime += secondsPerBeat / subCount;
  }

  metroCurrentSub++;
  if (metroCurrentSub >= subCount) {
    metroCurrentSub = 0;
    metroCurrentBeat++;
    if (metroCurrentBeat >= metroBeatsPerBar) {
      metroCurrentBeat = 0;

      if (metroCountInRemainingBars > 0) {
        metroCountInRemainingBars--;
      } else {
        metroBarCount++;
        // Evaluar modo Progresivo al inicio de un nuevo compás
        if (metroTrainerMode === "ladder" && metroBarCount > 0 && metroBarCount % metroLadderBars === 0) {
          if (metroBpm < metroLadderTarget) {
            const nextBpm = Math.min(metroLadderTarget, metroBpm + metroLadderStep);
            setMetronomeBpm(nextBpm, { fromTrainer: true });
            if (nextBpm >= metroLadderTarget && !metroLadderGoalNotified) {
              metroLadderGoalNotified = true;
              if (typeof showCadenzaToast === "function") {
                showCadenzaToast(`Meta alcanzada: ${metroLadderTarget} BPM`, { duration: 3200 });
              }
            }
          }
        }
      }
    }
  }
}

function runMetronomeScheduler() {
  const ctx = getPerformerAudioCtx();
  if (!ctx || !metroIsPlaying) return;

  const scheduleAheadTime = 0.1; // 100ms lookahead
  while (metroNextNoteTime < ctx.currentTime + scheduleAheadTime) {
    const beatIdx = metroCurrentBeat;
    const subIdx = metroCurrentSub;
    const isSub = subIdx > 0;
    const isCountIn = metroCountInRemainingBars > 0;
    const accent = metroBeatAccents[beatIdx] ?? 1;

    // Verificar si este compás debe silenciarse por el modo "Compás Mudo"
    let isMutedByTrainer = false;
    if (!isCountIn && metroTrainerMode === "mute") {
      const cycle = metroMutePlayBars + metroMuteSilentBars;
      const posInCycle = metroBarCount % cycle;
      if (posInCycle >= metroMutePlayBars) {
        isMutedByTrainer = true;
      }
    }

    if (!isMutedByTrainer) {
      scheduleMetronomeGrain(ctx, metroNextNoteTime, accent, isSub, isCountIn);
    }

    const delayMs = Math.max(0, (metroNextNoteTime - ctx.currentTime) * 1000);
    const snapCountInBar = isCountIn ? Math.max(1, metroCountInBars - metroCountInRemainingBars + 1) : 0;
    const snapMuted = isMutedByTrainer;
    setTimeout(() => {
      if (metroIsPlaying) {
        triggerMetronomeVisualPulse(beatIdx, accent, isSub);
        if (beatIdx === 0 && !isSub) {
          syncMetroTrainerLiveStatus({ isCountIn, countInBar: snapCountInBar, isMutedByTrainer: snapMuted });
        }
      }
    }, delayMs);

    advanceMetronomeNote();
  }
}

function toggleMetronomePlay() {
  const btn = document.getElementById("btnMetroPlay");
  const simpleBtn = document.getElementById("btnMetroSimplePlay");
  const chip = document.getElementById("metroLiveChip");
  const timerPill = document.getElementById("metroSessionTimerPill");

  if (metroIsPlaying) {
    metroIsPlaying = false;
    if (metroLookaheadTimer) {
      clearInterval(metroLookaheadTimer);
      metroLookaheadTimer = null;
    }
    if (rehearsalSessionInterval) {
      clearInterval(rehearsalSessionInterval);
      rehearsalSessionInterval = null;
    }
    recordCompletedRehearsalSession();
    if (btn) {
      btn.classList.remove("is-playing");
      const lbl = btn.querySelector(".cz-mp-label");
      if (lbl) lbl.textContent = "Iniciar";
    }
    if (simpleBtn) simpleBtn.classList.remove("is-playing");
    if (chip) chip.classList.remove("active");
    if (timerPill) timerPill.classList.remove("is-running");
    syncMetroTrainerLiveStatus();
    return;
  }

  const ctx = getPerformerAudioCtx();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }

  metroIsPlaying = true;
  rehearsalSessionStartBpm = metroBpm;
  rehearsalSessionElapsedSeconds = 0;
  if (timerPill) {
    timerPill.textContent = "00:00";
    timerPill.classList.add("is-running");
  }
  if (rehearsalSessionInterval) clearInterval(rehearsalSessionInterval);
  rehearsalSessionInterval = setInterval(() => {
    rehearsalSessionElapsedSeconds++;
    if (timerPill) timerPill.textContent = formatRehearsalTimer(rehearsalSessionElapsedSeconds);
  }, 1000);

  metroCurrentBeat = 0;
  metroCurrentSub = 0;
  metroBarCount = 0;
  metroLadderGoalNotified = false;
  metroCountInRemainingBars = metroCountInBars;
  metroNextNoteTime = ctx.currentTime + 0.03;
  syncMetroTrainerLiveStatus({ isCountIn: metroCountInRemainingBars > 0, countInBar: 1 });

  runMetronomeScheduler();
  metroLookaheadTimer = setInterval(runMetronomeScheduler, 25);

  if (btn) {
    btn.classList.add("is-playing");
    const lbl = btn.querySelector(".cz-mp-label");
    if (lbl) lbl.textContent = "Detener";
  }
  if (simpleBtn) simpleBtn.classList.add("is-playing");
  if (chip) chip.classList.add("active");
}

// Memoria de tempo y compás por partitura + arrastre suave del popover
function saveMetronomePresetForCurrentScore() {
  if (!activeScore || !activeScore.id) return;
  try {
    const raw = localStorage.getItem(METRO_STORAGE_KEY);
    const map = raw ? JSON.parse(raw) : {};
    map[activeScore.id] = {
      bpm: metroBpm,
      meter: metroMeter,
      accents: metroBeatAccents,
      subdiv: metroSubdiv,
      sound: metroSound,
      volume: Math.round(metroVolume * 100),
      halo: metroVisualHalo
    };
    localStorage.setItem(METRO_STORAGE_KEY, JSON.stringify(map));
  } catch (_) {}
}

function loadMetronomePresetForScore(scoreId) {
  if (!scoreId) return;
  try {
    const raw = localStorage.getItem(METRO_STORAGE_KEY);
    if (!raw) return;
    const map = JSON.parse(raw);
    const preset = map[scoreId];
    if (!preset) return;

    if (preset.meter) {
      metroMeter = preset.meter;
      metroBeatAccents = Array.isArray(preset.accents) && preset.accents.length > 0
        ? preset.accents.slice()
        : getDefaultAccentsForMeter(preset.meter);
      metroBeatsPerBar = metroBeatAccents.length;
      syncCustomMeterUI();
      renderMetronomeBeatsStrip();
    }
    if (preset.bpm) {
      setMetronomeBpm(preset.bpm, { fromTrainer: true });
      metroTrainerBaseBpm = metroBpm;
    }
    if (preset.subdiv !== undefined) {
      metroSubdiv = preset.subdiv;
      const subMap = { 1: "♩", 2: "♫", 3: "🎶", 4: "♬", dotted: "♩.♪" };
      document.querySelectorAll("#metroSubdivGroup .metro-pill-btn").forEach((b) => {
        b.classList.toggle("active", b.textContent.trim() === subMap[metroSubdiv]);
      });
    }
    if (preset.sound) {
      metroSound = METRO_SOUND_LABELS[preset.sound] ? preset.sound : "wood";
      syncMetronomeSoundUI(metroSound);
    }
    if (typeof preset.volume === "number") {
      setMetronomeVolume(preset.volume);
    }
    if (typeof preset.halo === "boolean") {
      metroVisualHalo = preset.halo;
      document.getElementById("btnMetroVisualHalo")?.classList.toggle("active", metroVisualHalo);
    }
  } catch (_) {}
}

function initMetronomePopover() {
  loadRehearsalPassagesState();
  syncCustomMeterUI();
  syncMetronomeSoundUI(metroSound);
  renderMetronomeBeatsStrip();
  document.addEventListener("click", (ev) => {
    if (!ev.target.closest("#metroSoundDdWrap") && !ev.target.closest("#metroSoundMenu")) {
      closeMetroSoundMenu();
    }
  });
  window.addEventListener("resize", closeMetroSoundMenu);
  setMetronomeBpm(metroBpm, { fromTrainer: true });
  syncRehearsalContextBanner();
  try {
    if (localStorage.getItem(METRO_COMPACT_PREF_KEY) === "1") {
      toggleMetronomeCompactMode(true);
    }
    if (localStorage.getItem(STUDY_AUDIO_COMPACT_KEY) === "1") {
      toggleRefAudioCompactMode(true);
    }
  } catch (_) {}
  bindFloatingPopoverDrag("metronomePopover", "metroPopoverHeader", ".metro-drag-grip");
}

// ==========================================================================
// V182: AFINADOR PROFESIONAL DE ALTA PRECISIÓN (YIN + AGUJA CONTINUA + CUERDAS)
// ==========================================================================
const TUNER_STORAGE_KEY = "cadenza_clip_tuner_settings_v2";

const TUNER_INSTRUMENTS = [
  {
    id: "chromatic",
    name: "Cromático",
    strings: [],
    svg: `<svg viewBox="0 0 24 24"><path d="M3 12h3l2.2-6 3.6 12 2.8-8 2.2 2H21"/></svg>`
  },
  {
    id: "guitar",
    name: "Guitarra",
    strings: [
      { label: "6ª", midi: 40 },
      { label: "5ª", midi: 45 },
      { label: "4ª", midi: 50 },
      { label: "3ª", midi: 55 },
      { label: "2ª", midi: 59 },
      { label: "1ª", midi: 64 }
    ],
    svg: `<svg viewBox="0 0 24 24"><path d="M9.5 10.5c-2 0-3.3 1.4-3.3 3.2 0 1 .5 1.9 1.2 2.4-1.3.7-2.2 2-2.2 3.6 0 2.3 2 3.8 4.8 3.8s4.8-1.5 4.8-3.8c0-1.6-.9-2.9-2.2-3.6.7-.5 1.2-1.4 1.2-2.4 0-1.8-1.3-3.2-3.3-3.2h-1z"/><circle cx="10" cy="14.2" r="1.4"/><line x1="8.6" y1="19.8" x2="11.4" y2="19.8"/><path d="M10 10.5V3.5"/><rect x="8.8" y="1.5" width="2.4" height="2" rx="0.6"/></svg>`
  },
  {
    id: "violin",
    name: "Violín",
    strings: [
      { label: "4ª", midi: 55 },
      { label: "3ª", midi: 62 },
      { label: "2ª", midi: 69 },
      { label: "1ª", midi: 76 }
    ],
    svg: `<svg viewBox="0 0 24 24"><path d="M9.6 10c-1.8.2-3 1.5-3 3 0 1 .6 1.8 1.5 2.3-1.4.6-2.3 1.9-2.3 3.4 0 2.1 1.8 3.6 4.2 3.6s4.2-1.5 4.2-3.6c0-1.5-.9-2.8-2.3-3.4.9-.5 1.5-1.3 1.5-2.3 0-1.5-1.2-2.8-3-3h-.8z"/><path d="M8.3 15.8c.4.8.4 1.8 0 2.6"/><path d="M11.7 15.8c-.4.8-.4 1.8 0 2.6"/><path d="M10 10V3.2"/><circle cx="10" cy="2.1" r="1.1"/><line x1="16.5" y1="3" x2="19.5" y2="21"/></svg>`
  },
  {
    id: "viola",
    name: "Viola",
    strings: [
      { label: "4ª", midi: 48 },
      { label: "3ª", midi: 55 },
      { label: "2ª", midi: 62 },
      { label: "1ª", midi: 69 }
    ],
    svg: `<svg viewBox="0 0 24 24"><path d="M11.4 9.5c-2.1.2-3.4 1.5-3.4 3.1 0 1 .6 1.8 1.5 2.4-1.5.6-2.5 1.9-2.5 3.5 0 2.2 2.1 3.7 5 3.7s5-1.5 5-3.7c0-1.6-1-2.9-2.5-3.5.9-.6 1.5-1.4 1.5-2.4 0-1.6-1.3-2.9-3.4-3.1h-1.2z"/><path d="M9.8 15.2c.4.8.4 1.8 0 2.6"/><path d="M14.2 15.2c-.4.8-.4 1.8 0 2.6"/><path d="M12 9.5V2.8"/><rect x="11" y="1.4" width="2" height="1.5" rx="0.5"/><path d="M11.2 20.5l.8-2.3.8 2.3"/></svg>`
  },
  {
    id: "cello",
    name: "Chelo",
    strings: [
      { label: "4ª", midi: 36 },
      { label: "3ª", midi: 43 },
      { label: "2ª", midi: 50 },
      { label: "1ª", midi: 57 }
    ],
    svg: `<svg viewBox="0 0 24 24"><path d="M11.5 8.5c-2 .2-3.2 1.4-3.2 2.8 0 .9.5 1.7 1.3 2.2-1.4.6-2.3 1.8-2.3 3.3 0 2 1.9 3.4 4.7 3.4s4.7-1.4 4.7-3.4c0-1.5-.9-2.7-2.3-3.3.8-.5 1.3-1.3 1.3-2.2 0-1.4-1.2-2.6-3.2-2.8h-1z"/><path d="M10.2 14c.3.7.3 1.6 0 2.3"/><path d="M13.8 14c-.3.7-.3 1.6 0 2.3"/><path d="M12 8.5V2.8"/><circle cx="12" cy="1.8" r="0.9"/><line x1="12" y1="20.2" x2="12" y2="23"/><line x1="10.8" y1="23" x2="13.2" y2="23"/></svg>`
  },
  {
    id: "bass",
    name: "Bajo",
    strings: [
      { label: "4ª", midi: 28 },
      { label: "3ª", midi: 33 },
      { label: "2ª", midi: 38 },
      { label: "1ª", midi: 43 }
    ],
    svg: `<svg viewBox="0 0 24 24"><path d="M12 10.2c-2.2.4-3.6 2-3.6 3.7 0 1 .5 1.8 1.2 2.3-1.3.7-2.1 1.9-2.1 3.4 0 2 1.9 3.4 4.5 3.4s4.5-1.4 4.5-3.4c0-1.5-.8-2.7-2.1-3.4.7-.5 1.2-1.3 1.2-2.3 0-1.7-1.4-3.3-3.6-3.7z"/><path d="M12 10.2V3.2"/><rect x="10.7" y="1.4" width="2.6" height="2" rx="0.5"/><line x1="9.6" y1="2.1" x2="10.7" y2="2.1"/><line x1="13.3" y1="2.1" x2="14.4" y2="2.1"/><circle cx="12" cy="15.8" r="1.2"/></svg>`
  }
];

const CHROMATIC_NOTE_NAMES = [
  { letter: "C", acc: "" },
  { letter: "C", acc: "♯" },
  { letter: "D", acc: "" },
  { letter: "D", acc: "♯" },
  { letter: "E", acc: "" },
  { letter: "F", acc: "" },
  { letter: "F", acc: "♯" },
  { letter: "G", acc: "" },
  { letter: "G", acc: "♯" },
  { letter: "A", acc: "" },
  { letter: "A", acc: "♯" },
  { letter: "B", acc: "" }
];

const SOLFEGE_NOTE_NAMES = [
  { letter: "Do", acc: "" },
  { letter: "Do", acc: "♯" },
  { letter: "Re", acc: "" },
  { letter: "Re", acc: "♯" },
  { letter: "Mi", acc: "" },
  { letter: "Fa", acc: "" },
  { letter: "Fa", acc: "♯" },
  { letter: "Sol", acc: "" },
  { letter: "Sol", acc: "♯" },
  { letter: "La", acc: "" },
  { letter: "La", acc: "♯" },
  { letter: "Si", acc: "" }
];

const TUNER_TRANSPOSE_OPTIONS = [
  { id: "C", label: "C", semis: 0 },
  { id: "Bb", label: "B♭", semis: 2 },
  { id: "Eb", label: "E♭", semis: 9 },
  { id: "F", label: "F", semis: 7 }
];

let tunerInstIndex = 0;
let tunerNotation = "anglo"; // "anglo" | "latin"
let tunerTransposeIndex = 0;
let tunerMicStream = null;
let tunerMicSource = null;
let tunerHpFilter = null;
let tunerLpFilter = null;
let tunerAnalyser = null;
let tunerTimeBuffer = null;
let tunerYinBuffer = null;
let tunerRafId = null;
let tunerListening = false;
let tunerSignalActive = false;
let tunerSmoothedFreq = 0;
let tunerHarmonicOsc = null;
let tunerSubHarmonicOsc = null;
let tunerToneMasterGain = null;
let tunerActiveToneMidi = null;
let tunerActiveToneLabel = "";
let tunerRecentFreqBuffer = [];
let tunerStableMidi = null;
let tunerSmoothedCents = 0;
let tunerNeedleCents = 0;
let tunerLastDetectTime = 0;
let tunerLastTextRenderTime = 0;
let tunerLastSignalTime = 0;
let tunerInTuneSince = 0;
let tunerTunedStrings = new Set();

function getTunerNoteParts(midi) {
  const transpose = TUNER_TRANSPOSE_OPTIONS[tunerTransposeIndex] || TUNER_TRANSPOSE_OPTIONS[0];
  const displayMidi = midi + transpose.semis;
  const noteIndex = ((displayMidi % 12) + 12) % 12;
  const octave = Math.floor(displayMidi / 12) - 1;
  const table = tunerNotation === "latin" ? SOLFEGE_NOTE_NAMES : CHROMATIC_NOTE_NAMES;
  const obj = table[noteIndex];
  return { letter: obj.letter, acc: obj.acc, octave };
}

function getMidiFrequency(midi) {
  return tunerHz * Math.pow(2, (midi - 69) / 12);
}

function setTunerMicDotState(state, title) {
  const dot = document.getElementById("tunerMicDot");
  if (!dot) return;
  dot.classList.remove("is-live", "is-tone", "is-error");
  if (state === "live") dot.classList.add("is-live");
  else if (state === "tone") dot.classList.add("is-tone");
  else if (state === "error") dot.classList.add("is-error");
  if (title) dot.title = title;
}

function initClipTuner() {
  try {
    const raw = localStorage.getItem(TUNER_STORAGE_KEY) || localStorage.getItem("cadenza_clip_tuner_settings_v1");
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved.hz && saved.hz >= 415 && saved.hz <= 466) {
        tunerHz = saved.hz;
      }
      if (saved.instId) {
        const idx = TUNER_INSTRUMENTS.findIndex((i) => i.id === saved.instId);
        if (idx >= 0) tunerInstIndex = idx;
      } else if (typeof saved.instIndex === "number" && saved.instIndex >= 0 && saved.instIndex < TUNER_INSTRUMENTS.length) {
        tunerInstIndex = saved.instIndex;
      }
      if (saved.notation === "latin" || saved.notation === "anglo") {
        tunerNotation = saved.notation;
      }
      if (saved.transposeId) {
        const tIdx = TUNER_TRANSPOSE_OPTIONS.findIndex((t) => t.id === saved.transposeId);
        if (tIdx >= 0) tunerTransposeIndex = tIdx;
      }
    }
  } catch (_) {}
  updateTunerHzUI();
  updateTunerToolbarChips();
  renderTunerInstrumentIcon();
  renderTunerStringsRow();
  bindFloatingPopoverDrag("tunerPopover", "tunerPopoverHeader", ".tuner-drag-grip");
}

function saveClipTunerSettings() {
  try {
    const inst = TUNER_INSTRUMENTS[tunerInstIndex] || TUNER_INSTRUMENTS[0];
    const tr = TUNER_TRANSPOSE_OPTIONS[tunerTransposeIndex] || TUNER_TRANSPOSE_OPTIONS[0];
    localStorage.setItem(TUNER_STORAGE_KEY, JSON.stringify({
      hz: tunerHz,
      instId: inst.id,
      notation: tunerNotation,
      transposeId: tr.id
    }));
  } catch (_) {}
}

function updateTunerToolbarChips() {
  const notBtn = document.getElementById("btnTunerNotation");
  const trBtn = document.getElementById("btnTunerTranspose");
  if (notBtn) {
    notBtn.textContent = tunerNotation === "latin" ? "Do" : "ABC";
    notBtn.classList.toggle("is-active", tunerNotation === "latin");
    notBtn.title = tunerNotation === "latin" ? "Notación latina (Do Re Mi) — toca para cambiar a C D E" : "Notación inglesa (C D E) — toca para cambiar a Do Re Mi";
  }
  const tr = TUNER_TRANSPOSE_OPTIONS[tunerTransposeIndex] || TUNER_TRANSPOSE_OPTIONS[0];
  if (trBtn) {
    trBtn.textContent = tr.label;
    trBtn.classList.toggle("is-active", tr.semis !== 0);
    trBtn.title = `Transposición: ${tr.label} (toca para cambiar C / B♭ / E♭ / F)`;
  }
}

function toggleTunerNotation() {
  tunerNotation = tunerNotation === "anglo" ? "latin" : "anglo";
  updateTunerToolbarChips();
  renderTunerStringsRow();
  if (tunerOsc && tunerActiveToneMidi !== null) {
    showTunerForkVisualFeedback();
  }
  saveClipTunerSettings();
}

function cycleTunerTranspose() {
  tunerTransposeIndex = (tunerTransposeIndex + 1) % TUNER_TRANSPOSE_OPTIONS.length;
  updateTunerToolbarChips();
  if (tunerOsc && tunerActiveToneMidi !== null) {
    showTunerForkVisualFeedback();
  }
  saveClipTunerSettings();
}

function updateTunerHzUI() {
  const hzLbl = document.getElementById("tunerHzLabel");
  const chipLbl = document.getElementById("tunerChipLabel");
  const centsSub = document.getElementById("tunerCentsSub");
  if (hzLbl) hzLbl.textContent = `${tunerHz} Hz`;
  document.querySelectorAll(".tuner-hz-preset-btn").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.dataset.hz) === Number(tunerHz));
  });
  if (chipLbl) chipLbl.textContent = `${tunerHz}`;
  if (centsSub && !tunerListening && !tunerOsc) {
    centsSub.textContent = `La = ${tunerHz}.0 Hz`;
  }
  if (tunerOsc && tunerActiveToneMidi !== null) {
    const ctx = getPerformerAudioCtx();
    const targetFreq = getMidiFrequency(tunerActiveToneMidi);
    if (ctx) {
      tunerOsc.frequency.setTargetAtTime(targetFreq, ctx.currentTime, 0.015);
      if (tunerHarmonicOsc) {
        tunerHarmonicOsc.frequency.setTargetAtTime(targetFreq * 2, ctx.currentTime, 0.015);
      }
      if (tunerSubHarmonicOsc) {
        tunerSubHarmonicOsc.frequency.setTargetAtTime(targetFreq * 3, ctx.currentTime, 0.015);
      }
    }
    showTunerForkVisualFeedback();
  }
}

function setTunerFreq(hz) {
  tunerHz = Math.max(415, Math.min(466, Math.round(Number(hz) || 440)));
  updateTunerHzUI();
  saveClipTunerSettings();
}

function stepTunerFreq(delta) {
  setTunerFreq(tunerHz + delta);
}

function cycleTunerPresetFreq() {
  const next = tunerHz === 440 ? 442 : tunerHz === 442 ? 415 : tunerHz === 415 ? 432 : 440;
  setTunerFreq(next);
}

function renderTunerInstrumentIcon() {
  const inst = TUNER_INSTRUMENTS[tunerInstIndex] || TUNER_INSTRUMENTS[0];
  const wrap = document.getElementById("tunerInstrumentIcon");
  const lbl = document.getElementById("tunerInstrumentLabel");
  const btn = document.getElementById("btnTunerInstrument");
  if (wrap) wrap.innerHTML = inst.svg;
  if (lbl) lbl.textContent = inst.name || "Cromático";
  if (btn) btn.title = `Modo: ${inst.name} (toca para cambiar)`;
}

function renderTunerStringsRow(activeStringLabel = "") {
  const row = document.getElementById("tunerStringsRow");
  if (!row) return;
  const inst = TUNER_INSTRUMENTS[tunerInstIndex] || TUNER_INSTRUMENTS[0];
  if (!inst.strings || inst.strings.length === 0) {
    row.classList.add("hidden");
    row.innerHTML = "";
    return;
  }
  row.classList.remove("hidden");
  const table = tunerNotation === "latin" ? SOLFEGE_NOTE_NAMES : CHROMATIC_NOTE_NAMES;
  row.innerHTML = inst.strings.map((s) => {
    const nIdx = ((s.midi % 12) + 12) % 12;
    const oct = Math.floor(s.midi / 12) - 1;
    const noteText = `${table[nIdx].letter}${table[nIdx].acc}`;
    const isPlaying = Boolean(tunerOsc && tunerActiveToneMidi === s.midi && tunerActiveToneLabel === s.label);
    const isActive = activeStringLabel && activeStringLabel === s.label;
    const isTuned = tunerTunedStrings.has(s.label);
    const classes = [
      "tuner-string-btn",
      isPlaying ? "is-playing" : "",
      isActive ? "is-active" : "",
      isTuned ? "is-tuned" : ""
    ].filter(Boolean).join(" ");
    return `<button type="button" class="${classes}" data-string-label="${s.label}" onclick="toggleTunerStringTone(${s.midi}, '${s.label}')" title="Escuchar cuerda ${s.label} (${noteText}${oct})"><span>${noteText}</span><span class="ts-num">${s.label}</span></button>`;
  }).join("");
}

function cycleTunerInstrument() {
  tunerInstIndex = (tunerInstIndex + 1) % TUNER_INSTRUMENTS.length;
  tunerTunedStrings.clear();
  if (tunerOsc && tunerActiveToneLabel) {
    stopTunerForkTone();
  }
  renderTunerInstrumentIcon();
  renderTunerStringsRow();
  saveClipTunerSettings();
}

function toggleTunerPopover(e) {
  if (e) e.stopPropagation();
  document.getElementById("metronomePopover")?.classList.add("hidden");
  closePerformerListenPopover();
  document.getElementById("bookmarksPopover")?.classList.add("hidden");
  syncListenChipActiveState();
  const pop = document.getElementById("tunerPopover");
  if (!pop) return;

  const willOpen = pop.classList.contains("hidden");
  if (willOpen) {
    if (typeof metroIsPlaying !== "undefined" && metroIsPlaying && typeof toggleMetronomePlay === "function") {
      toggleMetronomePlay();
    }
    if (typeof stopReferenceAudioPlayback === "function") {
      stopReferenceAudioPlayback();
    }
    pop.classList.remove("hidden");
    document.getElementById("tunerLiveChip")?.classList.add("active");
    tunerTunedStrings.clear();
    renderTunerStringsRow();
    startClipTunerListening();
  } else {
    closeTunerPopoverAndStop();
  }
}

function closeTunerPopoverAndStop() {
  tunerStarting = false;
  const pop = document.getElementById("tunerPopover");
  if (pop) pop.classList.add("hidden");
  stopClipTunerListening();
  stopTunerForkTone();
  tunerTunedStrings.clear();
  document.getElementById("tunerLiveChip")?.classList.remove("active");
  const chipLbl = document.getElementById("tunerChipLabel");
  if (chipLbl) chipLbl.textContent = `${tunerHz}`;
}

function playTunerReferenceTone(midi, stringLabel = "") {
  const ctx = getPerformerAudioCtx();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => {});
  }
  stopTunerForkTone(true);

  const freq = getMidiFrequency(midi);
  const now = ctx.currentTime;

  const master = ctx.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.linearRampToValueAtTime(0.18, now + 0.035);
  master.connect(ctx.destination);

  const osc = ctx.createOscillator();
  const g1 = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freq, now);
  g1.gain.setValueAtTime(freq < 130 ? 0.68 : 0.86, now);
  osc.connect(g1);
  g1.connect(master);

  // 2º armónico cálido para que suene claro en tablets y celulares
  const harmOsc = ctx.createOscillator();
  const g2 = ctx.createGain();
  harmOsc.type = "triangle";
  harmOsc.frequency.setValueAtTime(freq * 2, now);
  g2.gain.setValueAtTime(freq < 130 ? 0.34 : 0.16, now);
  harmOsc.connect(g2);
  g2.connect(master);

  // 3º armónico sutil en notas graves (Bajo / Chelo / 6ª guitarra) para presencia en bocina pequeña
  let subHarmOsc = null;
  if (freq < 170) {
    subHarmOsc = ctx.createOscillator();
    const g3 = ctx.createGain();
    subHarmOsc.type = "sine";
    subHarmOsc.frequency.setValueAtTime(freq * 3, now);
    g3.gain.setValueAtTime(0.14, now);
    subHarmOsc.connect(g3);
    g3.connect(master);
    subHarmOsc.start(now);
  }

  osc.start(now);
  harmOsc.start(now);

  tunerOsc = osc;
  tunerHarmonicOsc = harmOsc;
  tunerSubHarmonicOsc = subHarmOsc;
  tunerToneMasterGain = master;
  tunerActiveToneMidi = midi;
  tunerActiveToneLabel = stringLabel;

  document.getElementById("btnTunerFork")?.classList.toggle("active", !stringLabel && midi === 69);
  setTunerMicDotState("tone", "Emitiendo tono de referencia");
  renderTunerStringsRow(stringLabel);
  showTunerForkVisualFeedback();
}

function toggleTunerForkTone() {
  if (tunerOsc && tunerActiveToneMidi === 69 && !tunerActiveToneLabel) {
    stopTunerForkTone();
    return;
  }
  playTunerReferenceTone(69, "");
}

function toggleTunerStringTone(midi, label) {
  if (tunerOsc && tunerActiveToneMidi === midi && tunerActiveToneLabel === label) {
    stopTunerForkTone();
    return;
  }
  playTunerReferenceTone(midi, label);
}

function stopTunerForkTone(immediate = false) {
  const ctx = getPerformerAudioCtx();
  const oldOsc = tunerOsc;
  const oldHarm = tunerHarmonicOsc;
  const oldSub = tunerSubHarmonicOsc;
  const oldGain = tunerToneMasterGain;

  tunerOsc = null;
  tunerHarmonicOsc = null;
  tunerSubHarmonicOsc = null;
  tunerToneMasterGain = null;
  tunerActiveToneMidi = null;
  tunerActiveToneLabel = "";

  if (oldGain && ctx && !immediate) {
    try {
      const now = ctx.currentTime;
      oldGain.gain.cancelScheduledValues(now);
      oldGain.gain.setValueAtTime(Math.max(0.0001, oldGain.gain.value), now);
      oldGain.gain.linearRampToValueAtTime(0.0001, now + 0.03);
      setTimeout(() => {
        try { oldOsc?.stop(); oldOsc?.disconnect(); } catch (_) {}
        try { oldHarm?.stop(); oldHarm?.disconnect(); } catch (_) {}
        try { oldSub?.stop(); oldSub?.disconnect(); } catch (_) {}
        try { oldGain?.disconnect(); } catch (_) {}
      }, 45);
    } catch (_) {
      try { oldOsc?.stop(); oldOsc?.disconnect(); } catch (_) {}
      try { oldHarm?.stop(); oldHarm?.disconnect(); } catch (_) {}
      try { oldSub?.stop(); oldSub?.disconnect(); } catch (_) {}
      try { oldGain?.disconnect(); } catch (_) {}
    }
  } else {
    try { oldOsc?.stop(); oldOsc?.disconnect(); } catch (_) {}
    try { oldHarm?.stop(); oldHarm?.disconnect(); } catch (_) {}
    try { oldSub?.stop(); oldSub?.disconnect(); } catch (_) {}
    try { oldGain?.disconnect(); } catch (_) {}
  }

  document.getElementById("btnTunerFork")?.classList.remove("active");
  renderTunerStringsRow();
  if (tunerListening) {
    setTunerMicDotState("live", "Micrófono activo");
    renderClipTunerDisplay({ idle: true });
  }
}

function showTunerForkVisualFeedback() {
  const midi = tunerActiveToneMidi !== null ? tunerActiveToneMidi : 69;
  const freq = getMidiFrequency(midi);
  const parts = getTunerNoteParts(midi);
  renderClipTunerDisplay({
    noteLetter: parts.letter,
    noteAcc: parts.acc,
    noteOct: String(parts.octave),
    cents: 0,
    needleCents: 0,
    freq,
    stringLabel: tunerActiveToneLabel || findClosestInstrumentStringLabel(midi),
    isToneRef: true
  });
}

function findClosestInstrumentStringLabel(detectedMidi) {
  const inst = TUNER_INSTRUMENTS[tunerInstIndex] || TUNER_INSTRUMENTS[0];
  if (!inst.strings || inst.strings.length === 0) return "";
  let best = null;
  let minDiff = Infinity;
  for (const s of inst.strings) {
    const diff = Math.abs(detectedMidi - s.midi);
    if (diff < minDiff) {
      minDiff = diff;
      best = s;
    }
  }
  return best && minDiff <= 3 ? best.label : "";
}

function updateTunerNeedleVisual(needleCents, active) {
  const needle = document.getElementById("tunerNeedle");
  const flatEl = document.getElementById("tunerDirFlat");
  const sharpEl = document.getElementById("tunerDirSharp");
  if (!needle) return;

  if (!active) {
    needle.style.left = "50%";
    needle.className = "tuner-needle";
    flatEl?.classList.remove("is-cue", "is-cue-far");
    sharpEl?.classList.remove("is-cue", "is-cue-far");
    return;
  }

  const clamped = Math.max(-50, Math.min(50, needleCents));
  const pct = 50 + (clamped / 50) * 46;
  needle.style.left = `${pct.toFixed(2)}%`;

  const absC = Math.abs(clamped);
  const stateCls = absC <= 2.2 ? "state-ok" : absC <= 12 ? "state-warn" : "state-far";
  needle.className = `tuner-needle is-active ${stateCls}`;

  flatEl?.classList.remove("is-cue", "is-cue-far");
  sharpEl?.classList.remove("is-cue", "is-cue-far");
  if (clamped < -2.2) {
    flatEl?.classList.add(clamped < -15 ? "is-cue-far" : "is-cue");
  } else if (clamped > 2.2) {
    sharpEl?.classList.add(clamped > 15 ? "is-cue-far" : "is-cue");
  }
}

function updateTunerSignalBar(rms) {
  const fill = document.getElementById("tunerSignalFill");
  if (!fill) return;
  const level = Math.max(0, Math.min(100, Math.round(Math.pow(Math.min(1, rms * 14), 0.65) * 100)));
  fill.style.width = `${level}%`;
}

function renderClipTunerDisplay({ noteLetter, noteAcc, noteOct, cents, needleCents, freq, stringLabel, idle = false, stale = false, statusMessage = "", isToneRef = false }) {
  const screen = document.getElementById("tunerClipScreen");
  const mainNote = document.getElementById("tunerMainNote");
  const accEl = document.getElementById("tunerNoteAcc");
  const octEl = document.getElementById("tunerNoteOct");
  const badgeEl = document.getElementById("tunerStringBadge");
  const subEl = document.getElementById("tunerCentsSub");

  if (idle) {
    screen?.classList.remove("is-in-tune", "is-stale");
    if (mainNote) mainNote.textContent = "—";
    if (accEl) accEl.textContent = "";
    if (octEl) octEl.textContent = "";
    if (badgeEl) badgeEl.textContent = "";
    if (subEl) subEl.textContent = statusMessage || `Escuchando · La ${tunerHz} Hz`;
    updateTunerNeedleVisual(0, false);
    updateTunerSignalBar(0);
    return;
  }

  const inTune = Math.abs(cents) <= 2.2;
  screen?.classList.toggle("is-in-tune", inTune && !stale);
  screen?.classList.toggle("is-stale", Boolean(stale));
  if (mainNote) mainNote.textContent = noteLetter;
  if (accEl) accEl.textContent = noteAcc || "";
  if (octEl) octEl.textContent = noteOct || "";
  if (badgeEl) badgeEl.textContent = stringLabel || "";

  if (isToneRef) {
    if (subEl) subEl.textContent = `${freq.toFixed(1)} Hz · Referencia`;
  } else {
    const absVal = Math.abs(cents);
    const formattedCents = absVal < 0.35 ? "0.0" : (cents > 0 ? `+${cents.toFixed(1)}` : cents.toFixed(1));
    const dirLabel = inTune ? "Afinado" : cents < 0 ? "♭" : "♯";
    if (subEl) subEl.textContent = `${freq.toFixed(1)} Hz · ${formattedCents}c ${dirLabel}`;
  }

  updateTunerNeedleVisual(typeof needleCents === "number" ? needleCents : cents, !stale);
}

// Algoritmo YIN (CMNDF) de alta precisión con pre-limpieza DC, puerta con histéresis
// y refinamiento exacto + interpolación parabólica (< 0.1 cents)
function detectPitchYin(buf, sampleRate) {
  const size = buf.length;
  // 1. Calcular media (DC offset) y RMS real
  let mean = 0;
  for (let i = 0; i < size; i++) mean += buf[i];
  mean /= size;

  let sumSq = 0;
  for (let i = 0; i < size; i++) {
    const v = buf[i] - mean;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / size);

  // Puerta de ruido con histéresis: entra a 0.0065 y sigue el sustain puro hasta 0.0028
  const gateThreshold = tunerSignalActive ? 0.0028 : 0.0065;
  if (rms < gateThreshold) {
    tunerSignalActive = false;
    return { freq: -1, rms, confidence: 0 };
  }
  tunerSignalActive = true;

  // Ventana W=2048 sobre buffer de 8192 -> soporta desde ~28 Hz (Si0 bajo) hasta ~2200 Hz (Do7)
  const W = Math.min(2048, Math.floor(size / 2));
  const minLag = Math.max(12, Math.floor(sampleRate / 2200));
  const maxLag = Math.min(size - W - 2, Math.ceil(sampleRate / 28));
  if (maxLag <= minLag + 6) return { freq: -1, rms, confidence: 0 };

  if (!tunerYinBuffer || tunerYinBuffer.length <= maxLag + 2) {
    tunerYinBuffer = new Float32Array(maxLag + 4);
  }
  const cmndf = tunerYinBuffer;
  cmndf[0] = 1;

  let runningSum = 0;
  // Acumular primero 1..minLag-1 de forma rápida para normalización CMNDF real
  for (let tau = 1; tau < minLag; tau++) {
    let diff = 0;
    for (let j = 0; j < W; j += 2) {
      const d = buf[j] - buf[j + tau];
      diff += d * d;
    }
    runningSum += diff * 2;
    cmndf[tau] = 1;
  }

  let bestTau = -1;
  let globalMinVal = 1;
  let globalMinTau = -1;
  const threshold = 0.14;

  for (let tau = minLag; tau <= maxLag; tau++) {
    const step = tau <= 200 ? 1 : 2;
    let diff = 0;
    for (let j = 0; j < W; j += step) {
      const d = buf[j] - buf[j + tau];
      diff += d * d;
    }
    if (step === 2) diff *= 2;
    runningSum += diff;
    const val = runningSum > 1e-10 ? (diff * tau) / runningSum : 1;
    cmndf[tau] = val;

    if (val < globalMinVal) {
      globalMinVal = val;
      globalMinTau = tau;
    }

    if (bestTau === -1 && val < threshold) {
      // Descender hasta el fondo exacto del valle local
      if (tau > minLag && val > cmndf[tau - 1]) {
        bestTau = tau - 1;
      }
    }
  }

  if (bestTau === -1 && globalMinTau !== -1) {
    // Si cruzó el umbral justo en el último punto o quedó cerca con buena claridad (< 0.24)
    if (globalMinVal < 0.24) {
      bestTau = globalMinTau;
    }
  }

  if (bestTau === -1) {
    return { freq: -1, rms, confidence: 0 };
  }

  // Refinar exactamente [bestTau - 2 .. bestTau + 2] con paso 1 (sin submuestreo)
  const calcExactDiff = (t) => {
    let diff = 0;
    for (let j = 0; j < W; j++) {
      const d = buf[j] - buf[j + t];
      diff += d * d;
    }
    return diff;
  };

  let refinedTau = bestTau;
  let minExact = Infinity;
  const dVals = {};
  for (let t = Math.max(minLag, bestTau - 2); t <= Math.min(maxLag, bestTau + 2); t++) {
    const v = calcExactDiff(t);
    dVals[t] = v;
    if (v < minExact) {
      minExact = v;
      refinedTau = t;
    }
  }

  let betterTau = refinedTau;
  if (dVals[refinedTau - 1] !== undefined && dVals[refinedTau + 1] !== undefined) {
    const s0 = dVals[refinedTau - 1];
    const s1 = dVals[refinedTau];
    const s2 = dVals[refinedTau + 1];
    const denom = 2 * (2 * s1 - s2 - s0);
    if (Math.abs(denom) > 1e-9) {
      const delta = (s2 - s0) / denom;
      if (Math.abs(delta) < 1) {
        betterTau += delta;
      }
    }
  }

  const freq = sampleRate / betterTau;
  if (!Number.isFinite(freq) || freq < 27 || freq > 2200) {
    return { freq: -1, rms, confidence: 0 };
  }
  return { freq, rms, confidence: Math.max(0, 1 - cmndf[bestTau]) };
}

let tunerStarting = false;

async function startClipTunerListening() {
  renderClipTunerDisplay({ idle: true, statusMessage: "Activando micrófono…" });
  setTunerMicDotState("", "Activando micrófono…");
  if (tunerListening || tunerStarting) return;
  tunerStarting = true;

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    tunerStarting = false;
    setTunerMicDotState("error", "Micrófono no disponible en este navegador");
    renderClipTunerDisplay({ idle: true, statusMessage: "Sin micrófono · Usa el diapasón" });
    return;
  }

  try {
    const ctx = getPerformerAudioCtx();
    if (!ctx) {
      tunerStarting = false;
      return;
    }
    if (ctx.state === "suspended") {
      await ctx.resume().catch(() => {});
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        autoGainControl: false,
        noiseSuppression: false
      }
    });
    tunerStarting = false;
    if (tunerMicStream && tunerMicStream !== stream) {
      tunerMicStream.getTracks().forEach((t) => t.stop());
    }
    tunerMicStream = stream;

    const pop = document.getElementById("tunerPopover");
    if (!pop || pop.classList.contains("hidden")) {
      stopClipTunerListening();
      return;
    }

    // Cadena de pre-filtrado analógico: elimina retumbo grave (<28Hz) y siseo agudo (>2400Hz)
    tunerMicSource = ctx.createMediaStreamSource(tunerMicStream);
    tunerHpFilter = ctx.createBiquadFilter();
    tunerHpFilter.type = "highpass";
    tunerHpFilter.frequency.value = 28;
    tunerHpFilter.Q.value = 0.707;

    tunerLpFilter = ctx.createBiquadFilter();
    tunerLpFilter.type = "lowpass";
    tunerLpFilter.frequency.value = 2400;
    tunerLpFilter.Q.value = 0.707;

    tunerAnalyser = ctx.createAnalyser();
    tunerAnalyser.fftSize = 8192;
    tunerAnalyser.smoothingTimeConstant = 0;
    tunerTimeBuffer = new Float32Array(tunerAnalyser.fftSize);

    tunerMicSource.connect(tunerHpFilter);
    tunerHpFilter.connect(tunerLpFilter);
    tunerLpFilter.connect(tunerAnalyser);

    tunerListening = true;
    tunerSignalActive = false;
    tunerSmoothedFreq = 0;
    tunerRecentFreqBuffer = [];
    tunerStableMidi = null;
    tunerSmoothedCents = 0;
    tunerNeedleCents = 0;
    tunerLastDetectTime = 0;
    tunerLastTextRenderTime = 0;
    tunerLastSignalTime = 0;
    tunerInTuneSince = 0;

    setTunerMicDotState("live", "Micrófono activo");
    renderClipTunerDisplay({ idle: true });

    const updatePitchLoop = () => {
      if (!tunerListening || !tunerAnalyser) return;

      if (tunerOsc) {
        showTunerForkVisualFeedback();
        tunerRafId = requestAnimationFrame(updatePitchLoop);
        return;
      }

      const now = performance.now();

      // Ejecutar detección YIN cada ~32 ms (~31 Hz), interpolando la aguja a 60 fps
      if (now - tunerLastDetectTime >= 32) {
        tunerLastDetectTime = now;
        tunerAnalyser.getFloatTimeDomainData(tunerTimeBuffer);
        const { freq: detected, rms } = detectPitchYin(tunerTimeBuffer, ctx.sampleRate);
        updateTunerSignalBar(rms);

        if (detected > 0) {
          // 1. Mediana móvil de 5 muestras para descartar picos aislados o saltos de octava
          tunerRecentFreqBuffer.push(detected);
          if (tunerRecentFreqBuffer.length > 5) {
            tunerRecentFreqBuffer.shift();
          }
          const sorted = [...tunerRecentFreqBuffer].sort((a, b) => a - b);
          const medianFreq = sorted[Math.floor(sorted.length / 2)];

          // 2. Suavizado adaptativo: rápido al cambiar de cuerda (> 0.9 semitonos), firme al ajustar clavija
          const semitoneJump = tunerSmoothedFreq > 0 ? Math.abs(12 * Math.log2(medianFreq / tunerSmoothedFreq)) : 99;
          if (tunerSmoothedFreq === 0 || semitoneJump > 0.9) {
            tunerSmoothedFreq = medianFreq;
          } else {
            tunerSmoothedFreq = tunerSmoothedFreq * 0.76 + medianFreq * 0.24;
          }

          // 3. Histéresis de nota MIDI (+-58 cents para cambiar de nota)
          const exactMidi = 69 + 12 * Math.log2(tunerSmoothedFreq / tunerHz);
          if (tunerStableMidi === null || Math.abs(exactMidi - tunerStableMidi) > 0.58) {
            tunerStableMidi = Math.round(exactMidi);
            tunerSmoothedCents = (exactMidi - tunerStableMidi) * 100;
            tunerInTuneSince = 0;
          } else {
            const rawCents = (exactMidi - tunerStableMidi) * 100;
            tunerSmoothedCents = tunerSmoothedCents * 0.74 + rawCents * 0.26;
          }

          tunerLastSignalTime = now;

          // Confirmación de cuerda afinada tras 260ms continuos dentro de ±2.2 cents
          const activeStr = findClosestInstrumentStringLabel(tunerStableMidi);
          if (Math.abs(tunerSmoothedCents) <= 2.2) {
            if (tunerInTuneSince === 0) tunerInTuneSince = now;
            if (activeStr && now - tunerInTuneSince >= 260 && !tunerTunedStrings.has(activeStr)) {
              tunerTunedStrings.add(activeStr);
              renderTunerStringsRow(activeStr);
            }
          } else {
            tunerInTuneSince = 0;
          }

          // Actualizar lectura textual cada ~65 ms para lectura serena sin parpadeo
          if (now - tunerLastTextRenderTime >= 65) {
            tunerLastTextRenderTime = now;
            const parts = getTunerNoteParts(tunerStableMidi);
            renderTunerStringsRow(activeStr);
            renderClipTunerDisplay({
              noteLetter: parts.letter,
              noteAcc: parts.acc,
              noteOct: String(parts.octave),
              cents: Math.max(-50, Math.min(50, tunerSmoothedCents)),
              needleCents: tunerNeedleCents,
              freq: tunerSmoothedFreq,
              stringLabel: activeStr
            });
          }
        } else if (tunerLastSignalTime > 0) {
          const silentMs = now - tunerLastSignalTime;
          if (silentMs > 1800) {
            tunerRecentFreqBuffer = [];
            tunerSmoothedFreq = 0;
            tunerStableMidi = null;
            tunerSmoothedCents = 0;
            tunerLastSignalTime = 0;
            tunerInTuneSince = 0;
            renderTunerStringsRow("");
            renderClipTunerDisplay({ idle: true });
          } else if (silentMs > 850 && tunerStableMidi !== null) {
            const parts = getTunerNoteParts(tunerStableMidi);
            renderClipTunerDisplay({
              noteLetter: parts.letter,
              noteAcc: parts.acc,
              noteOct: String(parts.octave),
              cents: Math.max(-50, Math.min(50, tunerSmoothedCents)),
              needleCents: tunerNeedleCents,
              freq: tunerSmoothedFreq,
              stringLabel: findClosestInstrumentStringLabel(tunerStableMidi),
              stale: true
            });
          }
        }
      }

      // Interpolación fluida de la aguja a 60 fps cuando hay señal activa
      if (tunerLastSignalTime > 0 && now - tunerLastSignalTime <= 850) {
        tunerNeedleCents += (tunerSmoothedCents - tunerNeedleCents) * 0.28;
        updateTunerNeedleVisual(tunerNeedleCents, true);
      }

      tunerRafId = requestAnimationFrame(updatePitchLoop);
    };

    tunerRafId = requestAnimationFrame(updatePitchLoop);
  } catch (err) {
    tunerStarting = false;
    setTunerMicDotState("error", "Permiso de micrófono requerido");
    const denied = err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError");
    renderClipTunerDisplay({
      idle: true,
      statusMessage: denied ? "Permite el micrófono o usa el diapasón" : "Micrófono no disponible · Usa el diapasón"
    });
  }
}

function stopClipTunerListening() {
  tunerStarting = false;
  tunerListening = false;
  tunerSignalActive = false;
  if (tunerRafId) {
    cancelAnimationFrame(tunerRafId);
    tunerRafId = null;
  }
  try { tunerMicSource?.disconnect(); } catch (_) {}
  try { tunerHpFilter?.disconnect(); } catch (_) {}
  try { tunerLpFilter?.disconnect(); } catch (_) {}
  tunerMicSource = null;
  tunerHpFilter = null;
  tunerLpFilter = null;
  if (tunerMicStream) {
    tunerMicStream.getTracks().forEach((t) => t.stop());
    tunerMicStream = null;
  }
  tunerAnalyser = null;
  tunerSmoothedFreq = 0;
  tunerRecentFreqBuffer = [];
  tunerStableMidi = null;
  tunerSmoothedCents = 0;
  tunerNeedleCents = 0;
  tunerLastSignalTime = 0;
  tunerInTuneSince = 0;
  setTunerMicDotState("", "Micrófono inactivo");
}

function toggleImportMenu(e) {
  if (e) e.stopPropagation();
  document.getElementById("importPdfMenu")?.classList.toggle("hidden");
}

function triggerSinglePdfImport() {
  document.getElementById("importPdfMenu")?.classList.add("hidden");
  document.getElementById("realPdfFileInput")?.click();
}

// ==========================================================================
// BLOQUE 3: ESCANEO INTELIGENTE DE CARPETAS (ESCRITORIO / ANDROID / iOS)
// ==========================================================================
let pendingFolderImportState = null;
const FOLDER_SCAN_MAX_DEPTH = 8;
const FOLDER_SCAN_MAX_FILES = 500;
const PWA_SHARE_INBOX_CACHE = "cadenza-share-inbox-v1";

function getFolderImportCapabilities() {
  const ua = navigator.userAgent || "";
  const isIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (navigator.platform === "MacIntel" && Number(navigator.maxTouchPoints || 0) > 1);
  const hasDirectoryPicker = typeof window.showDirectoryPicker === "function";
  const probe = document.createElement("input");
  const hasWebkitDirectory = "webkitdirectory" in probe;
  return { isIOS, hasDirectoryPicker, hasWebkitDirectory };
}

async function scanDirectoryHandleForPdfs(dirHandle) {
  const files = [];
  const subfolderMap = new WeakMap();
  let subfolderCount = 0;
  let truncated = false;

  async function walk(handle, depth = 0, relPath = "") {
    if (!handle || depth > FOLDER_SCAN_MAX_DEPTH) return;
    for await (const [, entry] of handle.entries()) {
      if (files.length >= FOLDER_SCAN_MAX_FILES) {
        truncated = true;
        return;
      }
      if (entry.kind === "file") {
        if (entry.name.toLowerCase().endsWith(".pdf")) {
          try {
            const file = await entry.getFile();
            if (file) {
              if (relPath) subfolderMap.set(file, relPath);
              files.push(file);
            }
          } catch (_) {}
        }
      } else if (entry.kind === "directory") {
        subfolderCount++;
        const nextRel = relPath ? `${relPath}/${entry.name}` : entry.name;
        await walk(entry, depth + 1, nextRel);
      }
    }
  }

  await walk(dirHandle, 0, "");
  return {
    folderName: dirHandle?.name || "Carpeta",
    files,
    subfolderMap,
    subfolderCount,
    truncated
  };
}

function openIosFolderFallbackModal() {
  const backdrop = document.getElementById("pdfFolderPreviewBackdrop");
  const titleEl = document.getElementById("pdfFolderModalTitle");
  const subEl = document.getElementById("pdfFolderModalSub");
  const previewBody = document.getElementById("pdfFolderPreviewBody");
  const iosBody = document.getElementById("pdfFolderIosBody");
  if (!backdrop) {
    document.getElementById("realPdfFileInput")?.click();
    return;
  }
  pendingFolderImportState = null;
  if (titleEl) titleEl.textContent = "Importar desde carpetas en iPad / iPhone";
  if (subEl) subEl.textContent = "Selección múltiple directa desde la app Archivos.";
  if (previewBody) previewBody.classList.add("hidden");
  if (iosBody) iosBody.classList.remove("hidden");
  backdrop.classList.remove("hidden");
}

function triggerMultiPdfFromIosFolderFallback() {
  closePdfFolderPreviewModal();
  document.getElementById("realPdfFileInput")?.click();
}

function buildFastFolderDuplicateSets() {
  const rawNames = new Set();
  const titles = new Set();
  if (Array.isArray(scores)) {
    for (let i = 0; i < scores.length; i++) {
      const s = scores[i];
      if (!s || !s.isRealPdf) continue;
      if (s.rawFilename) rawNames.add(String(s.rawFilename).trim().toLowerCase());
      if (s.title) titles.add(String(s.title).trim().toLowerCase());
    }
  }
  return { rawNames, titles };
}

function showPdfFolderScanningState(folderName) {
  const backdrop = document.getElementById("pdfFolderPreviewBackdrop");
  if (!backdrop) return;
  const titleEl = document.getElementById("pdfFolderModalTitle");
  const subEl = document.getElementById("pdfFolderModalSub");
  const previewBody = document.getElementById("pdfFolderPreviewBody");
  const iosBody = document.getElementById("pdfFolderIosBody");
  const statsRow = document.getElementById("pdfFolderStatsRow");
  const warnEl = document.getElementById("pdfFolderSpaceWarn");
  const listEl = document.getElementById("pdfFolderSampleList");
  const confirmBtn = document.getElementById("btnConfirmFolderImport");

  if (titleEl) titleEl.textContent = String(folderName || "Carpeta").trim() || "Carpeta";
  if (subEl) subEl.textContent = "Leyendo archivos PDF de esta carpeta...";
  if (iosBody) iosBody.classList.add("hidden");
  if (previewBody) previewBody.classList.remove("hidden");
  if (statsRow) statsRow.innerHTML = `<span class="pdf-folder-stat-pill">Escaneando...</span>`;
  if (warnEl) {
    warnEl.textContent = "";
    warnEl.classList.add("hidden");
  }
  if (listEl) {
    listEl.innerHTML = `<div class="pdf-folder-more">Preparando lista de partituras...</div>`;
  }
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "Leyendo...";
  }
  backdrop.classList.remove("hidden");
}

async function openPdfFolderPreviewModal({ folderName, files, subfolderMap = null, subfolderCount = 0, truncated = false }) {
  const backdrop = document.getElementById("pdfFolderPreviewBackdrop");
  if (!backdrop || !files || files.length === 0) {
    if (files && files.length > 0) await handleRealPdfUpload(files);
    return;
  }

  const cleanFolder = String(folderName || "Carpeta").trim() || "Carpeta";
  const dupSets = buildFastFolderDuplicateSets();
  let totalBytes = 0;
  let likelyDuplicates = 0;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    totalBytes += Number(f?.size) || 0;
    const rawLower = String(f?.name || "").trim().toLowerCase();
    if (rawLower && dupSets.rawNames.has(rawLower)) {
      likelyDuplicates++;
    } else if (dupSets.titles.size > 0) {
      const inferred = inferMusicMetadataFromFilename(f.name);
      const tLower = String(inferred?.title || "").trim().toLowerCase();
      if (tLower && dupSets.titles.has(tLower)) likelyDuplicates++;
    }
  }

  const stateToken = { folderName: cleanFolder, files };
  pendingFolderImportState = stateToken;

  const titleEl = document.getElementById("pdfFolderModalTitle");
  const subEl = document.getElementById("pdfFolderModalSub");
  const previewBody = document.getElementById("pdfFolderPreviewBody");
  const iosBody = document.getElementById("pdfFolderIosBody");
  const statsRow = document.getElementById("pdfFolderStatsRow");
  const warnEl = document.getElementById("pdfFolderSpaceWarn");
  const listEl = document.getElementById("pdfFolderSampleList");
  const progCheck = document.getElementById("pdfFolderAddToProgCheck");
  const progLabel = document.getElementById("pdfFolderAddToProgLabel");
  const confirmBtn = document.getElementById("btnConfirmFolderImport");

  if (titleEl) titleEl.textContent = cleanFolder;
  if (subEl) {
    subEl.textContent = truncated
      ? `Mostrando los primeros ${files.length} PDFs encontrados en esta carpeta.`
      : "Revisa el resumen antes de importar a tu biblioteca.";
  }
  if (iosBody) iosBody.classList.add("hidden");
  if (previewBody) previewBody.classList.remove("hidden");

  if (statsRow) {
    const parts = [
      `<span class="pdf-folder-stat-item">${files.length} ${files.length === 1 ? "partitura" : "partituras"}</span>`,
      `<span class="pdf-folder-stat-item">${escapeHtmlSafe(formatStorageBytes(totalBytes))}</span>`
    ];
    if (subfolderCount > 0) {
      parts.push(`<span>${subfolderCount} ${subfolderCount === 1 ? "subcarpeta" : "subcarpetas"}</span>`);
    }
    if (likelyDuplicates > 0) {
      parts.push(
        `<span class="pdf-folder-stat-dup">${likelyDuplicates} ${likelyDuplicates === 1 ? "ya en biblioteca" : "ya en biblioteca"}</span>`
      );
    }
    statsRow.innerHTML = parts.join(`<span class="pdf-folder-stat-dot" aria-hidden="true">·</span>`);
  }

  if (warnEl) {
    warnEl.textContent = "";
    warnEl.classList.add("hidden");
  }

  if (listEl) {
    const padDigits = files.length >= 100 ? 3 : 2;
    listEl.innerHTML = files
      .map((f, idx) => {
        let sub = "";
        if (subfolderMap && typeof subfolderMap.get === "function") {
          sub = subfolderMap.get(f) || "";
        } else if (f.webkitRelativePath && f.webkitRelativePath.includes("/")) {
          const segs = f.webkitRelativePath.split("/").filter(Boolean);
          if (segs.length > 2) sub = segs.slice(1, -1).join(" / ");
        }
        const num = String(idx + 1).padStart(padDigits, "0");
        return `
          <div class="pdf-folder-item">
            <span class="pdf-folder-item-idx">${num}</span>
            <span class="pdf-folder-item-info">
              <span class="pdf-folder-item-name">${escapeHtmlSafe(f.name)}</span>
              ${sub ? `<span class="pdf-folder-item-sub">${escapeHtmlSafe(sub)}</span>` : ""}
            </span>
            <span class="pdf-folder-item-size">${escapeHtmlSafe(formatStorageBytes(f.size))}</span>
          </div>`;
      })
      .join("");
    listEl.scrollTop = 0;
  }

  if (progCheck) progCheck.checked = files.length >= 2;
  if (progLabel) {
    progLabel.textContent = `Agrupar en el Programa "${cleanFolder}"`;
  }
  if (confirmBtn) {
    confirmBtn.disabled = false;
    confirmBtn.textContent = `Importar ${files.length} ${files.length === 1 ? "PDF" : "PDFs"}`;
  }

  // Abrir al instante sin bloquear esperando el cálculo de cuota de almacenamiento
  backdrop.classList.remove("hidden");

  if (warnEl) {
    getStorageQuotaStatus()
      .then((quota) => {
        if (pendingFolderImportState !== stateToken) return;
        let warnMsg = "";
        if (quota.supported && quota.quota > 0) {
          const projectedRatio = (quota.usage + totalBytes) / quota.quota;
          if (totalBytes > quota.available * 0.95 || projectedRatio >= STORAGE_CRITICAL_RATIO) {
            warnMsg = `Espacio insuficiente: esta carpeta pesa ${formatStorageBytes(totalBytes)} y tienes ${formatStorageBytes(quota.available)} libres. Es posible que no quepan todas las obras.`;
          } else if (projectedRatio >= STORAGE_WARN_RATIO) {
            warnMsg = `Aviso de espacio: tras importar esta carpeta usarás aprox. ${Math.round(projectedRatio * 100)}% del almacenamiento disponible.`;
          }
        }
        if (warnMsg) {
          warnEl.textContent = warnMsg;
          warnEl.classList.remove("hidden");
        }
      })
      .catch(() => {});
  }
}

function closePdfFolderPreviewModal() {
  pendingFolderImportState = null;
  document.getElementById("pdfFolderPreviewBackdrop")?.classList.add("hidden");
  const folderInp = document.getElementById("realPdfFolderInput");
  if (folderInp) folderInp.value = "";
}

async function confirmPdfFolderImport() {
  const state = pendingFolderImportState;
  const addToProg = Boolean(document.getElementById("pdfFolderAddToProgCheck")?.checked);
  closePdfFolderPreviewModal();
  if (!state || !state.files || state.files.length === 0) return;

  await handleRealPdfUpload(state.files, {
    targetProgramName: addToProg ? state.folderName : ""
  });
}

let folderPickerFocusArmed = false;

async function triggerFolderPdfImport() {
  document.getElementById("importPdfMenu")?.classList.add("hidden");
  const caps = getFolderImportCapabilities();

  // 1. Navegadores de escritorio con File System Access API (Chrome / Edge)
  if (caps.hasDirectoryPicker) {
    try {
      const dirHandle = await window.showDirectoryPicker({ mode: "read" });
      showPdfFolderScanningState(dirHandle.name);
      const scan = await scanDirectoryHandleForPdfs(dirHandle);
      if (scan.files.length === 0) {
        closePdfFolderPreviewModal();
        showPilotBanner(`No se encontraron archivos PDF dentro de "${scan.folderName}".`);
        return;
      }
      await openPdfFolderPreviewModal(scan);
      return;
    } catch (err) {
      if (err && err.name === "AbortError") return;
      closePdfFolderPreviewModal();
      // Si el navegador bloquea showDirectoryPicker, caer suavemente a webkitdirectory
    }
  }

  // 2. iPad / iPhone Safari: guía clara con selección múltiple desde Archivos
  if (caps.isIOS) {
    openIosFolderFallbackModal();
    return;
  }

  // 3. Android / Firefox / resto de navegadores con webkitdirectory
  if (caps.hasWebkitDirectory) {
    folderPickerFocusArmed = true;
    const onReturnFocus = () => {
      window.removeEventListener("focus", onReturnFocus);
      if (!folderPickerFocusArmed) return;
      // Dar un breve respiro por si el usuario canceló; si Android está enumerando, avisar
      setTimeout(() => {
        if (!folderPickerFocusArmed) return;
        const inp = document.getElementById("realPdfFolderInput");
        if (inp && inp.files && inp.files.length > 0) {
          showPilotBanner("Leyendo carpeta seleccionada...", { duration: 2500 });
        }
        folderPickerFocusArmed = false;
      }, 280);
    };
    window.addEventListener("focus", onReturnFocus, { once: true });
    document.getElementById("realPdfFolderInput")?.click();
    return;
  }

  // 4. Último fallback: selección múltiple normal
  showPilotBanner("Tu navegador no permite elegir carpetas completas. Selecciona varios PDFs a la vez.");
  document.getElementById("realPdfFileInput")?.click();
}

async function handleRealPdfFolderUpload(fileList) {
  folderPickerFocusArmed = false;
  if (!fileList || fileList.length === 0) {
    showPilotBanner("No se recibieron archivos de esa carpeta. Prueba elegir los PDFs con el botón Importar PDF.");
    const folderInp = document.getElementById("realPdfFolderInput");
    if (folderInp) folderInp.value = "";
    return;
  }
  const all = Array.from(fileList);
  const pdfFiles = all.filter(
    (f) => f && (f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"))
  );
  if (pdfFiles.length === 0) {
    showPilotBanner("No se encontraron archivos PDF dentro de la carpeta seleccionada.");
    const folderInp = document.getElementById("realPdfFolderInput");
    if (folderInp) folderInp.value = "";
    return;
  }

  // Detectar nombre de carpeta y subcarpetas desde webkitRelativePath
  let folderName = "Carpeta importada";
  const subdirs = new Set();
  for (let i = 0; i < pdfFiles.length; i++) {
    const rel = String(pdfFiles[i].webkitRelativePath || "");
    if (rel.includes("/")) {
      const segs = rel.split("/").filter(Boolean);
      if (segs.length >= 2) {
        if (folderName === "Carpeta importada") folderName = segs[0];
        if (segs.length > 2) {
          subdirs.add(segs.slice(1, -1).join("/"));
        }
      }
    }
  }

  await openPdfFolderPreviewModal({
    folderName,
    files: pdfFiles.slice(0, FOLDER_SCAN_MAX_FILES),
    subfolderCount: subdirs.size,
    truncated: pdfFiles.length > FOLDER_SCAN_MAX_FILES
  });
}

// ==========================================================================
// RECEPCIÓN DIRECTA PWA: "COMPARTIR → CADENZA" Y "ABRIR CON CADENZA" (V222)
// ==========================================================================
async function consumePwaSharedPdfInbox() {
  if (typeof caches === "undefined") return;
  try {
    const hasInbox = await caches.has(PWA_SHARE_INBOX_CACHE);
    if (!hasInbox) return;
    const cache = await caches.open(PWA_SHARE_INBOX_CACHE);
    const keys = await cache.keys();
    if (!keys || keys.length === 0) return;

    const incomingFiles = [];
    for (let i = 0; i < keys.length; i++) {
      const req = keys[i];
      const resp = await cache.match(req);
      if (resp) {
        const blob = await resp.blob();
        const rawName = resp.headers.get("X-Cadenza-Filename");
        let fileName = `partitura-compartida-${i + 1}.pdf`;
        if (rawName) {
          try {
            fileName = decodeURIComponent(rawName);
          } catch (_) {
            fileName = rawName;
          }
        }
        const lastModified = Number(resp.headers.get("X-Cadenza-LastModified")) || Date.now();
        incomingFiles.push(new File([blob], fileName, { type: "application/pdf", lastModified }));
      }
      await cache.delete(req);
    }

    if (window.location.search.includes("share_target=")) {
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete("share_target");
        window.history.replaceState({}, "", cleanUrl.toString());
      } catch (_) {}
    }

    if (incomingFiles.length > 0) {
      showPilotBanner(
        incomingFiles.length === 1
          ? `Importando "${incomingFiles[0].name}"...`
          : `Importando ${incomingFiles.length} PDFs compartidos...`
      );
      await handleRealPdfUpload(incomingFiles);
    }
  } catch (_) {}
}

function initPwaIncomingFileHandlers() {
  // 1. Archivos recibidos por "Compartir → Cadenza" (Web Share Target)
  consumePwaSharedPdfInbox();

  // 2. Archivos abiertos por "Abrir con Cadenza" (File Handling API)
  if (window.launchQueue && typeof window.launchQueue.setConsumer === "function") {
    window.launchQueue.setConsumer(async (launchParams) => {
      if (!launchParams || !Array.isArray(launchParams.files) || launchParams.files.length === 0) return;
      const incomingFiles = [];
      for (const fileHandle of launchParams.files) {
        try {
          if (fileHandle && typeof fileHandle.getFile === "function") {
            const f = await fileHandle.getFile();
            if (f && (f.type === "application/pdf" || f.name.toLowerCase().endsWith(".pdf"))) {
              incomingFiles.push(f);
            }
          }
        } catch (_) {}
      }
      if (incomingFiles.length > 0) {
        showPilotBanner(
          incomingFiles.length === 1
            ? `Abriendo "${incomingFiles[0].name}" en Cadenza...`
            : `Importando ${incomingFiles.length} PDFs en Cadenza...`
        );
        await handleRealPdfUpload(incomingFiles);
      }
    });
  }
}

// ==========================================================================
// 6. MENÚ FLOTANTE DISCRETO PARA AGREGAR Y ORDENAR EN PROGRAMA (DRAG & DROP)
// ==========================================================================
let pqTargetScoreIds = [];
let pqSelectedProgId = null;
let pqDraftIds = [];
let pqDragIndex = null;

// Selección múltiple mediante long-press
let multiSelectMode = false;
let selectedScoreIds = new Set();
let longPressTimer = null;
let justTriggeredLongPress = false;

function onScoreCardPointerDown(e, scoreId) {
  if (e.target.closest("button")) return;
  if (multiSelectMode) return;
  cancelScoreLongPress();
  longPressTimer = setTimeout(() => {
    justTriggeredLongPress = true;
    enterMultiSelectMode(scoreId);
  }, 460);
}

function cancelScoreLongPress() {
  if (longPressTimer) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
}

function handleScoreCardClick(scoreId) {
  if (justTriggeredLongPress) {
    justTriggeredLongPress = false;
    return;
  }
  if (multiSelectMode) {
    const id = Number(scoreId);
    if (selectedScoreIds.has(id)) selectedScoreIds.delete(id);
    else selectedScoreIds.add(id);
    updateMultiSelectBar();
    renderLibrary();
    return;
  }
  openScoreById(scoreId, "study");
}

function enterMultiSelectMode(initialScoreId) {
  multiSelectMode = true;
  selectedScoreIds = new Set([Number(initialScoreId)]);
  updateMultiSelectBar();
  renderLibrary();
}

function exitMultiSelectMode() {
  multiSelectMode = false;
  selectedScoreIds.clear();
  document.getElementById("multiSelectBar")?.classList.add("hidden");
  document.getElementById("progQuickPopover")?.classList.add("hidden");
  renderLibrary();
}

function updateMultiSelectBar() {
  const bar = document.getElementById("multiSelectBar");
  const countEl = document.getElementById("multiSelectCount");
  if (!bar || !countEl) return;
  const n = selectedScoreIds.size;
  if (n === 0) {
    exitMultiSelectMode();
    return;
  }
  countEl.textContent = `${n} ${n === 1 ? "seleccionada" : "seleccionadas"}`;
  bar.classList.remove("hidden");
}

async function deleteSelectedScores() {
  const count = selectedScoreIds.size;
  if (count === 0) return;
  const ok = await openCadenzaConfirm({
    title: "Eliminar obras seleccionadas",
    message: `¿Eliminar ${count} ${count === 1 ? "obra seleccionada" : "obras seleccionadas"} de tu biblioteca?`,
    confirmLabel: "Eliminar",
    danger: true
  });
  if (!ok) return;

  const idsToDelete = [...selectedScoreIds];
  for (const id of idsToDelete) {
    const idx = scores.findIndex((s) => s.id === id);
    if (idx !== -1) {
      const target = scores[idx];
      scores.splice(idx, 1);
      if (target.isRealPdf) await deleteRealPdfFromDb(id);
    }
    await purgeScoreReferences(id, { removeAnnotations: false });
  }
  saveFavoritesState();
  saveProgramsState();
  refreshDynamicLibraryFilters();
  renderSetlistDrawer();
  refreshSettingsStorageWidget();
  exitMultiSelectMode();
  showCadenzaToast(
    count === 1 ? "1 obra eliminada de tu biblioteca" : `${count} obras eliminadas de tu biblioteca`,
    { duration: 3000 }
  );
}

function openProgramQuickMenuForSelection(e) {
  if (e) e.stopPropagation();
  const pop = document.getElementById("progQuickPopover");
  const bar = document.getElementById("multiSelectBar");
  if (!pop || selectedScoreIds.size === 0) return;

  pqTargetScoreIds = [...selectedScoreIds];
  pqSelectedProgId = null;
  renderProgQuickListView();
  pop.classList.remove("hidden");

  if (bar) {
    const rect = bar.getBoundingClientRect();
    const popW = Math.min(310, window.innerWidth - 24);
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, window.innerWidth / 2 - popW / 2));
    pop.style.left = `${left}px`;
    pop.style.top = "auto";
    pop.style.bottom = `${window.innerHeight - rect.top + 10}px`;
  }
}

function openProgramQuickMenu(e, scoreId) {
  if (e) e.stopPropagation();
  const pop = document.getElementById("progQuickPopover");
  if (!pop) return;

  pqTargetScoreIds = [Number(scoreId)];
  pqSelectedProgId = null;
  renderProgQuickListView();
  pop.classList.remove("hidden");
  pop.style.bottom = "auto";

  if (e && e.currentTarget) {
    const rect = e.currentTarget.getBoundingClientRect();
    const popW = Math.min(310, window.innerWidth - 24);
    const left = Math.max(12, Math.min(window.innerWidth - popW - 12, rect.left - popW / 2 + rect.width / 2));
    const top = Math.max(12, Math.min(window.innerHeight - 360, rect.bottom + 8));
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
  }
}

function renderProgQuickListView(targetEl, fromWorkMenu = false) {
  const pop = targetEl || document.getElementById("progQuickPopover");
  if (!pop) return;
  const listHtml = programsState.list
    .map(
      (p) => `
      <button class="pq-prog-btn" onclick="selectProgramInQuickMenu('${p.id}', ${fromWorkMenu})">
        <svg viewBox="0 0 24 24" class="v-ico"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1"/><circle cx="4" cy="12" r="1"/><circle cx="4" cy="18" r="1"/></svg>
        <span>${p.name}</span>
      </button>
    `
    )
    .join("");

  const backBtnHtml = fromWorkMenu
    ? `<button class="pq-back-btn" onclick="returnToWorkActionsMenu(event)" title="Regresar" aria-label="Regresar"><svg viewBox="0 0 24 24" class="v-ico"><polyline points="15 18 9 12 15 6"/></svg></button>`
    : "";

  pop.innerHTML = `
    <div class="pq-head">
      ${backBtnHtml}
      <span class="pq-title ${fromWorkMenu ? "pq-title-shifted" : ""}">Programa</span>
    </div>
    <div class="pq-list">${listHtml}</div>
  `;
}

function selectProgramInQuickMenu(progId, fromWorkMenu = false) {
  const prog = programsState.list.find((p) => p.id === progId);
  if (!prog) return;
  pqSelectedProgId = progId;
  pqDraftIds = [...prog.scoreIds];
  pqTargetScoreIds.forEach((sid) => {
    if (sid && !pqDraftIds.includes(sid)) {
      pqDraftIds.push(sid);
    }
  });
  const target = fromWorkMenu ? document.getElementById("workActionsMenu") : document.getElementById("progQuickPopover");
  renderProgQuickOrderView(target, fromWorkMenu);
}

function renderProgQuickOrderView(targetEl, fromWorkMenu = false) {
  const pop = targetEl || document.getElementById("progQuickPopover");
  const prog = programsState.list.find((p) => p.id === pqSelectedProgId);
  if (!pop || !prog) return;

  const validItems = pqDraftIds
    .map((id) => scores.find((s) => s.id === id))
    .filter(Boolean);

  const itemsHtml = validItems
    .map(
      (s, idx) => `
      <div class="pq-work-item ${pqTargetScoreIds.includes(s.id) ? "is-target-work" : ""}"
           data-pq-idx="${idx}"
           onpointerdown="onPqPointerDown(event, ${idx}, ${fromWorkMenu})">
        <svg viewBox="0 0 24 24" class="pq-drag-ico" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="8" y1="7" x2="16" y2="7"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="8" y1="17" x2="16" y2="17"/></svg>
        <span class="pq-work-num">${idx + 1}</span>
        <span class="pq-work-title">${s.clean || s.title}</span>
        <button class="pq-remove-btn" onclick="event.stopPropagation(); removeFromPqDraft(${idx}, ${fromWorkMenu})" onpointerdown="event.stopPropagation()" title="Eliminar del programa" aria-label="Eliminar">−</button>
      </div>
    `
    )
    .join("");

  pop.innerHTML = `
    <div class="pq-head">
      <button class="pq-back-btn" onclick="renderProgQuickListView(${fromWorkMenu ? "document.getElementById('workActionsMenu'), true" : ""})" title="Volver a programas" aria-label="Regresar">
        <svg viewBox="0 0 24 24" class="v-ico"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>
      </button>
      <span class="pq-title">${prog.name}</span>
    </div>
    <div class="pq-list" id="pqOrderList">${itemsHtml}</div>
    <button class="pq-save-btn" onclick="saveProgramQuickOrder(${fromWorkMenu})">Guardar cambios</button>
  `;
}

function removeFromPqDraft(idx, fromWorkMenu = false) {
  if (idx < 0 || idx >= pqDraftIds.length) return;
  pqDraftIds.splice(idx, 1);
  const target = fromWorkMenu ? document.getElementById("workActionsMenu") : document.getElementById("progQuickPopover");
  renderProgQuickOrderView(target, fromWorkMenu);
}

function reorderPqDraft(fromIdx, toIdx, fromWorkMenu = false) {
  if (fromIdx === null || fromIdx === toIdx || fromIdx < 0 || toIdx < 0) return;
  if (fromIdx >= pqDraftIds.length || toIdx >= pqDraftIds.length) return;
  const [moved] = pqDraftIds.splice(fromIdx, 1);
  pqDraftIds.splice(toIdx, 0, moved);
  const target = fromWorkMenu ? document.getElementById("workActionsMenu") : document.getElementById("progQuickPopover");
  renderProgQuickOrderView(target, fromWorkMenu);
}

function onPqDragStart(e, idx) {
  pqDragIndex = idx;
  e.currentTarget.classList.add("dragging");
  if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
}

function onPqDragOver(e, idx) {
  e.preventDefault();
  if (pqDragIndex !== null && pqDragIndex !== idx) {
    e.currentTarget.classList.add("drag-over");
  }
}

function onPqDragLeave(e) {
  e.currentTarget.classList.remove("drag-over");
}

function onPqDrop(e, idx) {
  e.preventDefault();
  e.currentTarget.classList.remove("drag-over");
  reorderPqDraft(pqDragIndex, idx);
  pqDragIndex = null;
}

function onPqDragEnd(e) {
  e.currentTarget.classList.remove("dragging");
  pqDragIndex = null;
}

// Soporte unificado (ratón, dedo y lápiz) para deslizar obras entre niveles con botón flotante 60% transparente
function onPqPointerDown(e, idx, fromWorkMenu = false) {
  startFloatingReorderDrag(e, {
    itemSelector: ".pq-work-item",
    idxAttr: "pqIdx",
    initialIdx: idx,
    onReorder: (from, to) => reorderPqDraft(from, to, fromWorkMenu)
  });
}

function saveProgramQuickOrder(fromWorkMenu = false) {
  const prog = programsState.list.find((p) => p.id === pqSelectedProgId);
  if (!prog) return;
  prog.scoreIds = [...pqDraftIds];
  programsState.activeId = prog.id;
  saveProgramsState();
  renderSetlistDrawer();
  if (fromWorkMenu) closeWorkActionsMenu();
  else document.getElementById("progQuickPopover")?.classList.add("hidden");
  if (multiSelectMode) exitMultiSelectMode();
}

// Gestor global unificado para cerrar menús y popovers al tocar fuera (Fase B - M2)
document.addEventListener("pointerdown", (e) => {
  const isMainControl = e.target.closest(
    ".floating-hud-top, .performer-top-bar, #fountainPenAnchor, .lib-unified-row, .lib-filter-bar, .bottom-nav-dock, #floatingImportFab, #bachGptFab, #btnSettingsDrawer, .work-more-btn"
  );
  // Si el usuario toca sobre el lienzo del visor o áreas de página, permitir cerrar menús emergentes sin bloquear el toque en la partitura
  const isPerformerStageAction = Boolean(
    e.target.closest("#performerStage, #performerSpreadWrap, .invisible-page-zone, .draw-layer, .mold-layer")
  );

  const floatingMenus = [
    { id: "workActionsMenu", trigger: ".work-more-btn", close: () => closeWorkActionsMenu() },
    { id: "setlistItemContextMenu", trigger: ".sl-item-more-btn", close: () => closeSetlistItemContextMenu() },
    { id: "progQuickPopover", trigger: ".add-prog-btn", close: () => document.getElementById("progQuickPopover")?.classList.add("hidden") },
    { id: "sharedFilterMenu", trigger: ".filter-dd-btn", close: () => closeSharedFilterMenu() },
    { id: "progScoreSuggestions", trigger: "#progScoreSearchWrap", close: () => document.getElementById("progScoreSuggestions")?.classList.add("hidden") },
    { id: "importPdfMenu", trigger: "#importPopoverWrap", close: () => document.getElementById("importPdfMenu")?.classList.add("hidden") },
    { id: "settingsDrawer", trigger: "#btnSettingsDrawer", close: () => toggleSettingsDrawer(false) },
    { id: "brushPopover", trigger: "#btnBrushStyle", close: () => document.getElementById("brushPopover")?.classList.add("hidden") },
    { id: "stampPopover", trigger: "#btnStamps", close: () => { if (studyTool !== "stamp") document.getElementById("stampPopover")?.classList.add("hidden"); } },
    { id: "metronomePopover", trigger: "#metroLiveChip", close: () => { document.getElementById("metronomePopover")?.classList.add("hidden"); if (activePerformerContext === "rehearse") { activePerformerContext = "read"; syncPerformerContextButtonsUI(); } } },
    { id: "tunerPopover", trigger: "#tunerLiveChip", close: () => closeTunerPopoverAndStop() },
    { id: "performerListenPopover", trigger: "#listenLiveChip", close: () => closePerformerListenPopover() },
    { id: "bookmarksPopover", trigger: "#bookmarkStarWrap", close: () => document.getElementById("bookmarksPopover")?.classList.add("hidden") },
    { id: "layoutOptionsPopover", trigger: "#layoutOptionsWrap", close: () => document.getElementById("layoutOptionsPopover")?.classList.add("hidden") },
    { id: "smartFontPopover", trigger: "#btnSmartText", close: () => document.getElementById("smartFontPopover")?.classList.add("hidden") }
  ];

  let closedAny = false;
  for (const m of floatingMenus) {
    const el = document.getElementById(m.id);
    if (el && !el.classList.contains("hidden") && !e.target.closest(`#${m.id}`)) {
      if (m.trigger && e.target.closest(m.trigger)) continue;
      // Si el usuario tiene un sello activo y toca la partitura para estamparlo, no cerrar la paleta de sellos
      if (m.id === "stampPopover" && (studyTool === "stamp" || selectedStamp)) continue;
      m.close();
      closedAny = true;
    }
  }

  const mobProgList = document.getElementById("programsMasterList");
  if (mobProgList && mobProgList.classList.contains("mobile-dropdown-open") && !e.target.closest(".programs-sidebar-panel")) {
    closeMobileProgramsDropdown();
  }

  const bachWin = document.getElementById("bachGptWindow");
  if (
    bachWin &&
    !bachWin.classList.contains("hidden") &&
    !document.body.classList.contains("bach-side-docked") &&
    !e.target.closest("#bachWidgetRoot") &&
    !e.target.closest("#bachGptFab") &&
    !e.target.closest(".bach-card-btn") &&
    !e.target.closest("#btnCtxAi")
  ) {
    toggleBachGptChat(false);
    if (activePerformerContext === "ai") {
      activePerformerContext = "read";
      syncPerformerContextButtonsUI();
    }
  }

  if (closedAny && !isMainControl && !isPerformerStageAction) {
    e.preventDefault();
    e.stopPropagation();
    const suppressNextClick = (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    };
    document.addEventListener("click", suppressNextClick, { capture: true, once: true });
    setTimeout(() => document.removeEventListener("click", suppressNextClick, true), 300);
  }
}, true);

const CADENZA_CLEAN_SLATE_V206_KEY = "cadenza_clean_slate_v206_done";

async function runCleanSlateV206IfNeeded() {
  try {
    if (localStorage.getItem(CADENZA_CLEAN_SLATE_V206_KEY) === "1") return;

    // 1. Limpiar exclusivamente la base local de PDFs y anotaciones en IndexedDB
    try {
      const db = await openPilotDb();
      const storeNames = [STORE_NAME, PDF_BLOBS_STORE, ANNOTATIONS_IDB_STORE].filter((name) =>
        db.objectStoreNames.contains(name)
      );
      if (storeNames.length > 0) {
        await new Promise((resolve) => {
          const tx = db.transaction(storeNames, "readwrite");
          storeNames.forEach((name) => {
            try { tx.objectStore(name).clear(); } catch (_) {}
          });
          tx.oncomplete = () => resolve();
          tx.onerror = () => resolve();
        });
      }
    } catch (_) {}

    // 2. Limpiar exclusivamente claves de Biblioteca y Programas (CONSERVA cuentas/sesión Supabase, temas, stylus, afinador, sellos y BachGPT)
    const keysToReset = [
      PROGRAMS_STORAGE_KEY,
      FAVORITES_STORAGE_KEY,
      BOOKMARKS_STORAGE_KEY,
      PDF_COVER_PREFS_STORAGE_KEY,
      ANNOTATIONS_STORAGE_KEY,
      typeof SCORES_META_STORAGE_KEY !== "undefined" ? SCORES_META_STORAGE_KEY : "atrilScoresMetaV1",
      "cadenza_rehearsal_passages_v1",
      "cadenza_study_audio_prefs_v1",
      "cadenza_recent_scores_v1",
      "cadenza_metro_practice_log_v1"
    ];
    keysToReset.forEach((k) => {
      try { if (k) localStorage.removeItem(k); } catch (_) {}
    });

    localStorage.setItem(CADENZA_CLEAN_SLATE_V206_KEY, "1");
  } catch (_) {}
}

window.addEventListener("DOMContentLoaded", async () => {
  loadAppearancePrefs();
  requestPersistentStorageIfAvailable();
  getStorageQuotaStatus();
  await runCleanSlateV206IfNeeded();
  await loadSavedPdfsFromDb();
  loadScoreMetadataOverrides();
  loadFavoritesState();
  loadStudyBookmarksFromStorage();
  loadPdfCoverPrefsFromStorage();
  loadSmartTextFontPref();
  loadWritingInputModePref();
  loadToolBrushProfiles();
  loadEraserPrefs();
  loadProgramsState();
  await loadStudyAnnotationsFromStorage();
  initBachGptWidget();
  renderLibrary();
  renderSetlistDrawer();
  switchStampTab("dynamics");
  initStampPaletteDrag();
  initMetronomePopover();
  initClipTuner();
  initFolioZoomAndPan();
  syncSettingsGeminiKeyInput();
  initCadenzaPwaServiceWorker();
  initLibraryPdfDragAndDrop();
  initPwaIncomingFileHandlers();
  const bachInp = document.getElementById("bachUserInput");
  if (bachInp) {
    bachInp.addEventListener("input", () => {
      delete bachInp.dataset.autoPreloaded;
    });
  }
  const perfSvg = document.getElementById("performerSvg");
  if (perfSvg) perfSvg.innerHTML = buildPortraitScoreSvg(-1);
  initStudyInteraction();
  setupStudyCanvas();
  renderStudyPageScrubber();
  updateBookmarkButton();
  autoAdaptLayoutForTabletOrientation(true);
  updateLayoutButtonIcon();
  renderLayoutOptionsPopover();

  ["performerToolRail", "brushPopover", "stampPopover", "smartFontPopover"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener("pointerdown", resetToolRailInactivityTimer);
      el.addEventListener("input", resetToolRailInactivityTimer);
    }
  });
});

// ==========================================================================
// MOTOR UNIVERSAL DE PEDAL BLUETOOTH (HID + SCROLL + WEB MIDI) — ISSUE #2
// ==========================================================================
const PEDAL_CONFIG_STORAGE_KEY = "cadenza_pedal_config_v1";
const DEFAULT_PEDAL_CONFIG = {
  enabled: true,
  invert: false,
  debounceMs: 280,
  wheelMode: false,
  setlistAutoNext: true,
  customNext: null, // { type: "key"|"midi", id: string, label: string }
  customPrev: null  // { type: "key"|"midi", id: string, label: string }
};

function loadPedalConfig() {
  try {
    const raw = localStorage.getItem(PEDAL_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PEDAL_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_PEDAL_CONFIG,
      enabled: parsed.enabled !== false,
      invert: Boolean(parsed.invert),
      debounceMs: [160, 280, 450].includes(Number(parsed.debounceMs)) ? Number(parsed.debounceMs) : 280,
      wheelMode: Boolean(parsed.wheelMode),
      setlistAutoNext: parsed.setlistAutoNext !== false,
      customNext: parsed.customNext && parsed.customNext.id ? parsed.customNext : null,
      customPrev: parsed.customPrev && parsed.customPrev.id ? parsed.customPrev : null
    };
  } catch {
    return { ...DEFAULT_PEDAL_CONFIG };
  }
}

let pedalConfig = loadPedalConfig();
let pedalLearnTarget = null; // null | "prev" | "next"
let lastPedalTriggerAt = 0;
let suppressedPedalKeyUpId = null;
let pedalLastTesterInfo = null; // { label, actionLabel, matched, ts }
let pedalMidiAccess = null;
let pedalMidiConnectedCount = 0;

function savePedalConfig() {
  try {
    localStorage.setItem(PEDAL_CONFIG_STORAGE_KEY, JSON.stringify(pedalConfig));
  } catch {
    // Ignorar cuota llena en modo privado
  }
}

function isEditingTextElement(el) {
  if (!el) return false;
  const tag = (el.tagName || "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable) return true;
  if (tag === "INPUT") {
    const type = (el.type || "text").toLowerCase();
    return !["checkbox", "radio", "button", "submit", "range"].includes(type);
  }
  return false;
}

function isAnyBlockingModalOpen() {
  const selectors = [
    ".modal-backdrop:not(.hidden)",
    ".pdf-submodal-backdrop:not(.hidden)",
    ".cadenza-modal-backdrop:not(.hidden)",
    ".auth-modal-backdrop:not(.hidden)"
  ];
  for (const sel of selectors) {
    if (document.querySelector(sel)) return true;
  }
  return false;
}

function isSettingsDrawerOpen() {
  const drw = document.getElementById("settingsDrawer");
  return Boolean(drw && !drw.classList.contains("hidden"));
}

function extractPedalKeySignature(e) {
  const rawKey = typeof e.key === "string" ? e.key : "";
  const rawCode = typeof e.code === "string" ? e.code : "";
  const kc = Number(e.keyCode || e.which || 0);

  // Ignorar teclas modificadoras puras
  if (["Shift", "Control", "Alt", "Meta", "CapsLock", "Tab"].includes(rawKey)) {
    return null;
  }

  // Normalización profunda (soporta Android/iOS donde e.key puede llegar como "Unidentified" o vacío)
  if (rawKey === "ArrowRight" || rawKey === "Right" || rawCode === "ArrowRight" || kc === 39) {
    return { type: "key", id: "key:ArrowRight", label: "Flecha Derecha (→)", defaultDir: 1 };
  }
  if (rawKey === "ArrowLeft" || rawKey === "Left" || rawCode === "ArrowLeft" || kc === 37) {
    return { type: "key", id: "key:ArrowLeft", label: "Flecha Izquierda (←)", defaultDir: -1 };
  }
  if (rawKey === "ArrowDown" || rawKey === "Down" || rawCode === "ArrowDown" || kc === 40) {
    return { type: "key", id: "key:ArrowDown", label: "Flecha Abajo (↓)", defaultDir: 1 };
  }
  if (rawKey === "ArrowUp" || rawKey === "Up" || rawCode === "ArrowUp" || kc === 38) {
    return { type: "key", id: "key:ArrowUp", label: "Flecha Arriba (↑)", defaultDir: -1 };
  }
  if (rawKey === "PageDown" || rawCode === "PageDown" || kc === 34) {
    return { type: "key", id: "key:PageDown", label: "AvPág (PageDown)", defaultDir: 1 };
  }
  if (rawKey === "PageUp" || rawCode === "PageUp" || kc === 33) {
    return { type: "key", id: "key:PageUp", label: "RePág (PageUp)", defaultDir: -1 };
  }
  if (rawKey === " " || rawKey === "Spacebar" || rawCode === "Space" || kc === 32) {
    if (e.shiftKey) {
      return { type: "key", id: "key:Shift+Space", label: "Shift + Espacio", defaultDir: -1 };
    }
    return { type: "key", id: "key:Space", label: "Espacio", defaultDir: 1 };
  }
  if (rawKey === "Enter" || rawCode === "Enter" || rawCode === "NumpadEnter" || kc === 13) {
    return { type: "key", id: "key:Enter", label: "Enter", defaultDir: 1 };
  }
  if (rawKey === "Backspace" || rawCode === "Backspace" || kc === 8) {
    return { type: "key", id: "key:Backspace", label: "Retroceso (Backspace)", defaultDir: -1 };
  }
  if (
    rawKey === "MediaTrackNext" ||
    rawCode === "MediaTrackNext" ||
    kc === 176 ||
    rawKey === "AudioVolumeUp" ||
    rawKey === "VolumeUp" ||
    rawCode === "AudioVolumeUp" ||
    kc === 175 ||
    kc === 183 ||
    rawKey === "BrowserForward" ||
    kc === 167
  ) {
    const label =
      rawKey.includes("Volume") || kc === 175 || kc === 183
        ? "Subir Volumen"
        : rawKey === "BrowserForward" || kc === 167
          ? "Adelante (Navegador)"
          : "Pista Siguiente";
    return { type: "key", id: `key:${rawCode || rawKey || kc}`, label, defaultDir: 1 };
  }
  if (
    rawKey === "MediaTrackPrevious" ||
    rawCode === "MediaTrackPrevious" ||
    kc === 177 ||
    rawKey === "AudioVolumeDown" ||
    rawKey === "VolumeDown" ||
    rawCode === "AudioVolumeDown" ||
    kc === 174 ||
    kc === 182 ||
    rawKey === "BrowserBack" ||
    kc === 166
  ) {
    const label =
      rawKey.includes("Volume") || kc === 174 || kc === 182
        ? "Bajar Volumen"
        : rawKey === "BrowserBack" || kc === 166
          ? "Atrás (Navegador)"
          : "Pista Anterior";
    return { type: "key", id: `key:${rawCode || rawKey || kc}`, label, defaultDir: -1 };
  }

  // Cualquier otra tecla (útil para "Aprender pedal" con pedales genéricos que envían letras, números o códigos raros)
  if (rawCode && rawCode !== "Unidentified") {
    const displayKey = rawKey && rawKey !== "Unidentified" ? rawKey.toUpperCase() : rawCode;
    return { type: "key", id: `code:${rawCode}`, label: `Tecla ${displayKey}`, defaultDir: 0 };
  }
  if (rawKey && rawKey !== "Unidentified") {
    return { type: "key", id: `key:${rawKey.toLowerCase()}`, label: `Tecla ${rawKey.toUpperCase()}`, defaultDir: 0 };
  }
  if (kc > 0) {
    return { type: "key", id: `kc:${kc}`, label: `Código #${kc}`, defaultDir: 0 };
  }
  return null;
}

function resolvePedalSignalDirection(sig) {
  if (!sig) return 0;
  let dir = 0;

  if (pedalConfig.customNext && pedalConfig.customNext.id === sig.id) {
    dir = 1;
  } else if (pedalConfig.customPrev && pedalConfig.customPrev.id === sig.id) {
    dir = -1;
  } else {
    dir = sig.defaultDir || 0;
  }

  if (dir !== 0 && pedalConfig.invert) {
    dir = -dir;
  }
  return dir;
}

function updatePedalTesterDisplay(label, dir, customMessage = null) {
  const statusEl = document.getElementById("pedalTesterStatus");
  if (!statusEl) return;
  if (customMessage) {
    statusEl.textContent = customMessage;
    statusEl.classList.remove("is-hit", "is-warn");
    statusEl.classList.add("is-learning");
    return;
  }
  statusEl.classList.remove("is-learning");
  if (!label) {
    statusEl.textContent = "Pisa tu pedal aquí para verificar que Cadenza recibe la señal.";
    statusEl.classList.remove("is-hit", "is-warn");
    return;
  }
  if (dir > 0) {
    statusEl.textContent = `✓ ${label} → Avanzar página`;
    statusEl.classList.add("is-hit");
    statusEl.classList.remove("is-warn");
  } else if (dir < 0) {
    statusEl.textContent = `✓ ${label} → Retroceder página`;
    statusEl.classList.add("is-hit");
    statusEl.classList.remove("is-warn");
  } else {
    statusEl.textContent = `Señal detectada: ${label} (sin asignar — usa los botones de abajo)`;
    statusEl.classList.remove("is-hit");
    statusEl.classList.add("is-warn");
  }
}

function triggerPedalActionFromSignal(sig, sourceEvent = null) {
  if (!sig) return false;

  // 1. Si estamos en modo "Aprender pedal", guardar esta señal y salir
  if (pedalLearnTarget) {
    if (sourceEvent && typeof sourceEvent.preventDefault === "function") {
      sourceEvent.preventDefault();
      sourceEvent.stopPropagation();
    }
    const binding = { type: sig.type, id: sig.id, label: sig.label };
    if (pedalLearnTarget === "next") {
      pedalConfig.customNext = binding;
      if (pedalConfig.customPrev && pedalConfig.customPrev.id === binding.id) {
        pedalConfig.customPrev = null;
      }
    } else {
      pedalConfig.customPrev = binding;
      if (pedalConfig.customNext && pedalConfig.customNext.id === binding.id) {
        pedalConfig.customNext = null;
      }
    }
    const assignedSide = pedalLearnTarget === "next" ? "Avanzar" : "Retroceder";
    pedalLearnTarget = null;
    savePedalConfig();
    refreshPedalSettingsUI();
    updatePedalTesterDisplay(binding.label, assignedSide === "Avanzar" ? 1 : -1);
    return true;
  }

  const dir = resolvePedalSignalDirection(sig);

  // 2. Si el cajón de Configuración está abierto, alimentar el probador en vivo sin mover la partitura
  if (isSettingsDrawerOpen()) {
    pedalLastTesterInfo = { label: sig.label, dir, ts: Date.now() };
    updatePedalTesterDisplay(sig.label, dir);
    if (dir !== 0 && sourceEvent && typeof sourceEvent.preventDefault === "function") {
      sourceEvent.preventDefault();
      sourceEvent.stopPropagation();
    }
    return dir !== 0;
  }

  // 3. Ejecución normal en Modo Estudio / Modo Concierto
  if (!pedalConfig.enabled || dir === 0) return false;
  if (isAnyBlockingModalOpen()) return false;

  const performerView = document.getElementById("mode-performer");
  if (!performerView || !performerView.classList.contains("active")) return false;

  if (sourceEvent && typeof sourceEvent.preventDefault === "function") {
    sourceEvent.preventDefault();
    sourceEvent.stopPropagation();
  }

  // Evitar que un botón enfocado en la barra se dispare con Espacio o Enter
  const activeEl = document.activeElement;
  if (activeEl && activeEl !== document.body && !isEditingTextElement(activeEl) && typeof activeEl.blur === "function") {
    activeEl.blur();
  }

  // Protección anti-rebote profesional
  const now = performance.now();
  if (now - lastPedalTriggerAt < (pedalConfig.debounceMs || 280)) {
    return true;
  }
  lastPedalTriggerAt = now;

  turnPage(dir, { fromPedal: true });
  return true;
}

function refreshPedalSettingsUI() {
  const toggleEnabled = document.getElementById("pedalEnabledToggle");
  const badgeEl = document.getElementById("pedalStatusBadge");
  const invertToggle = document.getElementById("pedalInvertToggle");
  const setlistToggle = document.getElementById("pedalSetlistAutoToggle");
  const wheelToggle = document.getElementById("pedalWheelModeToggle");
  const debounceSel = document.getElementById("pedalDebounceSelect");
  const btnLearnPrev = document.getElementById("btnPedalLearnPrev");
  const btnLearnNext = document.getElementById("btnPedalLearnNext");
  const lblPrev = document.getElementById("pedalPrevBindingLabel");
  const lblNext = document.getElementById("pedalNextBindingLabel");
  const btnReset = document.getElementById("btnPedalResetBindings");
  const midiWrap = document.getElementById("pedalMidiRow");
  const midiBtn = document.getElementById("btnConnectMidiPedal");

  if (toggleEnabled) toggleEnabled.checked = Boolean(pedalConfig.enabled);
  if (badgeEl) {
    badgeEl.textContent = pedalConfig.enabled ? "Activo" : "Pausado";
    badgeEl.classList.toggle("is-off", !pedalConfig.enabled);
  }
  if (invertToggle) invertToggle.checked = Boolean(pedalConfig.invert);
  if (setlistToggle) setlistToggle.checked = Boolean(pedalConfig.setlistAutoNext);
  if (wheelToggle) wheelToggle.checked = Boolean(pedalConfig.wheelMode);
  if (debounceSel) debounceSel.value = String(pedalConfig.debounceMs || 280);

  if (lblPrev) {
    lblPrev.textContent = pedalLearnTarget === "prev"
      ? "Pisa el pedal…"
      : (pedalConfig.customPrev ? pedalConfig.customPrev.label : "Automático");
  }
  if (lblNext) {
    lblNext.textContent = pedalLearnTarget === "next"
      ? "Pisa el pedal…"
      : (pedalConfig.customNext ? pedalConfig.customNext.label : "Automático");
  }
  if (btnLearnPrev) btnLearnPrev.classList.toggle("is-learning", pedalLearnTarget === "prev");
  if (btnLearnNext) btnLearnNext.classList.toggle("is-learning", pedalLearnTarget === "next");
  if (btnReset) {
    btnReset.classList.toggle("hidden", !pedalConfig.customPrev && !pedalConfig.customNext);
  }

  if (midiWrap) {
    const hasWebMidi = typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
    midiWrap.classList.toggle("hidden", !hasWebMidi);
  }
  if (midiBtn && pedalMidiAccess) {
    midiBtn.textContent = pedalMidiConnectedCount > 0
      ? `MIDI conectado (${pedalMidiConnectedCount})`
      : "MIDI activo (sin pedal detectado)";
  }
}

function togglePedalEnabled(checked) {
  pedalConfig.enabled = Boolean(checked);
  savePedalConfig();
  refreshPedalSettingsUI();
}

function togglePedalInvert(checked) {
  pedalConfig.invert = Boolean(checked);
  savePedalConfig();
  refreshPedalSettingsUI();
}

function togglePedalSetlistAuto(checked) {
  pedalConfig.setlistAutoNext = Boolean(checked);
  savePedalConfig();
  refreshPedalSettingsUI();
}

function togglePedalWheelMode(checked) {
  pedalConfig.wheelMode = Boolean(checked);
  savePedalConfig();
  refreshPedalSettingsUI();
}

function setPedalDebounceMs(val) {
  const num = Number(val);
  pedalConfig.debounceMs = [160, 280, 450].includes(num) ? num : 280;
  savePedalConfig();
  refreshPedalSettingsUI();
}

function startPedalLearnMode(side) {
  if (pedalLearnTarget === side) {
    cancelPedalLearnMode();
    return;
  }
  pedalLearnTarget = side === "prev" ? "prev" : "next";
  refreshPedalSettingsUI();
  updatePedalTesterDisplay(
    null,
    0,
    pedalLearnTarget === "next"
      ? "Esperando señal… pisa ahora el pedal para AVANZAR página (Esc para cancelar)."
      : "Esperando señal… pisa ahora el pedal para RETROCEDER página (Esc para cancelar)."
  );
}

function cancelPedalLearnMode() {
  if (!pedalLearnTarget) return;
  pedalLearnTarget = null;
  refreshPedalSettingsUI();
  updatePedalTesterDisplay(null, 0);
}

function resetPedalCustomBindings() {
  pedalConfig.customNext = null;
  pedalConfig.customPrev = null;
  pedalLearnTarget = null;
  savePedalConfig();
  refreshPedalSettingsUI();
  updatePedalTesterDisplay(null, 0);
}

function bindMidiPedalInputs() {
  if (!pedalMidiAccess) return;
  let count = 0;
  pedalMidiAccess.inputs.forEach((input) => {
    count += 1;
    input.onmidimessage = (msg) => {
      const data = msg && msg.data;
      if (!data || data.length < 2) return;
      const status = data[0] & 0xf0;
      const d1 = data[1];
      const d2 = data.length > 2 ? data[2] : 127;

      let sig = null;
      if (status === 0x90 && d2 > 0) {
        sig = { type: "midi", id: `midi:note:${d1}`, label: `MIDI Nota ${d1}`, defaultDir: 0 };
      } else if (status === 0xb0 && d2 >= 64) {
        // CC 64 (Sustain) suele usarse como avanzar por defecto
        sig = { type: "midi", id: `midi:cc:${d1}`, label: `MIDI CC ${d1}`, defaultDir: d1 === 64 ? 1 : 0 };
      } else if (status === 0xc0) {
        sig = { type: "midi", id: `midi:pc:${d1}`, label: `MIDI Programa ${d1}`, defaultDir: 0 };
      }
      if (sig) {
        triggerPedalActionFromSignal(sig, null);
      }
    };
  });
  pedalMidiConnectedCount = count;
  refreshPedalSettingsUI();
}

async function connectMidiPedal() {
  if (typeof navigator === "undefined" || typeof navigator.requestMIDIAccess !== "function") {
    updatePedalTesterDisplay(null, 0, "Este navegador no soporta MIDI; usa tu pedal en modo teclado Bluetooth.");
    return;
  }
  try {
    pedalMidiAccess = await navigator.requestMIDIAccess();
    bindMidiPedalInputs();
    pedalMidiAccess.onstatechange = () => bindMidiPedalInputs();
    updatePedalTesterDisplay(
      null,
      0,
      pedalMidiConnectedCount > 0
        ? `✓ MIDI listo (${pedalMidiConnectedCount} dispositivo${pedalMidiConnectedCount > 1 ? "s" : ""}). Pisa tu pedal para probar o asignar.`
        : "MIDI activado. Conecta tu pedal MIDI y písalo aquí para probar."
    );
  } catch {
    updatePedalTesterDisplay(null, 0, "No se concedió permiso MIDI. Puedes usar tu pedal en modo teclado Bluetooth.");
  }
}

// Listener principal en fase de captura para máxima compatibilidad en tablet, móvil y escritorio
window.addEventListener("keydown", (e) => {
  if (isEditingTextElement(document.activeElement)) return;

  // Cancelar modo aprendizaje con Escape
  if (pedalLearnTarget && e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    cancelPedalLearnMode();
    return;
  }

  // Restaurar controles al pulsar Escape en pantalla despejada de Modo Estudio
  if (e.key === "Escape" && document.body.classList.contains("study-immersion")) {
    e.preventDefault();
    setStudyImmersion(false);
    return;
  }

  // Atajos de teclado de edición (Ctrl+Z / Ctrl+Y / Metrónomo M) solo en Performer y sin modales
  const performerView = document.getElementById("mode-performer");
  const isPerformerActive = Boolean(performerView && performerView.classList.contains("active"));
  if (!pedalLearnTarget && !isSettingsDrawerOpen() && !isAnyBlockingModalOpen() && isPerformerActive) {
    if ((e.ctrlKey || e.metaKey) && e.key && e.key.toLowerCase() === "z") {
      e.preventDefault();
      if (e.shiftKey) redoStudyAction();
      else undoStudyAction();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key && e.key.toLowerCase() === "y") {
      e.preventDefault();
      redoStudyAction();
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey && e.key && e.key.toLowerCase() === "m" && performanceMode === "study") {
      e.preventDefault();
      toggleMetronomePlay();
      return;
    }
  }

  // No interceptar combinaciones con Ctrl / Alt / Meta (excepto Shift+Espacio)
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  const sig = extractPedalKeySignature(e);
  if (!sig) return;

  // Bloquear repetición continua si el pie se queda apoyado en el pedal
  if (e.repeat) {
    const dir = resolvePedalSignalDirection(sig);
    if (dir !== 0 && (isPerformerActive || isSettingsDrawerOpen())) {
      e.preventDefault();
      e.stopPropagation();
    }
    return;
  }

  const handled = triggerPedalActionFromSignal(sig, e);
  if (handled && (sig.id === "key:Space" || sig.id === "key:Enter")) {
    suppressedPedalKeyUpId = sig.id;
  }
}, true);

// Evitar que keyup de Espacio/Enter dispare clicks fantasma en botones enfocados
window.addEventListener("keyup", (e) => {
  if (!suppressedPedalKeyUpId) return;
  const sig = extractPedalKeySignature(e);
  if (sig && sig.id === suppressedPedalKeyUpId) {
    e.preventDefault();
    e.stopPropagation();
    suppressedPedalKeyUpId = null;
  }
}, true);

// Soporte opcional para pedales genéricos que funcionan en modo Rueda / Scroll
window.addEventListener("wheel", (e) => {
  if (!pedalConfig.enabled || !pedalConfig.wheelMode) return;
  if (isAnyBlockingModalOpen() || isSettingsDrawerOpen()) return;
  const performerView = document.getElementById("mode-performer");
  if (!performerView || !performerView.classList.contains("active")) return;
  if (typeof zoomScale === "number" && zoomScale > 1.02) return;

  const delta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
  if (Math.abs(delta) < 4) return;

  const sig = {
    type: "wheel",
    id: delta > 0 ? "wheel:down" : "wheel:up",
    label: delta > 0 ? "Scroll Abajo" : "Scroll Arriba",
    defaultDir: delta > 0 ? 1 : -1
  };
  triggerPedalActionFromSignal(sig, e);
}, { passive: false });

document.addEventListener("DOMContentLoaded", () => {
  refreshPedalSettingsUI();
});

async function handleViewportOrOrientationChange(forceOrientationCheck = false) {
  saveStudyAnnotationsForCurrentPage();
  const layoutChanged = autoAdaptLayoutForTabletOrientation(forceOrientationCheck);
  pdfRenderedPageCache.clear();
  const performerView = document.getElementById("mode-performer");
  if (performerView && performerView.classList.contains("active")) {
    await renderActiveScorePage();
  } else {
    setupStudyCanvas();
    restoreStudyAnnotationsForCurrentPage();
  }
  return layoutChanged;
}

let viewportResizeDebounceTimer = null;
window.addEventListener("resize", () => {
  // No redibujar la partitura si el usuario está editando un texto inline (teclado virtual móvil/tablet)
  if (document.activeElement && document.activeElement.isContentEditable) return;
  if (viewportResizeDebounceTimer) clearTimeout(viewportResizeDebounceTimer);
  viewportResizeDebounceTimer = setTimeout(() => {
    viewportResizeDebounceTimer = null;
    if (document.activeElement && document.activeElement.isContentEditable) return;
    handleViewportOrOrientationChange(false);
  }, 140);
});

window.addEventListener("orientationchange", () => {
  setTimeout(() => handleViewportOrOrientationChange(true), 80);
});

if (window.screen && window.screen.orientation && typeof window.screen.orientation.addEventListener === "function") {
  window.screen.orientation.addEventListener("change", () => {
    setTimeout(() => handleViewportOrOrientationChange(true), 80);
  });
}

// ==========================================================================
// FASE D (P1 & P2): RESPALDO / RESTAURACIÓN COMPLETA (.cadenza-backup.json) Y PWA ITERATIVA
// ==========================================================================
async function exportCadenzaFullBackup() {
  const noteEl = document.getElementById("backupStatusNote");
  try {
    const backupPayload = {
      app: "Cadenza",
      version: "V122",
      exportedAt: new Date().toISOString(),
      annotations: {
        strokes: studyPageStrokes,
        molds: studyPageMoldItems
      },
      programsState,
      favorites: [...favoriteScoreIds],
      recents: recentScoreTimes,
      scoresMetadata: JSON.parse(localStorage.getItem(SCORES_META_STORAGE_KEY) || "{}"),
      metronomePresets: JSON.parse(localStorage.getItem(METRO_STORAGE_KEY) || "{}"),
      rehearsalPassages: rehearsalPassagesByScore,
      workProgress: loadWorkProgressMap(),
      rehearsalSessions: JSON.parse(localStorage.getItem(REHEARSAL_SESSIONS_STORAGE_KEY) || "[]"),
      studyBookmarks: JSON.parse(localStorage.getItem(BOOKMARKS_STORAGE_KEY) || "{}"),
      lastStudied: loadLastStudiedRecord(),
      lastStudySession: loadLastStudySessionState()
    };

    const jsonStr = JSON.stringify(backupPayload, null, 2);
    const blob = new Blob([jsonStr], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const dateTag = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `respaldo-${dateTag}.cadenza-backup.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (noteEl) noteEl.textContent = "✓ Respaldo exportado correctamente.";
  } catch (err) {
    console.warn("Error al exportar respaldo:", err);
    if (noteEl) noteEl.textContent = "Error al generar el archivo de respaldo.";
  }
}

async function importCadenzaBackupFile(fileList) {
  if (!fileList || fileList.length === 0) return;
  const file = fileList[0];
  const noteEl = document.getElementById("backupStatusNote");

  try {
    const text = await file.text();
    const data = JSON.parse(text);
    if (!data || data.app !== "Cadenza") {
      if (noteEl) noteEl.textContent = "El archivo no es un respaldo válido de Cadenza.";
      return;
    }

    if (data.annotations) {
      if (data.annotations.strokes) {
        Object.keys(studyPageStrokes).forEach((k) => delete studyPageStrokes[k]);
        Object.assign(studyPageStrokes, data.annotations.strokes);
      }
      if (data.annotations.molds) {
        Object.keys(studyPageMoldItems).forEach((k) => delete studyPageMoldItems[k]);
        Object.assign(studyPageMoldItems, data.annotations.molds);
      }
      persistStudyAnnotationsToStorage();
    }

    if (data.programsState && Array.isArray(data.programsState.list)) {
      programsState = data.programsState;
      saveProgramsState();
    }

    if (Array.isArray(data.favorites)) {
      favoriteScoreIds = new Set(data.favorites.map(Number));
      saveFavoritesState();
    }

    if (data.recents && typeof data.recents === "object") {
      recentScoreTimes = data.recents;
      localStorage.setItem(RECENTS_STORAGE_KEY, JSON.stringify(recentScoreTimes));
    }

    if (data.scoresMetadata && typeof data.scoresMetadata === "object") {
      localStorage.setItem(SCORES_META_STORAGE_KEY, JSON.stringify(data.scoresMetadata));
      loadScoreMetadataOverrides();
    }

    if (data.metronomePresets && typeof data.metronomePresets === "object") {
      localStorage.setItem(METRO_STORAGE_KEY, JSON.stringify(data.metronomePresets));
    }

    if (data.rehearsalPassages && typeof data.rehearsalPassages === "object") {
      rehearsalPassagesByScore = data.rehearsalPassages;
      saveRehearsalPassagesState();
    }
    if (data.workProgress && typeof data.workProgress === "object") {
      workProgressByScore = data.workProgress;
      saveWorkProgressMap();
    }

    if (Array.isArray(data.rehearsalSessions)) {
      localStorage.setItem(REHEARSAL_SESSIONS_STORAGE_KEY, JSON.stringify(data.rehearsalSessions));
    }

    if (data.studyBookmarks && typeof data.studyBookmarks === "object") {
      localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(data.studyBookmarks));
      loadStudyBookmarksFromStorage();
    }

    if (data.lastStudied) {
      localStorage.setItem(LAST_STUDIED_KEY, JSON.stringify(data.lastStudied));
    }

    if (data.lastStudySession) {
      localStorage.setItem(LAST_SESSION_STORAGE_KEY, JSON.stringify(data.lastStudySession));
    }

    renderLibrary();
    renderSetlistDrawer();
    restoreStudyAnnotationsForCurrentPage();
    syncRehearsalContextBanner();
    if (noteEl) noteEl.textContent = `✓ Respaldo "${file.name}" restaurado con éxito.`;
  } catch (err) {
    console.warn("Error al importar respaldo:", err);
    if (noteEl) noteEl.textContent = "Error al leer el archivo de respaldo.";
  } finally {
    const inp = document.getElementById("cadenzaBackupFileInput");
    if (inp) inp.value = "";
  }
}

let deferredPwaInstallPrompt = null;
const PWA_BANNER_DISMISS_KEY = "cadenza_pwa_banner_dismissed_v1";

function isCadenzaRunningStandalone() {
  try {
    return (
      window.matchMedia("(display-mode: standalone)").matches ||
      window.matchMedia("(display-mode: fullscreen)").matches ||
      window.navigator.standalone === true
    );
  } catch (_) {
    return false;
  }
}

function isCadenzaIosBrowser() {
  const ua = navigator.userAgent || "";
  const isIosUa = /iPad|iPhone|iPod/i.test(ua);
  const isIpadDesktopMode = /Macintosh/i.test(ua) && navigator.maxTouchPoints > 1;
  return isIosUa || isIpadDesktopMode;
}

function wasPwaBannerRecentlyDismissed() {
  try {
    const ts = Number(localStorage.getItem(PWA_BANNER_DISMISS_KEY) || 0);
    return ts > 0 && Date.now() - ts < 3 * 24 * 60 * 60 * 1000; // 3 días
  } catch (_) {
    return false;
  }
}

function showCadenzaPwaInstallBanner(mode = "native") {
  if (isCadenzaRunningStandalone() || wasPwaBannerRecentlyDismissed() || isCadenzaTourOpen()) return;
  const banner = document.getElementById("cadenzaPwaInstallBanner");
  const sub = document.getElementById("cadenzaPwaBannerSub");
  const installBtn = document.getElementById("btnBannerInstallCadenza");
  if (!banner) return;

  if (mode === "ios") {
    if (sub) {
      sub.innerHTML = 'En Safari toca <strong>Compartir (↑)</strong> y elige <strong>"Agregar a pantalla de inicio"</strong>.';
    }
    if (installBtn) installBtn.classList.add("hidden");
  } else {
    if (sub) {
      sub.textContent = "Ábrela en pantalla completa como app, incluso sin internet.";
    }
    if (installBtn) installBtn.classList.remove("hidden");
  }
  banner.classList.remove("hidden");
}

function dismissCadenzaPwaInstallBanner() {
  document.getElementById("cadenzaPwaInstallBanner")?.classList.add("hidden");
  try {
    localStorage.setItem(PWA_BANNER_DISMISS_KEY, String(Date.now()));
  } catch (_) {}
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredPwaInstallPrompt = e;
  document.getElementById("btnInstallCadenzaPwa")?.classList.remove("hidden");
  showCadenzaPwaInstallBanner("native");
});

window.addEventListener("appinstalled", () => {
  deferredPwaInstallPrompt = null;
  document.getElementById("btnInstallCadenzaPwa")?.classList.add("hidden");
  document.getElementById("cadenzaPwaInstallBanner")?.classList.add("hidden");
  if (typeof showPilotBanner === "function") {
    showPilotBanner("✓ Cadenza instalada en tu dispositivo");
  }
});

async function triggerCadenzaPwaInstall() {
  if (!deferredPwaInstallPrompt) return;
  deferredPwaInstallPrompt.prompt();
  try {
    const choice = await deferredPwaInstallPrompt.userChoice;
    if (choice && choice.outcome === "accepted") {
      document.getElementById("cadenzaPwaInstallBanner")?.classList.add("hidden");
    }
  } catch (_) {}
  deferredPwaInstallPrompt = null;
  document.getElementById("btnInstallCadenzaPwa")?.classList.add("hidden");
}

function initCadenzaPwaServiceWorker() {
  // Limpiar parámetro temporal ?_fresh=... tras una actualización forzada para mantener limpia la barra de direcciones
  try {
    const curUrl = new URL(window.location.href);
    if (curUrl.searchParams.has("_fresh")) {
      curUrl.searchParams.delete("_fresh");
      const cleanHref = curUrl.pathname + (curUrl.searchParams.toString() ? `?${curUrl.searchParams.toString()}` : "") + curUrl.hash;
      window.history.replaceState(null, "", cleanHref);
    }
  } catch (_) {}

  if ("serviceWorker" in navigator) {
    // Registrar "./sw.js" sin número viejo fijo para que siempre consulte el archivo más reciente del servidor
    navigator.serviceWorker
      .register("./sw.js", { updateViaCache: "none" })
      .then((reg) => {
        reg.update().catch(() => {});
        if (reg.waiting) {
          try { reg.waiting.postMessage({ type: "SKIP_WAITING" }); } catch (_) {}
        }
        document.addEventListener("visibilitychange", () => {
          if (document.visibilityState === "visible" && navigator.onLine !== false) {
            reg.update().catch(() => {});
          }
        });
      })
      .catch((err) => {
        console.warn("Service Worker registro omitido:", err);
      });
  }
  // En iPhone / iPad (Safari), mostrar guía visual de instalación si no está instalada
  if (!isCadenzaRunningStandalone() && isCadenzaIosBrowser() && !wasPwaBannerRecentlyDismissed()) {
    setTimeout(() => {
      if (!deferredPwaInstallPrompt) showCadenzaPwaInstallBanner("ios");
    }, 1200);
  }
}

async function forceRefreshCadenzaVersion() {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    if (typeof showPilotBanner === "function") {
      showPilotBanner("Sin conexión a internet. Se conserva tu versión actual para uso sin conexión.", { duration: 4200 });
    }
    return;
  }
  const btn = document.getElementById("btnForceRefreshPwa");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "↻ Actualizando versión…";
  }
  try {
    // 1. Desregistrar el Service Worker anterior para que no intercepte la recarga con archivos viejos
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      for (const r of regs) {
        try { await r.unregister(); } catch (_) {}
      }
    }
    // 2. Limpiar solo las cachés de código de la app (preservando siempre la bandeja de PDFs compartidos)
    if ("caches" in window) {
      const keys = await caches.keys();
      for (const k of keys) {
        if (k !== "cadenza-share-inbox-v1") {
          try { await caches.delete(k); } catch (_) {}
        }
      }
    }
    // 3. Forzar lectura fresca en navegador y CDN antes de recargar
    const stamp = Date.now();
    await Promise.allSettled([
      fetch(`./index.html?_cb=${stamp}`, { cache: "reload" }),
      fetch(`./sw.js?_cb=${stamp}`, { cache: "reload" })
    ]);
  } catch (_) {}

  try {
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set("_fresh", String(Date.now()));
    window.location.replace(nextUrl.toString());
  } catch (_) {
    window.location.reload();
  }
}

// ==========================================================================
// BLOQUE 5 UI/UX — TOASTS GLOBALES CON "DESHACER", INDICADOR SILENCIOSO DE
// GUARDADO Y DIÁLOGOS EDITORIALES PROPIOS (CERO ALERTAS GRISES DEL NAVEGADOR)
// ==========================================================================
let cadenzaToastTimer = null;
let cadenzaToastHideTimer = null;
let cadenzaToastActionCb = null;

function dismissCadenzaToast() {
  const el = document.getElementById("cadenzaToast");
  if (cadenzaToastTimer) {
    clearTimeout(cadenzaToastTimer);
    cadenzaToastTimer = null;
  }
  if (cadenzaToastHideTimer) {
    clearTimeout(cadenzaToastHideTimer);
    cadenzaToastHideTimer = null;
  }
  cadenzaToastActionCb = null;
  if (!el) return;
  el.classList.remove("is-visible");
  cadenzaToastHideTimer = setTimeout(() => {
    el.classList.add("hidden");
  }, 240);
}

function showCadenzaToast(message, opts = {}) {
  if (document.body && document.body.classList.contains("mode-concert-active") && !opts.allowInConcert) return;
  const el = document.getElementById("cadenzaToast");
  const msgEl = document.getElementById("cadenzaToastMsg");
  const icoEl = document.getElementById("cadenzaToastIco");
  const actBtn = document.getElementById("cadenzaToastAction");
  if (!el || !msgEl) return;

  if (cadenzaToastTimer) clearTimeout(cadenzaToastTimer);
  if (cadenzaToastHideTimer) clearTimeout(cadenzaToastHideTimer);

  const _tr = typeof window.trCadenza === "function" ? window.trCadenza : (s) => String(s || "");
  msgEl.textContent = _tr(String(message || ""));
  if (icoEl) icoEl.textContent = opts.icon || "✓";

  const hasAction = Boolean(opts.actionLabel && typeof opts.onAction === "function");
  cadenzaToastActionCb = hasAction ? opts.onAction : null;
  if (actBtn) {
    if (hasAction) {
      actBtn.textContent = _tr(opts.actionLabel);
      actBtn.classList.remove("hidden");
      actBtn.onclick = () => {
        triggerSubtleHaptic(10);
        const cb = cadenzaToastActionCb;
        dismissCadenzaToast();
        if (typeof cb === "function") cb();
      };
    } else {
      actBtn.classList.add("hidden");
      actBtn.onclick = null;
    }
  }

  el.classList.remove("hidden");
  // Forzar reflow para disparar transición orgánica
  void el.offsetWidth;
  el.classList.add("is-visible");

  const duration = typeof opts.duration === "number" ? opts.duration : hasAction ? 5800 : 3400;
  cadenzaToastTimer = setTimeout(() => {
    dismissCadenzaToast();
  }, Math.max(1500, duration));
}

let silentSaveHideTimer = null;
let silentSaveFadeTimer = null;
let lastSilentSaveTs = 0;

function notifySilentSave(label = "Guardado") {
  const pill = document.getElementById("cadenzaSilentSavePill");
  const txt = document.getElementById("cadenzaSilentSaveText");
  if (!pill) return;
  const isStudyVisible =
    document.body.classList.contains("mode-performer-active") &&
    !document.body.classList.contains("mode-concert-active");
  if (!isStudyVisible) return;

  const now = performance.now();
  if (now - lastSilentSaveTs < 280) {
    if (silentSaveHideTimer) clearTimeout(silentSaveHideTimer);
    silentSaveHideTimer = setTimeout(() => {
      pill.classList.remove("is-visible");
      if (silentSaveFadeTimer) clearTimeout(silentSaveFadeTimer);
      silentSaveFadeTimer = setTimeout(() => pill.classList.add("hidden"), 260);
    }, 1700);
    return;
  }
  lastSilentSaveTs = now;

  const _trSave = typeof window.trCadenza === "function" ? window.trCadenza : (s) => String(s || "");
  if (txt) txt.textContent = _trSave(label || "Guardado");
  if (silentSaveHideTimer) clearTimeout(silentSaveHideTimer);
  if (silentSaveFadeTimer) clearTimeout(silentSaveFadeTimer);

  pill.classList.remove("hidden");
  void pill.offsetWidth;
  pill.classList.add("is-visible");

  silentSaveHideTimer = setTimeout(() => {
    pill.classList.remove("is-visible");
    silentSaveFadeTimer = setTimeout(() => {
      pill.classList.add("hidden");
    }, 260);
  }, 1700);
}

let cadenzaDialogResolver = null;
let cadenzaDialogMode = "confirm"; // 'confirm' | 'prompt'

function openCadenzaDialogInternal(mode, opts = {}) {
  const backdrop = document.getElementById("cadenzaDialogBackdrop");
  const titleEl = document.getElementById("cadenzaDialogTitle");
  const msgEl = document.getElementById("cadenzaDialogMsg");
  const icoEl = document.getElementById("cadenzaDialogIco");
  const inpWrap = document.getElementById("cadenzaDialogInputWrap");
  const inpEl = document.getElementById("cadenzaDialogInput");
  const cancelBtn = document.getElementById("cadenzaDialogCancelBtn");
  const confirmBtn = document.getElementById("cadenzaDialogConfirmBtn");

  if (!backdrop || !titleEl || !msgEl || !confirmBtn) {
    return Promise.resolve(mode === "confirm" ? false : null);
  }

  if (cadenzaDialogResolver) {
    const prev = cadenzaDialogResolver;
    cadenzaDialogResolver = null;
    prev(cadenzaDialogMode === "confirm" ? false : null);
  }

  const _trDlg = typeof window.trCadenza === "function" ? window.trCadenza : (s) => String(s || "");
  cadenzaDialogMode = mode;
  titleEl.textContent = _trDlg(opts.title || "Confirmar");
  msgEl.textContent = _trDlg(opts.message || "");
  if (icoEl) icoEl.textContent = opts.icon || (opts.danger ? "!" : "✦");
  if (cancelBtn) cancelBtn.textContent = _trDlg(opts.cancelLabel || "Cancelar");
  confirmBtn.textContent = _trDlg(opts.confirmLabel || "Aceptar");
  confirmBtn.classList.toggle("is-danger", Boolean(opts.danger));

  if (inpWrap && inpEl) {
    if (mode === "prompt") {
      inpWrap.classList.remove("hidden");
      inpEl.value = opts.defaultValue || "";
      inpEl.placeholder = _trDlg(opts.placeholder || "");
      inpEl.onkeydown = (ev) => {
        if (ev.key === "Enter") {
          ev.preventDefault();
          confirmCadenzaDialog();
        } else if (ev.key === "Escape") {
          ev.preventDefault();
          resolveCadenzaDialog(null);
        }
      };
    } else {
      inpWrap.classList.add("hidden");
      inpEl.onkeydown = null;
    }
  }

  backdrop.classList.remove("hidden");

  setTimeout(() => {
    if (mode === "prompt" && inpEl) {
      inpEl.focus();
      inpEl.select();
    } else {
      confirmBtn.focus();
    }
  }, 30);

  return new Promise((resolve) => {
    cadenzaDialogResolver = resolve;
  });
}

function openCadenzaConfirm(opts = {}) {
  return openCadenzaDialogInternal("confirm", opts);
}

function openCadenzaPrompt(opts = {}) {
  return openCadenzaDialogInternal("prompt", opts);
}

function confirmCadenzaDialog() {
  if (cadenzaDialogMode === "prompt") {
    const inpEl = document.getElementById("cadenzaDialogInput");
    resolveCadenzaDialog(inpEl ? inpEl.value : "");
  } else {
    resolveCadenzaDialog(true);
  }
}

function resolveCadenzaDialog(val) {
  const backdrop = document.getElementById("cadenzaDialogBackdrop");
  if (backdrop) backdrop.classList.add("hidden");
  const resolver = cadenzaDialogResolver;
  const mode = cadenzaDialogMode;
  cadenzaDialogResolver = null;
  if (typeof resolver === "function") {
    resolver(mode === "confirm" ? Boolean(val) : val);
  }
}

window.addEventListener("keydown", (e) => {
  const backdrop = document.getElementById("cadenzaDialogBackdrop");
  if (!backdrop || backdrop.classList.contains("hidden")) return;
  if (e.key === "Escape") {
    e.preventDefault();
    e.stopPropagation();
    resolveCadenzaDialog(null);
  } else if (e.key === "Enter" && cadenzaDialogMode === "confirm") {
    e.preventDefault();
    e.stopPropagation();
    confirmCadenzaDialog();
  }
}, true);

window.addEventListener("cadenza:langchange", () => {
  if (typeof syncSettingsCategorySummaries === "function") {
    try { syncSettingsCategorySummaries(); } catch (_) {}
  }
  if (typeof syncBachSettingsUi === "function") {
    try { syncBachSettingsUi(); } catch (_) {}
  }
  if (typeof renderTunerInstrumentIcon === "function") {
    try { renderTunerInstrumentIcon(); } catch (_) {}
  }
  if (typeof renderTunerStringsRow === "function") {
    try { renderTunerStringsRow(); } catch (_) {}
  }
  if (typeof updateTunerHzUI === "function") {
    try { updateTunerHzUI(); } catch (_) {}
  }
  if (typeof updateTunerToolbarChips === "function") {
    try { updateTunerToolbarChips(); } catch (_) {}
  }
  if (typeof updateBachInputPlaceholder === "function") {
    try { updateBachInputPlaceholder(); } catch (_) {}
  }
  if (typeof renderLibrary === "function") {
    try { renderLibrary(); } catch (_) {}
  }
  // If SebastIAn chat is showing a welcome screen (empty thread), re-render it in the new language
  try {
    const key = typeof getCurrentBachThreadKey === "function" ? getCurrentBachThreadKey() : "";
    const thread = key && typeof getBachThreadArray === "function" ? getBachThreadArray(key) : null;
    if (Array.isArray(thread) && thread.length === 0) {
      bachRenderedKey = "";
      const panel = document.getElementById("bachGptWindow");
      const isOpen = panel && !panel.classList.contains("hidden");
      if (isOpen) {
        if (bachContextMode === "work" && typeof openBachGptSpecificWorkMode === "function") openBachGptSpecificWorkMode(bachSelectedWorkId);
        else if (bachContextMode === "coach" && typeof openBachGptCoachMode === "function") openBachGptCoachMode();
        else if (bachContextMode === "notebook" && typeof openBachGptNotebookMode === "function") openBachGptNotebookMode();
        else if (typeof openBachGptGeneralMode === "function") openBachGptGeneralMode(false);
      }
    }
  } catch (_) {}
  if (typeof window.applyCadenzaI18n === "function") {
    setTimeout(() => {
      try { window.applyCadenzaI18n(document); } catch (_) {}
    }, 60);
  }
});
