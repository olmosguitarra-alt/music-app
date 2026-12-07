/* ==========================================================================
   Cadenza Staff Editor — MÓDULO DEL EDITOR
   Incluye:
   - Las 10 mejoras de UI/UX (1 fila limpia, tira C–B plegada, writing-focus,
     riel de 5 categorías, glifos SVG propios, brocha armada de expresión,
     modal + separado con plantillas, edición 1-toque en folio, popover de
     1 fila + arrastre vertical de tono, Exportar ▾ en Biblioteca).
   - Paso 3: Espacio Escritura Manuscrita (Catmull-Rom, gestos musicales y
     conversión contextual reversible sin perder el trazo original).
   - Pasos 1 y 2: Persistencia IndexedDB + MusicXML 4.0 + PDF Vectorial.
   ========================================================================== */
const CzEditor = (() => {
  const M = CzModel;
  const { STEPS, DUR_ORDER, DUR_NAME, ACC_SYM, REST_KEY, CLEF_REF, CLEF_TOP_DIA, INSTRUMENTS, KEY_FIFTHS, VOICE_META, ARTICULATIONS, DYNAMICS, SHORTCUT_PRESETS } = M;

  // Glifos musicales SVG vectoriales nítidos (cero dependencias Unicode)
  const NOTE_SVG = {
    w:       '<svg viewBox="0 0 24 24" class="n-ico"><ellipse cx="12" cy="12" rx="6.2" ry="4.3" fill="none" stroke="currentColor" stroke-width="1.9" transform="rotate(-14 12 12)"/></svg>',
    h:       '<svg viewBox="0 0 24 24" class="n-ico"><ellipse cx="9.5" cy="16.5" rx="4.4" ry="3.1" fill="none" stroke="currentColor" stroke-width="1.8" transform="rotate(-18 9.5 16.5)"/><line x1="13.5" y1="15.8" x2="13.5" y2="4" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>',
    q:       '<svg viewBox="0 0 24 24" class="n-ico"><ellipse cx="9.5" cy="16.5" rx="4.4" ry="3.2" fill="currentColor" transform="rotate(-18 9.5 16.5)"/><line x1="13.4" y1="15.8" x2="13.4" y2="4" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>',
    "8":     '<svg viewBox="0 0 24 24" class="n-ico"><ellipse cx="8.5" cy="17" rx="4.1" ry="3" fill="currentColor" transform="rotate(-18 8.5 17)"/><path d="M12.2 16.2V4.2c2.8 1.4 5.2 2.9 5.2 5.8 0 1.3-.5 2.4-1.3 3.2" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>',
    "16":    '<svg viewBox="0 0 24 24" class="n-ico"><ellipse cx="8.2" cy="17.5" rx="3.9" ry="2.8" fill="currentColor" transform="rotate(-18 8.2 17.5)"/><path d="M11.7 16.8V4c2.8 1.2 5.1 2.4 5.1 4.8M11.7 8.4c2.8 1.2 5.1 2.4 5.1 4.8" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    "32":    '<svg viewBox="0 0 24 24" class="n-ico"><ellipse cx="8" cy="18" rx="3.7" ry="2.6" fill="currentColor" transform="rotate(-18 8 18)"/><path d="M11.3 17.4V3.5c2.7 1 5 2 5 4M11.3 7.3c2.7 1 5 2 5 4M11.3 11.1c2.7 1 5 2 5 4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    rest:    '<svg viewBox="0 0 24 24" class="n-ico"><path d="M10.5 5.5 14 9.5l-3.5 3.8 3.2 3.2c-1.8-.4-3.3.3-3.5 1.8-.2 1.2.8 2.1 2.1 2.2" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    tie:     '<svg viewBox="0 0 24 24" class="n-ico"><path d="M4 15.5c4.5-6.5 11.5-6.5 16 0" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"/></svg>',
    dot:     '<svg viewBox="0 0 24 24" class="n-ico"><circle cx="12" cy="12" r="2.7" fill="currentColor"/></svg>',
    dot2:    '<svg viewBox="0 0 24 24" class="n-ico"><circle cx="8.5" cy="12" r="2.4" fill="currentColor"/><circle cx="15.5" cy="12" r="2.4" fill="currentColor"/></svg>',
    sharp:   '<svg viewBox="0 0 24 24" class="n-ico"><path d="M9.5 4.5v15M14.5 3.5v15M6.5 10l11-2.2M6.5 15.8l11-2.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
    flat:    '<svg viewBox="0 0 24 24" class="n-ico"><path d="M9 4.5v14.5c3.8-1.4 6.5-3.6 6.5-6 0-1.9-1.4-3.1-3.3-2.6-1.3.3-2.3 1-3.2 1.9" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    natural: '<svg viewBox="0 0 24 24" class="n-ico"><path d="M9 4.5v11.2l6-1.5M15 19.5V8.3l-6 1.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    slurS:   '<svg viewBox="0 0 24 24" class="n-ico"><path d="M6 16c2.5-6 7-8.5 12-8.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>',
    slurE:   '<svg viewBox="0 0 24 24" class="n-ico"><path d="M6 7.5c5 0 9.5 2.5 12 8.5" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"/></svg>',
    barDbl:  '<svg viewBox="0 0 24 24" class="n-ico"><line x1="10" y1="5" x2="10" y2="19" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><line x1="14.5" y1="5" x2="14.5" y2="19" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    barRepB: '<svg viewBox="0 0 24 24" class="n-ico"><line x1="7.5" y1="5" x2="7.5" y2="19" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><line x1="11.5" y1="5" x2="11.5" y2="19" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><circle cx="15.5" cy="10" r="1.4" fill="currentColor"/><circle cx="15.5" cy="14" r="1.4" fill="currentColor"/></svg>',
    barRepE: '<svg viewBox="0 0 24 24" class="n-ico"><circle cx="8.5" cy="10" r="1.4" fill="currentColor"/><circle cx="8.5" cy="14" r="1.4" fill="currentColor"/><line x1="12.5" y1="5" x2="12.5" y2="19" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="16.5" y1="5" x2="16.5" y2="19" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/></svg>',
    barEnd:  '<svg viewBox="0 0 24 24" class="n-ico"><line x1="9.5" y1="5" x2="9.5" y2="19" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><line x1="14.5" y1="5" x2="14.5" y2="19" stroke="currentColor" stroke-width="2.8" stroke-linecap="round"/></svg>'
  };

  // Iconografía UI 100% minimalista y lineal (stroke 1.6, round, fill none)
  const ICO = {
    plus:    '<svg viewBox="0 0 24 24" class="v-ico"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    library: '<svg viewBox="0 0 24 24" class="v-ico"><path d="M4 19.5V5a1.5 1.5 0 0 1 1.5-1.5H8A1.5 1.5 0 0 1 9.5 5v14.5"/><path d="M9.5 19.5V6.5A1.5 1.5 0 0 1 11 5h2a1.5 1.5 0 0 1 1.5 1.5v13"/><path d="M14.8 19.5 13.6 7.4a1.4 1.4 0 0 1 1.25-1.54l1.9-.2a1.4 1.4 0 0 1 1.54 1.25l1.2 12.6"/><line x1="3" y1="19.5" x2="21" y2="19.5"/></svg>',
    play:    '<svg viewBox="0 0 24 24" class="v-ico"><polygon points="8 5 19 12 8 19 8 5"/></svg>',
    stop:    '<svg viewBox="0 0 24 24" class="v-ico"><rect x="6.5" y="6.5" width="11" height="11" rx="2"/></svg>',
    undo:    '<svg viewBox="0 0 24 24" class="v-ico"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>',
    redo:    '<svg viewBox="0 0 24 24" class="v-ico"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13"/></svg>',
    search:  '<svg viewBox="0 0 24 24" class="v-ico"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.8-3.8"/></svg>',
    cursor:  '<svg viewBox="0 0 24 24" class="v-ico"><path d="m5 3 14 9-6.5 1.5L10 20 5 3z"/></svg>',
    pen:     '<svg viewBox="0 0 24 24" class="v-ico"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    note:    '<svg viewBox="0 0 24 24" class="v-ico"><ellipse cx="9" cy="17.5" rx="3.2" ry="2.4" transform="rotate(-18 9 17.5)"/><path d="M12 16.8V5c2.2 1.1 4.4 2.2 5 4.8"/></svg>',
    expr:    '<svg viewBox="0 0 24 24" class="v-ico"><path d="M4 14.5c4-6.5 12-6.5 16 0"/><circle cx="12" cy="16.8" r="1.4"/></svg>',
    more:    '<svg viewBox="0 0 24 24" class="v-ico"><circle cx="5.5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="18.5" cy="12" r="1.2"/></svg>',
    grip:    '<svg viewBox="0 0 24 24" class="v-ico"><circle cx="9" cy="6" r="1.15"/><circle cx="15" cy="6" r="1.15"/><circle cx="9" cy="12" r="1.15"/><circle cx="15" cy="12" r="1.15"/><circle cx="9" cy="18" r="1.15"/><circle cx="15" cy="18" r="1.15"/></svg>',
    layout:  '<svg viewBox="0 0 24 24" class="v-ico"><rect x="3.5" y="4" width="7" height="7" rx="1.6"/><rect x="13.5" y="4" width="7" height="7" rx="1.6"/><rect x="3.5" y="13.5" width="7" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="7" height="6.5" rx="1.6"/></svg>',
    chevR:   '<svg viewBox="0 0 24 24" class="v-ico v-ico-xs cz-acc-chev"><path d="m9 6 6 6-6 6"/></svg>',
    close:   '<svg viewBox="0 0 24 24" class="v-ico"><line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/></svg>',
    trash:   '<svg viewBox="0 0 24 24" class="v-ico"><path d="M3 6h18"/><path d="M8 6V4.5A1.5 1.5 0 0 1 9.5 3h5A1.5 1.5 0 0 1 16 4.5V6"/><path d="M19 6v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></svg>',
    up:      '<svg viewBox="0 0 24 24" class="v-ico"><path d="m18 15-6-6-6 6"/></svg>',
    down:    '<svg viewBox="0 0 24 24" class="v-ico"><path d="m6 9 6 6 6-6"/></svg>',
    copy:    '<svg viewBox="0 0 24 24" class="v-ico"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>',
    chevD:   '<svg viewBox="0 0 24 24" class="v-ico v-ico-xs"><path d="m6 9 6 6 6-6"/></svg>',
    keys:    '<svg viewBox="0 0 24 24" class="v-ico"><rect x="3" y="6" width="18" height="12" rx="2"/><line x1="7" y1="10" x2="7.01" y2="10"/><line x1="11" y1="10" x2="11.01" y2="10"/><line x1="15" y1="10" x2="15.01" y2="10"/><line x1="8" y1="14" x2="16" y2="14"/></svg>',
    hand:    '<svg viewBox="0 0 24 24" class="v-ico"><path d="M18 11V6a1.5 1.5 0 0 0-3 0v4"/><path d="M15 10V4.5a1.5 1.5 0 0 0-3 0V10"/><path d="M12 10V5.5a1.5 1.5 0 0 0-3 0V12"/><path d="M9 12v-1.5a1.5 1.5 0 0 0-3 0V15a6 6 0 0 0 12 0v-4"/></svg>',
    eye:     '<svg viewBox="0 0 24 24" class="v-ico"><path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12Z"/><circle cx="12" cy="12" r="2.8"/></svg>',
    chord:   '<svg viewBox="0 0 24 24" class="v-ico"><ellipse cx="9" cy="17.5" rx="2.8" ry="2" transform="rotate(-15 9 17.5)"/><ellipse cx="9" cy="12.5" rx="2.8" ry="2" transform="rotate(-15 9 12.5)"/><ellipse cx="9" cy="7.5" rx="2.8" ry="2" transform="rotate(-15 9 7.5)"/><line x1="11.8" y1="17.5" x2="11.8" y2="4.5"/></svg>',
    flip:    '<svg viewBox="0 0 24 24" class="v-ico"><path d="M7 4v16M7 4l-3 3M7 4l3 3"/><path d="M17 20V4M17 20l-3-3M17 20l3-3"/></svg>',
    enharm:  '<svg viewBox="0 0 24 24" class="v-ico"><path d="M4 9h14l-3-3"/><path d="M20 15H6l3 3"/></svg>',
    metro:   '<svg viewBox="0 0 24 24" class="v-ico"><path d="M6 20h12L14.5 4h-5L6 20Z"/><line x1="12" y1="15" x2="17" y2="7"/></svg>'
  };

  // Plantillas rápidas para Nueva Partitura (Mejora #7)
  const TEMPLATES = [
    { label: "Piano · Sol",     instrument: "piano",  clef: "treble", ts: "4/4", key: "C",  tempo: 90 },
    { label: "Guitarra · 3/4",  instrument: "guitar", clef: "treble", ts: "3/4", key: "Dm", tempo: 72 },
    { label: "Violonchelo · Fa",instrument: "cello",  clef: "bass",   ts: "4/4", key: "C",  tempo: 76 },
    { label: "Voz · Sol",       instrument: "voice",  clef: "treble", ts: "4/4", key: "F",  tempo: 84 }
  ];

  let root = null;
  let score = null;
  let currentDocId = "doc-current";
  let currentDocMeta = { category: "created", createdAt: Date.now() };
  let savedRecords = [];
  let saveTimer = null;
  let saveState = "Guardado";
  let lastLayout = [];
  let lastSvg = null;
  let lastInkConversion = null;
  let inkPillActive = false;    // B4: mantiene visible la píldora de trazo libre tras render()
  let inkPillTimer = null;
  let sharedActivePenId = null; // Estado global de lápiz activo para blindar rechazo de palma
  let lastPenActivityAt = 0;    // Marca temporal de actividad del stylus (hover/trazo)
  let isMultiTouchPinching = false;
  let cancelTouchZoom = () => {};
  let cancelSingleCanvasGesture = () => {};

  const EB_LAYOUT_ORDER = ["sibelius", "sibelius-h", "col2", "row2", "col1"];
  const EB_LAYOUT_LABELS = {
    "sibelius": "Menú tipo Sibelius",
    "sibelius-h": "Menú Sibelius acostado",
    "col2": "Doble lista",
    "row2": "Doble lista acostada",
    "col1": "Lista sencilla original"
  };

  const ui = {
    tool: "ink",          // Modo Universal unificado (Stylus escribe tinta; Dedo/Ratón selecciona, arrastra, barras y zoom)
    drawer: null,         // expr | struct | null
    exprOpen: { tech: true, art: false, dyn: false, slur: false, bar: false, ink: false },
    ebLayout: "col1",     // col1 | sibelius | sibelius-h | col2 | row2
    dur: "q", dots: 0, accArm: null, tuplet: null, chordMode: false,
    pitchStrip: false,    // Mejora #2: oculta por defecto
    touchWrite: false,
    penDetected: false,
    showRawInk: true,     // Paso 3: mostrar trazos originales tenues
    brush: null,          // Mejora #6: { type: "art"|"dyn"|"tech", value, label }
    voice: 0, caret: { m: 0, i: 0 }, sel: null,
    colorVoices: true, playing: false, modal: null,
    modalMode: "edit",    // Mejora #7: "edit" (Esta obra) | "new" (Nueva partitura)
    miniPop: null,        // Mejora #8 / #1 / #10
    barTarget: null,      // Fase B: índice de compás al tocar barra in-place
    metronome: false,     // Fase B: metrónomo en reproducción
    mutedVoices: [false, false, false, false],
    searchQuery: "",      // Fase B: Buscador Universal (Ctrl+K)
    trainScope: "essential", trainCat: "universal", trainSub: "u-3", trainSym: "note_q", trainTest: false,
    page: 0,              // Página actual (paginación automática tamaño Carta)
    zoom: 1, panX: 0, panY: 0, // Motor de zoom focal + paneo (idéntico al Modo Estudio)
    expMenuOpen: false,
    libFilter: "all", libQuery: "", libSort: "modified"
  };
  const undoStack = [], redoStack = [];
  const cleanups = [];

  const $ = sel => root.querySelector(sel);
  const $$ = sel => Array.from(root.querySelectorAll(sel));
  const css = name => getComputedStyle(document.body).getPropertyValue(name).trim();
  function on(target, type, fn, opts) { target.addEventListener(type, fn, opts); cleanups.push(() => target.removeEventListener(type, fn, opts)); }

  // ======================================================================
  // Persistencia Offline (IndexedDB)
  // ======================================================================
  function persistNow(categoryOverride) {
    if (typeof CzStorage === "undefined" || !score) return Promise.resolve();
    if (categoryOverride) currentDocMeta.category = categoryOverride;
    const rec = CzStorage.makeRecord(currentDocId, score, currentDocMeta);
    saveState = "Guardado offline";
    return CzStorage.save(rec).then(() => CzStorage.setLastId(currentDocId)).then(async () => {
      savedRecords = await CzStorage.list();
      syncFolioFooter();
    }).catch(() => {});
  }
  function scheduleAutoSave() {
    if (typeof CzStorage === "undefined" || !score) return;
    if (currentDocMeta.category === "created" && flatAllNotes().length > 0) currentDocMeta.category = "modified";
    saveState = "Guardando…";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => persistNow(), 320);
  }

  // ======================================================================
  // Acceso al modelo
  // ======================================================================
  const staff = () => score.staves[0];
  const measures = () => staff().measures;
  const readNotesOf = (m, vi = ui.voice) => M.voiceNotes(measures()[m], vi);
  const notesOf = (m, vi = ui.voice) => M.ensureVoice(measures()[m], vi).notes;
  const capNow = () => M.capacity(score.metadata.timeSignature);
  const visible = () => root && root.classList.contains("active");

  function ensureMeasures(count) {
    const ms = measures();
    while (ms.length < count) ms.push(M.emptyMeasure(ms.length + 1));
  }
  const SYS_PAGE_1 = 4;
  const SYS_PAGE_N = 5;

  function displayCount() {
    const mps = score.settings.measuresPerSystem;
    const capP1 = SYS_PAGE_1 * mps;
    let last = -1;
    measures().forEach((m, i) => { if (M.measureHasAnyNotes(m)) last = i; });
    last = Math.max(last, ui.caret.m);
    const minNeeded = Math.max(score.settings.systems * mps, Math.ceil((last + 1) / mps) * mps, measures().length);
    if (minNeeded <= capP1) return Math.min(capP1, Math.max(score.settings.systems * mps, Math.ceil((last + 1) / mps) * mps));
    const extraPages = Math.ceil((minNeeded - capP1) / (SYS_PAGE_N * mps));
    return capP1 + extraPages * SYS_PAGE_N * mps;
  }

  function pageForMeasure(mIdx) {
    const mps = score.settings.measuresPerSystem;
    const capP1 = SYS_PAGE_1 * mps;
    if (mIdx < capP1) return 0;
    return 1 + Math.floor((mIdx - capP1) / (SYS_PAGE_N * mps));
  }

  function pageInfo() {
    const mps = score.settings.measuresPerSystem;
    const capP1 = SYS_PAGE_1 * mps;
    const capPN = SYS_PAGE_N * mps;
    const totalMeasures = displayCount();
    const totalPages = totalMeasures <= capP1 ? 1 : 1 + Math.ceil((totalMeasures - capP1) / capPN);
    ui.page = Math.max(0, Math.min(ui.page, totalPages - 1));
    const startMeasure = ui.page === 0 ? 0 : capP1 + (ui.page - 1) * capPN;
    const count = ui.page === 0 ? Math.min(capP1, totalMeasures) : Math.min(capPN, totalMeasures - startMeasure);
    return { page: ui.page, totalPages, startMeasure, count, totalMeasures };
  }

  function goToPage(p) {
    const info = pageInfo();
    const next = Math.max(0, Math.min(info.totalPages - 1, p));
    if (next === ui.page) return;
    ui.page = next;
    ui.sel = null;
    ui.zoom = 1; ui.panX = 0; ui.panY = 0;
    applyFolioTransform();
    const nextInfo = pageInfo();
    ui.caret = { m: nextInfo.startMeasure, i: readNotesOf(nextInfo.startMeasure, ui.voice).length };
    render();
  }

  function addBlankPage() {
    const mps = score.settings.measuresPerSystem;
    const capP1 = SYS_PAGE_1 * mps;
    const capPN = SYS_PAGE_N * mps;
    const info = pageInfo();
    const newTotal = info.totalPages === 1 ? capP1 + capPN : capP1 + info.totalPages * capPN;
    pushHistory();
    ensureMeasures(newTotal);
    ui.page = info.totalPages;
    ui.sel = null;
    ui.zoom = 1; ui.panX = 0; ui.panY = 0;
    applyFolioTransform();
    const nextStart = capP1 + (ui.page - 1) * capPN;
    ui.caret = { m: nextStart, i: 0 };
    toast(`Página ${ui.page + 1} añadida`);
    render();
  }

  // ======================================================================
  // Historial
  // ======================================================================
  const snapshot = () => JSON.stringify(score);
  function pushHistory() {
    undoStack.push(snapshot());
    if (undoStack.length > 120) undoStack.shift();
    redoStack.length = 0;
  }
  function restore(json) {
    score = JSON.parse(json);
    ui.sel = null;
    ensureMeasures(displayCount());
    ui.caret.m = Math.min(ui.caret.m, measures().length - 1);
    ui.caret.i = Math.min(ui.caret.i, readNotesOf(ui.caret.m, ui.voice).length);
  }
  function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); restore(undoStack.pop()); render(); }
  function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); render(); }

  function findNote(id) {
    const ms = measures();
    for (let m = 0; m < ms.length; m++) {
      for (let vi = 0; vi < ms[m].voices.length; vi++) {
        const notes = ms[m].voices[vi].notes;
        for (let i = 0; i < notes.length; i++) if (notes[i].id === id) return { m, vi, i, note: notes[i] };
      }
    }
    return null;
  }
  function flatVoiceNotes(vi) {
    const out = [];
    measures().forEach((ms, m) => M.voiceNotes(ms, vi).forEach((note, i) => out.push({ m, vi, i, note })));
    return out;
  }
  function flatAllNotes() {
    const out = [];
    measures().forEach((ms, m) => ms.voices.forEach((v, vi) => v.notes.forEach((note, i) => out.push({ m, vi, i, note }))));
    return out;
  }
  const selectedLoc = () => (ui.sel ? findNote(ui.sel) : null);

  let toastTimer;
  function toast(msg) {
    const t = $(".cz-ed-toast");
    if (!t) return;
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2300);
  }

  // Mantener siempre visible la barra inferior de modos y la cápsula BachGPT
  function syncWritingFocus() {
    document.body.classList.remove("writing-focus");
    const h = document.getElementById("dockRevealHandle");
    if (h) h.classList.add("hidden");
  }

  // ======================================================================
  // Edición musical
  // ======================================================================
  function referenceDiatonic() {
    const loc = selectedLoc();
    if (loc && !loc.note.rest) return M.diatonic(loc.note.keys[loc.note.keys.length - 1]);
    const vi = ui.voice, flat = flatVoiceNotes(vi);
    let before = 0;
    for (let m = 0; m < ui.caret.m; m++) before += readNotesOf(m, vi).length;
    before += ui.caret.i;
    for (let k = Math.min(before, flat.length) - 1; k >= 0; k--) {
      if (!flat[k].note.rest) return M.diatonic(flat[k].note.keys[flat[k].note.keys.length - 1]);
    }
    const base = M.diatonic(CLEF_REF[staff().clef]);
    return VOICE_META[vi].stem < 0 ? base - 4 : base;
  }
  function nearestOctave(step, refDia) {
    let best = 4, bestD = 1e9;
    for (let oct = 0; oct <= 8; oct++) {
      const d = Math.abs(oct * 7 + STEPS.indexOf(step) - refDia);
      if (d < bestD) { bestD = d; best = oct; }
    }
    return best;
  }
  function defaultAccFor(step) { return M.keySigAccidentals(score.metadata.key)[step] || 0; }

  function makeNoteObj(opts) {
    const n = {
      id: M.genId(),
      keys: opts.rest ? [REST_KEY[staff().clef]] : [opts.key],
      duration: opts.duration || ui.dur,
      dots: opts.dots !== undefined ? opts.dots : ui.dots,
      rest: !!opts.rest,
      accidental: opts.rest ? null : M.accidentalOf(opts.key),
      provenance: {
        source: opts.source || "keyboard",
        confidence: opts.confidence || 1.0,
        ...(opts.strokeIds ? { strokeIds: opts.strokeIds } : {})
      }
    };
    if (opts.tuplet) n.tuplet = opts.tuplet;
    if (opts.tieNext) n.tieNext = true;
    return n;
  }
  const fits = (m, vi = ui.voice) => M.measureTicks(measures()[m], vi) <= capNow();
  // Última nota convertida desde tinta: permite que una plica/corchete dibujado después EDITE esa nota (no cree otra)
  let recentNote = null;
  const RECENT_NOTE_MS = 4000;

  // Reacomoda un compás desbordado: las notas sobrantes (siempre enteras) pasan al inicio del siguiente compás.
  function reflowMeasure(m, vi, depth = 0) {
    if (depth > 64) return;
    const cap = capNow();
    const list = notesOf(m, vi);
    let moved = false;
    while (list.length > 1 && list.reduce((s, n) => s + M.noteTicks(n), 0) > cap) {
      ensureMeasures(m + 2);
      notesOf(m + 1, vi).unshift(list.pop());
      moved = true;
    }
    if (moved) reflowMeasure(m + 1, vi, depth + 1);
  }

  /**
   * ÚNICA puerta de inserción de notas (teclado, toque y stylus). Delega la matemática de compás en
   * CzModel.planInsertion y garantiza que ningún compás supere jamás su capacidad:
   *  A) Cabe completo → compás actual.   B) Compás lleno → inicio del compás siguiente.
   *  C) Excede parcialmente → partes ligadas (tie), sin avisos bloqueantes.
   * Los silencios automáticos de relleno (autoFill) no bloquean: se reemplazan por la nota nueva.
   */
  function insertAtCaret(note, skipHistory = false) {
    const m = ui.caret.m, vi = ui.voice;
    let i = ui.caret.i;
    ensureMeasures(m + 1);
    const cap = capNow();
    const list = notesOf(m, vi);
    for (let k = list.length - 1; k >= 0; k--) {
      if (list[k].autoFill) { list.splice(k, 1); if (k < i) i--; }
    }
    i = Math.max(0, Math.min(i, list.length));
    const used = M.usedTicks(measures()[m], vi), total = M.noteTicks(note);
    const isAppend = i >= list.length;
    const plan = M.planInsertion(used, cap, total);

    // Caso A — cabe completo
    if (plan.kind === "fit") {
      if (!skipHistory) pushHistory();
      list.splice(i, 0, note);
      ui.caret = { m, i: i + 1 };
      if (used + total >= cap) { ensureMeasures(m + 2); ui.caret = { m: m + 1, i: 0 }; }
      ui.accArm = null;
      return true;
    }

    // Inserción en medio de un compás sin espacio: la nota entra completa y la cola pasa al siguiente compás
    if (!isAppend) {
      if (!skipHistory) pushHistory();
      list.splice(i, 0, note);
      reflowMeasure(m, vi);
      ui.caret = { m, i: Math.min(i + 1, notesOf(m, vi).length) };
      ui.accArm = null;
      return true;
    }

    // Caso B — compás lleno (o tresillo que no cabe): se inserta al inicio del compás siguiente
    if (plan.kind === "next" || (note.tuplet && used > 0)) {
      if (!skipHistory) pushHistory();
      ensureMeasures(m + 2);
      ui.caret = { m: m + 1, i: 0 };
      return insertAtCaret(note, true);
    }

    // Caso C — excede parcialmente: división automática con ligaduras (regla Dorico)
    if (!skipHistory) pushHistory();
    const src = note.provenance ? note.provenance.source : "keyboard";
    const conf = note.provenance ? note.provenance.confidence : 1.0;
    const maxOffset = plan.segments.reduce((mx, s) => Math.max(mx, s.measureOffset), 0);
    ensureMeasures(m + maxOffset + 2);
    const startIdx = {};
    plan.segments.forEach((s, n) => {
      const seg = makeNoteObj({
        key: note.keys[0], rest: note.rest, duration: s.duration, dots: s.dots,
        tieNext: !note.rest && (s.tieNext || (n === plan.segments.length - 1 && !!note.tieNext)),
        source: src, confidence: conf
      });
      if (!note.rest && note.keys.length > 1) seg.keys = note.keys.slice();
      if (n === 0) ["articulation", "technique", "dynamic", "slurStart"].forEach(k => { if (note[k]) seg[k] = note[k]; });
      if (n === plan.segments.length - 1 && note.slurEnd) seg.slurEnd = note.slurEnd;
      const target = notesOf(m + s.measureOffset, vi);
      if (s.measureOffset === 0) target.push(seg);
      else { startIdx[s.measureOffset] = startIdx[s.measureOffset] || 0; target.splice(startIdx[s.measureOffset]++, 0, seg); }
    });
    for (let off = 1; off <= maxOffset; off++) reflowMeasure(m + off, vi);
    const lastM = m + maxOffset;
    if (M.usedTicks(measures()[lastM], vi) >= cap) {
      ensureMeasures(lastM + 2);
      ui.caret = { m: lastM + 1, i: 0 };
    } else {
      ui.caret = { m: lastM, i: startIdx[maxOffset] || notesOf(lastM, vi).length };
    }
    ui.accArm = null;
    if (!note.rest) toast("Nota dividida con ligadura sobre barra");
    return true;
  }

  function stampPitch(step) {
    const loc = selectedLoc();
    let acc = defaultAccFor(step);
    if (ui.accArm === "#") acc = 1; else if (ui.accArm === "b") acc = -1;
    else if (ui.accArm === "##") acc = 2; else if (ui.accArm === "bb") acc = -2;
    else if (ui.accArm === "n") acc = 0;

    if (ui.chordMode) {
      let target = loc;
      if (!target) {
        const cur = readNotesOf(ui.caret.m, ui.voice);
        if (ui.caret.i > 0 && cur[ui.caret.i - 1] && !cur[ui.caret.i - 1].rest) {
          target = { m: ui.caret.m, vi: ui.voice, i: ui.caret.i - 1, note: cur[ui.caret.i - 1] };
        }
      }
      if (target && !target.note.rest) {
        const topDia = M.diatonic(target.note.keys[target.note.keys.length - 1]);
        const key = M.makeKey(step, acc, nearestOctave(step, topDia + 2));
        if (!target.note.keys.includes(key)) {
          pushHistory();
          target.note.keys = M.sortKeys([...target.note.keys, key]);
          ui.accArm = null;
          target.note.keys.forEach(k => previewTone(M.keyToMidi(k)));
          return render();
        }
        return;
      }
    }

    const key = M.makeKey(step, acc, nearestOctave(step, referenceDiatonic()));
    if (loc) {
      pushHistory();
      loc.note.rest = false; loc.note.keys = [key]; loc.note.accidental = M.accidentalOf(key);
      loc.note.provenance = { source: "keyboard", confidence: 1.0 };
      ui.accArm = null;
    } else if (!insertAtCaret(makeNoteObj({ key, tuplet: ui.tuplet }))) return;
    previewTone(M.keyToMidi(key));
    render();
  }

  function actVoice(vi) {
    if (vi < 0 || vi >= M.MAX_VOICES) return;
    const loc = selectedLoc();
    if (loc) {
      if (loc.vi === vi) { ui.voice = vi; return render(); }
      if (M.measureTicks(measures()[loc.m], vi) + M.noteTicks(loc.note) > capNow()) {
        toast(`No cabe en ${VOICE_META[vi].label} del compás ${loc.m + 1}.`);
        return;
      }
      pushHistory();
      const [moved] = notesOf(loc.m, loc.vi).splice(loc.i, 1);
      const dest = notesOf(loc.m, vi);
      dest.push(moved);
      ui.voice = vi; ui.sel = moved.id; ui.caret = { m: loc.m, i: dest.length };
      toast(`Nota movida a ${VOICE_META[vi].label}`);
      return render();
    }
    ui.voice = vi;
    ensureMeasures(ui.caret.m + 1);
    ui.caret = { m: ui.caret.m, i: readNotesOf(ui.caret.m, vi).length };
    render();
  }

  function actDuration(d) {
    const loc = selectedLoc();
    ui.dur = d;
    if (loc) {
      const old = loc.note.duration;
      loc.note.duration = d;
      const ok = fits(loc.m, loc.vi);
      loc.note.duration = old;
      if (!ok) { ui.dur = old; toast("Esa figura no cabe en el compás."); }
      else { pushHistory(); loc.note.duration = d; }
    }
    render();
  }
  function actDot() {
    const loc = selectedLoc();
    if (loc) {
      const old = loc.note.dots || 0, next = (old + 1) % 3;
      loc.note.dots = next;
      const ok = fits(loc.m, loc.vi);
      loc.note.dots = old;
      if (!ok) toast("El puntillo no cabe en el compás.");
      else { pushHistory(); loc.note.dots = next; ui.dots = next; }
    } else ui.dots = (ui.dots + 1) % 3;
    render();
  }
  function actAccidental(a) {
    const loc = selectedLoc();
    if (loc && !loc.note.rest) {
      const idx = loc.note.keys.length - 1, p = M.parseKey(loc.note.keys[idx]);
      let acc;
      if (a === "#") acc = p.acc === 1 ? defaultAccFor(p.step) : 1;
      else if (a === "b") acc = p.acc === -1 ? defaultAccFor(p.step) : -1;
      else if (a === "##") acc = p.acc === 2 ? defaultAccFor(p.step) : 2;
      else if (a === "bb") acc = p.acc === -2 ? defaultAccFor(p.step) : -2;
      else acc = 0;
      pushHistory();
      loc.note.keys[idx] = M.makeKey(p.step, acc, p.oct);
      loc.note.accidental = M.accidentalOf(loc.note.keys[0]);
      previewTone(M.keyToMidi(loc.note.keys[idx]));
    } else ui.accArm = ui.accArm === a ? null : a;
    render();
  }
  function actRest() {
    const loc = selectedLoc();
    if (loc) {
      pushHistory();
      if (loc.note.rest) {
        const ref = referenceDiatonic(), step = STEPS[((ref % 7) + 7) % 7];
        loc.note.rest = false; loc.note.keys = [M.makeKey(step, defaultAccFor(step), Math.floor(ref / 7))];
        loc.note.accidental = M.accidentalOf(loc.note.keys[0]);
      } else { loc.note.rest = true; loc.note.accidental = null; loc.note.tieNext = false; }
    } else if (!insertAtCaret(makeNoteObj({ rest: true, tuplet: ui.tuplet }))) return;
    render();
  }
  function actFullMeasureRest() {
    const m = ui.caret.m, vi = ui.voice;
    ensureMeasures(m + 1);
    pushHistory();
    notesOf(m, vi).length = 0;
    M.splitTicksToDurations(capNow()).forEach(p => notesOf(m, vi).push(makeNoteObj({ rest: true, duration: p.duration, dots: p.dots })));
    ensureMeasures(m + 2);
    ui.sel = null; ui.caret = { m: m + 1, i: 0 };
    render();
  }
  function actDuplicateSelected() {
    const loc = selectedLoc();
    if (!loc) return;
    const copy = JSON.parse(JSON.stringify(loc.note));
    copy.id = M.genId();
    ui.voice = loc.vi;
    ui.caret = { m: loc.m, i: loc.i + 1 };
    ui.sel = null;
    if (insertAtCaret(copy)) {
      if (!copy.rest) copy.keys.forEach(k => previewTone(M.keyToMidi(k)));
      render();
    }
  }
  function actTie() {
    const loc = selectedLoc();
    if (!loc || loc.note.rest) { toast("Selecciona una nota para ligar."); return; }
    pushHistory();
    loc.note.tieNext = !loc.note.tieNext;
    render();
  }
  function actSlur(which) {
    const loc = selectedLoc();
    if (!loc || loc.note.rest) { toast("Selecciona una nota para la ligadura de fraseo."); return; }
    pushHistory();
    if (which === "start") loc.note.slurStart = !loc.note.slurStart;
    else loc.note.slurEnd = !loc.note.slurEnd;
    render();
  }
  // Mejora #6: si hay nota seleccionada aplica al instante; si no, arma brocha de 1 toque
  function actArticulation(code) {
    const loc = selectedLoc();
    if (loc && !loc.note.rest) {
      pushHistory();
      loc.note.articulation = loc.note.articulation === code ? null : code;
      return render();
    }
    const meta = ARTICULATIONS.find(a => a.code === code);
    ui.brush = ui.brush && ui.brush.type === "art" && ui.brush.value === code
      ? null : { type: "art", value: code, label: meta ? meta.label : code };
    ui.drawer = null;
    render();
  }
  function actDynamic(dyn) {
    const loc = selectedLoc();
    if (loc) {
      pushHistory();
      loc.note.dynamic = loc.note.dynamic === dyn ? null : dyn;
      return render();
    }
    ui.brush = ui.brush && ui.brush.type === "dyn" && ui.brush.value === dyn
      ? null : { type: "dyn", value: dyn, label: `Dinámica ${dyn}` };
    ui.drawer = null;
    render();
  }
  function actTuplet() {
    const loc = selectedLoc();
    if (loc) {
      pushHistory();
      loc.note.tuplet = loc.note.tuplet === 3 ? null : 3;
      if (!fits(loc.m, loc.vi)) { loc.note.tuplet = loc.note.tuplet === 3 ? null : 3; toast("No cabe en el compás."); }
    } else {
      ui.tuplet = ui.tuplet === 3 ? null : 3;
      toast(ui.tuplet === 3 ? "Modo tresillo (3:2) activado" : "Modo tresillo desactivado");
    }
    render();
  }
  function actBarline(type) {
    const loc = selectedLoc(), m = loc ? loc.m : ui.caret.m;
    ensureMeasures(m + 1);
    pushHistory();
    measures()[m].barline = measures()[m].barline === type ? null : type;
    render();
  }
  function actAddMeasure() {
    pushHistory();
    measures().push(M.emptyMeasure(measures().length + 1));
    score.settings.systems = Math.max(score.settings.systems, Math.ceil(measures().length / score.settings.measuresPerSystem));
    render();
  }

  function transposeSelected(fn) {
    const loc = selectedLoc();
    if (!loc || loc.note.rest) { toast("Selecciona una nota."); return; }
    pushHistory();
    loc.note.keys = M.sortKeys(loc.note.keys.map(fn));
    loc.note.accidental = M.accidentalOf(loc.note.keys[0]);
    loc.note.keys.forEach(k => previewTone(M.keyToMidi(k)));
    render();
  }
  function actStep(dir) {
    transposeSelected(k => {
      const dia = M.diatonic(k) + dir, step = STEPS[((dia % 7) + 7) % 7];
      return M.makeKey(step, defaultAccFor(step), Math.floor(dia / 7));
    });
  }
  const actSemi = dir => transposeSelected(k => M.midiToKey(M.keyToMidi(k) + dir, dir > 0));
  const actOct = dir => transposeSelected(k => { const p = M.parseKey(k); return M.makeKey(p.step, p.acc, p.oct + dir); });

  function actDelete() {
    const loc = selectedLoc();
    if (loc) {
      pushHistory();
      notesOf(loc.m, loc.vi).splice(loc.i, 1);
      ui.voice = loc.vi; ui.caret = { m: loc.m, i: loc.i }; ui.sel = null;
    } else {
      const { m, i } = ui.caret, vi = ui.voice;
      if (i > 0) { pushHistory(); notesOf(m, vi).splice(i - 1, 1); ui.caret.i = i - 1; }
      else if (m > 0 && readNotesOf(m - 1, vi).length) {
        pushHistory(); notesOf(m - 1, vi).pop();
        ui.caret = { m: m - 1, i: readNotesOf(m - 1, vi).length };
      }
    }
    render();
  }
  function select(id) {
    const loc = findNote(id);
    // Si hay brocha armada (Mejora #6), aplicar en 1 toque sin cambiar selección
    if (ui.brush && loc) {
      pushHistory();
      if (ui.brush.type === "art" && !loc.note.rest) {
        loc.note.articulation = loc.note.articulation === ui.brush.value ? null : ui.brush.value;
      } else if (ui.brush.type === "dyn") {
        loc.note.dynamic = loc.note.dynamic === ui.brush.value ? null : ui.brush.value;
      } else if (ui.brush.type === "tech" && !loc.note.rest) {
        loc.note.technique = loc.note.technique === ui.brush.value ? null : ui.brush.value;
      }
      toast(`${ui.brush.label} aplicada`);
      return render();
    }
    ui.sel = id;
    if (loc) {
      ui.voice = loc.vi;
      ui.caret = { m: loc.m, i: loc.i + 1 };
      ui.dur = loc.note.duration;
      if (!loc.note.rest) loc.note.keys.forEach(k => previewTone(M.keyToMidi(k)));
    }
    render();
  }
  function caretAfter(m, i, vi = ui.voice) {
    if (i >= readNotesOf(m, vi).length && M.measureTicks(measures()[m], vi) >= capNow()) {
      ensureMeasures(m + 2); ui.caret = { m: m + 1, i: 0 };
    } else ui.caret = { m, i };
  }
  function actLeft() {
    const loc = selectedLoc(), vi = loc ? loc.vi : ui.voice, flat = flatVoiceNotes(vi);
    let idx;
    if (loc) idx = flat.findIndex(f => f.note.id === loc.note.id) - 1;
    else { let before = 0; for (let m = 0; m < ui.caret.m; m++) before += readNotesOf(m, vi).length; idx = before + ui.caret.i - 1; }
    if (idx >= 0) select(flat[idx].note.id);
  }
  function actRight() {
    const loc = selectedLoc();
    if (!loc) return;
    const flat = flatVoiceNotes(loc.vi);
    const idx = flat.findIndex(f => f.note.id === loc.note.id) + 1;
    if (idx < flat.length) select(flat[idx].note.id);
    else { ui.sel = null; caretAfter(loc.m, loc.i + 1, loc.vi); render(); }
  }
  function actMeasure(dir) {
    const m = Math.max(0, ui.caret.m + dir);
    ensureMeasures(m + 1);
    ui.sel = null; ui.caret = { m, i: readNotesOf(m, ui.voice).length };
    render();
  }

  // ======================================================================
  // Biblioteca, plantillas y conversión reversible de tinta (Paso 3)
  // ======================================================================
  async function createNewFromModal() {
    pushHistory();
    const next = M.createEmptyScore();
    next.metadata.title = $("#cz-s-title").value.trim() || "Sin título";
    next.metadata.composer = $("#cz-s-composer").value.trim();
    next.metadata.instrument = $("#cz-s-instrument").value;
    next.metadata.key = $("#cz-s-key").value;
    next.metadata.timeSignature = $("#cz-s-timeSignature").value;
    next.metadata.tempoBpm = Math.min(240, Math.max(30, +$("#cz-s-tempoBpm").value || 90));
    next.settings.measuresPerSystem = +$("#cz-s-mps").value || 3;
    next.settings.systems = +$("#cz-s-systems").value || 2;
    next.settings.playbackSpeed = Math.min(200, Math.max(25, +$("#cz-s-speed").value || 100));
    next.settings.titleFont = $("#cz-s-titleFont").value;
    next.settings.textFont = $("#cz-s-textFont").value;
    next.settings.shortcutPreset = $("#cz-s-shortcutPreset").value;
    next.settings.previewSound = $("[data-set='previewSound']").checked;
    next.staves[0].clef = $("#cz-s-clef").value;
    ui.colorVoices = $("[data-set='colorVoices']").checked;
    score = next;
    currentDocId = "doc-" + Date.now().toString(36);
    currentDocMeta = { category: "created", createdAt: Date.now() };
    ui.sel = null; ui.voice = 0; ui.caret = { m: 0, i: 0 };
    await persistNow("created");
    closeModal();
    toast("Nueva partitura creada y guardada");
    render();
  }

  function applyTemplate(idx) {
    const t = TEMPLATES[idx];
    if (!t) return;
    $("#cz-s-title").value = "Nueva obra";
    $("#cz-s-composer").value = "";
    $("#cz-s-instrument").value = t.instrument;
    $("#cz-s-clef").value = t.clef;
    $("#cz-s-timeSignature").value = t.ts;
    $("#cz-s-key").value = t.key;
    $("#cz-s-tempoBpm").value = t.tempo;
  }

  async function openLibraryDoc(id) {
    if (id === currentDocId) { closeModal(); return; }
    await persistNow();
    const rec = await CzStorage.get(id);
    if (!rec || !rec.score) return;
    pushHistory();
    score = M.migrateLegacy(JSON.parse(JSON.stringify(rec.score)));
    currentDocId = rec.id;
    currentDocMeta = { category: rec.category || "modified", createdAt: rec.createdAt || Date.now() };
    await CzStorage.setLastId(currentDocId);
    ui.sel = null; ui.voice = 0;
    let firstEmpty = 0;
    score.staves[0].measures.forEach((m, idx) => { if (M.measureHasAnyNotes(m)) firstEmpty = idx + 1; });
    ui.caret = { m: Math.min(firstEmpty, score.staves[0].measures.length - 1), i: 0 };
    closeModal();
    toast(`Abierta: ${score.metadata.title}`);
    render();
  }
  async function duplicateLibraryDoc(id) {
    const rec = await CzStorage.duplicate(id);
    if (!rec) return;
    savedRecords = await CzStorage.list();
    renderLibraryGrid();
    toast(`Duplicada: ${rec.title}`);
  }
  async function deleteLibraryDoc(id) {
    if (savedRecords.length <= 1) { toast("Debe quedar al menos una partitura."); return; }
    await CzStorage.remove(id);
    savedRecords = await CzStorage.list();
    if (id === currentDocId && savedRecords.length) await openLibraryDoc(savedRecords[0].id);
    renderLibraryGrid();
    toast("Partitura eliminada");
  }
  function triggerImportJson() { const inp = $("#czImportFile"); if (inp) { inp.value = ""; inp.click(); } }
  async function handleImportJsonFile(file) {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || !parsed.staves || !parsed.staves.length) throw new Error("inválido");
      const migrated = M.migrateLegacy(parsed);
      const id = "doc-" + Date.now().toString(36);
      const rec = CzStorage.makeRecord(id, migrated, { category: "modified" });
      await CzStorage.save(rec);
      savedRecords = await CzStorage.list();
      await openLibraryDoc(id);
      toast(`Importada: ${rec.title}`);
    } catch (e) { toast("No se pudo importar el archivo JSON."); }
  }

  function showInkPill(label, canRevert, lowConf = false) {
    const p = $("#czInkPill");
    if (!p) return;
    inkPillActive = true;
    p.classList.toggle("low-conf", !!lowConf);
    p.innerHTML = `<span>${label}</span>${canRevert ? `<button data-act="revertInk">${ICO.undo}<span>Revertir trazo</span></button>` : ""}`;
    p.classList.remove("hidden");
    clearTimeout(inkPillTimer);
    inkPillTimer = setTimeout(() => { inkPillActive = false; p.classList.add("hidden"); p.classList.remove("low-conf"); }, 7500);
  }
  function revertLastInk() {
    if (!lastInkConversion) return;
    const { snapshotBefore, strokes, page } = lastInkConversion;
    lastInkConversion = null;
    inkPillActive = false;
    pushHistory();
    restore(snapshotBefore);
    score.inkStrokes = score.inkStrokes || [];
    (strokes || []).forEach(st => score.inkStrokes.push({ ...st, converted: false, page: page ?? ui.page }));
    const p = $("#czInkPill");
    if (p) { p.classList.add("hidden"); p.classList.remove("low-conf"); }
    toast("Conversión revertida · Trazo manuscrito conservado");
    render();
  }

  function actEnharmonic() {
    const loc = selectedLoc();
    if (!loc || loc.note.rest) return toast("Selecciona una nota para cambiar su enarmonía.");
    const nextKeys = loc.note.keys.map(k => M.enharmonicFlip(k));
    if (nextKeys.every((k, i) => k === loc.note.keys[i])) return toast("Esta nota no tiene enarmónico simple.");
    pushHistory();
    loc.note.keys = nextKeys;
    loc.note.accidental = M.accidentalOf(nextKeys[0]);
    toast(`Enarmónico: ${nextKeys[0].toUpperCase()}`);
    render();
  }
  function actFlipStem() {
    const loc = selectedLoc();
    if (!loc || loc.note.rest) return toast("Selecciona una nota para invertir la plica.");
    pushHistory();
    const cur = loc.note.stemDir || (M.diatonic(loc.note.keys[0]) >= M.diatonic(CLEF_REF[staff().clef]) ? -1 : 1);
    loc.note.stemDir = cur > 0 ? -1 : 1;
    render();
  }
  function actTechnique(sym) {
    const loc = selectedLoc();
    if (loc && !loc.note.rest) {
      pushHistory();
      loc.note.technique = loc.note.technique === sym ? null : sym;
      return render();
    }
    ui.brush = (ui.brush && ui.brush.type === "tech" && ui.brush.value === sym) ? null : { type: "tech", value: sym, label: sym };
    if (ui.brush) { ui.drawer = null; toast(`Brocha armada: ${sym} · Toca una nota`); }
    render();
  }
  function actBarlineAt(kind, mi) {
    ensureMeasures(mi + 1);
    pushHistory();
    const m = measures()[mi];
    if (kind === "single") m.barline = null;
    else m.barline = m.barline === kind ? null : kind;
    closeMiniPop();
    render();
  }

  function dispatch(act, triggerEl) {
    const [name, arg, arg2] = act.split(":");
    switch (name) {
      case "exprSec":
        if (ui.exprOpen && arg in ui.exprOpen) ui.exprOpen[arg] = !ui.exprOpen[arg];
        return renderRailAndDrawer();
      case "ebCycleLayout": {
        const curIdx = EB_LAYOUT_ORDER.indexOf(ui.ebLayout || "col1");
        const nextLayout = EB_LAYOUT_ORDER[(curIdx + 1) % EB_LAYOUT_ORDER.length];
        ui.ebLayout = nextLayout;
        const eb = $("#czEntryBar");
        if (eb) {
          eb.dataset.layout = nextLayout;
          eb.style.width = "";
          if (eb.classList.contains("free-pos")) {
            requestAnimationFrame(() => {
              const rr = eb.getBoundingClientRect();
              eb.style.left = Math.min(Math.max(8, rr.left), Math.max(8, window.innerWidth - rr.width - 8)) + "px";
              eb.style.top = Math.min(Math.max(58, rr.top), Math.max(58, window.innerHeight - rr.height - 8)) + "px";
            });
          }
        }
        toast(`Disposición: ${EB_LAYOUT_LABELS[nextLayout]}`);
        return;
      }
      case "ebResetOrigin": {
        ui.ebLayout = "col1";
        const eb = $("#czEntryBar");
        if (eb) {
          eb.dataset.layout = "col1";
          eb.classList.remove("free-pos", "resizing");
          eb.style.left = ""; eb.style.top = ""; eb.style.bottom = ""; eb.style.width = "";
        }
        toast("Barra restaurada a su posición y forma original");
        return;
      }
      case "tool":
        ui.tool = "ink"; ui.drawer = null; ui.brush = null; closeMiniPop();
        syncWritingFocus();
        return render();
      case "drawer": ui.drawer = ui.drawer === arg ? null : arg; closeMiniPop(); return renderRailAndDrawer();
      case "dur": return actDuration(arg);
      case "acc": return actAccidental(arg);
      case "dot": return actDot();
      case "rest": return actRest();
      case "fullRest": return actFullMeasureRest();
      case "dupNote": return actDuplicateSelected();
      case "enharmonic": return actEnharmonic();
      case "flipStem": return actFlipStem();
      case "tech": return actTechnique(arg);
      case "tie": return actTie();
      case "slur": return actSlur(arg);
      case "art": return actArticulation(arg);
      case "dyn": return actDynamic(arg);
      case "clearBrush": ui.brush = null; return render();
      case "tuplet": return actTuplet();
      case "chord": ui.chordMode = !ui.chordMode; closeMiniPop(); toast(ui.chordMode ? "Modo acorde activado" : "Modo acorde desactivado"); return render();
      case "pitchStrip": ui.pitchStrip = !ui.pitchStrip; closeMiniPop(); return renderEntryBar();
      case "touchWrite": ui.touchWrite = !ui.touchWrite; closeMiniPop(); toast(ui.touchWrite ? "Tocar con dedo escribe" : "El lápiz escribe · Los dedos navegan"); return render();
      case "toggleInk": ui.showRawInk = !ui.showRawInk; closeMiniPop(); return render();
      case "clearInk": pushHistory(); score.inkStrokes = []; closeMiniPop(); toast("Trazos manuscritos limpiados"); return render();
      case "revertInk": return revertLastInk();
      case "bar": return actBarline(arg);
      case "barAt": return actBarlineAt(arg, +arg2);
      case "resetZoom": return applyFolioZoom(1);
      case "page": return goToPage(ui.page + (+arg));
      case "addPage": return addBlankPage();
      case "addMeasure": closeMiniPop(); return actAddMeasure();
      case "pbSpeed": score.settings.playbackSpeed = +arg; closeMiniPop(); toast(`Velocidad de estudio: ${arg}%`); return render();
      case "pbMetro": ui.metronome = !ui.metronome; openMiniPop("playback", $("[data-act='play']")); return toast(ui.metronome ? "Metrónomo activado" : "Metrónomo desactivado");
      case "pbMute": {
        const vi = +arg;
        ui.mutedVoices[vi] = !ui.mutedVoices[vi];
        openMiniPop("playback", $("[data-act='play']"));
        return toast(`${VOICE_META[vi].label} ${ui.mutedVoices[vi] ? "silenciada" : "activa"}`);
      }
      case "pitch": return stampPitch(arg);
      case "voice": return actVoice(+arg);
      case "step": return actStep(+arg);
      case "semi": return actSemi(+arg);
      case "oct": return actOct(+arg);
      case "measure": return actMeasure(+arg);
      case "left": return actLeft();
      case "right": return actRight();
      case "delete": return actDelete();
      case "deselect": ui.sel = null; ui.brush = null; closeMiniPop(); return render();
      case "undo": return undo();
      case "redo": return redo();
      case "play": return togglePlay();
      case "modal": return toggleModal(arg);
      case "modalMode": ui.modalMode = arg; return syncModalMode();
      case "tpl": return applyTemplate(+arg);
      case "mini": return openMiniPop(arg, triggerEl);
      case "quickKey": pushHistory(); score.metadata.key = arg; closeMiniPop(); return render();
      case "quickTs": pushHistory(); score.metadata.timeSignature = arg; closeMiniPop(); return render();
      case "quickTempo":
        pushHistory();
        score.metadata.tempoBpm = Math.min(240, Math.max(30, score.metadata.tempoBpm + (+arg)));
        render();
        { const lbl = $("#czMiniPop .cz-ed-label"); if (lbl && ui.miniPop === "tempo") lbl.textContent = `Tempo (♩ = ${score.metadata.tempoBpm})`; }
        return;
      case "quickVoice": closeMiniPop(); return actVoice(+arg);
      case "expMenu": ui.expMenuOpen = !ui.expMenuOpen; return $("#czExpMenu")?.classList.toggle("hidden", !ui.expMenuOpen);
      case "createNew": return createNewFromModal();
      case "openDoc": return openLibraryDoc(arg);
      case "dupDoc": return duplicateLibraryDoc(arg);
      case "delDoc": return deleteLibraryDoc(arg);
      case "exportXml": ui.expMenuOpen = false; $("#czExpMenu")?.classList.add("hidden"); CzExport.downloadMusicXML(score); return toast("MusicXML 4.0 exportado");
      case "exportPdf": ui.expMenuOpen = false; $("#czExpMenu")?.classList.add("hidden"); CzExport.exportVectorPDF(score); return toast("Preparando PDF vectorial tamaño Carta…");
      case "exportJson": ui.expMenuOpen = false; $("#czExpMenu")?.classList.add("hidden"); CzExport.downloadJSON(score); return toast("Respaldo JSON descargado");
      case "importJson": return triggerImportJson();
      case "trainSym": return selectTrainSymbol(arg);
      case "trainScope": ui.trainScope = arg; trainStrokes = []; trainSamplesBuf = []; return renderTrainUI();
      case "trainClear": return clearTrainPad();
      case "trainRecord": return recordTrainSample();
      case "trainNext": return nextTrainSymbol();
      case "trainResetSym": return resetCurrentTrainSymbol();
      case "trainResetAll": return resetAllTrainSymbols();
      case "trainToggleTest": ui.trainTest = !ui.trainTest; return renderTrainUI();
      case "trainExport": if (typeof CzRecognizer !== "undefined") { CzRecognizer.exportLibraryJSON(); toast("Biblioteca de fábrica exportada (.json)"); } return;
      case "trainImport": { const inp = $("#czTrainImportFile"); if (inp) { inp.value = ""; inp.click(); } return; }
      case "inkPick": return resolveInkChoice(+arg);
      case "inkPickClose": return closeInkPicker(false);
      case "inkPickErase": return closeInkPicker(true);
    }
  }

  // ======================================================================
  // Audio local polifónico
  // ======================================================================
  let audioCtx = null, playTimer = null;
  function getAudio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }
  function tone(midi, start, dur, gainPeak = 0.22) {
    const ac = getAudio(), o = ac.createOscillator(), g = ac.createGain();
    o.type = "triangle"; o.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gainPeak, start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(0.08, dur));
    o.connect(g).connect(ac.destination);
    o.start(start); o.stop(start + Math.max(0.08, dur) + 0.02);
  }
  function previewTone(midi) {
    if (score.settings.previewSound === false) return;
    try { tone(midi, getAudio().currentTime, 0.30, 0.21); } catch (e) {}
  }
  function togglePlay() {
    if (ui.playing) return stopPlay();
    const ms = measures();
    let lastIdx = -1;
    ms.forEach((m, idx) => { if (M.measureHasAnyNotes(m)) lastIdx = idx; });
    if (lastIdx < 0) { toast("No hay notas para reproducir."); return; }

    const secPerTick = 60 / (score.metadata.tempoBpm * score.settings.playbackSpeed / 100) / M.QUARTER_TICKS;
    const cap = capNow(), ac = getAudio();
    const startT = ac.currentTime + 0.1;
    let maxEnd = startT;

    for (let vi = 0; vi < M.MAX_VOICES; vi++) {
      if (ui.mutedVoices[vi]) continue;
      let measureT = startT;
      const events = [];
      for (let mi = 0; mi <= lastIdx; mi++) {
        let vt = measureT;
        M.voiceNotes(ms[mi], vi).forEach(n => {
          const d = M.noteTicks(n) * secPerTick;
          events.push({ start: vt, dur: d, note: n });
          vt += d;
        });
        measureT += Math.max(cap * secPerTick, vt - measureT);
      }
      for (let k = 0; k < events.length; k++) {
        const ev = events[k];
        if (ev.note.rest) continue;
        let dur = ev.dur;
        while (ev.note.tieNext && k + 1 < events.length && !events[k + 1].note.rest) {
          k++; dur += events[k].dur;
          if (!events[k].note.tieNext) break;
        }
        const peak = Math.min(0.22, 0.28 / Math.sqrt(Math.max(1, ev.note.keys.length)));
        ev.note.keys.forEach(key => tone(M.keyToMidi(key), ev.start, dur * 0.94, peak));
        if (ev.start + dur > maxEnd) maxEnd = ev.start + dur;
      }
    }

    // Metrónomo de estudio opcional (pulso acentuado en el primer tiempo de cada compás)
    if (ui.metronome) {
      const [tsN, tsD] = score.metadata.timeSignature.split("/").map(Number);
      const beatTicks = Math.round(384 / tsD);
      const beatSec = beatTicks * secPerTick;
      const totalBeats = Math.ceil((maxEnd - startT) / beatSec);
      for (let b = 0; b < totalBeats; b++) {
        const t = startT + b * beatSec;
        const o = ac.createOscillator(), g = ac.createGain();
        o.type = "sine";
        o.frequency.value = b % tsN === 0 ? 1180 : 860;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(b % tsN === 0 ? 0.16 : 0.09, t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
        o.connect(g).connect(ac.destination);
        o.start(t); o.stop(t + 0.05);
      }
    }
    ui.playing = true; syncPlayButton();
    playTimer = setTimeout(stopPlay, (maxEnd - ac.currentTime) * 1000 + 300);
  }
  function stopPlay() {
    clearTimeout(playTimer);
    if (audioCtx) { audioCtx.close(); audioCtx = null; }
    ui.playing = false; syncPlayButton();
  }
  function syncPlayButton() {
    const b = $("[data-act='play']");
    if (!b) return;
    b.classList.toggle("listening", ui.playing);
    b.innerHTML = ui.playing ? ICO.stop : ICO.play;
    b.title = ui.playing ? "Detener reproducción" : "Escuchar partitura";
    b.setAttribute("aria-label", b.title);
  }

  // ======================================================================
  // Construcción del DOM
  // ======================================================================
  function opt(value, label, current) { return `<option value="${value}"${String(value) === String(current) ? " selected" : ""}>${label}</option>`; }
  function fieldSelect(key, label, options) {
    return `<div class="cz-ed-field"><label for="cz-s-${key}">${label}</label><select id="cz-s-${key}" data-set="${key}">${options}</select></div>`;
  }
  function fieldText(key, label, type = "text", extra = "") {
    return `<div class="cz-ed-field"><label for="cz-s-${key}">${label}</label><input id="cz-s-${key}" data-set="${key}" type="${type}" ${extra} /></div>`;
  }

  // ======================================================================
  // Estudio «Entrenar mi escritura» (Modal flotante con lienzo dividido)
  // ======================================================================
  const TRAIN_SVG_REF = {
    note_w: NOTE_SVG.w, note_h: NOTE_SVG.h, note_q: NOTE_SVG.q, note_8: NOTE_SVG["8"], note_16: NOTE_SVG["16"],
    rest_q: NOTE_SVG.rest, mod_dot: NOTE_SVG.dot,
    acc_sharp: NOTE_SVG.sharp, acc_flat: NOTE_SVG.flat, acc_nat: NOTE_SVG.natural,
    bar_double: NOTE_SVG.barDbl, bar_rep_b: NOTE_SVG.barRepB, bar_rep_e: NOTE_SVG.barRepE, bar_end: NOTE_SVG.barEnd,
    line_tie: NOTE_SVG.tie
  };
  let trainStrokes = [];      // Trazos del intento actual sobre el lienzo derecho
  let trainSamplesBuf = [];   // Hasta 3 maneras registradas del símbolo actual antes de consolidar
  let trainTestResult = "";
  let trainPadBound = false;

  function buildTrainModal() {
    return `
      <div class="cz-ed-modal cz-train-modal" role="dialog" aria-modal="true" aria-label="Entrenar mi escritura">
        <div class="cz-ed-modal-head">
          <div>
            <div class="cz-ed-modal-title">Entrenar mi escritura</div>
            <div class="cz-ed-modal-sub">Registra 3 maneras de trazar cada signo para calibrar el motor a tu mano</div>
          </div>
          <button class="cz-ico-close" data-act="modal:" aria-label="Cerrar">${ICO.close}</button>
        </div>
        <div class="cz-ed-modal-body cz-train-body">
          <div class="glass-pill mode-segmented cz-ed-tabs cz-train-scope" role="tablist" aria-label="Filtro de símbolos">
            <button class="seg-btn active" data-act="trainScope:essential" data-tscope="essential" role="tab">Esenciales</button>
            <button class="seg-btn" data-act="trainScope:all" data-tscope="all" role="tab">Todos (139)</button>
          </div>
          <div class="cz-train-selectors">
            <div class="cz-ed-field">
              <label for="czTrainCat">Categoría</label>
              <select id="czTrainCat">
                <option value="universal">Notación musical universal</option>
                <option value="instruments">Indicaciones por instrumento</option>
              </select>
            </div>
            <div class="cz-ed-field">
              <label for="czTrainSub">Subcategoría</label>
              <select id="czTrainSub"></select>
            </div>
          </div>

          <div class="cz-train-symgrid" id="czTrainSymGrid" role="listbox" aria-label="Símbolos de la subcategoría"></div>

          <div class="cz-train-split">
            <div class="cz-train-ref" id="czTrainRef">
              <span class="cz-train-tag">Notación estándar</span>
              <div class="cz-train-ref-glyph" id="czTrainRefGlyph"></div>
              <div class="cz-train-ref-name" id="czTrainRefName"></div>
              <div class="cz-train-ref-hint" id="czTrainRefHint"></div>
              <div class="cz-train-ok hidden" id="czTrainOk">
                <svg viewBox="0 0 24 24" class="v-ico"><polyline points="20 6 9 17 4 12"/></svg>
                <span>Signo registrado</span>
              </div>
            </div>
            <div class="cz-train-pad-wrap">
              <div class="cz-train-pad-top">
                <span class="cz-train-tag" id="czTrainPadTag">Traza libremente aquí</span>
                <div class="cz-train-steps" id="czTrainSteps">
                  <span class="cz-tstep" data-st="0">1</span>
                  <span class="cz-tstep" data-st="1">2</span>
                  <span class="cz-tstep" data-st="2">3</span>
                </div>
              </div>
              <canvas class="cz-train-canvas" id="czTrainCanvas"></canvas>
              <div class="cz-train-test-out hidden" id="czTrainTestOut"></div>
            </div>
          </div>

          <div class="cz-train-actions">
            <button class="cz-ed-btn ghost" data-act="trainClear">Limpiar trazo</button>
            <button class="cz-ed-btn primary" id="czTrainRecordBtn" data-act="trainRecord">Guardar muestra (1/3)</button>
            <button class="cz-ed-btn" id="czTrainNextBtn" data-act="trainNext">Siguiente signo →</button>
            <button class="cz-ed-btn ghost" id="czTrainTestBtn" data-act="trainToggleTest">Probar motor</button>
          </div>
        </div>
        <div class="cz-ed-modal-foot">
          <div class="cz-ed-foot-group">
            <span class="cz-ed-hint" id="czTrainProgress">0 / 139 signos registrados</span>
          </div>
          <div class="cz-ed-foot-group">
            <button class="cz-ed-btn ghost" data-act="trainResetSym">Restaurar signo</button>
            <button class="cz-ed-btn ghost" data-act="trainResetAll">Restaurar todo de fábrica</button>
            <button class="cz-ed-btn ghost" data-act="trainImport">Importar</button>
            <button class="cz-ed-btn primary" data-act="trainExport">Exportar biblioteca de fábrica (JSON)</button>
            <input type="file" id="czTrainImportFile" accept="application/json,.json" style="display:none" />
          </div>
        </div>
      </div>`;
  }

  function getVisibleTrainSubs() {
    if (typeof CzRecognizer === "undefined") return [];
    const cat = CzRecognizer.CATALOG[ui.trainCat] || CzRecognizer.CATALOG.universal;
    const inst = (score && score.metadata && score.metadata.instrument) || "piano";
    if (ui.trainScope !== "essential") return cat.subs;
    return cat.subs
      .map(s => ({ ...s, items: s.items.filter(it => CzRecognizer.isEssential(it.id, inst)) }))
      .filter(s => s.items.length > 0);
  }

  function getTrainSubObj() {
    const subs = getVisibleTrainSubs();
    return subs.find(s => s.id === ui.trainSub) || subs[0] || null;
  }

  function redrawTrainCanvas() {
    const c = $("#czTrainCanvas");
    if (!c) return;
    const w = c.clientWidth || 300, h = c.clientHeight || 220;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
      c.width = Math.max(1, Math.round(w * dpr));
      c.height = Math.max(1, Math.round(h * dpr));
    }
    const ctx = c.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // Guías sutiles de pentagrama en el lienzo derecho
    ctx.save();
    ctx.strokeStyle = "rgba(40, 32, 26, 0.10)";
    ctx.lineWidth = 1;
    const midY = h * 0.5, gap = 14;
    for (let k = -2; k <= 2; k++) {
      ctx.beginPath(); ctx.moveTo(16, midY + k * gap); ctx.lineTo(w - 16, midY + k * gap); ctx.stroke();
    }
    ctx.restore();

    const color = css("--accent") || "#6b172b";
    trainStrokes.forEach(pts => {
      if (typeof CzInk !== "undefined") CzInk.drawSmoothStroke(ctx, pts, color, 0.92);
    });
  }

  function clearTrainPad() {
    trainStrokes = [];
    trainTestResult = "";
    const out = $("#czTrainTestOut");
    if (out) { out.textContent = ""; out.classList.add("hidden"); }
    redrawTrainCanvas();
  }

  function selectTrainSymbol(symId) {
    ui.trainSym = symId;
    trainStrokes = [];
    trainSamplesBuf = [];
    trainTestResult = "";
    renderTrainUI();
  }

  function nextTrainSymbol() {
    const sub = getTrainSubObj();
    if (!sub || !sub.items.length) return;
    const idx = sub.items.findIndex(it => it.id === ui.trainSym);
    const nextIdx = (idx + 1) % sub.items.length;
    selectTrainSymbol(sub.items[nextIdx].id);
  }

  async function recordTrainSample() {
    if (typeof CzRecognizer === "undefined") return;
    const check = CzRecognizer.validateSample(trainStrokes, ui.trainSym);
    if (!check.ok) return toast(check.reason);
    trainSamplesBuf.push(trainStrokes.map(s => s.map(p => ({ x: p.x, y: p.y, p: p.p }))));
    trainStrokes = [];
    redrawTrainCanvas();

    if (trainSamplesBuf.length >= 3) {
      await CzRecognizer.saveSymbolSamples(ui.trainSym, trainSamplesBuf);
      trainSamplesBuf = [];
      const meta = CzRecognizer.ITEM_BY_ID[ui.trainSym];
      toast(`✓ ${meta ? meta.name : "Signo"} registrado (3/3)`);
    } else {
      toast(`Muestra ${trainSamplesBuf.length} de 3 guardada · Traza una variante más`);
    }
    renderTrainUI();
  }

  async function resetCurrentTrainSymbol() {
    if (typeof CzRecognizer === "undefined") return;
    await CzRecognizer.resetSymbol(ui.trainSym);
    trainStrokes = [];
    trainSamplesBuf = [];
    toast("Signo restaurado a valores de fábrica");
    renderTrainUI();
  }

  async function resetAllTrainSymbols() {
    if (typeof CzRecognizer === "undefined") return;
    if (!window.confirm("¿Restaurar todos los signos a la biblioteca de fábrica? Se borrarán tus muestras personalizadas.")) return;
    await CzRecognizer.resetAll();
    trainStrokes = [];
    trainSamplesBuf = [];
    toast("Todos los signos restaurados a fábrica");
    renderTrainUI();
  }

  function bindTrainPad() {
    if (trainPadBound) return;
    const c = $("#czTrainCanvas");
    if (!c) return;
    trainPadBound = true;
    let cur = null, pid = null;

    on(c, "pointerdown", e => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      e.preventDefault();
      pid = e.pointerId;
      try { c.setPointerCapture(e.pointerId); } catch (_) {}
      const r = c.getBoundingClientRect();
      cur = [{ x: e.clientX - r.left, y: e.clientY - r.top, p: (e.pressure > 0 ? e.pressure : 0.5) }];
      trainStrokes.push(cur);
      redrawTrainCanvas();
    });
    on(c, "pointermove", e => {
      if (!cur || e.pointerId !== pid) return;
      e.preventDefault();
      const r = c.getBoundingClientRect();
      const coalesced = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : null;
      const list = coalesced && coalesced.length ? coalesced : [e];
      for (let i = 0; i < list.length; i++) {
        const ev = list[i];
        const x = ev.clientX - r.left, y = ev.clientY - r.top;
        const prev = cur[cur.length - 1];
        if (prev && Math.hypot(x - prev.x, y - prev.y) < 0.8) continue;
        cur.push({ x, y, p: (ev.pressure > 0 ? ev.pressure : (prev ? prev.p : 0.5)) });
      }
      redrawTrainCanvas();
    });
    const endDraw = e => {
      if (!cur || (e && e.pointerId !== pid)) return;
      cur = null; pid = null;
      if (ui.trainTest && typeof CzRecognizer !== "undefined") {
        const cands = CzRecognizer.recognize(trainStrokes, 3);
        const out = $("#czTrainTestOut");
        if (out) {
          out.classList.remove("hidden");
          out.innerHTML = cands.length
            ? cands.map((x, idx) => `<span class="${idx === 0 ? "best" : ""}">${x.glyph} ${x.name} (${Math.round(x.confidence * 100)}%)</span>`).join("")
            : "<span>Aún no hay signos registrados (registra al menos 1 con 3 trazos)</span>";
        }
      }
    };
    on(c, "pointerup", endDraw);
    on(c, "pointercancel", endDraw);
  }

  function renderTrainUI() {
    if (typeof CzRecognizer === "undefined") return;
    $$("[data-tscope]").forEach(b => b.classList.toggle("active", b.dataset.tscope === ui.trainScope));
    const catSel = $("#czTrainCat"), subSel = $("#czTrainSub");
    const subs = getVisibleTrainSubs();
    if (catSel) catSel.value = ui.trainCat;
    if (subSel) {
      subSel.innerHTML = subs.map(s => `<option value="${s.id}"${s.id === ui.trainSub ? " selected" : ""}>${s.label} (${s.items.length})</option>`).join("");
      if (subs.length && !subs.some(s => s.id === ui.trainSub)) {
        ui.trainSub = subs[0].id;
        subSel.value = ui.trainSub;
      }
    }
    const sub = getTrainSubObj();
    if (!sub) return;
    if (!sub.items.some(it => it.id === ui.trainSym)) ui.trainSym = sub.items[0].id;

    const grid = $("#czTrainSymGrid");
    if (grid) {
      grid.innerHTML = sub.items.map(it => {
        const st = CzRecognizer.getSymbolStatus(it.id);
        return `<button class="cz-tsym-btn${it.id === ui.trainSym ? " active" : ""}${st.registered ? " done" : ""}" data-act="trainSym:${it.id}" title="${it.name}">
          <span class="cz-tsym-g">${it.glyph}</span>
          <span class="cz-tsym-n">${it.name}</span>
          ${st.registered ? '<span class="cz-tsym-chk" aria-label="Registrado">✓</span>' : ""}
        </button>`;
      }).join("");
    }

    const item = CzRecognizer.ITEM_BY_ID[ui.trainSym] || sub.items[0];
    const st = CzRecognizer.getSymbolStatus(item.id);
    const glyphEl = $("#czTrainRefGlyph");
    if (glyphEl) {
      glyphEl.innerHTML = TRAIN_SVG_REF[item.id] ? TRAIN_SVG_REF[item.id] : `<span>${item.glyph}</span>`;
    }
    const nameEl = $("#czTrainRefName"), hintEl = $("#czTrainRefHint"), okEl = $("#czTrainOk");
    if (nameEl) nameEl.textContent = item.name;
    if (hintEl) hintEl.textContent = item.hint || "";
    if (okEl) okEl.classList.toggle("hidden", !st.registered);

    const stepCount = trainSamplesBuf.length;
    $$("#czTrainSteps .cz-tstep").forEach((el, idx) => {
      const done = st.registered && stepCount === 0 ? true : idx < stepCount;
      const cur = !done && idx === stepCount;
      el.classList.toggle("done", done);
      el.classList.toggle("cur", cur);
    });

    const recBtn = $("#czTrainRecordBtn"), testBtn = $("#czTrainTestBtn"), padTag = $("#czTrainPadTag");
    if (recBtn) {
      recBtn.classList.toggle("hidden", ui.trainTest);
      recBtn.textContent = stepCount < 3
        ? `Guardar muestra (${stepCount + 1}/3)`
        : "Guardar muestra (3/3)";
    }
    if (testBtn) {
      testBtn.classList.toggle("active", ui.trainTest);
      testBtn.textContent = ui.trainTest ? "Volver a entrenar" : "Probar motor";
    }
    if (padTag) padTag.textContent = ui.trainTest ? "Modo prueba: dibuja cualquier signo registrado" : "Dibuja el signo con tu trazo natural (3 variantes)";

    const prog = $("#czTrainProgress");
    if (prog) prog.textContent = `${CzRecognizer.countTrained()} / ${Object.keys(CzRecognizer.ITEM_BY_ID).length} signos registrados`;

    bindTrainPad();
    setTimeout(redrawTrainCanvas, 20);
  }

  function buildNewScoreModal() {
    const instOpts = Object.keys(INSTRUMENTS).map(k => opt(k, INSTRUMENTS[k].name)).join("");
    const clefOpts = M.CLEFS.map(([v, l]) => opt(v, l)).join("");
    const tsOpts = M.TIME_SIGNATURES.map(v => opt(v, v)).join("");
    const keyOpts = Object.keys(KEY_FIFTHS).map(k => opt(k, M.keyLabel(k))).join("");
    const mpsOpts = [1, 2, 3, 4, 5, 6].map(v => opt(v, v)).join("");
    const sysOpts = [1, 2, 3, 4, 5, 6, 8].map(v => opt(v, v)).join("");
    const tfOpts = M.TITLE_FONTS.map(v => opt(v, v)).join("");
    const xfOpts = M.TEXT_FONTS.map(v => opt(v, v)).join("");
    const spOpts = Object.keys(SHORTCUT_PRESETS).map(k => opt(k, SHORTCUT_PRESETS[k].name)).join("");
    return `
      <div class="cz-ed-modal" role="dialog" aria-modal="true" aria-label="Configuración y nueva partitura">
        <div class="cz-ed-modal-head">
          <div>
            <div class="cz-ed-modal-title" id="czModNewTitle">Ajustes de la partitura</div>
            <div class="cz-ed-modal-sub" id="czModNewSub">Modifica esta obra o crea una partitura nueva desde una plantilla</div>
          </div>
          <button class="btn-bare-x" data-act="modal:" aria-label="Cerrar">✕</button>
        </div>
        <div class="cz-ed-modal-body">
          <!-- Mejora #7: separación clara Esta obra vs Nueva partitura -->
          <div class="glass-pill mode-segmented cz-ed-tabs" role="tablist">
            <button class="seg-btn active" data-act="modalMode:edit" data-mm="edit" role="tab">Esta obra</button>
            <button class="seg-btn" data-act="modalMode:new" data-mm="new" role="tab">Nueva partitura</button>
          </div>
          <div class="cz-tpl-row hidden" id="czTplRow">
            ${TEMPLATES.map((t, i) => `<button class="cz-mini-chip" data-act="tpl:${i}">${t.label}</button>`).join("")}
          </div>
          <div class="glass-pill mode-segmented cz-ed-tabs" role="tablist">
            <button class="seg-btn active" data-tab="pieza" role="tab">Pieza</button>
            <button class="seg-btn" data-tab="pagina" role="tab">Página</button>
            <button class="seg-btn" data-tab="sonido" role="tab">Sonido</button>
            <button class="seg-btn" data-tab="texto" role="tab">Tipografía</button>
            <button class="seg-btn" data-tab="atajos" role="tab">Atajos</button>
          </div>
          <div class="cz-ed-pane active" data-pane="pieza">
            <div class="cz-ed-row2">${fieldText("title", "Título")}${fieldText("composer", "Compositor")}</div>
            <div class="cz-ed-row2">${fieldSelect("instrument", "Instrumento", instOpts)}${fieldSelect("clef", "Clave", clefOpts)}</div>
            <div class="cz-ed-row3">${fieldSelect("timeSignature", "Compás", tsOpts)}${fieldSelect("key", "Armadura", keyOpts)}${fieldText("tempoBpm", "Tempo (♩ =)", "number", 'min="30" max="240" inputmode="numeric"')}</div>
          </div>
          <div class="cz-ed-pane" data-pane="pagina">
            <div class="cz-ed-row2">${fieldSelect("mps", "Compases por sistema", mpsOpts)}${fieldSelect("systems", "Sistemas (mínimo)", sysOpts)}</div>
            <label class="cz-ed-switch"><input type="checkbox" data-set="colorVoices" /> Diferenciar voces por color (solo al editar)</label>
            <p class="cz-ed-hint">La Voz 1 siempre va en negro de imprenta. Las voces 2–4 se distinguen al editar y salen en tinta negra al exportar PDF.</p>
          </div>
          <div class="cz-ed-pane" data-pane="sonido">
            ${fieldText("speed", "Velocidad de reproducción (%)", "number", 'min="25" max="200" step="5" inputmode="numeric"')}
            <label class="cz-ed-switch"><input type="checkbox" data-set="previewSound" /> Sonar cada nota al escribirla</label>
          </div>
          <div class="cz-ed-pane" data-pane="texto">
            <div class="cz-ed-row2">${fieldSelect("titleFont", "Fuente de títulos", tfOpts)}${fieldSelect("textFont", "Fuente de textos", xfOpts)}</div>
          </div>
          <div class="cz-ed-pane" data-pane="atajos">
            ${fieldSelect("shortcutPreset", "Esquema de atajos de teclado", spOpts)}
            <p class="cz-ed-hint" id="czShortcutHint"></p>
          </div>
        </div>
        <div class="cz-ed-modal-foot">
          <div class="cz-ed-foot-group">
            <button class="cz-ed-btn" data-act="modal:train">${ICO.pen}<span>Entrenar mi escritura</span></button>
            <button class="cz-ed-btn ghost" data-act="modal:json">Modelo JSON</button>
          </div>
          <div class="cz-ed-foot-group">
            <button class="cz-ed-btn primary" id="czBtnApply" data-act="modal:">Listo</button>
            <button class="cz-ed-btn primary hidden" id="czBtnCreate" data-act="createNew">Crear partitura nueva</button>
          </div>
        </div>
      </div>`;
  }

  function buildLibraryModal() {
    return `
      <div class="cz-ed-modal" role="dialog" aria-modal="true" aria-label="Biblioteca del editor">
        <div class="cz-ed-modal-head">
          <div>
            <div class="cz-ed-modal-title">Biblioteca del Editor</div>
            <div class="cz-ed-modal-sub">Guardado automático offline en este dispositivo</div>
          </div>
          <button class="btn-bare-x" data-act="modal:" aria-label="Cerrar">✕</button>
        </div>
        <div class="cz-ed-modal-body">
          <div class="cz-lib-bar">
            <div class="cz-lib-search">${ICO.search}<input type="text" id="czLibSearch" placeholder="Buscar partitura o compositor…" /></div>
            <select class="cz-lib-sort" id="czLibSort" aria-label="Ordenar por">
              <option value="modified">Recientes</option>
              <option value="title">Título (A–Z)</option>
              <option value="composer">Compositor</option>
            </select>
          </div>
          <div class="glass-pill mode-segmented cz-ed-tabs" role="tablist" aria-label="Clasificación de archivos">
            <button class="seg-btn active" data-libf="all" role="tab">Todas</button>
            <button class="seg-btn" data-libf="current" role="tab">En edición</button>
            <button class="seg-btn" data-libf="created" role="tab">Creadas</button>
            <button class="seg-btn" data-libf="modified" role="tab">Modificadas</button>
            <button class="seg-btn" data-libf="draft" role="tab">Borradores</button>
          </div>
          <div class="cz-lib-grid" id="czLibGrid"></div>
        </div>
        <!-- Mejora #10: pie limpio con Exportar ▾, Importar y + Nueva -->
        <div class="cz-ed-modal-foot">
          <div class="cz-ed-foot-group">
            <div class="cz-exp-wrap">
              <button class="cz-ed-btn" data-act="expMenu" aria-haspopup="menu">Exportar ▾</button>
              <div class="cz-exp-menu cz-glass hidden" id="czExpMenu" role="menu">
                <button role="menuitem" data-act="exportXml">MusicXML 4.0 (Sibelius / Dorico)</button>
                <button role="menuitem" data-act="exportPdf">PDF Vectorial (Hoja Carta)</button>
                <button role="menuitem" data-act="exportJson">Respaldo JSON (.cadenza.json)</button>
              </div>
            </div>
            <button class="cz-ed-btn ghost" data-act="importJson">Importar</button>
            <input type="file" id="czImportFile" accept="application/json,.json" style="display:none" />
          </div>
          <button class="cz-ed-btn primary" data-act="modal:new">＋ Nueva</button>
        </div>
      </div>`;
  }

  // Barra de Entrada flotante con botón superior de arrastre (doble clic restaura) y botón inferior de 5 disposiciones
  function buildEntryBar() {
    const durBtns = DUR_ORDER.map(d =>
      `<button class="cz-eb-btn" data-act="dur:${d}" title="${DUR_NAME[d]}" aria-label="${DUR_NAME[d]}">${NOTE_SVG[d]}</button>`
    ).join("");
    const pitchBtns = STEPS.map(s =>
      `<button class="cz-eb-btn" data-act="pitch:${s}" aria-label="Nota ${s.toUpperCase()}"><span class="p">${s.toUpperCase()}</span></button>`
    ).join("");
    return `
      <button class="cz-eb-ctrl cz-eb-grip" id="czEbGrip" type="button" title="Arrastrar menú libremente · Doble clic para regresar a posición y forma original" aria-label="Mover menú">${ICO.grip}</button>
      <div class="cz-eb-row cz-eb-main">
        ${durBtns}
        <button class="cz-eb-btn" data-act="dot" id="czDotBtn" title="Puntillo / Doble puntillo (.)" aria-label="Puntillo">${NOTE_SVG.dot}</button>
        <div class="cz-eb-div"></div>
        <button class="cz-eb-btn" data-act="rest" title="Silencio" aria-label="Silencio">${NOTE_SVG.rest}</button>
        <button class="cz-eb-btn" data-act="acc:#" title="Sostenido" aria-label="Sostenido">${NOTE_SVG.sharp}</button>
        <button class="cz-eb-btn" data-act="acc:b" title="Bemol" aria-label="Bemol">${NOTE_SVG.flat}</button>
        <button class="cz-eb-btn" data-act="acc:n" title="Becuadro" aria-label="Becuadro">${NOTE_SVG.natural}</button>
        <div class="cz-eb-div"></div>
        <button class="cz-eb-btn cz-eb-voice" data-act="mini:voices" id="czVoiceBtn" title="Cambiar voz (Alt+1..4)" aria-label="Voz activa"><span class="vdot" id="czVoiceDot"></span><span class="t" id="czVoiceLbl">V1</span></button>
        <button class="cz-eb-btn" data-act="tie" id="czTieBtn" title="Ligadura de prolongación" aria-label="Ligadura">${NOTE_SVG.tie}</button>
        <div class="cz-eb-div"></div>
        <button class="cz-eb-btn" data-act="undo" title="Deshacer (Ctrl+Z)" aria-label="Deshacer">${ICO.undo}</button>
        <button class="cz-eb-btn" data-act="redo" title="Rehacer (Ctrl+Y)" aria-label="Rehacer">${ICO.redo}</button>
        <button class="cz-eb-btn" data-act="mini:ebMore" title="Más opciones" aria-label="Más opciones">${ICO.more}</button>
      </div>
      <div class="cz-eb-row cz-ed-pitchstrip hidden" id="czPitchStrip">
        ${pitchBtns}
        <div class="cz-eb-div"></div>
        <button class="cz-eb-btn" data-act="step:1" title="Subir grado" aria-label="Subir grado">${ICO.up}</button>
        <button class="cz-eb-btn" data-act="step:-1" title="Bajar grado" aria-label="Bajar grado">${ICO.down}</button>
        <button class="cz-eb-btn" data-act="oct:1" title="Subir octava" aria-label="Subir octava"><span class="t">+8</span></button>
        <button class="cz-eb-btn" data-act="oct:-1" title="Bajar octava" aria-label="Bajar octava"><span class="t">−8</span></button>
        <button class="cz-eb-btn danger" data-act="delete" title="Borrar" aria-label="Borrar">${ICO.trash}</button>
        <span class="cz-eb-status" id="czEbStatus"></span>
      </div>
      <button class="cz-eb-ctrl cz-eb-layout" id="czEbLayoutBtn" type="button" data-act="ebCycleLayout" title="Cambiar forma del menú (Sibelius · Acostado · Doble lista · Doble acostada · Lista original)" aria-label="Cambiar forma del menú">${ICO.layout}</button>`;
  }

  function buildDOM() {
    root.innerHTML = `
      <div class="glass-pill floating-bottom-bar staffpad-dock cz-ed-dock" id="czTopDock" role="toolbar" aria-label="Acciones del editor">
        <button class="cz-top-btn" data-act="modal:new" data-modal-btn="new" title="Nueva partitura y configuración" aria-label="Nueva partitura y configuración">${ICO.plus}</button>
        <button class="cz-top-btn" data-act="modal:library" data-modal-btn="library" title="Biblioteca del editor" aria-label="Biblioteca del editor">${ICO.library}</button>
        <button class="cz-top-btn play" data-act="play" title="Escuchar partitura (mantén pulsado para estudio)" aria-label="Escuchar partitura">${ICO.play}</button>
        <div class="rail-divider-v"></div>
        <button class="cz-top-btn active" data-act="mini:modes" id="czModeBtn" title="Modo Universal (Stylus escribe · Dedo selecciona y navega)" aria-label="Modo Universal">${ICO.pen}</button>
        <button class="cz-top-btn" data-act="drawer:expr" data-rail-dr="expr" title="Expresión y técnica instrumental" aria-label="Expresión y técnica">${ICO.expr}</button>
        <button class="cz-top-btn" data-act="modal:search" data-modal-btn="search" id="czSearchBtn" title="Buscador universal (Ctrl+K)" aria-label="Buscador universal">${ICO.search}</button>
      </div>

      <aside class="cz-ed-drawer cz-glass hidden" id="czDrawer" aria-label="Expresión y técnica"></aside>

      <div class="full-bleed-canvas">
        <div class="cz-zoom-wrap" id="czZoomWrap">
          <div class="score-folio staffpad-folio cz-ed-letter">
            <div class="folio-header" id="czFolioHead">
              <span class="folio-meta" id="czMeta">
                <button class="cz-meta-btn" data-act="mini:key" id="czBtnKey" title="Cambiar armadura"></button>
                ·
                <button class="cz-meta-btn" data-act="mini:tempo" id="czBtnTempo" title="Cambiar tempo"></button>
                ·
                <button class="cz-meta-btn" data-act="mini:ts" id="czBtnTs" title="Cambiar compás"></button>
              </span>
              <div class="folio-title">
                <h2 id="czTitle" contenteditable="true" spellcheck="false" aria-label="Título de la obra"></h2>
                <span id="czSub"></span>
              </div>
              <span class="folio-meta badge-engraving" id="czStatus"></span>
            </div>
            <div class="cz-running-head hidden" id="czRunHead">
              <span id="czRunTitle"></span>
              <span id="czRunPage"></span>
            </div>
            <div class="folio-staff-area cz-ed-staff" id="czStaff">
              <div class="cz-ed-stage">
                <div class="cz-ed-svgwrap" id="czSvgWrap"></div>
                <canvas class="cz-ink-canvas" id="czInkCanvas"></canvas>
              </div>
            </div>
            <div class="folio-footer"><span id="czFootL"></span><span id="czFootR"></span></div>
          </div>
        </div>
      </div>

      <div class="cz-page-scrubber glass-pill" id="czPageScrubber" role="region" aria-label="Navegación de páginas">
        <button type="button" class="scrub-nav-btn" data-act="page:-1" id="czPagePrev" title="Página anterior" aria-label="Página anterior">‹</button>
        <span class="scrubber-page-pill" id="czPageLabel">Pág. 1 / 1</span>
        <div class="scrubber-track-wrap">
          <div class="scrubber-track"><div class="scrubber-fill" id="czPageFill"></div></div>
          <input type="range" class="scrubber-range-input" id="czPageRange" min="1" max="1" step="1" value="1" aria-label="Ir a página" />
        </div>
        <button type="button" class="scrub-nav-btn" data-act="page:1" id="czPageNext" title="Siguiente página" aria-label="Siguiente página">›</button>
        <button type="button" class="scrub-nav-btn cz-add-page-btn" data-act="addPage" title="Añadir página en blanco" aria-label="Añadir página en blanco">${ICO.plus}</button>
      </div>

      <aside class="cz-ed-entrybar cz-glass" id="czEntryBar" data-layout="col1" aria-label="Barra de entrada de notas">${buildEntryBar()}</aside>
      <div class="cz-ed-ctx cz-glass hidden" id="czCtx" role="toolbar" aria-label="Edición rápida de nota"></div>
      <div class="cz-mini-pop cz-glass hidden" id="czMiniPop"></div>
      <div class="cz-ink-pill cz-glass hidden" id="czInkPill"></div>
      <div class="cz-ink-picker cz-glass hidden" id="czInkPicker" role="dialog" aria-label="Elegir símbolo detectado"></div>
      <button class="cz-zoom-pill cz-glass hidden" id="czZoomPill" data-act="resetZoom" title="Restablecer zoom al 100%" aria-label="Restablecer zoom"></button>

      <div class="cz-ed-backdrop hidden" id="czModNew">${buildNewScoreModal()}</div>
      <div class="cz-ed-backdrop hidden" id="czModLibrary">${buildLibraryModal()}</div>
      <div class="cz-ed-backdrop hidden" id="czModJson">
        <div class="cz-ed-modal" role="dialog" aria-modal="true" aria-label="Modelo de datos">
          <div class="cz-ed-modal-head">
            <div><div class="cz-ed-modal-title">Cadenza Music Model</div><div class="cz-ed-modal-sub" id="czSources"></div></div>
            <button class="btn-bare-x" data-act="modal:" aria-label="Cerrar">✕</button>
          </div>
          <div class="cz-ed-modal-body"><div class="cz-ed-json" id="czJson"></div></div>
        </div>
      </div>
      <div class="cz-ed-backdrop hidden" id="czModTrain">${buildTrainModal()}</div>
      <div class="cz-ed-backdrop hidden" id="czModSearch">
        <div class="cz-ed-modal cz-search-modal" role="dialog" aria-modal="true" aria-label="Buscador universal">
          <div class="cz-search-top">
            ${ICO.search}
            <input type="search" id="czSearchInput" placeholder="Buscar símbolo, técnica o comando (ej. staccato, enarmónico, PDF, cejilla)…" autocomplete="off" />
            <button class="cz-ico-close" data-act="modal:" aria-label="Cerrar">${ICO.close}</button>
          </div>
          <div class="cz-search-list" id="czSearchList"></div>
        </div>
      </div>
      <div class="cz-ed-toast" role="status" aria-live="polite"></div>`;
  }

  // ======================================================================
  // Mini-popovers contextuales (Mejoras #1 y #8)
  // ======================================================================
  function closeMiniPop() {
    ui.miniPop = null;
    const p = $("#czMiniPop");
    if (p) p.classList.add("hidden");
    const sb = $("#czSearchBtn");
    if (sb) sb.classList.remove("active");
  }
  function openMiniPop(kind, triggerEl) {
    if (ui.miniPop === kind) return closeMiniPop();
    ui.miniPop = kind;
    const pop = $("#czMiniPop");
    let html = "";
    if (kind === "key") {
      // B3: incluir tonalidades mayores Y menores (ej. Re menor)
      const majors = Object.keys(KEY_FIFTHS).filter(k => !k.endsWith("m"));
      const minors = Object.keys(KEY_FIFTHS).filter(k => k.endsWith("m"));
      html = `<span class="cz-ed-label">Mayores</span><div class="cz-mini-pop-row">` +
        majors.map(k => `<button class="cz-mini-chip${score.metadata.key === k ? " active" : ""}" data-act="quickKey:${k}">${M.keyLabel(k).replace(" mayor", "")}</button>`).join("") +
        `</div><span class="cz-ed-label">Menores</span><div class="cz-mini-pop-row">` +
        minors.map(k => `<button class="cz-mini-chip${score.metadata.key === k ? " active" : ""}" data-act="quickKey:${k}">${M.keyLabel(k).replace(" menor", "m")}</button>`).join("") +
        `</div>`;
    } else if (kind === "voices") {
      html = `<span class="cz-ed-label">Voz activa (Alt+1..4)</span><div class="cz-mini-pop-row">` +
        VOICE_META.map((vm, vi) => {
          const c = vm.color || "var(--text-primary)";
          return `<button class="cz-mini-chip${ui.voice === vi ? " active" : ""}" data-act="quickVoice:${vi}"><span class="vdot" style="background:${c};width:8px;height:8px;border-radius:50%"></span>${vm.label}</button>`;
        }).join("") + `</div>`;
    } else if (kind === "ts") {
      html = `<span class="cz-ed-label">Compás</span><div class="cz-mini-pop-row">` +
        M.TIME_SIGNATURES.map(ts =>
          `<button class="cz-mini-chip${score.metadata.timeSignature === ts ? " active" : ""}" data-act="quickTs:${ts}">${ts}</button>`
        ).join("") + `</div>`;
    } else if (kind === "tempo") {
      html = `<span class="cz-ed-label">Tempo (♩ = ${score.metadata.tempoBpm})</span><div class="cz-mini-pop-row">
        <button class="cz-mini-chip" data-act="quickTempo:-10">−10</button>
        <button class="cz-mini-chip" data-act="quickTempo:-2">−2</button>
        <button class="cz-mini-chip" data-act="quickTempo:2">+2</button>
        <button class="cz-mini-chip" data-act="quickTempo:10">+10</button>
      </div>`;
    } else if (kind === "modes") {
      html = `<span class="cz-ed-label">Modo Universal Integrado</span>
      <p class="cz-ed-hint" style="max-width:265px;margin:0"><strong>Stylus:</strong> escribe tinta musical libre.<br/><strong>Dedo / Ratón:</strong> selecciona notas, arrastra altura, abre barras de compás y hace zoom con 2 dedos.</p>
      <div class="cz-mini-pop-row">
        <button class="cz-mini-chip${!ui.touchWrite ? " active" : ""}" data-act="touchWrite">${ICO.pen}<span>Solo Stylus escribe</span></button>
        <button class="cz-mini-chip${ui.touchWrite ? " active" : ""}" data-act="touchWrite">${ICO.hand}<span>Dedo también estampa</span></button>
      </div>`;
    } else if (kind === "barline") {
      const mi = ui.barTarget ?? ui.caret.m;
      const curBl = measures()[mi] ? measures()[mi].barline : null;
      html = `<span class="cz-ed-label">Barra del compás ${mi + 1}</span><div class="cz-mini-pop-row">
        <button class="cz-mini-chip${!curBl ? " active" : ""}" data-act="barAt:single:${mi}"><span>Simple</span></button>
        <button class="cz-mini-chip${curBl === "double" ? " active" : ""}" data-act="barAt:double:${mi}">${NOTE_SVG.barDbl}<span>Doble</span></button>
        <button class="cz-mini-chip${curBl === "repeat-begin" ? " active" : ""}" data-act="barAt:repeat-begin:${mi}">${NOTE_SVG.barRepB}<span>Inicio rep.</span></button>
        <button class="cz-mini-chip${curBl === "repeat-end" ? " active" : ""}" data-act="barAt:repeat-end:${mi}">${NOTE_SVG.barRepE}<span>Fin rep.</span></button>
        <button class="cz-mini-chip${curBl === "end" ? " active" : ""}" data-act="barAt:end:${mi}">${NOTE_SVG.barEnd}<span>Final</span></button>
        <button class="cz-mini-chip" data-act="addMeasure">${ICO.plus}<span>+ Compás</span></button>
      </div>`;
    } else if (kind === "playback") {
      const spd = score.settings.playbackSpeed || 100;
      html = `<span class="cz-ed-label">Velocidad de estudio</span><div class="cz-mini-pop-row">
        ${[70, 85, 100, 115].map(v => `<button class="cz-mini-chip${spd === v ? " active" : ""}" data-act="pbSpeed:${v}">${v}%</button>`).join("")}
      </div>
      <span class="cz-ed-label">Metrónomo y voces</span><div class="cz-mini-pop-row">
        <button class="cz-mini-chip${ui.metronome ? " active" : ""}" data-act="pbMetro">${ICO.metro}<span>Metrónomo</span></button>
        ${VOICE_META.map((vm, vi) => `<button class="cz-mini-chip${!ui.mutedVoices[vi] ? " active" : ""}" data-act="pbMute:${vi}"><span>${vm.short}${ui.mutedVoices[vi] ? " (M)" : ""}</span></button>`).join("")}
      </div>`;
    } else if (kind === "ebMore") {
      html = `<span class="cz-ed-label">Modificadores y herramientas</span><div class="cz-mini-pop-row">
        <button class="cz-mini-chip${ui.tuplet === 3 ? " active" : ""}" data-act="tuplet"><span>3:2 Tresillo</span></button>
        <button class="cz-mini-chip${ui.chordMode ? " active" : ""}" data-act="chord">${ICO.chord}<span>Acorde</span></button>
        <button class="cz-mini-chip${ui.pitchStrip ? " active" : ""}" data-act="pitchStrip">${ICO.keys}<span>Teclado C–B</span></button>
        <button class="cz-mini-chip${ui.touchWrite ? " active" : ""}" data-act="touchWrite">${ICO.hand}<span>Dedo escribe</span></button>
        <button class="cz-mini-chip${ui.showRawInk ? " active" : ""}" data-act="toggleInk">${ICO.eye}<span>Ver trazos</span></button>
        <button class="cz-mini-chip" data-act="addMeasure">${ICO.plus}<span>Añadir compás</span></button>
      </div>`;
    }
    pop.innerHTML = html;
    pop.classList.remove("hidden");

    const isPhone = window.innerWidth <= 640;
    if (isPhone) {
      pop.style.left = "";
      pop.style.top = "";
      return;
    }

    const tr = triggerEl ? triggerEl.getBoundingClientRect() : { left: window.innerWidth / 2, top: 80, bottom: 100, width: 0, right: window.innerWidth / 2 };
    const pr = pop.getBoundingClientRect();
    let left, top;
    if (kind === "ebMore" || kind === "voices") {
      left = tr.right + 10;
      top = tr.top + tr.height / 2 - pr.height / 2;
    } else {
      left = tr.left + tr.width / 2 - pr.width / 2;
      top = tr.bottom + 10;
    }
    if (top < 60) top = tr.bottom + 8;
    left = Math.min(Math.max(12, left), window.innerWidth - pr.width - 12);
    top = Math.min(Math.max(60, top), window.innerHeight - pr.height - 12);
    pop.style.left = Math.round(left) + "px";
    pop.style.top = Math.round(top) + "px";
  }

  // ======================================================================
  // Render de paneles (Riel 3 controles, Barra de Entrada, Popover 1 fila)
  // ======================================================================
  function renderRailAndDrawer() {
    const modeBtn = $("#czModeBtn");
    if (modeBtn) {
      modeBtn.innerHTML = ui.touchWrite ? ICO.hand : ICO.pen;
      modeBtn.classList.toggle("active", !ui.drawer && ui.miniPop !== "search");
      modeBtn.title = ui.touchWrite
        ? "Modo Universal · Stylus + Toque con dedo estampa nota"
        : "Modo Universal · Stylus escribe, dedos seleccionan y hacen zoom";
    }
    $$("[data-rail-dr]").forEach(b => b.classList.toggle("active", b.dataset.railDr === ui.drawer));
    const searchBtn = $("#czSearchBtn");
    if (searchBtn) searchBtn.classList.toggle("active", ui.miniPop === "search");

    const dr = $("#czDrawer");
    if (!ui.drawer) { dr.classList.add("hidden"); return; }

    const loc = selectedLoc(), note = loc ? loc.note : null;
    let title = "", body = "";

    if (ui.drawer === "expr") {
      const inst = score.metadata.instrument || "piano";
      const instName = (INSTRUMENTS[inst] && INSTRUMENTS[inst].name) || "Piano";
      const techs = M.techniquesFor(inst);
      title = `Expresión · ${instName}`;
      const m = measures()[loc ? loc.m : ui.caret.m], bl = m ? m.barline : null;
      const openMap = ui.exprOpen || {};
      const accSec = (key, label, innerHtml) => {
        const isOpen = !!openMap[key];
        return `
          <div class="cz-acc-sec${isOpen ? " open" : ""}">
            <button type="button" class="cz-acc-head" data-act="exprSec:${key}" aria-expanded="${isOpen}">
              <span>${label}</span>
              ${ICO.chevR}
            </button>
            <div class="cz-acc-body"><div class="cz-acc-inner">${innerHtml}</div></div>
          </div>`;
      };
      body =
        accSec("tech", `Técnica · ${instName}`, `
          <div class="cz-drawer-grid c4">
            ${techs.map(t => `<button class="cz-drawer-btn${(note && note.technique === t.sym) || (ui.brush && ui.brush.type === "tech" && ui.brush.value === t.sym) ? " active" : ""}" data-act="tech:${t.sym}" title="${t.label}"><span class="dyn">${t.sym}</span><span class="l">${t.label}</span></button>`).join("")}
          </div>`) +
        accSec("art", "Articulaciones", `
          <div class="cz-drawer-grid">
            ${ARTICULATIONS.map(a => `<button class="cz-drawer-btn${(note && note.articulation === a.code) || (ui.brush && ui.brush.value === a.code) ? " active" : ""}" data-act="art:${a.code}"><span class="g">${a.sym}</span><span class="l">${a.label}</span></button>`).join("")}
          </div>`) +
        accSec("dyn", "Dinámicas", `
          <div class="cz-drawer-grid c4">
            ${DYNAMICS.map(d => `<button class="cz-drawer-btn${(note && note.dynamic === d) || (ui.brush && ui.brush.value === d) ? " active" : ""}" data-act="dyn:${d}"><span class="dyn">${d}</span></button>`).join("")}
          </div>`) +
        accSec("slur", "Ligaduras y ritmos", `
          <div class="cz-drawer-grid c2">
            <button class="cz-drawer-btn${note && note.tieNext ? " active" : ""}" data-act="tie">${NOTE_SVG.tie}<span class="l">Ligadura valor</span></button>
            <button class="cz-drawer-btn${ui.tuplet === 3 ? " active" : ""}" data-act="tuplet"><span class="g">3:2</span><span class="l">Tresillo</span></button>
            <button class="cz-drawer-btn${note && note.slurStart ? " active" : ""}" data-act="slur:start">${NOTE_SVG.slurS}<span class="l">Inicio fraseo</span></button>
            <button class="cz-drawer-btn${note && note.slurEnd ? " active" : ""}" data-act="slur:end">${NOTE_SVG.slurE}<span class="l">Fin fraseo</span></button>
          </div>`) +
        accSec("bar", "Compases y barras", `
          <div class="cz-drawer-grid c2">
            <button class="cz-drawer-btn" data-act="addMeasure">${ICO.plus}<span class="l">Añadir compás</span></button>
            <button class="cz-drawer-btn" data-act="fullRest">${NOTE_SVG.rest}<span class="l">Silencio compás</span></button>
            <button class="cz-drawer-btn${bl === "double" ? " active" : ""}" data-act="bar:double">${NOTE_SVG.barDbl}<span class="l">Doble barra</span></button>
            <button class="cz-drawer-btn${bl === "repeat-begin" ? " active" : ""}" data-act="bar:repeat-begin">${NOTE_SVG.barRepB}<span class="l">Inicio repet.</span></button>
            <button class="cz-drawer-btn${bl === "repeat-end" ? " active" : ""}" data-act="bar:repeat-end">${NOTE_SVG.barRepE}<span class="l">Fin repet.</span></button>
            <button class="cz-drawer-btn${bl === "end" ? " active" : ""}" data-act="bar:end">${NOTE_SVG.barEnd}<span class="l">Barra final</span></button>
          </div>`) +
        accSec("ink", "Trazos manuscritos", `
          <div class="cz-drawer-grid c2">
            <button class="cz-drawer-btn${ui.showRawInk ? " active" : ""}" data-act="toggleInk">${ICO.eye}<span class="l">Ver trazos</span></button>
            <button class="cz-drawer-btn" data-act="clearInk">${ICO.trash}<span class="l">Limpiar trazos</span></button>
          </div>`) +
        `<p class="cz-ed-hint">Toca cualquier subcategoría para desplegar o plegar sus opciones.</p>`;
    }

    dr.innerHTML = `<div class="cz-drawer-head"><span class="cz-drawer-title">${title}</span><button class="cz-ico-close" data-act="drawer:${ui.drawer}" aria-label="Cerrar">${ICO.close}</button></div><div class="cz-acc-list">${body}</div>`;
    dr.classList.remove("hidden");
  }

  function renderEntryBar() {
    const eb = $("#czEntryBar");
    eb.classList.remove("hidden");
    eb.dataset.layout = ui.ebLayout || "col1";
    $$(".cz-eb-btn[data-act^='dur:']").forEach(b => b.classList.toggle("active", b.dataset.act === "dur:" + ui.dur));
    $$(".cz-eb-btn[data-act^='acc:']").forEach(b => b.classList.toggle("active", !!ui.accArm && b.dataset.act === "acc:" + ui.accArm));
    const dotBtn = $("#czDotBtn");
    if (dotBtn) {
      dotBtn.classList.toggle("active", ui.dots > 0);
      dotBtn.innerHTML = ui.dots === 2 ? NOTE_SVG.dot2 : NOTE_SVG.dot;
    }
    const vm = VOICE_META[ui.voice];
    const vDot = $("#czVoiceDot"), vLbl = $("#czVoiceLbl");
    if (vDot) vDot.style.background = vm.color || "var(--text-primary)";
    if (vLbl) vLbl.textContent = vm.short;
    const loc = selectedLoc();
    $(".cz-eb-btn[data-act='rest']").classList.toggle("active", !!(loc && loc.note.rest));
    const tieBtn = $("#czTieBtn");
    if (tieBtn) tieBtn.classList.toggle("active", !!(loc && loc.note.tieNext));
    $("#czPitchStrip").classList.toggle("hidden", !ui.pitchStrip);

    const m = loc ? loc.m : ui.caret.m, vi = loc ? loc.vi : ui.voice;
    const used = measures()[m] ? M.measureTicks(measures()[m], vi) : 0;
    const stEl = $("#czEbStatus");
    if (stEl) stEl.textContent = `${VOICE_META[vi].short} · c.${m + 1} (${Math.round(used / M.QUARTER_TICKS * 100) / 100}/${Math.round(capNow() / M.QUARTER_TICKS * 100) / 100})`;
    $("[data-act='undo']").disabled = !undoStack.length;
    $("[data-act='redo']").disabled = !redoStack.length;

    const pill = $("#czInkPill");
    if (ui.brush && pill) {
      pill.innerHTML = `<span>Brocha: ${ui.brush.label} · Toca una nota</span><button data-act="clearBrush">Listo</button>`;
      pill.classList.remove("hidden");
    } else if (!inkPillActive && pill) {
      pill.classList.add("hidden");
    }
  }

  // Capa 2 — Popover contextual de 1 sola fila, 100% iconos SVG lineales
  function renderContextPopover() {
    const ctx = $("#czCtx");
    const loc = selectedLoc();
    if (!loc || !lastSvg) { ctx.classList.add("hidden"); return; }
    let coords = null;
    for (const info of lastLayout) {
      const hit = info.notes.find(n => n.id === loc.note.id);
      if (hit) { coords = hit; break; }
    }
    if (!coords) { ctx.classList.add("hidden"); return; }

    const n = loc.note;
    const vBtns = VOICE_META.map((vm, vi) => {
      const c = vm.color || "var(--text-primary)";
      return `<button class="cz-ctx-btn${loc.vi === vi ? " active" : ""}" data-act="voice:${vi}" title="Mover a ${vm.label}"><span class="vdot" style="background:${c}"></span>${vm.short}</button>`;
    }).join("");

    ctx.innerHTML = `
      <div class="cz-ctx-row">
        <button class="cz-ctx-btn" data-act="step:1" title="Subir grado (o arrastra la nota)" aria-label="Subir grado">${ICO.up}</button>
        <button class="cz-ctx-btn" data-act="step:-1" title="Bajar grado (o arrastra la nota)" aria-label="Bajar grado">${ICO.down}</button>
        <button class="cz-ctx-btn${n.accidental === "#" ? " active" : ""}" data-act="acc:#" title="Sostenido" aria-label="Sostenido">${NOTE_SVG.sharp}</button>
        <button class="cz-ctx-btn${n.accidental === "b" ? " active" : ""}" data-act="acc:b" title="Bemol" aria-label="Bemol">${NOTE_SVG.flat}</button>
        <button class="cz-ctx-btn" data-act="acc:n" title="Becuadro" aria-label="Becuadro">${NOTE_SVG.natural}</button>
        <button class="cz-ctx-btn" data-act="enharmonic" title="Cambio enarmónico (F♯ ↔ G♭)" aria-label="Enarmónico">${ICO.enharm}</button>
        <button class="cz-ctx-btn" data-act="flipStem" title="Invertir dirección de plica (X)" aria-label="Invertir plica">${ICO.flip}</button>
        <button class="cz-ctx-btn${n.dots ? " active" : ""}" data-act="dot" title="Puntillo" aria-label="Puntillo">${n.dots === 2 ? NOTE_SVG.dot2 : NOTE_SVG.dot}</button>
        <button class="cz-ctx-btn${n.tieNext ? " active" : ""}" data-act="tie" title="Ligadura" aria-label="Ligadura">${NOTE_SVG.tie}</button>
        <button class="cz-ctx-btn${ui.chordMode ? " active" : ""}" data-act="chord" title="Modo acorde" aria-label="Acorde">${ICO.chord}</button>
        ${vBtns}
        <button class="cz-ctx-btn" data-act="dupNote" title="Duplicar nota (R)" aria-label="Duplicar">${ICO.copy}</button>
        <button class="cz-ctx-btn danger" data-act="delete" title="Borrar" aria-label="Borrar">${ICO.trash}</button>
      </div>`;
    ctx.classList.remove("hidden");

    const sr = lastSvg.getBoundingClientRect(), cr = ctx.getBoundingClientRect();
    const { bw, bh } = svgLogicalSize(lastSvg);
    const scaleX = sr.width / (bw || sr.width || 1);
    const scaleY = sr.height / (bh || sr.height || 1);
    let left = sr.left + coords.x * scaleX - cr.width / 2;
    let top = sr.top + coords.y * scaleY - cr.height - 26;
    if (top < 64) top = sr.top + coords.y * scaleY + 28;
    ctx.style.left = Math.round(Math.min(Math.max(10, left), window.innerWidth - cr.width - 10)) + "px";
    ctx.style.top = Math.round(Math.min(Math.max(64, top), window.innerHeight - cr.height - 12)) + "px";
  }

  // ======================================================================
  // Modales (Mejoras #7 y #10)
  // ======================================================================
  const MOD_IDS = { new: "czModNew", library: "czModLibrary", json: "czModJson", search: "czModSearch", train: "czModTrain" };
  function getSearchCatalog() {
    const inst = score.metadata.instrument || "piano";
    const instName = (INSTRUMENTS[inst] && INSTRUMENTS[inst].name) || "Piano";
    const list = [
      { label: "Entrenar mi escritura (gestos manuscritos)", cat: "Stylus", act: "modal:train" },
      ...M.techniquesFor(inst).map(t => ({ label: `${t.sym} · ${t.label}`, cat: `Técnica (${instName})`, act: `tech:${t.sym}` })),
      ...ARTICULATIONS.map(a => ({ label: `${a.label} (${a.sym})`, cat: "Articulación", act: `art:${a.code}` })),
      ...DYNAMICS.map(d => ({ label: `Dinámica ${d}`, cat: "Dinámica", act: `dyn:${d}` })),
      { label: "Cambio enarmónico (F♯ ↔ G♭)", cat: "Edición", act: "enharmonic", kbd: "Alt+E" },
      { label: "Invertir dirección de plica", cat: "Edición", act: "flipStem", kbd: "X" },
      { label: "Duplicar nota seleccionada", cat: "Edición", act: "dupNote", kbd: "R" },
      { label: "Modo Acorde (apilar notas)", cat: "Entrada", act: "chord" },
      { label: "Tresillo 3:2", cat: "Ritmo", act: "tuplet" },
      { label: "Ligadura de prolongación (Tie)", cat: "Ligaduras", act: "tie" },
      { label: "Inicio de ligadura de fraseo (Slur)", cat: "Ligaduras", act: "slur:start" },
      { label: "Fin de ligadura de fraseo (Slur)", cat: "Ligaduras", act: "slur:end" },
      { label: "Añadir compás al final", cat: "Estructura", act: "addMeasure" },
      { label: "Silencio de compás completo", cat: "Estructura", act: "fullRest" },
      { label: "Doble barra de compás", cat: "Barras", act: "bar:double" },
      { label: "Inicio de repetición", cat: "Barras", act: "bar:repeat-begin" },
      { label: "Fin de repetición", cat: "Barras", act: "bar:repeat-end" },
      { label: "Barra final", cat: "Barras", act: "bar:end" },
      { label: "Mostrar / Ocultar teclado C–B", cat: "Entrada", act: "pitchStrip" },
      { label: "Limpiar trazos manuscritos", cat: "Stylus", act: "clearInk" },
      { label: "Exportar PDF vectorial (Carta)", cat: "Exportar", act: "exportPdf" },
      { label: "Exportar MusicXML 4.0", cat: "Exportar", act: "exportXml" },
      { label: "Nueva partitura / Plantillas", cat: "Archivo", act: "modal:new" },
      { label: "Biblioteca del editor", cat: "Archivo", act: "modal:library" },
      { label: "Escuchar / Detener reproducción", cat: "Reproducción", act: "play", kbd: "Espacio" }
    ];
    return list;
  }
  function renderSearchResults() {
    const listEl = $("#czSearchList");
    if (!listEl) return;
    const q = (ui.searchQuery || "").trim().toLowerCase();
    const items = getSearchCatalog().filter(it => !q || (it.label + " " + it.cat).toLowerCase().includes(q)).slice(0, 18);
    listEl.innerHTML = items.length ? items.map((it, idx) => `
      <button class="cz-search-item${idx === 0 ? " top" : ""}" data-search-act="${it.act}">
        <span><strong>${it.label}</strong><small>${it.cat}</small></span>
        ${it.kbd ? `<kbd>${it.kbd}</kbd>` : ""}
      </button>`).join("") : `<p class="cz-ed-hint" style="padding:16px">Sin resultados para «${q}».</p>`;
  }
  function closeModal() {
    ui.modal = null; ui.expMenuOpen = false; ui.trainTest = false;
    $$(".cz-ed-backdrop").forEach(m => m.classList.add("hidden"));
    $$("[data-modal-btn]").forEach(b => b.classList.remove("open"));
    $("#czExpMenu")?.classList.add("hidden");
  }
  function syncModalMode() {
    const isNew = ui.modalMode === "new";
    $$("[data-mm]").forEach(b => b.classList.toggle("active", b.dataset.mm === ui.modalMode));
    $("#czTplRow")?.classList.toggle("hidden", !isNew);
    $("#czBtnApply")?.classList.toggle("hidden", isNew);
    $("#czBtnCreate")?.classList.toggle("hidden", !isNew);
    $("#czModNewTitle").textContent = isNew ? "Nueva partitura en blanco" : "Ajustes de esta obra";
    $("#czModNewSub").textContent = isNew ? "Elige una plantilla o configura tu nueva obra sin alterar la actual" : "Los cambios se aplican directamente a la partitura abierta";
    if (isNew) {
      $("#cz-s-title").value = "Sin título";
      $("#cz-s-composer").value = "";
    } else {
      syncSettings();
    }
  }
  function toggleModal(name) {
    if (!name || ui.modal === name) return closeModal();
    closeModal(); closeMiniPop();
    if (ui.drawer) { ui.drawer = null; renderRailAndDrawer(); }
    ui.modal = name;
    document.getElementById(MOD_IDS[name]).classList.remove("hidden");
    const btn = $(`[data-modal-btn="${name}"]`);
    if (btn) btn.classList.add("open");
    // B2 + UX #2: '+' y '＋ Nueva' abren directo en 'Nueva partitura' (con 'Esta obra' a 1 toque)
    if (name === "new") { ui.modalMode = "new"; syncSettings(); syncModalMode(); }
    if (name === "library") renderLibraryGrid();
    if (name === "json") updateJson();
    if (name === "search") {
      ui.searchQuery = "";
      const inp = $("#czSearchInput");
      if (inp) { inp.value = ""; setTimeout(() => inp.focus(), 30); }
      renderSearchResults();
    }
    if (name === "train") {
      ui.trainTest = false;
      trainStrokes = [];
      trainSamplesBuf = [];
      renderTrainUI();
    }
  }

  async function renderLibraryGrid() {
    const grid = $("#czLibGrid");
    if (!grid) return;
    if (typeof CzStorage !== "undefined") savedRecords = await CzStorage.list();
    const catLabels = { current: "En edición", created: "Creada", modified: "Modificada", draft: "Borrador" };
    const items = savedRecords.map(r => {
      const isCur = r.id === currentDocId;
      const instName = (INSTRUMENTS[r.instrument] && INSTRUMENTS[r.instrument].name) || "Piano";
      return {
        id: r.id, current: isCur, category: isCur ? "current" : (r.category || "modified"),
        rawCategory: r.category || "modified",
        title: (isCur ? score.metadata.title : r.title) || "Sin título",
        composer: (isCur ? score.metadata.composer : r.composer) || "Sin compositor",
        meta: `${instName} · ${r.timeSignature || "4/4"} · ${M.keyLabel(r.key || "C")}`,
        updatedAt: isCur ? "Abierta ahora" : CzStorage.formatRelativeDate(r.updatedAt)
      };
    });
    const q = ui.libQuery.trim().toLowerCase();
    let list = items.filter(it => {
      if (ui.libFilter === "current" && !it.current) return false;
      else if (ui.libFilter !== "all" && ui.libFilter !== "current" && it.rawCategory !== ui.libFilter) return false;
      if (q && !(it.title + " " + it.composer + " " + it.meta).toLowerCase().includes(q)) return false;
      return true;
    });
    if (ui.libSort === "title") list.sort((a, b) => a.title.localeCompare(b.title));
    else if (ui.libSort === "composer") list.sort((a, b) => a.composer.localeCompare(b.composer));

    grid.innerHTML = list.length ? list.map(it => `
      <div class="cz-lib-card${it.current ? " current" : ""}">
        <button class="cz-lib-card-main" data-act="openDoc:${it.id}">
          <span class="cz-lib-badge">${catLabels[it.category] || it.category}</span>
          <span class="cz-lib-card-title">${it.title}</span>
          <span class="cz-lib-card-meta">${it.composer}</span>
          <span class="cz-lib-card-meta">${it.meta} · ${it.updatedAt}</span>
        </button>
        <div class="cz-lib-card-actions">
          <button class="cz-lib-mini" data-act="dupDoc:${it.id}">Duplicar</button>
          <button class="cz-lib-mini danger" data-act="delDoc:${it.id}">Eliminar</button>
        </div>
      </div>`).join("") : `<p class="cz-ed-hint">No hay partituras en esta clasificación todavía.</p>`;
  }

  function applySetting(key, v) {
    switch (key) {
      case "title": score.metadata.title = v; break;
      case "composer": score.metadata.composer = v; break;
      case "instrument": score.metadata.instrument = v; staff().clef = INSTRUMENTS[v].clef; break;
      case "clef": staff().clef = v; break;
      case "timeSignature": score.metadata.timeSignature = v; break;
      case "key": score.metadata.key = v; break;
      case "mps": score.settings.measuresPerSystem = +v; break;
      case "systems": score.settings.systems = +v; break;
      case "tempoBpm": score.metadata.tempoBpm = Math.min(240, Math.max(30, +v || 90)); break;
      case "speed": score.settings.playbackSpeed = Math.min(200, Math.max(25, +v || 100)); break;
      case "titleFont": score.settings.titleFont = v; break;
      case "textFont": score.settings.textFont = v; break;
      case "shortcutPreset": score.settings.shortcutPreset = v; break;
      case "previewSound": score.settings.previewSound = !!v; break;
      case "colorVoices": ui.colorVoices = !!v; break;
    }
  }

  function syncSettings() {
    const set = (key, val) => {
      const el = $(`[data-set="${key}"]`);
      if (!el || document.activeElement === el) return;
      if (el.type === "checkbox") el.checked = !!val; else el.value = val;
    };
    set("title", score.metadata.title); set("composer", score.metadata.composer || "");
    set("instrument", score.metadata.instrument); set("clef", staff().clef);
    set("timeSignature", score.metadata.timeSignature); set("key", score.metadata.key);
    set("tempoBpm", score.metadata.tempoBpm); set("mps", score.settings.measuresPerSystem);
    set("systems", score.settings.systems); set("speed", score.settings.playbackSpeed);
    set("titleFont", score.settings.titleFont); set("textFont", score.settings.textFont);
    set("shortcutPreset", score.settings.shortcutPreset || "sibelius");
    set("previewSound", score.settings.previewSound !== false); set("colorVoices", ui.colorVoices);

    const p = SHORTCUT_PRESETS[score.settings.shortcutPreset || "sibelius"];
    const dursTxt = Object.entries(p.durs).map(([k, d]) => `${k}=${DUR_NAME[d]}`).join(", ");
    const hint = $("#czShortcutHint");
    if (hint) hint.textContent = `Figuras: ${dursTxt} · Silencio: ${p.rest} · Ligadura: ${p.tie} · Puntillo: ${p.dot} · Voces: Alt+1..4 · Alturas: A–G.`;
  }

  function syncFolioFooter() {
    const fl = $("#czFootL");
    if (fl) fl.textContent = `${INSTRUMENTS[score.metadata.instrument].name} · ${saveState}`;
    const curM = measures()[ui.caret.m];
    const activeV = curM ? curM.voices.filter(v => v.notes.length > 0).length : 0;
    const fr = $("#czFootR");
    if (fr) fr.textContent = VOICE_META[ui.voice].label + (activeV > 1 ? ` · Polifonía (${activeV} voces)` : "");
  }

  function syncFolioHeader() {
    const t = $("#czTitle");
    if (document.activeElement !== t) t.textContent = score.metadata.title || "";
    t.style.fontFamily = `"${score.settings.titleFont}", Georgia, serif`;
    $("#czSub").textContent = (score.metadata.composer ? score.metadata.composer + " · " : "") + INSTRUMENTS[score.metadata.instrument].name;
    $("#czSub").style.fontFamily = `"${score.settings.textFont}", Georgia, serif`;
    $("#czBtnKey").textContent = M.keyLabel(score.metadata.key);
    $("#czBtnTempo").textContent = `♩ = ${score.metadata.tempoBpm}`;
    $("#czBtnTs").textContent = score.metadata.timeSignature;
    $("#czMeta").style.fontFamily = `"${score.settings.textFont}", Georgia, serif`;
    syncFolioFooter();

    const status = $("#czStatus");
    if (status) {
      status.textContent = ui.touchWrite ? "Universal · Lápiz + Toque" : "Modo Universal";
    }
  }

  function updateJson() {
    if (ui.modal !== "json") return;
    $("#czJson").textContent = JSON.stringify(score, null, 2);
    const counts = {};
    flatAllNotes().forEach(f => counts[f.note.provenance.source] = (counts[f.note.provenance.source] || 0) + 1);
    const names = { keyboard: "Teclado", stylus: "Stylus", "audio-mic": "Micrófono", midi: "MIDI", "pdf-import": "PDF" };
    $("#czSources").textContent = "Origen de las notas: " + (Object.keys(counts).map(k => `${names[k] || k}: ${counts[k]}`).join(" · ") || "sin notas");
  }

  // ======================================================================
  // Hit-testing, Nota Fantasma, Arrastre vertical (Mejora #9) y Tinta (Paso 3)
  // ======================================================================
  const SVGNS = "http://www.w3.org/2000/svg";
  function svgEl(name, attrs, style) {
    const el = document.createElementNS(SVGNS, name);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (style) Object.assign(el.style, style);
    return el;
  }
  const MIN_ZOOM = 1.0, MAX_ZOOM = 3.5;

  function clampFolioPan() {
    const wrap = $("#czZoomWrap");
    if (ui.zoom <= 1.002) {
      ui.zoom = 1.0; ui.panX = 0; ui.panY = 0;
      return;
    }
    if (!wrap) return;
    const minPanX = wrap.clientWidth * (1 - ui.zoom);
    const minPanY = wrap.clientHeight * (1 - ui.zoom);
    ui.panX = Math.max(minPanX, Math.min(0, ui.panX));
    ui.panY = Math.max(minPanY, Math.min(0, ui.panY));
  }

  function applyFolioTransform() {
    const folio = $(".score-folio.cz-ed-letter");
    const scroller = $(".full-bleed-canvas");
    if (folio) {
      folio.style.transform = ui.zoom <= 1.002
        ? ""
        : `translate3d(${ui.panX}px, ${ui.panY}px, 0) scale(${ui.zoom})`;
    }
    if (scroller) scroller.classList.toggle("is-zoomed", ui.zoom > 1.005);
    const pill = $("#czZoomPill");
    if (pill) {
      pill.textContent = `${Math.round(ui.zoom * 100)}% · 1:1`;
      pill.classList.toggle("hidden", ui.zoom <= 1.01);
    }
    if (ui.sel) renderContextPopover();
  }

  function applyFolioZoom(z) {
    ui.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
    clampFolioPan();
    applyFolioTransform();
  }

  function svgLogicalSize(svg) {
    if (!svg) return { bw: 1, bh: 1 };
    const vb = svg.viewBox && svg.viewBox.baseVal;
    const bw = (vb && vb.width) || parseFloat(svg.getAttribute("width")) || svg.clientWidth || 1;
    const bh = (vb && vb.height) || parseFloat(svg.getAttribute("height")) || svg.clientHeight || 1;
    return { bw, bh };
  }

  function svgPoint(svg, e) {
    const r = svg.getBoundingClientRect();
    const { bw, bh } = svgLogicalSize(svg);
    return { x: (e.clientX - r.left) * (bw / (r.width || 1)), y: (e.clientY - r.top) * (bh / (r.height || 1)) };
  }
  function canvasPoint(canvas, e) {
    const r = canvas.getBoundingClientRect();
    const { bw, bh } = lastSvg ? svgLogicalSize(lastSvg) : { bw: r.width || 1, bh: r.height || 1 };
    return { x: (e.clientX - r.left) * (bw / (r.width || 1)), y: (e.clientY - r.top) * (bh / (r.height || 1)) };
  }

  function measureAtPoint(svgX, svgY) {
    for (let li = 0; li < lastLayout.length; li++) {
      const info = lastLayout[li], st = info.stave;
      const mi = info.mi !== undefined ? info.mi : li;
      const sx = st.getX(), sw = st.getWidth();
      if (svgX < sx - 4 || svgX > sx + sw + 4) continue;
      const y0 = st.getYForLine(0), y4 = st.getYForLine(4);
      if (svgY < y0 - 70 || svgY > y4 + 70) continue;
      return mi;
    }
    return null;
  }

  function barlineAtPoint(svgX, svgY) {
    for (let li = 0; li < lastLayout.length; li++) {
      const info = lastLayout[li], st = info.stave;
      if (!st) continue;
      const mi = info.mi !== undefined ? info.mi : li;
      const bx = st.getX() + st.getWidth();
      const y0 = st.getYForLine(0), y4 = st.getYForLine(4);
      if (Math.abs(svgX - bx) <= 13 && svgY >= y0 - 12 && svgY <= y4 + 12) {
        return { mi, bx, y0, y4 };
      }
    }
    return null;
  }

  function virtualBarTrigger(bh) {
    if (!lastSvg || !bh) return null;
    const sr = lastSvg.getBoundingClientRect();
    const { bw, bh: sh } = svgLogicalSize(lastSvg);
    const sx = sr.width / (bw || 1), sy = sr.height / (sh || 1);
    const cx = sr.left + bh.bx * sx;
    const top = sr.top + bh.y0 * sy;
    const bottom = sr.top + bh.y4 * sy;
    return { getBoundingClientRect: () => ({ left: cx - 8, right: cx + 8, top, bottom, width: 16, height: bottom - top }) };
  }

  function hitTestStaff(svgX, svgY) {
    const clef = staff().clef, topDia = CLEF_TOP_DIA[clef] ?? 38;
    for (let li = 0; li < lastLayout.length; li++) {
      const info = lastLayout[li], st = info.stave;
      const mi = info.mi !== undefined ? info.mi : li;
      const sx = st.getX(), sw = st.getWidth();
      if (svgX < sx || svgX > sx + sw) continue;
      const y0 = st.getYForLine(0), y4 = st.getYForLine(4);
      if (svgY < y0 - 46 || svgY > y4 + 46) continue;

      const sp = st.getSpacingBetweenLines();
      const half = Math.max(-8, Math.min(16, Math.round((svgY - y0) / (sp / 2))));
      const dia = topDia - half;
      const step = STEPS[((dia % 7) + 7) % 7], oct = Math.floor(dia / 7);
      const snapY = y0 + half * (sp / 2);

      let acc = defaultAccFor(step);
      if (ui.accArm === "#") acc = 1; else if (ui.accArm === "b") acc = -1;
      else if (ui.accArm === "##") acc = 2; else if (ui.accArm === "bb") acc = -2;
      else if (ui.accArm === "n") acc = 0;
      const key = M.makeKey(step, acc, oct);

      const xs = info.voiceXs[ui.voice] || [];
      let snapX;
      if (ui.chordMode && xs.length) snapX = xs[xs.length - 1] + 5;
      else if (!xs.length) snapX = st.getNoteStartX() + 18;
      else snapX = Math.min(xs[xs.length - 1] + 30, sx + sw - 16);

      const accTxt = acc === 1 ? "♯" : acc === 2 ? "𝄪" : acc === -1 ? "♭" : acc === -2 ? "𝄫" : "";
      return { mi, st, sp, y0, half, step, oct, key, label: step.toUpperCase() + accTxt + oct, snapX, snapY };
    }
    return null;
  }

  function renderGhost(ghostLayer, hit) {
    ghostLayer.innerHTML = "";
    if (!hit) return;
    const accent = (ui.colorVoices && VOICE_META[ui.voice].color) || css("--accent") || "#7a1c32";
    const { snapX: x, snapY: y, sp, y0, half, label } = hit;
    if (half < 0) {
      for (let h = -2; h >= half; h -= 2) {
        const ly = y0 + h * (sp / 2);
        ghostLayer.appendChild(svgEl("line", { x1: x - 11, x2: x + 11, y1: ly, y2: ly, "stroke-width": 1.3 }, { stroke: accent, opacity: 0.55 }));
      }
    } else if (half > 8) {
      for (let h = 10; h <= half; h += 2) {
        const ly = y0 + h * (sp / 2);
        ghostLayer.appendChild(svgEl("line", { x1: x - 11, x2: x + 11, y1: ly, y2: ly, "stroke-width": 1.3 }, { stroke: accent, opacity: 0.55 }));
      }
    }
    const hollow = ui.dur === "w" || ui.dur === "h";
    ghostLayer.appendChild(svgEl("ellipse", {
      cx: x, cy: y, rx: 6.2, ry: 4.4, transform: `rotate(-18 ${x} ${y})`,
      fill: hollow ? "var(--paper-bg)" : accent, "stroke-width": hollow ? 1.8 : 0
    }, { stroke: accent, opacity: 0.58 }));
    if (ui.dur !== "w") {
      const up = VOICE_META[ui.voice].stem > 0 ? half >= 4 : false;
      const sx = up ? x + 5.5 : x - 5.5, sy2 = up ? y - 28 : y + 28;
      ghostLayer.appendChild(svgEl("line", { x1: sx, x2: sx, y1: y, y2: sy2, "stroke-width": 1.5 }, { stroke: accent, opacity: 0.52 }));
    }
    if (ui.accArm) {
      const at = svgEl("text", { x: x - 16, y: y + 4, "font-size": 14, "font-weight": 700 }, { fill: accent, opacity: 0.72 });
      at.textContent = ACC_SYM[ui.accArm] || "";
      ghostLayer.appendChild(at);
    }
    const txt = svgEl("text", { class: "cz-ghost-pill", x: x + 11, y: y - 7 }, { fill: accent, opacity: 0.85 });
    txt.textContent = label;
    ghostLayer.appendChild(txt);
  }

  function stampAtStaff(hit, source, opts = {}) {
    if (!hit) return false;
    ensureMeasures(hit.mi + 1);
    const vi = ui.voice, list = readNotesOf(hit.mi, vi);
    if (ui.chordMode && list.length && !list[list.length - 1].rest) {
      const target = list[list.length - 1];
      if (!target.keys.includes(hit.key)) {
        if (!opts.skipHistory) pushHistory();
        target.keys = M.sortKeys([...target.keys, hit.key]);
        ui.accArm = null;
        target.keys.forEach(k => previewTone(M.keyToMidi(k)));
        if (!opts.skipRender) render();
        return target.id;
      }
      return false;
    }
    ui.sel = null;
    // Inserción real por coordenada X: si el músico escribe entre dos notas existentes, se inserta en su posición horizontal
    let insertIdx = list.length;
    if (typeof opts.rawX === "number" && list.length) {
      const info = lastLayout.find(x => x.mi === hit.mi);
      const xs = info && info.voiceXs && info.voiceXs[vi];
      if (xs && xs.length) {
        insertIdx = xs.length;
        for (let k = 0; k < xs.length; k++) {
          if (opts.rawX < xs[k] - 6) { insertIdx = k; break; }
        }
        insertIdx = Math.min(insertIdx, list.length);
      }
    }
    ui.caret = { m: hit.mi, i: insertIdx };
    const note = makeNoteObj({
      key: hit.key, duration: opts.duration || ui.dur,
      dots: opts.dots !== undefined ? opts.dots : ui.dots,
      tuplet: opts.tuplet !== undefined ? opts.tuplet : ui.tuplet,
      tieNext: !!opts.tieNext,
      source, confidence: opts.confidence || 1.0,
      strokeIds: opts.strokeIds
    });
    if (opts.tupletId) note.tupletId = opts.tupletId;
    if (opts.slurStart) note.slurStart = true;
    if (opts.slurEnd) note.slurEnd = true;
    if (opts.chordKeys && opts.chordKeys.length >= 2) {
      note.keys = M.sortKeys(opts.chordKeys);
      note.accidental = M.accidentalOf(note.keys[0]);
    }
    if (opts.beamGroup) note.beamGroup = opts.beamGroup;
    if (opts.unbeamed) note.unbeamed = true;
    if (!insertAtCaret(note, !!opts.skipHistory)) return false;
    recentNote = {
      id: note.id, mi: hit.mi, t: Date.now(),
      bareHead: !!opts.bareHead, hollow: !!opts.hollow, stemmed: opts.stemmed !== undefined ? !!opts.stemmed : !opts.bareHead
    };
    note.keys.forEach(k => previewTone(M.keyToMidi(k)));
    if (!opts.skipRender) render();
    return note.id;
  }

  let pendingChoice = null; // { strokes, choices, box, page, snapshotBefore }
  let livePendingRef = () => [];

  function closeInkPicker(eraseStrokes = false) {
    const el = $("#czInkPicker");
    if (el) el.classList.add("hidden");
    if (eraseStrokes && pendingChoice && score.inkStrokes) {
      const ids = new Set(pendingChoice.strokes.map(s => s.id));
      score.inkStrokes = score.inkStrokes.filter(s => !ids.has(s.id));
      syncInkCanvas();
    }
    pendingChoice = null;
  }

  function openInkPicker(choiceData) {
    const el = $("#czInkPicker");
    if (!el || !lastSvg) return;
    pendingChoice = choiceData;
    const iconFor = c => {
      if (c.kind === "note" && NOTE_SVG[c.suggestedDur]) return NOTE_SVG[c.suggestedDur];
      if (c.kind === "rest") return NOTE_SVG.rest;
      if (c.kind === "acc") {
        if (c.value === "#") return NOTE_SVG.sharp;
        if (c.value === "b") return NOTE_SVG.flat;
        if (c.value === "n") return NOTE_SVG.natural;
      }
      return `<span class="cz-ink-pick-g">${c.glyph || "♩"}</span>`;
    };
    const btns = choiceData.choices.slice(0, 3).map((c, idx) => `
      <button class="cz-ink-pick-btn" data-act="inkPick:${idx}" title="${c.label}">
        ${iconFor(c)}
        <span>${c.label.replace(/^Trazo → /, "")}</span>
        <span class="cz-ink-pick-pct">${Math.round((c.confidence || 0.7) * 100)}%</span>
      </button>`).join("");
    el.innerHTML = `${btns}
      <button class="cz-ink-pick-x" data-act="inkPickErase" title="Borrar trazo" aria-label="Borrar trazo">${ICO.trash}</button>
      <button class="cz-ink-pick-x" data-act="inkPickClose" title="Conservar trazo libre" aria-label="Cerrar">${ICO.close}</button>`;
    el.classList.remove("hidden");

    const sr = lastSvg.getBoundingClientRect();
    const { bw, bh } = svgLogicalSize(lastSvg);
    const sx = sr.width / (bw || sr.width || 1);
    const sy = sr.height / (bh || sr.height || 1);
    const box = choiceData.box || { cx: bw / 2, minY: bh / 2, maxY: bh / 2 };
    const pr = el.getBoundingClientRect();
    const cx = sr.left + box.cx * sx;
    let left = cx - pr.width / 2;
    let top = sr.top + box.minY * sy - pr.height - 12;
    if (top < 64) top = sr.top + box.maxY * sy + 12;
    el.style.left = Math.round(Math.min(Math.max(10, left), window.innerWidth - pr.width - 10)) + "px";
    el.style.top = Math.round(Math.min(Math.max(64, top), window.innerHeight - pr.height - 14)) + "px";
  }

  function applyInkResult(res, strokeIds) {
    let converted = false;
    let targetNoteId = null;
    if (res.kind === "erase") {
      const loc = findNote(res.noteId);
      if (loc) {
        notesOf(loc.m, loc.vi).splice(loc.i, 1);
        ui.sel = null;
        converted = true;
        targetNoteId = res.noteId;
      }
    } else if (res.kind === "beam" && res.noteIds && res.noteIds.length >= 1) {
      const NEXT_SMALLER = { q: "8", "8": "16", "16": "32", "32": "64", "64": "64" };
      const COUNT_DUR = { 1: "8", 2: "16", 3: "32", 4: "64" };
      // Si es una barra parcial sobre un subconjunto de un grupo ya barrado (galopa ♪♬, puntillo ♪.𝅘𝅥𝅯, siciliana),
      // preserva el beamGroup externo en todo el grupo y subdivide ÚNICAMENTE las notas tocadas por la barra nueva.
      const info = lastLayout.find(x => x.mi === res.mi);
      const parentBeam = info && (info.beams || []).find(b => res.noteIds.some(id => b.noteIds.includes(id)));
      const firstLoc = findNote(res.noteIds[0]);
      const gid = (firstLoc && firstLoc.note.beamGroup) || ("bg-" + M.genId());
      if (parentBeam && parentBeam.noteIds.length > res.noteIds.length) {
        parentBeam.noteIds.forEach(nid => {
          const l = findNote(nid);
          if (l && !l.note.rest) { l.note.beamGroup = gid; l.note.beamBreak = false; l.note.unbeamed = false; }
        });
      }
      const countsMap = res.beamCountsByNoteId || null;
      res.noteIds.forEach(nid => {
        const loc = findNote(nid);
        if (loc && !loc.note.rest) {
          const hitCnt = countsMap && countsMap[nid] ? countsMap[nid] : 1;
          const modelAlreadyBeamed = !!loc.note.beamGroup;
          if (!res.alreadyBeamed && !modelAlreadyBeamed && loc.note.duration === "q") {
            // Conteo directo de barras sobre notas recién escritas como negras: 1="8", 2="16", 3="32", 4="64"
            loc.note.duration = COUNT_DUR[Math.min(4, Math.max(1, hitCnt))] || "8";
          } else if (res.alreadyBeamed || res.partial || modelAlreadyBeamed) {
            for (let step = 0; step < hitCnt; step++) {
              loc.note.duration = NEXT_SMALLER[loc.note.duration] || loc.note.duration;
            }
          }
          loc.note.beamGroup = gid;
          loc.note.beamBreak = false;
          loc.note.unbeamed = false;
        }
      });
      // Si alguna nota del grupo había saltado al compás contiguo cuando aún era negra (ej. 4.ª nota en 3/4),
      // reintegrarla al compás base ahora que fue subdividida si cabe dentro de la capacidad métrica.
      if (firstLoc) {
        const baseM = firstLoc.m, baseVi = firstLoc.vi, cap = capNow();
        res.noteIds.slice(1).forEach(nid => {
          const loc = findNote(nid);
          if (loc && loc.vi === baseVi && loc.m === baseM + 1 && loc.i === 0) {
            const curTicks = M.usedTicks(measures()[baseM], baseVi);
            if (curTicks + M.noteTicks(loc.note) <= cap) {
              const [pulled] = notesOf(loc.m, baseVi).splice(0, 1);
              notesOf(baseM, baseVi).push(pulled);
            }
          }
        });
        reflowMeasure(baseM, baseVi);
      }
      converted = true;
      targetNoteId = res.noteIds[0];
    } else if (res.kind === "unbeam" && res.noteIds && res.noteIds.length >= 2) {
      const PREV_LARGER = { "64": "32", "32": "16", "16": "8" };
      const info = lastLayout.find(x => x.mi === res.mi);
      const locs = res.noteIds.map(nid => ({ nid, loc: findNote(nid), meta: info ? info.notes.find(n => n.id === nid) : null })).filter(x => x.loc);
      const hasExtraBeams = locs.some(x => PREV_LARGER[x.loc.note.duration]);
      if (hasExtraBeams) {
        // Quita una línea de barra por cada corte vertical (64→32→16→8) manteniendo el grupo
        locs.forEach(x => {
          if (PREV_LARGER[x.loc.note.duration]) {
            x.loc.note.duration = PREV_LARGER[x.loc.note.duration];
          }
        });
        res.label = "Corte vertical → Quitar 1 línea de barra";
        converted = true;
        targetNoteId = locs[0].nid;
      } else if (locs.length === 2) {
        locs.forEach(x => { x.loc.note.beamGroup = null; x.loc.note.beamBreak = true; x.loc.note.unbeamed = true; });
        converted = true;
        targetNoteId = locs[0].nid;
      } else if (locs.length >= 3) {
        let splitIdx = locs.findIndex(x => x.meta && x.meta.x >= res.cutX);
        if (splitIdx <= 0) splitIdx = Math.ceil(locs.length / 2);
        locs.forEach((x, idx) => {
          x.loc.note.beamGroup = null;
          if (idx === splitIdx) x.loc.note.beamBreak = true;
        });
        if (splitIdx === 1) locs[0].loc.note.unbeamed = true;
        if (locs.length - splitIdx === 1) locs[locs.length - 1].loc.note.unbeamed = true;
        converted = true;
        targetNoteId = locs[splitIdx] ? locs[splitIdx].nid : locs[0].nid;
      }
    } else if (res.kind === "staccato" || res.kind === "art") {
      const loc = findNote(res.noteId);
      const code = res.kind === "staccato" ? "a." : res.value;
      if (loc && !loc.note.rest && code) {
        loc.note.articulation = loc.note.articulation === code ? null : code;
        converted = true;
        targetNoteId = res.noteId;
      }
    } else if (res.kind === "acc") {
      const loc = findNote(res.noteId);
      if (loc && !loc.note.rest && res.value) {
        const p = M.parseKey(loc.note.keys[0]);
        const nextAcc = res.value === "##" ? 2 : res.value === "#" ? 1 : res.value === "bb" ? -2 : res.value === "b" ? -1 : 0;
        const nk = M.makeKey(p.step, nextAcc, p.oct);
        loc.note.keys[0] = nk;
        loc.note.accidental = M.accidentalOf(nk);
        converted = true;
        targetNoteId = res.noteId;
      }
    } else if (res.kind === "dot") {
      const loc = findNote(res.noteId);
      if (loc) {
        loc.note.dots = ((loc.note.dots || 0) + 1) % 3;
        converted = true;
        targetNoteId = res.noteId;
      }
    } else if (res.kind === "dyn") {
      let loc = res.noteId ? findNote(res.noteId) : null;
      if (!loc && res.hit) {
        const arr = readNotesOf(res.hit.mi, ui.voice);
        if (arr.length) loc = findNote(arr[arr.length - 1].id);
      }
      if (loc && res.value) {
        loc.note.dynamic = loc.note.dynamic === res.value ? null : res.value;
        converted = true;
        targetNoteId = loc.note.id;
      }
    } else if (res.kind === "tech" || res.kind === "expr") {
      let loc = res.noteId ? findNote(res.noteId) : null;
      if (!loc && res.hit) {
        const arr = readNotesOf(res.hit.mi, ui.voice);
        if (arr.length) loc = findNote(arr[arr.length - 1].id);
      }
      if (loc && res.value) {
        loc.note.technique = loc.note.technique === res.value ? null : res.value;
        converted = true;
        targetNoteId = loc.note.id;
      }
    } else if (res.kind === "rest" && res.hit) {
      ensureMeasures(res.hit.mi + 1);
      ui.sel = null;
      ui.caret = { m: res.hit.mi, i: readNotesOf(res.hit.mi, ui.voice).length };
      const rNote = makeNoteObj({ rest: true, duration: res.duration || ui.dur, dots: 0, source: "stylus", confidence: res.confidence, strokeIds });
      if (insertAtCaret(rNote, true)) {
        converted = true;
        targetNoteId = rNote.id;
      }
    } else if (res.kind === "barline") {
      ensureMeasures(res.mi + 1);
      const bl = res.barline || "double";
      measures()[res.mi].barline = measures()[res.mi].barline === bl ? null : bl;
      converted = true;
    } else if (res.kind === "chord-add" && res.noteId && res.key) {
      const loc = findNote(res.noteId);
      if (loc && !loc.note.rest) {
        if (!loc.note.keys.includes(res.key)) {
          loc.note.keys = M.sortKeys([...loc.note.keys, res.key]);
          loc.note.keys.forEach(k => previewTone(M.keyToMidi(k)));
        }
        converted = true;
        targetNoteId = loc.note.id;
      }
    } else if (res.kind === "note-edit" && res.noteId) {
      // Edición de la nota recién convertida: plica / corchete / relleno (nunca crea una nota nueva)
      const loc = findNote(res.noteId);
      if (loc && !loc.note.rest) {
        const NEXT = { q: "8", "8": "16", "16": "32", "32": "64", "64": "64" };
        if (res.setDuration) loc.note.duration = res.setDuration;
        if (res.addFlag) loc.note.duration = NEXT[loc.note.duration] || loc.note.duration;
        if (recentNote && recentNote.id === res.noteId) {
          if (res.stemEdit || res.addFlag) { recentNote.bareHead = false; recentNote.stemmed = true; }
          if (res.fillEdit) { recentNote.hollow = false; }
          recentNote.t = Date.now();
        }
        reflowMeasure(loc.m, loc.vi);
        converted = true;
        targetNoteId = res.noteId;
      }
    } else if (res.kind === "tie" && res.noteId) {
      const loc = findNote(res.noteId);
      if (loc && !loc.note.rest) {
        loc.note.tieNext = !loc.note.tieNext;
        converted = true;
        targetNoteId = res.noteId;
      }
    } else if (res.kind === "slur" && res.startNoteId && res.endNoteId) {
      const sLoc = findNote(res.startNoteId), eLoc = findNote(res.endNoteId);
      if (sLoc && eLoc && !sLoc.note.rest && !eLoc.note.rest) {
        sLoc.note.slurStart = true;
        eLoc.note.slurEnd = true;
        converted = true;
        targetNoteId = res.startNoteId;
      }
    } else if (res.kind === "tuplet" && res.noteIds && res.noteIds.length >= 2) {
      const tid = res.tupletId || ("tup-" + M.genId());
      let firstLoc = null;
      res.noteIds.forEach(nid => {
        const loc = findNote(nid);
        if (loc) {
          if (!firstLoc) firstLoc = loc;
          loc.note.tuplet = res.tuplet || 3;
          loc.note.tupletId = tid;
        }
      });
      if (firstLoc) reflowMeasure(firstLoc.m, firstLoc.vi);
      converted = true;
      targetNoteId = res.noteIds[0];
    } else if (res.kind === "rcell" && res.hit && Array.isArray(res.cell) && res.cell.length) {
      const BEAMABLE = new Set(["8", "16", "32", "64"]);
      const bg = "bg-" + M.genId();
      const tid = res.cell.some(s => s.tuplet === 3) ? ("tup-" + M.genId()) : null;
      let firstId = null;
      res.cell.forEach(step => {
        if (step.rest) {
          ensureMeasures(res.hit.mi + 1);
          ui.sel = null;
          ui.caret = { m: res.hit.mi, i: readNotesOf(res.hit.mi, ui.voice).length };
          const rNote = makeNoteObj({
            rest: true,
            duration: step.dur || "8",
            dots: step.dots || 0,
            tuplet: step.tuplet,
            source: "stylus",
            confidence: res.confidence,
            strokeIds
          });
          if (tid && step.tuplet) rNote.tupletId = tid;
          if (insertAtCaret(rNote, true) && !firstId) firstId = rNote.id;
        } else {
          const canBeam = !step.unbeamed && BEAMABLE.has(step.dur) && res.cell.length >= 2;
          const sid = stampAtStaff(res.hit, "stylus", {
            duration: step.dur || "8",
            dots: step.dots || 0,
            beamGroup: canBeam ? bg : null,
            unbeamed: !!step.unbeamed,
            tuplet: step.tuplet,
            tupletId: step.tuplet ? tid : null,
            confidence: res.confidence,
            strokeIds,
            skipHistory: true,
            skipRender: true
          });
          if (sid && !firstId) firstId = typeof sid === "string" ? sid : null;
        }
      });
      if (firstId) {
        converted = true;
        targetNoteId = firstId;
      }
    } else if (res.kind === "note") {
      const stamped = stampAtStaff(res.hit, "stylus", {
        duration: res.suggestedDur || ui.dur,
        dots: res.dots || 0,
        chordKeys: res.chordKeys || null,
        rawX: res.rawX,
        beamGroup: res.beamGroup || null,
        tieNext: !!res.tieNext,
        slurStart: !!res.slurStart,
        slurEnd: !!res.slurEnd,
        tuplet: res.tuplet || undefined,
        tupletId: res.tupletId || null,
        bareHead: res.bareHead,
        hollow: res.hollow,
        stemmed: res.stemmed,
        confidence: res.confidence,
        strokeIds,
        skipHistory: true,
        skipRender: true
      });
      if (stamped) {
        converted = true;
        targetNoteId = typeof stamped === "string" ? stamped : null;
      }
    }
    return { converted, targetNoteId };
  }

  function resolveInkChoice(idx) {
    if (!pendingChoice) return;
    const choice = pendingChoice.choices[idx];
    const strokes = pendingChoice.strokes || [];
    const before = pendingChoice.snapshotBefore || snapshot();
    const page = pendingChoice.page;
    closeInkPicker(false);
    if (!choice) return;
    pushHistory();
    const strokeIds = strokes.map(s => s.id);
    const { converted, targetNoteId } = applyInkResult(choice, strokeIds);
    if (converted) {
      const idSet = new Set(strokeIds);
      (score.inkStrokes || []).forEach(s => {
        if (idSet.has(s.id)) { s.converted = true; s.targetNoteId = targetNoteId; }
      });
      lastInkConversion = { snapshotBefore: before, strokes, page, label: choice.label };
      showInkPill(`${choice.label} · Aplicado`, true, false);
    }
    render();
  }

  // ---- Renderizado de la capa de tinta manuscrita (sin intermitencias: evita redimensionar el canvas si el tamaño no cambió) ----
  function syncInkCanvas() {
    const canvas = $("#czInkCanvas");
    if (!canvas || !lastSvg) return;
    const { bw: w, bh: h } = svgLogicalSize(lastSvg);
    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.max(1, Math.round(w * dpr));
    const targetH = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== targetW) canvas.width = targetW;
    if (canvas.height !== targetH) canvas.height = targetH;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.classList.toggle("active-ink", ui.tool === "ink");

    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    if (typeof CzInk === "undefined") return;
    const inkColor = css("--paper-ink") || "#1a1512";
    const accent = css("--accent") || "#7a1c32";
    if (ui.showRawInk && score.inkStrokes && score.inkStrokes.length) {
      score.inkStrokes.forEach(st => {
        if (st.converted) return;
        if ((st.page || 0) !== ui.page) return;
        CzInk.drawSmoothStroke(ctx, st.pts, inkColor, 0.80);
      });
    }
    const pend = livePendingRef();
    if (pend && pend.length) {
      pend.forEach(pts => CzInk.drawSmoothStroke(ctx, pts, accent, 0.85));
    }
  }

  let startPenInk = null;

  function bindInkCanvas() {
    const canvas = $("#czInkCanvas");
    const stage = $(".cz-ed-stage");
    if (!canvas || typeof CzInk === "undefined") return;
    let activePts = null;
    let activePenId = null;
    let pendingStrokes = [];
    let pendingStartedAt = 0; // instante del primer trazo del grupo pendiente (ventana de «nota reciente»)
    livePendingRef = () => pendingStrokes;
    let activeInkMeasure = null;
    let inkCommitTimer = null;
    let liveRaf = 0;
    let canvasDrag = null;
    let barDrag = null;
    let touchTap = null;
    cancelSingleCanvasGesture = () => {
      if (canvasDrag) {
        canvasDrag = null;
        const ghost = lastSvg ? lastSvg.querySelector(".cz-ghost-layer") : null;
        if (ghost) ghost.innerHTML = "";
      }
      if (barDrag) {
        if (barDrag.moved && measures()[barDrag.mi]) {
          measures()[barDrag.mi].widthFactor = barDrag.origFactor;
          renderScore();
          syncInkCanvas();
        }
        barDrag = null;
      }
      touchTap = null;
    };
    const IDLE_COMMIT_MS = 2600; // Modo compás: convierte al cambiar de compás, tocar fuera o tras 2.6 s de pausa

    function normPressure(ev, fallback) {
      return (typeof ev.pressure === "number" && ev.pressure > 0 && ev.pressure <= 1) ? ev.pressure : fallback;
    }

    function endInkingState() {
      if (document.body.classList.contains("cz-inking")) document.body.classList.remove("cz-inking");
      if (canvas.classList.contains("inking-capture")) canvas.classList.remove("inking-capture");
      if (liveRaf) { cancelAnimationFrame(liveRaf); liveRaf = 0; }
      activePenId = null;
      sharedActivePenId = null;
    }

    function drawLiveBuffer() {
      liveRaf = 0;
      if (!lastSvg) return;
      const { bw: w, bh: h } = svgLogicalSize(lastSvg);
      if (!w || !h) return;
      const ctx = canvas.getContext("2d");
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      const inkColor = css("--paper-ink") || "#1a1512";
      const accent = css("--accent") || "#7a1c32";
      if (ui.showRawInk && score.inkStrokes && score.inkStrokes.length) {
        score.inkStrokes.forEach(st => {
          if (st.converted) return;
          if ((st.page || 0) !== ui.page) return;
          CzInk.drawSmoothStroke(ctx, st.pts, inkColor, 0.78);
        });
      }
      pendingStrokes.forEach(pts => CzInk.drawSmoothStroke(ctx, pts, accent, 0.82));
      if (activePts && activePts.length) CzInk.drawSmoothStroke(ctx, activePts, accent, 0.90);
    }

    function scheduleLiveDraw() {
      if (!liveRaf) liveRaf = requestAnimationFrame(drawLiveBuffer);
    }

    // Hover inteligente de stylus con ventana de protección contra palma (900 ms tras actividad del lápiz)
    if (stage) {
      on(stage, "pointerenter", e => {
        if (e.pointerType === "pen") {
          lastPenActivityAt = Date.now();
          document.body.classList.add("cz-pen-hover");
        }
      });
      on(stage, "pointermove", e => {
        if (e.pointerType === "pen") {
          lastPenActivityAt = Date.now();
          document.body.classList.add("cz-pen-hover");
        } else if (e.pointerType === "touch" && activePenId === null && (Date.now() - lastPenActivityAt) > 900) {
          document.body.classList.remove("cz-pen-hover");
        }
      });
      on(stage, "pointerleave", e => {
        if (e.pointerType === "pen" && activePenId === null) document.body.classList.remove("cz-pen-hover");
      });
      on(stage, "pointerdown", e => {
        if (e.pointerType === "pen") {
          lastPenActivityAt = Date.now();
          document.body.classList.add("cz-pen-hover");
          cancelTouchZoom();
        } else if (e.pointerType === "touch" && activePenId === null && (Date.now() - lastPenActivityAt) > 900) {
          document.body.classList.remove("cz-pen-hover");
        }
      }, { capture: true });
      // Rechazo estricto de palma durante trazo o sobrevuelo reciente del lápiz
      on(stage, "touchmove", e => {
        if (activePenId !== null || (Date.now() - lastPenActivityAt) < 700) e.preventDefault();
      }, { passive: false });
    }

    function beginStroke(e) {
      if (e.pointerType === "touch") return;
      if (e.pointerType === "mouse" && e.button !== 0) return;
      if (e.pointerType === "pen") {
        lastPenActivityAt = Date.now();
        cancelTouchZoom();
        if (!ui.penDetected) { ui.penDetected = true; syncFolioHeader(); }
        document.body.classList.add("cz-pen-hover");
      }
      clearTimeout(inkCommitTimer);
      e.preventDefault();
      const pt = canvasPoint(canvas, e);
      // Modo compás (StaffPad): al comenzar a escribir en otro compás, convierte de inmediato el compás anterior
      const nextMi = measureAtPoint(pt.x, pt.y);
      if (pendingStrokes.length && activeInkMeasure !== null && nextMi !== null && nextMi !== activeInkMeasure) {
        commitPendingGroup();
      }
      if (!pendingStrokes.length) pendingStartedAt = Date.now();
      if (nextMi !== null) activeInkMeasure = nextMi;

      activePenId = e.pointerId;
      sharedActivePenId = e.pointerId;
      canvas.classList.add("inking-capture");
      document.body.classList.add("cz-inking");
      try { (e.currentTarget || canvas).setPointerCapture(e.pointerId); } catch (err) {}
      activePts = [{
        x: pt.x,
        y: pt.y,
        p: normPressure(e, 0.45),
        t: e.timeStamp || Date.now()
      }];
      scheduleLiveDraw();
    }
    startPenInk = beginStroke;

    // Tocar con dedo o ratón en cualquier lugar fuera del compás activo convierte el compás pendiente al instante.
    on(document, "pointerdown", e => {
      if (e.pointerType === "pen") return;
      if (!pendingStrokes.length || activeInkMeasure === null) return;
      if (e.target && e.target.closest && e.target.closest("#czInkPicker, .cz-ed-modal, .cz-ed-dock, .cz-ed-entrybar")) return;
      const pt = canvasPoint(canvas, e);
      const tapMi = measureAtPoint(pt.x, pt.y);
      if (tapMi === null || tapMi !== activeInkMeasure) {
        clearTimeout(inkCommitTimer);
        commitPendingGroup();
      }
    }, { capture: true });

    on(canvas, "pointerdown", e => {
      if (ui.tool !== "ink") return;
      const pt = canvasPoint(canvas, e);
      // En Modo Universal: dedo o ratón interactúan con notas, barras dinámicas y (opcionalmente) estampado
      if (e.pointerType === "touch" || (e.pointerType === "mouse" && e.button === 0)) {
        if (e.pointerType === "touch" && (isMultiTouchPinching || sharedActivePenId !== null || (Date.now() - lastPenActivityAt) < 450)) {
          return;
        }
        // 1. Nota existente: seleccionar o arrastrar altura verticalmente
        let hitN = null, bestD = 16;
        lastLayout.forEach(info => info.notes.forEach(n => {
          if (n.rest) return;
          const d = Math.hypot(n.x - pt.x, n.y - pt.y);
          if (d < bestD) { bestD = d; hitN = n; }
        }));
        if (hitN) {
          const loc = findNote(hitN.id);
          if (loc && !loc.note.rest) {
            closeInkPicker(false);
            e.preventDefault();
            canvasDrag = { id: hitN.id, x: hitN.x, startY: e.clientY, lastKey: loc.note.keys[0], pid: e.pointerId };
            try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
            return;
          }
        }
        // 2. Cuadro dinámico en barra de compás: clic/toque abre tipos de barra; arrastre horizontal ajusta el ancho del compás
        const bh = barlineAtPoint(pt.x, pt.y);
        if (bh) {
          closeInkPicker(false);
          e._keepMiniPop = true;
          e.preventDefault();
          ensureMeasures(bh.mi + 1);
          barDrag = {
            mi: bh.mi, bh, pid: e.pointerId,
            startX: e.clientX,
            origFactor: measures()[bh.mi].widthFactor || 1.0,
            moved: false,
            pushedHist: false
          };
          try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
          return;
        }
        // 3. Toque con dedo en pentagrama vacío (si «Dedo también estampa» está activo)
        if (e.pointerType === "touch") {
          touchTap = { x: e.clientX, y: e.clientY, t: Date.now(), pid: e.pointerId };
          return;
        }
      }
      closeInkPicker(false);
      beginStroke(e);
    });

    // Seguimiento en window por pointerId: nunca pierde pointermove/pointerup aunque setPointerCapture no capture
    on(window, "pointermove", e => {
      if (barDrag && e.pointerId === barDrag.pid) {
        const dx = e.clientX - barDrag.startX;
        if (Math.abs(dx) > 7) {
          e.preventDefault();
          if (!barDrag.pushedHist) { pushHistory(); barDrag.pushedHist = true; }
          barDrag.moved = true;
          const nextF = Math.max(0.55, Math.min(2.4, barDrag.origFactor + dx / 150));
          measures()[barDrag.mi].widthFactor = Number(nextF.toFixed(2));
          renderScore();
          syncInkCanvas();
        }
        return;
      }
      if (canvasDrag && e.pointerId === canvasDrag.pid) {
        e.preventDefault();
        const pt = canvasPoint(canvas, e);
        const hit = hitTestStaff(canvasDrag.x, pt.y);
        const ghost = lastSvg ? lastSvg.querySelector(".cz-ghost-layer") : null;
        if (hit && hit.key !== canvasDrag.lastKey) {
          canvasDrag.lastKey = hit.key;
          if (ghost) renderGhost(ghost, { ...hit, snapX: canvasDrag.x });
          previewTone(M.keyToMidi(hit.key));
        }
        return;
      }
      if (!activePts || e.pointerId !== activePenId) return;
      if (e.pointerType === "pen") lastPenActivityAt = Date.now();
      e.preventDefault();
      const coalesced = (typeof e.getCoalescedEvents === "function") ? e.getCoalescedEvents() : null;
      const evts = (coalesced && coalesced.length) ? coalesced : [e];
      for (let i = 0; i < evts.length; i++) {
        const ev = evts[i];
        const pt = canvasPoint(canvas, ev);
        const prev = activePts[activePts.length - 1];
        if (prev && Math.hypot(pt.x - prev.x, pt.y - prev.y) < 0.8) continue;
        activePts.push({
          x: pt.x, y: pt.y,
          p: normPressure(ev, prev ? prev.p : 0.45),
          t: ev.timeStamp || Date.now()
        });
      }
      scheduleLiveDraw();
    }, { passive: false });

    function commitPendingGroup() {
      if (!pendingStrokes.length) return;
      const allPts = pendingStrokes.slice();
      pendingStrokes = [];
      activeInkMeasure = null;

      const before = snapshot();
      score.inkStrokes = score.inkStrokes || [];
      const measureCap = capNow();

      // Mapa de tiempos restantes por compás visible para el cerebro rítmico del Parser 2D
      const remainingByMeasure = {};
      lastLayout.forEach(info => {
        const used = readNotesOf(info.mi, ui.voice).reduce((s, n) => s + M.noteTicks(n), 0);
        remainingByMeasure[info.mi] = Math.max(0, measureCap - used);
      });

      const strokeObjsByIdx = allPts.map(pts => ({ id: M.genId(), pts, page: ui.page, converted: false, targetNoteId: null }));
      const freshRecent = (recentNote && pendingStartedAt >= recentNote.t - 60 && (pendingStartedAt - recentNote.t) <= RECENT_NOTE_MS) ? recentNote : null;
      const actions = CzInk.parseMeasureStrokes(allPts, lastLayout, hitTestStaff, {
        instrument: score.metadata.instrument,
        remainingByMeasure,
        measureCapacity: measureCap,
        timeSignature: score.metadata.timeSignature,
        defaultDur: ui.dur,
        recentNote: freshRecent
      });

      const allStrokeObjs = [];
      let convertedCount = 0;
      let lastLabel = "";
      let lastPct = 100;
      let pickerData = null;

      // Una sola entrada atómica en undoStack cubre todo el compás escrito con calma
      pushHistory();

      const nonRawCount = actions.filter(a => a.kind !== "raw").length;
      actions.forEach(res => {
        const sObjs = (res.strokeIdxs || []).map(i => strokeObjsByIdx[i]).filter(Boolean);
        const strokeIds = sObjs.map(s => s.id);
        let converted = false;
        let targetNoteId = null;

        // Efectividad < 85% en trazo individual: conservar trazo visible y ofrecer 1–3 opciones en ventana flotante discreta.
        // En compases completos (2+ acciones) convertimos todas las acciones para no perder ninguna nota.
        if (nonRawCount === 1 && res.kind !== "raw" && res.confidence < 0.85 && res.choices && res.choices.length) {
          sObjs.forEach(s => { s.converted = false; s.targetNoteId = null; score.inkStrokes.push(s); allStrokeObjs.push(s); });
          pickerData = { strokes: sObjs, choices: res.choices.slice(0, 3), box: res.box, page: ui.page, snapshotBefore: before };
          if (!lastLabel) lastLabel = "Elige el símbolo detectado";
          return;
        }

        if (res.kind !== "raw") {
          const applied = applyInkResult(res, strokeIds);
          converted = applied.converted;
          targetNoteId = applied.targetNoteId;
        }

        sObjs.forEach(s => { s.converted = converted; s.targetNoteId = targetNoteId; score.inkStrokes.push(s); allStrokeObjs.push(s); });
        if (converted) {
          convertedCount++;
          lastLabel = res.label;
          lastPct = Math.round((res.confidence || 0.9) * 100);
        } else if (!lastLabel) {
          lastLabel = res.label;
        }
      });

      if (convertedCount > 0) {
        const pillText = convertedCount === 1
          ? `${lastLabel} (${lastPct}%)`
          : `${convertedCount} elementos convertidos`;
        lastInkConversion = { snapshotBefore: before, strokes: allStrokeObjs, page: ui.page, label: pillText };
        showInkPill(pillText, true, false);
      } else if (!pickerData) {
        lastInkConversion = null;
        showInkPill(lastLabel || "Trazo libre (conservado)", false, false);
      }
      render();
      if (pickerData) openInkPicker(pickerData);
    }

    function finishStroke(e) {
      if (barDrag && (!e || e.pointerId === barDrag.pid)) {
        const bd = barDrag;
        barDrag = null;
        if (bd.moved) {
          scheduleAutoSave();
          return render();
        }
        ui.barTarget = bd.mi;
        openMiniPop("barline", virtualBarTrigger(bd.bh));
        return;
      }
      if (touchTap && (!e || e.pointerId === touchTap.pid)) {
        const tp = touchTap;
        touchTap = null;
        if (e && Math.hypot(e.clientX - tp.x, e.clientY - tp.y) <= 9 && (Date.now() - tp.t) <= 340) {
          const pt = canvasPoint(canvas, e);
          if (ui.touchWrite) {
            const hit = hitTestStaff(pt.x, pt.y);
            if (hit) return stampAtStaff(hit, "keyboard");
          }
          const mIdx = measureAtPoint(pt.x, pt.y);
          if (mIdx !== null) {
            ensureMeasures(mIdx + 1);
            ui.sel = null;
            ui.caret = { m: mIdx, i: readNotesOf(mIdx, ui.voice).length };
            return render();
          }
        }
        return;
      }
      if (canvasDrag && (!e || e.pointerId === canvasDrag.pid)) {
        const dn = canvasDrag;
        canvasDrag = null;
        const ghost = lastSvg ? lastSvg.querySelector(".cz-ghost-layer") : null;
        if (ghost) ghost.innerHTML = "";
        if (e && Math.abs(e.clientY - dn.startY) > 6 && dn.lastKey) {
          const loc = findNote(dn.id);
          if (loc && !loc.note.rest && loc.note.keys[0] !== dn.lastKey) {
            pushHistory();
            loc.note.keys = [dn.lastKey];
            loc.note.accidental = M.accidentalOf(dn.lastKey);
            previewTone(M.keyToMidi(dn.lastKey));
            return render();
          }
        } else {
          return select(dn.id);
        }
        return;
      }
      if (e && e.pointerType === "pen") lastPenActivityAt = Date.now();
      if (!activePts && activePenId === null) return;
      if (e && activePenId !== null && e.pointerId !== activePenId) return;
      endInkingState();
      if (!activePts) return;
      const pts = activePts;
      activePts = null;

      // Toque limpio muy corto sin grupo pendiente → selecciona nota, abre barra de compás o estampa si touchWrite
      let len = 0;
      for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (!pendingStrokes.length && len < 6.5 && pts.length <= 9) {
        const p0 = pts[0];
        let hitNote = null, bestD = 18;
        lastLayout.forEach(info => info.notes.forEach(n => {
          const d = Math.hypot(n.x - p0.x, n.y - p0.y);
          if (d < bestD) { bestD = d; hitNote = n; }
        }));
        if (hitNote) { syncInkCanvas(); return select(hitNote.id); }
        const bh = barlineAtPoint(p0.x, p0.y);
        if (bh) {
          syncInkCanvas();
          ui.barTarget = bh.mi;
          return openMiniPop("barline", virtualBarTrigger(bh));
        }
        if (e && e.pointerType === "mouse" && ui.touchWrite) {
          const hit = hitTestStaff(p0.x, p0.y);
          syncInkCanvas();
          if (hit) return stampAtStaff(hit, "keyboard");
          return;
        }
      }

      // Acumular con calma sin interrumpir la escritura; convertir tras 1.4 s sin nuevos trazos
      pendingStrokes.push(pts);
      drawLiveBuffer();
      clearTimeout(inkCommitTimer);
      inkCommitTimer = setTimeout(commitPendingGroup, IDLE_COMMIT_MS);
    }

    function cancelStroke(e) {
      if (e && activePenId !== null && e.pointerId !== activePenId) return;
      if (!activePts) return;
      endInkingState();
      activePts = null;
      drawLiveBuffer();
    }

    on(window, "pointerup", finishStroke);
    on(window, "pointercancel", cancelStroke);
    on(window, "blur", () => {
      if (activePts) { endInkingState(); activePts = null; drawLiveBuffer(); }
      document.body.classList.remove("cz-pen-hover");
    });
  }

  function syncPageScrubber(pInfo) {
    const lbl = $("#czPageLabel");
    if (lbl) lbl.textContent = `Pág. ${pInfo.page + 1} / ${pInfo.totalPages}`;
    const range = $("#czPageRange");
    if (range) {
      range.max = String(pInfo.totalPages);
      range.value = String(pInfo.page + 1);
    }
    const fill = $("#czPageFill");
    if (fill) {
      const pct = pInfo.totalPages <= 1 ? 100 : Math.round(((pInfo.page + 1) / pInfo.totalPages) * 100);
      fill.style.width = pct + "%";
    }
    const prev = $("#czPagePrev"), next = $("#czPageNext");
    if (prev) prev.disabled = pInfo.page <= 0;
    if (next) next.disabled = pInfo.page >= pInfo.totalPages - 1;

    const head = $("#czFolioHead"), runHead = $("#czRunHead");
    if (head) head.classList.toggle("hidden", pInfo.page > 0);
    if (runHead) {
      runHead.classList.toggle("hidden", pInfo.page === 0);
      const rt = $("#czRunTitle"), rp = $("#czRunPage");
      if (rt) rt.textContent = score.metadata.title || "Sin título";
      if (rp) rp.textContent = `Pág. ${pInfo.page + 1}`;
    }
  }

  function renderScore() {
    // Si el cursor avanzó a un compás de otra página, pasar automáticamente a esa página
    const caretPage = pageForMeasure(ui.caret.m);
    if (caretPage !== ui.page && !ui.sel) ui.page = caretPage;
    const pInfo = pageInfo();
    ensureMeasures(pInfo.totalMeasures);
    syncPageScrubber(pInfo);

    const accent = css("--accent") || "#7a1c32";
    const ink = css("--paper-ink") || "#1a1512";
    const { svg, layout } = CzEngrave.render($("#czSvgWrap"), score, {
      count: pInfo.count,
      startMeasure: pInfo.startMeasure,
      totalMeasures: pInfo.totalMeasures,
      sel: ui.sel, ink, accent, colorVoices: ui.colorVoices
    });
    lastSvg = svg; lastLayout = layout;

    const measureCap = capNow();
    layout.forEach((info, li) => {
      const mi = info.mi !== undefined ? info.mi : (pInfo.startMeasure + li);
      const st = info.stave;
      // Indicador editorial sutil de «Compás pendiente» (tiempos incompletos o excedidos respecto a la métrica)
      const vNotes = readNotesOf(mi, ui.voice);
      if (vNotes.length) {
        const usedTicks = vNotes.reduce((s, n) => s + M.noteTicks(n), 0);
        if (usedTicks !== measureCap) {
          const isOver = usedTicks > measureCap;
          const barY = st.getYForLine(4) + 14;
          svg.appendChild(svgEl("line", {
            x1: st.getX() + 6,
            x2: st.getX() + st.getWidth() - 6,
            y1: barY,
            y2: barY,
            "stroke-width": isOver ? 2.2 : 1.6,
            "stroke-dasharray": isOver ? "none" : "4 3",
            "stroke-linecap": "round"
          }, {
            stroke: isOver ? "#b45309" : accent,
            opacity: isOver ? 0.65 : 0.38,
            "pointer-events": "none"
          }));
        }
      }
      const top = st.getYForLine(0) - 36, h = st.getYForLine(4) - st.getYForLine(0) + 72;
      svg.appendChild(svgEl("rect", { x: st.getX(), y: top, width: st.getWidth(), height: h, fill: "transparent", "data-m": mi }, { cursor: ui.tool === "notes" ? "crosshair" : "default" }));
      // Cuadro dinámico en barra de compás derecha (tocar abre menú de barras; arrastrar ajusta ancho del compás)
      const bx = st.getX() + st.getWidth() - 7;
      svg.appendChild(svgEl("rect", {
        class: "cz-bar-hit",
        x: bx, y: st.getYForLine(0) - 5, width: 14, height: st.getYForLine(4) - st.getYForLine(0) + 10, rx: 4,
        "data-bar-m": mi
      }, { cursor: "pointer" }));
      if (info.over > 0) {
        const t = svgEl("text", { x: st.getX() + 6, y: st.getYForLine(4) + 32, "font-size": 11, "font-weight": 600 }, { fill: "var(--accent)" });
        t.textContent = "⚠ excede el compás";
        svg.appendChild(t);
      }
    });

    layout.forEach(info => {
      info.notes.forEach(n => {
        const isSel = ui.sel === n.id;
        const lowConf = !isSel && typeof n.confidence === "number" && n.confidence < 0.85;
        svg.appendChild(svgEl("rect", {
          x: n.x - 12, y: n.y - 12, width: 26, height: 24, rx: 6, "data-id": n.id
        }, {
          fill: isSel ? "color-mix(in srgb, var(--accent) 18%, transparent)" : (lowConf ? "rgba(217, 119, 6, 0.16)" : "transparent"),
          stroke: lowConf ? "rgba(217, 119, 6, 0.55)" : "none",
          "stroke-dasharray": lowConf ? "2.5 2" : "none",
          cursor: isSel ? "ns-resize" : "pointer"
        }));
      });
    });

    const ghostLayer = svgEl("g", { class: "cz-ghost-layer" });
    svg.appendChild(ghostLayer);

    const caretInfo = layout.find(x => x.mi === ui.caret.m);
    if (!ui.sel && ui.tool === "notes" && caretInfo) {
      const info = caretInfo, st = info.stave;
      const xs = info.voiceXs[ui.voice] || [];
      let cx;
      if (!xs.length) cx = st.getNoteStartX() + 8;
      else if (ui.caret.i < xs.length) cx = xs[ui.caret.i] - 12;
      else cx = Math.min(xs[xs.length - 1] + 26, st.getX() + st.getWidth() - 6);
      const caretColor = (ui.colorVoices && VOICE_META[ui.voice].color) || accent;
      svg.appendChild(svgEl("line", {
        class: "cz-ed-caret", x1: cx, x2: cx, y1: st.getYForLine(0) - 10, y2: st.getYForLine(4) + 10,
        "stroke-width": 2.5, "stroke-linecap": "round"
      }, { stroke: caretColor }));
      if (ui.voice > 0) {
        const lbl = svgEl("text", { x: cx - 7, y: st.getYForLine(0) - 14, "font-size": 10, "font-weight": 700 }, { fill: caretColor });
        lbl.textContent = VOICE_META[ui.voice].short;
        svg.appendChild(lbl);
      }
    }

    // ---- Pointer Events: Nota fantasma, estampado directo, arrastre vertical de tono (Mejora #9) ----
    let touchDown = null;
    let dragNote = null;

    svg.addEventListener("pointermove", e => {
      if (dragNote) {
        const pt = svgPoint(svg, e);
        const hit = hitTestStaff(dragNote.x, pt.y);
        if (hit && hit.key !== dragNote.lastKey) {
          dragNote.lastKey = hit.key;
          renderGhost(ghostLayer, { ...hit, snapX: dragNote.x });
          previewTone(M.keyToMidi(hit.key));
        }
        return;
      }
      if (ui.tool !== "notes") return;
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      if (e.target && e.target.dataset && (e.target.dataset.id || e.target.dataset.barM !== undefined) && !ui.chordMode) { ghostLayer.innerHTML = ""; return; }
      const pt = svgPoint(svg, e);
      renderGhost(ghostLayer, hitTestStaff(pt.x, pt.y));
    });

    svg.addEventListener("pointerleave", () => { if (!dragNote) ghostLayer.innerHTML = ""; });
    svg.addEventListener("pointercancel", () => { ghostLayer.innerHTML = ""; touchDown = null; dragNote = null; });

    svg.addEventListener("pointerdown", e => {
      const targetId = e.target && e.target.dataset ? e.target.dataset.id : null;
      const targetBarM = e.target && e.target.dataset ? e.target.dataset.barM : undefined;
      const targetM = e.target && e.target.dataset ? e.target.dataset.m : undefined;

      // Toque directo sobre una barra de compás → popover in-place (Fase B)
      if (targetBarM !== undefined && !targetId) {
        e._keepMiniPop = true;
        e.preventDefault();
        ui.barTarget = +targetBarM;
        openMiniPop("barline", e.target);
        return;
      }

      // Arrastre vertical directo sobre el cuerpo de cualquier nota (sin obligar a pre-seleccionarla)
      if (targetId && !ui.chordMode) {
        const loc = findNote(targetId);
        if (loc && !loc.note.rest) {
          const pt = svgPoint(svg, e);
          dragNote = { id: targetId, x: pt.x, startY: e.clientY, lastKey: loc.note.keys[0] };
          e.preventDefault();
          try { svg.setPointerCapture(e.pointerId); } catch (_) {}
          return;
        }
      }

      if (e.pointerType === "pen") {
        if (!ui.penDetected) { ui.penDetected = true; syncFolioHeader(); }
        e.preventDefault();
        if (targetId && !ui.chordMode) return select(targetId);
        // Stylus Prioridad #1: dibuja tinta fluida directamente sin obligar a cambiar de modo
        if (ui.tool !== "select" && startPenInk) {
          ghostLayer.innerHTML = "";
          return startPenInk(e);
        }
        if (targetM !== undefined) {
          const m = +targetM; ensureMeasures(m + 1);
          ui.sel = null; ui.caret = { m, i: readNotesOf(m, ui.voice).length }; return render();
        }
        return;
      }

      if (e.pointerType === "mouse") {
        if (e.button !== 0) return;
        if (targetId && !ui.chordMode) return select(targetId);
        if (ui.tool === "notes") {
          const pt = svgPoint(svg, e);
          const hit = hitTestStaff(pt.x, pt.y);
          if (hit) return stampAtStaff(hit, "keyboard");
        }
        if (targetM !== undefined) {
          const m = +targetM; ensureMeasures(m + 1);
          ui.sel = null; ui.caret = { m, i: readNotesOf(m, ui.voice).length }; return render();
        }
        return;
      }

      if (e.pointerType === "touch") {
        touchDown = { x: e.clientX, y: e.clientY, t: Date.now(), targetId, targetM };
      }
    });

    svg.addEventListener("pointerup", e => {
      if (dragNote) {
        const dn = dragNote; dragNote = null; ghostLayer.innerHTML = "";
        if (Math.abs(e.clientY - dn.startY) > 6 && dn.lastKey) {
          const loc = findNote(dn.id);
          if (loc && !loc.note.rest && loc.note.keys[0] !== dn.lastKey) {
            pushHistory();
            loc.note.keys = [dn.lastKey];
            loc.note.accidental = M.accidentalOf(dn.lastKey);
            previewTone(M.keyToMidi(dn.lastKey));
            return render();
          }
        } else {
          return select(dn.id);
        }
        return;
      }

      if (e.pointerType !== "touch" || !touchDown) return;
      const dist = Math.hypot(e.clientX - touchDown.x, e.clientY - touchDown.y);
      const dt = Date.now() - touchDown.t, info = touchDown;
      touchDown = null;
      if (dist > 8 || dt > 340) return;
      if (info.targetId && !ui.chordMode) return select(info.targetId);
      if (ui.touchWrite && ui.tool === "notes") {
        const pt = svgPoint(svg, e);
        const hit = hitTestStaff(pt.x, pt.y);
        if (hit) return stampAtStaff(hit, "keyboard");
      }
      if (info.targetM !== undefined) {
        const m = +info.targetM; ensureMeasures(m + 1);
        ui.sel = null; ui.caret = { m, i: readNotesOf(m, ui.voice).length }; render();
      }
    });

    syncInkCanvas();
  }

  function render() {
    syncFolioHeader();
    syncSettings();
    renderScore();
    renderRailAndDrawer();
    renderEntryBar();
    renderContextPopover();
    updateJson();
    scheduleAutoSave();
  }

  // ======================================================================
  // Barra de Entrada: arrastre libre con doble clic/doble toque para restaurar posición y forma original
  // ======================================================================
  function bindEntryBarGestures() {
    const eb = $("#czEntryBar"), grip = $("#czEbGrip");
    if (!eb || !grip) return;

    function clampEB() {
      if (eb.classList.contains("free-pos")) {
        const rr = eb.getBoundingClientRect();
        eb.style.left = Math.min(Math.max(8, rr.left), Math.max(8, window.innerWidth - rr.width - 8)) + "px";
        eb.style.top = Math.min(Math.max(58, rr.top), Math.max(58, window.innerHeight - rr.height - 8)) + "px";
      }
    }

    let drag = null;
    let lastTapAt = 0;

    on(grip, "dblclick", e => {
      e.preventDefault();
      e.stopPropagation();
      drag = null;
      dispatch("ebResetOrigin");
    });

    on(grip, "pointerdown", e => {
      e.preventDefault();
      e.stopPropagation();
      const r = eb.getBoundingClientRect();
      drag = {
        startX: e.clientX, startY: e.clientY,
        origLeft: r.left, origTop: r.top,
        dx: e.clientX - r.left, dy: e.clientY - r.top,
        w: r.width, h: r.height,
        moved: false
      };
      try { grip.setPointerCapture(e.pointerId); } catch (_) {}
    });

    on(grip, "pointermove", e => {
      if (!drag) return;
      if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 4) {
        drag.moved = true;
        eb.classList.add("free-pos");
        eb.style.left = drag.origLeft + "px";
        eb.style.top = drag.origTop + "px";
        eb.style.bottom = "auto";
      }
      if (!drag.moved) return;
      const rr = eb.getBoundingClientRect();
      const w = rr.width || drag.w, h = rr.height || drag.h;
      eb.style.left = Math.min(Math.max(8, e.clientX - drag.dx), Math.max(8, window.innerWidth - w - 8)) + "px";
      eb.style.top = Math.min(Math.max(58, e.clientY - drag.dy), Math.max(58, window.innerHeight - h - 8)) + "px";
    });

    const endDrag = e => {
      if (!drag) return;
      const wasMoved = drag.moved;
      drag = null;
      if (!wasMoved && e && e.type === "pointerup") {
        const now = Date.now();
        if (now - lastTapAt <= 360) {
          lastTapAt = 0;
          dispatch("ebResetOrigin");
        } else {
          lastTapAt = now;
        }
      }
    };
    on(grip, "pointerup", endDrag);
    on(grip, "pointercancel", () => { drag = null; });
    on(window, "resize", clampEB);
  }

  // ======================================================================
  // Eventos generales
  // ======================================================================
  function bindEvents() {
    on(root, "click", e => {
      if (e.target.classList.contains("cz-ed-backdrop")) return closeModal();

      const tab = e.target.closest("[data-tab]");
      if (tab) {
        const modal = tab.closest(".cz-ed-modal");
        modal.querySelectorAll("[data-tab]").forEach(t => t.classList.toggle("active", t === tab));
        modal.querySelectorAll("[data-pane]").forEach(p => p.classList.toggle("active", p.dataset.pane === tab.dataset.tab));
        return;
      }
      const libf = e.target.closest("[data-libf]");
      if (libf) {
        ui.libFilter = libf.dataset.libf;
        $$("[data-libf]").forEach(t => t.classList.toggle("active", t === libf));
        renderLibraryGrid();
        return;
      }
      const sAct = e.target.closest("[data-search-act]");
      if (sAct) {
        const act = sAct.dataset.searchAct;
        closeModal();
        return dispatch(act, sAct);
      }
      const b = e.target.closest("[data-act]");
      if (b && !b.disabled) {
        if (b.dataset.act === "play" && b._longPressFired) { b._longPressFired = false; return; }
        dispatch(b.dataset.act, b);
      }
    });

    // Toque largo (450 ms) o clic derecho en Play → mini-panel de Tempo %, Metrónomo y Voces
    const playBtn = $("[data-act='play']");
    if (playBtn) {
      let lpTimer = null;
      on(playBtn, "pointerdown", () => {
        playBtn._longPressFired = false;
        lpTimer = setTimeout(() => {
          playBtn._longPressFired = true;
          openMiniPop("playback", playBtn);
        }, 450);
      });
      const clearLp = () => { clearTimeout(lpTimer); lpTimer = null; };
      on(playBtn, "pointerup", clearLp);
      on(playBtn, "pointercancel", clearLp);
      on(playBtn, "pointerleave", clearLp);
      on(playBtn, "contextmenu", e => { e.preventDefault(); openMiniPop("playback", playBtn); });
    }

    // Bloquear pinch-zoom del navegador en toda la vista (protege menús, HUD y botones al 100%)
    on(document, "gesturestart", e => { if (visible()) e.preventDefault(); }, { passive: false });
    on(document, "gesturechange", e => { if (visible()) e.preventDefault(); }, { passive: false });
    on(document, "touchmove", e => {
      if (visible() && e.touches.length >= 2) e.preventDefault();
    }, { passive: false });

    // Motor de zoom táctil focal a 2 dedos (arquitectura idéntica al Modo Estudio + bloqueo de par + rechazo de palma con stylus)
    const canvasEl = $(".full-bleed-canvas");
    if (canvasEl) {
      const activeTouches = new Map();
      const touchOrigins = new Map();
      let pinchIds = null;      // Par bloqueado [idA, idB]
      let lastDist = 0;
      let lastMid = null;
      let singleLast = null;
      let maxTouchCount = 0;
      let touchStartT = 0;
      let movedGesture = false;

      // Rechazo de palma SOLO cuando el stylus está activo o acaba de levantar la punta (< 450 ms);
      // jamás bloquea pulgares/dedos reales cuando el usuario hace pinch-to-zoom sin el lápiz.
      function isPenBlockingTouch() {
        return sharedActivePenId !== null || (Date.now() - lastPenActivityAt) < 450;
      }

      cancelTouchZoom = () => {
        activeTouches.clear();
        touchOrigins.clear();
        pinchIds = null;
        lastDist = 0;
        lastMid = null;
        singleLast = null;
        maxTouchCount = 0;
        movedGesture = false;
        isMultiTouchPinching = false;
      };

      function syncPinchPair() {
        const entries = Array.from(activeTouches.entries());
        if (entries.length < 2) {
          pinchIds = null;
          lastDist = 0;
          lastMid = null;
          return false;
        }
        if (!pinchIds || !activeTouches.has(pinchIds[0]) || !activeTouches.has(pinchIds[1])) {
          pinchIds = [entries[0][0], entries[1][0]];
          const p0 = entries[0][1], p1 = entries[1][1];
          lastDist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
          lastMid = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };
        }
        return true;
      }

      on(canvasEl, "pointerdown", e => {
        if (e.pointerType === "pen") {
          lastPenActivityAt = Date.now();
          cancelTouchZoom();
          return;
        }
        if (e.pointerType !== "touch") return;
        if (isPenBlockingTouch()) {
          cancelTouchZoom();
          return;
        }
        activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        touchOrigins.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (activeTouches.size === 1) {
          touchStartT = Date.now();
          maxTouchCount = 1;
          movedGesture = false;
          isMultiTouchPinching = false;
          pinchIds = null;
          lastDist = 0;
          lastMid = null;
          singleLast = { x: e.clientX, y: e.clientY, id: e.pointerId };
        } else if (activeTouches.size >= 2) {
          maxTouchCount = Math.max(maxTouchCount, activeTouches.size);
          isMultiTouchPinching = true;
          singleLast = null;
          cancelSingleCanvasGesture();
          syncPinchPair();
        }
      }, { capture: true });

      on(canvasEl, "pointermove", e => {
        if (e.pointerType === "pen") {
          lastPenActivityAt = Date.now();
          if (activeTouches.size) cancelTouchZoom();
          return;
        }
        if (e.pointerType !== "touch" || !activeTouches.has(e.pointerId)) return;
        if (isPenBlockingTouch()) {
          cancelTouchZoom();
          return;
        }
        activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const orig = touchOrigins.get(e.pointerId);
        if (orig && Math.hypot(e.clientX - orig.x, e.clientY - orig.y) > 14) movedGesture = true;

        if (activeTouches.size >= 2) {
          e.preventDefault();
          isMultiTouchPinching = true;
          cancelSingleCanvasGesture();
          if (!syncPinchPair()) return;
          const p0 = activeTouches.get(pinchIds[0]);
          const p1 = activeTouches.get(pinchIds[1]);
          const dist = Math.hypot(p1.x - p0.x, p1.y - p0.y);
          const mid = { x: (p0.x + p1.x) * 0.5, y: (p0.y + p1.y) * 0.5 };

          if (lastDist > 12 && lastMid && dist > 12) {
            if (Math.abs(dist - lastDist) > 1.2) movedGesture = true;
            const wrap = $("#czZoomWrap") || canvasEl;
            const r = wrap.getBoundingClientRect();
            const rawFactor = dist / lastDist;
            const factor = Math.max(0.84, Math.min(1.20, rawFactor));
            const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, ui.zoom * factor));
            const scaleRatio = nextScale / ui.zoom;

            const anchorX = mid.x - r.left;
            const anchorY = mid.y - r.top;
            ui.panX = anchorX - (anchorX - ui.panX) * scaleRatio + (mid.x - lastMid.x);
            ui.panY = anchorY - (anchorY - ui.panY) * scaleRatio + (mid.y - lastMid.y);
            ui.zoom = nextScale;
            clampFolioPan();
            applyFolioTransform();
          }
          lastDist = dist;
          lastMid = mid;
          return;
        }

        // 1 dedo: paneo suave cuando hay zoom activo
        if (activeTouches.size === 1 && singleLast && singleLast.id === e.pointerId) {
          const dx = e.clientX - singleLast.x;
          const dy = e.clientY - singleLast.y;
          const onSelNote = e.target && e.target.dataset && e.target.dataset.id === ui.sel;
          if (!onSelNote && movedGesture && ui.zoom > 1.005) {
            e.preventDefault();
            ui.panX += dx;
            ui.panY += dy;
            clampFolioPan();
            applyFolioTransform();
          }
          singleLast.x = e.clientX;
          singleLast.y = e.clientY;
        }
      }, { capture: true });

      const endTouch = e => {
        if (e.pointerType !== "touch" || !activeTouches.has(e.pointerId)) return;
        activeTouches.delete(e.pointerId);
        touchOrigins.delete(e.pointerId);
        if (activeTouches.size < 2) {
          pinchIds = null;
          lastDist = 0;
          lastMid = null;
          if (activeTouches.size === 1) {
            const rem = Array.from(activeTouches.entries())[0];
            singleLast = { x: rem[1].x, y: rem[1].y, id: rem[0] };
          }
        }
        if (activeTouches.size === 0) {
          const dt = Date.now() - touchStartT;
          const cnt = maxTouchCount, moved = movedGesture;
          singleLast = null; maxTouchCount = 0; movedGesture = false;
          isMultiTouchPinching = false;
          if (!moved && dt <= 420 && !isPenBlockingTouch()) {
            if (cnt === 2) { undo(); toast("Deshacer (2 dedos)"); }
            else if (cnt === 3) { redo(); toast("Rehacer (3 dedos)"); }
          }
        }
      };
      // Escuchar liberación en window para jamás dejar dedos fantasma si un dedo sale del contenedor
      on(window, "pointerup", endTouch, { capture: true });
      on(window, "pointercancel", endTouch, { capture: true });

      on(canvasEl, "wheel", e => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        const wrap = $("#czZoomWrap") || canvasEl;
        const r = wrap.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        const nextScale = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, ui.zoom * factor));
        const scaleRatio = nextScale / ui.zoom;
        const anchorX = e.clientX - r.left;
        const anchorY = e.clientY - r.top;
        ui.panX = anchorX - (anchorX - ui.panX) * scaleRatio;
        ui.panY = anchorY - (anchorY - ui.panY) * scaleRatio;
        ui.zoom = nextScale;
        clampFolioPan();
        applyFolioTransform();
      }, { passive: false });
    }

    on(document, "pointerdown", e => {
      if (ui.drawer && !e.target.closest("#czDrawer") && !e.target.closest("#czTopDock")) {
        ui.drawer = null; renderRailAndDrawer();
      }
      if (ui.miniPop && !e._keepMiniPop && !e.target.closest("#czMiniPop") && !e.target.closest("[data-act^='mini:']") && !e.target.closest("[data-bar-m]")) {
        closeMiniPop();
      }
      if (ui.expMenuOpen && !e.target.closest(".cz-exp-wrap")) {
        ui.expMenuOpen = false; $("#czExpMenu")?.classList.add("hidden");
      }
    });

    on(root, "change", e => {
      if (e.target.id === "czImportFile") { handleImportJsonFile(e.target.files[0]); return; }
      if (e.target.id === "czTrainImportFile") {
        const f = e.target.files[0];
        if (f && typeof CzRecognizer !== "undefined") {
          f.text().then(txt => CzRecognizer.importLibraryJSON(txt)).then(n => {
            toast(`Biblioteca importada (${n} signos registrados)`);
            renderTrainUI();
          }).catch(() => toast("No se pudo importar la biblioteca JSON."));
        }
        return;
      }
      if (e.target.id === "czTrainCat") {
        ui.trainCat = e.target.value;
        const cat = CzRecognizer.CATALOG[ui.trainCat];
        ui.trainSub = cat && cat.subs[0] ? cat.subs[0].id : "u-1";
        trainStrokes = []; trainSamplesBuf = [];
        renderTrainUI();
        return;
      }
      if (e.target.id === "czTrainSub") {
        ui.trainSub = e.target.value;
        trainStrokes = []; trainSamplesBuf = [];
        renderTrainUI();
        return;
      }
      if (e.target.id === "czLibSort") { ui.libSort = e.target.value; renderLibraryGrid(); return; }
      const el = e.target.closest("[data-set]");
      if (!el) return;
      // Mejora #7: en modo "Nueva partitura", NO alterar la obra actual al cambiar campos
      if (ui.modal === "new" && ui.modalMode === "new") return;
      pushHistory();
      applySetting(el.dataset.set, el.type === "checkbox" ? el.checked : el.value);
      render();
    });

    on(root, "input", e => {
      if (e.target.id === "czLibSearch") { ui.libQuery = e.target.value; renderLibraryGrid(); }
      if (e.target.id === "czSearchInput") { ui.searchQuery = e.target.value; renderSearchResults(); }
      if (e.target.id === "czPageRange") { goToPage(Math.max(0, (+e.target.value || 1) - 1)); }
    });
    const searchInp = $("#czSearchInput");
    if (searchInp) {
      on(searchInp, "keydown", e => {
        if (e.key === "Enter") {
          e.preventDefault();
          const top = $("#czSearchList .cz-search-item");
          if (top) { const act = top.dataset.searchAct; closeModal(); dispatch(act, top); }
        } else if (e.key === "Escape") {
          e.preventDefault(); closeModal();
        }
      });
    }

    const title = $("#czTitle");
    on(title, "keydown", e => { if (e.key === "Enter") { e.preventDefault(); title.blur(); } e.stopPropagation(); });
    on(title, "blur", () => {
      const v = title.textContent.trim() || "Sin título";
      if (v !== score.metadata.title) { pushHistory(); score.metadata.title = v; }
      render();
    });

    on($(".full-bleed-canvas"), "scroll", () => { if (ui.sel) renderContextPopover(); }, { passive: true });

    on(document, "keydown", e => {
      if (!visible()) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable) return;
      const k = e.key;
      if (k === "Escape") {
        if (ui.modal) return closeModal();
        if (ui.miniPop) return closeMiniPop();
        if (ui.drawer) { ui.drawer = null; return renderRailAndDrawer(); }
        return dispatch("deselect");
      }
      if (ui.modal) return;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "k") { e.preventDefault(); return toggleModal("search"); }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "y") { e.preventDefault(); return redo(); }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k.toLowerCase() === "j") { e.preventDefault(); return toggleModal("json"); }
      if (e.altKey && !e.ctrlKey && !e.metaKey && ["1", "2", "3", "4"].includes(k)) {
        e.preventDefault(); return dispatch("voice:" + (+k - 1));
      }
      if (e.altKey && !e.ctrlKey && !e.metaKey && k.toLowerCase() === "e") {
        e.preventDefault(); return dispatch("enharmonic");
      }
      if ((e.ctrlKey || e.metaKey) && (k === "ArrowUp" || k === "ArrowDown")) {
        e.preventDefault(); return dispatch(k === "ArrowUp" ? "oct:1" : "oct:-1");
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (k === " ") { e.preventDefault(); return dispatch("play"); }
      if (k.toLowerCase() === "x") { e.preventDefault(); return dispatch("flipStem"); }

      const preset = SHORTCUT_PRESETS[score.settings.shortcutPreset || "sibelius"];
      if (preset.durs[k]) return dispatch("dur:" + preset.durs[k]);
      if (k.toLowerCase() === preset.rest.toLowerCase()) return dispatch("rest");
      if (k.toLowerCase() === "r") { e.preventDefault(); return dispatch("dupNote"); }
      if (k === preset.tie || k.toLowerCase() === preset.tie.toLowerCase()) { e.preventDefault(); return dispatch("tie"); }
      if (k === preset.dot) return dispatch("dot");

      if (k.length === 1 && "abcdefg".includes(k.toLowerCase())) return dispatch("pitch:" + k.toLowerCase());
      switch (k) {
        case "+": case "=": return dispatch("acc:#");
        case "-": return dispatch("acc:b");
        case "n": case "N": return dispatch("acc:n");
        case "ArrowUp": e.preventDefault(); return dispatch(e.shiftKey ? "oct:1" : "step:1");
        case "ArrowDown": e.preventDefault(); return dispatch(e.shiftKey ? "oct:-1" : "step:-1");
        case "ArrowLeft": e.preventDefault(); return dispatch("left");
        case "ArrowRight": e.preventDefault(); return dispatch("right");
        case "Delete": case "Backspace": e.preventDefault(); return dispatch("delete");
      }
    });

    if ($("#czEbGrip")) bindEntryBarGestures();
    bindInkCanvas();

    let rt;
    on(window, "resize", () => { clearTimeout(rt); rt = setTimeout(() => visible() && render(), 150); });
    const getPaletteKey = () => Array.from(document.body.classList).filter(c => c.startsWith("palette-")).sort().join("|");
    let lastPaletteKey = getPaletteKey();
    const mo = new MutationObserver(() => {
      const nextKey = getPaletteKey();
      if (nextKey !== lastPaletteKey) {
        lastPaletteKey = nextKey;
        if (visible()) render();
      }
    });
    mo.observe(document.body, { attributes: true, attributeFilter: ["class"] });
    cleanups.push(() => mo.disconnect());
    const vo = new MutationObserver(() => { if (visible()) render(); });
    vo.observe(root, { attributes: true, attributeFilter: ["class"] });
    cleanups.push(() => vo.disconnect());
  }

  // ======================================================================
  // API pública
  // ======================================================================
  function mount(rootEl) {
    if (root) unmount();
    root = rootEl;
    score = M.createEmptyScore();
    currentDocId = "doc-current";
    currentDocMeta = { category: "created", createdAt: Date.now() };
    sharedActivePenId = null;
    lastPenActivityAt = 0;
    ui.tool = "ink"; ui.ebLayout = "col1"; ui.drawer = null; ui.sel = null; ui.voice = 0; ui.caret = { m: 0, i: 0 };
    ui.modal = null; ui.playing = false; ui.dots = 0; ui.tuplet = null; ui.chordMode = false;
    ui.brush = null; ui.miniPop = null; ui.pitchStrip = false; ui.page = 0; ui.zoom = 1; ui.panX = 0; ui.panY = 0;
    trainPadBound = false;
    undoStack.length = 0; redoStack.length = 0;
    buildDOM();
    bindEvents();
    syncWritingFocus();
    render();
    if (typeof CzRecognizer !== "undefined") CzRecognizer.init().catch(() => {});
    if (typeof CzStorage !== "undefined") {
      CzStorage.init().then(({ records, active }) => {
        savedRecords = records;
        if (active && active.score) {
          score = M.migrateLegacy(JSON.parse(JSON.stringify(active.score)));
          currentDocId = active.id;
          currentDocMeta = { category: active.category || "modified", createdAt: active.createdAt || Date.now() };
          let firstEmpty = 0;
          score.staves[0].measures.forEach((m, idx) => { if (M.measureHasAnyNotes(m)) firstEmpty = idx + 1; });
          ui.caret = { m: Math.min(firstEmpty, score.staves[0].measures.length - 1), i: 0 };
          saveState = "Guardado offline";
          render();
        }
      }).catch(() => {});
    }
  }
  function unmount() {
    stopPlay();
    document.body.classList.remove("writing-focus", "cz-inking", "cz-pen-hover");
    cleanups.splice(0).forEach(fn => fn());
    if (root) root.innerHTML = "";
    root = null;
  }

  return { mount, unmount, getScore: () => score, dispatch, ui };
})();
