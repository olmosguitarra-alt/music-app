/* ==========================================================================
   Cadenza Staff Editor — EXPORTACIÓN ESTÁNDAR ($0, 100% local)
   - MusicXML 4.0 (.musicxml) compatible con Sibelius, Dorico, MuseScore y Finale.
   - PDF vectorial imprimible tamaño Carta en negro de imprenta puro (#000000).
   - Respaldo JSON del Cadenza Music Model (.cadenza.json).
   ========================================================================== */
const CzExport = (() => {
  const M = CzModel;

  const XML_TYPE = { "w": "whole", "h": "half", "q": "quarter", "8": "eighth", "16": "16th", "32": "32nd" };
  const XML_CLEF = {
    treble: { sign: "G", line: 2 },
    bass:   { sign: "F", line: 4 },
    alto:   { sign: "C", line: 3 },
    tenor:  { sign: "C", line: 4 }
  };
  const XML_ARTIC = {
    "a.":  "<articulations><staccato/></articulations>",
    "a-":  "<articulations><tenuto/></articulations>",
    "a>":  "<articulations><accent/></articulations>",
    "a^":  "<articulations><strong-accent/></articulations>",
    "a@a": "<fermata type=\"upright\"/>"
  };

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function safeFilename(title, ext) {
    const base = (title || "partitura").trim().replace(/[\\/:*?"<>|]+/g, "").replace(/\s+/g, "_") || "partitura";
    return `${base}.${ext}`;
  }

  function triggerDownload(content, mime, filename) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 250);
  }

  // ========================================================================
  // 1. EXPORTACIÓN A MUSICXML 4.0
  // ========================================================================
  function toMusicXML(score) {
    const meta = score.metadata || {};
    const st = score.staves[0];
    const clef = XML_CLEF[st.clef] || XML_CLEF.treble;
    const fifths = M.KEY_FIFTHS[meta.key] || 0;
    const mode = (meta.key || "").endsWith("m") ? "minor" : "major";
    const [beats, beatType] = (meta.timeSignature || "4/4").split("/").map(Number);
    const cap = M.capacity(meta.timeSignature || "4/4");
    const instName = (M.INSTRUMENTS[meta.instrument] && M.INSTRUMENTS[meta.instrument].name) || "Piano";
    const tempo = meta.tempoBpm || 90;

    // Recortar compases vacíos al final (manteniendo al menos 1)
    let lastActive = 0;
    st.measures.forEach((m, idx) => { if (M.measureHasAnyNotes(m)) lastActive = idx; });
    const measures = st.measures.slice(0, Math.max(1, lastActive + 1));

    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">',
      '<score-partwise version="4.0">',
      `  <work><work-title>${esc(meta.title || "Sin título")}</work-title></work>`,
      '  <identification>',
      meta.composer ? `    <creator type="composer">${esc(meta.composer)}</creator>` : '',
      '    <encoding><software>Cadenza Staff Editor</software></encoding>',
      '  </identification>',
      '  <part-list>',
      `    <score-part id="P1"><part-name>${esc(instName)}</part-name></score-part>`,
      '  </part-list>',
      '  <part id="P1">'
    ].filter(Boolean);

    const keyMap = M.keySigAccidentals(meta.key || "C");
    const ACC_XML_NAME = { 2: "double-sharp", 1: "sharp", 0: "natural", "-1": "flat", "-2": "flat-flat" };

    // Rastreo de ligaduras entrantes desde el compás anterior por voz
    const pendingTieIn = {};

    measures.forEach((m, mi) => {
      lines.push(`    <measure number="${mi + 1}">`);

      if (m.barline === "repeat-begin") {
        lines.push('      <barline location="left"><bar-style>heavy-light</bar-style><repeat direction="forward"/></barline>');
      }

      if (mi === 0) {
        lines.push('      <attributes>');
        lines.push(`        <divisions>${M.QUARTER_TICKS}</divisions>`);
        lines.push(`        <key><fifths>${fifths}</fifths><mode>${mode}</mode></key>`);
        lines.push(`        <time><beats>${beats}</beats><beat-type>${beatType}</beat-type></time>`);
        lines.push(`        <clef><sign>${clef.sign}</sign><line>${clef.line}</line></clef>`);
        lines.push('      </attributes>');
        lines.push(`      <direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${tempo}</per-minute></metronome></direction-type><sound tempo="${tempo}"/></direction>`);
      }

      const active = [];
      m.voices.forEach((v, vi) => { if (v && v.notes && v.notes.length) active.push({ vi, notes: v.notes }); });

      if (!active.length) {
        lines.push(`      <note><rest measure="yes"/><duration>${cap}</duration><voice>1</voice></note>`);
      } else {
        const isPoly = active.length > 1;
        let prevVoiceTotal = 0;
        active.forEach(({ vi, notes }, aIdx) => {
          if (aIdx > 0 && prevVoiceTotal > 0) {
            lines.push(`      <backup><duration>${prevVoiceTotal}</duration></backup>`);
          }

          const barAccState = Object.assign({}, keyMap);
          let voiceDurSum = 0;
          let tupletPos = 0;
          notes.forEach((n, ni) => {
            const durTicks = M.noteTicks(n);
            voiceDurSum += durTicks;
            const xmlType = XML_TYPE[n.duration] || "quarter";
            const dots = n.dots || 0;
            const voiceNum = vi + 1;
            const stemDir = isPoly ? (M.VOICE_META[vi].stem > 0 ? "up" : "down") : null;

            if (n.dynamic) {
              lines.push(`      <direction placement="below"><direction-type><dynamics><${esc(n.dynamic)}/></dynamics></direction-type></direction>`);
            }

            let tupletStart = false, tupletStop = false;
            if (n.tuplet === 3) {
              if (tupletPos === 0) tupletStart = true;
              tupletPos++;
              const nextIsTup = ni + 1 < notes.length && notes[ni + 1].tuplet === 3;
              if (tupletPos === 3 || !nextIsTup) { tupletStop = true; tupletPos = 0; }
            } else {
              tupletPos = 0;
            }

            const tieIn = !n.rest && !!pendingTieIn[vi];
            const tieOut = !n.rest && !!n.tieNext;
            pendingTieIn[vi] = tieOut;

            const keys = n.rest ? [null] : n.keys;
            keys.forEach((k, ki) => {
              lines.push('      <note>');
              if (ki > 0) lines.push('        <chord/>');
              let explicitAcc = null;
              if (n.rest) {
                lines.push('        <rest/>');
              } else {
                const p = M.parseKey(k);
                lines.push(`        <pitch><step>${p.step.toUpperCase()}</step>${p.acc ? `<alter>${p.acc}</alter>` : ""}<octave>${p.oct}</octave></pitch>`);
                if (barAccState[p.step] !== p.acc) {
                  explicitAcc = ACC_XML_NAME[p.acc];
                  barAccState[p.step] = p.acc;
                }
              }
              lines.push(`        <duration>${durTicks}</duration>`);
              if (tieIn) lines.push('        <tie type="stop"/>');
              if (tieOut) lines.push('        <tie type="start"/>');
              lines.push(`        <voice>${voiceNum}</voice>`);
              lines.push(`        <type>${xmlType}</type>`);
              for (let d = 0; d < dots; d++) lines.push('        <dot/>');
              if (explicitAcc) lines.push(`        <accidental>${explicitAcc}</accidental>`);
              if (n.tuplet === 3) {
                lines.push('        <time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>');
              }
              if (stemDir && !n.rest) lines.push(`        <stem>${stemDir}</stem>`);

              if (ki === 0) {
                const nots = [];
                if (tieIn) nots.push('<tied type="stop"/>');
                if (tieOut) nots.push('<tied type="start"/>');
                if (tupletStart) nots.push('<tuplet type="start" bracket="yes"/>');
                if (tupletStop) nots.push('<tuplet type="stop"/>');
                if (n.slurStart) nots.push('<slur type="start" number="1"/>');
                if (n.slurEnd) nots.push('<slur type="stop" number="1"/>');
                if (!n.rest && n.articulation && XML_ARTIC[n.articulation]) nots.push(XML_ARTIC[n.articulation]);
                if (nots.length) lines.push(`        <notations>${nots.join("")}</notations>`);
              }
              lines.push('      </note>');
            });
          });

          // Rellenar silencios si el compás quedó incompleto (evita avisos en Sibelius/MuseScore)
          if (voiceDurSum < cap) {
            const pads = M.splitTicksToDurations(cap - voiceDurSum);
            pads.forEach(p => {
              const pt = M.noteTicks({ duration: p.duration, dots: p.dots });
              voiceDurSum += pt;
              lines.push(`      <note><rest/><duration>${pt}</duration><voice>${vi + 1}</voice><type>${XML_TYPE[p.duration] || "quarter"}</type>${"<dot/>".repeat(p.dots)}</note>`);
            });
          }
          prevVoiceTotal = voiceDurSum;
        });
      }

      if (m.barline === "repeat-end") {
        lines.push('      <barline location="right"><bar-style>light-heavy</bar-style><repeat direction="backward"/></barline>');
      } else if (m.barline === "double") {
        lines.push('      <barline location="right"><bar-style>light-light</bar-style></barline>');
      } else if (m.barline === "end" || mi === measures.length - 1) {
        lines.push('      <barline location="right"><bar-style>light-heavy</bar-style></barline>');
      }

      lines.push('    </measure>');
    });

    lines.push('  </part>', '</score-partwise>');
    return lines.join("\n");
  }

  function downloadMusicXML(score) {
    const xml = toMusicXML(score);
    triggerDownload(xml, "application/vnd.recordare.musicxml+xml;charset=utf-8", safeFilename(score.metadata.title, "musicxml"));
  }

  // ========================================================================
  // 2. EXPORTACIÓN A PDF VECTORIAL IMPRIMIBLE (Multipágina Carta, negro puro)
  // ========================================================================
  function exportVectorPDF(score) {
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-9999px;top:0;width:760px;visibility:hidden;";
    document.body.appendChild(host);

    const mps = score.settings.measuresPerSystem || 3;
    let lastActive = 0;
    score.staves[0].measures.forEach((m, i) => { if (M.measureHasAnyNotes(m)) lastActive = i; });
    const totalMeasures = Math.max(score.settings.systems * mps, Math.ceil((lastActive + 1) / mps) * mps);
    const fullCopy = JSON.parse(JSON.stringify(score));
    while (fullCopy.staves[0].measures.length < totalMeasures) {
      fullCopy.staves[0].measures.push(M.emptyMeasure(fullCopy.staves[0].measures.length + 1));
    }

    // Paginar en bloques de 5 sistemas por hoja Carta para nunca cortar un pentagrama
    const systemsPerPage = 5;
    const measuresPerPage = mps * systemsPerPage;
    const pageSvgs = [];
    for (let start = 0; start < totalMeasures; start += measuresPerPage) {
      const slice = fullCopy.staves[0].measures.slice(start, start + measuresPerPage);
      const pageScore = JSON.parse(JSON.stringify(fullCopy));
      pageScore.staves[0].measures = slice;
      const { svg } = CzEngrave.render(host, pageScore, {
        count: slice.length, sel: null, ink: "#000000", accent: "#000000", colorVoices: false
      });
      if (svg) pageSvgs.push(svg.outerHTML);
    }
    document.body.removeChild(host);

    const meta = score.metadata || {};
    const instName = (M.INSTRUMENTS[meta.instrument] && M.INSTRUMENTS[meta.instrument].name) || "";
    const titleFont = (score.settings && score.settings.titleFont) || "Georgia";
    const textFont = (score.settings && score.settings.textFont) || "Georgia";

    const pagesHtml = pageSvgs.map((svgMarkup, idx) => `
      <section class="page">
        ${idx === 0 ? `<div class="head"><h1>${esc(meta.title || "Sin título")}</h1></div>
        <div class="meta"><span>${esc(M.keyLabel(meta.key))} • ♩ = ${meta.tempoBpm || 90}</span><span>${esc(meta.composer || instName)}</span></div>` : `<div class="page-num">${idx + 1}</div>`}
        <div class="svg-wrap">${svgMarkup}</div>
      </section>`).join("");

    const html = `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>${esc(meta.title || "Partitura")}</title>
      <style>
        @page { size: letter portrait; margin: 14mm 12mm; }
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body { background: #fff; color: #000; font-family: "${esc(textFont)}", Georgia, serif; }
        .page { break-inside: avoid; page-break-after: always; }
        .page:last-child { page-break-after: auto; }
        .head { text-align: center; margin-bottom: 12px; }
        h1 { font-family: "${esc(titleFont)}", Georgia, serif; font-size: 22pt; font-weight: 700; margin-bottom: 4px; }
        .meta { display: flex; justify-content: space-between; font-size: 10.5pt; font-style: italic; margin: 8px 6px 12px; }
        .page-num { text-align: right; font-size: 9.5pt; margin-bottom: 8px; }
        .svg-wrap svg { width: 100%; height: auto; display: block; }
      </style></head><body>${pagesHtml}</body></html>`;

    const iframe = document.createElement("iframe");
    iframe.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(iframe);
    iframe.contentDocument.open();
    iframe.contentDocument.write(html);
    iframe.contentDocument.close();
    setTimeout(() => {
      try { iframe.contentWindow.focus(); iframe.contentWindow.print(); } catch (e) {}
      setTimeout(() => { if (iframe.parentNode) document.body.removeChild(iframe); }, 1500);
    }, 180);
  }

  // ========================================================================
  // 3. RESPALDO JSON
  // ========================================================================
  function downloadJSON(score) {
    triggerDownload(JSON.stringify(score, null, 2), "application/json;charset=utf-8", safeFilename(score.metadata.title, "cadenza.json"));
  }

  return { toMusicXML, downloadMusicXML, exportVectorPDF, downloadJSON };
})();
