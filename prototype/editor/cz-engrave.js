/* ==========================================================================
   Cadenza Staff Editor — MOTOR DE GRABADO (VexFlow 4.x)
   Soporta polifonía de hasta 4 voces por pentagrama:
   - 1 voz activa en el compás: plicas automáticas (auto_stem).
   - 2+ voces activas: V1/V3 plicas arriba, V2/V4 plicas abajo,
     alineación temporal conjunta y cajas de selección por cabeza de nota.
   ========================================================================== */
const CzEngrave = (() => {
  const { REST_KEY, KEY_FIFTHS, VOICE_META, noteTicks, capacity } = CzModel;

  const POLY_REST_UP = { treble: "e/5", bass: "g/3", alto: "f/4", tenor: "d/4" };
  const POLY_REST_DN = { treble: "f/4", bass: "a/2", alto: "g/3", tenor: "e/3" };

  function restKeyFor(clef, vi, isPoly) {
    if (!isPoly) return REST_KEY[clef];
    return VOICE_META[vi].stem > 0 ? POLY_REST_UP[clef] : POLY_REST_DN[clef];
  }

  function buildVexNote(n, clef, vi, isPoly, color) {
    const VF = Vex.Flow;
    const dur = n.duration + (n.dots ? "d" : "") + (n.rest ? "r" : "");
    const opts = {
      clef,
      keys: n.rest ? [restKeyFor(clef, vi, isPoly)] : n.keys,
      duration: dur
    };
    if (isPoly && !n.rest) opts.stem_direction = VOICE_META[vi].stem;
    else opts.auto_stem = true;

    const sn = new VF.StaveNote(opts);
    if (n.dots) VF.Dot.buildAndAttach([sn], { all: true });
    if (color) {
      sn.setStyle({ fillStyle: color, strokeStyle: color });
      if (sn.setStemStyle) sn.setStemStyle({ fillStyle: color, strokeStyle: color });
    }
    return sn;
  }

  /**
   * @param container  elemento donde se crea el <svg>
   * @param score      Cadenza Music Model
   * @param view       { count, sel, ink, accent, colorVoices }
   * @returns          { svg, layout[] }
   *   layout[mi] = { stave, notes: [{id, vi, x, y}], voiceXs: { [vi]: number[] }, over: number }
   */
  function render(container, score, view) {
    const VF = Vex.Flow;
    container.innerHTML = "";

    const mps = score.settings.measuresPerSystem;
    const count = view.count;
    const systems = Math.ceil(count / mps);
    const clef = score.staves[0].clef, key = score.metadata.key, ts = score.metadata.timeSignature;
    const [tsN, tsD] = ts.split("/").map(Number);
    const cap = capacity(ts);
    const keyCount = Math.abs(KEY_FIFTHS[key] || 0);

    const sysH = 140, topPad = 36;
    const extraFirst = 48 + keyCount * 11;
    const extraTime = 30;
    let W = Math.max(container.clientWidth - 4, 320);
    W = Math.max(W, mps * 120 + extraFirst + extraTime + 20);
    const usable = W - 20;

    const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    renderer.resize(W, systems * sysH + 28);
    const ctx = renderer.getContext();
    ctx.setFillStyle(view.ink); ctx.setStrokeStyle(view.ink);
    const textFont = score.settings.textFont;

    const layout = [];

    for (let s = 0; s < systems; s++) {
      const y = topPad + s * sysH;
      const firstExtra = extraFirst + (s === 0 ? extraTime : 0);
      const base = (usable - firstExtra) / mps;
      let x = 10;
      for (let c = 0; c < mps; c++) {
        const mi = s * mps + c;
        if (mi >= count) break;
        const w = c === 0 ? base + firstExtra : base;
        const stave = new VF.Stave(x, y, w);
        if (c === 0) { stave.addClef(clef); stave.addKeySignature(key); }
        if (mi === 0) stave.addTimeSignature(ts);
        if (mi === count - 1) stave.setEndBarType(VF.Barline.type.END);
        stave.setContext(ctx).draw();

        if (c === 0) {
          ctx.save(); ctx.setFont(textFont, 12, "italic"); ctx.fillText(String(mi + 1), x + 2, y - 4); ctx.restore();
        }

        const info = { stave, notes: [], voiceXs: {}, over: 0 };
        const measure = score.staves[0].measures[mi];
        const active = [];
        measure.voices.forEach((v, vi) => {
          if (v && v.notes && v.notes.length) active.push({ vi, notes: v.notes });
        });

        if (active.length) {
          const isPoly = active.length > 1;
          const vfVoices = [];
          const perVoice = [];
          let maxTicks = 0;

          active.forEach(({ vi, notes }) => {
            const vColor = view.colorVoices ? VOICE_META[vi].color : null;
            const vfNotes = notes.map(n => {
              const color = view.sel === n.id ? view.accent : vColor;
              return buildVexNote(n, clef, vi, isPoly, color);
            });
            const voice = new VF.Voice({ num_beats: tsN, beat_value: tsD }).setMode(VF.Voice.Mode.SOFT);
            voice.addTickables(vfNotes);
            vfVoices.push(voice);

            const ticks = notes.reduce((a, n) => a + noteTicks(n), 0);
            if (ticks > maxTicks) maxTicks = ticks;
            if (ticks - cap > info.over) info.over = ticks - cap;

            perVoice.push({ vi, notes, vfNotes, voice, vColor });
          });

          VF.Accidental.applyAccidentals(vfVoices, key);
          const avail = stave.getNoteEndX() - stave.getNoteStartX() - 14;
          const fw = Math.max(40, avail * Math.min(1, 0.3 + 0.7 * maxTicks / cap));
          new VF.Formatter().joinVoices(vfVoices).format(vfVoices, fw);

          perVoice.forEach(({ vi, notes, vfNotes, voice, vColor }) => {
            const beamOpts = {};
            if (tsD === 8 && tsN % 3 === 0) beamOpts.groups = [new VF.Fraction(3, 8)];
            if (isPoly) {
              beamOpts.stem_direction = VOICE_META[vi].stem;
              beamOpts.maintain_stem_directions = true;
            }
            const beams = VF.Beam.generateBeams(vfNotes, beamOpts);
            if (vColor) beams.forEach(b => b.setStyle({ fillStyle: vColor, strokeStyle: vColor }));
            voice.draw(ctx, stave);
            beams.forEach(b => b.setContext(ctx).draw());

            const xs = [];
            vfNotes.forEach((vn, k) => {
              const nx = vn.getAbsoluteX();
              const ys = vn.getYs ? vn.getYs() : null;
              const ny = ys && ys.length ? ys[0] : stave.getYForLine(2);
              xs.push(nx);
              info.notes.push({ id: notes[k].id, vi, x: nx, y: ny });
            });
            info.voiceXs[vi] = xs;
          });
        }

        layout.push(info);
        x += w;
      }
    }
    return { svg: container.querySelector("svg"), layout };
  }

  return { render };
})();
