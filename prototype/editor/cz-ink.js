/* ==========================================================================
   Cadenza Staff Editor — MOTOR DE TINTA 2D POR COMPÁS (v2 · Grafo 2D)
   Arquitectura inspirada en StaffPad (100% local, offline, $0):
   1) Clasificación previa de primitivas (cabeza rellena `/` vs óvalo hueco `○`,
      plica vertical, barra diagonal/horizontal, punto, tache X, borrador).
   2) Resolución 2D conjunta de todo el compás en una sola pasada:
      - Cabezas + plicas en cualquier orden (cabeza primero o plica primero).
      - Acordes (2+ cabezas en la misma plica o columna vertical, o apiladas
        sobre una nota ya escrita).
      - Barras de unión (beams) sobre notas recién escritas en el MISMO compás
        y sobre notas ya grabadas (con subdivisión 8→16→32→64 y corte vertical).
      - Alteraciones a la izquierda y articulaciones/dinámicas arriba/abajo
        vinculadas a las notas recién escritas del mismo compás.
   3) Separación de zonas (dentro del pentagrama vs arriba/abajo) + motor $P
      contextual con margen mínimo.
   4) Ordenamiento real de izquierda a derecha (inserción por coordenada X) y
      desempate rítmico por tiempos restantes del compás.
   ========================================================================== */
