/* ==========================================================================
   Cadenza Staff Editor — MOTOR DE GRABADO (VexFlow 4.x)
   Dibuja el modelo en un contenedor y devuelve la geometría (layout) para
   que la capa de interacción pueda hacer selección y colocar el cursor.
   ========================================================================== */
const CzEngrave = (() => {
  const { REST_KEY, KEY_FIFTHS, noteTicks, capacity } = CzModel;

  function buildVexNote(n, clef, color) {
    const VF = Vex.Flow;
    const dur = n.duration + (n.dots ? "d" : "") + (n.rest ? "r" : "");
    const sn = new VF.StaveNote({ clef, keys: n.rest ? [REST_KEY[clef]] : n.keys, duration: dur, auto_stem: true });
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
   * @param view       { count, sel, ink, accent, voiceColors|null }
   * @returns          { svg, layout[] }  layout[i] = { stave, xs[], ids[], over }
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

    const sysH = 130, topPad = 34;
    const extraFirst = 48 + keyCount * 11;
    const extraTime = 30;
    let W = Math.max(container.clientWidth - 4, 320);
    W = Math.max(W, mps * 120 + extraFirst + extraTime + 20);
    const usable = W - 20;

    const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    renderer.resize(W, systems * sysH + 24);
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

        const info = { stave, xs: [], ids: [], over: 0 };
        const model = score.staves[0].measures[mi].voices[0].notes;
        if (model.length) {
          const vfNotes = model.map(n => {
            const color = view.sel === n.id ? view.accent : (view.voiceColors ? view.voiceColors[0] : null);
            return buildVexNote(n, clef, color);
          });
          const voice = new VF.Voice({ num_beats: tsN, beat_value: tsD }).setMode(VF.Voice.Mode.SOFT);
          voice.addTickables(vfNotes);
          VF.Accidental.applyAccidentals([voice], key);
          const ticks = model.reduce((a, n) => a + noteTicks(n), 0);
          const avail = stave.getNoteEndX() - stave.getNoteStartX() - 14;
          const fw = Math.max(40, avail * Math.min(1, 0.3 + 0.7 * ticks / cap));
          new VF.Formatter().joinVoices([voice]).format([voice], fw);

          const beamOpts = (tsD === 8 && tsN % 3 === 0) ? { groups: [new VF.Fraction(3, 8)] } : {};
          const beams = VF.Beam.generateBeams(vfNotes, beamOpts);
          voice.draw(ctx, stave);
          beams.forEach(b => b.setContext(ctx).draw());

          vfNotes.forEach((vn, k) => { info.xs.push(vn.getAbsoluteX()); info.ids.push(model[k].id); });
          info.over = ticks - cap;
        }
        layout.push(info);
        x += w;
      }
    }
    return { svg: container.querySelector("svg"), layout };
  }

  return { render };
})();
