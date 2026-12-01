/* ==========================================================================
   Cadenza Staff Editor — ESPACIO ESCRITURA MANUSCRITA (Paso 3)
   - Trazos Catmull-Rom suaves sensibles a presión (Pointer Events API).
   - Regla: "El lápiz escribe; los dedos navegan" (touch pasa libre al scroll/zoom).
   - Reconocimiento local ($0) de gestos musicales naturales:
     1) Tachar en zigzag sobre una nota → borrar nota
     2) Punto pequeño encima/debajo de una nota → staccato (a.)
     3) Línea vertical larga sobre un compás → doble barra / nuevo compás
     4) Cabeza de nota (con o sin plica) → nota en la altura exacta del pentagrama
   - Conversión contextual reversible: conserva el trazo original en memoria
     y permite revertir en 1 toque sin perder el manuscrito.
   ========================================================================== */
const CzInk = (() => {

  // Dibuja un trazo suave interpolado con curvas Catmull-Rom sobre un contexto 2D
  function drawSmoothStroke(ctx, pts, color, opacity = 0.88) {
    if (!pts || pts.length < 2) {
      if (pts && pts.length === 1) {
        ctx.save();
        ctx.globalAlpha = opacity;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pts[0].x, pts[0].y, 2.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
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
      ctx.lineWidth = Math.max(1.4, Math.min(4.8, 1.4 + pr * 3.0));
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Analiza la geometría de un trazo y clasifica el gesto musical
  function analyzeStroke(pts, layout, hitTestFn) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    let pathLen = 0;
    let xReversals = 0, lastDxSign = 0;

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
        if (Math.abs(dx) > 3.5) {
          const s = dx > 0 ? 1 : -1;
          if (lastDxSign && s !== lastDxSign) xReversals++;
          lastDxSign = s;
        }
      }
    }

    const w = maxX - minX, h = maxY - minY;
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;

    // Buscar la nota existente más cercana al centroide del trazo
    let nearestNote = null, nearestDist = Infinity;
    layout.forEach((info, mi) => {
      info.notes.forEach(n => {
        const d = Math.hypot(n.x - cx, n.y - cy);
        if (d < nearestDist) { nearestDist = d; nearestNote = { ...n, mi }; }
      });
    });

    // 1. Gesto TACHAR (zigzag / garabato con ≥ 2 cambios de dirección) sobre una nota
    if (xReversals >= 2 && pathLen > 38 && nearestNote && nearestDist < 34) {
      return { kind: "erase", noteId: nearestNote.id, confidence: 0.95, label: "Tachar → Borrar nota" };
    }

    // 2. Gesto PUNTO (staccato) pequeño cerca encima o debajo de una nota existente
    if (w < 10 && h < 10 && pathLen < 22 && nearestNote && Math.abs(nearestNote.x - cx) < 16 && nearestDist < 36) {
      return { kind: "staccato", noteId: nearestNote.id, confidence: 0.93, label: "Punto → Staccato" };
    }

    // 3. Gesto LÍNEA VERTICAL LARGA (barra de compás)
    if (h > 36 && w < 15 && pathLen < h * 1.45) {
      const hit = hitTestFn(cx, cy);
      if (hit) {
        return { kind: "barline", mi: hit.mi, confidence: 0.91, label: "Línea vertical → Doble barra" };
      }
    }

    // 4. Gesto NOTA (cabeza ovalada o cabeza + plica sobre el pentagrama)
    // Si tiene plica vertical (h > 24), estimar si la cabeza está abajo (plica arriba) o arriba (plica abajo)
    let headY = cy;
    let suggestedDur = null;
    if (h > 24 && w < h * 0.9) {
      // Compara densidad de puntos en mitad superior vs inferior para ubicar la cabeza
      let topPts = 0, botPts = 0;
      pts.forEach(p => { if (p.y < cy) topPts++; else botPts++; });
      headY = botPts >= topPts ? maxY - 5 : minY + 5;
      suggestedDur = "q";
    } else if (w >= 8 && h >= 6) {
      // Trazo compacto: si es un círculo cerrado con poco relleno, sugerir blanca/redonda; si no, figura activa
      const endDist = Math.hypot(pts[0].x - pts[pts.length - 1].x, pts[0].y - pts[pts.length - 1].y);
      const closed = endDist < Math.max(w, h) * 0.65 && pathLen < (w + h) * 2.2;
      if (closed && w > 12 && h > 9) suggestedDur = "h";
    }

    const hit = hitTestFn(cx, headY);
    if (hit) {
      const conf = Math.min(0.98, Math.max(0.80, 0.86 + (pathLen > 14 ? 0.08 : 0)));
      return {
        kind: "note",
        hit,
        suggestedDur,
        confidence: Number(conf.toFixed(2)),
        label: `Trazo → Nota ${hit.label}`
      };
    }

    return { kind: "raw", confidence: 0, label: "Trazo libre (conservado)" };
  }

  return { drawSmoothStroke, analyzeStroke };
})();
