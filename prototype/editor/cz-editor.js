/* ==========================================================================
   Cadenza Staff Editor — MÓDULO DEL EDITOR
   Uso:  CzEditor.mount(document.getElementById("mode-editor"));
   Construye toda su interfaz dentro del contenedor recibido (barra superior,
   folio, popovers, keypad) y se limpia con CzEditor.unmount().
   Depende de: CzModel, CzEngrave, VexFlow y de los tokens/clases de Cadenza.
   ========================================================================== */
const CzEditor = (() => {
  const M = CzModel;
  const { STEPS, DUR_NAME, ACC_SYM, REST_KEY, CLEF_REF, INSTRUMENTS, KEY_FIFTHS } = M;

  const ICO = {
    undo: '<svg viewBox="0 0 24 24" class="v-ico"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5v0a5.5 5.5 0 0 1-5.5 5.5H11"/></svg>',
    redo: '<svg viewBox="0 0 24 24" class="v-ico"><path d="m15 14 5-5-5-5"/><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5v0A5.5 5.5 0 0 0 9.5 20H13"/></svg>',
    play: '<svg viewBox="0 0 24 24" class="v-ico"><polygon points="5 3 19 12 5 21 5 3" fill="currentColor"/></svg>',
    stop: '<svg viewBox="0 0 24 24" class="v-ico"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>',
    more: '<svg viewBox="0 0 24 24" class="v-ico"><circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/></svg>',
    wedge: '<svg viewBox="0 0 24 24" class="v-ico wedge"><polyline points="6 9 12 15 18 9"/></svg>',
    close: "✕"
  };

  let root = null;
  let score = null;
  const ui = { dur: "q", dot: false, accArm: null, caret: { m: 0, i: 0 }, sel: null, colorVoices: false, playing: false, popover: null };
  const undoStack = [], redoStack = [];
  const cleanups = [];

  const $ = sel => root.querySelector(sel);
  const $$ = sel => Array.from(root.querySelectorAll(sel));
  const css = name => getComputedStyle(document.body).getPropertyValue(name).trim();
  function on(target, type, fn, opts) { target.addEventListener(type, fn, opts); cleanups.push(() => target.removeEventListener(type, fn, opts)); }

  // ======================================================================
  // Acceso al modelo
  // ======================================================================
  const staff = () => score.staves[0];
  const measures = () => staff().measures;
  const notesOf = m => measures()[m].voices[0].notes;
  const capNow = () => M.capacity(score.metadata.timeSignature);
  const visible = () => root && root.classList.contains("active");

  function ensureMeasures(count) {
    const ms = measures();
    while (ms.length < count) ms.push(M.emptyMeasure(ms.length + 1));
  }
  function displayCount() {
    const mps = score.settings.measuresPerSystem;
    let last = -1;
    measures().forEach((m, i) => { if (m.voices[0].notes.length) last = i; });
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
    ui.caret.i = Math.min(ui.caret.i, notesOf(ui.caret.m).length);
  }
  function undo() { if (!undoStack.length) return; redoStack.push(snapshot()); restore(undoStack.pop()); render(); }
  function redo() { if (!redoStack.length) return; undoStack.push(snapshot()); restore(redoStack.pop()); render(); }

  function findNote(id) {
    const ms = measures();
    for (let m = 0; m < ms.length; m++) {
      const notes = ms[m].voices[0].notes;
      for (let i = 0; i < notes.length; i++) if (notes[i].id === id) return { m, i, note: notes[i] };
    }
    return null;
  }
  function flatNotes() {
    const out = [];
    measures().forEach((ms, m) => ms.voices[0].notes.forEach((note, i) => out.push({ m, i, note })));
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
  // Edición
  // ======================================================================
  function referenceDiatonic() {
    const loc = selectedLoc();
    if (loc && !loc.note.rest) return M.diatonic(loc.note.keys[0]);
    const flat = flatNotes();
    let before = 0;
    for (let m = 0; m < ui.caret.m; m++) before += notesOf(m).length;
    before += ui.caret.i;
    for (let k = Math.min(before, flat.length) - 1; k >= 0; k--) if (!flat[k].note.rest) return M.diatonic(flat[k].note.keys[0]);
    return M.diatonic(CLEF_REF[staff().clef]);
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
  const fits = m => M.measureTicks(measures()[m]) <= capNow() + 1e-9;

  function insertAtCaret(note) {
    const { m, i } = ui.caret;
    ensureMeasures(m + 1);
    const cap = capNow();
    const used = M.measureTicks(measures()[m]);
    if (used + M.noteTicks(note) > cap + 1e-9) {
      toast(`No cabe en el compás ${m + 1}: quedan ${Math.max(0, cap - used) / 16} tiempos de negra.`);
      return false;
    }
    pushHistory();
    notesOf(m).splice(i, 0, note);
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

  function actDuration(d) {
    const loc = selectedLoc();
    ui.dur = d;
    if (loc) {
      const old = loc.note.duration;
      loc.note.duration = d;
      const ok = fits(loc.m);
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
      const ok = fits(loc.m), nv = loc.note.dots;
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
      notesOf(loc.m).splice(loc.i, 1);
      ui.caret = { m: loc.m, i: loc.i }; ui.sel = null;
    } else {
      const { m, i } = ui.caret;
      if (i > 0) { pushHistory(); notesOf(m).splice(i - 1, 1); ui.caret.i = i - 1; }
      else if (m > 0 && notesOf(m - 1).length) { pushHistory(); notesOf(m - 1).pop(); ui.caret = { m: m - 1, i: notesOf(m - 1).length }; }
    }
    render();
  }
  function select(id) {
    ui.sel = id;
    const loc = findNote(id);
    if (loc) {
      ui.caret = { m: loc.m, i: loc.i + 1 };
      ui.dur = loc.note.duration; ui.dot = !!loc.note.dots;
      if (!loc.note.rest) previewTone(M.keyToMidi(loc.note.keys[0]));
    }
    render();
  }
  function caretAfter(m, i) {
    if (i >= notesOf(m).length && M.measureTicks(measures()[m]) >= capNow() - 1e-9) { ensureMeasures(m + 2); ui.caret = { m: m + 1, i: 0 }; }
    else ui.caret = { m, i };
  }
  function actLeft() {
    const flat = flatNotes(), loc = selectedLoc();
    let idx;
    if (loc) idx = flat.findIndex(f => f.note.id === loc.note.id) - 1;
    else { let before = 0; for (let m = 0; m < ui.caret.m; m++) before += notesOf(m).length; idx = before + ui.caret.i - 1; }
    if (idx >= 0) select(flat[idx].note.id);
  }
  function actRight() {
    const flat = flatNotes(), loc = selectedLoc();
    if (!loc) return;
    const idx = flat.findIndex(f => f.note.id === loc.note.id) + 1;
    if (idx < flat.length) select(flat[idx].note.id);
    else { ui.sel = null; caretAfter(loc.m, loc.i + 1); render(); }
  }
  function actMeasure(dir) {
    const m = Math.max(0, ui.caret.m + dir);
    ensureMeasures(m + 1);
    ui.sel = null; ui.caret = { m, i: notesOf(m).length };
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
      case "pop": return togglePopover(arg);
      case "newScore": pushHistory(); score = M.createEmptyScore(); ui.sel = null; ui.caret = { m: 0, i: 0 }; closePopover(); return render();
      case "example": pushHistory(); score = M.exampleScore(); ui.sel = null; ui.caret = { m: 3, i: 0 }; closePopover(); return render();
    }
  }

  // ======================================================================
  // Audio local (Web Audio API)
  // ======================================================================
  let audioCtx = null, playTimer = null;
  function getAudio() {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === "suspended") audioCtx.resume();
    return audioCtx;
  }
  function tone(midi, start, dur) {
    const ac = getAudio();
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = "triangle"; o.frequency.value = 440 * Math.pow(2, (midi - 69) / 12);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.exponentialRampToValueAtTime(0.28, start + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, start + Math.max(0.08, dur));
    o.connect(g).connect(ac.destination);
    o.start(start); o.stop(start + Math.max(0.08, dur) + 0.02);
  }
  function previewTone(midi) {
    if (score.settings.previewSound === false) return;
    try { tone(midi, getAudio().currentTime, 0.35); } catch (e) { /* sin audio */ }
  }
  function togglePlay() {
    if (ui.playing) return stopPlay();
    const secPerTick = 60 / (score.metadata.tempoBpm * score.settings.playbackSpeed / 100) / 16;
    const ac = getAudio();
    let t = ac.currentTime + 0.1;
    flatNotes().forEach(({ note }) => {
      const d = M.noteTicks(note) * secPerTick;
      if (!note.rest) tone(M.keyToMidi(note.keys[0]), t, d * 0.95);
      t += d;
    });
    ui.playing = true; syncPlayButton();
    playTimer = setTimeout(stopPlay, (t - ac.currentTime) * 1000 + 300);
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
    b.innerHTML = (ui.playing ? ICO.stop : ICO.play) + `<span>${ui.playing ? "Detener" : "Escuchar"}</span>`;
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

  function buildScorePopover() {
    const instOpts = Object.keys(INSTRUMENTS).map(k => opt(k, INSTRUMENTS[k].name)).join("");
    const clefOpts = M.CLEFS.map(([v, l]) => opt(v, l)).join("");
    const tsOpts = M.TIME_SIGNATURES.map(v => opt(v, v)).join("");
    const keyOpts = Object.keys(KEY_FIFTHS).map(k => opt(k, M.keyLabel(k))).join("");
    const mpsOpts = [1, 2, 3, 4, 5, 6].map(v => opt(v, v)).join("");
    const sysOpts = [1, 2, 3, 4, 5, 6, 8].map(v => opt(v, v)).join("");
    const tfOpts = M.TITLE_FONTS.map(v => opt(v, v)).join("");
    const xfOpts = M.TEXT_FONTS.map(v => opt(v, v)).join("");
    return `
      <div class="cz-ed-pop-head">
        <span class="cz-ed-pop-title">Partitura</span>
        <button class="btn-bare-x" data-act="pop:" aria-label="Cerrar">✕</button>
      </div>
      <div class="glass-pill mode-segmented cz-ed-tabs" role="tablist">
        <button class="seg-btn active" data-tab="pieza" role="tab">Pieza</button>
        <button class="seg-btn" data-tab="pagina" role="tab">Página</button>
        <button class="seg-btn" data-tab="sonido" role="tab">Sonido</button>
        <button class="seg-btn" data-tab="texto" role="tab">Texto</button>
      </div>
      <div class="cz-ed-pane active" data-pane="pieza">
        ${fieldText("title", "Título")}
        ${fieldText("composer", "Compositor")}
        ${fieldSelect("instrument", "Instrumento", instOpts)}
        <div class="cz-ed-row2">${fieldSelect("clef", "Clave", clefOpts)}${fieldSelect("timeSignature", "Compás", tsOpts)}</div>
        <div class="cz-ed-row2">${fieldSelect("key", "Armadura", keyOpts)}${fieldText("tempoBpm", "Tempo (♩ =)", "number", 'min="30" max="240" inputmode="numeric"')}</div>
      </div>
      <div class="cz-ed-pane" data-pane="pagina">
        <div class="cz-ed-row2">${fieldSelect("mps", "Compases por sistema", mpsOpts)}${fieldSelect("systems", "Sistemas (mínimo)", sysOpts)}</div>
        <span class="cz-ed-label">Vista de edición</span>
        <label class="cz-ed-switch"><input type="checkbox" data-set="colorVoices" /> Colorear voces (solo al editar)</label>
        <p class="cz-ed-hint">Los colores no se imprimen ni se exportan: la partitura final siempre sale en tinta.</p>
      </div>
      <div class="cz-ed-pane" data-pane="sonido">
        ${fieldText("speed", "Velocidad de reproducción (%)", "number", 'min="25" max="200" step="5" inputmode="numeric"')}
        <label class="cz-ed-switch"><input type="checkbox" data-set="previewSound" /> Sonar cada nota al escribirla</label>
      </div>
      <div class="cz-ed-pane" data-pane="texto">
        ${fieldSelect("titleFont", "Fuente de títulos", tfOpts)}
        ${fieldSelect("textFont", "Fuente de textos", xfOpts)}
        <p class="cz-ed-hint">Afecta al título del folio y a la numeración de compases.</p>
      </div>`;
  }

  function buildKeypad() {
    const b = (act, g, l, title, cls = "g") => `<button class="cz-ed-kp-btn" data-act="${act}" title="${title}" aria-label="${title}"><span class="${cls}">${g}</span><span class="l">${l}</span></button>`;
    return `
      <div class="cz-ed-kp-head" id="czKpHead">
        <span class="cz-ed-kp-title">Keypad</span>
        <span class="cz-ed-kp-status" id="czKpStatus"></span>
        <button class="bar-icon-btn" id="czKpCollapse" title="Plegar / desplegar" aria-label="Plegar keypad">${ICO.wedge}</button>
      </div>
      <div class="cz-ed-kp-body">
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
        <div class="cz-ed-kp-row c4">
          ${b("step:1", "↑", "Grado", "Subir un grado (↑)")}${b("step:-1", "↓", "Grado", "Bajar un grado (↓)")}
          ${b("semi:1", "½↑", "Semitono", "Subir un semitono")}${b("semi:-1", "½↓", "Semitono", "Bajar un semitono")}
        </div>
        <div class="cz-ed-kp-row c4">
          ${b("oct:1", "8↑", "Octava", "Subir octava (Mayús+↑)")}${b("oct:-1", "8↓", "Octava", "Bajar octava (Mayús+↓)")}
          ${b("measure:-1", "‹", "Compás", "Compás anterior")}${b("measure:1", "›", "Compás", "Compás siguiente")}
        </div>
        <div class="cz-ed-kp-row c4">
          ${b("left", "◀", "Nota", "Nota anterior (←)")}${b("right", "▶", "Nota", "Nota siguiente (→)")}
          <button class="cz-ed-kp-btn danger" data-act="delete" title="Borrar (Supr)" aria-label="Borrar"><span class="g">⌫</span><span class="l">Borrar</span></button>
          ${b("deselect", "✕", "Esc", "Deseleccionar (Esc)")}
        </div>
      </div>`;
  }

  function buildDOM() {
    root.innerHTML = `
      <div class="glass-pill floating-bottom-bar staffpad-dock cz-ed-dock" role="toolbar" aria-label="Herramientas del editor">
        <button class="bar-icon-btn" data-act="undo" title="Deshacer (Ctrl+Z)" aria-label="Deshacer">${ICO.undo}</button>
        <button class="bar-icon-btn" data-act="redo" title="Rehacer (Ctrl+Y)" aria-label="Rehacer">${ICO.redo}</button>
        <div class="rail-divider-v"></div>
        <button class="bar-token-btn" data-act="pop:score" data-pop-btn="score" aria-haspopup="dialog" aria-label="Ajustes de la partitura"><span>Partitura</span>${ICO.wedge}</button>
        <button class="bar-icon-btn" data-act="pop:menu" data-pop-btn="menu" aria-haspopup="menu" title="Más opciones" aria-label="Más opciones">${ICO.more}</button>
        <button class="bar-pill-cta play" data-act="play">${ICO.play}<span>Escuchar</span></button>
      </div>

      <div class="full-bleed-canvas">
        <div class="score-folio staffpad-folio">
          <div class="folio-header">
            <span class="folio-meta" id="czMeta"></span>
            <div class="folio-title">
              <h2 id="czTitle" contenteditable="true" spellcheck="false" aria-label="Título de la obra"></h2>
              <span id="czSub"></span>
            </div>
            <span class="folio-meta badge-engraving" id="czStatus">✦ Editor · Edición</span>
          </div>
          <div class="folio-staff-area staffpad-grid-bg cz-ed-staff" id="czStaff"><div class="cz-ed-svgwrap" id="czSvgWrap"></div></div>
          <div class="folio-footer"><span id="czFootL"></span><span>Voz 1</span></div>
        </div>
      </div>

      <div class="cz-ed-popover hidden" id="czPopScore" role="dialog" aria-label="Ajustes de la partitura">${buildScorePopover()}</div>
      <div class="cz-ed-popover hidden" id="czPopMenu" role="menu" aria-label="Más opciones" style="width:min(280px,calc(100vw - 24px))">
        <div class="cz-ed-menu">
          <button role="menuitem" data-act="example">Cargar partitura de ejemplo</button>
          <button role="menuitem" data-act="newScore">Partitura nueva</button>
          <button role="menuitem" data-act="pop:json">Ver modelo de datos (JSON)</button>
        </div>
      </div>
      <div class="cz-ed-popover wide hidden" id="czPopJson" role="dialog" aria-label="Modelo de datos">
        <div class="cz-ed-pop-head"><span class="cz-ed-pop-title">Cadenza Music Model</span><button class="btn-bare-x" data-act="pop:" aria-label="Cerrar">✕</button></div>
        <div class="cz-ed-hint" id="czSources"></div>
        <div class="cz-ed-json" id="czJson"></div>
      </div>

      <aside class="cz-ed-keypad" id="czKeypad" aria-label="Keypad de notas">${buildKeypad()}</aside>
      <div class="cz-ed-toast" role="status" aria-live="polite"></div>`;
  }

  // ======================================================================
  // Popovers
  // ======================================================================
  const POP_IDS = { score: "czPopScore", menu: "czPopMenu", json: "czPopJson" };
  function closePopover() {
    ui.popover = null;
    $$(".cz-ed-popover").forEach(p => p.classList.add("hidden"));
    $$("[data-pop-btn]").forEach(b => b.classList.remove("open"));
  }
  function togglePopover(name) {
    if (!name || ui.popover === name) return closePopover();
    closePopover();
    ui.popover = name;
    document.getElementById(POP_IDS[name]).classList.remove("hidden");
    const btn = $(`[data-pop-btn="${name}"]`);
    if (btn) btn.classList.add("open");
    if (name === "json") updateJson();
    syncSettings();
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
  }

  function updateKeypad() {
    $$(".cz-ed-kp-btn[data-act^='dur:']").forEach(b => b.classList.toggle("active", b.dataset.act === "dur:" + ui.dur));
    $$(".cz-ed-kp-btn[data-act^='acc:']").forEach(b => b.classList.toggle("active", !!ui.accArm && b.dataset.act === "acc:" + ui.accArm));
    $(".cz-ed-kp-btn[data-act='dot']").classList.toggle("active", ui.dot);
    const loc = selectedLoc();
    $(".cz-ed-kp-btn[data-act='rest']").classList.toggle("active", !!(loc && loc.note.rest));
    const m = loc ? loc.m : ui.caret.m;
    const used = measures()[m] ? M.measureTicks(measures()[m]) : 0;
    const fig = DUR_NAME[ui.dur] + (ui.dot ? " con puntillo" : "") + (ui.accArm ? " · " + ACC_SYM[ui.accArm] : "");
    $("#czKpStatus").innerHTML = `${fig}<br>${loc ? "Nota seleccionada" : "Entrada"} · Compás ${m + 1}: ${used / 16}/${capNow() / 16}`;
    $("[data-act='undo']").disabled = !undoStack.length;
    $("[data-act='redo']").disabled = !redoStack.length;
  }

  function updateJson() {
    if (ui.popover !== "json") return;
    $("#czJson").textContent = JSON.stringify(score, null, 2);
    const counts = {};
    flatNotes().forEach(f => counts[f.note.provenance.source] = (counts[f.note.provenance.source] || 0) + 1);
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

  function renderScore() {
    const count = displayCount();
    ensureMeasures(count);
    const accent = css("--accent") || "#7a1c32";
    const ink = css("--paper-ink") || "#1a1512";
    const voiceColors = ui.colorVoices ? [accent] : null;     // Fase C ampliará a 4 voces
    const { svg, layout } = CzEngrave.render($("#czSvgWrap"), score, { count, sel: ui.sel, ink, accent, voiceColors });

    layout.forEach((info, mi) => {
      const st = info.stave;
      const top = st.getYForLine(0) - 22, h = st.getYForLine(4) - st.getYForLine(0) + 44;
      svg.appendChild(svgEl("rect", { x: st.getX(), y: top, width: st.getWidth(), height: h, fill: "transparent", "data-m": mi }, { cursor: "text" }));
      if (info.over > 0) {
        const t = svgEl("text", { x: st.getX() + 6, y: st.getYForLine(4) + 30, "font-size": 11, "font-weight": 600 }, { fill: "var(--accent)" });
        t.textContent = "⚠ excede el compás";
        svg.appendChild(t);
      }
    });
    layout.forEach(info => {
      const st = info.stave;
      info.ids.forEach((id, k) => {
        const isSel = ui.sel === id;
        svg.appendChild(svgEl("rect", {
          x: info.xs[k] - 11, y: st.getYForLine(0) - 22, width: 26, height: st.getYForLine(4) - st.getYForLine(0) + 44, rx: 6, "data-id": id
        }, { fill: isSel ? "color-mix(in srgb, var(--accent) 14%, transparent)" : "transparent", cursor: "pointer" }));
      });
    });

    if (!ui.sel && layout[ui.caret.m]) {
      const info = layout[ui.caret.m], st = info.stave;
      let cx;
      if (!info.xs.length) cx = st.getNoteStartX() + 8;
      else if (ui.caret.i < info.xs.length) cx = info.xs[ui.caret.i] - 12;
      else cx = Math.min(info.xs[info.xs.length - 1] + 26, st.getX() + st.getWidth() - 6);
      svg.appendChild(svgEl("line", {
        class: "cz-ed-caret", x1: cx, x2: cx, y1: st.getYForLine(0) - 10, y2: st.getYForLine(4) + 10, "stroke-width": 2.5, "stroke-linecap": "round"
      }, { stroke: "var(--accent)" }));
    }

    svg.addEventListener("click", e => {
      const t = e.target;
      if (t.dataset && t.dataset.id) return select(t.dataset.id);
      if (t.dataset && t.dataset.m !== undefined) {
        const m = +t.dataset.m;
        ensureMeasures(m + 1);
        ui.sel = null; ui.caret = { m, i: notesOf(m).length };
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
  // Eventos
  // ======================================================================
  function bindEvents() {
    on(root, "click", e => {
      const tab = e.target.closest("[data-tab]");
      if (tab) {
        $$("[data-tab]").forEach(t => t.classList.toggle("active", t === tab));
        $$("[data-pane]").forEach(p => p.classList.toggle("active", p.dataset.pane === tab.dataset.tab));
        return;
      }
      const b = e.target.closest("[data-act]");
      if (b && !b.disabled) dispatch(b.dataset.act);
    });

    // Ajustes: cada cambio es una acción deshacible
    on(root, "change", e => {
      const el = e.target.closest("[data-set]");
      if (!el) return;
      pushHistory();
      applySetting(el.dataset.set, el.type === "checkbox" ? el.checked : el.value);
      render();
    });

    // Título editable en el folio
    const title = $("#czTitle");
    on(title, "keydown", e => { if (e.key === "Enter") { e.preventDefault(); title.blur(); } e.stopPropagation(); });
    on(title, "blur", () => {
      const v = title.textContent.trim() || "Sin título";
      if (v !== score.metadata.title) { pushHistory(); score.metadata.title = v; }
      render();
    });

    // Cerrar popovers al tocar fuera o con Esc
    on(document, "pointerdown", e => {
      if (!ui.popover) return;
      if (e.target.closest(".cz-ed-popover") || e.target.closest("[data-pop-btn]")) return;
      closePopover();
    });

    on(document, "keydown", e => {
      if (!visible()) return;
      if (/^(INPUT|SELECT|TEXTAREA)$/.test(e.target.tagName) || e.target.isContentEditable) return;
      const k = e.key;
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "z") { e.preventDefault(); return e.shiftKey ? redo() : undo(); }
      if ((e.ctrlKey || e.metaKey) && k.toLowerCase() === "y") { e.preventDefault(); return redo(); }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && k.toLowerCase() === "j") { e.preventDefault(); return togglePopover("json"); }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (k === "Escape") { if (ui.popover) return closePopover(); return dispatch("deselect"); }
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

    // Keypad: arrastrar y plegar
    const kp = $("#czKeypad"), head = $("#czKpHead");
    let drag = null;
    on(head, "pointerdown", e => {
      if (e.target.closest("#czKpCollapse")) return;
      const r = kp.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      kp.style.left = r.left + "px"; kp.style.top = r.top + "px"; kp.style.bottom = "auto";
      head.setPointerCapture(e.pointerId);
    });
    on(head, "pointermove", e => {
      if (!drag) return;
      kp.style.left = Math.min(Math.max(0, e.clientX - drag.dx), window.innerWidth - 60) + "px";
      kp.style.top = Math.min(Math.max(0, e.clientY - drag.dy), window.innerHeight - 50) + "px";
    });
    const endDrag = () => { drag = null; };
    on(head, "pointerup", endDrag); on(head, "pointercancel", endDrag);
    on($("#czKpCollapse"), "click", () => kp.classList.toggle("collapsed"));

    // Reajuste al cambiar el tamaño de la ventana y al cambiar de paleta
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
    ui.sel = null; ui.caret = { m: 0, i: 0 }; ui.popover = null; ui.playing = false;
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
