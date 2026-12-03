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

    const isDot = w < sp * 0.95 && h < sp * 0.95 && pathLen < sp * 2.2;
    const isVertical = h > sp * 2.1 && w < Math.max(sp * 1.4, h * 0.40) && pathLen < h * 1.48;
    const isClosedOval = w >= sp * 0.75 && h >= sp * 0.55 && w < sp * 2.9 && h < sp * 2.3 && endDist < Math.max(w, h) * 0.68 && pathLen < (w + h) * 2.35;
    const isNoteheadLike = !isDot && !isVertical && (isClosedOval || (w >= sp * 0.6 && h >= sp * 0.5 && w <= sp * 2.8 && h <= sp * 2.4));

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

    // 2. Si el grupo ya tiene una nota completa (cabeza + plica o trazo combinado)
    //    y llega una nueva cabeza desplazada horizontalmente → nueva nota
    const hasStem = pMs.some(m => m.isVertical || (m.h > sp * 2.3 && m.w < m.h * 0.9));
    const hasHead = pMs.some(m => m.isNoteheadLike || (m.h > sp * 2.3 && m.w < m.h * 0.9));

    if (hasHead && hasStem && nM.isNoteheadLike && Math.abs(nM.cx - pBox.cx) > sp * 2.0) {
      return false;
    }

    // 3. Dos cabezas consecutivas sin plica desplazadas horizontalmente → notas separadas
    //    (solo si están bien separadas; trazos cortos pegados como letras de palabras sí se agrupan)
    if (hasHead && !hasStem && nM.isNoteheadLike && gap.dx > sp * 1.45 && pMs.length === 1) {
      return false;
    }

    // 4. Plica vertical añadida cerca de una cabeza pendiente (sin plica previa)
    if (hasHead && !hasStem && nM.isVertical && gap.dx <= sp * 1.6 && gap.dy <= sp * 1.6) {
      return true;
    }

    // 5. Doble línea vertical para doble barra (dos verticales paralelas muy cercanas)
    if (pMs.length === 1 && pMs[0].isVertical && nM.isVertical && Math.abs(nM.cx - pMs[0].cx) <= sp * 1.8) {
      return true;
    }

    // 6. Puntillo pequeño a la derecha de la cabeza
    if (hasHead && nM.isDot && nM.cx > pBox.cx && gap.dx <= sp * 2.1 && gap.dy <= sp * 1.2) {
      return true;
    }

    // 7. Corchete corto tocando o muy cerca de la plica
    if (hasStem && !nM.isDot && gap.dx <= sp * 1.6 && gap.dy <= sp * 1.6) {
      return true;
    }

    // 7b. Palabras / dinámicas multi-letra (ej. mf, pp, sfz, pizz., rit., cresc.)
    //     Trazos cortos contiguos en horizontal sin plica larga se mantienen juntos
    if (!hasStem && !nM.isVertical && gap.dx <= sp * 1.6 && gap.dy <= sp * 1.3 && nM.h <= sp * 2.6) {
      return true;
    }

    // 8. Respaldo espacial general: trazos alejados no se fusionan
    if (gap.dx > sp * 2.2 || gap.dy > sp * 2.6) return false;
    return true;
  }

  // Analiza un grupo de 1 o más trazos con motor híbrido:
  // 1) Gestos directos (tachar para borrar),
  // 2) Plantillas entrenadas $P con filtrado contextual (near-note vs. free-space),
  // 3) Geometría de pentagrama (altura Y exacta sobre las 5 líneas) + respaldo heurístico.
  function analyzeStrokeGroup(strokes, layout, hitTestFn, opts = {}) {
    if (!strokes || !strokes.length) return { kind: "raw", confidence: 0, label: "Trazo libre" };
    const sp = getStaffSpacing(layout);
    const ms = strokes.map(pts => strokeMetrics(pts, sp));
    const gBox = groupBox(ms);
    const { nearestNote, nearestDist } = findNearestNote(gBox.cx, gBox.cy, layout);

    // 1. Gesto TACHAR: acepta zigzag horizontal o vertical sobre la nota o su plica
    const scratch = ms.find(m =>
      (m.xReversals >= 2 || m.yReversals >= 2 || (m.xReversals + m.yReversals >= 3)) &&
      m.pathLen > sp * 2.8 && (m.w > sp * 1.0 || m.h > sp * 1.0)
    );
    if (scratch) {
      const target = findNearestNote(scratch.cx, scratch.cy, layout);
      if (target.nearestNote && target.nearestDist < sp * 4.5) {
        return { kind: "erase", noteId: target.nearestNote.id, confidence: 0.96, label: "Tachar → Borrar nota" };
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
        minConfidence: 0.68,
        minMargin: 0.22
      });
      if (cands.length) {
        const top = cands[0], meta = top.meta || {};
        const hitBox = hitTestFn(gBox.cx, gBox.cy);
        if (meta.role === "acc" && nearestNote) {
          return { kind: "acc", noteId: nearestNote.id, value: meta.acc, confidence: top.confidence, label: `${meta.name} (${meta.glyph})`, candidates: cands };
        }
        if (meta.role === "art" && meta.art && nearestNote) {
          return { kind: "art", noteId: nearestNote.id, value: meta.art, confidence: top.confidence, label: meta.name, candidates: cands };
        }
        if (meta.role === "dot" && nearestNote) {
          return { kind: "dot", noteId: nearestNote.id, confidence: top.confidence, label: "Puntillo", candidates: cands };
        }
        if (meta.role === "dyn") {
          if (meta.dyn) {
            return { kind: "dyn", noteId: nearestNote ? nearestNote.id : null, hit: hitBox, value: meta.dyn, confidence: top.confidence, label: `Dinámica ${meta.dyn}`, candidates: cands };
          }
          return { kind: "expr", noteId: nearestNote ? nearestNote.id : null, hit: hitBox, value: meta.glyph || meta.name, confidence: top.confidence, label: meta.name, candidates: cands };
        }
        if (meta.role === "tech" || meta.role === "orn" || meta.role === "other") {
          return { kind: "expr", noteId: nearestNote ? nearestNote.id : null, hit: hitBox, value: meta.glyph || meta.name, confidence: top.confidence, label: meta.name, candidates: cands };
        }
        if (meta.role === "rest" && meta.rest) {
          if (hitBox) return { kind: "rest", hit: hitBox, duration: meta.rest, confidence: top.confidence, label: meta.name, candidates: cands };
        }
        if (meta.role === "barline" && meta.barline) {
          if (hitBox) return { kind: "barline", mi: hitBox.mi, barline: meta.barline, confidence: top.confidence, label: meta.name, candidates: cands };
        }
        if (meta.role === "note" && meta.dur) {
          // Regla híbrida: duración viene de $P, altura exacta viene de la posición Y de la cabeza sobre el pentagrama
          const headSt = ms.find(m => m.isNoteheadLike) || ms[0];
          let hx = headSt.cx, hy = headSt.cy;
          if (ms.length === 1 && headSt.h > sp * 2.3 && headSt.w < headSt.h * 0.9) {
            let topPts = 0, botPts = 0;
            headSt.pts.forEach(p => { if (p.y < headSt.cy) topPts++; else botPts++; });
            hy = botPts >= topPts ? headSt.maxY - sp * 0.5 : headSt.minY + sp * 0.5;
          }
          const hit = hitTestFn(hx, hy);
          if (hit) {
            return { kind: "note", hit, suggestedDur: meta.dur, dots: 0, confidence: top.confidence, label: `${meta.name} ${hit.label}`, candidates: cands };
          }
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

    if (ms.length === 1) {
      headStroke = ms[0];
    } else {
      stemStroke = ms.find(m => m.isVertical && m.h >= sp * 2.1) || null;
      const nonStem = ms.filter(m => m !== stemStroke);
      headStroke = nonStem.find(m => m.isNoteheadLike) || nonStem[0] || ms[0];

      nonStem.forEach(m => {
        if (m === headStroke) return;
        if (m.isDot && m.cx > headStroke.cx + sp * 0.4 && Math.abs(m.cy - headStroke.cy) < sp * 1.6) {
          hasDotRight = true;
        } else if (stemStroke && !m.isDot) {
          const nearTop = Math.abs(m.cy - stemStroke.minY) < sp * 1.8;
          const nearBot = Math.abs(m.cy - stemStroke.maxY) < sp * 1.8;
          if (nearTop || nearBot) flagCount++;
        }
      });
    }

    // Guardia anti-falsos positivos: palabras escritas a mano (3+ trazos anchos sin plica)
    // o trazos horizontales muy largos (ligaduras/reguladores) NO se convierten en notas
    if (ms.length >= 3 && !stemStroke && gBox.w > sp * 2.5) {
      return { kind: "raw", confidence: 0, label: "Palabra/signo no reconocido (trazo conservado)" };
    }
    if (ms.length === 1 && headStroke.w > sp * 3.0 && headStroke.h < sp * 1.4) {
      return { kind: "raw", confidence: 0, label: "Trazo horizontal libre (conservado)" };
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

    const hit = hitTestFn(headX, headY);
    if (hit) {
      let conf = 0.82;
      if (stemStroke || hasCombinedStem) conf += 0.10;
      if (headStroke.pathLen > sp * 1.4) conf += 0.04;
      if (flagCount > 0 || hasDotRight) conf += 0.02;
      if (headStroke.pathLen < sp * 1.0 && ms.length === 1) conf = 0.78;
      conf = Number(Math.min(0.98, conf).toFixed(2));
      const dotTxt = hasDotRight ? " con puntillo" : "";
      return {
        kind: "note",
        hit,
        suggestedDur,
        dots: hasDotRight ? 1 : 0,
        confidence: conf,
        label: `Trazo → Nota ${hit.label}${dotTxt}`
      };
    }

    return { kind: "raw", confidence: 0, label: "Trazo libre (conservado)" };
  }

  // Divide una lista de trazos escritos con calma en grupos espaciales independientes (1 grupo = 1 símbolo)
  function clusterStrokes(strokes, layout, hitTestFn) {
    const groups = [];
    (strokes || []).forEach(pts => {
      if (!groups.length) { groups.push([pts]); return; }
      const last = groups[groups.length - 1];
      if (shouldGroupWithPending(last, pts, layout, hitTestFn)) last.push(pts);
      else groups.push([pts]);
    });
    return groups;
  }

  function analyzeStroke(pts, layout, hitTestFn) {
    return analyzeStrokeGroup([pts], layout, hitTestFn);
  }

  return { drawSmoothStroke, shouldGroupWithPending, clusterStrokes, analyzeStroke, analyzeStrokeGroup };
})();