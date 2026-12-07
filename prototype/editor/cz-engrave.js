/* ==========================================================================
   Cadenza Staff Editor — MOTOR DE GRABADO (VexFlow 4.x)
   Soporta:
   - Polifonía de hasta 4 voces (plicas automáticas en 1 voz, V1/V3 arriba
     y V2/V4 abajo en 2+ voces, alineación temporal conjunta).
   - Figuras de redonda a fusa, puntillo y doble puntillo, acordes.
   - Tresillos (Tuplet 3:2), ligaduras de valor (incl. sobre barra de compás),
     ligaduras de expresión (slur), articulaciones, dinámicas y barras de compás.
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
    const dots = n.dots || 0;
    const dur = n.duration + "d".repeat(dots) + (n.rest ? "r" : "");
    const opts = {
      clef,
      keys: n.rest ? [restKeyFor(clef, vi, isPoly)] : n.keys,
      duration: dur
    };
    if (!n.rest && (n.stemDir === 1 || n.stemDir === -1)) opts.stem_direction = n.stemDir;
    else if (isPoly && !n.rest) opts.stem_direction = VOICE_META[vi].stem;
    else opts.auto_stem = true;

    const sn = new VF.StaveNote(opts);
    for (let d = 0; d < dots; d++) VF.Dot.buildAndAttach([sn], { all: true });

    if (!n.rest && n.articulation) {
      const art = new VF.Articulation(n.articulation);
      art.setPosition(n.articulation === "a@a" ? VF.Modifier.Position.ABOVE : (isPoly && VOICE_META[vi].stem < 0 ? VF.Modifier.Position.BELOW : VF.Modifier.Position.ABOVE));
      sn.addModifier(art, 0);
    }

    if (!n.rest && n.technique) {
      const tAnn = new VF.Annotation(n.technique);
      const isBelow = ["Ped.", "*", "u.c.", "t.c.", "m.s."].includes(n.technique);
      const isItalic = /[a-z]/.test(n.technique) && n.technique.length > 1 && n.technique !== "C V";
      tAnn.setFont("Georgia", n.technique.length <= 2 ? 12 : 11, isItalic ? "italic" : "bold");
      tAnn.setVerticalJustification(isBelow ? VF.Annotation.VerticalJustify.BOTTOM : VF.Annotation.VerticalJustify.TOP);
      sn.addModifier(tAnn, 0);
    }

    if (n.dynamic) {
      const ann = new VF.Annotation(n.dynamic);
      ann.setFont("Georgia", 13, "bold italic");
      ann.setVerticalJustification(VF.Annotation.VerticalJustify.BOTTOM);
      sn.addModifier(ann, 0);
    }

    if (color) {
      sn.setStyle({ fillStyle: color, strokeStyle: color });
      if (sn.setStemStyle) sn.setStemStyle({ fillStyle: color, strokeStyle: color });
    }
    return sn;
  }

  function applyBarlines(stave, measure, isLast, VF) {
    if (measure.barline === "repeat-begin") stave.setBegBarType(VF.Barline.type.REPEAT_BEGIN);
    if (measure.barline === "repeat-end") stave.setEndBarType(VF.Barline.type.REPEAT_END);
    else if (measure.barline === "double") stave.setEndBarType(VF.Barline.type.DOUBLE);
    else if (measure.barline === "end" || isLast) stave.setEndBarType(VF.Barline.type.END);
  }

  /**
   * @param container  elemento donde se crea el <svg>
   * @param score      Cadenza Music Model
   * @param view       { count, startMeasure, totalMeasures, sel, ink, accent, colorVoices }
   * @returns          { svg, layout[] }
   */
  function render(container, score, view) {
    const VF = Vex.Flow;
    container.innerHTML = "";

    const mps = score.settings.measuresPerSystem;
    const startM = view.startMeasure || 0;
    const pageCount = view.count;
    const totalMeasures = view.totalMeasures || (startM + pageCount);
    const systems = Math.max(1, Math.ceil(pageCount / mps));
    const clef = score.staves[0].clef, key = score.metadata.key, ts = score.metadata.timeSignature;
    const [tsN, tsD] = ts.split("/").map(Number);
    const cap = capacity(ts);
    const keyCount = Math.abs(KEY_FIFTHS[key] || 0);

    const sysH = 140, topPad = 34;
    const extraFirst = 48 + keyCount * 11;
    const extraTime = 30;
    const W = Math.max(680, mps * 185 + extraFirst + extraTime + 20);
    const H = systems * sysH + 28;
    const usable = W - 20;

    // Peso visual elástico por compás: un compás con 12 semicorcheas se expande y uno con 3 negras o vacío cede espacio
    function measureWeight(measure) {
      if (!measure || !measure.voices) return 1.0;
      let maxWeight = 0.85;
      measure.voices.forEach(v => {
        if (!v || !v.notes || !v.notes.length) return;
        let w = 0.35;
        v.notes.forEach(n => {
          let nw = 0.32;
          if (n.duration === "16") nw = 0.42;
          else if (n.duration === "32") nw = 0.52;
          else if (n.duration === "64") nw = 0.62;
          else if (n.duration === "8") nw = 0.36;
          else if (n.duration === "h" || n.duration === "w") nw = 0.30;
          if (n.accidental) nw += 0.14;
          if (n.dots) nw += 0.08 * n.dots;
          if (n.keys && n.keys.length > 1) nw += 0.08;
          if (n.technique || n.dynamic) nw += 0.08;
          w += nw;
        });
        if (w > maxWeight) maxWeight = w;
      });
      const manual = (typeof measure.widthFactor === "number" && measure.widthFactor > 0) ? measure.widthFactor : 1.0;
      return Math.max(0.6, Math.min(4.8, maxWeight * manual));
    }

    const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    renderer.resize(W, H);
    const ctx = renderer.getContext();
    const rootSvg = container.querySelector("svg");
    if (rootSvg) {
      rootSvg.setAttribute("viewBox", `0 0 ${W} ${H}`);
      rootSvg.style.width = "100%";
      rootSvg.style.height = "auto";
    }
    ctx.setFillStyle(view.ink); ctx.setStrokeStyle(view.ink);
    const textFont = score.settings.textFont;

    const layout = [];
    // Registro de última nota ligada por voz para dibujar ligaduras sobre barra de compás
    const pendingCrossTie = {};

    for (let s = 0; s < systems; s++) {
      const y = topPad + s * sysH;
      const firstExtra = extraFirst + (startM === 0 && s === 0 ? extraTime : 0);
      // Reunir los compases reales de este sistema y repartir el ancho de forma proporcional a su densidad rítmica
      const sysMeasures = [];
      for (let c = 0; c < mps; c++) {
        const localIdx = s * mps + c;
        if (localIdx >= pageCount) break;
        const mi = startM + localIdx;
        const mObj = score.staves[0].measures[mi];
        if (!mObj) break;
        sysMeasures.push({ c, mi, measure: mObj, weight: measureWeight(mObj) });
      }
      if (!sysMeasures.length) continue;
      const totalWeight = sysMeasures.reduce((acc, it) => acc + it.weight, 0) || 1;
      const flexPool = Math.max(120, usable - firstExtra);
      const rawWidths = sysMeasures.map(it => Math.max(72, (flexPool * it.weight) / totalWeight));
      const rawSum = rawWidths.reduce((a, b) => a + b, 0) || 1;
      const normScale = flexPool / rawSum;

      let x = 10;
      for (let idx = 0; idx < sysMeasures.length; idx++) {
        const { c, mi, measure } = sysMeasures[idx];
        const w = Math.round((rawWidths[idx] * normScale) + (c === 0 ? firstExtra : 0));
        const stave = new VF.Stave(x, y, w);
        if (c === 0) { stave.addClef(clef); stave.addKeySignature(key); }
        if (mi === 0) stave.addTimeSignature(ts);
        applyBarlines(stave, measure, mi === totalMeasures - 1, VF);
        stave.setContext(ctx).draw();

        if (c === 0) {
          ctx.save(); ctx.setFont(textFont, 12, "italic"); ctx.fillText(String(mi + 1), x + 2, y - 6); ctx.restore();
        }

        const info = { mi, stave, notes: [], beams: [], voiceXs: {}, over: 0 };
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

            // Agrupar tresillos (soporta tresillos regulares ♪♪♪, mixtos ♩♪ con tupletId y con silencios 𝄾♪♪)
            const tuplets = [];
            let tIdx = 0;
            while (tIdx < notes.length) {
              const n = notes[tIdx];
              if (n.tuplet === 3) {
                const tid = n.tupletId || null;
                const tGroup = [vfNotes[tIdx]];
                tIdx++;
                if (tid) {
                  while (tIdx < notes.length && notes[tIdx].tuplet === 3 && notes[tIdx].tupletId === tid) {
                    tGroup.push(vfNotes[tIdx]);
                    tIdx++;
                  }
                } else {
                  while (tIdx < notes.length && notes[tIdx].tuplet === 3 && !notes[tIdx].tupletId && tGroup.length < 3) {
                    tGroup.push(vfNotes[tIdx]);
                    tIdx++;
                  }
                }
                if (tGroup.length >= 2) {
                  try { tuplets.push(new VF.Tuplet(tGroup, { num_notes: 3, notes_occupied: 2 })); } catch (_) {}
                }
              } else {
                tIdx++;
              }
            }

            const voice = new VF.Voice({ num_beats: tsN, beat_value: tsD }).setMode(VF.Voice.Mode.SOFT);
            voice.addTickables(vfNotes);
            vfVoices.push(voice);

            const ticks = notes.reduce((a, n) => a + noteTicks(n), 0);
            if (ticks > maxTicks) maxTicks = ticks;
            if (ticks - cap > info.over) info.over = ticks - cap;

            perVoice.push({ vi, notes, vfNotes, voice, tuplets, vColor });
          });

          VF.Accidental.applyAccidentals(vfVoices, key);
          const avail = Math.max(44, stave.getNoteEndX() - stave.getNoteStartX() - 12);
          const denseMeasure = active.some(v => v.notes.length >= 3);
          const fw = denseMeasure ? avail : Math.max(44, avail * Math.min(1, 0.48 + 0.52 * maxTicks / cap));
          new VF.Formatter().joinVoices(vfVoices).format(vfVoices, fw);

          perVoice.forEach(({ vi, notes, vfNotes, voice, tuplets, vColor }) => {
            const beamOpts = {};
            if (tsD === 8 && tsN % 3 === 0) beamOpts.groups = [new VF.Fraction(3, 8)];
            if (isPoly) {
              beamOpts.stem_direction = VOICE_META[vi].stem;
              beamOpts.maintain_stem_directions = true;
            }
            const BEAMABLE = new Set(["8", "16", "32", "64"]);
            const hasCustomBeam = notes.some(n => n.beamGroup || n.beamBreak || n.unbeamed);
            let beams = [];
            const noteBeamIdx = new Map();
            if (!hasCustomBeam) {
              beams = VF.Beam.generateBeams(vfNotes, beamOpts);
            } else {
              // Construye grupos manuales (beamGroup), respeta cortes (beamBreak / unbeamed)
              // y aplica auto-barrado solo a los tramos restantes sin marcas manuales
              let k = 0;
              while (k < notes.length) {
                const n = notes[k];
                if (n.rest || !BEAMABLE.has(n.duration) || n.unbeamed) { k++; continue; }
                if (n.beamGroup) {
                  const gid = n.beamGroup;
                  const segVf = [];
                  while (k < notes.length && notes[k].beamGroup === gid && !notes[k].rest && BEAMABLE.has(notes[k].duration)) {
                    segVf.push(vfNotes[k]);
                    k++;
                  }
                  if (segVf.length >= 2) {
                    try { beams.push(new VF.Beam(segVf, true)); } catch (_) {}
                  }
                  continue;
                }
                const segVf = [vfNotes[k]];
                k++;
                while (k < notes.length && !notes[k].beamGroup && !notes[k].beamBreak && !notes[k].unbeamed && !notes[k].rest && BEAMABLE.has(notes[k].duration)) {
                  segVf.push(vfNotes[k]);
                  k++;
                }
                if (segVf.length >= 2) {
                  beams.push(...VF.Beam.generateBeams(segVf, beamOpts));
                }
              }
            }
            if (vColor) beams.forEach(b => b.setStyle({ fillStyle: vColor, strokeStyle: vColor }));
            voice.draw(ctx, stave);
            beams.forEach((b, bIdx) => {
              b.setContext(ctx).draw();
              const bNotes = b.getNotes ? b.getNotes() : (b.notes || []);
              const bIds = [];
              bNotes.forEach(bn => {
                const idx = vfNotes.indexOf(bn);
                if (idx >= 0) {
                  noteBeamIdx.set(idx, bIdx);
                  bIds.push(notes[idx].id);
                }
              });
              if (bNotes.length >= 2) {
                const first = bNotes[0], last = bNotes[bNotes.length - 1];
                const dir = first.getStemDirection ? first.getStemDirection() : 1;
                const s1 = first.getStemExtents ? first.getStemExtents() : null;
                const s2 = last.getStemExtents ? last.getStemExtents() : null;
                const x1 = first.getStemX ? first.getStemX() : first.getAbsoluteX();
                const x2 = last.getStemX ? last.getStemX() : last.getAbsoluteX();
                const y1 = s1 ? (dir > 0 ? s1.topY : s1.baseY) : stave.getYForLine(dir > 0 ? 0 : 4);
                const y2 = s2 ? (dir > 0 ? s2.topY : s2.baseY) : stave.getYForLine(dir > 0 ? 0 : 4);
                info.beams.push({ vi, mi, noteIds: bIds, x1, y1, x2, y2 });
              }
            });
            tuplets.forEach(tp => tp.setContext(ctx).draw());

            // Ligadura entrante desde el compás anterior
            if (pendingCrossTie[vi]) {
              const prev = pendingCrossTie[vi];
              delete pendingCrossTie[vi];
              if (!notes[0].rest) {
                try {
                  if (prev.sys === s) {
                    new VF.StaveTie({ first_note: prev.vfNote, last_note: vfNotes[0], first_indices: [0], last_indices: [0] }).setContext(ctx).draw();
                  } else {
                    new VF.StaveTie({ first_note: prev.vfNote, last_note: null, first_indices: [0] }).setContext(ctx).draw();
                    new VF.StaveTie({ first_note: null, last_note: vfNotes[0], last_indices: [0] }).setContext(ctx).draw();
                  }
                } catch (e) { /* tie opcional */ }
              }
            }

            // Ligaduras de valor internas y slurs
            let slurFrom = null;
            notes.forEach((n, k) => {
              if (n.tieNext && !n.rest) {
                if (k + 1 < notes.length && !notes[k + 1].rest) {
                  try {
                    new VF.StaveTie({ first_note: vfNotes[k], last_note: vfNotes[k + 1], first_indices: [0], last_indices: [0] }).setContext(ctx).draw();
                  } catch (e) { /* tie opcional */ }
                } else if (k === notes.length - 1) {
                  pendingCrossTie[vi] = { vfNote: vfNotes[k], sys: s };
                }
              }
              if (n.slurStart) slurFrom = vfNotes[k];
              if (n.slurEnd && slurFrom && slurFrom !== vfNotes[k]) {
                try { new VF.Curve(slurFrom, vfNotes[k], { cps: [{ x: 0, y: 12 }, { x: 0, y: 12 }] }).setContext(ctx).draw(); } catch (e) {}
                slurFrom = null;
              }
            });

            const xs = [];
            vfNotes.forEach((vn, k) => {
              const nx = vn.getAbsoluteX();
              const ys = vn.getYs ? vn.getYs() : null;
              const ny = ys && ys.length ? ys[0] : stave.getYForLine(2);
              const sExt = !notes[k].rest && vn.getStemExtents ? vn.getStemExtents() : null;
              const stemX = !notes[k].rest && vn.getStemX ? vn.getStemX() : nx;
              const stemYTop = sExt ? Math.min(sExt.topY, sExt.baseY) : ny - 32;
              const stemYBot = sExt ? Math.max(sExt.topY, sExt.baseY) : ny + 32;
              xs.push(nx);
              const conf = notes[k].provenance && typeof notes[k].provenance.confidence === "number" ? notes[k].provenance.confidence : 1.0;
              info.notes.push({
                id: notes[k].id, vi, mi, idx: k,
                x: nx, y: ny,
                keys: notes[k].keys ? notes[k].keys.slice() : [],
                dur: notes[k].duration, rest: !!notes[k].rest,
                stemX, stemYTop, stemYBot,
                beamed: noteBeamIdx.has(k),
                beamGroup: notes[k].beamGroup || null,
                confidence: conf
              });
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
