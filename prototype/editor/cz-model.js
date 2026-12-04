/* ==========================================================================
   Cadenza Staff Editor — MODELO (Cadenza Music Model v1.0)
   PPQ = 96 ticks por negra (384 por redonda): todas las figuras, puntillos,
   dobles puntillos y tresillos son enteros exactos sin error de redondeo.
   Sin dependencias de DOM ni de VexFlow.
   ========================================================================== */
const CzModel = (() => {
  const STEPS = ["c", "d", "e", "f", "g", "a", "b"];
  const STEP_SEMI = [0, 2, 4, 5, 7, 9, 11];

  // 384 ticks = redonda (96 = negra)
  const QUARTER_TICKS = 96;
  const DUR_TICKS = { "w": 384, "h": 192, "q": 96, "8": 48, "16": 24, "32": 12, "64": 6 };
  const DUR_ORDER = ["w", "h", "q", "8", "16", "32"];
  const DUR_NAME = { "w": "Redonda", "h": "Blanca", "q": "Negra", "8": "Corchea", "16": "Semicorchea", "32": "Fusa", "64": "Semifusa" };
  const ACC_SYM = { "#": "♯", "b": "♭", "n": "♮", "##": "𝄪", "bb": "𝄫" };
  const REST_KEY = { treble: "b/4", bass: "d/3", alto: "c/4", tenor: "a/3" };
  const CLEF_REF = { treble: "b/4", bass: "d/3", alto: "c/4", tenor: "a/3" };
  // Índice diatónico (oct*7 + step) de la línea superior (line 0) del pentagrama por clave
  const CLEF_TOP_DIA = { treble: 38, bass: 26, alto: 32, tenor: 30 };

  const ARTICULATIONS = [
    { code: "a.",  label: "Staccato", sym: "·" },
    { code: "a-",  label: "Tenuto",   sym: "—" },
    { code: "a>",  label: "Acento",   sym: ">" },
    { code: "a^",  label: "Marcato",  sym: "^" },
    { code: "a@a", label: "Calderón", sym: "𝄐" }
  ];
  const DYNAMICS = ["ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "sfz", "fp"];

  // Técnicas e indicaciones filtradas automáticamente por familia de instrumento (Capa 3)
  const INSTRUMENT_TECHNIQUES = {
    guitar: [
      { sym: "1", label: "Dedo 1" }, { sym: "2", label: "Dedo 2" }, { sym: "3", label: "Dedo 3" }, { sym: "4", label: "Dedo 4" },
      { sym: "p", label: "Pulgar" }, { sym: "i", label: "Índice" }, { sym: "m", label: "Medio" }, { sym: "a", label: "Anular" },
      { sym: "①", label: "1.ª cuerda" }, { sym: "②", label: "2.ª cuerda" }, { sym: "③", label: "3.ª cuerda" },
      { sym: "④", label: "4.ª cuerda" }, { sym: "⑤", label: "5.ª cuerda" }, { sym: "⑥", label: "6.ª cuerda" },
      { sym: "C V", label: "Cejilla V" }, { sym: "arm.", label: "Armónico" }, { sym: "s.t.", label: "Sul tasto" }, { sym: "s.p.", label: "Sul pont." }
    ],
    piano: [
      { sym: "1", label: "Dedo 1" }, { sym: "2", label: "Dedo 2" }, { sym: "3", label: "Dedo 3" }, { sym: "4", label: "Dedo 4" }, { sym: "5", label: "Dedo 5" },
      { sym: "Ped.", label: "Pedal sustain", below: true }, { sym: "*", label: "Soltar pedal", below: true },
      { sym: "u.c.", label: "Una corda", below: true }, { sym: "t.c.", label: "Tre corde", below: true },
      { sym: "m.d.", label: "Mano der." }, { sym: "m.s.", label: "Mano izq.", below: true }, { sym: "8va", label: "Octava alta" }
    ],
    strings: [
      { sym: "Π", label: "Arco abajo" }, { sym: "V", label: "Arco arriba" },
      { sym: "pizz.", label: "Pizzicato" }, { sym: "arco", label: "Arco" },
      { sym: "0", label: "Al aire" }, { sym: "con sord.", label: "Con sordina" },
      { sym: "senza sord.", label: "Sin sordina" }, { sym: "s.p.", label: "Sul pont." }, { sym: "s.t.", label: "Sul tasto" }
    ],
    winds: [
      { sym: ",", label: "Respiración" }, { sym: "frull.", label: "Frullato" },
      { sym: "senza vib.", label: "Sin vibrato" }, { sym: "espr.", label: "Espressivo" }, { sym: "solo", label: "Solo" }
    ],
    brass: [
      { sym: "con sord.", label: "Con sordina" }, { sym: "aperto", label: "Abierto" },
      { sym: "+", label: "Tapado" }, { sym: "o", label: "Abierto (o)" }, { sym: "frull.", label: "Frullato" }, { sym: ",", label: "Respiración" }
    ],
    voice: [
      { sym: ",", label: "Respiración" }, { sym: "espr.", label: "Espressivo" },
      { sym: "legato", label: "Legato" }, { sym: "sotto voce", label: "Sotto voce" }, { sym: "dolce", label: "Dolce" }
    ]
  };
  function techniquesFor(inst) {
    if (inst === "guitar") return INSTRUMENT_TECHNIQUES.guitar;
    if (inst === "piano") return INSTRUMENT_TECHNIQUES.piano;
    if (["violin", "viola", "cello", "bass"].includes(inst)) return INSTRUMENT_TECHNIQUES.strings;
    if (["flute", "clarinet"].includes(inst)) return INSTRUMENT_TECHNIQUES.winds;
    if (["trumpet", "trombone"].includes(inst)) return INSTRUMENT_TECHNIQUES.brass;
    return INSTRUMENT_TECHNIQUES.voice;
  }

  const SHORTCUT_PRESETS = {
    sibelius: {
      name: "Sibelius (predeterminado)",
      durs: { "6": "w", "5": "h", "4": "q", "3": "8", "2": "16", "1": "32" },
      rest: "0", tie: "Enter", dot: "."
    },
    dorico: {
      name: "Dorico",
      durs: { "8": "w", "7": "h", "6": "q", "5": "8", "4": "16", "3": "32" },
      rest: ",", tie: "t", dot: "."
    },
    cadenza: {
      name: "Cadenza (secuencial)",
      durs: { "1": "w", "2": "h", "3": "q", "4": "8", "5": "16", "6": "32" },
      rest: "r", tie: "t", dot: "."
    }
  };

  const INSTRUMENTS = {
    piano:    { name: "Piano", clef: "treble" },
    guitar:   { name: "Guitarra", clef: "treble" },
    violin:   { name: "Violín", clef: "treble" },
    viola:    { name: "Viola", clef: "alto" },
    cello:    { name: "Violonchelo", clef: "bass" },
    bass:     { name: "Contrabajo", clef: "bass" },
    flute:    { name: "Flauta", clef: "treble" },
    clarinet: { name: "Clarinete", clef: "treble" },
    trumpet:  { name: "Trompeta", clef: "treble" },
    trombone: { name: "Trombón", clef: "bass" },
    voice:    { name: "Voz", clef: "treble" },
    tenor:    { name: "Voz de tenor", clef: "tenor" }
  };
  const CLEFS = [["treble", "Sol (agudos)"], ["bass", "Fa (graves)"], ["alto", "Do en 3.ª (alto)"], ["tenor", "Do en 4.ª (tenor)"]];
  const TIME_SIGNATURES = ["2/4", "3/4", "4/4", "5/4", "2/2", "3/8", "6/8", "9/8", "12/8"];
  const TITLE_FONTS = ["Georgia", "Playfair Display", "Cormorant Garamond", "EB Garamond", "Crimson Pro", "Lora"];
  const TEXT_FONTS = ["Georgia", "Crimson Pro", "Cormorant Garamond", "EB Garamond", "Lora", "Inter"];

  const KEY_FIFTHS = {
    "C": 0, "G": 1, "D": 2, "A": 3, "E": 4, "B": 5, "F#": 6, "F": -1, "Bb": -2, "Eb": -3, "Ab": -4, "Db": -5, "Gb": -6,
    "Am": 0, "Em": 1, "Bm": 2, "F#m": 3, "C#m": 4, "Dm": -1, "Gm": -2, "Cm": -3, "Fm": -4, "Bbm": -5
  };
  const SHARP_ORDER = ["f", "c", "g", "d", "a", "e", "b"];
  const FLAT_ORDER = ["b", "e", "a", "d", "g", "c", "f"];
  const SOLFEGE = { C: "Do", D: "Re", E: "Mi", F: "Fa", G: "Sol", A: "La", B: "Si" };

  function keyLabel(k) {
    const m = /^([A-G])([#b]?)(m?)$/.exec(k);
    if (!m) return k;
    return `${SOLFEGE[m[1]]}${m[2] === "#" ? "♯" : m[2] === "b" ? "♭" : ""} ${m[3] ? "menor" : "mayor"}`;
  }

  function keySigAccidentals(key) {
    const map = { c: 0, d: 0, e: 0, f: 0, g: 0, a: 0, b: 0 };
    const f = KEY_FIFTHS[key] || 0;
    if (f > 0) SHARP_ORDER.slice(0, f).forEach(s => map[s] = 1);
    if (f < 0) FLAT_ORDER.slice(0, -f).forEach(s => map[s] = -1);
    return map;
  }

  // ---- Altura ----
  function parseKey(k) {
    const m = /^([a-g])(bb|b|##|#|n)?\/(-?\d+)$/.exec(k);
    const t = m[2] || "";
    const acc = t === "#" ? 1 : t === "##" ? 2 : t === "b" ? -1 : t === "bb" ? -2 : 0;
    return { step: m[1], acc, oct: parseInt(m[3], 10) };
  }
  function makeKey(step, acc, oct) {
    const t = acc > 0 ? "#".repeat(acc) : acc < 0 ? "b".repeat(-acc) : "";
    return `${step}${t}/${oct}`;
  }
  function keyToMidi(k) {
    const p = parseKey(k);
    return (p.oct + 1) * 12 + STEP_SEMI[STEPS.indexOf(p.step)] + p.acc;
  }
  function diatonic(k) { const p = parseKey(k); return p.oct * 7 + STEPS.indexOf(p.step); }
  function midiToKey(midi, preferSharp) {
    const sharps = ["c", "c#", "d", "d#", "e", "f", "f#", "g", "g#", "a", "a#", "b"];
    const flats = ["c", "db", "d", "eb", "e", "f", "gb", "g", "ab", "a", "bb", "b"];
    return `${(preferSharp ? sharps : flats)[((midi % 12) + 12) % 12]}/${Math.floor(midi / 12) - 1}`;
  }
  function accidentalOf(k) {
    const p = parseKey(k);
    return p.acc === 2 ? "##" : p.acc === 1 ? "#" : p.acc === -2 ? "bb" : p.acc === -1 ? "b" : null;
  }
  function sortKeys(keys) {
    return keys.slice().sort((a, b) => keyToMidi(a) - keyToMidi(b));
  }
  function enharmonicFlip(k) {
    const p = parseKey(k), midi = keyToMidi(k);
    if (p.acc > 0) return midiToKey(midi, false);
    if (p.acc < 0) return midiToKey(midi, true);
    const map = { e: ["f", -1, 0], f: ["e", 1, 0], b: ["c", -1, 1], c: ["b", 1, -1] };
    if (map[p.step]) {
      const [ns, na, doOct] = map[p.step];
      return makeKey(ns, na, p.oct + doOct);
    }
    return k;
  }

  // ---- Ritmo y voces ----
  const MAX_VOICES = 4;
  // Voz 1 usa siempre tinta de imprenta (--paper-ink); V2–V4 se diferencian solo en edición
  const VOICE_META = [
    { id: "voice-1", label: "Voz 1", short: "V1", stem: 1,  color: null },
    { id: "voice-2", label: "Voz 2", short: "V2", stem: -1, color: "#1d5b8c" },
    { id: "voice-3", label: "Voz 3", short: "V3", stem: 1,  color: "#2c6e49" },
    { id: "voice-4", label: "Voz 4", short: "V4", stem: -1, color: "#a0522d" }
  ];

  function noteTicks(n) {
    let t = DUR_TICKS[n.duration] || QUARTER_TICKS;
    if (n.dots === 1) t = t * 3 / 2;
    else if (n.dots === 2) t = t * 7 / 4;
    if (n.tuplet === 3) t = Math.round(t * 2 / 3);
    return t;
  }
  function capacity(ts) { const [n, d] = ts.split("/").map(Number); return Math.round(n * 384 / d); }
  function ensureVoice(m, vi) {
    while (m.voices.length <= vi) {
      const k = m.voices.length;
      m.voices.push({ voiceId: `voice-${k + 1}`, notes: [] });
    }
    return m.voices[vi];
  }
  function voiceNotes(m, vi = 0) { return m && m.voices[vi] ? m.voices[vi].notes : []; }
  function measureTicks(m, vi = 0) { return voiceNotes(m, vi).reduce((s, n) => s + noteTicks(n), 0); }
  function measureHasAnyNotes(m) { return m.voices.some(v => v.notes.length > 0); }

  // Ticks realmente ocupados: los silencios automáticos de relleno (autoFill) NO bloquean, se reemplazan.
  function usedTicks(m, vi = 0) {
    return voiceNotes(m, vi).reduce((s, n) => s + (n.autoFill ? 0 : noteTicks(n)), 0);
  }

  // Descompone una duración en ticks en figuras válidas (para división con ligadura sobre barra)
  function splitTicksToDurations(ticks) {
    const out = [];
    let rem = Math.round(ticks);
    const candidates = [];
    DUR_ORDER.forEach(d => {
      const base = DUR_TICKS[d];
      candidates.push({ duration: d, dots: 1, ticks: base * 3 / 2 });
      candidates.push({ duration: d, dots: 0, ticks: base });
    });
    candidates.sort((a, b) => b.ticks - a.ticks);
    while (rem >= 12) {
      const found = candidates.find(c => c.ticks <= rem);
      if (!found) break;
      out.push({ duration: found.duration, dots: found.dots });
      rem -= found.ticks;
    }
    return out;
  }

  /**
   * GUARDIÁN MATEMÁTICO ÚNICO DE COMPÁS (teclado, toque y stylus pasan por aquí).
   * Ningún compás puede superar jamás su capacidad. Devuelve un plan de inserción:
   *  - { kind: "fit" }                       Caso A: cabe completo → compás actual.
   *  - { kind: "next" }                      Caso B: compás lleno → inicio del compás siguiente.
   *  - { kind: "split", segments: [...] }    Caso C: excede parcialmente → partes ligadas (tie) que
   *                                          llenan exactamente `remaining` y el resto pasa a los compases siguientes.
   * Cada segmento: { measureOffset, duration, dots, tieNext } (measureOffset 0 = compás actual).
   */
  function planInsertion(usedTicksNow, capTicks, noteTotalTicks) {
    const used = Math.round(usedTicksNow), cap = Math.round(capTicks), total = Math.round(noteTotalTicks);
    const remaining = cap - used;
    if (total <= remaining) return { kind: "fit", remaining };
    if (remaining <= 0) return { kind: "next", remaining: 0 };

    const segments = [];
    let left = total, space = remaining, offset = 0;
    while (left >= 6) {
      const take = Math.min(left, space);
      const parts = splitTicksToDurations(take);
      if (!parts.length) break;
      parts.forEach(p => segments.push({ measureOffset: offset, duration: p.duration, dots: p.dots, tieNext: true }));
      left -= take;
      offset++;
      space = cap;
    }
    if (segments.length) segments[segments.length - 1].tieNext = false;
    return { kind: "split", remaining, segments };
  }

  // ---- Fábricas ----
  let idCounter = 0;
  function genId() { return "n" + Date.now().toString(36) + (idCounter++).toString(36); }

  function defaultSettings() {
    return {
      measuresPerSystem: 3, systems: 2, playbackSpeed: 100,
      titleFont: "Georgia", textFont: "Georgia", previewSound: true,
      shortcutPreset: "sibelius"
    };
  }
  function emptyMeasure(num) {
    return { measureNumber: num, barline: null, voices: [{ voiceId: "voice-1", notes: [] }] };
  }
  function createEmptyScore() {
    return {
      cadenzaVersion: "1.0",
      metadata: { title: "Sin título", composer: "", key: "C", timeSignature: "4/4", tempoBpm: 90, instrument: "piano" },
      settings: defaultSettings(),
      staves: [{ staffId: "staff-1", clef: "treble", measures: [1, 2, 3, 4, 5, 6].map(emptyMeasure) }]
    };
  }

  function migrateLegacy(doc) {
    doc.settings = Object.assign(defaultSettings(), doc.settings || {});
    doc.metadata.instrument = doc.metadata.instrument || "piano";
    doc.staves.forEach(st => st.measures.forEach(m => {
      if (!m.voices) { m.voices = [{ voiceId: "voice-1", notes: m.notes || [] }]; delete m.notes; }
      if (m.barline === undefined) m.barline = null;
      m.voices.forEach(v => v.notes.forEach(n => {
        n.id = n.id || genId();
        n.dots = n.dots || 0;
        n.rest = !!n.rest;
        n.accidental = n.rest ? null : accidentalOf(n.keys[0]);
        n.provenance = n.provenance || { source: "keyboard", confidence: 1.0 };
      }));
    }));
    return doc;
  }

  function exampleScore() {
    const kb = { source: "keyboard", confidence: 1 };
    return migrateLegacy({
      cadenzaVersion: "1.0",
      metadata: { title: "Preludio en Re menor", composer: "J. S. Bach", key: "Dm", timeSignature: "3/4", tempoBpm: 68 },
      staves: [{
        staffId: "staff-1", clef: "treble",
        measures: [
          { measureNumber: 1, voices: [
            { voiceId: "voice-1", notes: [
              { keys: ["a/4"], duration: "q", dynamic: "mp", provenance: { source: "stylus", confidence: 0.99 } },
              { keys: ["d/5"], duration: "q", provenance: kb },
              { keys: ["f/5"], duration: "q", articulation: "a.", provenance: { source: "audio-mic", confidence: 0.88 } } ] },
            { voiceId: "voice-2", notes: [
              { keys: ["d/4"], duration: "h", dots: 1, tieNext: true, provenance: kb } ] }
          ] },
          { measureNumber: 2, voices: [
            { voiceId: "voice-1", notes: [
              { keys: ["e/5"], duration: "h", provenance: { source: "pdf-import", confidence: 0.94 } },
              { keys: ["c#/5"], duration: "q", provenance: { source: "stylus", confidence: 0.97 } } ] },
            { voiceId: "voice-2", notes: [
              { keys: ["d/4"], duration: "q", provenance: kb },
              { keys: ["g/4"], duration: "h", provenance: kb } ] }
          ] },
          { measureNumber: 3, voices: [
            { voiceId: "voice-1", notes: [
              { keys: ["d/5"], duration: "8", tuplet: 3, provenance: kb },
              { keys: ["e/5"], duration: "8", tuplet: 3, provenance: kb },
              { keys: ["f/5"], duration: "8", tuplet: 3, provenance: kb },
              { keys: ["e/5"], duration: "q", provenance: kb },
              { keys: ["d/5"], duration: "q", articulation: "a-", provenance: kb } ] },
            { voiceId: "voice-2", notes: [
              { keys: ["d/4", "a/4"], duration: "h", dots: 1, provenance: kb } ] }
          ] },
          { measureNumber: 4, notes: [] }, { measureNumber: 5, notes: [] }, { measureNumber: 6, notes: [] }
        ]
      }]
    });
  }

  return {
    STEPS, STEP_SEMI, QUARTER_TICKS, DUR_TICKS, DUR_ORDER, DUR_NAME, ACC_SYM, REST_KEY, CLEF_REF, CLEF_TOP_DIA,
    ARTICULATIONS, DYNAMICS, INSTRUMENT_TECHNIQUES, techniquesFor, SHORTCUT_PRESETS,
    INSTRUMENTS, CLEFS, TIME_SIGNATURES, TITLE_FONTS, TEXT_FONTS, KEY_FIFTHS, MAX_VOICES, VOICE_META,
    keyLabel, keySigAccidentals, parseKey, makeKey, keyToMidi, diatonic, midiToKey, accidentalOf, sortKeys, enharmonicFlip,
    noteTicks, capacity, ensureVoice, voiceNotes, measureTicks, usedTicks, measureHasAnyNotes, splitTicksToDurations, planInsertion,
    genId, emptyMeasure, createEmptyScore, migrateLegacy, exampleScore
  };
})();
