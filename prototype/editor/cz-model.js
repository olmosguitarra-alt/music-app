/* ==========================================================================
   Cadenza Staff Editor — MODELO (Cadenza Music Model v1.0)
   Constantes musicales, utilidades de altura/ritmo y fábricas de partitura.
   Sin dependencias de DOM ni de VexFlow.
   ========================================================================== */
const CzModel = (() => {
  const STEPS = ["c", "d", "e", "f", "g", "a", "b"];
  const STEP_SEMI = [0, 2, 4, 5, 7, 9, 11];
  const DUR_TICKS = { "w": 64, "h": 32, "q": 16, "8": 8, "16": 4 };      // 64 ticks = redonda
  const DUR_NAME = { "w": "Redonda", "h": "Blanca", "q": "Negra", "8": "Corchea", "16": "Semicorchea" };
  const ACC_SYM = { "#": "♯", "b": "♭", "n": "♮" };
  const REST_KEY = { treble: "b/4", bass: "d/3", alto: "c/4", tenor: "a/3" };
  const CLEF_REF = { treble: "b/4", bass: "d/3", alto: "c/4", tenor: "a/3" };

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
    return p.acc > 0 ? "#" : p.acc < 0 ? "b" : null;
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

  function noteTicks(n) { const t = DUR_TICKS[n.duration]; return n.dots ? t * 1.5 : t; }
  function capacity(ts) { const [n, d] = ts.split("/").map(Number); return n * 64 / d; }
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

  // ---- Fábricas ----
  let idCounter = 0;
  function genId() { return "n" + Date.now().toString(36) + (idCounter++).toString(36); }

  function defaultSettings() {
    return { measuresPerSystem: 3, systems: 2, playbackSpeed: 100, titleFont: "Georgia", textFont: "Georgia", previewSound: true };
  }
  function emptyMeasure(num) {
    return { measureNumber: num, voices: [{ voiceId: "voice-1", notes: [] }] };
  }
  function createEmptyScore() {
    return {
      cadenzaVersion: "1.0",
      metadata: { title: "Sin título", composer: "", key: "C", timeSignature: "4/4", tempoBpm: 90, instrument: "piano" },
      settings: defaultSettings(),
      staves: [{ staffId: "staff-1", clef: "treble", measures: [1, 2, 3, 4, 5, 6].map(emptyMeasure) }]
    };
  }

  // Migra el formato legado (measures[].notes) al formato con voces
  function migrateLegacy(doc) {
    doc.settings = Object.assign(defaultSettings(), doc.settings || {});
    doc.metadata.instrument = doc.metadata.instrument || "piano";
    doc.staves.forEach(st => st.measures.forEach(m => {
      if (!m.voices) { m.voices = [{ voiceId: "voice-1", notes: m.notes || [] }]; delete m.notes; }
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
              { keys: ["a/4"], duration: "q", provenance: { source: "stylus", confidence: 0.99 } },
              { keys: ["d/5"], duration: "q", provenance: kb },
              { keys: ["f/5"], duration: "q", provenance: { source: "audio-mic", confidence: 0.88 } } ] },
            { voiceId: "voice-2", notes: [
              { keys: ["d/4"], duration: "h", dots: 1, provenance: kb } ] }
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
              { keys: ["d/5"], duration: "8", provenance: kb },
              { keys: ["e/5"], duration: "8", provenance: kb },
              { keys: ["f/5"], duration: "q", dots: 1, provenance: kb },
              { keys: ["b/4"], duration: "8", rest: true, provenance: kb } ] },
            { voiceId: "voice-2", notes: [
              { keys: ["d/4"], duration: "h", dots: 1, provenance: kb } ] }
          ] },
          { measureNumber: 4, notes: [] }, { measureNumber: 5, notes: [] }, { measureNumber: 6, notes: [] }
        ]
      }]
    });
  }

  return {
    STEPS, STEP_SEMI, DUR_TICKS, DUR_NAME, ACC_SYM, REST_KEY, CLEF_REF, INSTRUMENTS, CLEFS, TIME_SIGNATURES,
    TITLE_FONTS, TEXT_FONTS, KEY_FIFTHS, MAX_VOICES, VOICE_META, keyLabel, keySigAccidentals,
    parseKey, makeKey, keyToMidi, diatonic, midiToKey, accidentalOf,
    noteTicks, capacity, ensureVoice, voiceNotes, measureTicks, measureHasAnyNotes,
    genId, emptyMeasure, createEmptyScore, migrateLegacy, exampleScore
  };
})();