const CzInk = (() => {
  // Trazo suave Catmull-Rom con variación sutil de grosor por presión del stylus
  function drawSmoothStroke(ctx, pts, color, opacity = 0.88) {
    if (!pts || !pts.length) return;
    ctx.save();
    ctx.globalAlpha = opacity;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (pts.length === 1) {
      const r = 1.6 + (pts[0].p || 0.5) * 1.4;
      ctx.beginPath();
      ctx.arc(pts[0].x, pts[0].y, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[Math.max(0, i - 2)];
      const p1 = pts[i - 1];
      const p2 = pts[i];
      const p3 = pts[Math.min(pts.length - 1, i + 1)];
      const pressure = ((p1.p || 0.5) + (p2.p || 0.5)) * 0.5;
      ctx.lineWidth = Math.max(1.3, Math.min(4.0, 1.35 + pressure * 2.1));
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      const cp1x = p1.x + (p2.x - p0.x) / 6;
      const cp1y = p1.y + (p2.y - p0.y) / 6;
      const cp2x = p2.x - (p3.x - p1.x) / 6;
      const cp2y = p2.y - (p3.y - p1.y) / 6;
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

  function segmentsIntersect(a1, a2, b1, b2) {
    const ccw = (p1, p2, p3) => (p3.y - p1.y) * (p2.x - p1.x) > (p2.y - p1.y) * (p3.x - p1.x);
    return ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2);
  }

  // ---- Paso 1: Métricas precisas y clasificación de primitiva por trazo ----
  function strokeMetrics(pts, sp = 10) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let sumX = 0, sumY = 0;
    let pathLen = 0, xReversals = 0, yReversals = 0, lastDxSign = 0, lastDySign = 0;
    const revStep = Math.max(2.6, sp * 0.28);

    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      sumX += p.x;
      sumY += p.y;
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
    const meanX = pts.length ? sumX / pts.length : cx;
    const meanY = pts.length ? sumY / pts.length : cy;
    const p0 = pts[0], pLast = pts[pts.length - 1];
    const endDist = pts.length > 1 ? Math.hypot(p0.x - pLast.x, p0.y - pLast.y) : 0;
    const straightness = pathLen > 0.1 ? endDist / pathLen : 1;
    const perim = Math.max(1, 2 * (w + h));
    const fillRatio = pathLen / perim;

    // Invariante topológico de centro hueco (evaluando vértices Y puntos medios de cada segmento):
    // distingue 100% un óvalo hueco ○ (blanca/redonda) de una cabeza rellena ● o garabato (negra/corchea),
    // sin importar dónde empezó el trazo ni cuán dispersos sean los puntos.
    let minR = Infinity, sumR = 0, rCount = 0;
    for (let i = 0; i < pts.length; i++) {
      const r = Math.hypot(pts[i].x - meanX, pts[i].y - meanY);
      if (r < minR) minR = r;
      sumR += r; rCount++;
      if (i > 0) {
        const mx = (pts[i - 1].x + pts[i].x) * 0.5;
        const my = (pts[i - 1].y + pts[i].y) * 0.5;
        const rm = Math.hypot(mx - meanX, my - meanY);
        if (rm < minR) minR = rm;
        sumR += rm; rCount++;
      }
    }
    const meanR = rCount ? (sumR / rCount) : 0;
    const hollowRatio = meanR > 0.5 ? (minR / meanR) : 0;

    // 1. Punto real estricto (staccato o puntillo): diminuto y compacto
    const isDot = w < sp * 0.55 && h < sp * 0.55 && pathLen < sp * 1.4;

    // 2. Tachado vigoroso real (NUNCA se dispara al rellenar una cabeza de negra)
    const isScratch = (xReversals >= 4 || yReversals >= 4 || (xReversals + yReversals >= 5)) &&
      pathLen > sp * 5.2 && (w > sp * 1.6 || h > sp * 1.6);

    // 3. Plica vertical limpia
    const isVertical = !isDot && h >= sp * 1.9 && w <= Math.max(sp * 1.2, h * 0.36) && pathLen < h * 1.42 && xReversals <= 1;

    // 3b. Plica con corchete integrado en 1 solo trazo (forma de gancho ⌠ / 7):
    //     Segmento vertical largo a la izquierda + cola curva hacia la derecha en un extremo
    let isFlaggedStem = false;
    if (!isDot && !isVertical && !isScratch && h >= sp * 2.0 && w >= sp * 0.55 && w <= Math.max(sp * 2.2, h * 0.72)) {
      let leftBandPts = 0, rightExtTop = 0, rightExtBot = 0;
      const midY = (minY + maxY) / 2;
      const leftLimit = minX + Math.max(sp * 0.55, w * 0.42);
      const rightStart = minX + w * 0.55;
      pts.forEach(p => {
        if (p.x <= leftLimit) leftBandPts++;
        if (p.x >= rightStart) {
          if (p.y < midY) rightExtTop++;
          else rightExtBot++;
        }
      });
      const mostlyStem = leftBandPts / Math.max(1, pts.length) >= 0.48;
      const hookAtOneEnd = (rightExtTop >= 2 && rightExtBot === 0) || (rightExtBot >= 2 && rightExtTop === 0);
      if (mostlyStem && hookAtOneEnd && endDist > h * 0.42) {
        isFlaggedStem = true;
      }
    }

    // 4. Desviación perpendicular máxima respecto a la cuerda p0→pLast (separa RECTA de barra vs ARCO de ligadura)
    const dxEnd = Math.abs(pLast.x - p0.x), dyEnd = Math.abs(pLast.y - p0.y);
    const chordLen = Math.hypot(pLast.x - p0.x, pLast.y - p0.y);
    let maxArch = 0, posSide = 0, negSide = 0;
    if (pts.length >= 4 && chordLen > 1) {
      const ux = (pLast.x - p0.x) / chordLen, uy = (pLast.y - p0.y) / chordLen;
      for (let i = 1; i < pts.length - 1; i++) {
        const signed = (pts[i].x - p0.x) * (-uy) + (pts[i].y - p0.y) * ux;
        const absD = Math.abs(signed);
        if (absD > maxArch) maxArch = absD;
        if (signed > 0.6) posSide++;
        else if (signed < -0.6) negSide++;
      }
    }
    const innerCount = Math.max(1, posSide + negSide);
    const sameSideRatio = Math.max(posSide, negSide) / innerCount;

    // 4a. Arco curvo pronunciado (⌒ o ⌣) para ligadura (tie/slur) — nunca roba barras largas ligeramente arqueadas
    const isArc = !isDot && !isVertical && !isFlaggedStem && !isScratch &&
      dxEnd >= sp * 1.85 && w >= sp * 1.85 && h >= sp * 0.55 && h <= sp * 4.5 &&
      maxArch >= sp * 0.65 && (maxArch / Math.max(1, dxEnd)) >= 0.18 &&
      sameSideRatio >= 0.84 && xReversals === 0 && yReversals <= 1;

    // 4b. Barra horizontal o ligeramente inclinada (beam): w > sp * 1.4, h < w * 0.65 (y barras parciales cortas >= 1.08·sp),
    //     casi recta sin zigzags de tachado (tolera micro-ondulaciones verticales naturales en grupos de 3, 4 o más notas).
    const isBeamLine = !isDot && !isVertical && !isFlaggedStem && !isScratch && !isArc &&
      ((w > sp * 1.4 && h < w * 0.65) ||
       (w >= sp * 1.08 && h <= w * 0.48 && straightness >= 0.80)) &&
      dxEnd >= w * 0.72 && straightness >= 0.72 &&
      (maxArch / Math.max(1, w)) < 0.20 && xReversals <= 1;

    // 4c. Dígito «3» manuscrito para tresillo (dos lóbulos hacia la derecha, inicio arriba y fin abajo separados)
    const isDigitThree = !isDot && !isVertical && !isFlaggedStem && !isScratch && !isArc && !isBeamLine &&
      h >= sp * 1.05 && h <= sp * 3.8 && w >= sp * 0.48 && w <= h * 1.2 &&
      xReversals >= 2 && xReversals <= 4 && endDist >= h * 0.45 && (pLast.y - p0.y) >= h * 0.35;

    // 5. Convención StaffPad para cabezas (usando hollowRatio invariante al punto de inicio):
    //    - Óvalo hueco ○ (centro vacío hollowRatio >= 0.40, bucle cerrado) → Blanca / Redonda
    //    - Trazo diagonal corto / o cabeza rellena ● (centro ocupado hollowRatio < 0.40) → Negra / Corchea
    const isClosedOval = !isDot && !isVertical && !isFlaggedStem && !isBeamLine && !isArc && !isDigitThree && !isScratch &&
      w >= sp * 0.58 && h >= sp * 0.45 && w <= sp * 2.7 && h <= sp * 2.25 &&
      hollowRatio >= 0.40 && endDist < Math.max(w, h) * 0.62 && fillRatio >= 0.58 && fillRatio <= 1.15 &&
      xReversals <= 2 && yReversals <= 2;

    const isFilledHead = !isDot && !isVertical && !isFlaggedStem && !isBeamLine && !isArc && !isDigitThree && !isScratch && !isClosedOval &&
      (w >= sp * 0.40 || h >= sp * 0.40) && w <= sp * 2.5 && h <= sp * 2.15;

    const isNoteheadLike = isClosedOval || isFilledHead;

    // 6. Nota combinada en 1 solo trazo continuo (cabeza + plica)
    const isCombinedNote = !isDot && !isVertical && !isFlaggedStem && !isBeamLine && !isArc && !isDigitThree && !isScratch && !isNoteheadLike &&
      h >= sp * 2.3 && w <= h * 0.88 && w >= sp * 0.45 && xReversals <= 3;

    let combinedHead = null;
    if (isCombinedNote) {
      let topPts = 0, botPts = 0, topY = 0, botY = 0, topX = 0, botX = 0;
      pts.forEach(p => {
        if (p.y < cy) { topPts++; topX += p.x; topY += p.y; }
        else { botPts++; botX += p.x; botY += p.y; }
      });
      const atBottom = botPts >= topPts;
      combinedHead = {
        x: atBottom ? (botX / Math.max(1, botPts)) : (topX / Math.max(1, topPts)),
        y: atBottom ? (maxY - sp * 0.48) : (minY + sp * 0.48),
        hollow: hollowRatio >= 0.40 && endDist < Math.max(w, h) * 0.45
      };
    }

    let prim = "OTHER";
    if (isDot) prim = "DOT";
    else if (isScratch) prim = "SCRATCH";
    else if (isVertical) prim = "STEM";
    else if (isFlaggedStem) prim = "FLAGGED_STEM";
    else if (isArc) prim = "ARC";
    else if (isBeamLine) prim = "BEAM";
    else if (isDigitThree) prim = "TUPLET_3";
    else if (isClosedOval) prim = "HOLLOW_HEAD";
    else if (isFilledHead) prim = "FILLED_HEAD";
    else if (isCombinedNote) prim = "COMBINED_NOTE";

    return {
      pts, minX, maxX, minY, maxY, w, h, cx, cy, meanX, meanY,
      pathLen, endDist, straightness, fillRatio, hollowRatio, maxArch, xReversals, yReversals,
      isDot, isScratch, isVertical, isFlaggedStem, isArc, isBeamLine, isDigitThree, isClosedOval, isFilledHead,
      isNoteheadLike, isCombinedNote, combinedHead, prim
    };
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
    return {
      dx: Math.max(0, b.minX - a.maxX, a.minX - b.maxX),
      dy: Math.max(0, b.minY - a.maxY, a.minY - b.maxY)
    };
  }

  function findNearestNote(cx, cy, layout) {
    let nearestNote = null, nearestDist = Infinity;
    (layout || []).forEach((info, li) => {
      const mi = info.mi !== undefined ? info.mi : li;
      (info.notes || []).forEach(n => {
        const d = Math.hypot(n.x - cx, n.y - cy);
        if (d < nearestDist) { nearestDist = d; nearestNote = { ...n, mi }; }
      });
    });
    return { nearestNote, nearestDist };
  }

  // Determina si un punto cae dentro del pentagrama o en la zona superior/inferior (dinámicas/articulaciones/palabras)
  function staffZoneAt(cx, cy, layout, sp) {
    for (let li = 0; li < (layout || []).length; li++) {
      const st = layout[li].stave;
      if (!st) continue;
      if (cx < st.getX() - sp || cx > st.getX() + st.getWidth() + sp) continue;
      const y0 = st.getYForLine(0), y4 = st.getYForLine(4);
      if (cy < y0 - sp * 5.5 || cy > y4 + sp * 5.5) continue;
      if (cy < y0 - sp * 1.1) return { zone: "above", mi: layout[li].mi };
      if (cy > y4 + sp * 1.1) return { zone: "below", mi: layout[li].mi };
      return { zone: "in-staff", mi: layout[li].mi };
    }
    return { zone: "in-staff", mi: null };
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
      if (ms.length === 1 && ms[0].isDot &&
          gBox.minX > nearestNote.x + sp * 0.55 && gBox.cx <= nearestNote.x + sp * 1.95 &&
          Math.abs(gBox.cy - nearestNote.y) < sp * 0.85) {
        return { kind: "dot", noteId: nearestNote.id, confidence: cand.confidence, label: "Puntillo", glyph: "•", box: gBox };
      }
      return null;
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
    if (meta.role === "rcell" && Array.isArray(meta.cell) && meta.cell.length) {
      const refSt = ms.find(m => m.isNoteheadLike) || ms[0];
      const hx = refSt.combinedHead ? refSt.combinedHead.x : refSt.meanX;
      const hy = refSt.combinedHead ? refSt.combinedHead.y : refSt.meanY;
      const hit = hitTestFn(hx, hy) || hitBox;
      if (hit) {
        return { kind: "rcell", hit, rawX: hx, cell: meta.cell, confidence: cand.confidence, label: `${meta.name} (${hit.label})`, glyph: meta.glyph, box: gBox };
      }
    }
    if (meta.role === "note" && meta.dur) {
      const headSt = ms.find(m => m.isNoteheadLike) || ms[0];
      const hx = headSt.combinedHead ? headSt.combinedHead.x : headSt.meanX;
      const hy = headSt.combinedHead ? headSt.combinedHead.y : headSt.meanY;
      const hit = hitTestFn(hx, hy);
      if (hit) {
        return { kind: "note", hit, rawX: hx, suggestedDur: meta.dur, dots: 0, confidence: cand.confidence, label: `${meta.name} ${hit.label}`, glyph: meta.glyph, box: gBox };
      }
    }
    return null;
  }

  // Razón de centro hueco de la UNIÓN de varios trazos (contorno + relleno): 0 = tinta cruza el centro (rellena), ~1 = hueca.
  function unionHollowRatio(ms, cx, cy) {
    let minR = Infinity, sumR = 0, n = 0;
    ms.forEach(m => {
      const pts = m.pts;
      for (let i = 0; i < pts.length; i++) {
        const r = Math.hypot(pts[i].x - cx, pts[i].y - cy);
        if (r < minR) minR = r;
        sumR += r; n++;
        if (i > 0) {
          const rm = Math.hypot((pts[i - 1].x + pts[i].x) * 0.5 - cx, (pts[i - 1].y + pts[i].y) * 0.5 - cy);
          if (rm < minR) minR = rm;
          sumR += rm; n++;
        }
      }
    });
    const meanR = n ? sumR / n : 0;
    return meanR > 0.5 ? minR / meanR : 0;
  }

  // ========================================================================
  // PARSER DE GRAFO 2D POR COMPÁS (núcleo StaffPad)
  // Recibe todos los trazos pendientes del compás/frase y devuelve una lista
  // ordenada de acciones musicales listas para ejecutar sin colisiones.
  // ========================================================================
  function parseMeasureStrokes(strokes, layout, hitTestFn, opts = {}) {
    if (!strokes || !strokes.length) return [];
    const sp = getStaffSpacing(layout);
    const items = strokes.map((pts, idx) => ({ idx, pts, m: strokeMetrics(pts, sp), used: false }));
    const actions = [];
    const inst = opts.instrument || "piano";
    const DUR_T = { w: 384, h: 192, q: 96, "8": 48, "16": 24, "32": 12, "64": 6 };

    // ---- PASADA 1B: DESCARTAR MICRO-REBOTES DE PUNTA SOLAPADOS (elimina puntillos fantasma) ----
    // Cualquier micro-trazo diminuto (isDot) que se solape o toque una cabeza, plica, corchete o barra
    // es un rebote al apoyar/levantar el lápiz o retoque de cabeza — jamás un puntillo real.
    items.forEach(it => {
      if (!it.m.isDot) return;
      const touchesOther = items.some(other => {
        if (other === it || other.m.isDot) return false;
        const gap = boxGap(it.m, other.m);
        return gap.dx <= sp * 0.14 && gap.dy <= sp * 0.14;
      });
      if (touchesOther) it.used = true;
    });

    // ---- PASADA 2A: TACHADO VIGOROSO (SCRATCH) → Borrar nota existente ----
    items.forEach(it => {
      if (it.used || !it.m.isScratch) return;
      const target = findNearestNote(it.m.cx, it.m.cy, layout);
      if (target.nearestNote && target.nearestDist < sp * 3.6) {
        it.used = true;
        actions.push({
          strokeIdxs: [it.idx],
          kind: "erase",
          noteId: target.nearestNote.id,
          confidence: 0.96,
          label: "Tachar → Borrar nota",
          box: groupBox([it.m])
        });
      }
    });

    // ---- PASADA 2B: TACHE (X) → 2 diagonales cruzadas sobre una nota existente (nunca plica + barra) ----
    for (let i = 0; i < items.length; i++) {
      if (items[i].used) continue;
      const a = items[i].m;
      if (a.isBeamLine || a.isVertical || a.isFlaggedStem || a.isDot) continue;
      const a0 = a.pts[0], a1 = a.pts[a.pts.length - 1];
      const aDiag = a.w > sp * 0.6 && a.h > sp * 0.6 && a.xReversals <= 1 && a.yReversals <= 1;
      if (!aDiag) continue;
      for (let j = i + 1; j < items.length; j++) {
        if (items[j].used) continue;
        const b = items[j].m;
        if (b.isBeamLine || b.isVertical || b.isFlaggedStem || b.isDot) continue;
        const b0 = b.pts[0], b1 = b.pts[b.pts.length - 1];
        const bDiag = b.w > sp * 0.6 && b.h > sp * 0.6 && b.xReversals <= 1 && b.yReversals <= 1;
        if (!bDiag || !segmentsIntersect(a0, a1, b0, b1)) continue;
        const sA = (a1.y - a0.y) / (a1.x - a0.x || 0.001);
        const sB = (b1.y - b0.y) / (b1.x - b0.x || 0.001);
        if (sA * sB >= 0) continue;
        const box = groupBox([a, b]);
        const target = findNearestNote(box.cx, box.cy, layout);
        if (target.nearestNote && target.nearestDist < sp * 2.2) {
          items[i].used = true;
          items[j].used = true;
          actions.push({
            strokeIdxs: [items[i].idx, items[j].idx],
            kind: "erase",
            noteId: target.nearestNote.id,
            confidence: 0.96,
            label: "Tache (X) → Borrar nota",
            box
          });
          break;
        }
      }
    }

    // ---- PASADA 2C: CORTE VERTICAL sobre barra existente → Quitar barra / Desagrupar ----
    items.forEach(it => {
      if (it.used || !it.m.isVertical || it.m.h < sp * 0.75 || it.m.h > sp * 4.6) return;
      const p0 = { x: it.m.cx, y: it.m.minY - sp * 0.35 };
      const p1 = { x: it.m.cx, y: it.m.maxY + sp * 0.35 };
      for (let li = 0; li < (layout || []).length; li++) {
        const beams = layout[li].beams || [];
        for (let bi = 0; bi < beams.length; bi++) {
          const b = beams[bi];
          if (segmentsIntersect(p0, p1, { x: b.x1, y: b.y1 }, { x: b.x2, y: b.y2 })) {
            it.used = true;
            actions.push({
              strokeIdxs: [it.idx],
              kind: "unbeam",
              mi: b.mi,
              vi: b.vi,
              noteIds: b.noteIds,
              cutX: it.m.cx,
              confidence: 0.96,
              label: "Corte vertical → Desagrupar / quitar barra",
              box: groupBox([it.m])
            });
            return;
          }
        }
      }
    });

    // ---- PASADA 2D: EDICIÓN DE LA NOTA RECIÉN CONVERTIDA (evita notas duplicadas) ----
    // Una plica, corchete o relleno dibujado justo después de convertir una cabeza EDITA esa misma nota;
    // nunca crea una segunda nota.
    const rc = opts.recentNote;
    if (rc && rc.id) {
      let rn = null;
      (layout || []).forEach(info => (info.notes || []).forEach(n => { if (n.id === rc.id) rn = { ...n, mi: info.mi }; }));
      if (rn && !rn.rest) {
        const kpDur = opts.defaultDur && DUR_T[opts.defaultDur] ? opts.defaultDur : "q";
        const filledDur = (kpDur === "w" || kpDur === "h") ? "q" : kpDur;
        const hasNewHeadNear = cx => items.some(o => !o.used && (o.m.isNoteheadLike || o.m.isCombinedNote) &&
          Math.abs(o.m.meanX - cx) <= sp * 1.8 && Math.abs(o.m.meanY - rn.y) > sp * 1.4);
        const pushEdit = (it, extra) => {
          it.used = true;
          actions.push({ strokeIdxs: [it.idx], kind: "note-edit", noteId: rn.id, confidence: 0.95, box: groupBox([it.m]), ...extra });
        };

        // (a) Relleno o re-trazo sobre la cabeza recién convertida
        items.forEach(it => {
          if (it.used) return;
          const m = it.m;
          if (!(m.isNoteheadLike || m.isFilledHead) || m.isVertical) return;
          if (Math.abs(m.meanX - rn.x) <= sp * 1.3 && Math.abs(m.meanY - rn.y) <= sp * 0.9) {
            if (rc.bareHead && rc.hollow) pushEdit(it, { setDuration: filledDur, label: "Relleno → cabeza rellena", fillEdit: true });
            else pushEdit(it, { noop: true, label: "Trazo absorbido (misma nota)" });
          }
        });

        // (b) Plica dibujada tras la cabeza (con o sin corchete integrado en el mismo trazo)
        items.forEach(it => {
          if (it.used || !rc.bareHead) return;
          const m = it.m;
          if (!(m.isVertical || m.isFlaggedStem)) return;
          if (Math.abs(m.cx - rn.x) > sp * 2.0) return;
          if (!(m.maxY >= rn.y - sp * 1.2 && m.minY <= rn.y + sp * 1.2)) return;
          if (hasNewHeadNear(m.cx)) return;
          let d = rc.hollow ? "h" : (["q", "8", "16", "32", "64"].includes(rn.dur) ? rn.dur : "q");
          if (m.isFlaggedStem && !rc.hollow) d = "8";
          pushEdit(it, { setDuration: d, label: m.isFlaggedStem ? "Plica con corchete → Corchea" : "Plica → " + (rc.hollow ? "Blanca" : "Negra"), stemEdit: true });
        });

        // (c) Corchete adicional pegado al extremo libre de la plica de la nota reciente
        if ((rc.stemmed || actions.some(a => a.stemEdit)) && ["q", "8", "16", "32"].includes(rn.dur) && rn.stemX !== undefined) {
          const stemUp = Math.abs((rn.stemYBot || 0) - rn.y) < Math.abs((rn.stemYTop || 0) - rn.y);
          const tipY = stemUp ? rn.stemYTop : rn.stemYBot;
          items.forEach(it => {
            if (it.used) return;
            const m = it.m;
            if (m.isVertical || m.isFlaggedStem || m.isDot || m.isBeamLine || m.isScratch || m.isClosedOval) return;
            if (m.w > sp * 2.5 || m.h > sp * 2.6) return;
            if (m.minX >= rn.stemX - sp * 0.9 && m.minX <= rn.stemX + sp * 1.1 && m.maxX > rn.stemX + sp * 0.35 &&
                Math.abs(m.cy - tipY) <= sp * 3.2) {
              pushEdit(it, { addFlag: true, label: "Corchete → subdividir figura" });
            }
          });
        }
      }
    }

    // ---- PASADA 3: RECONOCIMIENTO $P EN ZONA ARRIBA/ABAJO DEL PENTAGRAMA (Dinámicas, técnicas, articulaciones) ----
    // Excluir trazos pegados al extremo de una plica (corchetes de notas agudas/graves pertenecen a la nota, no a dinámica)
    const allStemsPre = items.filter(it => !it.used && (it.m.isVertical || it.m.isFlaggedStem));
    const nearAnyStemTip = m => allStemsPre.some(st =>
      m.minX <= st.m.maxX + sp * 1.2 && m.maxX >= st.m.minX - sp * 0.8 &&
      (Math.abs(m.cy - st.m.minY) <= sp * 2.4 || Math.abs(m.cy - st.m.maxY) <= sp * 2.4)
    ) || (layout || []).some(info => (info.notes || []).some(n => {
      if (n.rest || !n.beamed) return false;
      const sx = n.stemX !== undefined ? n.stemX : n.x;
      const tipY = Math.abs((n.stemYBot || 0) - n.y) < Math.abs((n.stemYTop || 0) - n.y) ? n.stemYTop : n.stemYBot;
      return m.minX <= sx + sp * 1.15 && m.maxX >= sx - sp * 1.15 && Math.abs(m.cy - tipY) <= sp * 2.2;
    }));
    const outZoneItems = items.filter(it => {
      if (it.used || it.m.isVertical || it.m.isFlaggedStem || it.m.isBeamLine || it.m.isArc || it.m.isDigitThree) return false;
      if (nearAnyStemTip(it.m)) return false;
      const z = staffZoneAt(it.m.cx, it.m.cy, layout, sp).zone;
      return z === "above" || z === "below";
    });
    if (outZoneItems.length) {
      // Agrupar trazos cercanos en zona superior/inferior (ej. mf, pp, pizz., rit.)
      const ozGroups = [];
      outZoneItems.forEach(it => {
        let best = null, bestD = Infinity;
        ozGroups.forEach(g => {
          const gBox = groupBox(g.map(x => x.m));
          const gap = boxGap(gBox, it.m);
          if (gap.dx <= sp * 1.6 && gap.dy <= sp * 1.4) {
            const d = Math.hypot(gBox.cx - it.m.cx, gBox.cy - it.m.cy);
            if (d < bestD) { bestD = d; best = g; }
          }
        });
        if (best) best.push(it);
        else ozGroups.push([it]);
      });

      ozGroups.forEach(g => {
        const ms = g.map(x => x.m);
        const box = groupBox(ms);
        const { nearestNote, nearestDist } = findNearestNote(box.cx, box.cy, layout);
        // Punto solo encima/debajo de una nota existente → Staccato
        if (g.length === 1 && ms[0].isDot && nearestNote && Math.abs(nearestNote.x - ms[0].cx) < sp * 1.8 && nearestDist < sp * 3.8) {
          g[0].used = true;
          actions.push({
            strokeIdxs: [g[0].idx],
            kind: "staccato",
            noteId: nearestNote.id,
            confidence: 0.94,
            label: "Punto → Staccato",
            box
          });
          return;
        }
        if (typeof CzRecognizer !== "undefined") {
          const cands = CzRecognizer.recognize(g.map(x => x.pts), {
            limit: 3,
            context: "near-note",
            instrument: inst,
            minConfidence: 0.56,
            minMargin: 0.16,
            queryScale: Math.max(box.w, box.h) / sp
          });
          if (cands.length) {
            const mapped = cands.map(c => candToResult(c, ms, sp, box, nearestNote, hitTestFn)).filter(Boolean);
            if (mapped.length) {
              g.forEach(x => { x.used = true; });
              const top = mapped[0];
              top.choices = mapped.slice(0, 3);
              top.strokeIdxs = g.map(x => x.idx);
              actions.push(top);
            }
          }
        }
      });
    }

    // ---- PASADA 3B: CÉLULAS RÍTMICAS ENTRENADAS POR EL USUARIO (Subcategoría 3b) ----
    // Si el músico entrenó un trazo abreviado o célula rítmica en una misma altura, se reconoce directo.
    // (Cuando dibuja varias cabezas en distintas alturas melódicas, la Pasada 4 conserva cada altura exacta.)
    const preRcellItems = items.filter(it => !it.used);
    if (preRcellItems.length && typeof CzRecognizer !== "undefined") {
      const headLike = preRcellItems.filter(it => it.m.isNoteheadLike || it.m.isCombinedNote);
      const stemCnt = preRcellItems.filter(it => it.m.isVertical || it.m.isFlaggedStem).length;
      const headYs = headLike.map(it => it.m.combinedHead ? it.m.combinedHead.y : it.m.meanY);
      const ySpread = headYs.length >= 2 ? (Math.max(...headYs) - Math.min(...headYs)) : 0;
      const isMelodicPhrase = stemCnt >= 2 && headYs.length >= 2 && ySpread > sp * 0.85;
      if (!isMelodicPhrase) {
        const rcCands = CzRecognizer.recognize(preRcellItems.map(x => x.pts), {
          limit: 3,
          context: "rcell-only",
          instrument: inst,
          minConfidence: 0.82
        });
        if (rcCands.length) {
          const ms = preRcellItems.map(x => x.m);
          const box = groupBox(ms);
          const mapped = rcCands.map(c => candToResult(c, ms, sp, box, null, hitTestFn)).filter(Boolean);
          if (mapped.length) {
            preRcellItems.forEach(x => { x.used = true; });
            const top = mapped[0];
            top.choices = mapped.slice(0, 3);
            top.strokeIdxs = preRcellItems.map(x => x.idx);
            actions.push(top);
          }
        }
      }
    }

    // ---- PASADA 4: ENSAMBLAJE 2D DE NOTAS, ACORDES, PLICAS, CORCHETES Y BARRAS DEL MISMO COMPÁS ----
    // 4A. Identificar primero plicas (verticales y plicas con corchete integrado) y sus CORCHETES
    //     ANTES de clasificar cabezas, para que un corchete NUNCA sea robado como cabeza de acorde.
    const stemItems = items.filter(it => !it.used && (it.m.isVertical || it.m.isFlaggedStem));
    const stemFlagsMap = new Map(); // stem.idx -> [flagItem, ...]
    const stemStubsMap = new Map(); // stem.idx -> [stubItem, ...] (barras parciales internas ej. ♪. 𝅘𝅥𝅯)
    const flagUsedSet = new Set();

    stemItems.forEach(sIt => {
      const st = sIt.m;
      const stemX = st.isFlaggedStem ? (st.minX + sp * 0.25) : st.cx;
      // Determinar qué extremo de la plica tiene la cabeza (abajo = plica arriba; arriba = plica abajo)
      const nearHeadCand = items.filter(it =>
        !it.used && it !== sIt && !it.m.isVertical && !it.m.isFlaggedStem && !it.m.isDot && !it.m.isBeamLine &&
        (it.m.isNoteheadLike || it.m.isCombinedNote) &&
        Math.abs(it.m.cx - stemX) <= sp * 1.65 &&
        it.m.maxY >= st.minY - sp * 1.4 && it.m.minY <= st.maxY + sp * 1.4
      );
      if (!nearHeadCand.length) return;
      // La cabeza real se distingue de los corchetes:
      // - Plica arriba: cabeza abajo a la IZQUIERDA (o centrada) en la plica; corchetes arriba a la DERECHA.
      // - Plica abajo: cabeza arriba a la DERECHA (o centrada) en la plica; corchetes abajo a la DERECHA.
      // Además, los trazos dentro del pentagrama pesan mucho más que corchetes fuera de las 5 líneas.
      let botScore = 0, topScore = 0;
      nearHeadCand.forEach(h => {
        const dBot = Math.abs(h.m.cy - st.maxY);
        const dTop = Math.abs(h.m.cy - st.minY);
        const inStaff = staffZoneAt(h.m.cx, h.m.cy, layout, sp).zone === "in-staff";
        const isRightFlagLike = h.m.minX >= stemX - sp * 0.4 && h.m.cx > stemX + sp * 0.25 && !h.m.isClosedOval;
        const wStaff = inStaff ? 3 : 1;
        if (dBot <= dTop) {
          botScore += wStaff * (h.m.cx <= stemX + sp * 0.25 ? 4 : (isRightFlagLike ? 0.5 : 1));
        } else {
          topScore += wStaff * (isRightFlagLike ? 0.5 : 2);
        }
      });
      const stemUp = botScore >= topScore;
      const tipY = stemUp ? st.minY : st.maxY;
      const headEndY = stemUp ? st.maxY : st.minY;

      // Buscar todos los corchetes (flags) en el extremo libre (tipY) extendiéndose a la DERECHA de la plica,
      // y ganchos/barras parciales internas (stubs) extendiéndose a la IZQUIERDA en el extremo libre (ej. ♪. 𝅘𝅥𝅯)
      const flags = [], stubs = [];
      items.forEach(it => {
        if (it.used || it === sIt || flagUsedSet.has(it.idx)) return;
        const m = it.m;
        if (m.isVertical || m.isFlaggedStem || m.isDot || m.isBeamLine || m.isArc || m.isDigitThree || m.isScratch || m.isClosedOval) return;
        if (m.w > sp * 2.5 || m.h > sp * 2.6) return;
        // Si un trazo horizontal abarca 2+ plicas, es una barra parcial/secundaria (Pasada 4F), NUNCA un corchete individual
        if (m.w > sp * 1.1 && m.h < m.w * 0.65) {
          const spannedStems = stemItems.filter(os => {
            const osx = os.m.isFlaggedStem ? (os.m.minX + sp * 0.25) : os.m.cx;
            return osx >= m.minX - sp * 0.48 && osx <= m.maxX + sp * 0.48 &&
              m.cy >= os.m.minY - sp * 2.4 && m.cy <= os.m.maxY + sp * 2.4;
          }).length;
          if (spannedStems >= 2) return;
        }
        const inFlagZone = stemUp
          ? (m.cy >= tipY - sp * 0.9 && m.cy <= tipY + sp * 3.2 && m.cy < headEndY - sp * 0.9)
          : (m.cy <= tipY + sp * 0.9 && m.cy >= tipY - sp * 3.2 && m.cy > headEndY + sp * 0.9);
        if (!inFlagZone) return;
        const startsNearStem = m.minX >= stemX - sp * 0.9 && m.minX <= stemX + sp * 1.1;
        const extendsRight = m.maxX > stemX + sp * 0.35;
        if (startsNearStem && extendsRight) {
          flags.push(it);
          flagUsedSet.add(it.idx);
          return;
        }
        // Gancho/barra parcial hacia la izquierda cerca del extremo libre de la plica (ej. ♪. 𝅘𝅥𝅯 o 𝅘𝅥𝅯 ♪ 𝅘𝅥𝅯, nunca cabezas / de acorde)
        const nearTipStub = Math.abs(m.cy - tipY) <= sp * 1.95 && Math.abs(m.cy - headEndY) >= sp * 1.15;
        const endsNearStem = m.maxX >= stemX - sp * 0.95 && m.maxX <= stemX + sp * 0.95;
        const extendsLeft = m.minX < stemX - sp * 0.35;
        if (nearTipStub && endsNearStem && extendsLeft && m.w >= sp * 0.48 && m.h <= m.w * 0.52 && m.straightness > 0.76) {
          stubs.push(it);
          flagUsedSet.add(it.idx);
        }
      });
      if (flags.length) stemFlagsMap.set(sIt.idx, flags);
      if (stubs.length) stemStubsMap.set(sIt.idx, stubs);
    });

    // Ahora sí: recolectar cabezas (excluyendo los corchetes ya reservados) y barras
    const rawHeadItems = items.filter(it => !it.used && !flagUsedSet.has(it.idx) && (it.m.isNoteheadLike || it.m.isCombinedNote));
    const beamItems = items.filter(it => !it.used && !flagUsedSet.has(it.idx) && it.m.isBeamLine);

    // 4A'. FUSIÓN DE TRAZOS DE UNA MISMA CABEZA: contorno ○ + relleno (o cabeza dibujada en 2 gestos) = 1 sola cabeza.
    //      Si el interior queda cruzado por tinta → cabeza RELLENA (negra); si queda vacío → HUECA (blanca/redonda).
    const headClusters = [];
    rawHeadItems.forEach(it => {
      const m = it.m;
      const px = m.combinedHead ? m.combinedHead.x : m.meanX;
      const py = m.combinedHead ? m.combinedHead.y : m.meanY;
      let target = null;
      for (let k = 0; k < headClusters.length && !target; k++) {
        const c = headClusters[k];
        const inside = px >= c.minX - sp * 0.2 && px <= c.maxX + sp * 0.2 && py >= c.minY - sp * 0.2 && py <= c.maxY + sp * 0.2;
        if ((Math.abs(px - c.x) <= sp * 0.75 && Math.abs(py - c.y) <= sp * 0.65) || inside) target = c;
      }
      if (target) {
        target.items.push(it);
        target.minX = Math.min(target.minX, m.minX); target.maxX = Math.max(target.maxX, m.maxX);
        target.minY = Math.min(target.minY, m.minY); target.maxY = Math.max(target.maxY, m.maxY);
        if (!m.combinedHead) { target.x = (target.minX + target.maxX) / 2; target.y = (target.minY + target.maxY) / 2; }
      } else {
        headClusters.push({
          items: [it], minX: m.minX, maxX: m.maxX, minY: m.minY, maxY: m.maxY,
          x: m.combinedHead ? m.combinedHead.x : m.meanX, y: m.combinedHead ? m.combinedHead.y : m.meanY
        });
      }
    });
    headClusters.forEach(c => {
      if (c.items.length === 1) {
        const m = c.items[0].m;
        c.hollow = m.combinedHead ? m.combinedHead.hollow : m.isClosedOval;
        c.hollowRatio = m.hollowRatio;
      } else {
        c.hollowRatio = unionHollowRatio(c.items.map(i => i.m), c.x, c.y);
        c.hollow = c.hollowRatio >= 0.40;
      }
    });

    // 4B. Formar nodos de nota/acorde:
    //     Un nodo por cada cabeza fusionada; las cabezas apiladas (≥ 0.8·sp de separación vertical)
    //     en la misma columna forman un acorde — funciona sin importar el orden del trazo.
    const noteNodes = [];

    headClusters.forEach(c => {
      const hx = c.x, hy = c.y;
      const hollow = c.hollow;
      const hit = hitTestFn(hx, hy);
      if (!hit) return;

      // Buscar nodo existente en el mismo compás y misma columna vertical (acorde)
      let targetNode = null;
      for (let k = 0; k < noteNodes.length; k++) {
        const nd = noteNodes[k];
        if (nd.mi !== hit.mi) continue;
        const dx = Math.abs(hx - nd.x);
        const dyMin = Math.min(...nd.heads.map(h => Math.abs(hy - h.y)));
        const dyMax = Math.max(...nd.heads.map(h => Math.abs(hy - h.y)));
        if (dx <= sp * 1.45 && dyMin >= sp * 0.8 && dyMax <= sp * 5.0) {
          targetNode = nd;
          break;
        }
      }
      const headObj = { it: c.items[0], its: c.items, x: hx, y: hy, hollow, hollowRatio: c.hollowRatio, hit };
      if (targetNode) {
        targetNode.heads.push(headObj);
        targetNode.x = targetNode.heads.reduce((s, h) => s + h.x, 0) / targetNode.heads.length;
        if (c.items.some(i => i.m.isCombinedNote)) targetNode.hasCombinedStem = true;
      } else {
        noteNodes.push({
          mi: hit.mi,
          x: hx,
          heads: [headObj],
          stem: null,
          hasCombinedStem: c.items.some(i => i.m.isCombinedNote),
          flags: 0,
          stubs: 0,
          dots: 0,
          beamCount: 0,
          beamGroup: null,
          accidental: null,
          tieNext: false,
          slurStart: false,
          slurEnd: false,
          tuplet: null,
          tupletId: null,
          extraStrokeIdxs: []
        });
      }
    });

    // 4C. Vincular cada plica (STEM o FLAGGED_STEM) al nodo de nota más cercano horizontalmente (cabeza primero O plica primero)
    stemItems.forEach(sIt => {
      const stemX = sIt.m.isFlaggedStem ? (sIt.m.minX + sp * 0.25) : sIt.m.cx;
      let bestNode = null, bestDx = sp * 1.75;
      noteNodes.forEach(nd => {
        if (nd.stem) return;
        const minHeadY = Math.min(...nd.heads.map(h => h.y));
        const maxHeadY = Math.max(...nd.heads.map(h => h.y));
        const dx = Math.abs(stemX - nd.x);
        const yOverlap = sIt.m.maxY >= minHeadY - sp * 1.6 && sIt.m.minY <= maxHeadY + sp * 1.6;
        if (dx < bestDx && yOverlap) {
          bestDx = dx;
          bestNode = nd;
        }
      });
      if (bestNode) {
        bestNode.stem = sIt;
        sIt.used = true;
        if (sIt.m.isFlaggedStem) bestNode.flags += 1;
        const preFlags = stemFlagsMap.get(sIt.idx) || [];
        preFlags.forEach(fIt => {
          bestNode.flags += 1;
          bestNode.extraStrokeIdxs.push(fIt.idx);
          fIt.used = true;
        });
        const preStubs = stemStubsMap.get(sIt.idx) || [];
        preStubs.forEach(stIt => {
          bestNode.stubs += 1;
          bestNode.extraStrokeIdxs.push(stIt.idx);
          stIt.used = true;
        });
      }
    });

    // Marcar todas las cabezas ya incorporadas a noteNodes como usadas
    noteNodes.forEach(nd => nd.heads.forEach(h => h.its.forEach(i => { i.used = true; })));

    // 4D. Vincular puntillos (DOT) con geometría estricta anti-fantasma:
    //     - Trazo diminuto separado (isDot) colocado explícitamente a la DERECHA de la cabeza y la plica
    //       (dot.minX > head.maxX con brecha limpia, sin solaparse jamás con cabeza, plica, corchete ni barra).
    //     - Centro vertical alineado con la cabeza (|dot.cy - head.cy| < sp * 0.85).
    const sortedForDots = noteNodes.slice().sort((a, b) => a.x - b.x);
    items.forEach(it => {
      if (it.used || !it.m.isDot) return;
      let attached = false;
      for (let k = 0; k < sortedForDots.length; k++) {
        const nd = sortedForDots[k];
        const headMaxX = Math.max(...nd.heads.map(h => Math.max(...h.its.map(i => i.m.maxX))));
        const rightEdgeX = nd.stem ? Math.max(headMaxX, nd.stem.m.maxX) : headMaxX;
        const closestHead = nd.heads.reduce((best, h) => Math.abs(it.m.cy - h.y) < Math.abs(it.m.cy - best.y) ? h : best, nd.heads[0]);
        const nextNd = sortedForDots[k + 1];
        const clearFromHeadAndStem = it.m.minX > headMaxX && it.m.minX >= rightEdgeX + sp * 0.14;
        const withinRightRange = it.m.cx <= rightEdgeX + sp * 1.85 && (!nextNd || it.m.maxX < nextNd.x - sp * 0.45);
        const alignedVertically = Math.abs(it.m.cy - closestHead.y) < sp * 0.85;
        if (clearFromHeadAndStem && withinRightRange && alignedVertically) {
          nd.dots = Math.min(2, nd.dots + 1);
          nd.extraStrokeIdxs.push(it.idx);
          it.used = true;
          attached = true;
          break;
        }
      }
      if (!attached) {
        const { nearestNote, nearestDist } = findNearestNote(it.m.cx, it.m.cy, layout);
        if (nearestNote) {
          // Puntillo explícito a la derecha de una nota ya existente
          if (it.m.minX > nearestNote.x + sp * 0.55 && it.m.cx <= nearestNote.x + sp * 1.95 && Math.abs(it.m.cy - nearestNote.y) < sp * 0.85) {
            it.used = true;
            actions.push({
              strokeIdxs: [it.idx],
              kind: "dot",
              noteId: nearestNote.id,
              confidence: 0.94,
              label: "Puntillo",
              glyph: "•",
              box: groupBox([it.m])
            });
            return;
          }
          // Punto claramente encima o debajo de nota existente → Staccato
          if (Math.abs(nearestNote.x - it.m.cx) < sp * 1.25 && Math.abs(it.m.cy - nearestNote.y) >= sp * 0.9 && nearestDist < sp * 3.4) {
            it.used = true;
            actions.push({
              strokeIdxs: [it.idx],
              kind: "staccato",
              noteId: nearestNote.id,
              confidence: 0.94,
              label: "Punto → Staccato",
              box: groupBox([it.m])
            });
            return;
          }
        }
        // Cualquier otro micro-punto aislado se descarta como rebote accidental (jamás activa puntillo fantasma)
        it.used = true;
      }
    });

    // 4E. Vincular corchetes cortos (flags) pegados al extremo libre de una plica (excluyendo barras, «3» y arcos)
    items.forEach(it => {
      if (it.used || it.m.isDot || it.m.isVertical || it.m.isFlaggedStem || it.m.isBeamLine || it.m.isArc || it.m.isDigitThree || it.m.isClosedOval || it.m.isScratch) return;
      if (it.m.w > sp * 2.0 || it.m.h > sp * 2.4) return;
      for (let k = 0; k < noteNodes.length; k++) {
        const nd = noteNodes[k];
        if (!nd.stem) continue;
        const st = nd.stem.m;
        const nearX = it.m.minX <= st.maxX + sp * 1.1 && it.m.maxX >= st.minX - sp * 0.6;
        const nearTop = Math.abs(it.m.cy - st.minY) < sp * 1.5;
        const nearBot = Math.abs(it.m.cy - st.maxY) < sp * 1.5;
        if (nearX && (nearTop || nearBot)) {
          nd.flags++;
          nd.extraStrokeIdxs.push(it.idx);
          it.used = true;
          break;
        }
      }
    });

    // 4F. Reconocimiento real de BARRAS HORIZONTALES/DIAGONALES (beamStrokes) para 2, 3, 4+ notas y ritmos combinados:
    //     - Regla de conteo por nota: 1 barra → "8", 2 barras → "16", 3 barras → "32", 4 barras → "64".
    //     - Funciona tanto en el lote pendiente (noteNodes) como RETROACTIVAMENTE sobre notas recién escritas en el compás.
    const newlyBeamedNoteIds = new Set();
    const retroGroups = new Map(); // groupKey -> { mi, vi, noteOrder: Map<id, noteMeta>, counts: Map<id, number>, strokeIdxs: [], ms: [] }
    const sortedBeamItems = beamItems.slice().sort((a, b) => b.m.w - a.m.w);

    sortedBeamItems.forEach(bIt => {
      if (bIt.used) return;
      const m = bIt.m;
      const p0 = m.pts[0], p1 = m.pts[m.pts.length - 1];
      const tolX = m.w < sp * 2.2 ? sp * 0.50 : sp * 0.80;
      const leftX = m.minX - tolX;
      const rightX = m.maxX + tolX;

      // (i) Conteo por nota sobre nodos recién escritos en este lote (2, 3, 4+ notas y barras parciales)
      const spannedNew = noteNodes.filter(nd => {
        const sx = nd.stem ? (nd.stem.m.isFlaggedStem ? nd.stem.m.minX + sp * 0.25 : nd.stem.m.cx) : nd.x;
        const inX = (nd.x >= leftX && nd.x <= rightX) || (sx >= leftX && sx <= rightX);
        if (!inX) return false;
        const refX = (sx >= leftX && sx <= rightX) ? sx : nd.x;
        const t = (refX - p0.x) / ((p1.x - p0.x) || 1);
        const lineY = p0.y + Math.max(0, Math.min(1, t)) * (p1.y - p0.y);
        const yTop = nd.stem ? nd.stem.m.minY : (Math.min(...nd.heads.map(h => h.y)) - sp * 3.8);
        const yBot = nd.stem ? nd.stem.m.maxY : (Math.max(...nd.heads.map(h => h.y)) + sp * 3.8);
        // Margen vertical amplio (±2.85·sp) para apilar cómodamente 2, 3 o 4 barras paralelas (semicorcheas/fusas)
        return lineY >= yTop - sp * 2.85 && lineY <= yBot + sp * 2.85;
      }).sort((a, b) => a.x - b.x);

      if (spannedNew.length >= 2) {
        const existingGids = [...new Set(spannedNew.map(n => n.beamGroup).filter(Boolean))];
        const gid = existingGids[0] || ("bg-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5));
        if (existingGids.length > 1) {
          noteNodes.forEach(nd => { if (existingGids.includes(nd.beamGroup)) nd.beamGroup = gid; });
        }
        spannedNew.forEach(nd => {
          nd.beamCount++;
          nd.beamGroup = gid;
        });
        spannedNew[0].extraStrokeIdxs.push(bIt.idx);
        bIt.used = true;
        return;
      }
      if (spannedNew.length === 1 && m.w <= sp * 1.95) {
        // Barra parcial horizontal corta tocando una sola plica (ej. ♪. 𝅘𝅥𝅯 o síncopa 𝅘𝅥𝅯 ♪ 𝅘𝅥𝅯)
        spannedNew[0].stubs++;
        spannedNew[0].extraStrokeIdxs.push(bIt.idx);
        bIt.used = true;
        return;
      }

      // (ii) Actualización RETROACTIVA sobre notas ya escritas en el pentagrama (incl. compás contiguo del mismo sistema)
      const BEAMABLE = new Set(["q", "8", "16", "32", "64"]);
      const candidateNotes = [];
      (layout || []).forEach(info => {
        const stY0 = info.stave ? info.stave.getYForLine(0) : 0;
        (info.notes || []).forEach(n => {
          if (n.rest || !BEAMABLE.has(n.dur)) return;
          const sx = n.stemX !== undefined ? n.stemX : n.x;
          const inX = (n.x >= leftX && n.x <= rightX) || (sx >= leftX && sx <= rightX);
          if (!inX) return;
          const refX = (sx >= leftX && sx <= rightX) ? sx : n.x;
          const t = (refX - p0.x) / ((p1.x - p0.x) || 1);
          const lineY = p0.y + Math.max(0, Math.min(1, t)) * (p1.y - p0.y);
          const yTop = n.stemYTop !== undefined ? n.stemYTop : (n.y - sp * 3.8);
          const yBot = n.stemYBot !== undefined ? n.stemYBot : (n.y + sp * 3.8);
          if (lineY >= yTop - sp * 2.85 && lineY <= yBot + sp * 2.85) {
            candidateNotes.push({ ...n, mi: info.mi, sysY0: Math.round(stY0 / 20) });
          }
        });
      });

      if (candidateNotes.length >= 2) {
        const vi = candidateNotes[0].vi;
        const sysY0 = candidateNotes[0].sysY0;
        const sameVoice = candidateNotes
          .filter(n => n.vi === vi && n.sysY0 === sysY0)
          .sort((a, b) => (a.mi - b.mi) || (a.idx - b.idx));
        if (sameVoice.length >= 2) {
          const baseMi = sameVoice[0].mi;
          const gKey = `${sysY0}:v${vi}`;
          let rg = null;
          for (const existing of retroGroups.values()) {
            if (existing.vi === vi && existing.sysY0 === sysY0 && sameVoice.some(n => existing.counts.has(n.id))) {
              rg = existing;
              break;
            }
          }
          if (!rg) {
            rg = { mi: baseMi, vi, sysY0, notesById: new Map(), counts: new Map(), strokeIdxs: [], ms: [] };
            retroGroups.set(gKey + ":" + retroGroups.size, rg);
          }
          if (baseMi < rg.mi) rg.mi = baseMi;
          sameVoice.forEach(n => {
            rg.notesById.set(n.id, n);
            rg.counts.set(n.id, (rg.counts.get(n.id) || 0) + 1);
            newlyBeamedNoteIds.add(n.id);
          });
          rg.strokeIdxs.push(bIt.idx);
          rg.ms.push(m);
          bIt.used = true;
        }
      }
    });

    // 4F-bis. Consolidar barras parciales/mixtas en lote pendiente
    noteNodes.forEach(nd => {
      if (nd.beamGroup) {
        if (nd.stubs > 0) { nd.beamCount += nd.stubs; nd.stubs = 0; }
        if (nd.flags > 0) { nd.beamCount += nd.flags; nd.flags = 0; }
      } else if (nd.stubs > 0) {
        nd.flags += nd.stubs;
        nd.stubs = 0;
      }
    });

    // Incorporar ganchos/barras parciales cortas sobre 1 sola nota en actualización retroactiva
    items.forEach(it => {
      if (it.used || it.m.isDot || it.m.isVertical || it.m.isArc || it.m.isDigitThree || it.m.isScratch || it.m.isClosedOval) return;
      const m = it.m;
      if (m.w < sp * 0.48 || m.w > sp * 2.1 || m.h > sp * 1.3 || m.straightness < 0.72) return;
      for (let li = 0; li < (layout || []).length; li++) {
        const hitN = (layout[li].notes || []).find(n => {
          if (n.rest || !(n.beamed || newlyBeamedNoteIds.has(n.id))) return false;
          const sx = n.stemX !== undefined ? n.stemX : n.x;
          const tipY = Math.abs((n.stemYBot || 0) - n.y) < Math.abs((n.stemYTop || 0) - n.y) ? n.stemYTop : n.stemYBot;
          return m.minX <= sx + sp * 1.15 && m.maxX >= sx - sp * 1.15 && Math.abs(m.cy - tipY) <= sp * 2.4 && Math.abs(m.cy - n.y) >= sp * 1.15;
        });
        if (hitN) {
          it.used = true;
          let attachedToGroup = false;
          for (const rg of retroGroups.values()) {
            if (rg.counts.has(hitN.id)) {
              rg.counts.set(hitN.id, rg.counts.get(hitN.id) + 1);
              rg.strokeIdxs.push(it.idx);
              rg.ms.push(m);
              attachedToGroup = true;
              break;
            }
          }
          if (!attachedToGroup) {
            actions.push({
              strokeIdxs: [it.idx],
              kind: "beam",
              mi: layout[li].mi,
              vi: hitN.vi,
              noteIds: [hitN.id],
              beamCountsByNoteId: { [hitN.id]: 1 },
              alreadyBeamed: true,
              partial: true,
              confidence: 0.94,
              label: "Barra parcial → Subdividir nota",
              box: groupBox([m])
            });
          }
          return;
        }
      }
    });

    // Emitir las acciones retroactivas consolidadas con conteo exacto de barras por nota
    retroGroups.forEach(rg => {
      const ordered = Array.from(rg.notesById.values()).sort((a, b) => (a.mi - b.mi) || (a.idx - b.idx));
      const beamCountsByNoteId = {};
      ordered.forEach(n => { beamCountsByNoteId[n.id] = rg.counts.get(n.id) || 1; });
      const alreadyBeamed = ordered.every(n => n.beamed);
      const maxBeams = Math.max(...Object.values(beamCountsByNoteId));
      const figName = maxBeams >= 3 ? "fusas" : maxBeams === 2 ? "semicorcheas" : "corcheas";
      actions.push({
        strokeIdxs: rg.strokeIdxs,
        kind: "beam",
        mi: rg.mi,
        vi: rg.vi,
        noteIds: ordered.map(n => n.id),
        beamCountsByNoteId,
        alreadyBeamed,
        confidence: 0.96,
        label: alreadyBeamed
          ? `Barra adicional → Subdividir ${ordered.length} notas`
          : `Barras (${maxBeams}) → ${ordered.length} ${figName}`,
        box: groupBox(rg.ms)
      });
    });

    // 4G. ARCOS CURVOS (⌒ / ⌣) → Ligadura de prolongación (Tie, misma altura) o de fraseo (Slur, distinta altura)
    const sortedNewNodes = noteNodes.slice().sort((a, b) => (a.mi - b.mi) || (a.x - b.x));
    const allExistingNotes = [];
    (layout || []).forEach(info => (info.notes || []).forEach(n => { if (!n.rest) allExistingNotes.push({ ...n, mi: info.mi }); }));
    allExistingNotes.sort((a, b) => (a.mi - b.mi) || (a.idx - b.idx));

    items.forEach(it => {
      if (it.used || !it.m.isArc) return;
      const m = it.m;
      const pFirst = m.pts[0], pLast = m.pts[m.pts.length - 1];
      const leftPt = pFirst.x <= pLast.x ? pFirst : pLast;
      const rightPt = pFirst.x <= pLast.x ? pLast : pFirst;

      // (i) Conectar dos nodos recién escritos en este mismo compás
      if (sortedNewNodes.length >= 2) {
        let nA = null, dA = sp * 2.8, nB = null, dB = sp * 2.8;
        sortedNewNodes.forEach(nd => {
          const hy = nd.heads[0].y;
          const da = Math.hypot(nd.x - leftPt.x, (hy - leftPt.y) * 0.55);
          const db = Math.hypot(nd.x - rightPt.x, (hy - rightPt.y) * 0.55);
          if (da < dA) { dA = da; nA = nd; }
          if (db < dB) { dB = db; nB = nd; }
        });
        if (nA && nB && nA !== nB && nA.x < nB.x) {
          const idxA = sortedNewNodes.indexOf(nA), idxB = sortedNewNodes.indexOf(nB);
          const samePitch = nA.heads.some(h1 => nB.heads.some(h2 => h1.hit.key === h2.hit.key));
          if (idxB === idxA + 1 && samePitch) {
            nA.tieNext = true;
          } else {
            nA.slurStart = true;
            nB.slurEnd = true;
          }
          nA.extraStrokeIdxs.push(it.idx);
          it.used = true;
          return;
        }
      }

      // (ii) Conectar dos notas ya grabadas en layout
      if (allExistingNotes.length >= 2) {
        let eA = null, dA = sp * 3.4, eB = null, dB = sp * 3.4;
        allExistingNotes.forEach(n => {
          const da = Math.hypot(n.x - leftPt.x, (n.y - leftPt.y) * 0.55);
          const db = Math.hypot(n.x - rightPt.x, (n.y - rightPt.y) * 0.55);
          if (da < dA) { dA = da; eA = n; }
          if (db < dB) { dB = db; eB = n; }
        });
        if (eA && eB && eA.id !== eB.id && eA.vi === eB.vi) {
          const idxA = allExistingNotes.indexOf(eA), idxB = allExistingNotes.indexOf(eB);
          const first = idxA < idxB ? eA : eB, second = idxA < idxB ? eB : eA;
          const sameVoiceList = allExistingNotes.filter(n => n.vi === first.vi);
          const isAdj = sameVoiceList.indexOf(second) === sameVoiceList.indexOf(first) + 1;
          const samePitch = (first.keys || []).some(k => (second.keys || []).includes(k));
          it.used = true;
          if (isAdj && samePitch) {
            actions.push({
              strokeIdxs: [it.idx],
              kind: "tie",
              noteId: first.id,
              confidence: 0.94,
              label: "Arco → Ligadura de prolongación (Tie)",
              box: groupBox([m])
            });
          } else {
            actions.push({
              strokeIdxs: [it.idx],
              kind: "slur",
              startNoteId: first.id,
              endNoteId: second.id,
              confidence: 0.94,
              label: "Arco → Ligadura de fraseo (Slur)",
              box: groupBox([m])
            });
          }
        }
      }
    });

    // 4H. TRESILLOS EN TRAZO LIBRE (Dígito «3» arriba o abajo de un grupo de 2 o 3 notas/silencios)
    items.forEach(it => {
      if (it.used) return;
      let isThree = it.m.isDigitThree;
      if (!isThree && typeof CzRecognizer !== "undefined" && !it.m.isVertical && !it.m.isBeamLine && !it.m.isDot && !it.m.isClosedOval) {
        const z = staffZoneAt(it.m.cx, it.m.cy, layout, sp).zone;
        if (z === "above" || z === "below") {
          const c = CzRecognizer.recognize([it.pts], { limit: 1, context: "near-note", minConfidence: 0.72 });
          if (c.length && c[0].meta && c[0].meta.role === "tuplet") isThree = true;
        }
      }
      if (!isThree) return;

      const cx = it.m.cx;
      const tid = "tup-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const consumedIdxs = [it.idx];
      // Consumir corchete horizontal opcional de tresillo dibujado junto al «3»
      items.forEach(br => {
        if (br.used || br === it) return;
        if (br.m.w >= sp * 1.8 && br.m.h <= sp * 1.8 && Math.abs(br.m.cy - it.m.cy) <= sp * 1.8 && Math.abs(br.m.cx - cx) <= sp * 3.5) {
          br.used = true;
          consumedIdxs.push(br.idx);
        }
      });

      // (i) Aplicar a 2 o 3 nodos recién escritos en este mismo compás cercanos horizontalmente al «3»
      const nearNew = sortedNewNodes
        .filter(nd => Math.abs(nd.x - cx) <= sp * 5.8)
        .sort((a, b) => Math.abs(a.x - cx) - Math.abs(b.x - cx))
        .slice(0, 3)
        .sort((a, b) => a.x - b.x);
      if (nearNew.length >= 2) {
        const bg = nearNew.find(n => n.beamGroup)?.beamGroup;
        const tupNodes = bg ? sortedNewNodes.filter(n => n.beamGroup === bg) : nearNew;
        if (tupNodes.length >= 2) {
          tupNodes.forEach(nd => { nd.tuplet = 3; nd.tupletId = tid; });
          tupNodes[0].extraStrokeIdxs.push(...consumedIdxs);
          it.used = true;
          return;
        }
      }

      // (ii) Aplicar a 2 o 3 notas/silencios ya existentes en layout bajo/sobre el «3»
      for (let li = 0; li < (layout || []).length; li++) {
        const info = layout[li];
        const cands = (info.notes || []).filter(n => Math.abs(n.x - cx) <= sp * 5.8);
        if (cands.length >= 2) {
          const vi = cands[0].vi;
          const sameV = cands.filter(n => n.vi === vi).sort((a, b) => Math.abs(a.x - cx) - Math.abs(b.x - cx)).slice(0, 3).sort((a, b) => a.idx - b.idx);
          if (sameV.length >= 2) {
            it.used = true;
            actions.push({
              strokeIdxs: consumedIdxs,
              kind: "tuplet",
              mi: info.mi,
              vi,
              noteIds: sameV.map(n => n.id),
              tuplet: 3,
              tupletId: tid,
              confidence: 0.94,
              label: "Tresillo 3:2",
              box: groupBox([it.m])
            });
            return;
          }
        }
      }
    });

    // ---- PASADA 5: TRAZOS RESTANTES → Dobles barras o motor $P contextual (con minMargin estricto) ----
    const remStems = items.filter(it => !it.used && it.m.isVertical);
    for (let i = 0; i < remStems.length; i++) {
      if (remStems[i].used) continue;
      for (let j = i + 1; j < remStems.length; j++) {
        if (remStems[j].used) continue;
        if (Math.abs(remStems[i].m.cx - remStems[j].m.cx) < sp * 1.9 && remStems[i].m.h > sp * 2.8 && remStems[j].m.h > sp * 2.8) {
          const box = groupBox([remStems[i].m, remStems[j].m]);
          const hit = hitTestFn(box.cx, box.cy);
          if (hit) {
            remStems[i].used = true;
            remStems[j].used = true;
            actions.push({
              strokeIdxs: [remStems[i].idx, remStems[j].idx],
              kind: "barline",
              mi: hit.mi,
              barline: "double",
              confidence: 0.95,
              label: "Doble trazo → Doble barra",
              box
            });
            break;
          }
        }
      }
    }

    // Agrupar trazos sobrantes cercanos para $P (alteraciones, silencios, dinámicas, técnicas)
    const leftover = items.filter(it => !it.used);
    const symGroups = [];
    leftover.forEach(it => {
      let best = null, bestD = Infinity;
      symGroups.forEach(g => {
        const gBox = groupBox(g.map(x => x.m));
        const gap = boxGap(gBox, it.m);
        if (gap.dx <= sp * 1.3 && gap.dy <= sp * 1.6) {
          const d = Math.hypot(gBox.cx - it.m.cx, gBox.cy - it.m.cy);
          if (d < bestD) { bestD = d; best = g; }
        }
      });
      if (best) best.push(it);
      else symGroups.push([it]);
    });

    symGroups.forEach(g => {
      const ms = g.map(x => x.m);
      const box = groupBox(ms);
      if (typeof CzRecognizer !== "undefined") {
        // Revisar si está inmediatamente a la izquierda de un nodo nuevo del mismo compás (alteración previa)
        const rightNewNode = noteNodes.find(nd => nd.x > box.cx && (nd.x - box.cx) <= sp * 2.6 && Math.abs(nd.heads[0].y - box.cy) <= sp * 2.2);
        const { nearestNote, nearestDist } = findNearestNote(box.cx, box.cy, layout);
        const isNearExisting = !!(nearestNote && nearestDist < sp * 2.6);
        const context = (rightNewNode || isNearExisting) ? "near-note" : "free-space";
        const cands = CzRecognizer.recognize(g.map(x => x.pts), {
          limit: 3,
          context,
          instrument: inst,
          minConfidence: 0.56,
          minMargin: 0.16,
          queryScale: Math.max(box.w, box.h) / sp
        });
        if (cands.length) {
          const top = cands[0], meta = top.meta || {};
          // Alteración trazada a la izquierda de una nota recién escrita en este mismo compás
          if (meta.role === "acc" && rightNewNode && top.confidence >= 0.62) {
            rightNewNode.accidental = meta.acc;
            g.forEach(x => { x.used = true; rightNewNode.extraStrokeIdxs.push(x.idx); });
            return;
          }
          const mapped = cands.map(c => candToResult(c, ms, sp, box, nearestNote, hitTestFn)).filter(Boolean);
          if (mapped.length) {
            g.forEach(x => { x.used = true; });
            const act = mapped[0];
            act.choices = mapped.slice(0, 3);
            act.strokeIdxs = g.map(x => x.idx);
            actions.push(act);
            return;
          }
        }
      }
      // Trazos no reconocidos se conservan como tinta libre (NUNCA se inventa una nota falsa)
      actions.push({
        strokeIdxs: g.map(x => x.idx),
        kind: "raw",
        confidence: 0,
        label: "Trazo libre (conservado)",
        box
      });
    });

    // ---- PASADA 6: ORDENAR NODOS DE NOTA POR COMPÁS Y COORDENADA X + DESEMPATE RÍTMICO ----
    noteNodes.sort((a, b) => (a.mi - b.mi) || (a.x - b.x));
    const remByMeasure = { ...(opts.remainingByMeasure || {}) };
    const defaultCap = opts.measureCapacity || 384;

    noteNodes.forEach(nd => {
      const strokeIdxs = [
        ...nd.heads.flatMap(h => h.its.map(i => i.idx)),
        ...(nd.stem ? [nd.stem.idx] : []),
        ...nd.extraStrokeIdxs
      ];
      const allMs = [
        ...nd.heads.flatMap(h => h.its.map(i => i.m)),
        ...(nd.stem ? [nd.stem.m] : [])
      ];
      const box = groupBox(allMs);
      const anyHollow = nd.heads.some(h => h.hollow);
      const hasStem = !!nd.stem || nd.hasCombinedStem;
      const primaryHead = nd.heads[0];

      // Si es 1 cabeza sola sin plica directamente encima/debajo de una nota YA grabada → apilar acorde
      if (nd.heads.length === 1 && !hasStem && nd.beamCount === 0) {
        const { nearestNote } = findNearestNote(primaryHead.x, primaryHead.y, layout);
        if (
          nearestNote && !nearestNote.rest &&
          Math.abs(primaryHead.x - nearestNote.x) <= sp * 1.15 &&
          Math.abs(primaryHead.y - nearestNote.y) >= sp * 0.8 &&
          Math.abs(primaryHead.y - nearestNote.y) <= sp * 4.5
        ) {
          actions.push({
            strokeIdxs,
            kind: "chord-add",
            noteId: nearestNote.id,
            key: primaryHead.hit.key,
            confidence: 0.92,
            label: `Acorde + ${primaryHead.hit.label}`,
            box
          });
          return;
        }
      }

      // Duración por primitivas (Convención StaffPad — respeta exactamente lo que dibujó el músico):
      // - Con barras en este mismo compás: 1 barra=8, 2=16, 3=32, 4=64
      // - Con corchetes en plica: 1=8, 2=16, 3=32, 4=64
      // - Cabeza con plica: hueca ○ = blanca (h); rellena = negra (q)
      // - Cabeza SIN plica/corchete/barra = duración ambigua → se usa la figura elegida en el Keypad
      //   (solo un óvalo claramente hueco, hollowRatio ≥ 0.55, se interpreta como redonda w)
      let dur = "q";
      let conf = 0.88;
      let bareHead = false;
      const strongHollow = nd.heads.some(h => h.hollow && (h.hollowRatio || 0) >= 0.55);
      if (nd.beamCount >= 4) { dur = "64"; conf = 0.95; }
      else if (nd.beamCount === 3) { dur = "32"; conf = 0.95; }
      else if (nd.beamCount === 2) { dur = "16"; conf = 0.95; }
      else if (nd.beamCount === 1) { dur = "8"; conf = 0.95; }
      else if (nd.flags >= 4) { dur = "64"; conf = 0.93; }
      else if (nd.flags === 3) { dur = "32"; conf = 0.93; }
      else if (nd.flags === 2) { dur = "16"; conf = 0.93; }
      else if (nd.flags === 1) { dur = "8"; conf = 0.93; }
      else if (hasStem) {
        dur = anyHollow ? "h" : "q";
        conf = anyHollow ? 0.94 : 0.95;
      } else {
        bareHead = true;
        if (strongHollow) { dur = "w"; conf = 0.91; }
        else {
          const kp = opts.defaultDur;
          dur = (kp && DUR_T[kp]) ? kp : "q";
          conf = 0.86;
        }
      }

      // Validación rítmica (refuerza confianza cuando cuadra con el pulso del compás, sin alterar la figura explícita)
      const rem = remByMeasure[nd.mi] !== undefined ? remByMeasure[nd.mi] : defaultCap;
      if (rem > 0 && DUR_T[dur] && (rem === DUR_T[dur] || rem % DUR_T[dur] === 0)) {
        conf = Math.min(0.98, conf + 0.03);
      }
      if (remByMeasure[nd.mi] !== undefined) {
        remByMeasure[nd.mi] = Math.max(0, remByMeasure[nd.mi] - (DUR_T[dur] || 96));
      }

      // Construir alturas (nota simple o acorde) aplicando alteración previa si hubo una a la izquierda
      const rawKeys = [];
      nd.heads.forEach(h => {
        let k = h.hit.key;
        if (nd.accidental && typeof CzModel !== "undefined") {
          const p = CzModel.parseKey(k);
          const a = nd.accidental === "##" ? 2 : nd.accidental === "#" ? 1 : nd.accidental === "bb" ? -2 : nd.accidental === "b" ? -1 : 0;
          k = CzModel.makeKey(p.step, a, p.oct);
        }
        if (!rawKeys.includes(k)) rawKeys.push(k);
      });

      const isChord = rawKeys.length >= 2;
      const altDurs = dur === "h" ? ["h", "q", "w"] : dur === "8" ? ["8", "q", "16"] : ["q", "h", "8"];
      const durLabels = { w: "Redonda", h: "Blanca", q: "Negra", "8": "Corchea", "16": "Semicorchea", "32": "Fusa", "64": "Semifusa" };
      const dotTxt = nd.dots ? " con puntillo" : "";
      const choices = altDurs.map((d, idx) => ({
        kind: "note",
        hit: primaryHead.hit,
        rawX: nd.x,
        chordKeys: isChord ? rawKeys : null,
        suggestedDur: d,
        dots: nd.dots,
        beamGroup: nd.beamGroup,
        confidence: idx === 0 ? conf : Number(Math.max(0.55, conf - 0.08 * idx).toFixed(2)),
        label: isChord ? `Acorde (${durLabels[d] || d})` : `${durLabels[d] || d} ${primaryHead.hit.label}`,
        glyph: d,
        box
      }));

      actions.push({
        strokeIdxs,
        kind: "note",
        hit: { ...primaryHead.hit, key: rawKeys[0] },
        rawX: nd.x,
        chordKeys: isChord ? rawKeys : null,
        suggestedDur: dur,
        dots: nd.dots,
        beamGroup: nd.beamGroup,
        tieNext: !!nd.tieNext,
        slurStart: !!nd.slurStart,
        slurEnd: !!nd.slurEnd,
        tuplet: nd.tuplet || null,
        tupletId: nd.tupletId || null,
        confidence: Number(conf.toFixed(2)),
        bareHead,
        hollow: anyHollow,
        stemmed: hasStem || nd.flags > 0 || nd.beamCount > 0,
        label: isChord ? `Acorde (${rawKeys.length} notas)${dotTxt}` : `${durLabels[dur] || "Nota"} ${primaryHead.hit.label}${dotTxt}`,
        box,
        choices
      });
    });

    return actions;
  }

  // Compatibilidad con llamadas puntuales de 1 grupo
  function analyzeStrokeGroup(strokes, layout, hitTestFn, opts = {}) {
    const acts = parseMeasureStrokes(strokes, layout, hitTestFn, opts);
    return acts[0] || { kind: "raw", confidence: 0, label: "Trazo libre (conservado)" };
  }
  function analyzeStroke(pts, layout, hitTestFn) {
    return analyzeStrokeGroup([pts], layout, hitTestFn);
  }
  function clusterStrokes(strokes) {
    return strokes && strokes.length ? [strokes] : [];
  }

  return {
    drawSmoothStroke,
    strokeMetrics,
    parseMeasureStrokes,
    clusterStrokes,
    analyzeStroke,
    analyzeStrokeGroup
  };
})();
