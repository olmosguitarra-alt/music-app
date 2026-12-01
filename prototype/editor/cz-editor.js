/* ==========================================================================
   Cadenza Staff Editor — MÓDULO DEL EDITOR (Fase D: Atril de Entrada)
   Uso:  CzEditor.mount(document.getElementById("mode-editor"));
   - Barra superior minimalista de 3 iconos: +, Biblioteca del Editor, Play.
   - Riel izquierdo de 8 categorías con panel lateral plegable (cristal templado).
   - Barra de Entrada flotante (redimensionable 4 esquinas, cristal templado 25%)
     con 6 figuras, doble puntillo, tresillo, acorde, ligadura, V1–V4, Deshacer/Rehacer
     y tira táctil plegable de alturas.
   - Popover contextual anclado a la nota seleccionada.
   - División automática con ligadura de valor al cruzar barra de compás.
   - Presets de atajos: Sibelius (por defecto), Dorico y Cadenza.
   ========================================================================== */
const CzEditor = (() => {
  const M = CzModel;
  const { STEPS, DUR_ORDER, DUR_NAME, ACC_SYM, REST_KEY, CLEF_REF, CLEF_TOP_DIA, INSTRUMENTS, KEY_FIFTHS, VOICE_META, ARTICULATIONS, DYNAMICS, SHORTCUT_PRESETS } = M;

  const DUR_GLYPH = { "w": "𝅝", "h": "𝅗𝅥", "q": "♩", "8": "♪", "16": "𝅘𝅥𝅯", "32": "𝅘𝅥𝅰" };

  const ICO = {
    plus: '<svg viewBox="0 0 24 24" class="v-ico"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
    library: '<svg viewBox="0 0 24 24" class="v-ico"><path d="M4 19.5V5a1.5 1.5 0 0 1 1.5-1.5H8A1.5 1.5 0 0 1 9.5 5v14.5"/><path d="M9.5 19.5V6.5A1.5 1.5 0 0 1 11 5h2a1.5 1.5 0 0 1 1.5 1.5v13"/><path d="M14.8 19.5 13.6 7.4a1.4 1.4 0 0 1 1.25-1.54l1.9-.2a1.4 1.4 0 0 1 1.54 1.25l1.2 12.6"/><line x1="3" y1="19.5" x2="21" y2="19.5"/></svg>',
    play: '<svg viewBox="0 0 24 24" class="v-ico"><polygon points="7 4 20 12 7 20 7 4" fill="currentColor" stroke="none"/></svg>',
    stop: '<svg viewBox="0 0 24 24" class="v-ico"><rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" stroke="none"/></svg>',
    undo: '<svg viewBox="0 0 24 24" class="v-ico"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>',
    redo: '<svg viewBox="0 0 24 24" class="v-ico"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13"/></svg>',
    search: '<svg viewBox="0 0 24 24" class="v-ico"><circle cx="11" cy="11" r="7.5"/><path d="m20 20-3.8-3.8"/></svg>',
    cursor: '<svg viewBox="0 0 24 24" class="v-ico"><path d="m5 3 14 9-6.5 1.5L10 20 5 3z"/></svg>',
    note: '<svg viewBox="0 0 24 24" class="v-ico"><ellipse cx="9" cy="17.5" rx="3.2" ry="2.4" transform="rotate(-18 9 17.5)"/><path d="M12 16.8V5c2.2 1.1 4.4 2.2 5 4.8"/></svg>',
    lines: '<svg viewBox="0 0 24 24" class="v-ico"><path d="M4 15c4-7 12-7 16 0"/><line x1="5" y1="19" x2="19" y2="19"/></svg>',
    struct: '<svg viewBox="0 0 24 24" class="v-ico"><line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="10" x2="20" y2="10"/><line x1="4" y1="14" x2="20" y2="14"/><line x1="4" y1="18" x2="20" y2="18"/><line x1="16" y1="5" x2="16" y2="19" stroke-width="2"/></svg>',
    keys: '<svg viewBox="0 0 24 24" class="v-ico"><rect x="3" y="5" width="18" height="14" rx="2"/><line x1="9" y1="5" x2="9" y2="19"/><line x1="15" y1="5" x2="15" y2="19"/><rect x="7.5" y="5" width="3" height="8" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="3" height="8" fill="currentColor" stroke="none"/></svg>',
    touch: '<svg viewBox="0 0 24 24" class="v-ico"><path d="M12 11V4.5a1.5 1.5 0 0 1 3 0V11"/><path d="M15 10.5a1.5 1.5 0 0 1 3 0V13"/><path d="M18 11.5a1.5 1.5 0 0 1 3 0v3.5a6 6 0 0 1-6 6h-2.5a5.5 5.5 0 0 1-4.8-2.8L5.2 14a1.5 1.5 0 0 1 2.4-1.8L9 14V6.5a1.5 1.5 0 0 1 3 0"/></svg>',
    grip: '<svg viewBox="0 0 12 24" width="10" height="18" fill="currentColor"><circle cx="3.5" cy="6" r="1.3"/><circle cx="8.5" cy="6" r="1.3"/><circle cx="3.5" cy="12" r="1.3"/><circle cx="8.5" cy="12" r="1.3"/><circle cx="3.5" cy="18" r="1.3"/><circle cx="8.5" cy="18" r="1.3"/></svg>'
  };

  let root = null;
  let score = null;
  let currentDocId = "doc-current";
  let lastLayout = [];
  let lastSvg = null;

  const ui = {
    tool: "notes",        // select | notes
    drawer: null,         // rests | acc | artic | lines | dyn | struct | null
    dur: "q", dots: 0, accArm: null, tuplet: null, chordMode: false,
    pitchStrip: true,
    touchWrite: false,    // Por defecto false: "el lápiz escribe, los dedos navegan"
    penDetected: false,
    voice: 0, caret: { m: 0, i: 0 }, sel: null,
    colorVoices: true, playing: false, modal: null,
    libFilter: "all", libQuery: "", libSort: "modified"
  };
  const undoStack = [], redoStack = [];
  const cleanups = [];

  let savedRecords = [];
  let currentDocMeta = { category: "created", createdAt: Date.now() };
  let saveTimer = null;
  let saveState = "Guardado";

  function persistNow(categoryOverride) {
    if (typeof CzStorage === "undefined" || !score) return Promise.resolve();
    if (categoryOverride) currentDocMeta.category = categoryOverride;
    const rec = CzStorage.makeRecord(currentDocId, score, currentDocMeta);
    saveState = "Guardado offline";
    return CzStorage.save(rec).then(() => CzStorage.setLastId(currentDocId)).then(async () => {
      savedRecords = await CzStorage.list();
      const footL = $("#czFootL");
      if (footL) footL.textContent = `Compás ${score.metadata.timeSignature} · ${INSTRUMENTS[score.metadata.instrument].name} · ${saveState}`;
    }).catch(() => {});
  }
  function scheduleAutoSave() {
    if (typeof CzStorage === "undefined" || !score) return;
    if (currentDocMeta.category === "created" && flatAllNotes().length > 0) currentDocMeta.category = "modified";
    saveState = "Guardando…";
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => persistNow(), 320);
  }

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
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove("show"), 2400);
  }

  // ======================================================================
  // Edición musical (división con ligadura, acordes, tresillos, articulación, dinámica)
  // ======================================================================
  function referenceDiatonic() {
    const loc = selectedLoc();
    if (loc && !loc.note.rest) return M.diatonic(loc.note.keys[loc.note.keys.length - 1]);
    const vi = ui.voice;
    const flat = flatVoiceNotes(vi);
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
      provenance: { source: opts.source || "keyboard", confidence: 1.0 }
    };
    if (opts.tuplet) n.tuplet = opts.tuplet;
    if (opts.tieNext) n.tieNext = true;
    return n;
  }
  const fits = (m, vi = ui.voice) => M.measureTicks(measures()[m], vi) <= capNow();

  // Inserta en el cursor; si cruza la barra de compás, divide automáticamente con ligadura de valor
  function insertAtCaret(note) {
    let m = ui.caret.m, i = ui.caret.i;
    const vi = ui.voice;
    ensureMeasures(m + 1);
    const cap = capNow();
    const used = M.measureTicks(measures()[m], vi);
    const total = M.noteTicks(note);

    if (used + total <= cap) {
      pushHistory();
      notesOf(m, vi).splice(i, 0, note);
      ui.caret.i = i + 1;
      if (used + total >= cap) { ensureMeasures(m + 2); ui.caret = { m: m + 1, i: 0 }; }
      ui.accArm = null;
      return true;
    }

    // División automática sobre barra de compás (solo al final del compás y fuera de tresillo)
    const rem = cap - used;
    if (rem > 0 && i === readNotesOf(m, vi).length && !note.tuplet) {
      const firstParts = M.splitTicksToDurations(rem);
      const spillParts = M.splitTicksToDurations(total - rem);
      if (firstParts.length && spillParts.length) {
        pushHistory();
        const curList = notesOf(m, vi);
        const src = note.provenance ? note.provenance.source : "keyboard";
        firstParts.forEach(p => curList.push(makeNoteObj({
          key: note.keys[0], rest: note.rest, duration: p.duration, dots: p.dots, tieNext: !note.rest, source: src
        })));
        ensureMeasures(m + 2);
        const nextList = notesOf(m + 1, vi);
        spillParts.forEach((p, idx) => nextList.push(makeNoteObj({
          key: note.keys[0], rest: note.rest, duration: p.duration, dots: p.dots,
          tieNext: !note.rest && idx < spillParts.length - 1, source: src
        })));
        ui.caret = { m: m + 1, i: nextList.length };
        ui.accArm = null;
        if (!note.rest) toast("Nota dividida con ligadura sobre barra de compás");
        return true;
      }
    }

    toast(`No cabe en ${VOICE_META[vi].label} del compás ${m + 1}.`);
    return false;
  }

  function stampPitch(step) {
    const loc = selectedLoc();
    let acc = defaultAccFor(step);
    if (ui.accArm === "#") acc = 1; else if (ui.accArm === "b") acc = -1;
    else if (ui.accArm === "##") acc = 2; else if (ui.accArm === "bb") acc = -2;
    else if (ui.accArm === "n") acc = 0;

    // En modo acorde, apila la nueva altura sobre la nota seleccionada o la última nota insertada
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
        let oct = nearestOctave(step, topDia + 2);
        const key = M.makeKey(step, acc, oct);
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
      const targetUsed = M.measureTicks(measures()[loc.m], vi);
      if (targetUsed + M.noteTicks(loc.note) > capNow()) {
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
      const old = loc.note.dots || 0;
      const next = (old + 1) % 3;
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
      const idx = loc.note.keys.length - 1;
      const p = M.parseKey(loc.note.keys[idx]);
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
        const ref = referenceDiatonic();
        const step = STEPS[((ref % 7) + 7) % 7];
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
    const parts = M.splitTicksToDurations(capNow());
    parts.forEach(p => notesOf(m, vi).push(makeNoteObj({ rest: true, duration: p.duration, dots: p.dots })));
    ensureMeasures(m + 2);
    ui.sel = null; ui.caret = { m: m + 1, i: 0 };
    render();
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
    if (!loc || loc.note.rest) { toast("Selecciona una nota para la ligadura de expresión."); return; }
    pushHistory();
    if (which === "start") loc.note.slurStart = !loc.note.slurStart;
    else loc.note.slurEnd = !loc.note.slurEnd;
    render();
  }
  function actArticulation(code) {
    const loc = selectedLoc();
    if (!loc || loc.note.rest) { toast("Selecciona una nota para aplicar la articulación."); return; }
    pushHistory();
    loc.note.articulation = loc.note.articulation === code ? null : code;
    render();
  }
  function actDynamic(dyn) {
    const loc = selectedLoc();
    if (!loc) { toast("Selecciona una nota para añadir la dinámica."); return; }
    pushHistory();
    loc.note.dynamic = loc.note.dynamic === dyn ? null : dyn;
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
    const loc = selectedLoc();
    const m = loc ? loc.m : ui.caret.m;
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
    ui.sel = id;
    const loc = findNote(id);
    if (loc) {
      ui.voice = loc.vi;
      ui.caret = { m: loc.m, i: loc.i + 1 };
      ui.dur = loc.note.duration; ui.dots = loc.note.dots || 0;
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
    if (savedRecords.length <= 1) { toast("Debe quedar al menos una partitura en la biblioteca."); return; }
    await CzStorage.remove(id);
    savedRecords = await CzStorage.list();
    if (id === currentDocId && savedRecords.length) {
      await openLibraryDoc(savedRecords[0].id);
    }
    renderLibraryGrid();
    toast("Partitura eliminada");
  }

  function triggerImportJson() {
    const inp = $("#czImportFile");
    if (inp) { inp.value = ""; inp.click(); }
  }

  async function handleImportJsonFile(file) {
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = JSON.parse(txt);
      if (!parsed || !parsed.staves || !parsed.staves.length) throw new Error("Formato inválido");
      const migrated = M.migrateLegacy(parsed);
      const id = "doc-" + Date.now().toString(36);
      const rec = CzStorage.makeRecord(id, migrated, { category: "modified" });
      await CzStorage.save(rec);
      savedRecords = await CzStorage.list();
      await openLibraryDoc(id);
      toast(`Importada: ${rec.title}`);
    } catch (e) {
      toast("No se pudo importar el archivo JSON.");
    }
  }

  function toggleDrawer(name) {
    ui.drawer = ui.drawer === name ? null : name;
    renderRailAndDrawer();
  }

  function dispatch(act) {
    const [name, arg] = act.split(":");
    switch (name) {
      case "tool": ui.tool = arg; ui.drawer = null; if (arg === "select") ui.chordMode = false; return render();
      case "drawer": return toggleDrawer(arg);
      case "dur": return actDuration(arg);
      case "acc": return actAccidental(arg);
      case "dot": return actDot();
      case "rest": return actRest();
      case "fullRest": return actFullMeasureRest();
      case "tie": return actTie();
      case "slur": return actSlur(arg);
      case "art": return actArticulation(arg);
      case "dyn": return actDynamic(arg);
      case "tuplet": return actTuplet();
      case "chord": ui.chordMode = !ui.chordMode; toast(ui.chordMode ? "Modo acorde: añade notas apiladas" : "Modo acorde desactivado"); return render();
      case "pitchStrip": ui.pitchStrip = !ui.pitchStrip; return renderEntryBar();
      case "touchWrite": ui.touchWrite = !ui.touchWrite; toast(ui.touchWrite ? "Tocar con dedo escribe notas" : "El lápiz escribe · Los dedos navegan"); return render();
      case "bar": return actBarline(arg);
      case "addMeasure": return actAddMeasure();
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
      case "dupDoc": return duplicateLibraryDoc(arg);
      case "delDoc": return deleteLibraryDoc(arg);
      case "exportXml": CzExport.downloadMusicXML(score); return toast("MusicXML 4.0 exportado");
      case "exportPdf": CzExport.exportVectorPDF(score); return toast("Preparando PDF vectorial tamaño Carta…");
      case "exportJson": CzExport.downloadJSON(score); return toast("Respaldo JSON descargado");
      case "importJson": return triggerImportJson();
    }
  }

  // ======================================================================
  // Audio local polifónico (soporta acordes y ligaduras de valor)
  // ======================================================================
  let audioCtx = null, playTimer = null;
  function getAudio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }
  function tone(midi, start, dur, gainPeak = 0.22) {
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
    try { tone(midi, getAudio().currentTime, 0.32, 0.22); } catch (e) {}
  }
  function togglePlay() {
    if (ui.playing) return stopPlay();
    const ms = measures();
    let lastIdx = -1;
    ms.forEach((m, idx) => { if (M.measureHasAnyNotes(m)) lastIdx = idx; });
    if (lastIdx < 0) { toast("No hay notas para reproducir."); return; }

    const secPerTick = 60 / (score.metadata.tempoBpm * score.settings.playbackSpeed / 100) / M.QUARTER_TICKS;
    const cap = capNow();
    const ac = getAudio();
    let maxEnd = ac.currentTime + 0.1;

    // Construye la línea temporal por voz para enlazar ligaduras (tieNext) entre notas y compases
    for (let vi = 0; vi < M.MAX_VOICES; vi++) {
      let measureT = ac.currentTime + 0.1;
      const events = [];
      for (let mi = 0; mi <= lastIdx; mi++) {
        const notes = M.voiceNotes(ms[mi], vi);
        let vt = measureT;
        notes.forEach(n => {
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
          k++;
          dur += events[k].dur;
          if (!events[k].note.tieNext) break;
        }
        const peak = Math.min(0.22, 0.28 / Math.sqrt(Math.max(1, ev.note.keys.length)));
        ev.note.keys.forEach(key => tone(M.keyToMidi(key), ev.start, dur * 0.94, peak));
        if (ev.start + dur > maxEnd) maxEnd = ev.start + dur;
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
  // Construcción de la interfaz (Atril de Entrada + Modales)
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
    const spOpts = Object.keys(SHORTCUT_PRESETS).map(k => opt(k, SHORTCUT_PRESETS[k].name)).join("");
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
          <div class="cz-ed-pane" data-pane="atajos">
            ${fieldSelect("shortcutPreset", "Esquema de atajos de teclado", spOpts)}
            <p class="cz-ed-hint" id="czShortcutHint"></p>
          </div>
        </div>
        <div class="cz-ed-modal-foot">
          <div class="cz-ed-foot-group">
            <button class="cz-ed-btn ghost" data-act="exportXml" title="Exportar para Sibelius, Dorico o MuseScore">⬇ MusicXML</button>
            <button class="cz-ed-btn ghost" data-act="exportPdf" title="Imprimir o guardar PDF vectorial">⬇ PDF</button>
            <button class="cz-ed-btn ghost" data-act="modal:json">JSON</button>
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
            <div class="cz-ed-modal-sub">Partituras creadas, editadas y borradores</div>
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
          <div class="cz-ed-foot-group">
            <button class="cz-ed-btn" data-act="exportXml" title="Exportar obra actual a MusicXML 4.0">⬇ MusicXML 4.0</button>
            <button class="cz-ed-btn" data-act="exportPdf" title="Exportar PDF vectorial tamaño Carta">⬇ PDF Vectorial</button>
            <button class="cz-ed-btn ghost" data-act="exportJson" title="Descargar respaldo JSON">⬇ JSON</button>
            <button class="cz-ed-btn ghost" data-act="importJson" title="Importar respaldo JSON">⬆ Importar</button>
            <input type="file" id="czImportFile" accept="application/json,.json" style="display:none" />
          </div>
          <button class="cz-ed-btn primary" data-act="modal:new">＋ Nueva partitura</button>
        </div>
      </div>`;
  }

  function buildRail() {
    return `
      <button class="cz-rail-btn" data-act="tool:select" data-rail-tool="select" title="Seleccionar" aria-label="Seleccionar">${ICO.cursor}<span class="r-lbl">Selec.</span></button>
      <button class="cz-rail-btn active" data-act="tool:notes" data-rail-tool="notes" title="Entrada de notas" aria-label="Notas">${ICO.note}<span class="r-lbl">Notas</span></button>
      <div class="cz-rail-div"></div>
      <button class="cz-rail-btn" data-act="drawer:rests" data-rail-dr="rests" title="Silencios" aria-label="Silencios"><span class="r-sym">𝄽</span><span class="r-lbl">Silenc.</span></button>
      <button class="cz-rail-btn" data-act="drawer:acc" data-rail-dr="acc" title="Alteraciones" aria-label="Alteraciones"><span class="r-sym">♯</span><span class="r-lbl">Alter.</span></button>
      <button class="cz-rail-btn" data-act="drawer:artic" data-rail-dr="artic" title="Articulaciones" aria-label="Articulaciones"><span class="r-sym">𝄐</span><span class="r-lbl">Artic.</span></button>
      <button class="cz-rail-btn" data-act="drawer:lines" data-rail-dr="lines" title="Líneas y ligaduras" aria-label="Líneas">${ICO.lines}<span class="r-lbl">Líneas</span></button>
      <button class="cz-rail-btn" data-act="drawer:dyn" data-rail-dr="dyn" title="Dinámicas" aria-label="Dinámicas"><span class="r-sym" style="font-style:italic;font-family:Georgia,serif;font-weight:700">mf</span><span class="r-lbl">Dinám.</span></button>
      <button class="cz-rail-btn" data-act="drawer:struct" data-rail-dr="struct" title="Estructura y barras" aria-label="Estructura">${ICO.struct}<span class="r-lbl">Estruct.</span></button>`;
  }

  function buildEntryBar() {
    const durBtns = DUR_ORDER.map(d =>
      `<button class="cz-eb-btn" data-act="dur:${d}" title="${DUR_NAME[d]}" aria-label="${DUR_NAME[d]}"><span class="g">${DUR_GLYPH[d]}</span></button>`
    ).join("");
    const voiceBtns = VOICE_META.map((vm, vi) => {
      const dotColor = vm.color || "var(--text-primary)";
      return `<button class="cz-eb-btn" data-act="voice:${vi}" title="${vm.label} (Alt+${vi + 1})" aria-label="${vm.label}"><span class="vdot" style="background:${dotColor}"></span><span class="t">${vm.short}</span></button>`;
    }).join("");
    const pitchBtns = STEPS.map(s =>
      `<button class="cz-eb-btn" data-act="pitch:${s}" aria-label="Nota ${s.toUpperCase()}"><span class="p">${s.toUpperCase()}</span></button>`
    ).join("");
    return `
      <span class="cz-kp-rz nw" data-rz="nw" aria-hidden="true"></span>
      <span class="cz-kp-rz ne" data-rz="ne" aria-hidden="true"></span>
      <span class="cz-kp-rz sw" data-rz="sw" aria-hidden="true"></span>
      <span class="cz-kp-rz se" data-rz="se" aria-hidden="true"></span>
      <div class="cz-eb-row">
        <span class="cz-eb-grip" id="czEbGrip" title="Arrastrar barra">${ICO.grip}</span>
        ${durBtns}
        <div class="cz-eb-div"></div>
        <button class="cz-eb-btn" data-act="dot" title="Puntillo / Doble puntillo (.)" aria-label="Puntillo"><span class="t" id="czDotLbl">•</span></button>
        <button class="cz-eb-btn" data-act="rest" title="Silencio" aria-label="Silencio"><span class="g">𝄽</span></button>
        <button class="cz-eb-btn" data-act="acc:#" title="Sostenido"><span class="g">♯</span></button>
        <button class="cz-eb-btn" data-act="acc:b" title="Bemol"><span class="g">♭</span></button>
        <button class="cz-eb-btn" data-act="acc:n" title="Becuadro"><span class="g">♮</span></button>
        <div class="cz-eb-div"></div>
        <button class="cz-eb-btn" data-act="tie" title="Ligadura de valor"><span class="g">⌒</span></button>
        <button class="cz-eb-btn" data-act="tuplet" title="Tresillo (3:2)"><span class="t">3</span></button>
        <button class="cz-eb-btn" data-act="chord" title="Modo acorde (apilar notas)"><span class="t">+Ac</span></button>
        <div class="cz-eb-div"></div>
        ${voiceBtns}
        <div class="cz-eb-div"></div>
        <button class="cz-eb-btn" data-act="undo" title="Deshacer (Ctrl+Z)" aria-label="Deshacer">${ICO.undo}</button>
        <button class="cz-eb-btn" data-act="redo" title="Rehacer (Ctrl+Y)" aria-label="Rehacer">${ICO.redo}</button>
        <button class="cz-eb-btn" data-act="touchWrite" title="Permitir estampar con dedo (por defecto solo lápiz)" aria-label="Estampar con dedo">${ICO.touch}</button>
        <button class="cz-eb-btn" data-act="pitchStrip" title="Mostrar / ocultar teclado de notas" aria-label="Teclado de notas">${ICO.keys}</button>
      </div>
      <div class="cz-eb-row cz-ed-pitchstrip" id="czPitchStrip">
        ${pitchBtns}
        <div class="cz-eb-div"></div>
        <button class="cz-eb-btn" data-act="step:1" title="Subir un grado (↑)"><span class="t">↑</span></button>
        <button class="cz-eb-btn" data-act="step:-1" title="Bajar un grado (↓)"><span class="t">↓</span></button>
        <button class="cz-eb-btn" data-act="oct:1" title="Subir octava"><span class="t">8↑</span></button>
        <button class="cz-eb-btn" data-act="oct:-1" title="Bajar octava"><span class="t">8↓</span></button>
        <button class="cz-eb-btn" data-act="left" title="Nota anterior (←)"><span class="t">◀</span></button>
        <button class="cz-eb-btn" data-act="right" title="Nota siguiente (→)"><span class="t">▶</span></button>
        <button class="cz-eb-btn danger" data-act="delete" title="Borrar (Supr)"><span class="t">⌫</span></button>
        <span class="cz-eb-status" id="czEbStatus"></span>
      </div>`;
  }

  function buildDOM() {
    root.innerHTML = `
      <div class="glass-pill floating-bottom-bar staffpad-dock cz-ed-dock" role="toolbar" aria-label="Acciones del editor">
        <button class="cz-top-btn" data-act="modal:new" data-modal-btn="new" title="Nueva partitura y configuración" aria-label="Nueva partitura y configuración">${ICO.plus}</button>
        <button class="cz-top-btn" data-act="modal:library" data-modal-btn="library" title="Biblioteca del editor" aria-label="Biblioteca del editor">${ICO.library}</button>
        <div class="rail-divider-v"></div>
        <button class="cz-top-btn play" data-act="play" title="Escuchar partitura" aria-label="Escuchar partitura">${ICO.play}</button>
      </div>

      <!-- Riel izquierdo de categorías + panel lateral plegable -->
      <nav class="cz-ed-rail cz-glass" id="czRail" aria-label="Categorías de notación">${buildRail()}</nav>
      <aside class="cz-ed-drawer cz-glass hidden" id="czDrawer" aria-label="Opciones de categoría"></aside>

      <!-- Hoja de partitura tamaño Carta (8.5 × 11) -->
      <div class="full-bleed-canvas">
        <div class="score-folio staffpad-folio cz-ed-letter">
          <div class="folio-header">
            <span class="folio-meta" id="czMeta"></span>
            <div class="folio-title">
              <h2 id="czTitle" contenteditable="true" spellcheck="false" aria-label="Título de la obra"></h2>
              <span id="czSub"></span>
            </div>
            <span class="folio-meta badge-engraving" id="czStatus">✦ Atril</span>
          </div>
          <div class="folio-staff-area staffpad-grid-bg cz-ed-staff" id="czStaff"><div class="cz-ed-svgwrap" id="czSvgWrap"></div></div>
          <div class="folio-footer"><span id="czFootL"></span><span id="czFootR"></span></div>
        </div>
      </div>

      <!-- Barra de Entrada flotante (cristal templado, redimensionable 4 esquinas) -->
      <aside class="cz-ed-entrybar cz-glass" id="czEntryBar" aria-label="Barra de entrada de notas">${buildEntryBar()}</aside>

      <!-- Popover contextual anclado junto a la nota seleccionada -->
      <div class="cz-ed-ctx cz-glass hidden" id="czCtx" role="toolbar" aria-label="Edición rápida de nota"></div>

      <!-- Modales grandes centrados -->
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

      <div class="cz-ed-toast" role="status" aria-live="polite"></div>`;
  }

  // ======================================================================
  // Render de paneles del Atril de Entrada
  // ======================================================================
  function renderRailAndDrawer() {
    $$("[data-rail-tool]").forEach(b => b.classList.toggle("active", !ui.drawer && b.dataset.railTool === ui.tool));
    $$("[data-rail-dr]").forEach(b => b.classList.toggle("active", b.dataset.railDr === ui.drawer));

    const dr = $("#czDrawer");
    if (!ui.drawer) { dr.classList.add("hidden"); return; }

    const loc = selectedLoc(), note = loc ? loc.note : null;
    const titles = { rests: "Silencios", acc: "Alteraciones", artic: "Articulaciones", lines: "Líneas y ligaduras", dyn: "Dinámicas", struct: "Estructura y barras" };
    let body = "";

    if (ui.drawer === "rests") {
      body = `
        <div class="cz-drawer-grid c2">
          <button class="cz-drawer-btn" data-act="rest"><span class="g">𝄽</span><span class="l">Silencio (${DUR_NAME[ui.dur]})</span></button>
          <button class="cz-drawer-btn" data-act="fullRest"><span class="g">𝄻</span><span class="l">Compás completo</span></button>
        </div>
        <p class="cz-ed-hint">También puedes convertir cualquier nota seleccionada en silencio.</p>`;
    } else if (ui.drawer === "acc") {
      body = `
        <div class="cz-drawer-grid">
          <button class="cz-drawer-btn${ui.accArm === "#" ? " active" : ""}" data-act="acc:#"><span class="g">♯</span><span class="l">Sostenido</span></button>
          <button class="cz-drawer-btn${ui.accArm === "b" ? " active" : ""}" data-act="acc:b"><span class="g">♭</span><span class="l">Bemol</span></button>
          <button class="cz-drawer-btn${ui.accArm === "n" ? " active" : ""}" data-act="acc:n"><span class="g">♮</span><span class="l">Becuadro</span></button>
          <button class="cz-drawer-btn${ui.accArm === "##" ? " active" : ""}" data-act="acc:##"><span class="g">𝄪</span><span class="l">Doble sost.</span></button>
          <button class="cz-drawer-btn${ui.accArm === "bb" ? " active" : ""}" data-act="acc:bb"><span class="g">𝄫</span><span class="l">Doble bemol</span></button>
          <button class="cz-drawer-btn" data-act="semi:1"><span class="l">½↑</span><span class="l">Semitono</span></button>
        </div>`;
    } else if (ui.drawer === "artic") {
      body = `
        <div class="cz-drawer-grid">
          ${ARTICULATIONS.map(a => `<button class="cz-drawer-btn${note && note.articulation === a.code ? " active" : ""}" data-act="art:${a.code}"><span class="g">${a.sym}</span><span class="l">${a.label}</span></button>`).join("")}
        </div>
        <p class="cz-ed-hint">Toca una nota en el pentagrama y pulsa una articulación para aplicarla o quitarla.</p>`;
    } else if (ui.drawer === "lines") {
      body = `
        <div class="cz-drawer-grid c2">
          <button class="cz-drawer-btn${note && note.tieNext ? " active" : ""}" data-act="tie"><span class="g">⌒</span><span class="l">Ligadura de valor</span></button>
          <button class="cz-drawer-btn${ui.tuplet === 3 ? " active" : ""}" data-act="tuplet"><span class="g">3</span><span class="l">Tresillo (3:2)</span></button>
          <button class="cz-drawer-btn${note && note.slurStart ? " active" : ""}" data-act="slur:start"><span class="g">╭</span><span class="l">Inicio fraseo</span></button>
          <button class="cz-drawer-btn${note && note.slurEnd ? " active" : ""}" data-act="slur:end"><span class="g">╮</span><span class="l">Fin fraseo</span></button>
        </div>`;
    } else if (ui.drawer === "dyn") {
      body = `
        <div class="cz-drawer-grid c4">
          ${DYNAMICS.map(d => `<button class="cz-drawer-btn${note && note.dynamic === d ? " active" : ""}" data-act="dyn:${d}"><span class="dyn">${d}</span></button>`).join("")}
        </div>
        <p class="cz-ed-hint">Selecciona una nota y elige su matiz dinámico.</p>`;
    } else if (ui.drawer === "struct") {
      const m = measures()[loc ? loc.m : ui.caret.m];
      const bl = m ? m.barline : null;
      body = `
        <div class="cz-drawer-grid c2">
          <button class="cz-drawer-btn" data-act="addMeasure"><span class="g">＋</span><span class="l">Añadir compás</span></button>
          <button class="cz-drawer-btn${bl === "double" ? " active" : ""}" data-act="bar:double"><span class="g">‖</span><span class="l">Doble barra</span></button>
          <button class="cz-drawer-btn${bl === "repeat-begin" ? " active" : ""}" data-act="bar:repeat-begin"><span class="g">𝄆</span><span class="l">Inicio repet.</span></button>
          <button class="cz-drawer-btn${bl === "repeat-end" ? " active" : ""}" data-act="bar:repeat-end"><span class="g">𝄇</span><span class="l">Fin repet.</span></button>
          <button class="cz-drawer-btn${bl === "end" ? " active" : ""}" data-act="bar:end"><span class="g">𝄂</span><span class="l">Barra final</span></button>
          <button class="cz-drawer-btn" data-act="modal:new"><span class="g">𝄞</span><span class="l">Clave / Compás</span></button>
        </div>`;
    }

    dr.innerHTML = `
      <div class="cz-drawer-head">
        <span class="cz-drawer-title">${titles[ui.drawer]}</span>
        <button class="btn-bare-x" data-act="drawer:${ui.drawer}" aria-label="Cerrar panel">✕</button>
      </div>${body}`;
    dr.classList.remove("hidden");
  }

  function renderEntryBar() {
    const eb = $("#czEntryBar");
    eb.classList.toggle("hidden", ui.tool === "select");
    $$(".cz-eb-btn[data-act^='dur:']").forEach(b => b.classList.toggle("active", b.dataset.act === "dur:" + ui.dur));
    $$(".cz-eb-btn[data-act^='voice:']").forEach(b => b.classList.toggle("active", b.dataset.act === "voice:" + ui.voice));
    $$(".cz-eb-btn[data-act^='acc:']").forEach(b => b.classList.toggle("active", !!ui.accArm && b.dataset.act === "acc:" + ui.accArm));
    $(".cz-eb-btn[data-act='dot']").classList.toggle("active", ui.dots > 0);
    $("#czDotLbl").textContent = ui.dots === 2 ? "••" : "•";
    const loc = selectedLoc();
    $(".cz-eb-btn[data-act='rest']").classList.toggle("active", !!(loc && loc.note.rest));
    $(".cz-eb-btn[data-act='tie']").classList.toggle("active", !!(loc && loc.note.tieNext));
    $(".cz-eb-btn[data-act='tuplet']").classList.toggle("active", ui.tuplet === 3 || !!(loc && loc.note.tuplet === 3));
    $(".cz-eb-btn[data-act='chord']").classList.toggle("active", ui.chordMode);
    $(".cz-eb-btn[data-act='touchWrite']").classList.toggle("active", ui.touchWrite);
    $(".cz-eb-btn[data-act='pitchStrip']").classList.toggle("active", ui.pitchStrip);
    $("#czPitchStrip").classList.toggle("hidden", !ui.pitchStrip);

    const m = loc ? loc.m : ui.caret.m, vi = loc ? loc.vi : ui.voice;
    const used = measures()[m] ? M.measureTicks(measures()[m], vi) : 0;
    $("#czEbStatus").textContent = `${VOICE_META[vi].short} · c.${m + 1} (${Math.round(used / M.QUARTER_TICKS * 100) / 100}/${Math.round(capNow() / M.QUARTER_TICKS * 100) / 100})`;
    $("[data-act='undo']").disabled = !undoStack.length;
    $("[data-act='redo']").disabled = !redoStack.length;
  }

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
        ${DUR_ORDER.map(d => `<button class="cz-ctx-btn${n.duration === d ? " active" : ""}" data-act="dur:${d}" title="${DUR_NAME[d]}"><span class="g">${DUR_GLYPH[d]}</span></button>`).join("")}
        <button class="cz-ctx-btn${n.dots ? " active" : ""}" data-act="dot" title="Puntillo">${n.dots === 2 ? "••" : "•"}</button>
        <button class="cz-ctx-btn${n.accidental === "#" ? " active" : ""}" data-act="acc:#"><span class="g">♯</span></button>
        <button class="cz-ctx-btn${n.accidental === "b" ? " active" : ""}" data-act="acc:b"><span class="g">♭</span></button>
        <button class="cz-ctx-btn" data-act="acc:n"><span class="g">♮</span></button>
      </div>
      <div class="cz-ctx-row">
        <button class="cz-ctx-btn" data-act="step:1" title="Subir grado">↑</button>
        <button class="cz-ctx-btn" data-act="step:-1" title="Bajar grado">↓</button>
        <button class="cz-ctx-btn" data-act="oct:1" title="Subir octava">8↑</button>
        <button class="cz-ctx-btn" data-act="oct:-1" title="Bajar octava">8↓</button>
        <button class="cz-ctx-btn${n.tieNext ? " active" : ""}" data-act="tie" title="Ligadura"><span class="g">⌒</span></button>
        <button class="cz-ctx-btn${n.articulation === "a." ? " active" : ""}" data-act="art:a." title="Staccato">·</button>
        <button class="cz-ctx-btn${n.articulation === "a>" ? " active" : ""}" data-act="art:a>" title="Acento">&gt;</button>
        ${vBtns}
        <button class="cz-ctx-btn danger" data-act="delete" title="Borrar">⌫</button>
      </div>`;
    ctx.classList.remove("hidden");

    const sr = lastSvg.getBoundingClientRect();
    const cr = ctx.getBoundingClientRect();
    let left = sr.left + coords.x - cr.width / 2;
    let top = sr.top + coords.y - cr.height - 26;
    if (top < 64) top = sr.top + coords.y + 28;
    left = Math.min(Math.max(12, left), window.innerWidth - cr.width - 12);
    top = Math.min(Math.max(64, top), window.innerHeight - cr.height - 12);
    ctx.style.left = Math.round(left) + "px";
    ctx.style.top = Math.round(top) + "px";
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
          <button class="cz-lib-mini" data-act="dupDoc:${it.id}" title="Duplicar">Duplicar</button>
          <button class="cz-lib-mini danger" data-act="delDoc:${it.id}" title="Eliminar">Eliminar</button>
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

  function syncFolioHeader() {
    const t = $("#czTitle");
    if (document.activeElement !== t) t.textContent = score.metadata.title || "";
    t.style.fontFamily = `"${score.settings.titleFont}", Georgia, serif`;
    $("#czSub").textContent = (score.metadata.composer ? score.metadata.composer + " · " : "") + INSTRUMENTS[score.metadata.instrument].name;
    $("#czSub").style.fontFamily = `"${score.settings.textFont}", Georgia, serif`;
    $("#czMeta").textContent = `${M.keyLabel(score.metadata.key)} • ♩ = ${score.metadata.tempoBpm}`;
    $("#czMeta").style.fontFamily = `"${score.settings.textFont}", Georgia, serif`;
    $("#czFootL").textContent = `Compás ${score.metadata.timeSignature} · ${INSTRUMENTS[score.metadata.instrument].name} · ${saveState}`;

    const curM = measures()[ui.caret.m];
    const activeV = curM ? curM.voices.filter(v => v.notes.length > 0).length : 0;
    $("#czFootR").textContent = VOICE_META[ui.voice].label + (activeV > 1 ? ` · Polifonía (${activeV} voces)` : "");
    const status = $("#czStatus");
    if (status) {
      if (ui.tool === "select") status.textContent = "✦ Selección";
      else if (ui.penDetected) status.textContent = "✦ Stylus · Dedos navegan";
      else if (ui.touchWrite) status.textContent = "✦ Lápiz y Toque";
      else status.textContent = "✦ Lápiz escribe · Dedos navegan";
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
  // Dibujo de la partitura + capa de interacción
  // ======================================================================
  const SVGNS = "http://www.w3.org/2000/svg";
  function svgEl(name, attrs, style) {
    const el = document.createElementNS(SVGNS, name);
    for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (style) Object.assign(el.style, style);
    return el;
  }

  function svgPoint(svg, e) {
    const r = svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  function hitTestStaff(svgX, svgY) {
    const clef = staff().clef;
    const topDia = CLEF_TOP_DIA[clef] ?? 38;
    for (let mi = 0; mi < lastLayout.length; mi++) {
      const info = lastLayout[mi], st = info.stave;
      const sx = st.getX(), sw = st.getWidth();
      if (svgX < sx || svgX > sx + sw) continue;
      const y0 = st.getYForLine(0), y4 = st.getYForLine(4);
      if (svgY < y0 - 46 || svgY > y4 + 46) continue;

      const sp = st.getSpacingBetweenLines();
      const half = Math.max(-8, Math.min(16, Math.round((svgY - y0) / (sp / 2))));
      const dia = topDia - half;
      const step = STEPS[((dia % 7) + 7) % 7];
      const oct = Math.floor(dia / 7);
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

    // Líneas adicionales si la nota fantasma queda fuera del pentagrama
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

    // Cabeza de nota (blanca/redonda hueca, resto rellena)
    const hollow = ui.dur === "w" || ui.dur === "h";
    ghostLayer.appendChild(svgEl("ellipse", {
      cx: x, cy: y, rx: 6.2, ry: 4.4, transform: `rotate(-18 ${x} ${y})`,
      fill: hollow ? "var(--paper-bg)" : accent, "stroke-width": hollow ? 1.8 : 0
    }, { stroke: accent, opacity: 0.58 }));

    // Plica orientativa (salvo redonda)
    if (ui.dur !== "w") {
      const up = VOICE_META[ui.voice].stem > 0 ? half >= 4 : false;
      const sx = up ? x + 5.5 : x - 5.5;
      const sy2 = up ? y - 28 : y + 28;
      ghostLayer.appendChild(svgEl("line", { x1: sx, x2: sx, y1: y, y2: sy2, "stroke-width": 1.5 }, { stroke: accent, opacity: 0.52 }));
    }

    // Alteración armada
    if (ui.accArm) {
      const at = svgEl("text", { x: x - 16, y: y + 4, "font-size": 14, "font-weight": 700 }, { fill: accent, opacity: 0.72 });
      at.textContent = ACC_SYM[ui.accArm] || "";
      ghostLayer.appendChild(at);
    }

    // Etiqueta discreta de altura (ej. F♯5)
    const txt = svgEl("text", { class: "cz-ghost-pill", x: x + 11, y: y - 7 }, { fill: accent, opacity: 0.85 });
    txt.textContent = label;
    ghostLayer.appendChild(txt);
  }

  function stampAtStaff(hit, source) {
    if (!hit) return;
    ensureMeasures(hit.mi + 1);
    const vi = ui.voice;
    const list = readNotesOf(hit.mi, vi);

    // En modo acorde, apila sobre la última nota del compás si existe
    if (ui.chordMode && list.length && !list[list.length - 1].rest) {
      const target = list[list.length - 1];
      if (!target.keys.includes(hit.key)) {
        pushHistory();
        target.keys = M.sortKeys([...target.keys, hit.key]);
        ui.accArm = null;
        target.keys.forEach(k => previewTone(M.keyToMidi(k)));
        return render();
      }
      return;
    }

    ui.sel = null;
    ui.caret = { m: hit.mi, i: list.length };
    const note = makeNoteObj({ key: hit.key, tuplet: ui.tuplet, source });
    if (!insertAtCaret(note)) return;
    previewTone(M.keyToMidi(hit.key));
    render();
  }

  function renderScore() {
    const count = displayCount();
    ensureMeasures(count);
    const accent = css("--accent") || "#7a1c32";
    const ink = css("--paper-ink") || "#1a1512";
    const { svg, layout } = CzEngrave.render($("#czSvgWrap"), score, {
      count, sel: ui.sel, ink, accent, colorVoices: ui.colorVoices
    });
    lastSvg = svg; lastLayout = layout;

    layout.forEach((info, mi) => {
      const st = info.stave;
      const top = st.getYForLine(0) - 36, h = st.getYForLine(4) - st.getYForLine(0) + 72;
      svg.appendChild(svgEl("rect", { x: st.getX(), y: top, width: st.getWidth(), height: h, fill: "transparent", "data-m": mi }, { cursor: ui.tool === "notes" ? "crosshair" : "default" }));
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

    // Capa de nota fantasma (encima de los pentagramas, pointer-events: none)
    const ghostLayer = svgEl("g", { class: "cz-ghost-layer" });
    svg.appendChild(ghostLayer);

    if (!ui.sel && ui.tool === "notes" && layout[ui.caret.m]) {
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

    // ---- Pointer Events API: "El lápiz escribe; los dedos navegan" ----
    let touchDown = null;

    svg.addEventListener("pointermove", e => {
      if (ui.tool !== "notes") return;
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      if (e.target && e.target.dataset && e.target.dataset.id && !ui.chordMode) {
        ghostLayer.innerHTML = "";
        return;
      }
      const pt = svgPoint(svg, e);
      renderGhost(ghostLayer, hitTestStaff(pt.x, pt.y));
    });

    svg.addEventListener("pointerleave", () => { ghostLayer.innerHTML = ""; });
    svg.addEventListener("pointercancel", () => { ghostLayer.innerHTML = ""; touchDown = null; });

    svg.addEventListener("pointerdown", e => {
      const targetId = e.target && e.target.dataset ? e.target.dataset.id : null;
      const targetM = e.target && e.target.dataset ? e.target.dataset.m : undefined;

      // 1. STYLUS (pen): escribe directamente con rechazo de palma nativo
      if (e.pointerType === "pen") {
        if (!ui.penDetected) { ui.penDetected = true; syncFolioHeader(); }
        e.preventDefault();
        if (targetId && !ui.chordMode) return select(targetId);
        if (ui.tool === "notes") {
          const pt = svgPoint(svg, e);
          const hit = hitTestStaff(pt.x, pt.y);
          if (hit) return stampAtStaff(hit, "stylus");
        }
        if (targetM !== undefined) {
          const m = +targetM;
          ensureMeasures(m + 1);
          ui.sel = null; ui.caret = { m, i: readNotesOf(m, ui.voice).length };
          return render();
        }
        return;
      }

      // 2. RATÓN (escritorio): se comporta como lápiz en modo Notas para editar/probar
      if (e.pointerType === "mouse") {
        if (e.button !== 0) return;
        if (targetId && !ui.chordMode) return select(targetId);
        if (ui.tool === "notes") {
          const pt = svgPoint(svg, e);
          const hit = hitTestStaff(pt.x, pt.y);
          if (hit) return stampAtStaff(hit, "keyboard");
        }
        if (targetM !== undefined) {
          const m = +targetM;
          ensureMeasures(m + 1);
          ui.sel = null; ui.caret = { m, i: readNotesOf(m, ui.voice).length };
          return render();
        }
        return;
      }

      // 3. DEDO (touch): NUNCA bloquea scroll/zoom nativo; solo registra un tap limpio
      if (e.pointerType === "touch") {
        touchDown = { x: e.clientX, y: e.clientY, t: Date.now(), targetId, targetM };
      }
    });

    svg.addEventListener("pointerup", e => {
      if (e.pointerType !== "touch" || !touchDown) return;
      const dist = Math.hypot(e.clientX - touchDown.x, e.clientY - touchDown.y);
      const dt = Date.now() - touchDown.t;
      const info = touchDown;
      touchDown = null;
      // Si hubo arrastre (> 8px) o pulsación larga, fue navegación (scroll/zoom): no hacer nada
      if (dist > 8 || dt > 340) return;

      if (info.targetId && !ui.chordMode) return select(info.targetId);
      if (ui.touchWrite && ui.tool === "notes") {
        const pt = svgPoint(svg, e);
        const hit = hitTestStaff(pt.x, pt.y);
        if (hit) return stampAtStaff(hit, "keyboard");
      }
      if (info.targetM !== undefined) {
        const m = +info.targetM;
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
    renderRailAndDrawer();
    renderEntryBar();
    renderContextPopover();
    updateJson();
    scheduleAutoSave();
  }

  // ======================================================================
  // Barra de Entrada: arrastre + redimensionado fluido desde las 4 esquinas
  // ======================================================================
  function bindEntryBarGestures() {
    const eb = $("#czEntryBar"), grip = $("#czEbGrip");
    const BASE_W = 720, MIN_W = 300;

    function clampEB() {
      const r = eb.getBoundingClientRect();
      const maxW = Math.min(960, window.innerWidth - 16);
      if (r.width > maxW) {
        eb.style.width = maxW + "px";
        eb.style.setProperty("--eb-s", Math.max(0.78, Math.min(1.3, maxW / BASE_W)).toFixed(3));
      }
      if (eb.classList.contains("free-pos")) {
        const rr = eb.getBoundingClientRect();
        const x = Math.min(Math.max(8, rr.left), Math.max(8, window.innerWidth - rr.width - 8));
        const y = Math.min(Math.max(58, rr.top), Math.max(58, window.innerHeight - rr.height - 8));
        eb.style.left = x + "px"; eb.style.top = y + "px";
      }
    }

    let drag = null;
    on(grip, "pointerdown", e => {
      const r = eb.getBoundingClientRect();
      eb.classList.add("free-pos");
      eb.style.left = r.left + "px"; eb.style.top = r.top + "px"; eb.style.bottom = "auto";
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, w: r.width, h: r.height };
      grip.setPointerCapture(e.pointerId);
    });
    on(grip, "pointermove", e => {
      if (!drag) return;
      eb.style.left = Math.min(Math.max(8, e.clientX - drag.dx), Math.max(8, window.innerWidth - drag.w - 8)) + "px";
      eb.style.top = Math.min(Math.max(58, e.clientY - drag.dy), Math.max(58, window.innerHeight - drag.h - 8)) + "px";
    });
    const endDrag = () => { drag = null; };
    on(grip, "pointerup", endDrag); on(grip, "pointercancel", endDrag);

    let rz = null;
    eb.querySelectorAll(".cz-kp-rz").forEach(handle => {
      on(handle, "pointerdown", e => {
        e.stopPropagation();
        const r = eb.getBoundingClientRect();
        eb.classList.add("free-pos", "resizing");
        eb.style.left = r.left + "px"; eb.style.top = r.top + "px"; eb.style.bottom = "auto";
        rz = { dir: handle.dataset.rz, startX: e.clientX, startY: e.clientY, startW: r.width, right: r.right, bottom: r.bottom };
        handle.setPointerCapture(e.pointerId);
      });
      on(handle, "pointermove", e => {
        if (!rz) return;
        const fromLeft = rz.dir.includes("w"), fromTop = rz.dir.includes("n");
        const dx = fromLeft ? -(e.clientX - rz.startX) : (e.clientX - rz.startX);
        const dy = fromTop ? -(e.clientY - rz.startY) : (e.clientY - rz.startY);
        const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy * 1.4;
        const maxW = Math.min(960, window.innerWidth - 16);
        const newW = Math.min(maxW, Math.max(MIN_W, rz.startW + delta));
        const scale = Math.max(0.80, Math.min(1.28, newW / BASE_W));
        eb.style.width = Math.round(newW) + "px";
        eb.style.setProperty("--eb-s", scale.toFixed(3));
        if (fromLeft) eb.style.left = Math.round(Math.max(8, rz.right - newW)) + "px";
        if (fromTop) eb.style.top = Math.round(Math.max(58, rz.bottom - eb.getBoundingClientRect().height)) + "px";
      });
      const endRz = () => { if (!rz) return; rz = null; eb.classList.remove("resizing"); clampEB(); };
      on(handle, "pointerup", endRz); on(handle, "pointercancel", endRz);
    });

    on(window, "resize", clampEB);
  }

  // ======================================================================
  // Eventos generales + Presets de atajos (Sibelius / Dorico / Cadenza)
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
      const b = e.target.closest("[data-act]");
      if (b && !b.disabled) dispatch(b.dataset.act);
    });

    on(document, "pointerdown", e => {
      if (ui.drawer && !e.target.closest("#czDrawer") && !e.target.closest("#czRail")) {
        ui.drawer = null; renderRailAndDrawer();
      }
    });

    on(root, "change", e => {
      if (e.target.id === "czImportFile") { handleImportJsonFile(e.target.files[0]); return; }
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

    // Reposicionar popover contextual al hacer scroll en la hoja
    on($(".full-bleed-canvas"), "scroll", () => { if (ui.sel) renderContextPopover(); }, { passive: true });

    on(document, "keydown", e => {
      if (!visible()) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable) return;
      const k = e.key;
      if (k === "Escape") {
        if (ui.modal) return closeModal();
        if (ui.drawer) { ui.drawer = null; return renderRailAndDrawer(); }
        return dispatch("deselect");
      }
      if (ui.modal) return;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "y") { e.preventDefault(); return redo(); }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k.toLowerCase() === "j") { e.preventDefault(); return toggleModal("json"); }
      if (e.altKey && !e.ctrlKey && !e.metaKey && ["1", "2", "3", "4"].includes(k)) {
        e.preventDefault(); return dispatch("voice:" + (+k - 1));
      }
      if ((e.ctrlKey || e.metaKey) && (k === "ArrowUp" || k === "ArrowDown")) {
        e.preventDefault(); return dispatch(k === "ArrowUp" ? "oct:1" : "oct:-1");
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      const preset = SHORTCUT_PRESETS[score.settings.shortcutPreset || "sibelius"];
      if (preset.durs[k]) return dispatch("dur:" + preset.durs[k]);
      if (k.toLowerCase() === preset.rest.toLowerCase()) return dispatch("rest");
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

    bindEntryBarGestures();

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
    currentDocMeta = { category: "created", createdAt: Date.now() };
    ui.tool = "notes"; ui.drawer = null; ui.sel = null; ui.voice = 0; ui.caret = { m: 0, i: 0 };
    ui.modal = null; ui.playing = false; ui.dots = 0; ui.tuplet = null; ui.chordMode = false;
    undoStack.length = 0; redoStack.length = 0;
    buildDOM();
    bindEvents();
    render();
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
    cleanups.splice(0).forEach(fn => fn());
    if (root) root.innerHTML = "";
    root = null;
  }

  return { mount, unmount, getScore: () => score, dispatch, ui };
})();
