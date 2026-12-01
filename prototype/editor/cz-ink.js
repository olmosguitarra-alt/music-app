/* ==========================================================================
   Cadenza Staff Editor — ESCRITURA MANUSCRITA ORGÁNICA (Fase C)
   - Trazos Catmull-Rom suaves sensibles a presión (Pointer Events API).
   - Regla inviolable: "El lápiz escribe; los dedos navegan" (rechazo de palma).
   - Análisis de gestos simples y compuestos (ventana de pausa ~520 ms):
     1) Tachar en zigzag sobre una nota → borrar nota
     2) Punto pequeño encima/debajo de una nota → staccato (a.)
     3) Línea vertical larga o doble trazo vertical → doble barra de compás
     4) Gesto compuesto de nota (cabeza + plica + corchete/s + puntillo a la derecha)
        → nota en la altura exacta del pentagrama con duración y confianza calibradas.
   - Conversión contextual 100% reversible conservando los trazos originales.
   ========================================================================== */
const CzInk = (() => {

  // Dibuja un trazo suave interpolado con curvas Catmull-Rom y respuesta de presión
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

  function strokeMetrics(pts) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let pathLen = 0, xReversals = 0, lastDxSign = 0;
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
        if (Math.abs(dx) > 3.2) {
          const s = dx > 0 ? 1 : -1;
          if (lastDxSign && s !== lastDxSign) xReversals++;
          lastDxSign = s;
        }
      }
    }
    const w = maxX - minX, h = maxY - minY;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    const endDist = pts.length > 1 ? Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y) : 0;
    const isDot = w < 10 && h < 10 && pathLen < 22;
    const isVertical = h > 22 && w < Math.max(15, h * 0.42) && pathLen < h * 1.48;
    const isClosedOval = w >= 8 && h >= 6 && w < 30 && h < 24 && endDist < Math.max(w, h) * 0.68 && pathLen < (w + h) * 2.3;
    return { pts, minX, maxX, minY, maxY, w, h, cx, cy, pathLen, xReversals, isDot, isVertical, isClosedOval };
  }

  function findNearestNote(cx, cy, layout) {
    let nearestNote = null, nearestDist = Infinity;
    layout.forEach((info, mi) => {
      info.notes.forEach(n => {
        const d = Math.hypot(n.x - cx, n.y - cy);
        if (d < nearestDist) { nearestDist = d; nearestNote = { ...n, mi }; }
      });
    });
    return { nearestNote, nearestDist };
  }

  // Analiza un grupo de 1 o más trazos dibujados dentro de la ventana de pausa inteligente
  function analyzeStrokeGroup(strokes, layout, hitTestFn) {
    if (!strokes || !strokes.length) return { kind: "raw", confidence: 0, label: "Trazo libre" };
    const ms = strokes.map(strokeMetrics);

    // Caja combinada del grupo
    let gMinX = Infinity, gMaxX = -Infinity, gMinY = Infinity, gMaxY = -Infinity;
    ms.forEach(m => {
      if (m.minX < gMinX) gMinX = m.minX;
      if (m.maxX > gMaxX) gMaxX = m.maxX;
      if (m.minY < gMinY) gMinY = m.minY;
      if (m.maxY > gMaxY) gMaxY = m.maxY;
    });
    const gCx = (gMinX + gMaxX) / 2, gCy = (gMinY + gMaxY) / 2;
    const { nearestNote, nearestDist } = findNearestNote(gCx, gCy, layout);

    // 1. Gesto TACHAR (zigzag ≥ 2 cambios horizontales sobre una nota)
    const scratch = ms.find(m => m.xReversals >= 2 && m.pathLen > 36);
    if (scratch) {
      const target = findNearestNote(scratch.cx, scratch.cy, layout);
      if (target.nearestNote && target.nearestDist < 38) {
        return { kind: "erase", noteId: target.nearestNote.id, confidence: 0.96, label: "Tachar → Borrar nota" };
      }
    }

    // 2. Gesto PUNTO único cerca encima/debajo de una nota existente → Staccato
    if (ms.length === 1 && ms[0].isDot && nearestNote && Math.abs(nearestNote.x - ms[0].cx) < 16 && nearestDist < 36) {
      return { kind: "staccato", noteId: nearestNote.id, confidence: 0.94, label: "Punto → Staccato" };
    }

    // 3. Gesto BARRA DE COMPÁS (doble línea vertical o una línea vertical larga)
    if (ms.length === 2 && ms[0].isVertical && ms[1].isVertical && Math.abs(ms[0].cx - ms[1].cx) < 22 && ms[0].h > 28 && ms[1].h > 28) {
      const hit = hitTestFn(gCx, gCy);
      if (hit) return { kind: "barline", mi: hit.mi, confidence: 0.95, label: "Doble trazo → Doble barra" };
    }
    if (ms.length === 1 && ms[0].isVertical && ms[0].h > 36 && ms[0].w < 15) {
      const hit = hitTestFn(ms[0].cx, ms[0].cy);
      if (hit) return { kind: "barline", mi: hit.mi, confidence: 0.91, label: "Línea vertical → Doble barra" };
    }

    // 4. Gesto COMPUESTO DE NOTA (cabeza + plica opcional + corchetes + puntillo a la derecha)
    let headStroke = null;
    let stemStroke = null;
    let flagCount = 0;
    let hasDotRight = false;

    if (ms.length === 1) {
      headStroke = ms[0];
    } else {
      // Separar trazos verticales (plica), puntos a la derecha (puntillo) y cabeza
      stemStroke = ms.find(m => m.isVertical && m.h >= 22) || null;
      const nonStem = ms.filter(m => m !== stemStroke);
      // La cabeza suele ser el trazo más compacto cercano a un extremo de la plica (o el primero)
      headStroke = nonStem.find(m => !m.isDot && (m.isClosedOval || (m.w >= 6 && m.h >= 5))) || nonStem[0] || ms[0];

      nonStem.forEach(m => {
        if (m === headStroke) return;
        if (m.isDot && m.cx > headStroke.cx + 4 && Math.abs(m.cy - headStroke.cy) < 16) {
          hasDotRight = true;
        } else if (stemStroke && !m.isDot) {
          // Trazo corto diagonal/curvo en el extremo libre de la plica → corchete
          const nearTop = Math.abs(m.cy - stemStroke.minY) < 18;
          const nearBot = Math.abs(m.cy - stemStroke.maxY) < 18;
          if (nearTop || nearBot) flagCount++;
        }
      });
    }

    // Estimar centro exacto de la cabeza de nota
    let headX = headStroke.cx, headY = headStroke.cy;
    let suggestedDur = null;
    let hasCombinedStem = false;

    if (!stemStroke && headStroke.h > 24 && headStroke.w < headStroke.h * 0.9) {
      // Trazo único que incluye cabeza y plica juntos
      let topPts = 0, botPts = 0;
      headStroke.pts.forEach(p => { if (p.y < headStroke.cy) topPts++; else botPts++; });
      headY = botPts >= topPts ? headStroke.maxY - 5 : headStroke.minY + 5;
      hasCombinedStem = true;
      suggestedDur = "q";
    } else if (stemStroke) {
      if (flagCount >= 2) suggestedDur = "16";
      else if (flagCount === 1) suggestedDur = "8";
      else if (headStroke.isClosedOval) suggestedDur = "h";
      else suggestedDur = "q";
    } else if (headStroke.isClosedOval && headStroke.w > 12 && headStroke.h > 9) {
      suggestedDur = "h";
    }

    const hit = hitTestFn(headX, headY);
    if (hit) {
      let conf = 0.82;
      if (stemStroke || hasCombinedStem) conf += 0.10;
      if (headStroke.pathLen > 14) conf += 0.04;
      if (flagCount > 0 || hasDotRight) conf += 0.02;
      if (headStroke.pathLen < 10 && ms.length === 1) conf = 0.78; // Trazo muy pequeño → halo ámbar de revisión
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

  function analyzeStroke(pts, layout, hitTestFn) {
    return analyzeStrokeGroup([pts], layout, hitTestFn);
  }

  return { drawSmoothStroke, analyzeStroke, analyzeStrokeGroup };
})();