/* ==========================================================================
   Cadenza Staff Editor — MÓDULO DEL EDITOR
   Uso:  CzEditor.mount(document.getElementById("mode-editor"));
   - Barra superior minimalista de 3 iconos: +, Biblioteca del Editor, Play.
   - Modales grandes centrados con fondo desenfocado (Configuración / Biblioteca).
   - Hoja proporción tamaño Carta (8.5 × 11) estilo PDF en Modo Estudio.
   - Keypad flotante de cristal templado (25% transparencia), redimensionable
     desde las 4 esquinas con reescalado proporcional y Deshacer/Rehacer integrados.
   - Polifonía de hasta 4 voces (V1–V4, Alt+1..4) y reproducción polifónica.
   ========================================================================== */
const CzEditor = (() => {
  const M = CzModel;
  const { STEPS, DUR_NAME, ACC_SYM, REST_KEY, CLEF_REF, INSTRUMENTS, KEY_FIFTHS, VOICE_META } = M;

  const ICO = {
    plus: '<svg viewBox="0 0 24 24" class="v-ico"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    // Icono de biblioteca del editor (estantería vertical con volumen inclinado, distinto al dock principal)
    library: '<svg viewBox="0 0 24 24" class="v-ico"><path d="M4 19.5V5a1.5 1.5 0 0 1 1.5-1.5H8A1.5 1.5 0 0 1 9.5 5v14.5"/><path d="M9.5 19.5V6.5A1.5 1.5 0 0 1 11 5h2a1.5 1.5 0 0 1 1.5 1.5v13"/><path d="M14.8 19.5 13.6 7.4a1.4 1.4 0 0 1 1.25-1.54l1.9-.2a1.4 1.4 0 0 1 1.54 1.25l1.2 12.6"/><line x1="3" y1="19.5" x2="21" y2="19.5"/></svg>',
    play: '<svg viewBox="0 0 24 24" class="v-ico"><polygon points="7 4 20 12 7 20 7 4" fill="currentColor" stroke="none"/></svg>',
    stop: '<svg viewBox="0 0 24 24" class="v-ico"><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none"/></svg>',
    undo: '<svg viewBox="0 0 24 24" class="v-ico"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>',
    redo: '<svg viewBox="0 0 24 24" class="v-ico"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13"/></svg>',
    wedge: '<svg viewBox="0 0 24 24" class="v-ico"><polyline points="6 9 12 15 18 9"/></svg>',
    search: '<svg viewBox="0 0 24 24" class="v-ico"><circle cx="11" cy="11" r="7.5"/><path d="m20 20-3.8-3.8"/></svg>'
  };

  let root = null;
  let score = null;
  let currentDocId = "doc-current";
  const ui = {
    dur: "q", dot: false, accArm: null,
    voice: 0, caret: { m: 0, i: 0 }, sel: null,
    colorVoices: true, playing: false, modal: null,
    libFilter: "all", libQuery: "", libSort: "modified"
  };
  const undoStack = [], redoStack = [];
  const cleanups = [];

  // Catálogo local de borradores del editor (estructura base lista para IndexedDB)
  const editorLibrary = [
    { id: "doc-bach", category: "modified", updatedAt: "Hoy · 19:45", make: () => M.exampleScore() },
    { id: "doc-study", category: "draft", updatedAt: "Ayer · 18:10", make: () => {
      const s = M.createEmptyScore();
      s.metadata.title = "Estudio en Do mayor";
      s.metadata.composer = "Borrador personal";
      s.metadata.timeSignature = "4/4";
      return s;
    }}
  ];

  const $ = sel => root.querySelector(sel);
  const $$ = sel => Array.from(root.querySelectorAll(sel));
  const css = name => getComputedStyle(document.body).getPropertyValue(name).trim();
  function on(target, type, fn, opts) { target.addEventListener(type, fn, opts); cleanups.push(() => target.removeEventListener(type, fn, opts)); }

  // ======================================================================
  // Acceso al modelo (polifónico)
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
  function displayCount() {
    const mps = score.settings.measuresPerSystem;
    let last = -1;
    measures().forEach((m, i) => { if (M.measureHasAnyNotes(m)) last = i; });
    last = Math.max(last, ui.caret.m);
    return Math.max(score.settings.systems * mps, Math.ceil((last + 1) / mps) * mps);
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
      const voices = ms[m].voices;
      for (let vi = 0; vi < voices.length; vi++) {
        const notes = voices[vi].notes;
        for (let i = 0; i < notes.length; i++) {
          if (notes[i].id === id) return { m, vi, i, note: notes[i] };
        }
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

  // ======================================================================
  // Avisos
  // ======================================================================
  let toastTimer;
  function toast(msg) {
    const t = $(".cz-ed-toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
  }

  // ======================================================================
  // Edición (con soporte de voces V1–V4)
  // ======================================================================
  function referenceDiatonic() {
    const loc = selectedLoc();
    if (loc && !loc.note.rest) return M.diatonic(loc.note.keys[0]);
    const vi = ui.voice;
    const flat = flatVoiceNotes(vi);
    let before = 0;
    for (let m = 0; m < ui.caret.m; m++) before += readNotesOf(m, vi).length;
    before += ui.caret.i;
    for (let k = Math.min(before, flat.length) - 1; k >= 0; k--) {
      if (!flat[k].note.rest) return M.diatonic(flat[k].note.keys[0]);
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

  function newNote(opts) {
    const n = {
      id: M.genId(), keys: [REST_KEY[staff().clef]], duration: ui.dur, dots: ui.dot ? 1 : 0, rest: !!opts.rest,
      accidental: null, provenance: { source: "keyboard", confidence: 1.0 }
    };
    if (!opts.rest) { n.keys = [opts.key]; n.accidental = M.accidentalOf(opts.key); }
    return n;
  }
  const fits = (m, vi = ui.voice) => M.measureTicks(measures()[m], vi) <= capNow() + 1e-9;

  function insertAtCaret(note) {
    const { m, i } = ui.caret;
    const vi = ui.voice;
    ensureMeasures(m + 1);
    const cap = capNow();
    const used = M.measureTicks(measures()[m], vi);
    if (used + M.noteTicks(note) > cap + 1e-9) {
      toast(`No cabe en ${VOICE_META[vi].label} del compás ${m + 1}: quedan ${Math.max(0, cap - used) / 16} tiempos de negra.`);
      return false;
    }
    pushHistory();
    notesOf(m, vi).splice(i, 0, note);
    ui.caret.i = i + 1;
    if (used + M.noteTicks(note) >= cap - 1e-9) { ensureMeasures(m + 2); ui.caret = { m: m + 1, i: 0 }; }
    ui.accArm = null;
    return true;
  }

  function stampPitch(step) {
    const loc = selectedLoc();
    let acc = defaultAccFor(step);
    if (ui.accArm === "#") acc = 1; else if (ui.accArm === "b") acc = -1; else if (ui.accArm === "n") acc = 0;
    const key = M.makeKey(step, acc, nearestOctave(step, referenceDiatonic()));
    if (loc) {
      pushHistory();
      loc.note.rest = false; loc.note.keys = [key]; loc.note.accidental = M.accidentalOf(key);
      loc.note.provenance = { source: "keyboard", confidence: 1.0 };
      ui.accArm = null;
    } else if (!insertAtCaret(newNote({ key }))) return;
    previewTone(M.keyToMidi(key));
    render();
  }

  function actVoice(vi) {
    if (vi < 0 || vi >= M.MAX_VOICES) return;
    const loc = selectedLoc();
    if (loc) {
      if (loc.vi === vi) { ui.voice = vi; return render(); }
      const cap = capNow();
      const targetUsed = M.measureTicks(measures()[loc.m], vi);
      if (targetUsed + M.noteTicks(loc.note) > cap + 1e-9) {
        toast(`No cabe en ${VOICE_META[vi].label} del compás ${loc.m + 1}.`);
        return;
      }
      pushHistory();
      const [moved] = notesOf(loc.m, loc.vi).splice(loc.i, 1);
      const dest = notesOf(loc.m, vi);
      dest.push(moved);
      ui.voice = vi;
      ui.sel = moved.id;
      ui.caret = { m: loc.m, i: dest.length };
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
      const old = loc.note.dots;
      loc.note.dots = old ? 0 : 1;
      const ok = fits(loc.m, loc.vi), nv = loc.note.dots;
      loc.note.dots = old;
      if (!ok) toast("El puntillo no cabe en el compás.");
      else { pushHistory(); loc.note.dots = nv; ui.dot = !!nv; }
    } else ui.dot = !ui.dot;
    render();
  }
  function actAccidental(a) {
    const loc = selectedLoc();
    if (loc && !loc.note.rest) {
      const p = M.parseKey(loc.note.keys[0]);
      let acc;
      if (a === "#") acc = p.acc === 1 ? defaultAccFor(p.step) : 1;
      else if (a === "b") acc = p.acc === -1 ? defaultAccFor(p.step) : -1;
      else acc = 0;
      pushHistory();
      loc.note.keys = [M.makeKey(p.step, acc, p.oct)];
      loc.note.accidental = M.accidentalOf(loc.note.keys[0]);
      previewTone(M.keyToMidi(loc.note.keys[0]));
    } else ui.accArm = ui.accArm === a ? null : a;
    render();
  }
  function actRest() {
    const loc = selectedLoc();
    if (loc) {
      pushHistory();
      if (loc.note.rest) {
        const ref = referenceDiatonic();
        const step = STEPS[((ref % 7) + 7) % 7];
        loc.note.rest = false; loc.note.keys = [M.makeKey(step, defaultAccFor(step), Math.floor(ref / 7))];
        loc.note.accidental = M.accidentalOf(loc.note.keys[0]);
      } else { loc.note.rest = true; loc.note.accidental = null; }
    } else if (!insertAtCaret(newNote({ rest: true }))) return;
    render();
  }
  function transposeSelected(fn) {
    const loc = selectedLoc();
    if (!loc || loc.note.rest) { toast("Selecciona una nota."); return; }
    pushHistory();
    loc.note.keys = [fn(loc.note.keys[0])];
    loc.note.accidental = M.accidentalOf(loc.note.keys[0]);
    previewTone(M.keyToMidi(loc.note.keys[0]));
    render();
  }
  function actStep(dir) {
    transposeSelected(k => {
      const dia = M.diatonic(k) + dir;
      const step = STEPS[((dia % 7) + 7) % 7];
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
      ui.voice = loc.vi;
      ui.caret = { m: loc.m, i: loc.i }; ui.sel = null;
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
    ui.sel = id;
    const loc = findNote(id);
    if (loc) {
      ui.voice = loc.vi;
      ui.caret = { m: loc.m, i: loc.i + 1 };
      ui.dur = loc.note.duration; ui.dot = !!loc.note.dots;
      if (!loc.note.rest) previewTone(M.keyToMidi(loc.note.keys[0]));
    }
    render();
  }
  function caretAfter(m, i, vi = ui.voice) {
    if (i >= readNotesOf(m, vi).length && M.measureTicks(measures()[m], vi) >= capNow() - 1e-9) {
      ensureMeasures(m + 2); ui.caret = { m: m + 1, i: 0 };
    } else ui.caret = { m, i };
  }
  function actLeft() {
    const loc = selectedLoc();
    const vi = loc ? loc.vi : ui.voice;
    const flat = flatVoiceNotes(vi);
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

  function createNewFromModal() {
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
    next.settings.previewSound = $("[data-set='previewSound']").checked;
    next.staves[0].clef = $("#cz-s-clef").value;
    ui.colorVoices = $("[data-set='colorVoices']").checked;
    score = next;
    currentDocId = "doc-" + Date.now().toString(36);
    ui.sel = null; ui.voice = 0; ui.caret = { m: 0, i: 0 };
    closeModal();
    toast("Nueva partitura creada");
    render();
  }

  function openLibraryDoc(id) {
    if (id === currentDocId) { closeModal(); return; }
    const item = editorLibrary.find(d => d.id === id);
    if (!item) return;
    pushHistory();
    score = item.make();
    currentDocId = item.id;
    ui.sel = null; ui.voice = 0;
    ui.caret = { m: id === "doc-bach" ? 3 : 0, i: 0 };
    closeModal();
    toast(`Abierta: ${score.metadata.title}`);
    render();
  }

  function dispatch(act) {
    const [name, arg] = act.split(":");
    switch (name) {
      case "dur": return actDuration(arg);
      case "acc": return actAccidental(arg);
      case "dot": return actDot();
      case "rest": return actRest();
      case "pitch": return stampPitch(arg);
      case "voice": return actVoice(+arg);
      case "step": return actStep(+arg);
      case "semi": return actSemi(+arg);
      case "oct": return actOct(+arg);
      case "measure": return actMeasure(+arg);
      case "left": return actLeft();
      case "right": return actRight();
      case "delete": return actDelete();
      case "deselect": ui.sel = null; return render();
      case "undo": return undo();
      case "redo": return redo();
      case "play": return togglePlay();
      case "modal": return toggleModal(arg);
      case "createNew": return createNewFromModal();
      case "openDoc": return openLibraryDoc(arg);
      case "example": return openLibraryDoc("doc-bach");
    }
  }

  // ======================================================================
  // Audio local polifónico (Web Audio API)
  // ======================================================================
  let audioCtx = null, playTimer = null;
  function getAudio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }
  function tone(midi, start, dur, gainPeak = 0.24) {
    const ac = getAudio();
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = "triangle"; o.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(gainPeak, start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(0.08, dur));
    o.connect(g).connect(ac.destination);
    o.start(start); o.stop(start + Math.max(0.08, dur) + 0.02);
  }
  function previewTone(midi) {
    if (score.settings.previewSound === false) return;
    try { tone(midi, getAudio().currentTime, 0.35, 0.26); } catch (e) { /* sin audio */ }
  }
  function togglePlay() {
    if (ui.playing) return stopPlay();
    const ms = measures();
    let lastIdx = -1;
    ms.forEach((m, idx) => { if (M.measureHasAnyNotes(m)) lastIdx = idx; });
    if (lastIdx < 0) { toast("No hay notas para reproducir."); return; }

    const secPerTick = 60 / (score.metadata.tempoBpm * score.settings.playbackSpeed / 100) / 16;
    const cap = capNow();
    const ac = getAudio();
    let measureT = ac.currentTime + 0.1;
    let maxEnd = measureT;

    for (let mi = 0; mi <= lastIdx; mi++) {
      const m = ms[mi];
      const activeCount = m.voices.filter(v => v.notes.length > 0).length || 1;
      const peak = Math.min(0.24, 0.34 / Math.sqrt(activeCount));
      let maxMeasureDur = 0;

      m.voices.forEach(v => {
        let vt = measureT;
        v.notes.forEach(note => {
          const d = M.noteTicks(note) * secPerTick;
          if (!note.rest) tone(M.keyToMidi(note.keys[0]), vt, d * 0.95, peak);
          vt += d;
        });
        if (vt > maxEnd) maxEnd = vt;
        if (vt - measureT > maxMeasureDur) maxMeasureDur = vt - measureT;
      });
      measureT += Math.max(cap * secPerTick, maxMeasureDur);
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
  // Interfaz: construcción
  // ======================================================================
  function opt(value, label, current) { return `<option value="${value}"${String(value) === String(current) ? " selected" : ""}>${label}</option>`; }
  function fieldSelect(key, label, options) {
    return `<div class="cz-ed-field"><label for="cz-s-${key}">${label}</label><select id="cz-s-${key}" data-set="${key}">${options}</select></div>`;
  }
  function fieldText(key, label, type = "text", extra = "") {
    return `<div class="cz-ed-field"><label for="cz-s-${key}">${label}</label><input id="cz-s-${key}" data-set="${key}" type="${type}" ${extra} /></div>`;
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
    return `
      <div class="cz-ed-modal" role="dialog" aria-modal="true" aria-label="Configuración y nueva partitura">
        <div class="cz-ed-modal-head">
          <div>
            <div class="cz-ed-modal-title">Nueva partitura y configuración</div>
            <div class="cz-ed-modal-sub">Ajusta la obra actual o crea una hoja limpia con estos parámetros</div>
          </div>
          <button class="btn-bare-x" data-act="modal:" aria-label="Cerrar">✕</button>
        </div>
        <div class="cz-ed-modal-body">
          <div class="glass-pill mode-segmented cz-ed-tabs" role="tablist">
            <button class="seg-btn active" data-tab="pieza" role="tab">Pieza</button>
            <button class="seg-btn" data-tab="pagina" role="tab">Página</button>
            <button class="seg-btn" data-tab="sonido" role="tab">Sonido</button>
            <button class="seg-btn" data-tab="texto" role="tab">Tipografía</button>
          </div>
          <div class="cz-ed-pane active" data-pane="pieza">
            <div class="cz-ed-row2">${fieldText("title", "Título")}${fieldText("composer", "Compositor")}</div>
            <div class="cz-ed-row2">${fieldSelect("instrument", "Instrumento", instOpts)}${fieldSelect("clef", "Clave", clefOpts)}</div>
            <div class="cz-ed-row3">${fieldSelect("timeSignature", "Compás", tsOpts)}${fieldSelect("key", "Armadura", keyOpts)}${fieldText("tempoBpm", "Tempo (♩ =)", "number", 'min="30" max="240" inputmode="numeric"')}</div>
          </div>
          <div class="cz-ed-pane" data-pane="pagina">
            <div class="cz-ed-row2">${fieldSelect("mps", "Compases por sistema", mpsOpts)}${fieldSelect("systems", "Sistemas (mínimo)", sysOpts)}</div>
            <label class="cz-ed-switch"><input type="checkbox" data-set="colorVoices" /> Diferenciar voces por color (solo al editar)</label>
            <p class="cz-ed-hint">La Voz 1 siempre usa negro de imprenta. Las voces 2–4 se diferencian al editar y salen en tinta negra al imprimir o exportar.</p>
          </div>
          <div class="cz-ed-pane" data-pane="sonido">
            ${fieldText("speed", "Velocidad de reproducción (%)", "number", 'min="25" max="200" step="5" inputmode="numeric"')}
            <label class="cz-ed-switch"><input type="checkbox" data-set="previewSound" /> Sonar cada nota al escribirla</label>
          </div>
          <div class="cz-ed-pane" data-pane="texto">
            <div class="cz-ed-row2">${fieldSelect("titleFont", "Fuente de títulos", tfOpts)}${fieldSelect("textFont", "Fuente de textos", xfOpts)}</div>
            <p class="cz-ed-hint">Se aplica al encabezado de la hoja tamaño carta y a la numeración de compases.</p>
          </div>
        </div>
        <div class="cz-ed-modal-foot">
          <div class="cz-ed-foot-group">
            <button class="cz-ed-btn ghost" data-act="modal:json">Modelo JSON</button>
          </div>
          <div class="cz-ed-foot-group">
            <button class="cz-ed-btn" data-act="modal:">Aplicar a la actual</button>
            <button class="cz-ed-btn primary" data-act="createNew">Crear nueva partitura</button>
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
            <div class="cz-ed-modal-sub">Partituras creadas, editadas y borradores (estructura ampliable)</div>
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
        <div class="cz-ed-modal-foot">
          <span class="cz-ed-hint">Persistencia offline en IndexedDB y etiquetas personalizadas se conectarán al definir la estructura final.</span>
          <button class="cz-ed-btn primary" data-act="modal:new">＋ Nueva partitura</button>
        </div>
      </div>`;
  }

  function buildKeypad() {
    const b = (act, g, l, title, cls = "g") => `<button class="cz-ed-kp-btn" data-act="${act}" title="${title}" aria-label="${title}"><span class="${cls}">${g}</span><span class="l">${l}</span></button>`;
    const voiceBtns = VOICE_META.map((vm, vi) => {
      const dotColor = vm.color || "var(--text-primary)";
      return `<button class="cz-ed-kp-btn voice-pill" data-act="voice:${vi}" title="${vm.label} (Alt+${vi + 1})" aria-label="${vm.label}"><span class="vdot" style="background:${dotColor}"></span><span class="l">${vm.short}</span></button>`;
    }).join("");
    return `
      <span class="cz-kp-rz nw" data-rz="nw" aria-hidden="true"></span>
      <span class="cz-kp-rz ne" data-rz="ne" aria-hidden="true"></span>
      <span class="cz-kp-rz sw" data-rz="sw" aria-hidden="true"></span>
      <span class="cz-kp-rz se" data-rz="se" aria-hidden="true"></span>
      <div class="cz-ed-kp-head" id="czKpHead">
        <div class="cz-ed-kp-meta">
          <span class="cz-ed-kp-title">Keypad</span>
          <span class="cz-ed-kp-status" id="czKpStatus"></span>
        </div>
        <div class="cz-ed-kp-actions">
          <button class="cz-kp-hbtn" data-act="undo" title="Deshacer (Ctrl+Z)" aria-label="Deshacer">${ICO.undo}</button>
          <button class="cz-kp-hbtn" data-act="redo" title="Rehacer (Ctrl+Y)" aria-label="Rehacer">${ICO.redo}</button>
          <button class="cz-kp-hbtn collapse" id="czKpCollapse" title="Plegar / desplegar" aria-label="Plegar keypad">${ICO.wedge}</button>
        </div>
      </div>
      <div class="cz-ed-kp-body">
        <div class="cz-ed-kp-row c4">${voiceBtns}</div>
        <div class="cz-ed-kp-label">Figuras</div>
        <div class="cz-ed-kp-row c5">
          ${b("dur:w", "𝅝", "Redonda", "Redonda (1)")}${b("dur:h", "𝅗𝅥", "Blanca", "Blanca (2)")}${b("dur:q", "♩", "Negra", "Negra (3)")}
          ${b("dur:8", "♪", "Corchea", "Corchea (4)")}${b("dur:16", "𝅘𝅥𝅯", "Semic.", "Semicorchea (5)")}
        </div>
        <div class="cz-ed-kp-label">Alteraciones y valor</div>
        <div class="cz-ed-kp-row c5">
          ${b("acc:#", "♯", "+", "Sostenido (+)")}${b("acc:b", "♭", "−", "Bemol (−)")}${b("acc:n", "♮", "0", "Becuadro (0)")}
          ${b("dot", "•", "Puntillo", "Puntillo (.)")}${b("rest", "𝄽", "Silencio", "Silencio (R)")}
        </div>
        <div class="cz-ed-kp-label">Altura</div>
        <div class="cz-ed-kp-row c7">
          ${["c", "d", "e", "f", "g", "a", "b"].map(s => `<button class="cz-ed-kp-btn" data-act="pitch:${s}" aria-label="Nota ${s.toUpperCase()}"><span class="p">${s.toUpperCase()}</span></button>`).join("")}
        </div>
        <div class="cz-ed-kp-label">Edición y navegación</div>
        <div class="cz-ed-kp-row c4">
          ${b("step:1", "↑", "Grado", "Subir un grado (↑)")}${b("step:-1", "↓", "Grado", "Bajar un grado (↓)")}
          ${b("semi:1", "½↑", "Semitono", "Subir un semitono")}${b("semi:-1", "½↓", "Semitono", "Bajar un semitono")}
        </div>
        <div class="cz-ed-kp-row c4">
          ${b("oct:1", "8↑", "Octava", "Subir octava (Mayús+↑)")}${b("oct:-1", "8↓", "Octava", "Bajar octava (Mayús+↓)")}
          ${b("left", "◀", "Nota", "Nota anterior (←)")}${b("right", "▶", "Nota", "Nota siguiente (→)")}
        </div>
        <div class="cz-ed-kp-row c4">
          ${b("measure:-1", "‹", "Compás", "Compás anterior")}${b("measure:1", "›", "Compás", "Compás siguiente")}
          <button class="cz-ed-kp-btn danger" data-act="delete" title="Borrar (Supr)" aria-label="Borrar"><span class="g">⌫</span><span class="l">Borrar</span></button>
          ${b("deselect", "✕", "Esc", "Deseleccionar (Esc)")}
        </div>
      </div>`;
  }

  function buildDOM() {
    root.innerHTML = `
      <!-- Barra superior minimalista: solo 3 iconos (+, Biblioteca, Escuchar) -->
      <div class="glass-pill floating-bottom-bar staffpad-dock cz-ed-dock" role="toolbar" aria-label="Acciones del editor">
        <button class="cz-top-btn" data-act="modal:new" data-modal-btn="new" title="Nueva partitura y configuración" aria-label="Nueva partitura y configuración">${ICO.plus}</button>
        <button class="cz-top-btn" data-act="modal:library" data-modal-btn="library" title="Biblioteca del editor" aria-label="Biblioteca del editor">${ICO.library}</button>
        <div class="rail-divider-v"></div>
        <button class="cz-top-btn play" data-act="play" title="Escuchar partitura" aria-label="Escuchar partitura">${ICO.play}</button>
      </div>

      <!-- Hoja de partitura tamaño Carta (8.5 × 11) -->
      <div class="full-bleed-canvas">
        <div class="score-folio staffpad-folio cz-ed-letter">
          <div class="folio-header">
            <span class="folio-meta" id="czMeta"></span>
            <div class="folio-title">
              <h2 id="czTitle" contenteditable="true" spellcheck="false" aria-label="Título de la obra"></h2>
              <span id="czSub"></span>
            </div>
            <span class="folio-meta badge-engraving" id="czStatus">✦ Editor</span>
          </div>
          <div class="folio-staff-area staffpad-grid-bg cz-ed-staff" id="czStaff"><div class="cz-ed-svgwrap" id="czSvgWrap"></div></div>
          <div class="folio-footer"><span id="czFootL"></span><span id="czFootR"></span></div>
        </div>
      </div>

      <!-- Modales grandes centrados con fondo desenfocado -->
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

      <!-- Keypad flotante de cristal templado redimensionable -->
      <aside class="cz-ed-keypad" id="czKeypad" aria-label="Keypad de notas">${buildKeypad()}</aside>
      <div class="cz-ed-toast" role="status" aria-live="polite"></div>`;
  }

  // ======================================================================
  // Modales centrados
  // ======================================================================
  const MOD_IDS = { new: "czModNew", library: "czModLibrary", json: "czModJson" };
  function closeModal() {
    ui.modal = null;
    $$(".cz-ed-backdrop").forEach(m => m.classList.add("hidden"));
    $$("[data-modal-btn]").forEach(b => b.classList.remove("open"));
  }
  function toggleModal(name) {
    if (!name || ui.modal === name) return closeModal();
    closeModal();
    ui.modal = name;
    document.getElementById(MOD_IDS[name]).classList.remove("hidden");
    const btn = $(`[data-modal-btn="${name}"]`);
    if (btn) btn.classList.add("open");
    if (name === "new") syncSettings();
    if (name === "library") renderLibraryGrid();
    if (name === "json") updateJson();
  }

  function renderLibraryGrid() {
    const grid = $("#czLibGrid");
    if (!grid) return;
    const catLabels = { current: "En edición", created: "Creada", modified: "Modificada", draft: "Borrador" };
    const items = [
      {
        id: currentDocId, current: true, category: "current",
        title: score.metadata.title || "Sin título",
        composer: score.metadata.composer || "Sin compositor",
        meta: `${INSTRUMENTS[score.metadata.instrument].name} · ${score.metadata.timeSignature} · ${M.keyLabel(score.metadata.key)}`,
        updatedAt: "Abierta ahora"
      },
      ...editorLibrary.filter(d => d.id !== currentDocId).map(d => {
        const s = d.make();
        return {
          id: d.id, current: false, category: d.category,
          title: s.metadata.title, composer: s.metadata.composer || "Sin compositor",
          meta: `${INSTRUMENTS[s.metadata.instrument].name} · ${s.metadata.timeSignature} · ${M.keyLabel(s.metadata.key)}`,
          updatedAt: d.updatedAt
        };
      })
    ];

    const q = ui.libQuery.trim().toLowerCase();
    let list = items.filter(it => {
      if (ui.libFilter !== "all" && it.category !== ui.libFilter) return false;
      if (q && !(it.title + " " + it.composer + " " + it.meta).toLowerCase().includes(q)) return false;
      return true;
    });
    if (ui.libSort === "title") list.sort((a, b) => a.title.localeCompare(b.title));
    else if (ui.libSort === "composer") list.sort((a, b) => a.composer.localeCompare(b.composer));

    grid.innerHTML = list.length ? list.map(it => `
      <button class="cz-lib-card${it.current ? " current" : ""}" data-act="openDoc:${it.id}">
        <span class="cz-lib-badge">${catLabels[it.category] || it.category}</span>
        <span class="cz-lib-card-title">${it.title}</span>
        <span class="cz-lib-card-meta">${it.composer}</span>
        <span class="cz-lib-card-meta">${it.meta} · ${it.updatedAt}</span>
      </button>`).join("") : `<p class="cz-ed-hint">No hay partituras en esta clasificación todavía.</p>`;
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
      case "previewSound": score.settings.previewSound = !!v; break;
      case "colorVoices": ui.colorVoices = !!v; break;
    }
  }

  // ======================================================================
  // Sincronización de la interfaz
  // ======================================================================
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
    set("previewSound", score.settings.previewSound !== false); set("colorVoices", ui.colorVoices);
  }

  function syncFolioHeader() {
    const t = $("#czTitle");
    if (document.activeElement !== t) t.textContent = score.metadata.title || "";
    t.style.fontFamily = `"${score.settings.titleFont}", Georgia, serif`;
    $("#czSub").textContent = (score.metadata.composer ? score.metadata.composer + " · " : "") + INSTRUMENTS[score.metadata.instrument].name;
    $("#czSub").style.fontFamily = `"${score.settings.textFont}", Georgia, serif`;
    $("#czMeta").textContent = `${M.keyLabel(score.metadata.key)} • ♩ = ${score.metadata.tempoBpm}`;
    $("#czMeta").style.fontFamily = `"${score.settings.textFont}", Georgia, serif`;
    $("#czFootL").textContent = `Compás ${score.metadata.timeSignature} · ${INSTRUMENTS[score.metadata.instrument].name}`;

    const curM = measures()[ui.caret.m];
    const activeV = curM ? curM.voices.filter(v => v.notes.length > 0).length : 0;
    $("#czFootR").textContent = VOICE_META[ui.voice].label + (activeV > 1 ? ` · Polifonía (${activeV} voces)` : "");
  }

  function updateKeypad() {
    $$("[data-act^='voice:']").forEach(b => b.classList.toggle("active", b.dataset.act === "voice:" + ui.voice));
    $$(".cz-ed-kp-btn[data-act^='dur:']").forEach(b => b.classList.toggle("active", b.dataset.act === "dur:" + ui.dur));
    $$(".cz-ed-kp-btn[data-act^='acc:']").forEach(b => b.classList.toggle("active", !!ui.accArm && b.dataset.act === "acc:" + ui.accArm));
    $(".cz-ed-kp-btn[data-act='dot']").classList.toggle("active", ui.dot);
    const loc = selectedLoc();
    $(".cz-ed-kp-btn[data-act='rest']").classList.toggle("active", !!(loc && loc.note.rest));
    const m = loc ? loc.m : ui.caret.m;
    const vi = loc ? loc.vi : ui.voice;
    const used = measures()[m] ? M.measureTicks(measures()[m], vi) : 0;
    const fig = DUR_NAME[ui.dur] + (ui.dot ? "·" : "") + (ui.accArm ? " " + ACC_SYM[ui.accArm] : "");
    $("#czKpStatus").textContent = `${VOICE_META[vi].short} · ${fig} · c.${m + 1} (${used / 16}/${capNow() / 16})`;
    $("[data-act='undo']").disabled = !undoStack.length;
    $("[data-act='redo']").disabled = !redoStack.length;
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
  // Dibujo de la partitura + capa de interacción polifónica
  // ======================================================================
  const SVGNS = "http://www.w3.org/2000/svg";
  function svgEl(name, attrs, style) {
    const el = document.createElementNS(SVGNS, name);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (style) Object.assign(el.style, style);
    return el;
  }

  function renderScore() {
    const count = displayCount();
    ensureMeasures(count);
    const accent = css("--accent") || "#7a1c32";
    const ink = css("--paper-ink") || "#1a1512";
    const { svg, layout } = CzEngrave.render($("#czSvgWrap"), score, {
      count, sel: ui.sel, ink, accent, colorVoices: ui.colorVoices
    });

    layout.forEach((info, mi) => {
      const st = info.stave;
      const top = st.getYForLine(0) - 24, h = st.getYForLine(4) - st.getYForLine(0) + 48;
      svg.appendChild(svgEl("rect", { x: st.getX(), y: top, width: st.getWidth(), height: h, fill: "transparent", "data-m": mi }, { cursor: "text" }));
      if (info.over > 0) {
        const t = svgEl("text", { x: st.getX() + 6, y: st.getYForLine(4) + 32, "font-size": 11, "font-weight": 600 }, { fill: "var(--accent)" });
        t.textContent = "⚠ excede el compás";
        svg.appendChild(t);
      }
    });

    layout.forEach(info => {
      info.notes.forEach(n => {
        const isSel = ui.sel === n.id;
        svg.appendChild(svgEl("rect", {
          x: n.x - 12, y: n.y - 12, width: 26, height: 24, rx: 6, "data-id": n.id
        }, { fill: isSel ? "color-mix(in srgb, var(--accent) 18%, transparent)" : "transparent", cursor: "pointer" }));
      });
    });

    if (!ui.sel && layout[ui.caret.m]) {
      const info = layout[ui.caret.m], st = info.stave;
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

    svg.addEventListener("click", e => {
      const t = e.target;
      if (t.dataset && t.dataset.id) return select(t.dataset.id);
      if (t.dataset && t.dataset.m !== undefined) {
        const m = +t.dataset.m;
        ensureMeasures(m + 1);
        ui.sel = null; ui.caret = { m, i: readNotesOf(m, ui.voice).length };
        render();
      }
    });
  }

  function render() {
    syncFolioHeader();
    syncSettings();
    renderScore();
    updateKeypad();
    updateJson();
  }

  // ======================================================================
  // Keypad: arrastre + redimensionado fluido desde las 4 esquinas
  // ======================================================================
  function bindKeypadGestures() {
    const kp = $("#czKeypad"), head = $("#czKpHead");
    const BASE_W = 336, MIN_W = 264;

    function clampKeypad() {
      const r = kp.getBoundingClientRect();
      const maxW = Math.min(540, window.innerWidth - 16);
      if (r.width > maxW) {
        kp.style.width = maxW + "px";
        kp.style.setProperty("--kp-s", (maxW / BASE_W).toFixed(3));
      }
      if (kp.style.top && kp.style.top !== "auto") {
        const rr = kp.getBoundingClientRect();
        const x = Math.min(Math.max(8, rr.left), Math.max(8, window.innerWidth - rr.width - 8));
        const y = Math.min(Math.max(58, rr.top), Math.max(58, window.innerHeight - Math.min(rr.height, 80) - 8));
        kp.style.left = x + "px";
        kp.style.top = y + "px";
      }
    }

    // Arrastre desde la cabecera (respetando botones y esquinas)
    let drag = null;
    on(head, "pointerdown", e => {
      if (e.target.closest("button") || e.target.closest(".cz-kp-rz")) return;
      const r = kp.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height };
      kp.style.left = r.left + "px"; kp.style.top = r.top + "px"; kp.style.bottom = "auto";
      head.setPointerCapture(e.pointerId);
    });
    on(head, "pointermove", e => {
      if (!drag) return;
      const x = Math.min(Math.max(8, e.clientX - drag.dx), Math.max(8, window.innerWidth - drag.w - 8));
      const y = Math.min(Math.max(58, e.clientY - drag.dy), Math.max(58, window.innerHeight - Math.min(drag.h, 80) - 8));
      kp.style.left = x + "px";
      kp.style.top = y + "px";
    });
    const endDrag = () => { drag = null; };
    on(head, "pointerup", endDrag); on(head, "pointercancel", endDrag);

    // Redimensionado desde cualquiera de las 4 esquinas (nw, ne, sw, se)
    let rz = null;
    $$(".cz-kp-rz").forEach(handle => {
      on(handle, "pointerdown", e => {
        e.stopPropagation();
        const r = kp.getBoundingClientRect();
        rz = {
          dir: handle.dataset.rz,
          startX: e.clientX, startY: e.clientY,
          startW: r.width, startH: r.height,
          left: r.left, right: r.right, top: r.top, bottom: r.bottom
        };
        kp.style.left = r.left + "px";
        kp.style.top = r.top + "px";
        kp.style.bottom = "auto";
        kp.classList.add("resizing");
        handle.setPointerCapture(e.pointerId);
      });
      on(handle, "pointermove", e => {
        if (!rz) return;
        const dx = e.clientX - rz.startX;
        const dy = e.clientY - rz.startY;
        const fromLeft = rz.dir.includes("w");
        const fromTop = rz.dir.includes("n");

        // Combina movimiento horizontal y vertical para que el gesto diagonal sea natural
        const deltaX = fromLeft ? -dx : dx;
        const deltaY = fromTop ? -dy : dy;
        const delta = Math.abs(deltaX) >= Math.abs(deltaY) ? deltaX : deltaY * 0.72;

        const maxW = Math.min(540, window.innerWidth - 16);
        const newW = Math.min(maxW, Math.max(MIN_W, rz.startW + delta));
        const scale = newW / BASE_W;

        kp.style.width = Math.round(newW) + "px";
        kp.style.setProperty("--kp-s", scale.toFixed(3));

        if (fromLeft) {
          const newLeft = Math.max(8, rz.right - newW);
          kp.style.left = Math.round(newLeft) + "px";
        }
        if (fromTop) {
          const newH = kp.getBoundingClientRect().height;
          const newTop = Math.max(58, rz.bottom - newH);
          kp.style.top = Math.round(newTop) + "px";
        }
      });
      const endRz = () => {
        if (!rz) return;
        rz = null;
        kp.classList.remove("resizing");
        clampKeypad();
      };
      on(handle, "pointerup", endRz);
      on(handle, "pointercancel", endRz);
    });

    on($("#czKpCollapse"), "click", () => { kp.classList.toggle("collapsed"); clampKeypad(); });
    on(window, "resize", clampKeypad);
  }

  // ======================================================================
  // Eventos generales
  // ======================================================================
  function bindEvents() {
    on(root, "click", e => {
      // Cerrar modal al tocar el fondo desenfocado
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
      const b = e.target.closest("[data-act]");
      if (b && !b.disabled) dispatch(b.dataset.act);
    });

    on(root, "change", e => {
      if (e.target.id === "czLibSort") { ui.libSort = e.target.value; renderLibraryGrid(); return; }
      const el = e.target.closest("[data-set]");
      if (!el) return;
      pushHistory();
      applySetting(el.dataset.set, el.type === "checkbox" ? el.checked : el.value);
      render();
    });

    on(root, "input", e => {
      if (e.target.id === "czLibSearch") { ui.libQuery = e.target.value; renderLibraryGrid(); }
    });

    const title = $("#czTitle");
    on(title, "keydown", e => { if (e.key === "Enter") { e.preventDefault(); title.blur(); } e.stopPropagation(); });
    on(title, "blur", () => {
      const v = title.textContent.trim() || "Sin título";
      if (v !== score.metadata.title) { pushHistory(); score.metadata.title = v; }
      render();
    });

    on(document, "keydown", e => {
      if (!visible()) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable) return;
      const k = e.key;
      if (k === "Escape" && ui.modal) return closeModal();
      if (ui.modal) return;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "y") { e.preventDefault(); return redo(); }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k.toLowerCase() === "j") { e.preventDefault(); return toggleModal("json"); }
      if (e.altKey && !e.ctrlKey && !e.metaKey && ["1", "2", "3", "4"].includes(k)) {
        e.preventDefault();
        return dispatch("voice:" + (+k - 1));
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === "Escape") return dispatch("deselect");
      const durKeys = { "1": "w", "2": "h", "3": "q", "4": "8", "5": "16" };
      if (durKeys[k]) return dispatch("dur:" + durKeys[k]);
      if (k.length === 1 && "abcdefg".includes(k.toLowerCase())) return dispatch("pitch:" + k.toLowerCase());
      switch (k) {
        case ".": return dispatch("dot");
        case "r": case "R": return dispatch("rest");
        case "+": case "=": return dispatch("acc:#");
        case "-": return dispatch("acc:b");
        case "0": return dispatch("acc:n");
        case "ArrowUp": e.preventDefault(); return dispatch(e.shiftKey ? "oct:1" : "step:1");
        case "ArrowDown": e.preventDefault(); return dispatch(e.shiftKey ? "oct:-1" : "step:-1");
        case "ArrowLeft": e.preventDefault(); return dispatch("left");
        case "ArrowRight": e.preventDefault(); return dispatch("right");
        case "Delete": case "Backspace": e.preventDefault(); return dispatch("delete");
      }
    });

    bindKeypadGestures();

    let rt;
    on(window, "resize", () => { clearTimeout(rt); rt = setTimeout(() => visible() && render(), 150); });
    const mo = new MutationObserver(() => { if (visible()) render(); });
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
    ui.sel = null; ui.voice = 0; ui.caret = { m: 0, i: 0 }; ui.modal = null; ui.playing = false;
    undoStack.length = 0; redoStack.length = 0;
    buildDOM();
    bindEvents();
    render();
  }
  function unmount() {
    stopPlay();
    cleanups.splice(0).forEach(fn => fn());
    if (root) root.innerHTML = "";
    root = null;
  }

  return { mount, unmount, getScore: () => score, dispatch, ui };
})();
