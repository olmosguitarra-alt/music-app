---
name: cadenza-staff-editor
description: >-
  Desarrollo, diseño UI/UX y pruebas de Cadenza Staff Editor dentro del sandbox aislado.
  Activar únicamente cuando se trabaje en editor-sandbox.html, prototype/editor/*,
  VexFlow, escritura con stylus/tinta musical o arquitectura del modo editor de Cadenza.
---

# Cadenza Staff Editor — Guía de Desarrollo

## 1. Regla de Cuarentena (Inviolable)
- **Archivos editables:** Únicamente `deploy/music-app/prototype/editor-sandbox.html` y los módulos en `deploy/music-app/prototype/editor/` (`cz-editor.css`, `cz-editor.js`, `cz-ink.js`, `cz-engrave.js`, `cz-model.js`, `cz-storage.js`, `cz-export.js`).
- **Archivos CONGELADOS (NO modificar):** `prototype/index.html`, `prototype/app.js` y `prototype/styles.css` (solo lectura como referencia visual del Modo Estudio).
- **Costo $0:** Solo tecnologías abiertas/locales (VexFlow MIT, Web Audio API, Pointer Events, IndexedDB, fuentes SMuFL/Bravura). No añadir servicios de pago ni APIs externas sin autorización.

## 2. Documentos de Referencia del Proyecto
Antes de proponer cambios grandes, consulta según necesites:
- RFC base: `deploy/music-app/docs/Cadenza_Editor_System_Design_Context-1.txt`
- Arquitectura UI aprobada: `deploy/music-app/docs/arquitectura_ui_cadenza_staff_editor.html`
- Taxonomías: `deploy/music-app/docs/taxonomia_notacion_musical_cadenza.html` y `deploy/music-app/docs/taxonomia_ui_editores_cadenza.html`

## 3. Identidad Visual Editorial (Hermana del Modo Estudio)
- **Paleta:** Lino `#f7efe7`, papel `#fcf8f4`, tinta grafito `#1a1512`, texto atenuado `#594d46`, acento burdeos `#6b172b`, bordes cobre `rgba(74, 52, 46, 0.18)`.
- **Tipografías:** `Cinzel` / `Playfair Display` (títulos), `Crimson Pro` (subtítulos/notas), `Inter` (controles).
- **Iconos:** 100% SVG lineales minimalistas (`fill="none"`, `stroke="currentColor"`, `stroke-width="1.6"`). Prohibido usar emojis de sistema o glifos Unicode rotos para figuras musicales.
- **Superficies:** Cápsulas flotantes translúcidas (`backdrop-filter`) con aire y espaciado generoso.

## 4. Arquitectura UI, Modelo Único y Ergonomía (Tablet + Teléfono)
- **Modelo único obligatorio (`cz-model.js`):** Toda nota o edición (stylus, dedo, menú, teclado o futura entrada de audio/PDF) debe pasar siempre por `cz-model.js` con su metadato `provenance` y nivel de confianza. Nunca dibujar notas sueltas directo en SVG/Canvas fuera del modelo.
- **>85% de papel libre** y máximo **10 controles 🟢 fijos** en pantalla.
- **4 Capas progresivas:** 1) Atril Inmediato (10 controles) → 2) Píldora Contextual (oculta hasta seleccionar) → 3) Paneles Plegables (auto-filtrados al instrumento activo) → 4) Buscador Universal (`Ctrl+K`).
- **Jerarquía de entradas:** `Stylus` (escribe directo con rechazo de palma) > `Dedo` (navega, zoom, selecciona, arrastra altura, 2/3 dedos Undo/Redo) > `Menús flotantes` (1 toque) > `Teclado inalámbrico` (atajos `1-6`, `A-G`, `R`, `X`, `Ctrl+K`).
- **Escritura orgánica:** Tinta fluida con presión, pausa inteligente (~450–600 ms), conversión limpia a VexFlow y píldora temporal `↶ Revertir`.
- **Responsive nativo y `touch-action`:** Áreas táctiles mínimas de `44×44 px`; en teléfono (`≤640px`, verificar en `390px`) usar barra inferior en zona de pulgar y *bottom-sheets*, asegurando que ningún botón se encime ni bloquee el desplazamiento con dedo.
- **Control de caché móvil (`?v=...`):** Al modificar `cz-editor.css` o cualquier `.js` del editor, incrementar el parámetro `?v=...` en `editor-sandbox.html` para que tablets y teléfonos carguen la versión nueva de inmediato.

## 5. Antipatrones Prohibidos
1. Cambio obligatorio de herramienta por objeto (Síndrome Finale).
2. Cintas superiores saturadas de botones (Síndrome Sibelius).
3. Alertas bloqueantes por exceso de pulsos en un compás.
4. Técnicas de instrumentos ajenos al instrumento activo.
5. Guardado manual obligatorio (siempre autoguardado offline en `IndexedDB`).

## 6. Flujo de Trabajo Obligatorio
1. Inspeccionar los archivos afectados antes de editar.
2. Presentar un plan breve de cambios y esperar autorización del usuario antes de modificar código.
3. Respaldar cada hito aprobado en almacenamiento local y en GitHub (`git push origin main`).
