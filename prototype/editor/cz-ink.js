/* ==========================================================================
   Cadenza Staff Editor — ESCRITURA MANUSCRITA ORGÁNICA (Hito 2A + 2B)
   - Trazos Catmull-Rom suaves sensibles a presión y velocidad.
   - Umbrales 100% relativos al espacio entre líneas del pentagrama (sp).
   - Agrupación espacio-temporal inteligente (shouldGroupWithPending):
     · Frontera de compás (mi distinto cierra inmediatamente el grupo anterior).
     · Afinidad geométrica (cabeza + plica + corchete + puntillo se agrupan;
       una nueva cabeza desplazada cierra la nota anterior sin esperar 520 ms).
   - Control estricto de falsos positivos:
     · Una plica vertical aislada en medio del compás NUNCA dispara doble barra.
     · Un relleno pequeño de cabeza NUNCA dispara borrado accidental.
   ========================================================================== */
const CzInk = (() => {

  function drawSmoothStroke(ctx, pts, color, opacity = 0.88) {
    if (!pts || pts.length === 0) return;
    if (pts.length === 1) {
      ctx.save();
      ctx.globalAlpha = opacity;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, Math.max(1.8, (pts[0].p || 0.5) * 3.4), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];

      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;

      const pr = ((p1.p || 0.5) + (p2.p || 0.5)) * 0.5;
      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const speedFactor = Math.max(0.75, Math.min(1.15, 1.12 - dist * 0.012));
      ctx.lineWidth = Math.max(1.3, Math.min(4.6, (1.35 + pr * 2.9) * speedFactor));
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function getStaffSpacing(layout) {
    if (layout && layout.length && layout[0].stave) {
      return layout[0].stave.getSpacingBetweenLines() || 10;
    }
    return 10;
  }

  function strokeMetrics(pts, sp = 10) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let pathLen = 0, xReversals = 0, yReversals = 0, lastDxSign = 0, lastDySign = 0;
    const revStep = Math.max(2.2, sp * 0.24);

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (i > 0) {
        const dx = p.x - pts[i - 1].x;
        const dy = p.y - pts[i - 1].y;
        pathLen += Math.hypot(dx, dy);
        if (Math.abs(dx) > revStep) {
          const s = dx > 0 ? 1 : -1;
          if (lastDxSign && s !== lastDxSign) xReversals++;
          lastDxSign = s;
        }
        if (Math.abs(dy) > revStep) {
          const sy = dy > 0 ? 1 : -1;
          if (lastDySign && sy !== lastDySign) yReversals++;
          lastDySign = sy;
        }
      }
    }
    const w = maxX - minX, h = maxY - minY;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const endDist = pts.length > 1 ? Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) : 0;

    const isDot = w < sp * 0.55 && h < sp * 0.55 && pathLen < sp * 1.4;
    const isVertical = h > sp * 2.1 && w < Math.max(sp * 1.4, h * 0.40) && pathLen < h * 1.48;
    const isClosedOval = !isDot && w >= sp * 0.55 && h >= sp * 0.45 && w < sp * 2.9 && h < sp * 2.3 && endDist < Math.max(w, h) * 0.72 && pathLen < (w + h) * 2.4;
    const isNoteheadLike = !isDot && !isVertical && (isClosedOval || ((w >= sp * 0.45 || h >= sp * 0.45) && w <= sp * 2.6 && h <= sp * 2.3));

    return { pts, minX, maxX, minY, maxY, w, h, cx, cy, pathLen, xReversals, yReversals, isDot, isVertical, isClosedOval, isNoteheadLike };
  }

  function groupBox(ms) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    ms.forEach(m => {
      if (m.minX < minX) minX = m.minX;
      if (m.maxX > maxX) maxX = m.maxX;
      if (m.minY < minY) minY = m.minY;
      if (m.maxY > maxY) maxY = m.maxY;
    });
    return { minX, maxX, minY, maxY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, w: maxX - minX, h: maxY - minY };
  }

  function boxGap(a, b) {
    const dx = Math.max(0, b.minX - a.maxX, a.minX - b.maxX);
    const dy = Math.max(0, b.minY - a.maxY, a.minY - b.maxY);
    return { dx, dy };
  }

  function findNearestNote(cx, cy, layout) {
    let nearestNote = null, nearestDist = Infinity;
    layout.forEach((info, li) => {
      const mi = info.mi !== undefined ? info.mi : li;
      info.notes.forEach(n => {
        const d = Math.hypot(n.x - cx, n.y - cy);
        if (d < nearestDist) { nearestDist = d; nearestNote = { ...n, mi }; }
      });
    });
    return { nearestNote, nearestDist };
  }

  /**
   * Decide si un nuevo trazo pertenece al grupo pendiente (mismo objeto musical)
   * o si debe cerrar/convertir el grupo anterior de inmediato para iniciar una figura nueva.
   */
  function shouldGroupWithPending(pendingStrokes, nextPts, layout, hitTestFn) {
    if (!pendingStrokes || !pendingStrokes.length) return true;
    const sp = getStaffSpacing(layout);
    const pMs = pendingStrokes.map(pts => strokeMetrics(pts, sp));
    const nM = strokeMetrics(nextPts, sp);
    const pBox = groupBox(pMs);

    // 1. Frontera de compás: si cae en otro compás, cerrar grupo anterior de inmediato
    const hitPrev = hitTestFn ? hitTestFn(pBox.cx, pBox.cy) : null;
    const hitNext = hitTestFn ? hitTestFn(nM.cx, nM.cy) : null;
    if (hitPrev && hitNext && hitPrev.mi !== hitNext.mi) return false;

    const gap = boxGap(pBox, nM);

    const hasStem = pMs.some(m => m.isVertical || (m.h > sp * 2.3 && m.w < m.h * 0.9));
    const hasHead = pMs.some(m => m.isNoteheadLike || (m.h > sp * 2.3 && m.w < m.h * 0.9));
    const nIsCombined = nM.h > sp * 2.3 && nM.w < nM.h * 0.9 && !nM.isVertical;
    const dxCenters = Math.abs(nM.cx - pBox.cx);

    // 2. Acordes: nueva cabeza apilada verticalmente en la misma columna X → MISMO grupo (acorde)
    if (hasHead && nM.isNoteheadLike && dxCenters <= sp * 1.35 && gap.dy <= sp * 4.2) {
      return true;
    }

    // 3. Nueva cabeza o nota combinada desplazada horizontalmente → SIEMPRE nueva nota (nunca se fusiona)
    if (hasHead && (nM.isNoteheadLike || nIsCombined) && dxCenters > sp * 1.35) {
      return false;
    }

    // 4. Plica vertical añadida tocando o pegada a una cabeza pendiente (sin plica previa)
    if (hasHead && !hasStem && nM.isVertical && gap.dx <= sp * 1.25 && gap.dy <= sp * 1.8) {
      return true;
    }
    if (hasStem && nM.isVertical && dxCenters > sp * 1.3) {
      return false;
    }

    // 5. Doble línea vertical para doble barra (dos verticales paralelas muy cercanas)
    if (pMs.length === 1 && pMs[0].isVertical && nM.isVertical && dxCenters <= sp * 1.6) {
      return true;
    }

    // 6. Puntillo pequeño a la derecha de la cabeza
    if (hasHead && nM.isDot && nM.cx > pBox.cx && gap.dx <= sp * 1.8 && gap.dy <= sp * 1.2) {
      return true;
    }

    // 7. Corchete corto tocando el extremo de la plica (nunca si es una cabeza separada)
    if (hasStem && !nM.isDot && !nM.isNoteheadLike && gap.dx <= sp * 1.2 && gap.dy <= sp * 1.4) {
      return true;
    }

    // 8. Respaldo espacial general: trazos que se solapan o tocan muy de cerca (ej. tache X, sostenido #, letras juntas)
    if (gap.dx > sp * 1.1 || gap.dy > sp * 1.8) return false;
    return true;
  }

  function segmentsIntersect(a1, a2, b1, b2) {
    const ccw = (p1, p2, p3) => (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
    return ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2);
  }

  function candToResult(cand, ms, sp, gBox, nearestNote, hitTestFn) {
    const meta = cand.meta || {};
    const hitBox = hitTestFn(gBox.cx, gBox.cy);
    if (meta.role === "acc" && nearestNote) {
      return { kind: "acc", noteId: nearestNote.id, value: meta.acc, confidence: cand.confidence, label: `${meta.name} (${meta.glyph})`, glyph: meta.glyph, box: gBox };
    }
    if (meta.role === "art" && meta.art && nearestNote) {
      return { kind: "art", noteId: nearestNote.id, value: meta.art, confidence: cand.confidence, label: meta.name, glyph: meta.glyph, box: gBox };
    }
    if (meta.role === "dot" && nearestNote) {
      return { kind: "dot", noteId: nearestNote.id, confidence: cand.confidence, label: "Puntillo", glyph: "•", box: gBox };
    }
    if (meta.role === "dyn") {
      if (meta.dyn) {
        return { kind: "dyn", noteId: nearestNote ? nearestNote.id : null, hit: hitBox, value: meta.dyn, confidence: cand.confidence, label: `Dinámica ${meta.dyn}`, glyph: meta.dyn, box: gBox };
      }
      return { kind: "expr", noteId: nearestNote ? nearestNote.id : null, hit: hitBox, value: meta.glyph || meta.name, confidence: cand.confidence, label: meta.name, glyph: meta.glyph || meta.name, box: gBox };
    }
    if (meta.role === "tech" || meta.role === "orn" || meta.role === "other") {
      return { kind: "expr", noteId: nearestNote ? nearestNote.id : null, hit: hitBox, value: meta.glyph || meta.name, confidence: cand.confidence, label: meta.name, glyph: meta.glyph || meta.name, box: gBox };
    }
    if (meta.role === "rest" && meta.rest && hitBox) {
      return { kind: "rest", hit: hitBox, duration: meta.rest, confidence: cand.confidence, label: meta.name, glyph: meta.glyph, box: gBox };
    }
    if (meta.role === "barline" && meta.barline && hitBox) {
      return { kind: "barline", mi: hitBox.mi, barline: meta.barline, confidence: cand.confidence, label: meta.name, glyph: meta.glyph, box: gBox };
    }
    if (meta.role === "note" && meta.dur) {
      const headSt = ms.find(m => m.isNoteheadLike) || ms[0];
      let hx = headSt.cx, hy = headSt.cy;
      if (ms.length === 1 && headSt.h > sp * 2.3 && headSt.w < headSt.h * 0.9) {
        let topPts = 0, botPts = 0;
        headSt.pts.forEach(p => { if (p.y < headSt.cy) topPts++; else botPts++; });
        hy = botPts >= topPts ? headSt.maxY - sp * 0.5 : headSt.minY + sp * 0.5;
      }
      const hit = hitTestFn(hx, hy);
      if (hit) {
        return { kind: "note", hit, suggestedDur: meta.dur, dots: 0, confidence: cand.confidence, label: `${meta.name} ${hit.label}`, glyph: meta.glyph, box: gBox };
      }
    }
    return null;
  }

  // Analiza un grupo de 1 o más trazos con motor híbrido:
  // 1) Gestos directos (tachar / tache X para borrar, corte vertical y barrado diagonal),
  // 2) Plantillas entrenadas $P con filtrado contextual (near-note vs. free-space),
  // 3) Geometría de pentagrama (altura Y exacta sobre las 5 líneas) + respaldo heurístico.
  function analyzeStrokeGroup(strokes, layout, hitTestFn, opts = {}) {
    if (!strokes || !strokes.length) return { kind: "raw", confidence: 0, label: "Trazo libre" };
    const sp = getStaffSpacing(layout);
    const ms = strokes.map(pts => strokeMetrics(pts, sp));
    const gBox = groupBox(ms);
    const { nearestNote, nearestDist } = findNearestNote(gBox.cx, gBox.cy, layout);

    // 1a. Gesto TACHAR (zigzag horizontal o vertical sobre la nota o su plica)
    const scratch = ms.find(m =>
      (m.xReversals >= 2 || m.yReversals >= 2 || (m.xReversals + m.yReversals >= 3)) &&
      m.pathLen > sp * 2.8 && (m.w > sp * 1.0 || m.h > sp * 1.0)
    );
    if (scratch) {
      const target = findNearestNote(scratch.cx, scratch.cy, layout);
      if (target.nearestNote && target.nearestDist < sp * 4.5) {
        return { kind: "erase", noteId: target.nearestNote.id, confidence: 0.96, label: "Tachar → Borrar nota", box: gBox };
      }
    }

    // 1b. Gesto TACHE (X): dos trazos diagonales cruzados sobre una nota existente → Borrar
    if (ms.length === 2 && nearestNote && nearestDist < sp * 3.8) {
      const a = ms[0], b = ms[1];
      const a0 = a.pts[0], a1 = a.pts[a.pts.length - 1];
      const b0 = b.pts[0], b1 = b.pts[b.pts.length - 1];
      const aDiag = a.w > sp * 0.65 && a.h > sp * 0.65 && a.xReversals <= 1 && a.yReversals <= 1;
      const bDiag = b.w > sp * 0.65 && b.h > sp * 0.65 && b.xReversals <= 1 && b.yReversals <= 1;
      if (aDiag && bDiag && segmentsIntersect(a0, a1, b0, b1)) {
        const sA = (a1.y - a0.y) / (a1.x - a0.x || 0.001);
        const sB = (b1.y - b0.y) / (b1.x - b0.x || 0.001);
        if (sA * sB < 0) {
          return { kind: "erase", noteId: nearestNote.id, confidence: 0.96, label: "Tache (X) → Borrar nota", box: gBox };
        }
      }
    }

    // 1c. Gesto CORTE VERTICAL sobre barra de unión (beam) → Desagrupar notas individuales
    if (ms.length === 1 && ms[0].isVertical && ms[0].h >= sp * 0.75 && ms[0].h <= sp * 4.5 && layout) {
      const m = ms[0];
      const p0 = { x: m.cx, y: m.minY - sp * 0.35 };
      const p1 = { x: m.cx, y: m.maxY + sp * 0.35 };
      for (let li = 0; li < layout.length; li++) {
        const beams = layout[li].beams || [];
        for (let bi = 0; bi < beams.length; bi++) {
          const b = beams[bi];
          if (segmentsIntersect(p0, p1, { x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 })) {
            return {
              kind: "unbeam",
              mi: b.mi,
              vi: b.vi,
              noteIds: b.noteIds,
              cutX: m.cx,
              confidence: 0.96,
              label: "Corte vertical → Desagrupar notas",
              box: gBox
            };
          }
        }
      }
    }

    // 1d. Gesto LÍNEA DIAGONAL / HORIZONTAL uniendo 2+ plicas:
    //     - Si estaban sueltas (corcheas/semicorcheas/fusas/semifusas o negras) → las agrupa
    //     - Si ya estaban agrupadas por barra → añade otra línea de barra y subdivide (8→16→32→64)
    if (ms.length === 1 && layout) {
      const m = ms[0];
      const p0 = m.pts[0], p1 = m.pts[m.pts.length - 1];
      const dx = Math.abs(p1.x - p0.x), dy = Math.abs(p1.y - p0.y);
      const isBeamLine = dx >= sp * 1.7 && dy / (dx || 1) < 1.15 && m.xReversals <= 1 && m.yReversals <= 1;
      if (isBeamLine) {
        const BEAMABLE = new Set(["q", "8", "16", "32", "64"]);
        const leftX = Math.min(p0.x, p1.x) - sp * 0.7;
        const rightX = Math.max(p0.x, p1.x) + sp * 0.7;
        for (let li = 0; li < layout.length; li++) {
          const info = layout[li];
          const matched = info.notes.filter(n => {
            if (n.rest || !BEAMABLE.has(n.dur)) return false;
            const sx = n.stemX !== undefined ? n.stemX : n.x;
            if (sx < leftX || sx > rightX) return false;
            const t = (sx - p0.x) / ((p1.x - p0.x) || 1);
            const lineY = p0.y + Math.max(0, Math.min(1, t)) * (p1.y - p0.y);
            const yTop = n.stemYTop !== undefined ? n.stemYTop : (n.y - sp * 3.5);
            const yBot = n.stemYBot !== undefined ? n.stemYBot : (n.y + sp * 3.5);
            return lineY >= yTop - sp * 1.4 && lineY <= yBot + sp * 1.4;
          });
          if (matched.length >= 2) {
            const vi = matched[0].vi;
            const sameVoice = matched.filter(n => n.vi === vi).sort((a, b) => a.idx - b.idx);
            if (sameVoice.length >= 2) {
              const alreadyBeamed = sameVoice.every(n => n.beamed);
              return {
                kind: "beam",
                mi: info.mi,
                vi,
                noteIds: sameVoice.map(n => n.id),
                alreadyBeamed,
                confidence: 0.95,
                label: alreadyBeamed
                  ? `Barra adicional → Subdividir ${sameVoice.length} notas`
                  : `Línea diagonal → Agrupar ${sameVoice.length} notas`,
                box: gBox
              };
            }
          }
        }
      }
    }

    // 2. Motor híbrido $P contextual (solo si hay plantillas entrenadas/de fábrica)
    if (typeof CzRecognizer !== "undefined") {
      // Radio estricto para near-note: solo encima, debajo o pegado a la izquierda de la nota.
      // Si el músico escribe una nueva nota a la derecha, es free-space y nunca choca con la anterior.
      const dxNote = nearestNote ? (gBox.cx - nearestNote.x) : Infinity;
      const isSingleDot = ms.length === 1 && ms[0].isDot;
      const isNearNote = !!(
        nearestNote &&
        nearestDist < sp * 2.4 &&
        Math.abs(dxNote) < sp * 2.0 &&
        !(dxNote > sp * 1.35 && !isSingleDot)
      );
      const context = isNearNote ? "near-note" : "free-space";
      const cands = CzRecognizer.recognize(strokes, {
        limit: 3,
        context,
        instrument: opts.instrument || "piano",
        minConfidence: 0.52
      });
      if (cands.length) {
        const mapped = cands
          .map(c => candToResult(c, ms, sp, gBox, nearestNote, hitTestFn))
          .filter(Boolean);
        if (mapped.length) {
          const top = mapped[0];
          top.choices = mapped.slice(0, 3);
          return top;
        }
      }
    }

    // 2. Gesto PUNTO único cerca encima/debajo de una nota existente → Staccato
    if (ms.length === 1 && ms[0].isDot && nearestNote && Math.abs(nearestNote.x - ms[0].cx) < sp * 1.6 && nearestDist < sp * 3.4) {
      return { kind: "staccato", noteId: nearestNote.id, confidence: 0.94, label: "Punto → Staccato" };
    }

    // 3. Gesto BARRA DE COMPÁS (restringido para evitar que una plica aislada dispare doble barra):
    //    a) Dos líneas verticales paralelas cercanas, o
    //    b) Una línea vertical larga trazada específicamente cerca de la barra divisoria derecha
    if (ms.length === 2 && ms[0].isVertical && ms[1].isVertical && Math.abs(ms[0].cx - ms[1].cx) < sp * 1.9 && ms[0].h > sp * 2.8 && ms[1].h > sp * 2.8) {
      const hit = hitTestFn(gBox.cx, gBox.cy);
      if (hit) return { kind: "barline", mi: hit.mi, confidence: 0.95, label: "Doble trazo → Doble barra" };
    }
    if (ms.length === 1 && ms[0].isVertical && ms[0].h > sp * 4.0) {
      const hit = hitTestFn(ms[0].cx, ms[0].cy);
      if (hit && hit.st) {
        const rightBarX = hit.st.getX() + hit.st.getWidth();
        if (Math.abs(ms[0].cx - rightBarX) < sp * 2.2) {
          return { kind: "barline", mi: hit.mi, confidence: 0.92, label: "Trazo sobre divisoria → Doble barra" };
        }
      }
      // Una vertical aislada en medio del compás se conserva como trazo libre sin corromper barras
      return { kind: "raw", confidence: 0, label: "Trazo vertical aislado (conservado)" };
    }

    // 4. Gesto COMPUESTO DE NOTA (cabeza + plica opcional + corchetes + puntillo a la derecha)
    let headStroke = null;
    let stemStroke = null;
    let flagCount = 0;
    let hasDotRight = false;
    let chordHeads = [];

    if (ms.length === 1) {
      headStroke = ms[0];
    } else {
      stemStroke = ms.find(m => m.isVertical && m.h >= sp * 2.1) || null;
      const nonStem = ms.filter(m => m !== stemStroke);
      const headLikes = nonStem.filter(m => m.isNoteheadLike && !m.isDot);
      headStroke = headLikes[0] || nonStem[0] || ms[0];

      // Detectar acordes: 2 o más cabezas apiladas verticalmente en la misma columna X
      if (headLikes.length >= 2) {
        const xs = headLikes.map(m => m.cx);
        const ys = headLikes.map(m => m.cy);
        const xSpread = Math.max(...xs) - Math.min(...xs);
        const ySpread = Math.max(...ys) - Math.min(...ys);
        if (xSpread <= sp * 1.45 && ySpread >= sp * 0.65) {
          chordHeads = headLikes;
        }
      }

      nonStem.forEach(m => {
        if (m === headStroke || chordHeads.includes(m)) return;
        if (m.isDot && m.cx > headStroke.cx + sp * 0.4 && Math.abs(m.cy - headStroke.cy) < sp * 1.6) {
          hasDotRight = true;
        } else if (stemStroke && !m.isDot) {
          const nearTop = Math.abs(m.cy - stemStroke.minY) < sp * 1.8;
          const nearBot = Math.abs(m.cy - stemStroke.maxY) < sp * 1.8;
          if (nearTop || nearBot) flagCount++;
        }
      });
    }

    // Guardia anti-falsos positivos: palabras escritas a mano (3+ trazos anchos sin plica y sin acorde)
    // o trazos horizontales muy largos (ligaduras/reguladores) NO se convierten en notas
    if (ms.length >= 3 && !stemStroke && !chordHeads.length && gBox.w > sp * 2.5) {
      return { kind: "raw", confidence: 0, label: "Palabra/signo no reconocido (trazo conservado)", box: gBox };
    }
    if (ms.length === 1 && headStroke.w > sp * 3.0 && headStroke.h < sp * 1.4) {
      return { kind: "raw", confidence: 0, label: "Trazo horizontal libre (conservado)", box: gBox };
    }

    let headX = headStroke.cx, headY = headStroke.cy;
    let suggestedDur = null;
    let hasCombinedStem = false;

    if (!stemStroke && headStroke.h > sp * 2.3 && headStroke.w < headStroke.h * 0.9) {
      let topPts = 0, botPts = 0;
      headStroke.pts.forEach(p => { if (p.y < headStroke.cy) topPts++; else botPts++; });
      headY = botPts >= topPts ? headStroke.maxY - sp * 0.5 : headStroke.minY + sp * 0.5;
      hasCombinedStem = true;
      suggestedDur = "q";
    } else if (stemStroke) {
      if (flagCount >= 2) suggestedDur = "16";
      else if (flagCount === 1) suggestedDur = "8";
      else if (headStroke.isClosedOval) suggestedDur = "h";
      else suggestedDur = "q";
    } else if (headStroke.isClosedOval && headStroke.w > sp * 1.15 && headStroke.h > sp * 0.85) {
      suggestedDur = "h";
    }

    // Desempate rítmico («Cerebro de teoría musical»): usa los tiempos restantes del compás
    const DUR_T = { w: 384, h: 192, q: 96, "8": 48, "16": 24, "32": 12, "64": 6 };
    const rem = typeof opts.remainingTicks === "number" ? opts.remainingTicks : null;
    let rhythmBoost = 0;
    if (rem !== null && rem > 0) {
      if (!suggestedDur) {
        if (headStroke.isClosedOval && rem >= 384 && !stemStroke) suggestedDur = "w";
        else if (headStroke.isClosedOval && rem >= 192) suggestedDur = "h";
        else if (rem >= 96) suggestedDur = "q";
        else if (rem >= 48) suggestedDur = "8";
        else suggestedDur = "16";
      } else if (DUR_T[suggestedDur] > rem && flagCount === 0) {
        // Si la duración tentativa excede el compás y no había corchetes explícitos, ajustar a la mayor figura que cabe
        if (rem >= 192 && headStroke.isClosedOval) suggestedDur = "h";
        else if (rem >= 96) suggestedDur = "q";
        else if (rem >= 48) suggestedDur = "8";
        else if (rem >= 24) suggestedDur = "16";
      }
      if (suggestedDur && DUR_T[suggestedDur] && (rem === DUR_T[suggestedDur] || rem % DUR_T[suggestedDur] === 0)) {
        rhythmBoost = 0.05;
      }
    }

    // Construir hit(s) de acorde o nota simple
    const chordKeys = [];
    let primaryHit = null;
    if (chordHeads.length >= 2) {
      chordHeads.forEach(ch => {
        const h = hitTestFn(ch.cx, ch.cy);
        if (h) {
          if (!primaryHit) primaryHit = h;
          if (!chordKeys.includes(h.key)) chordKeys.push(h.key);
        }
      });
    }
    const hit = primaryHit || hitTestFn(headX, headY);
    if (hit) {
      // Si el usuario dibuja una cabeza nueva directamente encima o debajo de una nota ya escrita → apilar acorde
      if (
        chordKeys.length < 2 &&
        !stemStroke &&
        !hasCombinedStem &&
        nearestNote &&
        !nearestNote.rest &&
        Math.abs(headX - nearestNote.x) <= sp * 1.15 &&
        Math.abs(headY - nearestNote.y) >= sp * 0.65 &&
        Math.abs(headY - nearestNote.y) <= sp * 4.5
      ) {
        return {
          kind: "chord-add",
          noteId: nearestNote.id,
          key: hit.key,
          confidence: 0.92,
          label: `Acorde + ${hit.label}`,
          box: gBox
        };
      }

      let conf = 0.82 + rhythmBoost;
      if (stemStroke || hasCombinedStem) conf += 0.10;
      if (chordKeys.length >= 2) conf += 0.05;
      if (headStroke.pathLen > sp * 1.4) conf += 0.04;
      if (flagCount > 0 || hasDotRight) conf += 0.02;
      if (headStroke.pathLen < sp * 1.0 && ms.length === 1) conf = 0.78;
      conf = Number(Math.min(0.98, conf).toFixed(2));
      const dotTxt = hasDotRight ? " con puntillo" : "";
      const primaryDur = suggestedDur || "q";
      const altDurs = primaryDur === "h" ? ["h", "q", "w"] : primaryDur === "8" ? ["8", "q", "16"] : ["q", "h", "8"];
      const durLabels = { w: "Redonda", h: "Blanca", q: "Negra", "8": "Corchea", "16": "Semicorchea" };
      const isChord = chordKeys.length >= 2;
      const choices = altDurs.map((d, idx) => ({
        kind: "note",
        hit,
        chordKeys: isChord ? chordKeys : null,
        suggestedDur: d,
        dots: hasDotRight ? 1 : 0,
        confidence: idx === 0 ? conf : Number(Math.max(0.55, conf - 0.08 * idx).toFixed(2)),
        label: isChord ? `Acorde (${durLabels[d] || d})` : `${durLabels[d] || d} ${hit.label}`,
        glyph: d,
        box: gBox
      }));
      return {
        kind: "note",
        hit,
        chordKeys: isChord ? chordKeys : null,
        suggestedDur,
        dots: hasDotRight ? 1 : 0,
        confidence: conf,
        label: isChord ? `Acorde (${chordKeys.length} notas)${dotTxt}` : `Trazo → Nota ${hit.label}${dotTxt}`,
        box: gBox,
        choices
      };
    }

    return { kind: "raw", confidence: 0, label: "Trazo libre (conservado)", box: gBox };
  }

  // Divide una lista de trazos escritos con calma en grupos espaciales independientes (1 grupo = 1 símbolo)
  // Busca el grupo compatible más cercano (soporta escribir cabezas primero y plicas/acordes después)
  // y ordena los grupos de izquierda a derecha dentro de cada compás.
  function clusterStrokes(strokes, layout, hitTestFn) {
    const sp = getStaffSpacing(layout);
    const groups = [];
    (strokes || []).forEach(pts => {
      if (!groups.length) { groups.push([pts]); return; }
      const nM = strokeMetrics(pts, sp);
      let bestIdx = -1, bestDist = Infinity;
      for (let i = 0; i < groups.length; i++) {
        if (!shouldGroupWithPending(groups[i], pts, layout, hitTestFn)) continue;
        const gBox = groupBox(groups[i].map(p => strokeMetrics(p, sp)));
        const d = Math.hypot(nM.cx - gBox.cx, nM.cy - gBox.cy);
        if (d < bestDist) { bestDist = d; bestIdx = i; }
      }
      if (bestIdx >= 0) groups[bestIdx].push(pts);
      else groups.push([pts]);
    });

    // Ordenar de izquierda a derecha por compás y posición X
    const decorated = groups.map(g => {
      const box = groupBox(g.map(p => strokeMetrics(p, sp)));
      const h = hitTestFn ? hitTestFn(box.cx, box.cy) : null;
      return { g, mi: h ? h.mi : 0, cx: box.cx };
    });
    decorated.sort((a, b) => (a.mi - b.mi) || (a.cx - b.cx));
    return decorated.map(d => d.g);
  }

  function analyzeStroke(pts, layout, hitTestFn) {
    return analyzeStrokeGroup([pts], layout, hitTestFn);
  }

  return { drawSmoothStroke, shouldGroupWithPending, clusterStrokes, analyzeStroke, analyzeStrokeGroup };
})();