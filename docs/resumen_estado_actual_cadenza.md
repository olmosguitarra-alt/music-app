# CADENZA — Resumen del Estado Actual del Proyecto (Contexto Maestro)

> **Propósito de este documento:** Brindar a cualquier consultor o asistente externo una fotografía exacta, limpia y actualizada de todo el ecosistema **Cadenza** (App Principal + Staff Editor + Estrategia de IA), evitando mezclar documentos antiguos o descartados.

---

## 1. Visión e Identidad del Producto
**Cadenza** es una estación de trabajo y atril digital profesional para músicos clásicos, estudiantes de conservatorio e intérpretes.
* **Dispositivos objetivo:** Prioridad en **tablets con stylus** (ej. TCL NXTPAPER 14, Android, iPad) con soporte nativo para **teléfonos** y escritorio.
* **Estética editorial estricta:** Prohibido el estilo genérico SaaS. Paleta de papel y grabado clásico: fondo lino cálido (`#f7efe7`), papel (`#fcf8f4`), tinta grafito (`#1a1512`), acento burdeos (`#6b172b`), bordes sutiles en cobre, cápsulas flotantes translúcidas (`backdrop-filter`) e **iconografía 100% SVG lineal minimalista** (cero emojis de sistema). Tipografías: `Cinzel`, `Playfair Display`, `Crimson Pro`, `Inter`.
* **Principio económico:** Máxima ganancia, mínimo gasto (**Costo operativo $0** en la etapa actual; sin servidores de pago ni licencias comerciales cerradas).

---

## 2. Arquitectura Técnica Actual
* **Repositorio:** `https://github.com/olmosguitarra-alt/music-app` (rama `main`, publicada en GitHub Pages).
* **Stack actual:** SPA estática en Vanilla HTML5, CSS moderno y JavaScript ES6+ (sin frameworks pesados).
* **Motores locales gratuitos:**
  * `PDF.js` (renderizado) y `pdf-lib` (edición estructural de páginas PDF).
  * `Web Audio API` (metrónomo, afinador y futuro análisis de audio local).
  * `Pointer Events API` (stylus con presión y rechazo de palma).
  * `IndexedDB` + `localStorage` (funcionamiento 100% offline).
* **Empaquetado futuro previsto:** Capacitor (Android `.apk`/`.aab` para Google Play Store) cuando el producto esté maduro.

---

## 3. Los 4 Módulos de Cadenza y su Estado Vigente

### A. Biblioteca y Programas (App Principal — *Funcional*)
* Gestión offline de partituras PDF reales con metadatos y filtros dinámicos.
* Sección **"Continuar estudiando"** vinculada a la última partitura y página visitada.
* Gestión de **Programas / Setlists** optimizada para tablet y celular.

### B. Modo Estudio (App Principal — *Funcional, reemplaza al antiguo "Modo Ensayo"*)
* Visor unificado (`#mode-performer`) que integra estudio y concierto sin duplicar vistas.
* **Controles superiores limpios (esquina superior izquierda):** Switch `Estudio / Concierto`, chip `Audio de estudio` (nota musical), chip `Metrónomo` y chip `Afinador`.
* **Herramientas contextuales:** Botón de **Tijeras** (editor rápido de páginas PDF que regresa al Modo Estudio sin mandar a Biblioteca), **Popover de páginas favoritas (`★`)**, anotaciones con stylus (presión, borrado, sellos musicales flotantes, zoom proporcional) y acceso a **BachGPT**.

### C. Modo Concierto / "Zen Stage" (App Principal — *Funcional*)
* Pantalla despejada para escenario con bloqueo anti-rayones accidentales.
* Navegación lineal minimalista en cápsula inferior y botón satélite para futura **Escucha Activa** (paso de página automático por audio local).

### D. Cadenza Staff Editor (Desarrollo Activo en **Sandbox Aislado**)
* **Regla de Cuarentena:** Se desarrolla exclusivamente en `prototype/editor-sandbox.html` y `prototype/editor/` (`cz-model.js`, `cz-engrave.js`, `cz-ink.js`, `cz-editor.js`, `cz-editor.css`, `cz-storage.js`, `cz-export.js`). La app principal (`index.html`, `app.js`, `styles.css`) está **congelada** hasta que el Editor esté maduro.
* **Motor:** **VexFlow** (MIT) + modelo semántico único (`CadenzaMusicModel` con `provenance` y nivel de confianza).
* **Arquitectura UI aprobada:** >85% de papel libre, máximo **10 controles 🟢 fijos**, **4 capas progresivas** (Atril Inmediato → Píldora Contextual → Paneles Plegables auto-filtrados al instrumento → Buscador Universal `Ctrl+K`).
* **Prioridad de entradas:** `Stylus` (tinta orgánica → notación digital con rechazo de palma) > `Dedo` (navegación, selección, arrastre de altura, gestos Undo/Redo) > `Menús flotantes` > `Teclado inalámbrico`.

---

## 4. Estrategia de Cadenza AI (Fase 0 — *En Planeación*)
* **Pendiente de implementar** hasta estabilizar el frontend y el Staff Editor.
* **Arquitectura definida:** Micro-backend **Edge Gateway** (ej. Cloudflare Workers en capa gratuita) para proteger API Keys, aplicar caché de respuestas y enrutar entre proveedores (OpenAI / Gemini / Claude) sin acoplarse a uno solo.
* **Prioridades IA:**
  1. *Fase 1:* Asistente de uso (comandos), Asistente musical especializado y Análisis multimodal de partituras (`ScoreContext`).
  2. *Fase 2:* Escucha Activa / Score Following 100% local en WebAssembly (sin LLMs).
  3. *Descartado a corto plazo:* Transcripción de audio polifónico complejo en tiempo real.
