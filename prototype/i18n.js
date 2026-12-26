/* ============================================================================
 * Cadenza i18n Engine (V1 — Español / English, extensible to fr, de, it)
 * Lightweight, zero-dependency internationalization for Cadenza Main App.
 * ============================================================================ */
(function (global) {
  "use strict";

  const STORAGE_KEY = "cadenza_lang_v1";
  const SUPPORTED_LANGS = ["es", "en"];
  const DEFAULT_LANG = "es";

  const DICTIONARIES = {
    es: {
      common: {
        appTitle: "Cadenza — Estudio y Lectura Musical",
        accept: "Aceptar",
        apply: "Aplicar",
        cancel: "Cancelar",
        close: "Cerrar",
        confirm: "Confirmar",
        copy: "Copiar",
        create: "Crear",
        delete: "Eliminar",
        erase: "Borrar",
        duplicate: "Duplicar",
        save: "Guardar",
        saved: "Guardado",
        savedCheck: "Guardado ✓",
        saveChanges: "Guardar cambios",
        send: "Enviar",
        skip: "Omitir",
        skipX: "Saltar ✕",
        notNow: "Ahora no",
        next: "Siguiente ›",
        nextArrow: "Siguiente →",
        prev: "‹ Anterior",
        previous: "Anterior",
        back: "Volver",
        exit: "Salir",
        join: "Unirse",
        enter: "Entrar",
        start: "Iniciar",
        finish: "Finalizar",
        more: "Más",
        all: "Todos",
        allNeutral: "Todo",
        other: "Otro",
        otherCaret: "Otro ▾",
        newItem: "Nuevo",
        active: "Activo",
        off: "Apagado",
        auto: "Auto",
        automatic: "Automático",
        original: "Original",
        loading: "Cargando...",
        connecting: "Conectando...",
        verifying: "Verificando...",
        listening: "Escuchando...",
        listeningEllipsis: "Escuchando…",
        searchPlaceholder: "Buscar...",
        clearSearch: "Limpiar búsqueda",
        select: "Seleccionar",
        selectAll: "Seleccionar todos",
        selectAllOrClear: "Seleccionar todas o limpiar selección",
        exitSelection: "Salir de selección",
        closeSelection: "Cerrar selección",
        closeNotice: "Cerrar aviso",
        closePreview: "Cerrar vista previa",
        closeSummary: "Cerrar resumen",
        undo: "Deshacer",
        redo: "Rehacer",
        reset: "Reset",
        discardChangesTitle: "¿Descartar cambios?",
        discardAndExit: "Descartar y salir",
        keepEditing: "Seguir editando",
        revertChanges: "Revertir cambios",
        upload: "Subir",
        files: "Archivos",
        local: "Local",
        localOnly: "Solo local",
        protected: "Protegido",
        unclassified: "Sin clasificar",
        none: "Off",
        data: "Datos",
        share: "Compartir"
      },

      settings: {
        title: "Configuración",
        appTitle: "Configuración de Cadenza",
        closeAria: "Cerrar configuración",
        categoriesAria: "Categorías de configuración",
        backToCategories: "Volver a categorías",
        btnTitle: "Configuración y paletas",
        languageSection: "Idioma de la interfaz",
        languageAria: "Idioma de la interfaz",
        langEs: "Español",
        langEn: "English",
        appearanceTitle: "Apariencia y Papel PDF",
        appearanceSub: "Atelier · Papel blanco",
        modeAndPalette: "Modo y paleta de interfaz",
        displayModeAria: "Modo de visualización",
        light: "Claro",
        dark: "Oscuro",
        darkMode: "Modo oscuro",
        enableDarkMode: "Activar modo oscuro",
        toggleLightDark: "Cambiar entre modo claro y oscuro",
        toggleLightDarkAria: "Cambiar modo claro u oscuro",
        paletteAtelier: "Atelier",
        paletteAtelierTitle: "Atelier & Oro (Principal)",
        paletteTerracotta: "Terracota",
        paletteTerracottaTitle: "Terracota & Piedra",
        paletteNocturne: "Nocturno",
        paletteNocturneTitle: "Nocturno & Plata",
        paletteSage: "Salvia",
        paletteSageTitle: "Salvia & Papel Mate",
        pdfPaperColor: "Color de papel en visor PDF",
        pdfPaperAria: "Color de papel para lectura de PDF",
        pdfPaperShortAria: "Color de papel PDF",
        paperWhite: "Blanco",
        paperWhiteTitle: "Papel blanco puro",
        paperTexture: "Textura",
        paperTextureTitle: "Papel Algodón Urtext con grano real",
        paperOchre: "Ocre",
        paperOchreTitle: "Papel ocre Urtext cálido",
        paperMatte: "Mate",
        paperMatteTitle: "Papel mate anti-reflejo",
        paperDark: "Oscuro",
        paperDarkTitle: "Lectura nocturna invertida sin alterar anotaciones",
        pedalTitle: "Pedal Bluetooth",
        pedalSub: "Activo · Normal",
        pedalSection: "Pedal Bluetooth (cambio de página)",
        pedalEnable: "Habilitar pedal Bluetooth",
        pedalTester: "Pisa tu pedal aquí para verificar que Cadenza recibe la señal.",
        pedalLearnPrev: "Asignar Izq. (←)",
        pedalLearnNext: "Asignar Der. (→)",
        pedalReset: "Restablecer teclas automáticas",
        pedalInvert: "Invertir pedales (Izq ↔ Der)",
        pedalScrollMode: "Modo desplazamiento (pedales Scroll)",
        pedalNextPiece: "Pasar de obra al final (Repertorio)",
        pedalDebounce: "Anti-rebote",
        pedalFast: "Rápido (160 ms)",
        pedalNormal: "Normal (280 ms)",
        pedalHigh: "Alto (450 ms)",
        libraryBackupsTitle: "Biblioteca y Respaldos",
        libraryBackupsSub: "PDFs y copias locales",
        storageTitle: "Almacenamiento y Biblioteca PDF",
        storageShort: "Almacenamiento y PDFs",
        storageDesc: "Administra el espacio de tu biblioteca con seguridad.",
        calculatingSpace: "Calculando espacio...",
        managePdfs: "Gestionar PDFs y espacio",
        cleanTemp: "Limpiar restos temporales",
        backupTitle: "Respaldo y Restauración (.cadenza-backup.json)",
        backupDesc: "Incluye anotaciones (IndexedDB), programas, metadatos y pasajes.",
        exportBackup: "⬇ Exportar respaldo",
        importBackup: "⬆ Importar respaldo",
        accountTitle: "Cuenta",
        accountSub: "@usuario · Perfil",
        cadenzaAccount: "Cuenta Cadenza",
        cadenzaIdentity: "Identidad Cadenza",
        syncStudyTitle: "Sincroniza tu estudio musical",
        syncStudyDesc: "Guarda tu perfil musical, foto de avatar, paleta y color de papel PDF entre dispositivos.",
        signInCreate: "Iniciar sesión / Crear cuenta",
        signIn: "Iniciar sesión",
        createAccount: "Crear cuenta",
        signOut: "Cerrar sesión",
        editHandle: "Editar @usuario",
        copyHandle: "Copiar tu @usuario",
        changePhoto: "Cambiar foto",
        removePhoto: "Quitar foto",
        addAvatarTitle: "Agregar foto de avatar",
        changeAvatarTitle: "Cambiar foto de avatar",
        changePassword: "Cambiar contraseña",
        musicalProfile: "Perfil musical",
        musicalProfileDesc: "Personaliza tus colaboraciones y ayuda a SebastIAn a adaptar digitaciones y análisis a tu instrumento.",
        primaryInstrument: "Instrumento principal",
        selectInstrument: "Seleccionar instrumento...",
        otherInstrument: "Otro instrumento",
        roleProfile: "Rol / Perfil",
        institutionLabel: "Institución, conservatorio o ensamble (opcional)",
        institutionPlaceholder: "Ej. Conservatorio Nacional · Dúo de Guitarras",
        displayNamePlaceholder: "Tu nombre visible (ej. Daniel Olmos)",
        handlePlaceholder: "tu.usuario (3-24 caracteres)",
        handleExample: "nombre.usuario",
        emailPlaceholder: "Correo electrónico",
        passwordPlaceholder: "Contraseña (mín. 6 caracteres)",
        syncPrivacyTitle: "Sincronización y privacidad",
        syncAppearanceTitle: "Sincronizar apariencia en la nube",
        syncAppearanceDesc: "Mantiene tu paleta, modo Claro/Oscuro y papel PDF en todos tus dispositivos.",
        receiveScoresTitle: "Recibir envíos de partituras",
        receiveScoresDesc: "Permite que otros músicos te envíen PDFs usando tu @usuario.",
        autoSaved: "Guardado automáticamente",
        appAndSebastian: "Aplicación y SebastIAn",
        appAndSebastianSub: "PWA V281 · Asistente",
        pwaInstallable: "Aplicación Instalable (PWA Auto-Actualizable)",
        pwaActiveVersion: "Versión activa: V281 (Auditoría QA Paquete 1 — blindaje datos, seguridad, SebastIAn y móvil)",
        pwaInstallDevice: "Instalar Cadenza en este dispositivo",
        pwaReloadNow: "↻ Recargar última versión ahora",
        interactiveTours: "Recorridos interactivos",
        visualGuideBtn: "✦ Ver guía visual de Cadenza",
        autoToolGuides: "Guías automáticas de herramientas",
        resetToolGuides: "↻ Volver a activar guías de Editor PDF y Compartir",
        clearSebastianHistory: "Borrar historial de SebastIAn",
        instClassicalGuitar: "Guitarra clásica",
        instPiano: "Piano",
        instViolin: "Violín",
        instViola: "Viola",
        instCello: "Violonchelo",
        instDoubleBass: "Contrabajo",
        instFlute: "Flauta",
        instClarinet: "Clarinete",
        instOboe: "Oboe",
        instVoice: "Canto",
        roleConcertist: "Concertista / Solista",
        roleTeacher: "Docente / Maestro",
        roleStudent: "Estudiante",
        roleChamber: "Música de cámara / Ensamble",
        roleConductor: "Director"
      },

      library: {
        title: "Biblioteca",
        studyAndLibrary: "Biblioteca · Estudio",
        backToLibrary: "Volver a Biblioteca",
        programs: "Programas",
        program: "Programa",
        recent: "Recientes",
        favorites: "Favoritos",
        pinned: "Fijados",
        searchPlaceholder: "Buscar por título o compositor...",
        searchProgramPlaceholder: "Buscar programa...",
        searchWorkToAddPlaceholder: "Buscar obra para agregar...",
        addPdfOrFolder: "Agregar PDF o carpeta",
        importPdf: "Importar PDF",
        importPdfs: "Importar PDFs",
        importFolder: "Importar carpeta",
        uploadPdfBtn: "＋ Subir PDF",
        addWork: "Agregar obra",
        addWorkToProgram: "Agregar obra al programa",
        addSelectedToProgram: "Agregar seleccionadas a programa",
        addToProgramAria: "Agregar a programa",
        createProgramTitle: "Crear nuevo programa",
        newProgramAria: "Nuevo programa",
        programNamePlaceholder: "Nombre del programa...",
        renameProgram: "Renombrar programa",
        deleteProgram: "Eliminar programa",
        selectProgramAria: "Seleccionar programa",
        filterSortProgramsAria: "Filtrar y ordenar programas",
        organizeLibraryAria: "Organizar biblioteca",
        sortPdfsAria: "Ordenar PDFs",
        changeSortTitle: "Cambiar orden de la lista",
        toggleViewTitle: "Cambiar vista Tarjeta / Lista",
        switchToListView: "Cambiar a vista Lista",
        dropPdfsHere: "Suelta tus PDFs aquí",
        dropPdfsSub: "Se validarán e importarán directo a tu biblioteca de Cadenza",
        importingPdfs: "Importando PDFs...",
        preparingFiles: "Preparando archivos...",
        folderDetected: "Carpeta detectada",
        folderReady: "Carpeta lista para importar",
        reviewBeforeImport: "Revisa las partituras antes de importar.",
        groupInProgram: "Agrupar estas obras en un Programa con el nombre de la carpeta",
        safariFolderHint1: "En iPad y iPhone, Safari no permite seleccionar carpetas completas desde el navegador. Puedes abrir tu carpeta dentro de",
        safariFolderHint2: "y elegir todas tus partituras PDF a la vez.",
        choosePdfsFromFiles: "Elegir varios PDFs desde Archivos",
        duplicateScoreTitle: "Partitura ya existente",
        duplicateScoreDesc: "Este archivo coincide con una obra de tu biblioteca.",
        keepBoth: "Conservar ambas",
        importCopy: "Importar copia",
        replaceKeepAnnots: "Reemplazar (conservar anotaciones)",
        applyToBatchDuplicates: "Aplicar esta decisión a los demás duplicados de este lote",
        deleteSelected: "Eliminar seleccionadas",
        deleteAnnotsToo: "Eliminar también anotaciones y marcadores de las obras borradas",
        sortHeaviest: "Más pesados primero",
        sortNewest: "Más recientes primero",
        sortNameAZ: "Nombre (A–Z)",
        closeManager: "Cerrar gestor",
        selectedOne: "1 seleccionada",
        inLibrary: "En biblioteca",
        statusReading: "En lectura",
        statusInProgress: "En montaje",
        statusMemorizing: "En memoria",
        statusConcertReady: "Listo para concierto",
        scoreMetadata: "Metadatos de la Partitura",
        metadataTitle: "Ficha técnica y metadatos",
        editMetadata: "Editar ficha técnica",
        closeMetadata: "Cerrar metadatos",
        labelTitleUpper: "TÍTULO",
        labelComposerUpper: "COMPOSITOR",
        labelInstrumentationUpper: "DOTACIÓN",
        labelPeriodUpper: "PERÍODO",
        labelStudyStatusUpper: "ESTADO DE ESTUDIO",
        composer: "Compositor",
        instrumentation: "Dotación",
        period: "Periodo",
        placeholderTitle: "Ej. Nocturno Op. 9 No. 2",
        placeholderComposer: "Ej. Frédéric Chopin",
        placeholderInstrumentation: "Ej. Guitarra Sola, Trío con Clarinete...",
        placeholderPeriod: "Ej. Romanticismo, Nacionalismo...",
        worksCountLabel: "Obras:",
        workSingular: "obra",
        workLabel: "Obra",
        scoreLabel: "Partitura",
        newDocument: "Nuevo documento",
        newDocumentTitle: "Documento nuevo",
        createDocument: "Crear documento",
        docTitlePlaceholder: "Título (opcional, ej. Cadencia o Apuntes)...",
        docTemplateAria: "Plantilla de documento",
        blankSheet: "Hoja en blanco",
        staffSheet: "Hoja pautada",
        grandStaffSheet: "Hoja pautada (doble sistema)",
        doubleSystem: "Doble sistema",
        eightStaves: "8 sistemas",
        fiveGrandStaves: "5 sistemas piano/arpa",
        orientation: "Orientación",
        portrait: "Vertical",
        landscape: "Horizontal",
        pages: "Páginas",
        pageCountAria: "Número de páginas",
        fourPages: "4 págs.",
        zeroPages: "0 págs.",
        newFile: "Nuevo archivo",
        pdfNamePlaceholder: "Nombre del PDF...",
        copyNamePlaceholder: "Nombre de la copia...",
        saveAsCopy: "Guardar como copia",
        saveAsCopyEllipsis: "Guardar como copia…",
        createCopy: "Crear copia",
        createCopyDesc: "Crea una nueva partitura en tu Biblioteca sin modificar el archivo original.",
        openInStudy: "Abrir en Estudio",
        newScoreReceived: "Nueva partitura recibida"
      },

      study: {
        modeStudy: "Estudio",
        modeStudyTitle: "Modo Estudio",
        backToStudy: "Volver a Modo Estudio",
        modeConcert: "Concierto",
        modeConcertTitle: "Modo Concierto",
        startConcert: "Iniciar Concierto",
        appModesAria: "Modos de la aplicación",
        viewerModeAria: "Modo del visor",
        viewerTitle: "Visor (Modo Estudio / Concierto)",
        scoreViewerAria: "Visor de Partitura",
        showModeBar: "Mostrar barra de modos",
        studyModePenActive: "Modo Estudio • Pluma Activa",
        quickReadingAria: "Accesos rápidos de lectura",
        sidePanel: "Panel lateral",
        prevWork: "Obra ant.",
        prevWorkTitle: "Obra anterior del programa",
        prevWorkAria: "Obra anterior",
        nextWork: "Sig. obra",
        nextWorkTitle: "Siguiente obra del programa",
        nextWorkAria: "Siguiente obra",
        prevPage: "Página anterior",
        nextPage: "Página siguiente",
        pageSelectorAria: "Selector de página",
        concertPageSelectorAria: "Selector de página en concierto",
        twoPageView: "Vista 2 Páginas",
        fullPageView: "Vista: Página completa",
        coverAndPairing: "Portada y emparejamiento de páginas",
        coverAndPairingAria: "Configurar portada y páginas adjuntas",
        favoritePages: "Páginas favoritas",
        markFavoritePage: "Marcar página favorita",
        activeListening: "Escucha",
        activeListeningTitle: "Escucha Activa: paso de página automático",
        micStatus: "Estado del micrófono",
        studyPassages: "Pasajes de estudio",
        savePassageTitle: "Guardar pasaje en la página actual con nombre, compás y tempo",
        saveBtnPlus: "＋ Guardar",
        pen: "Pluma",
        fountainPenTitle: "Pluma Fuente (sensible a presión)",
        pencil: "Lápiz",
        graphitePencilTitle: "Lápiz de Grafito (opacidad 70%)",
        highlighter: "Marcador",
        floatingHighlighterTitle: "Resaltador Flotante",
        highlighterOnly: "Solo resaltador",
        eraser: "Borrador",
        smartEraserTitle: "Borrador Inteligente",
        byStroke: "Por trazo",
        precision: "Precisión",
        textTool: "Texto",
        smartInkTitle: "Texto / Tinta Smart Ink",
        stamps: "Sellos",
        stampsTitle: "Sellos de digitación y agógica",
        stampCategoriesAria: "Categorías de sellos",
        stampCategoriesTitle: "Elegir categoría de sellos (puedes reordenarlas arrastrando)",
        closeStampPalette: "Cerrar paleta de sellos",
        createCustomStamp: "Crear sello personalizado",
        stampSizeAria: "Tamaño de sello",
        sizeSmall: "Chico",
        sizeSmallTitle: "Tamaño pequeño (13.5 px)",
        sizeMedium: "Medio",
        sizeMediumTitle: "Tamaño mediano (18 px)",
        sizeLarge: "Grande",
        sizeLargeTitle: "Tamaño grande (24 px)",
        thickness: "Grosor",
        thicknessColon: "Grosor:",
        thin: "Fino",
        thick: "Grueso",
        opacityColon: "Opacidad:",
        inkColor: "Color de tinta",
        inkShortcutTitle: "Acceso directo de tinta (toca para elegir, vuelve a tocar para grosor)",
        fineStrokeTitle: "Ajuste fino de trazo y opacidad",
        colorBlack: "Negro / Grafito",
        colorBlack24: "Negro / Grafito (2.4px)",
        colorPrussian: "Azul Prusia",
        colorPrussian24: "Azul Prusia (2.4px)",
        colorCarmine: "Carmín",
        colorCarmine24: "Carmín (2.4px)",
        colorAmber: "Ámbar",
        colorAmberHighlighter: "Marcador Ámbar",
        colorForest: "Verde Bosque",
        writingInput: "Entrada de escritura",
        autoPalm: "Auto-Palma",
        autoPalmTitle: "Rechaza palma automáticamente al detectar stylus",
        stylusOnly: "Solo Stylus",
        stylusOnlyTitle: "Ignora toques con dedo; solo permite lápiz óptico",
        finger: "Dedo",
        fingerTitle: "Permite escribir libremente con stylus y dedo",
        penToolsTitle: "Herramientas de anotación (se pliega tras 30s)",
        openPenToolsAria: "Abrir herramientas de pluma",
        undoStrokeTitle: "Deshacer último trazo",
        redoStrokeTitle: "Rehacer trazo",
        clearPageAnnotsTitle: "Limpiar anotaciones de esta página",
        deleteFromCurrent: "Borrar del actual",
        practiceTimeTitle: "Tiempo de práctica activa en esta sesión",
        studyAudio: "Audio de estudio",
        studyAudioDesc: "Agrega una grabación de referencia para estudiar esta obra:",
        localFileBtn: "＋ Archivo local",
        loadLocalAudioTitle: "Cargar archivo de audio local (MP3, WAV, M4A, OGG)",
        loadLocalAudioAria: "Cargar archivo de audio local",
        youtubeSpotifyBtn: "＋ YouTube / Spotify",
        linkExternalTitle: "Vincular enlace externo (YouTube / Spotify)",
        linkExternalAria: "Vincular enlace de YouTube o Spotify",
        pasteLinkPlaceholder: "Pegar enlace de YouTube o Spotify...",
        loadLink: "Cargar enlace",
        closeExternalLink: "Cerrar enlace externo",
        removeLinkReturnLocal: "Quitar enlace y volver a audio local",
        playPauseAria: "Reproducir o pausar",
        audioPositionAria: "Posición de audio",
        audioVolumeAria: "Volumen del audio de estudio",
        rewind5s: "Retroceder 5 segundos",
        forward5s: "Avanzar 5 segundos",
        abLoopTitle: "Repetir fragmento entre punto A y punto B",
        clearAbLoop: "Limpiar bucle A-B",
        tuning: "Afinación",
        pitchShiftLocalOnly: "Afinación por semitonos disponible en archivo local",
        pitchOrigTitle: "Afinación original (0 st)",
        pitchMinus1: "-1 semitono (415 Hz)",
        pitchMinus2: "-2 semitonos",
        pitchPlus1: "+1 semitono",
        pitchPlus2: "+2 semitonos",
        volume: "Volumen",
        dynamics: "Dinámicas",
        tempo: "Tempo"
      },

      pdfEditor: {
        editorBtn: "✎ Editor",
        quickEditorTitle: "Editor rápido de páginas PDF",
        actionsAria: "Acciones de composición PDF",
        batchActionsAria: "Acciones en lote sobre páginas seleccionadas",
        unsavedNotice: "Tienes modificaciones sin guardar en la mesa de trabajo.",
        savePdf: "Guardar PDF",
        moreSaveOptions: "Más opciones de guardado",
        exportPdf: "Exportar PDF",
        shareExportPdf: "Compartir / Exportar PDF",
        sharePdfAria: "Compartir PDF",
        includeAnnots: "Incluir anotaciones",
        includeStampsText: "Incluir sellos y texto",
        addPdfBtn: "+ PDF",
        addSheetBtn: "+ Hoja",
        addPhotoBtn: "+ Foto",
        addFilesAria: "Agregar archivos",
        insertCount: "Insertar (0)",
        sources: "Fuentes",
        noSavedSources: "Sin fuentes PDF guardadas",
        deleteSavedSource: "Eliminar esta fuente guardada",
        deleteSavedSourceAria: "Eliminar fuente guardada",
        rotate: "Rotar",
        rotate90Title: "Rotar 90°",
        rotate90Aria: "Rotar 90 grados",
        rotateSelectedTitle: "Rotar páginas seleccionadas 90°",
        duplicateSelectedTitle: "Duplicar páginas seleccionadas",
        deleteSelectedTitle: "Eliminar páginas seleccionadas",
        extract: "Extraer",
        extractSelectedTitle: "Extraer páginas seleccionadas a un nuevo PDF",
        split2up: "Dividir página doble (2-up)",
        reverseOrder: "Invertir orden",
        replaceCurrentPage: "Reemplazar página actual",
        replaceThisPage: "Reemplazar esta página",
        cropMargins: "Recortar márgenes",
        applyCrop: "Aplicar recorte",
        applyCropToAria: "Aplicar recorte a",
        closeCrop: "Cerrar recorte",
        detectMarginsAuto: "Detectar márgenes automáticamente",
        resetCrop: "Restablecer recorte",
        thisPage: "Esta pág.",
        oddPages: "Impares",
        wholePdf: "Todo el PDF"
      },

      scanner: {
        scan: "Escanear",
        scanScore: "Escanear partitura",
        scanDocument: "Escanear documento",
        closeScanner: "Cerrar escáner",
        captureOrChoose: "Captura o elige fotos de tu partitura",
        autoConvertDesc: "Cadenza convierte tus fotos JPG/PNG en un PDF editorial limpio automáticamente.",
        takePhoto: "Tomar foto",
        captureCamera: "Capturar con cámara",
        choosePhotos: "Elegir fotos",
        addGallery: "+ Galería",
        removePhoto: "Quitar esta foto",
        removeScannedPage: "Quitar página escaneada",
        rotateScannedPage: "Rotar página escaneada",
        scanFilterAria: "Filtro de escaneo",
        filterBW: "Partitura B/N",
        filterGray: "Grises",
        corners: "Esquinas",
        straightenPerspective: "Enderezar perspectiva (4 esquinas)",
        cornerTL: "Esquina superior izquierda",
        cornerTR: "Esquina superior derecha",
        cornerBL: "Esquina inferior izquierda",
        cornerBR: "Esquina inferior derecha"
      },

      metronome: {
        title: "Metrónomo",
        sectionsAria: "Secciones del metrónomo",
        startStopTitle: "Iniciar / Detener metrónomo",
        startStopCapTitle: "Iniciar / Detener Metrónomo",
        startStopAria: "Iniciar o detener metrónomo",
        pulse: "Pulso",
        rhythm: "Ritmo",
        soundAndStyle: "Sonido y estilo",
        timeSignature: "Compás",
        viewMeasureAria: "Ver compás",
        moreBeatsAria: "Más pulsos",
        lessBeatsAria: "Menos pulsos",
        tap: "Tap",
        tapTitle: "Marcar pulso (Tap)",
        tapRepeatedlyTitle: "Toca repetidamente para marcar el pulso",
        adjustBpm: "Ajustar BPM",
        bpmSliderAria: "Control deslizante de BPM",
        typeBpmAria: "Escribir BPM",
        tapToTypeBpm: "Toca para escribir el BPM directamente",
        beatAccentTitle: "Toca un pulso para cambiar: Fuerte → Medio → Débil → Silencio",
        quarterNoSubdiv: "Negra (sin subdivisión)",
        eighthsSubdiv: "Corcheas (2 por pulso)",
        tripletsSubdiv: "Tresillos (3 por pulso)",
        tripletsAria: "Tresillos",
        sixteenthsSubdiv: "Semicorcheas (4 por pulso)",
        dottedRhythm: "Ritmo con puntillo",
        complexMetersTitle: "Elegir compases compuestos, irregulares o fracción libre",
        fraction: "Fracción",
        progressive: "Progresivo",
        progressiveDescTitle: "Aumenta el BPM automáticamente cada ciertos compases",
        progressiveExample: "Progresivo · 76 → 108 BPM",
        every: "cada",
        goalColon: "Meta:",
        goalBpmAria: "Meta en BPM",
        goalUp4Aria: "Subir meta 4 BPM",
        goalDown4Aria: "Bajar meta 4 BPM",
        returnInitialBpm: "Volver al BPM inicial",
        muteBar: "Compás Mudo",
        muteBarDescTitle: "Silencia compases periódicamente para entrenar tu pulso interno",
        muteBarPlayPrefix: ", tocar",
        muteBarSlash: "/ Callar",
        countInColon: "Pre-cuenta:",
        oneBar: "1 comp.",
        twoBars: "2 comp.",
        threeBars: "3 comp.",
        fourBars: "4 comp.",
        eightBars: "8 comp.",
        timbre: "Timbre",
        selectTimbreAria: "Seleccionar timbre",
        metronomeTimbreAria: "Timbre del metrónomo",
        timbreWood: "Madera",
        timbreMechanical: "Mecánico",
        timbreSoft: "Suave",
        timbreElectronic: "Electrónico",
        timbreDry: "Seco",
        timbreSilentVisual: "Silencio (Solo Visual)",
        visualFlashTitle: "Destello visual sutil en los marcos laterales",
        visualPulseLightAria: "Luz de pulso visual",
        volumeAria: "Volumen del metrónomo",
        switchSimpleView: "Cambiar a Vista Simple",
        switchSimpleFullAria: "Cambiar entre vista simple y completa",
        openFullView: "Abrir vista completa",
        tapToOpenFullView: "Toca para abrir vista completa",
        activeTrainer: "Entrenador activo"
      },

      tuner: {
        title: "Afinador",
        openTuner: "Abrir Afinador",
        chromatic: "Cromático",
        toggleNotationTitle: "Cambiar notación (C D E / Do Re Mi)",
        transpositionTitle: "Transposición para instrumentos en C, B♭, E♭, F",
        switchModeInstTitle: "Cambiar modo o instrumento",
        instrumentStringsAria: "Cuerdas del instrumento",
        tuningForkAria: "Diapasón",
        soundA4: "Sonar",
        emitA4Title: "Emitir tono de referencia La (A4)",
        noteA: "La",
        down1Hz: "Bajar 1 Hz",
        up1Hz: "Subir 1 Hz",
        toggleHzTitle: "Toca para alternar 440 / 442 / 415 / 432 Hz",
        historicalPresetsAria: "Presets de afinación histórica",
        pitchStandard440: "Afinación estándar (440 Hz)",
        pitchOrchestral442: "Afinación orquestal (442 Hz)",
        pitchBaroque415: "Afinación barroca (415 Hz)",
        pitchVerdi432: "Afinación Verdi / 432 Hz",
        sharpTitle: "Alto — bajar tensión",
        flatTitle: "Bajo — subir tensión"
      },

      rooms: {
        liveAnnotations: "Anotaciones en vivo",
        signInForLive: "Accede para enviar partituras y usar Anotaciones en vivo.",
        inviteBtn: "+ Invitar",
        inviteTitle: "Invitar a otro músico o espectador",
        sendToUser: "Enviar a usuario",
        invitationTitle: "Invitación a Anotaciones en vivo",
        guestPermissionAria: "Permiso del invitado",
        spectatorBadge: "👁 Espectador",
        participantsInRoom: "Participantes en sala",
        viewParticipantsTitle: "Ver participantes y páginas",
        followPage: "Seguir pág.",
        followHostTitle: "Seguir la página del anfitrión",
        yourColor: "Tu color",
        partnerColor: "Color del compañero",
        partner: "Compañero",
        yourAnnotations: "Tus anotaciones",
        sessionEnded: "Sesión finalizada",
        chooseAnnotsToKeep: "Elige qué anotaciones de esta sesión conservar en tu partitura:",
        onlyMyAnnots: "Solo mis anotaciones",
        onlyPartnerAnnots: "Solo las del compañero"
      },

      sebastian: {
        title: "SebastIAn — Asistente Musical",
        ariaTitle: "SebastIAn Asistente Musical",
        openTitle: "SebastIAn — Abrir asistente musical",
        closeAria: "Cerrar SebastIAn",
        subtitle: "Asistente musical",
        modesAria: "Modos de SebastIAn",
        aiStatusTitle: "Estado del motor de IA",
        cloudDesc: "Conectado mediante Cadenza Cloud (sin llaves expuestas en tu dispositivo). Se adapta automáticamente a tu instrumento y partitura abierta.",
        signInForCloud: "Iniciar sesión para activar IA en la nube",
        localOffline: "Modo local disponible sin conexión",
        modeGeneral: "General",
        modeCoach: "Práctica",
        modeNotebook: "Notas y bocetos",
        selectWorkPlaceholder: "Seleccionar obra...",
        pageNotesCount: "Notas de esta página (0)",
        quickNote: "Nota rápida",
        saveNote: "Guardar nota",
        studySynthesis: "Síntesis de estudio",
        useRefSynthesis: "Usar síntesis de referencia",
        askPlaceholder: "Pregunta a SebastIAn...",
        dictateTitle: "Dictar por voz",
        dictateAria: "Dictado por voz",
        talkDirectTitle: "Hablar con SebastIAn (Voz directa sin abrir el chat)",
        talkDirectAria: "Hablar con SebastIAn",
        historyTitle: "Historial de conversaciones",
        newConvTitle: "Nueva conversación (archiva la actual)",
        newConvAria: "Nueva conversación",
        musicalActions: "Acciones musicales",
        teacherStyle: "Estilo de maestro",
        teacherStyleAria: "Estilo de maestro de SebastIAn",
        styleConcise: "Conciso",
        styleBalanced: "Equilibrado",
        stylePedagogical: "Pedagógico",
        conciseDesc: "Respuestas ultracortas de 2–3 líneas pensadas para leer en el atril.",
        neuralVoice: "Voz neuronal",
        neuralVoiceAria: "Voz neuronal de SebastIAn",
        voiceAria: "Voz de SebastIAn",
        autoReadNeural: "Lectura automática con voz neuronal",
        readingSpeed: "Velocidad de lectura",
        readingSpeedAria: "Velocidad de lectura de SebastIAn",
        voiceAsh: "Ash · Maestro",
        voiceCoral: "Coral · Cálida",
        voiceOnyx: "Onyx · Clásico",
        voiceSage: "Sage · Serena",
        coachMinDay: "Min/día",
        coachMinDayDefault: "45 min/día",
        coachToday: "Hoy: 0 / 45 min",
        coachStreak: "Racha: 0 días",
        coachWeek: "Semana: 0 min",
        coachGoals: "Metas",
        coachTargetDate: "Fecha meta",
        coachMainGoal: "Objetivo principal",
        coachGoalPlaceholder: "Ej. Recital en mayo / Audición",
        coachFocus: "Foco",
        coachReadingPhrasing: "Lectura y fraseo",
        coachTechniquePulse: "Técnica y pulso",
        coachConcertMemory: "Concierto / memoria",
        coachBoard: "Bitácora",
        coachContinuation: "Continuación",
        wellnessBanner: "Llevas 45 min de estudio · ¿Pausa activa de 2 min?",
        stretches: "Estiramientos",
        dismissBreakAria: "Descartar pausa",
        continueStudyingAria: "Continuar estudiando",
        visionCropTitle: "Recortar 2–4 compases (Beta · 3/día)",
        visionCropAria: "Seleccionar compases para SebastIAn",
        visionCropPrompt: "Arrastra un recuadro sobre 2–4 compases para analizar con SebastIAn",
        visionCropBeta: "(Beta · 3/día)"
      },

      tour: {
        welcome: "Bienvenido a Cadenza",
        chooseSpace: "Elige qué espacio de Cadenza quieres recorrer paso a paso con explicaciones visuales en vivo.",
        visualGuide: "Guía visual",
        libraryGuideTitle: "Guía de Biblioteca",
        libraryGuideDesc: "Importar PDFs y carpetas, cambiar entre Biblioteca y Atril, paletas editoriales y SebastIAn.",
        studyGuideTitle: "Guía de Modo Estudio y Concierto",
        studyGuideDesc: "Pluma óptica, editor de páginas PDF, menú compartir, marcadores ★, metrónomo, afinador y Modo Concierto.",
        stepIndicator: "Paso 1 de 5",
        stepsAria: "Pasos de la guía",
        skipGuideAria: "Saltar guía",
        toolGuidesNote1: "El",
        toolGuidesNotePdf: "Editor de PDF (✂)",
        toolGuidesNoteAnd: "y el",
        toolGuidesNoteShare: "Menú Compartir",
        toolGuidesNote2: "muestran su propia guía la primera vez que los abres para que domines sus opciones al instante."
      },

      pwa: {
        installAria: "Instalar Cadenza",
        installTitle: "Instala Cadenza en tu dispositivo",
        installSub: "Ábrela en pantalla completa como app, incluso sin internet.",
        installBtn: "Instalar"
      },

      dynamic: {
        savedLocal: "Guardado local ✓",
        savedCloud: "Guardado en la nube ✓",
        saving: "Guardando...",
        processingPhoto: "Procesando foto...",
        photoSavedCloud: "Foto guardada en la nube ✓",
        photoSavedLocal: "Foto guardada local ✓",
        photoLoadError: "Error al cargar foto",
        removingPhoto: "Quitando foto...",
        photoDeleted: "Foto eliminada ✓",
        noHandleYet: "Sin @usuario todavía",
        pageAnnotsCleared: "Anotaciones de esta página limpiadas",
        annotsRestored: "Anotaciones restauradas",
        yourPageAnnotsCleared: "Tus anotaciones de esta página limpiadas",
        yourAnnotsRestored: "Tus anotaciones restauradas",
        eraseOthersDisabled: "El borrado de marcas de otros está desactivado en esta sesión.",
        spectatorReadOnly: "Estás en Modo Espectador (solo lectura)",
        joinedSpectator: "Unido en Modo Espectador · Siguiendo la página del anfitrión",
        stampOrderReset: "Orden de sellos restablecido",
        undoAction: "Deshacer",
        copied: "Copiado ✓",
        linkCopied: "Enlace copiado ✓",
        handleCopied: "@usuario copiado ✓",
        emptyLibrary: "Tu biblioteca está vacía",
        noResults: "Sin resultados",
        noPrograms: "Aún no tienes programas",
        noPassages: "Sin pasajes guardados",
        noBookmarks: "Sin páginas favoritas",
        offlineMode: "Sin conexión · Modo local",
        onlineSynced: "En línea · Sincronizado",
        hostLabel: "Anfitrión",
        guestLabel: "Invitado",
        spectatorLabel: "Espectador",
        editorLabel: "Editor",
        allZero: "Todo (0)",
        handleAt: "@usuario",
        conducting: "Dirección",
        conservatory: "Conservatorio",
        filePdf: "archivo.pdf",
        toggleBoard: "Abrir / ocultar Tablero",
        openNow: "Abrir ahora",
        openScore: "Abrir partitura",
        harmonyAndForm: "Armonía y Forma",
        howOthersFindYou: "Así podrán encontrarte otros músicos en Cadenza.",
        audioMetroTuner: "Audio, metrónomo y afinador",
        keyConcepts: "Conceptos teóricos clave",
        generalConversation: "Conversación general",
        copyReply: "Copiar respuesta",
        createCadenzaAccount: "Crear cuenta Cadenza",
        coachInputPlaceholder: "Cuéntame cómo fue tu sesión o qué meta buscas...",
        undoSmartInk: "Deshacer conversión y mantener tinta original",
        undoLastAction: "Deshacer última acción (Ctrl+Z)",
        stop: "Detener",
        stopReply: "Detener respuesta",
        stopFollowing: "Detener Seguimiento",
        standStyleDict: "Diccionario estilístico de atril",
        duplicatePage: "Duplicar página",
        editTextManually: "Editar texto manualmente",
        pdfPageEditorTitle: "Editor de páginas PDF (✂)",
        invalidBackupFile: "El archivo no es un respaldo válido de Cadenza.",
        deleteConversation: "Eliminar conversación",
        removeFromProgram: "Eliminar del programa",
        deleteSource: "Eliminar fuente",
        deleteNote: "Eliminar nota",
        deleteWork: "Eliminar obra",
        deleteSelectedWorks: "Eliminar obras seleccionadas",
        deletePage: "Eliminar página",
        deletePassage: "Eliminar pasaje",
        deleteText: "Eliminar texto",
        sendToAnotherUser: "Enviar a otro @usuario",
        pdfSourcesStudy: "Estudio de Fuentes PDF",
        evaluateSession: "Evaluar sesión",
        saveHandle: "Guardar @usuario",
        saveChangesOrCopy: "Guardar cambios o copia",
        saveStudyPassage: "Guardar pasaje de estudio",
        cadenzaVisualGuide: "Guía visual de Cadenza",
        importCancelled: "Importación cancelada",
        importCompleted: "Importación completada",
        importFoldersIos: "Importar desde carpetas en iPad / iPhone",
        enterValidLink: "Ingresa un enlace válido de YouTube o Spotify",
        moreOptions: "Más opciones",
        studyAndConcertMode: "Modo Estudio y Modo Concierto",
        darkModeCap: "Modo Oscuro",
        couldNotImport: "No se pudo importar",
        activeBreakErgonomics: "Pausa activa y ergonomía (2 min)",
        pauseVoice: "Pausar voz",
        opticalPenPalmStamps: "Pluma óptica, palma y sellos",
        cropSplitRevert: "Recortar, dividir y revertir",
        sebastianYourAssistant: "SebastIAn, tu asistente musical",
        multiSelectFilesApp: "Selección múltiple directa desde la app Archivos.",
        coachSession: "Sesión de Coach",
        noImportedWorks: "Sin obras importadas",
        noImportedWorksYet: "Aún no tienes obras importadas.",
        refSynthesis: "Síntesis de referencia",
        techniqueAndFingering: "Técnica y Digitación",
        sebastianInputPlaceholder: "Teoría, historia, técnica o cómo usar Cadenza...",
        viewMeasureBeta: "Ver compás · Beta (3/día)",
        quickPreview: "Vista previa rápida",
        backToPrograms: "Volver a programas"
      },
      auditV246: {
        // Cloud / Settings status badges & hints
        connectedSupabase: "Conectado · Supabase",
        localOnly: "Solo local",
        connectedOpenai: "Conectado · OpenAI",
        connectedGemini: "Conectado · Gemini",
        connectedCloud: "Conectado · Cadenza Cloud",
        offlineLocal: "Sin conexión · Local",
        noNetwork: "Sin red",
        aiCloud: "IA · Nube",
        pending: "Pendiente",
        localMode: "Modo local",
        availableOffline: "Disponible sin conexión",
        smartLocalActive: "Modo local inteligente activo en tu atril",
        accountRequiredAi: "Cuenta requerida para IA",
        signInForCloudAi: "Inicia sesión para activar IA en la nube y voz neuronal",
        cloudActive: "Cadenza Cloud activo",
        pendingSupabaseKey: "Servicio en preparación",
        addOpenaiSecret: "Modo local disponible mientras tanto",
        readyToAsk: "Listo para consultar",
        pedalActivePageTurn: "Activo · Cambio de página",
        disabled: "Desactivado",
        active: "Activo",
        paused: "Pausado",
        automatic: "Automático",
        signInOrCreateAccount: "Iniciar sesión / Crear cuenta",
        // SebastIAn teacher style hints
        styleHintConservatory: "Rigor académico completo, cifrado armónico, técnica detallada y referencias históricas.",
        styleHintPedagogical: "Tono cercano y motivador, explicaciones paso a paso ideales para estudio guiado.",
        styleHintConcise: "Respuestas ultracortas de 2–3 líneas pensadas para leer en el atril sin perder tiempo.",
        // Library & Score cards / Submenus
        composerUnclassified: "Compositor por clasificar",
        composerUndefined: "Compositor por definir",
        staffTemplate: "Plantilla pautada",
        blankSheet: "Hoja en blanco",
        noAnnotationsInPiece: "Sin anotaciones en esta obra",
        includeAnnotations: "Incluir anotaciones",
        programShort: "Programa",
        editPdfShort: "Editar PDF",
        shareShort: "Compartir",
        preparingPdfAnn: "Preparando PDF con anotaciones...",
        preparingPdf: "Preparando PDF...",
        couldNotGeneratePdf: "No se pudo generar el PDF.",
        noImportedPdfsManage: "No hay PDFs importados para gestionar.",
        yourStandReady: "Tu atril está listo",
        noFavoritesYet: "Aún no tienes favoritos",
        noRecentPieces: "Sin obras recientes",
        emptySearchHint: "Prueba con otro título, compositor o limpia la búsqueda para ver todo tu repertorio.",
        emptyFavHint: "Toca el corazón en cualquier partitura para tenerla siempre a mano aquí.",
        emptyRecentHint: "Las partituras que abras para estudiar aparecerán aquí automáticamente.",
        // Folder import modal
        reviewFolderSummary: "Revisa el resumen antes de importar a tu biblioteca.",
        readingFolderPdfs: "Leyendo archivos PDF de esta carpeta...",
        scanningDots: "Escaneando...",
        preparingScoresList: "Preparando lista de partituras...",
        readingDots: "Leyendo...",
        validatingFile: "Validando archivo...",
        noChangesLibrary: "Sin cambios en la biblioteca.",
        emptyFileZero: "Archivo vacío (0 bytes)",
        notValidPdf: "No es un archivo PDF válido",
        passwordProtected: "Protegido con contraseña",
        corruptPdf: "PDF dañado o ilegible",
        // Tuner & Instruments
        chromatic: "Cromático",
        guitar: "Guitarra",
        violin: "Violín",
        viola: "Viola",
        cello: "Chelo",
        bass: "Bajo",
        activatingMic: "Activando micrófono…",
        noMicUseFork: "Sin micrófono · Usa el diapasón",
        allowMicOrFork: "Permite el micrófono o usa el diapasón",
        micUnavailableFork: "Micrófono no disponible · Usa el diapasón",
        notationLatinTip: "Notación latina (Do Re Mi) — toca para cambiar a C D E",
        notationAngloTip: "Notación inglesa (C D E) — toca para cambiar a Do Re Mi",
        // Stamps & Study modes
        stampRecent: "Recientes",
        stampAccidentals: "Alteraciones y Octavas",
        stampDynamics: "Dinámicas",
        stampAgogic: "Agógica y Tempo",
        stampNavigation: "Navegación y Ensayo",
        stampArticulation: "Articulación",
        stampExpression: "Expresión",
        stampStrings: "Cuerdas",
        stampPiano: "Piano",
        stampWinds: "Vientos y Voz",
        newCustomStamp: "Nuevo sello personalizado",
        newCustomStampMsg: "Escribe un símbolo o indicación breve (ej. V.S., respirar, sul tasto):",
        addStamp: "Agregar sello",
        dragToReorder: "Arrastra para reordenar",
        removeCustomStamp: "Quitar sello personalizado",
        concertTapCenter: "Modo Concierto • Toca el centro para ocultar controles",
        stylusAndFingerActive: "Stylus y dedo activos para escritura",
        editTextManually: "Editar texto manualmente",
        undoConvertKeepInk: "Deshacer conversión y mantener tinta original",
        deleteText: "Eliminar texto",
        changePageView: "Cambiar vista de página",
        // Audio / Metronome / Follow / Programs
        stopActiveListen: "Detener Escucha Activa",
        startActiveListen: "Activar Escucha Activa",
        followingScore: "En seguimiento",
        waitingFirstNote: "Esperando 1ª nota...",
        listeningEntry: "Escuchando entrada...",
        stopFollowing: "Detener Seguimiento",
        openFullView: "Abrir Vista Completa",
        switchSimpleView: "Cambiar a Vista Simple",
        playBtn: "▶ Reproducir",
        stopBtn: "Detener",
        noMatchesLibrary: "Sin coincidencias en tu biblioteca",
        noPrograms: "Sin programas",
        openScore: "Abrir partitura",
        pieceOptions: "Opciones de pieza",
        pinProgram: "Fijar programa",
        unpinProgram: "Desfijar programa",
        quickNote: "Nota rápida",
        renderingFirstPage: "Renderizando primera página...",
        savePassageHint: "Guarda un pasaje difícil para practicar su progresión de BPM.",
        deletePassage: "Eliminar pasaje",
        removeFromProgram: "Eliminar del programa",
        renameProgram: "Renombrar programa",
        renameProgramMsg: "Escribe el nuevo nombre para este programa:",
        programNamePh: "Nombre del programa",
        // Pedal & Backups & PWA
        stepPedalHint: "Pisa tu pedal aquí para verificar que Cadenza recibe la señal.",
        backupExportedOk: "✓ Respaldo exportado correctamente.",
        backupExportErr: "Error al generar el archivo de respaldo.",
        backupInvalidFile: "El archivo no es un respaldo válido de Cadenza.",
        backupReadErr: "Error al leer el archivo de respaldo.",
        pwaInstallSub: "Ábrela en pantalla completa como app, incluso sin internet.",
        // Auth & Live rooms
        createCadenzaAccount: "Crear cuenta Cadenza",
        yourHandle: "Tu @usuario",
        signInTitle: "Iniciar sesión",
        signupSub: "Elige tu @usuario para compartir partituras y anotar en vivo.",
        usernameSub: "Así podrán encontrarte otros músicos en Cadenza.",
        signinSub: "Accede para enviar partituras y usar Anotaciones en vivo.",
        createAccountBtn: "Crear cuenta",
        saveHandleBtn: "Guardar @usuario",
        sendingDots: "Enviando...",
        emailSentCheck: "Correo enviado ✓",
        sendError: "Error al enviar",
        changePassword: "Cambiar contraseña",
        yourColor: "Tu color",
        followingCheck: "✓ Siguiendo",
        followPage: "Seguir pág.",
        openNow: "Abrir ahora",
        aMusician: "Un músico",
        // SebastIAn Chat UI (Welcome, Tabs, Popovers, Tools)
        whatStudyToday: "¿Qué estudiamos hoy?",
        conservatoryAssistant: "Tu asistente musical de conservatorio.",
        harmonyVoiceLeading: "Armonía y conducción de voces",
        studyPrinciples: "Principios de estudio",
        howToUseApp: "Cómo usar la App",
        harmonyAndTheory: "Armonía y Teoría",
        techniqueAndStudy: "Técnica y Estudio",
        pieceTag: "Obra",
        sourcesTag: "Fuentes",
        viewMeasureShort: "Ver compás · Beta",
        studyCoachTitle: "Coach de Estudio",
        studyCoachSub: "Rutinas, metas y seguimiento con tu repertorio de Cadenza.",
        studyCoachLabel: "Rutinas, metas y seguimiento de estudio",
        weeklyPlan: "Plan semanal",
        todayRoutine: "Rutina de hoy",
        evaluateSession: "Evaluar sesión",
        toggleTracker: "Abrir / ocultar Tablero",
        notebookProTitle: "Fuentes",
        notebookProLabel: "Fuentes · Tus tratados y apuntes",
        uploadPdfBook: "＋ Subir libro PDF",
        uploadTreatisePdf: "Subir libro o tratado PDF",
        summaryShort: "Resumen",
        keyConcepts: "Conceptos clave",
        keyTheoryConcepts: "Conceptos teóricos clave",
        reviewQuestions: "Preguntas de repaso",
        searchMyLibrary: "Buscar en mi biblioteca",
        voiceCommandsCadenza: "Comandos de voz de Cadenza",
        noSavedSources: "Sin fuentes PDF guardadas",
        selectSourcePh: "Seleccionar fuente...",
        deleteSource: "Eliminar fuente",
        preparingVoice: "Preparando voz…",
        preparingVoiceTip: "Preparando voz neuronal… (toca para cancelar)",
        cancelVoiceLoad: "Cancelar carga de voz",
        resumeVoice: "Reanudar voz",
        listeningDots: "Escuchando...",
        stopResponse: "Detener respuesta",
        copyResponse: "Copiar respuesta",
        historyLabel: "Historial",
        deleteConversation: "Eliminar conversación",
        deleteNote: "Eliminar nota",
        generalConversation: "Conversación general",
        pieceQuery: "Consulta de obra",
        pdfSourcesStudy: "Estudio de Fuentes PDF",
        tellSessionPlaceholder: "Cuéntame cómo fue tu sesión o qué meta buscas...",
        muteNeuralVoice: "Silenciar voz neuronal de SebastIAn",
        enableNeuralVoice: "Activar voz neuronal de SebastIAn",
        analyzeMeasureVision: "Analiza este pasaje (Vista visual · Beta)",
        // Visual Tours (ALL 4 tours: Main, Study, PDF Workshop, Share)
        tourGotIt: "Entendido ✓",
        tourWelcomeTitle: "Bienvenido a Cadenza",
        tourWelcomeDesc: "Tu atril digital editorial para estudiar, anotar y tocar en concierto desde computadora, tablet o celular.",
        tourImportTitle: "Importa tus partituras",
        tourImportDescEmpty: "Tu biblioteca está lista para estrenarse: toca (+) para importar tus primeros PDFs, carpetas completas o crear hojas pautadas. Desde el menú de cada obra podrás editar páginas o compartirla.",
        tourImportDescFull: "Toca (+) para sumar nuevos PDFs, importar carpetas completas o crear hojas pautadas. Desde el menú de cada obra también puedes editar el PDF o compartirla.",
        tourModesTitle: "Alterna entre Biblioteca y Atril",
        tourModesDescActive: "Usa esta barra para pasar al instante entre tu Biblioteca y tu partitura abierta en el Atril.",
        tourModesDescEmpty: "Cuando abras tu primera partitura, usa esta barra para alternar al instante entre la Biblioteca y el Atril.",
        tourAppearanceTitle: "Apariencia, papel PDF y perfil",
        tourAppearanceDesc: "Cambia al instante entre modo claro y oscuro, o abre Configuración para elegir entre 4 paletas, tono de papel PDF y tu perfil musical.",
        tourSebDesc: "Consulta armonía, digitación y forma, arma rutinas de práctica y activa la lectura con voz neuronal cuando lo necesites.",
        tourPenDesc: "Toca la pluma para escribir sobre tu partitura con rechazo automático de palma, colocar sellos de digitación o borrar trazos.",
        tourPdfEditTitle: "Editor de páginas PDF (✂)",
        tourPdfEditDesc: "Reordena, rota, elimina, inserta hojas pautadas o extrae piezas sueltas de un libro PDF sin salir de tu atril.",
        tourSharePdfTitle: "Compartir y exportar PDF",
        tourSharePdfDesc: "Exporta o comparte tu partitura limpia o con tus anotaciones estampadas, o envíala directamente a otro @usuario de Cadenza.",
        tourBookmarksTitle: "Marcadores estrella ★",
        tourBookmarksDesc: "Marca páginas clave con una estrella para volver rápido a los pasajes que más estás trabajando.",
        tourUtilsTitle: "Audio, metrónomo y afinador",
        tourUtilsDesc: "Escucha audio de referencia o YouTube, practica con el metrónomo y afina tu instrumento sin salir de la partitura.",
        tourConcertDesc: "Cambia a Modo Concierto cuando quieras lectura 100% limpia y sin distracciones, lista para usar con pedal.",
        tourBatchTitle: "Seleccionar y editar en lote",
        tourBatchDesc: "Activa Seleccionar para rotar, duplicar o borrar varias páginas a la vez, o extraer una pieza aparte en un nuevo PDF. También puedes arrastrar páginas para reordenarlas.",
        tourAddSheetTitle: "Insertar hojas o sumar otro PDF",
        tourAddSheetDesc: "Agrega hojas en blanco, pautadas o escaneadas desde (+ Hoja), o une otro archivo completo con (+ PDF).",
        tourMorePdfDesc: "En Más (⋯) puedes recortar márgenes, dividir páginas dobles (2-up), invertir el orden o revertir los cambios al estado original.",
        tourSaveCopyTitle: "Guardar cambios o copia",
        tourSaveCopyDesc: "Guarda sobre tu partitura actual, crea una copia aparte o exporta el PDF final desde este botón.",
        tourShareAnnTitle: "Incluir tus anotaciones",
        tourShareAnnDesc: "Elige si quieres enviar la partitura limpia o con tus trazos y digitaciones estampados directamente en el PDF.",
        tourShareNativeTitle: "Compartir o guardar PDF",
        tourShareNativeDesc: "Usa Compartir para enviarla por WhatsApp, correo o AirDrop, o Guardar PDF para descargar una copia a tu dispositivo.",
        tourShareUserTitle: "Enviar a otro @usuario",
        tourShareUserDesc: "Manda la partitura directamente a la biblioteca de otro músico en Cadenza usando su @usuario.",
        tourShareLiveTitle: "Anotaciones en vivo",
        tourShareLiveDesc: "Invita a tu maestro, alumno o ensamble a ver o escribir anotaciones sincronizadas en tiempo real sobre la misma partitura.",
        // Workshop & misc tooltips
        undoLastAction: "Deshacer última acción (Ctrl+Z)",
        zoomPreviewTip: "Vista previa ampliada",
        rotate90Tip: "Rotar 90°",
        duplicatePageTip: "Duplicar página",
        deletePageTip: "Eliminar página",
        processingDots: "Procesando…",
        savingDots: "Guardando…",
        createDocumentBtn: "Crear documento",
        openScannerBtn: "Abrir escáner",
        switchToLightTip: "Cambiar a modo claro",
        switchToDarkTip: "Cambiar a modo oscuro",
        // Version label V281
        v246Summary: "PWA V281 · Asistente",
        v246Tag: "Versión activa: V281 (Auditoría QA Paquete 1 — blindaje datos, seguridad, SebastIAn y móvil)",
        v246Banner: "Versión activa: V281 (Auditoría QA Paquete 1 — blindaje datos, seguridad, SebastIAn y móvil)"
      }
    },

    en: {
      common: {
        appTitle: "Cadenza — Music Study & Score Reader",
        accept: "OK",
        apply: "Apply",
        cancel: "Cancel",
        close: "Close",
        confirm: "Confirm",
        copy: "Copy",
        create: "Create",
        delete: "Delete",
        erase: "Clear",
        duplicate: "Duplicate",
        save: "Save",
        saved: "Saved",
        savedCheck: "Saved ✓",
        saveChanges: "Save changes",
        send: "Send",
        skip: "Skip",
        skipX: "Skip ✕",
        notNow: "Not now",
        next: "Next ›",
        nextArrow: "Next →",
        prev: "‹ Previous",
        previous: "Previous",
        back: "Back",
        exit: "Exit",
        join: "Join",
        enter: "Sign in",
        start: "Start",
        finish: "Finish",
        more: "More",
        all: "All",
        allNeutral: "All",
        other: "Other",
        otherCaret: "Other ▾",
        newItem: "New",
        active: "Active",
        off: "Off",
        auto: "Auto",
        automatic: "Automatic",
        original: "Original",
        loading: "Loading...",
        connecting: "Connecting...",
        verifying: "Checking...",
        listening: "Listening...",
        listeningEllipsis: "Listening…",
        searchPlaceholder: "Search...",
        clearSearch: "Clear search",
        select: "Select",
        selectAll: "Select all",
        selectAllOrClear: "Select all or clear selection",
        exitSelection: "Exit selection",
        closeSelection: "Close selection",
        closeNotice: "Dismiss notice",
        closePreview: "Close preview",
        closeSummary: "Close summary",
        undo: "Undo",
        redo: "Redo",
        reset: "Reset",
        discardChangesTitle: "Discard changes?",
        discardAndExit: "Discard & exit",
        keepEditing: "Keep editing",
        revertChanges: "Revert changes",
        upload: "Upload",
        files: "Files",
        local: "Local",
        localOnly: "Local only",
        protected: "Protected",
        unclassified: "Uncategorized",
        none: "Off",
        data: "Data",
        share: "Share"
      },

      settings: {
        title: "Settings",
        appTitle: "Cadenza Settings",
        closeAria: "Close settings",
        categoriesAria: "Settings categories",
        backToCategories: "Back to categories",
        btnTitle: "Settings & palettes",
        languageSection: "Interface language",
        languageAria: "Interface language",
        langEs: "Español",
        langEn: "English",
        appearanceTitle: "Appearance & PDF Paper",
        appearanceSub: "Atelier · White paper",
        modeAndPalette: "Theme mode & palette",
        displayModeAria: "Display mode",
        light: "Light",
        dark: "Dark",
        darkMode: "Dark mode",
        enableDarkMode: "Enable dark mode",
        toggleLightDark: "Switch between light and dark mode",
        toggleLightDarkAria: "Toggle light or dark mode",
        paletteAtelier: "Atelier",
        paletteAtelierTitle: "Atelier & Gold (Default)",
        paletteTerracotta: "Terracotta",
        paletteTerracottaTitle: "Terracotta & Stone",
        paletteNocturne: "Nocturne",
        paletteNocturneTitle: "Nocturne & Silver",
        paletteSage: "Sage",
        paletteSageTitle: "Sage & Matte Paper",
        pdfPaperColor: "PDF viewer paper tone",
        pdfPaperAria: "Paper tone for PDF reading",
        pdfPaperShortAria: "PDF paper tone",
        paperWhite: "White",
        paperWhiteTitle: "Pure white paper",
        paperTexture: "Texture",
        paperTextureTitle: "Urtext cotton paper with natural grain",
        paperOchre: "Ochre",
        paperOchreTitle: "Warm Urtext ochre paper",
        paperMatte: "Matte",
        paperMatteTitle: "Anti-glare matte paper",
        paperDark: "Dark",
        paperDarkTitle: "Inverted night reading without altering annotations",
        pedalTitle: "Bluetooth Pedal",
        pedalSub: "Active · Normal",
        pedalSection: "Bluetooth pedal (page turns)",
        pedalEnable: "Enable Bluetooth pedal",
        pedalTester: "Press your pedal here to verify Cadenza receives the signal.",
        pedalLearnPrev: "Assign Left (←)",
        pedalLearnNext: "Assign Right (→)",
        pedalReset: "Reset automatic keys",
        pedalInvert: "Invert pedals (Left ↔ Right)",
        pedalScrollMode: "Scroll mode (Scroll pedals)",
        pedalNextPiece: "Advance to next piece at end (Setlist)",
        pedalDebounce: "Debounce",
        pedalFast: "Fast (160 ms)",
        pedalNormal: "Normal (280 ms)",
        pedalHigh: "High (450 ms)",
        libraryBackupsTitle: "Library & Backups",
        libraryBackupsSub: "PDFs & local backups",
        storageTitle: "Storage & PDF Library",
        storageShort: "Storage & PDFs",
        storageDesc: "Manage your library storage safely.",
        calculatingSpace: "Calculating storage...",
        managePdfs: "Manage PDFs & storage",
        cleanTemp: "Clean temporary files",
        backupTitle: "Backup & Restore (.cadenza-backup.json)",
        backupDesc: "Includes annotations (IndexedDB), programs, metadata, and passages.",
        exportBackup: "⬇ Export backup",
        importBackup: "⬆ Import backup",
        accountTitle: "Account",
        accountSub: "@handle · Profile",
        cadenzaAccount: "Cadenza Account",
        cadenzaIdentity: "Cadenza Identity",
        syncStudyTitle: "Sync your musical study",
        syncStudyDesc: "Keep your musical profile, avatar photo, palette, and PDF paper tone synced across devices.",
        signInCreate: "Sign in / Create account",
        signIn: "Sign in",
        createAccount: "Create account",
        signOut: "Sign out",
        editHandle: "Edit @handle",
        copyHandle: "Copy your @handle",
        changePhoto: "Change photo",
        removePhoto: "Remove photo",
        addAvatarTitle: "Add avatar photo",
        changeAvatarTitle: "Change avatar photo",
        changePassword: "Change password",
        musicalProfile: "Musical profile",
        musicalProfileDesc: "Personalize collaborations and help SebastIAn tailor fingerings and analysis to your instrument.",
        primaryInstrument: "Primary instrument",
        selectInstrument: "Select instrument...",
        otherInstrument: "Other instrument",
        roleProfile: "Role / Profile",
        institutionLabel: "Institution, conservatory, or ensemble (optional)",
        institutionPlaceholder: "e.g. Juilliard School · Guitar Duo",
        displayNamePlaceholder: "Your display name (e.g. Daniel Olmos)",
        handlePlaceholder: "your.handle (3-24 characters)",
        handleExample: "your.handle",
        emailPlaceholder: "Email address",
        passwordPlaceholder: "Password (min. 6 characters)",
        syncPrivacyTitle: "Sync & privacy",
        syncAppearanceTitle: "Sync appearance in the cloud",
        syncAppearanceDesc: "Keeps your palette, Light/Dark mode, and PDF paper synced across all your devices.",
        receiveScoresTitle: "Receive shared scores",
        receiveScoresDesc: "Allow other musicians to send you PDFs using your @handle.",
        autoSaved: "Saved automatically",
        appAndSebastian: "App & SebastIAn",
        appAndSebastianSub: "PWA V281 · Assistant",
        pwaInstallable: "Installable App (Auto-Updating PWA)",
        pwaActiveVersion: "Active version: V281 (QA Audit Pack 1 — data, security, SebastIAn & mobile hardening)",
        pwaInstallDevice: "Install Cadenza on this device",
        pwaReloadNow: "↻ Reload latest version now",
        interactiveTours: "Interactive walkthroughs",
        visualGuideBtn: "✦ View Cadenza visual guide",
        autoToolGuides: "Automatic tool guides",
        resetToolGuides: "↻ Re-enable PDF Editor & Share guides",
        clearSebastianHistory: "Clear SebastIAn history",
        instClassicalGuitar: "Classical guitar",
        instPiano: "Piano",
        instViolin: "Violin",
        instViola: "Viola",
        instCello: "Cello",
        instDoubleBass: "Double bass",
        instFlute: "Flute",
        instClarinet: "Clarinet",
        instOboe: "Oboe",
        instVoice: "Voice",
        roleConcertist: "Concertist / Soloist",
        roleTeacher: "Teacher / Professor",
        roleStudent: "Student",
        roleChamber: "Chamber music / Ensemble",
        roleConductor: "Conductor"
      },

      library: {
        title: "Library",
        studyAndLibrary: "Library · Study",
        backToLibrary: "Back to Library",
        programs: "Programs",
        program: "Program",
        recent: "Recent",
        favorites: "Favorites",
        pinned: "Pinned",
        searchPlaceholder: "Search by title or composer...",
        searchProgramPlaceholder: "Search program...",
        searchWorkToAddPlaceholder: "Search piece to add...",
        addPdfOrFolder: "Add PDF or folder",
        importPdf: "Import PDF",
        importPdfs: "Import PDFs",
        importFolder: "Import folder",
        uploadPdfBtn: "＋ Upload PDF",
        addWork: "Add piece",
        addWorkToProgram: "Add piece to program",
        addSelectedToProgram: "Add selected to program",
        addToProgramAria: "Add to program",
        createProgramTitle: "Create new program",
        newProgramAria: "New program",
        programNamePlaceholder: "Program name...",
        renameProgram: "Rename program",
        deleteProgram: "Delete program",
        selectProgramAria: "Select program",
        filterSortProgramsAria: "Filter and sort programs",
        organizeLibraryAria: "Organize library",
        sortPdfsAria: "Sort PDFs",
        changeSortTitle: "Change list sort order",
        toggleViewTitle: "Switch Grid / List view",
        switchToListView: "Switch to List view",
        dropPdfsHere: "Drop your PDFs here",
        dropPdfsSub: "They will be validated and imported straight into your Cadenza library",
        importingPdfs: "Importing PDFs...",
        preparingFiles: "Preparing files...",
        folderDetected: "Folder detected",
        folderReady: "Folder ready to import",
        reviewBeforeImport: "Review your scores before importing.",
        groupInProgram: "Group these pieces into a Program named after the folder",
        safariFolderHint1: "On iPad and iPhone, Safari doesn't allow selecting entire folders from the browser. You can open your folder inside",
        safariFolderHint2: "and select all your PDF scores at once.",
        choosePdfsFromFiles: "Choose multiple PDFs from Files",
        duplicateScoreTitle: "Score already exists",
        duplicateScoreDesc: "This file matches a piece already in your library.",
        keepBoth: "Keep both",
        importCopy: "Import copy",
        replaceKeepAnnots: "Replace (keep annotations)",
        applyToBatchDuplicates: "Apply this choice to remaining duplicates in this batch",
        deleteSelected: "Delete selected",
        deleteAnnotsToo: "Also delete annotations and bookmarks for removed pieces",
        sortHeaviest: "Largest first",
        sortNewest: "Newest first",
        sortNameAZ: "Name (A–Z)",
        closeManager: "Close manager",
        selectedOne: "1 selected",
        inLibrary: "In library",
        statusReading: "Sight-reading",
        statusInProgress: "In progress",
        statusMemorizing: "Memorizing",
        statusConcertReady: "Concert-ready",
        scoreMetadata: "Score Metadata",
        metadataTitle: "Score details & metadata",
        editMetadata: "Edit score details",
        closeMetadata: "Close metadata",
        labelTitleUpper: "TITLE",
        labelComposerUpper: "COMPOSER",
        labelInstrumentationUpper: "INSTRUMENTATION",
        labelPeriodUpper: "PERIOD",
        labelStudyStatusUpper: "STUDY STATUS",
        composer: "Composer",
        instrumentation: "Instrumentation",
        period: "Period",
        placeholderTitle: "e.g. Nocturne Op. 9 No. 2",
        placeholderComposer: "e.g. Frédéric Chopin",
        placeholderInstrumentation: "e.g. Solo Guitar, Clarinet Trio...",
        placeholderPeriod: "e.g. Romantic, Baroque...",
        worksCountLabel: "Pieces:",
        workSingular: "piece",
        workLabel: "Piece",
        scoreLabel: "Score",
        newDocument: "New document",
        newDocumentTitle: "New document",
        createDocument: "Create document",
        docTitlePlaceholder: "Title (optional, e.g. Cadenza or Notes)...",
        docTemplateAria: "Document template",
        blankSheet: "Blank sheet",
        staffSheet: "Staff paper",
        grandStaffSheet: "Grand staff paper",
        doubleSystem: "Grand staff",
        eightStaves: "8 staves",
        fiveGrandStaves: "5 piano/harp grand staves",
        orientation: "Orientation",
        portrait: "Portrait",
        landscape: "Landscape",
        pages: "Pages",
        pageCountAria: "Number of pages",
        fourPages: "4 pp.",
        zeroPages: "0 pp.",
        newFile: "New file",
        pdfNamePlaceholder: "PDF name...",
        copyNamePlaceholder: "Copy name...",
        saveAsCopy: "Save as copy",
        saveAsCopyEllipsis: "Save as copy…",
        createCopy: "Create copy",
        createCopyDesc: "Creates a new score in your Library without modifying the original file.",
        openInStudy: "Open in Study",
        newScoreReceived: "New score received"
      },

      study: {
        modeStudy: "Study",
        modeStudyTitle: "Study Mode",
        backToStudy: "Back to Study Mode",
        modeConcert: "Concert",
        modeConcertTitle: "Concert Mode",
        startConcert: "Start Concert",
        appModesAria: "App modes",
        viewerModeAria: "Viewer mode",
        viewerTitle: "Viewer (Study / Concert Mode)",
        scoreViewerAria: "Score Viewer",
        showModeBar: "Show mode bar",
        studyModePenActive: "Study Mode • Pen Active",
        quickReadingAria: "Quick reading shortcuts",
        sidePanel: "Side panel",
        prevWork: "Prev. piece",
        prevWorkTitle: "Previous piece in program",
        prevWorkAria: "Previous piece",
        nextWork: "Next piece",
        nextWorkTitle: "Next piece in program",
        nextWorkAria: "Next piece",
        prevPage: "Previous page",
        nextPage: "Next page",
        pageSelectorAria: "Page selector",
        concertPageSelectorAria: "Concert page selector",
        twoPageView: "2-Page Spread",
        fullPageView: "View: Full page",
        coverAndPairing: "Cover & page pairing",
        coverAndPairingAria: "Configure cover and facing pages",
        favoritePages: "Bookmarked pages",
        markFavoritePage: "Bookmark page",
        activeListening: "Listen",
        activeListeningTitle: "Active Listening: automatic page turns",
        micStatus: "Microphone status",
        studyPassages: "Study passages",
        savePassageTitle: "Save passage on current page with name, measure, and tempo",
        saveBtnPlus: "＋ Save",
        pen: "Pen",
        fountainPenTitle: "Fountain Pen (pressure-sensitive)",
        pencil: "Pencil",
        graphitePencilTitle: "Graphite Pencil (70% opacity)",
        highlighter: "Highlighter",
        floatingHighlighterTitle: "Floating Highlighter",
        highlighterOnly: "Highlighter only",
        eraser: "Eraser",
        smartEraserTitle: "Smart Eraser",
        byStroke: "By stroke",
        precision: "Precision",
        textTool: "Text",
        smartInkTitle: "Text / Smart Ink",
        stamps: "Stamps",
        stampsTitle: "Fingering & expression stamps",
        stampCategoriesAria: "Stamp categories",
        stampCategoriesTitle: "Choose stamp category (drag to reorder)",
        closeStampPalette: "Close stamp palette",
        createCustomStamp: "Create custom stamp",
        stampSizeAria: "Stamp size",
        sizeSmall: "Small",
        sizeSmallTitle: "Small size (13.5 px)",
        sizeMedium: "Medium",
        sizeMediumTitle: "Medium size (18 px)",
        sizeLarge: "Large",
        sizeLargeTitle: "Large size (24 px)",
        thickness: "Width",
        thicknessColon: "Width:",
        thin: "Fine",
        thick: "Bold",
        opacityColon: "Opacity:",
        inkColor: "Ink color",
        inkShortcutTitle: "Ink shortcut (tap to select, tap again for width)",
        fineStrokeTitle: "Fine stroke & opacity controls",
        colorBlack: "Black / Graphite",
        colorBlack24: "Black / Graphite (2.4px)",
        colorPrussian: "Prussian Blue",
        colorPrussian24: "Prussian Blue (2.4px)",
        colorCarmine: "Carmine",
        colorCarmine24: "Carmine (2.4px)",
        colorAmber: "Amber",
        colorAmberHighlighter: "Amber Highlighter",
        colorForest: "Forest Green",
        writingInput: "Writing input",
        autoPalm: "Auto-Palm",
        autoPalmTitle: "Automatically rejects palm when stylus is detected",
        stylusOnly: "Stylus Only",
        stylusOnlyTitle: "Ignores finger touches; allows stylus only",
        finger: "Finger",
        fingerTitle: "Write freely with both stylus and finger",
        penToolsTitle: "Annotation tools (auto-hides after 30s)",
        openPenToolsAria: "Open pen tools",
        undoStrokeTitle: "Undo last stroke",
        redoStrokeTitle: "Redo stroke",
        clearPageAnnotsTitle: "Clear annotations on this page",
        deleteFromCurrent: "Remove from current",
        practiceTimeTitle: "Active practice time in this session",
        studyAudio: "Study audio",
        studyAudioDesc: "Add a reference recording to practice this piece:",
        localFileBtn: "＋ Local file",
        loadLocalAudioTitle: "Load local audio file (MP3, WAV, M4A, OGG)",
        loadLocalAudioAria: "Load local audio file",
        youtubeSpotifyBtn: "＋ YouTube / Spotify",
        linkExternalTitle: "Link external recording (YouTube / Spotify)",
        linkExternalAria: "Link YouTube or Spotify URL",
        pasteLinkPlaceholder: "Paste YouTube or Spotify link...",
        loadLink: "Load link",
        closeExternalLink: "Close external link",
        removeLinkReturnLocal: "Remove link and return to local audio",
        playPauseAria: "Play or pause",
        audioPositionAria: "Audio position",
        audioVolumeAria: "Study audio volume",
        rewind5s: "Rewind 5 seconds",
        forward5s: "Forward 5 seconds",
        abLoopTitle: "Loop section between point A and point B",
        clearAbLoop: "Clear A-B loop",
        tuning: "Pitch",
        pitchShiftLocalOnly: "Semitone pitch shift available for local audio files",
        pitchOrigTitle: "Original pitch (0 st)",
        pitchMinus1: "-1 semitone (415 Hz)",
        pitchMinus2: "-2 semitones",
        pitchPlus1: "+1 semitone",
        pitchPlus2: "+2 semitones",
        volume: "Volume",
        dynamics: "Dynamics",
        tempo: "Tempo"
      },

      pdfEditor: {
        editorBtn: "✎ Editor",
        quickEditorTitle: "Quick PDF Page Editor",
        actionsAria: "PDF composition actions",
        batchActionsAria: "Batch actions on selected pages",
        unsavedNotice: "You have unsaved changes on the workbench.",
        savePdf: "Save PDF",
        moreSaveOptions: "More save options",
        exportPdf: "Export PDF",
        shareExportPdf: "Share / Export PDF",
        sharePdfAria: "Share PDF",
        includeAnnots: "Include annotations",
        includeStampsText: "Include stamps & text",
        addPdfBtn: "+ PDF",
        addSheetBtn: "+ Sheet",
        addPhotoBtn: "+ Photo",
        addFilesAria: "Add files",
        insertCount: "Insert (0)",
        sources: "Sources",
        noSavedSources: "No saved PDF sources",
        deleteSavedSource: "Delete this saved source",
        deleteSavedSourceAria: "Delete saved source",
        rotate: "Rotate",
        rotate90Title: "Rotate 90°",
        rotate90Aria: "Rotate 90 degrees",
        rotateSelectedTitle: "Rotate selected pages 90°",
        duplicateSelectedTitle: "Duplicate selected pages",
        deleteSelectedTitle: "Delete selected pages",
        extract: "Extract",
        extractSelectedTitle: "Extract selected pages into a new PDF",
        split2up: "Split 2-up spread",
        reverseOrder: "Reverse order",
        replaceCurrentPage: "Replace current page",
        replaceThisPage: "Replace this page",
        cropMargins: "Crop margins",
        applyCrop: "Apply crop",
        applyCropToAria: "Apply crop to",
        closeCrop: "Close crop",
        detectMarginsAuto: "Auto-detect margins",
        resetCrop: "Reset crop",
        thisPage: "This page",
        oddPages: "Odd pages",
        wholePdf: "Entire PDF"
      },

      scanner: {
        scan: "Scan",
        scanScore: "Scan score",
        scanDocument: "Scan document",
        closeScanner: "Close scanner",
        captureOrChoose: "Capture or choose photos of your score",
        autoConvertDesc: "Cadenza automatically converts your JPG/PNG photos into a clean editorial PDF.",
        takePhoto: "Take photo",
        captureCamera: "Capture with camera",
        choosePhotos: "Choose photos",
        addGallery: "+ Gallery",
        removePhoto: "Remove this photo",
        removeScannedPage: "Remove scanned page",
        rotateScannedPage: "Rotate scanned page",
        scanFilterAria: "Scan filter",
        filterBW: "B&W Score",
        filterGray: "Grayscale",
        corners: "Corners",
        straightenPerspective: "Straighten perspective (4 corners)",
        cornerTL: "Top-left corner",
        cornerTR: "Top-right corner",
        cornerBL: "Bottom-left corner",
        cornerBR: "Bottom-right corner"
      },

      metronome: {
        title: "Metronome",
        sectionsAria: "Metronome sections",
        startStopTitle: "Start / Stop metronome",
        startStopCapTitle: "Start / Stop Metronome",
        startStopAria: "Start or stop metronome",
        pulse: "Beat",
        rhythm: "Rhythm",
        soundAndStyle: "Sound & style",
        timeSignature: "Meter",
        viewMeasureAria: "View measure",
        moreBeatsAria: "More beats",
        lessBeatsAria: "Fewer beats",
        tap: "Tap",
        tapTitle: "Tap tempo",
        tapRepeatedlyTitle: "Tap repeatedly to set tempo",
        adjustBpm: "Adjust BPM",
        bpmSliderAria: "BPM slider",
        typeBpmAria: "Enter BPM",
        tapToTypeBpm: "Tap to enter BPM directly",
        beatAccentTitle: "Tap a beat to cycle: Accent → Medium → Soft → Silent",
        quarterNoSubdiv: "Quarter note (no subdivision)",
        eighthsSubdiv: "Eighth notes (2 per beat)",
        tripletsSubdiv: "Triplets (3 per beat)",
        tripletsAria: "Triplets",
        sixteenthsSubdiv: "Sixteenth notes (4 per beat)",
        dottedRhythm: "Dotted rhythm",
        complexMetersTitle: "Choose compound, asymmetric, or custom meters",
        fraction: "Fraction",
        progressive: "Progressive",
        progressiveDescTitle: "Automatically increases BPM every few measures",
        progressiveExample: "Progressive · 76 → 108 BPM",
        every: "every",
        goalColon: "Goal:",
        goalBpmAria: "Goal BPM",
        goalUp4Aria: "Increase goal by 4 BPM",
        goalDown4Aria: "Decrease goal by 4 BPM",
        returnInitialBpm: "Return to starting BPM",
        muteBar: "Mute Bar",
        muteBarDescTitle: "Periodically silences measures to train your internal pulse",
        muteBarPlayPrefix: ", play",
        muteBarSlash: "/ Mute",
        countInColon: "Count-in:",
        oneBar: "1 bar",
        twoBars: "2 bars",
        threeBars: "3 bars",
        fourBars: "4 bars",
        eightBars: "8 bars",
        timbre: "Sound",
        selectTimbreAria: "Select sound",
        metronomeTimbreAria: "Metronome sound",
        timbreWood: "Woodblock",
        timbreMechanical: "Mechanical",
        timbreSoft: "Soft",
        timbreElectronic: "Electronic",
        timbreDry: "Dry",
        timbreSilentVisual: "Silent (Visual Only)",
        visualFlashTitle: "Subtle visual flash along the side borders",
        visualPulseLightAria: "Visual beat indicator",
        volumeAria: "Metronome volume",
        switchSimpleView: "Switch to Compact View",
        switchSimpleFullAria: "Toggle compact and full view",
        openFullView: "Open full view",
        tapToOpenFullView: "Tap to open full view",
        activeTrainer: "Active trainer"
      },

      tuner: {
        title: "Tuner",
        openTuner: "Open Tuner",
        chromatic: "Chromatic",
        toggleNotationTitle: "Switch notation (C D E / Do Re Mi)",
        transpositionTitle: "Transposition for C, B♭, E♭, F instruments",
        switchModeInstTitle: "Switch mode or instrument",
        instrumentStringsAria: "Instrument strings",
        tuningForkAria: "Tuning fork",
        soundA4: "Play",
        emitA4Title: "Play reference tone A4",
        noteA: "A",
        down1Hz: "Decrease 1 Hz",
        up1Hz: "Increase 1 Hz",
        toggleHzTitle: "Tap to cycle 440 / 442 / 415 / 432 Hz",
        historicalPresetsAria: "Historical pitch presets",
        pitchStandard440: "Standard pitch (440 Hz)",
        pitchOrchestral442: "Orchestral pitch (442 Hz)",
        pitchBaroque415: "Baroque pitch (415 Hz)",
        pitchVerdi432: "Verdi pitch / 432 Hz",
        sharpTitle: "Sharp — lower tension",
        flatTitle: "Flat — raise tension"
      },

      rooms: {
        liveAnnotations: "Live Annotations",
        signInForLive: "Sign in to share scores and use Live Annotations.",
        inviteBtn: "+ Invite",
        inviteTitle: "Invite another musician or spectator",
        sendToUser: "Send to user",
        invitationTitle: "Live Annotations Invitation",
        guestPermissionAria: "Guest permission",
        spectatorBadge: "👁 Spectator",
        participantsInRoom: "Participants in room",
        viewParticipantsTitle: "View participants and pages",
        followPage: "Follow page",
        followHostTitle: "Follow the host's page",
        yourColor: "Your color",
        partnerColor: "Partner's color",
        partner: "Partner",
        yourAnnotations: "Your annotations",
        sessionEnded: "Session ended",
        chooseAnnotsToKeep: "Choose which annotations from this session to keep on your score:",
        onlyMyAnnots: "Only my annotations",
        onlyPartnerAnnots: "Only partner's annotations"
      },

      sebastian: {
        title: "SebastIAn — Musical Assistant",
        ariaTitle: "SebastIAn Musical Assistant",
        openTitle: "SebastIAn — Open musical assistant",
        closeAria: "Close SebastIAn",
        subtitle: "Musical assistant",
        modesAria: "SebastIAn modes",
        aiStatusTitle: "AI engine status",
        cloudDesc: "Automatically adapts to your instrument and open score. Works locally offline and with cloud AI when signed in.",
        signInForCloud: "Sign in to enable Cloud AI",
        localOffline: "Local mode available offline",
        modeGeneral: "General",
        modeCoach: "Practice",
        modeNotebook: "Sources",
        selectWorkPlaceholder: "Select piece...",
        pageNotesCount: "Notes on this page (0)",
        quickNote: "Quick note",
        saveNote: "Save note",
        studySynthesis: "Study synthesis",
        useRefSynthesis: "Use reference synthesis",
        askPlaceholder: "Ask SebastIAn...",
        dictateTitle: "Voice dictation",
        dictateAria: "Voice dictation",
        talkDirectTitle: "Talk to SebastIAn (Direct voice without opening chat)",
        talkDirectAria: "Talk to SebastIAn",
        historyTitle: "Conversation history",
        newConvTitle: "New conversation (archives current)",
        newConvAria: "New conversation",
        musicalActions: "Musical actions",
        teacherStyle: "Teacher style",
        teacherStyleAria: "SebastIAn teacher style",
        styleConcise: "Concise",
        styleBalanced: "Balanced",
        stylePedagogical: "Pedagogical",
        conciseDesc: "Ultra-short 2–3 line answers designed to read on the music stand.",
        neuralVoice: "Neural voice",
        neuralVoiceAria: "SebastIAn neural voice",
        voiceAria: "SebastIAn voice",
        autoReadNeural: "Auto-read with neural voice",
        readingSpeed: "Reading speed",
        readingSpeedAria: "SebastIAn reading speed",
        voiceAsh: "Ash · Maestro",
        voiceCoral: "Coral · Warm",
        voiceOnyx: "Onyx · Classic",
        voiceSage: "Sage · Serene",
        coachMinDay: "Min/day",
        coachMinDayDefault: "45 min/day",
        coachToday: "Today: 0 / 45 min",
        coachStreak: "Streak: 0 days",
        coachWeek: "Week: 0 min",
        coachGoals: "Goals",
        coachTargetDate: "Target date",
        coachMainGoal: "Main goal",
        coachGoalPlaceholder: "e.g. May recital / Audition",
        coachFocus: "Focus",
        coachReadingPhrasing: "Reading & phrasing",
        coachTechniquePulse: "Technique & pulse",
        coachConcertMemory: "Concert / memory",
        coachBoard: "Board",
        coachContinuation: "Continuation",
        wellnessBanner: "You've practiced 45 min · Take a 2-min active break?",
        stretches: "Stretches",
        dismissBreakAria: "Dismiss break",
        continueStudyingAria: "Continue practicing",
        visionCropTitle: "Crop 2–4 measures (Beta · 3/day)",
        visionCropAria: "Select measures for SebastIAn",
        visionCropPrompt: "Drag a box over 2–4 measures to analyze with SebastIAn",
        visionCropBeta: "(Beta · 3/day)"
      },

      tour: {
        welcome: "Welcome to Cadenza",
        chooseSpace: "Choose which part of Cadenza you want to explore step by step with live visual callouts.",
        visualGuide: "Visual guide",
        libraryGuideTitle: "Library Guide",
        libraryGuideDesc: "Import PDFs and folders, switch between Library and Stand, editorial palettes, and SebastIAn.",
        studyGuideTitle: "Study & Concert Mode Guide",
        studyGuideDesc: "Optical pen, PDF page editor, share menu, ★ bookmarks, metronome, tuner, and Concert Mode.",
        stepIndicator: "Step 1 of 5",
        stepsAria: "Guide steps",
        skipGuideAria: "Skip guide",
        toolGuidesNote1: "The",
        toolGuidesNotePdf: "PDF Editor (✂)",
        toolGuidesNoteAnd: "and",
        toolGuidesNoteShare: "Share Menu",
        toolGuidesNote2: "show their own guide the first time you open them so you can master every option right away."
      },

      pwa: {
        installAria: "Install Cadenza",
        installTitle: "Install Cadenza on your device",
        installSub: "Open it full-screen like a native app, even offline.",
        installBtn: "Install"
      },

      dynamic: {
        savedLocal: "Saved locally ✓",
        savedCloud: "Saved to cloud ✓",
        saving: "Saving...",
        processingPhoto: "Processing photo...",
        photoSavedCloud: "Photo saved to cloud ✓",
        photoSavedLocal: "Photo saved locally ✓",
        photoLoadError: "Error loading photo",
        removingPhoto: "Removing photo...",
        photoDeleted: "Photo removed ✓",
        noHandleYet: "No @handle yet",
        pageAnnotsCleared: "Annotations on this page cleared",
        annotsRestored: "Annotations restored",
        yourPageAnnotsCleared: "Your annotations on this page cleared",
        yourAnnotsRestored: "Your annotations restored",
        eraseOthersDisabled: "Erasing other participants' marks is disabled in this session.",
        spectatorReadOnly: "You are in Spectator Mode (read-only)",
        joinedSpectator: "Joined in Spectator Mode · Following the host's page",
        stampOrderReset: "Stamp order reset",
        undoAction: "Undo",
        copied: "Copied ✓",
        linkCopied: "Link copied ✓",
        handleCopied: "@handle copied ✓",
        emptyLibrary: "Your library is empty",
        noResults: "No results",
        noPrograms: "No programs yet",
        noPassages: "No saved passages",
        noBookmarks: "No bookmarked pages",
        offlineMode: "Offline · Local mode",
        onlineSynced: "Online · Synced",
        hostLabel: "Host",
        guestLabel: "Guest",
        spectatorLabel: "Spectator",
        editorLabel: "Editor",
        allZero: "All (0)",
        handleAt: "@handle",
        conducting: "Conducting",
        conservatory: "Conservatory",
        filePdf: "file.pdf",
        toggleBoard: "Show / hide Board",
        openNow: "Open now",
        openScore: "Open score",
        harmonyAndForm: "Harmony & Form",
        howOthersFindYou: "This is how other musicians can find you on Cadenza.",
        audioMetroTuner: "Audio, metronome & tuner",
        keyConcepts: "Key theoretical concepts",
        generalConversation: "General conversation",
        copyReply: "Copy response",
        createCadenzaAccount: "Create Cadenza account",
        coachInputPlaceholder: "Tell me how your practice went or what goal you're working toward...",
        undoSmartInk: "Undo conversion and keep original ink",
        undoLastAction: "Undo last action (Ctrl+Z)",
        stop: "Stop",
        stopReply: "Stop response",
        stopFollowing: "Stop Following",
        standStyleDict: "Music-stand style dictionary",
        duplicatePage: "Duplicate page",
        editTextManually: "Edit text manually",
        pdfPageEditorTitle: "PDF Page Editor (✂)",
        invalidBackupFile: "This file is not a valid Cadenza backup.",
        deleteConversation: "Delete conversation",
        removeFromProgram: "Remove from program",
        deleteSource: "Delete source",
        deleteNote: "Delete note",
        deleteWork: "Delete piece",
        deleteSelectedWorks: "Delete selected pieces",
        deletePage: "Delete page",
        deletePassage: "Delete passage",
        deleteText: "Delete text",
        sendToAnotherUser: "Send to another @handle",
        pdfSourcesStudy: "PDF Sources Study",
        evaluateSession: "Review session",
        saveHandle: "Save @handle",
        saveChangesOrCopy: "Save changes or copy",
        saveStudyPassage: "Save study passage",
        cadenzaVisualGuide: "Cadenza Visual Guide",
        importCancelled: "Import cancelled",
        importCompleted: "Import completed",
        importFoldersIos: "Import from folders on iPad / iPhone",
        enterValidLink: "Enter a valid YouTube or Spotify link",
        moreOptions: "More options",
        studyAndConcertMode: "Study Mode & Concert Mode",
        darkModeCap: "Dark Mode",
        couldNotImport: "Could not import",
        activeBreakErgonomics: "Active break & ergonomics (2 min)",
        pauseVoice: "Pause voice",
        opticalPenPalmStamps: "Optical pen, palm rejection & stamps",
        cropSplitRevert: "Crop, split & revert",
        sebastianYourAssistant: "SebastIAn, your musical assistant",
        multiSelectFilesApp: "Direct multi-select from the Files app.",
        coachSession: "Coach Session",
        noImportedWorks: "No imported pieces",
        noImportedWorksYet: "You don't have any imported pieces yet.",
        refSynthesis: "Reference synthesis",
        techniqueAndFingering: "Technique & Fingering",
        sebastianInputPlaceholder: "Theory, history, technique, or how to use Cadenza...",
        viewMeasureBeta: "View measure · Beta (3/day)",
        quickPreview: "Quick preview",
        backToPrograms: "Back to programs"
      },
      auditV246: {
        // Cloud / Settings status badges & hints
        connectedSupabase: "Connected · Supabase",
        localOnly: "Local only",
        connectedOpenai: "Connected · OpenAI",
        connectedGemini: "Connected · Gemini",
        connectedCloud: "Connected · Cadenza Cloud",
        offlineLocal: "Offline · Local",
        noNetwork: "Offline",
        aiCloud: "AI · Cloud",
        pending: "Pending",
        localMode: "Local mode",
        availableOffline: "Available offline",
        smartLocalActive: "Smart local mode active on your stand",
        accountRequiredAi: "Account required for AI",
        signInForCloudAi: "Sign in to enable cloud AI and neural voice",
        cloudActive: "Cadenza Cloud active",
        pendingSupabaseKey: "Service preparing",
        addOpenaiSecret: "Local mode available in the meantime",
        readyToAsk: "Ready to assist",
        pedalActivePageTurn: "Active · Page turning",
        disabled: "Disabled",
        active: "Active",
        paused: "Paused",
        automatic: "Automatic",
        signInOrCreateAccount: "Sign in / Create account",
        // SebastIAn teacher style hints
        styleHintConservatory: "Full conservatory rigor, harmonic analysis, detailed technique, and historical references.",
        styleHintPedagogical: "Warm and encouraging tone, step-by-step explanations ideal for guided practice.",
        styleHintConcise: "Ultra-short 2–3 line answers designed to read quickly at the music stand.",
        // Library & Score cards / Submenus
        composerUnclassified: "Composer to be set",
        composerUndefined: "Composer to be set",
        staffTemplate: "Staff template",
        blankSheet: "Blank sheet",
        noAnnotationsInPiece: "No annotations on this piece",
        includeAnnotations: "Include annotations",
        programShort: "Program",
        editPdfShort: "Edit PDF",
        shareShort: "Share",
        preparingPdfAnn: "Preparing PDF with annotations...",
        preparingPdf: "Preparing PDF...",
        couldNotGeneratePdf: "Could not generate the PDF.",
        noImportedPdfsManage: "No imported PDFs to manage.",
        yourStandReady: "Your music stand is ready",
        noFavoritesYet: "No favorites yet",
        noRecentPieces: "No recent pieces",
        emptySearchHint: "Try another title, composer, or clear the search to see your full repertoire.",
        emptyFavHint: "Tap the heart on any score to keep it right at hand here.",
        emptyRecentHint: "Scores you open for practice will automatically appear here.",
        // Folder import modal
        reviewFolderSummary: "Review the summary before importing into your library.",
        readingFolderPdfs: "Reading PDF files in this folder...",
        scanningDots: "Scanning...",
        preparingScoresList: "Preparing score list...",
        readingDots: "Reading...",
        validatingFile: "Validating file...",
        noChangesLibrary: "No changes to your library.",
        emptyFileZero: "Empty file (0 bytes)",
        notValidPdf: "Not a valid PDF file",
        passwordProtected: "Password-protected",
        corruptPdf: "Corrupted or unreadable PDF",
        // Tuner & Instruments
        chromatic: "Chromatic",
        guitar: "Guitar",
        violin: "Violin",
        viola: "Viola",
        cello: "Cello",
        bass: "Bass",
        activatingMic: "Activating microphone…",
        noMicUseFork: "No microphone · Use tuning fork",
        allowMicOrFork: "Allow microphone or use tuning fork",
        micUnavailableFork: "Microphone unavailable · Use tuning fork",
        notationLatinTip: "Latin notation (Do Re Mi) — tap to switch to C D E",
        notationAngloTip: "English notation (C D E) — tap to switch to Do Re Mi",
        // Stamps & Study modes
        stampRecent: "Recent",
        stampAccidentals: "Accidentals & Octaves",
        stampDynamics: "Dynamics",
        stampAgogic: "Agogics & Tempo",
        stampNavigation: "Navigation & Rehearsal",
        stampArticulation: "Articulation",
        stampExpression: "Expression",
        stampStrings: "Strings",
        stampPiano: "Piano",
        stampWinds: "Winds & Voice",
        newCustomStamp: "New custom stamp",
        newCustomStampMsg: "Enter a brief symbol or marking (e.g., V.S., breathe, sul tasto):",
        addStamp: "Add stamp",
        dragToReorder: "Drag to reorder",
        removeCustomStamp: "Remove custom stamp",
        concertTapCenter: "Concert Mode • Tap center to hide controls",
        stylusAndFingerActive: "Stylus and finger active for writing",
        editTextManually: "Edit text manually",
        undoConvertKeepInk: "Undo conversion and keep original ink",
        deleteText: "Delete text",
        changePageView: "Change page view",
        // Audio / Metronome / Follow / Programs
        stopActiveListen: "Stop Active Listening",
        startActiveListen: "Enable Active Listening",
        followingScore: "Following",
        waitingFirstNote: "Waiting for 1st note...",
        listeningEntry: "Listening for entry...",
        stopFollowing: "Stop Following",
        openFullView: "Open Full View",
        switchSimpleView: "Switch to Simple View",
        playBtn: "▶ Play",
        stopBtn: "Stop",
        noMatchesLibrary: "No matches in your library",
        noPrograms: "No programs",
        openScore: "Open score",
        pieceOptions: "Piece options",
        pinProgram: "Pin program",
        unpinProgram: "Unpin program",
        quickNote: "Quick note",
        renderingFirstPage: "Rendering first page...",
        savePassageHint: "Save a difficult passage to practice its BPM progression.",
        deletePassage: "Delete passage",
        removeFromProgram: "Remove from program",
        renameProgram: "Rename program",
        renameProgramMsg: "Enter the new name for this program:",
        programNamePh: "Program name",
        // Pedal & Backups & PWA
        stepPedalHint: "Press your pedal here to verify that Cadenza receives the signal.",
        backupExportedOk: "✓ Backup exported successfully.",
        backupExportErr: "Error generating the backup file.",
        backupInvalidFile: "This file is not a valid Cadenza backup.",
        backupReadErr: "Error reading the backup file.",
        pwaInstallSub: "Open it full-screen like a native app, even offline.",
        // Auth & Live rooms
        createCadenzaAccount: "Create Cadenza account",
        yourHandle: "Your @handle",
        signInTitle: "Sign in",
        signupSub: "Choose your @handle to share scores and annotate live.",
        usernameSub: "This is how other musicians can find you on Cadenza.",
        signinSub: "Sign in to send scores and use Live Annotations.",
        createAccountBtn: "Create account",
        saveHandleBtn: "Save @handle",
        sendingDots: "Sending...",
        emailSentCheck: "Email sent ✓",
        sendError: "Error sending",
        changePassword: "Change password",
        yourColor: "Your color",
        followingCheck: "✓ Following",
        followPage: "Follow page",
        openNow: "Open now",
        aMusician: "A musician",
        // SebastIAn Chat UI (Welcome, Tabs, Popovers, Tools)
        whatStudyToday: "What shall we practice today?",
        conservatoryAssistant: "Your conservatory musical assistant.",
        harmonyVoiceLeading: "Harmony & voice leading",
        studyPrinciples: "Practice principles",
        howToUseApp: "How to use the App",
        harmonyAndTheory: "Harmony & Theory",
        techniqueAndStudy: "Technique & Practice",
        pieceTag: "Piece",
        sourcesTag: "Sources",
        viewMeasureShort: "View measure · Beta",
        studyCoachTitle: "Practice Coach",
        studyCoachSub: "Routines, goals, and tracking with your Cadenza repertoire.",
        studyCoachLabel: "Routines, goals, and practice tracking",
        weeklyPlan: "Weekly plan",
        todayRoutine: "Today's routine",
        evaluateSession: "Evaluate session",
        toggleTracker: "Show / hide Tracker",
        notebookProTitle: "Sources",
        notebookProLabel: "Sources · Your treatises & notes",
        uploadPdfBook: "＋ Upload PDF book",
        uploadTreatisePdf: "Upload PDF book or treatise",
        summaryShort: "Summary",
        keyConcepts: "Key concepts",
        keyTheoryConcepts: "Key theoretical concepts",
        reviewQuestions: "Review questions",
        searchMyLibrary: "Search my library",
        voiceCommandsCadenza: "Cadenza voice commands",
        noSavedSources: "No saved PDF sources",
        selectSourcePh: "Select source...",
        deleteSource: "Delete source",
        preparingVoice: "Preparing voice…",
        preparingVoiceTip: "Preparing neural voice… (tap to cancel)",
        cancelVoiceLoad: "Cancel voice loading",
        resumeVoice: "Resume voice",
        listeningDots: "Listening...",
        stopResponse: "Stop response",
        copyResponse: "Copy response",
        historyLabel: "History",
        deleteConversation: "Delete conversation",
        deleteNote: "Delete note",
        generalConversation: "General conversation",
        pieceQuery: "Piece inquiry",
        pdfSourcesStudy: "PDF Sources Study",
        tellSessionPlaceholder: "Tell me how your session went or what goal you're working toward...",
        muteNeuralVoice: "Mute SebastIAn's neural voice",
        enableNeuralVoice: "Enable SebastIAn's neural voice",
        analyzeMeasureVision: "Analyze this passage (Visual View · Beta)",
        // Visual Tours (ALL 4 tours: Main, Study, PDF Workshop, Share)
        tourGotIt: "Got it ✓",
        tourWelcomeTitle: "Welcome to Cadenza",
        tourWelcomeDesc: "Your editorial digital music stand to practice, annotate, and perform in concert from desktop, tablet, or phone.",
        tourImportTitle: "Import your scores",
        tourImportDescEmpty: "Your library is ready to debut: tap (+) to import your first PDFs, entire folders, or create staff paper. From each piece's menu you can edit pages or share it.",
        tourImportDescFull: "Tap (+) to add new PDFs, import entire folders, or create staff paper. From each piece's menu you can also edit the PDF or share it.",
        tourModesTitle: "Switch between Library & Stand",
        tourModesDescActive: "Use this bar to jump instantly between your Library and your open score on the Music Stand.",
        tourModesDescEmpty: "Once you open your first score, use this bar to jump instantly between your Library and the Music Stand.",
        tourAppearanceTitle: "Appearance, PDF paper & profile",
        tourAppearanceDesc: "Switch instantly between light and dark mode, or open Settings to choose from 4 palettes, PDF paper tone, and your musical profile.",
        tourSebDesc: "Ask about harmony, fingering, and form, build practice routines, and enable neural voice readout whenever you need.",
        tourPenDesc: "Tap the pen to write directly on your score with automatic palm rejection, place fingering stamps, or erase strokes.",
        tourPdfEditTitle: "PDF Page Editor (✂)",
        tourPdfEditDesc: "Reorder, rotate, delete, insert staff pages, or extract individual pieces from a PDF book without leaving your stand.",
        tourSharePdfTitle: "Share & export PDF",
        tourSharePdfDesc: "Export or share your clean score or with your annotations stamped in, or send it directly to another Cadenza @user.",
        tourBookmarksTitle: "Star bookmarks ★",
        tourBookmarksDesc: "Star key pages to jump right back to the passages you're working on most.",
        tourUtilsTitle: "Audio, metronome & tuner",
        tourUtilsDesc: "Listen to reference audio or YouTube, practice with the metronome, and tune your instrument without leaving the score.",
        tourConcertDesc: "Switch to Concert Mode whenever you want 100% clean, distraction-free reading, ready for page-turn pedals.",
        tourBatchTitle: "Batch select & edit",
        tourBatchDesc: "Enable Select to rotate, duplicate, or delete multiple pages at once, or extract a piece into a new PDF. You can also drag pages to reorder them.",
        tourAddSheetTitle: "Insert pages or merge another PDF",
        tourAddSheetDesc: "Add blank, staff, or scanned pages from (+ Page), or merge another full file with (+ PDF).",
        tourMorePdfDesc: "Under More (⋯) you can crop margins, split double pages (2-up), reverse page order, or revert changes to the original.",
        tourSaveCopyTitle: "Save changes or a copy",
        tourSaveCopyDesc: "Save over your current score, create a separate copy, or export the final PDF from this button.",
        tourShareAnnTitle: "Include your annotations",
        tourShareAnnDesc: "Choose whether to send a clean score or include your markings and fingerings stamped directly into the PDF.",
        tourShareNativeTitle: "Share or save PDF",
        tourShareNativeDesc: "Use Share to send via WhatsApp, email, or AirDrop, or Save PDF to download a copy to your device.",
        tourShareUserTitle: "Send to another @user",
        tourShareUserDesc: "Send the score directly to another musician's Cadenza library using their @handle.",
        tourShareLiveTitle: "Live Annotations",
        tourShareLiveDesc: "Invite your teacher, student, or ensemble to view or write real-time synced annotations on the same score.",
        // Workshop & misc tooltips
        undoLastAction: "Undo last action (Ctrl+Z)",
        zoomPreviewTip: "Enlarged preview",
        rotate90Tip: "Rotate 90°",
        duplicatePageTip: "Duplicate page",
        deletePageTip: "Delete page",
        processingDots: "Processing…",
        savingDots: "Saving…",
        createDocumentBtn: "Create document",
        openScannerBtn: "Open scanner",
        switchToLightTip: "Switch to light mode",
        switchToDarkTip: "Switch to dark mode",
        // Version label V281
        v246Summary: "PWA V281 · Assistant",
        v246Tag: "Active version: V281 (QA Audit Pack 1 — data, security, SebastIAn & mobile hardening)",
        v246Banner: "Active version: V281 (QA Audit Pack 1 — data, security, SebastIAn & mobile hardening)"
      }
    }
  };

  // Flatten nested dictionaries into dot-notation maps: { "section.key": "text" }
  const FLAT = {};
  const ES_TEXT_TO_KEY = Object.create(null);

  function flattenDict(obj, prefix, target) {
    for (const k in obj) {
      if (!Object.prototype.hasOwnProperty.call(obj, k)) continue;
      const val = obj[k];
      const fullKey = prefix ? prefix + "." + k : k;
      if (val && typeof val === "object") {
        flattenDict(val, fullKey, target);
      } else {
        target[fullKey] = String(val);
      }
    }
  }

  for (const lang of SUPPORTED_LANGS) {
    FLAT[lang] = Object.create(null);
    flattenDict(DICTIONARIES[lang], "", FLAT[lang]);
  }

  // Build reverse index from Spanish source strings -> semantic key
  for (const key in FLAT.es) {
    const esNorm = FLAT.es[key].replace(/\s+/g, " ").trim();
    if (esNorm && !ES_TEXT_TO_KEY[esNorm]) {
      ES_TEXT_TO_KEY[esNorm] = key;
    }
  }

  function normalizeLang(raw) {
    if (!raw || typeof raw !== "string") return null;
    const short = raw.trim().toLowerCase().slice(0, 2);
    return SUPPORTED_LANGS.includes(short) ? short : null;
  }

  function detectInitialLang() {
    try {
      const saved = normalizeLang(global.localStorage && global.localStorage.getItem(STORAGE_KEY));
      if (saved) return saved;
    } catch (_) {}
    try {
      const navLangs = (navigator.languages && navigator.languages.length)
        ? navigator.languages
        : [navigator.language || navigator.userLanguage || DEFAULT_LANG];
      for (const candidate of navLangs) {
        const norm = normalizeLang(candidate);
        if (norm) return norm;
      }
    } catch (_) {}
    return DEFAULT_LANG;
  }

  let currentLang = detectInitialLang();
  const textNodeKeyMap = new WeakMap();
  const dynamicOriginalEsMap = new WeakMap();
  const EN_INSTRUMENT_MAP = {
    "Cromático": "Chromatic",
    "Guitarra": "Guitar",
    "Guitarra clásica": "Classical guitar",
    "Violín": "Violin",
    "Viola": "Viola",
    "Chelo": "Cello",
    "Violonchelo": "Cello",
    "Bajo": "Bass",
    "Contrabajo": "Double bass",
    "Piano": "Piano",
    "Flauta": "Flute",
    "Clarinete": "Clarinet",
    "Oboe": "Oboe",
    "Fagot": "Bassoon",
    "Trompeta": "Trumpet",
    "Trompa / Corno": "French horn",
    "Trombón": "Trombone",
    "Arpa": "Harp",
    "Canto / Voz": "Voice / Singing",
    "Dirección": "Conducting"
  };
  const EN_STYLE_MAP = {
    "Conservatorio": "Conservatory",
    "Pedagógico": "Pedagogical",
    "Conciso": "Concise"
  };
  const EN_ORDINAL_MAP = { "1": "1st", "2": "2nd", "3": "3rd", "4": "4th", "5": "5th", "6": "6th" };

  function interpolate(str, vars) {
    if (!vars || typeof vars !== "object") return str;
    return str.replace(/\{(\w+)\}/g, function (match, name) {
      return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match;
    });
  }

  const EN_DYNAMIC_PATTERNS = [
    [/^Pág\.\s*(\d+)\s*\/\s*(\d+)$/, "Page $1 / $2"],
    [/^Página\s+(\d+)\s*\/\s*(\d+)$/, "Page $1 / $2"],
    [/^Pág\.?\s*(\d+)$/, "Page $1"],
    [/^Pág\.\s*(\d+)\/(\d+)(.*)$/, function (_, p, tot, rest) { return "Page " + p + "/" + tot + rest.replace(/\bpas\./g, "pass."); }],
    [/^(Modo Estudio|Editor PDF|Compartir)\s*·\s*Paso\s+(\d+)\s+de\s+(\d+)$/i, function (_, prefix, cur, tot) {
      const pLow = prefix.toLowerCase();
      const enPrefix = pLow === "modo estudio" ? "Study Mode" : (pLow === "editor pdf" ? "PDF Editor" : "Share");
      return enPrefix + " · Step " + cur + " of " + tot;
    }],
    [/^Paso\s+(\d+)\s+de\s+(\d+)$/i, "Step $1 of $2"],
    [/^Ir al paso\s+(\d+):\s*(.+)$/, function (_, n, title) { return "Go to step " + n + ": " + translateDynamicText(title); }],
    // Storage & Quota summaries
    [/^(.+?)\s+en\s+(\d+)\s+PDFs?\s*·\s*(.+?)\s+libres\s*\((\d+)%\s*usado\)$/, function (_, used, cnt, free, pct) {
      return used + " in " + cnt + (cnt === "1" ? " PDF" : " PDFs") + " · " + free + " free (" + pct + "% used)";
    }],
    [/^(.+?)\s+en\s+(\d+)\s+PDFs?$/, function (_, used, cnt) {
      return used + " in " + cnt + (cnt === "1" ? " PDF" : " PDFs");
    }],
    [/^(\d+)\/(\d+)\s+consultas\s*·\s*(\d+)\/(\d+)\s+compases\s+hoy$/, "$1/$2 queries · $3/$4 measures today"],
    [/^(\d+)\/(\d+)\s+consultas\s+hoy$/, "$1/$2 queries today"],
    // Tuner dynamic status & strings
    [/^Escuchando\s*·\s*La\s+(\d+)\s*Hz$/, "Listening · A $1 Hz"],
    [/^La\s*=\s*(\d+(?:\.\d+)?)\s*Hz$/, "A = $1 Hz"],
    [/^([1-6])ª$/, function (_, n) { return EN_ORDINAL_MAP[n] || (n + "th"); }],
    [/^Modo:\s*(.+?)\s*\(toca para cambiar\)$/, function (_, inst) { return "Mode: " + (EN_INSTRUMENT_MAP[inst] || inst) + " (tap to switch)"; }],
    [/^Escuchar cuerda\s+([1-6])ª\s*\(([^)]+)\)$/, function (_, n, note) { return "Play " + (EN_ORDINAL_MAP[n] || n) + " string (" + note + ")"; }],
    [/^Transposición:\s*(.+?)\s*\(toca para cambiar\s+(.+)\)$/, "Transposition: $1 (tap to switch $2)"],
    // Folder import modal
    [/^(\d+)\s+partituras?$/, function (_, n) { return n + (n === "1" ? " score" : " scores"); }],
    [/^(\d+)\s+subcarpetas?$/, function (_, n) { return n + (n === "1" ? " subfolder" : " subfolders"); }],
    [/^(\d+)\s+ya en biblioteca$/, "$1 already in library"],
    [/^Agrupar en el Programa "(.+)"$/, 'Group into Program "$1"'],
    [/^Importar\s+(\d+)\s+PDFs?$/, function (_, n) { return "Import " + n + (n === "1" ? " PDF" : " PDFs"); }],
    [/^Mostrando los primeros\s+(\d+)\s+PDFs encontrados en esta carpeta\.$/, "Showing the first $1 PDFs found in this folder."],
    // SebastIAn chat headers, banners & tools
    [/^Teoría, historia, técnica y guía de Cadenza(?:\s*·\s*(.+))?$/, function (_, inst) {
      if (!inst) return "Theory, history, technique & Cadenza guide";
      return "Theory, history, technique & Cadenza guide · " + (EN_INSTRUMENT_MAP[inst] || inst);
    }],
    [/^Adaptado a\s*$/, "Tailored to "],
    [/^Estilo:\s*(.+?)\s*\(cambiar\)$/, function (_, st) { return "Style: " + (EN_STYLE_MAP[st] || st) + " (switch)"; }],
    [/^Todas mis fuentes\s*\((\d+)(?:\s*PDFs)?\)$/, function (_, n) { return "All my sources (" + n + ")"; }],
    [/^Analizando "(.+)"\.\.\.$/, 'Analyzing "$1"...'],
    [/^Guarda hasta\s+(\d+)\s+tratados o apuntes PDF en tu cuenta y consúltalos sincronizados en todos tus dispositivos\.$/, "Save up to $1 PDF treatises or notes to your account and consult them synced across all your devices."],
    [/^Obra:\s*(.+)$/, "Piece: $1"],
    [/^Anfitrión\s*·\s*Pág\.\s*(\d+)$/, "Host · Page $1"],
    [/^👁\s*Espectador\s*·\s*Pág\.\s*(\d+)$/, "👁 Viewer · Page $1"],
    [/^✎\s*Editor\s*·\s*Pág\.\s*(\d+)$/, "✎ Editor · Page $1"],
    [/^👁\s*Espectador\s*·\s*(\d+)\s*en sala$/, "👁 Viewer · $1 in room"],
    [/^👁\s*Espectador\s*·\s*Conectando…$/, "👁 Viewer · Connecting…"],
    [/^(.+?)\s*\(Tú\)$/, "$1 (You)"],
    [/^(.+?)\s+—\s+(.+?)\s*·\s*Pág\.\s*(\d+)$/, "$1 — $2 · Page $3"],
    [/^(.+?)\s*·\s*Pág\.\s*(\d+)$/, "$1 · Page $2"],
    [/^(Atelier|Terracota|Salvia|Nocturno|Pizarra|Marfil)\s*·\s*(Papel blanco|Papel marfil|Papel ocre|Papel sepia|Papel mate|Textura|Modo oscuro)$/, function (_, pal, pap) {
      const pMap = {
        "Papel blanco": "White paper",
        "Papel marfil": "Ivory paper",
        "Papel ocre": "Ochre paper",
        "Papel sepia": "Sepia paper",
        "Papel mate": "Matte paper",
        "Textura": "Textured paper",
        "Modo oscuro": "Dark paper"
      };
      return pal + " · " + (pMap[pap] || pap);
    }],
    [/^↻ Actualizando versión…$/, "↻ Updating version…"],
    [/^Conectado\s*·\s*Nube$/, "Connected · Cloud"],
    [/^Guardando\.\.\.$/, "Saving..."],
    [/^Guardado local ✓$/, "Saved locally ✓"],
    [/^Guardado en tu cuenta ✓$/, "Saved to your account ✓"],
    [/^El compañero finalizó la sesión\.$/, "Your partner ended the session."],
    [/^✎ Con anotaciones$/, "✎ With annotations"],
    [/^(\d+)\s+de\s+(\d+)$/, "$1 of $2"],
    [/^(.+)\s+tiene desactivada la recepción de envíos de partituras\.$/, "$1 currently has incoming score transfers turned off."],
    [/^Tu sesión en la nube expiró y la sala en vivo se cerró\.$/, "Your cloud session expired and the live room closed."],
    [/^(.+)\s+no puede unirse a la sala en este momento\.$/, "$1 cannot join the room right now."],
    [/^(.+)\s+no puede unirse a Anotaciones en vivo en este momento\.$/, "$1 cannot join Live Annotations right now."],
    [/^Dar edición$/, "Grant edit"],
    [/^Solo ver$/, "View only"],
    [/^Invitar a la sala en vivo$/, "Invite to live room"],
    [/^Sumar a la sala$/, "Add to room"],
    [/^Abriendo\.\.\.$/, "Opening..."],
    [/^Sin coincidencias para este filtro$/, "No matches for this filter"],
    [/^No hay partituras que coincidan con el filtro seleccionado\.$/, "No scores match the selected filter."],
    [/^Aún no tienes programas$/, "You have no programs yet"],
    [/^Crea tu primer programa de concierto$/, "Create your first concert program"],
    [/^＋ Crear primer programa$/, "＋ Create first program"],
    // Counts, dates, programs, study footer
    [/^(\d+)\s+obras?$/, function (_, n) { return n + (n === "1" ? " piece" : " pieces"); }],
    [/^(\d+)\s+págs?\.?$/, function (_, n) { return n + (n === "1" ? " p." : " pp."); }],
    [/^(\d+)\s+seleccionadas?$/, "$1 selected"],
    [/^Obras\s*\((\d+)\)\s*·\s*(\d+)\s*págs\.\s*en total$/, "Pieces ($1) · $2 pp. total"],
    [/^Programa:\s*(.+)$/, "Program: $1"],
    [/^Nota:\s*(.+)$/, "Note: $1"],
    [/^Compositor:\s*(.+)$/, "Composer: $1"],
    [/^Dotación:\s*(.+)$/, "Instrumentation: $1"],
    [/^Modo Estudio\s*•\s*Pluma Activa$/, "Study Mode • Pen Active"],
    [/^Modo Estudio\s*•\s*Lápiz Activo$/, "Study Mode • Pencil Active"],
    [/^Modo Estudio\s*•\s*Marcador Activo$/, "Study Mode • Highlighter Active"],
    [/^Modo Estudio\s*•\s*Borrador Activo$/, "Study Mode • Eraser Active"],
    [/^Modo Estudio\s*•\s*Texto(?: \/ Tinta)? Activo$/, "Study Mode • Text Active"],
    [/^Modo Estudio\s*•\s*Sello activo:\s*(.+)$/, "Study Mode • Active stamp: $1"],
    [/^Modo Estudio\s*•\s*Texto convertido:\s*"(.+)"$/, 'Study Mode • Converted text: "$1"'],
    [/^Última vez:\s*(.+)$/, "Last opened: $1"],
    [/^Hoy:\s*(\d+)\s*\/\s*(\d+)\s*min$/, "Today: $1 / $2 min"],
    [/^Racha:\s*(\d+)\s*días?$/, function (_, n) { return "Streak: " + n + (n === "1" ? " day" : " days"); }],
    [/^Semana:\s*(\d+)\s*min$/, "Week: $1 min"],
    [/^(\d+)\s*min\/día(.*)$/, "$1 min/day$2"],
    [/^Notas de esta página\s*\((\d+)\)$/, "Notes on this page ($1)"],
    [/^Insertar\s*\((\d+)\)$/, "Insert ($1)"],
    [/^Todo\s*\((\d+)\)$/, "All ($1)"],
    [/^Ninguno\s*\((\d+)\)$/, "None ($1)"],
    [/^(\d+)\s+comp\.$/, function (_, n) { return n + (n === "1" ? " bar" : " bars"); }],
    [/^Progresivo\s*·\s*(\d+)\s*→\s*(\d+)\s*BPM$/, "Progressive · $1 → $2 BPM"],
    [/^Pre-cuenta\s*·\s*Compás\s+(\d+)$/, "Count-in · Measure $1"],
    [/^Compás Mudo\s*·\s*(\d+)\s*suena\s*\/\s*(\d+)\s*calla$/, "Silent Bar · $1 play / $2 mute"],
    [/^Llevas\s+(\d+)\s+min de estudio\s*·\s*¿Pausa activa de\s+(\d+)\s+min\?$/, "You've practiced $1 min · Take a $2-min active break?"],
    [/^Duplicar página\s+(\d+)$/, "Duplicate page $1"],
    [/^Eliminar página\s+(\d+)$/, "Delete page $1"],
    [/^Rotar página\s+(\d+)$/, "Rotate page $1"],
    [/^Ver página\s+(\d+)\s+en grande$/, "View page $1 full-size"],
    [/^Ir a página\s+(\d+)$/, "Go to page $1"],
    [/^Compás\s+(\d+)$/, "Measure $1"],
    [/^Pág\.\s*(\d+)\s*·\s*♩=(\d+)$/, "Page $1 · ♩=$2"],
    [/^Hoja en blanco — Pág\.\s*(\d+)$/, "Blank sheet — Page $1"],
    [/^Extracto\s*\((\d+)\s+págs?\.?\)$/, function (_, n) { return "Excerpt (" + n + (n === "1" ? " p.)" : " pp.)"); }],
    [/^Archivo PDF de tu dispositivo\s*\((.+)\)$/, "PDF file from your device ($1)"],
    [/^Sin resultados para "(.+)"$/, 'No results for "$1"'],
    [/^¿Eliminar "(.+)" de tu biblioteca\?$/, 'Remove "$1" from your library?'],
    [/^"(.+)" eliminada de tu biblioteca$/, '"$1" removed from your library'],
    [/^Esperando a\s+(.+)…$/, "Waiting for $1…"],
    [/^En vivo\s*·\s*(\d+)\s*músicos?$/, function (_, n) { return "Live · " + n + (n === "1" ? " musician" : " musicians"); }],
    [/^Solo las de\s+(.+)$/, "Only $1's"],
    [/^(.+)\s+te envió «(.+)»$/, '$1 sent you "$2"'],
    [/^(.+)\s+te invita a Anotaciones en vivo$/, "$1 invites you to Live Annotations"],
    [/^Recibido de\s+(.+)$/, "Received from $1"],
    [/^Sesión en vivo con\s+(.+)$/, "Live session with $1"],
    [/^✓\s+(.+)\s+→\s+Avanzar página$/, "✓ $1 → Next page"],
    [/^✓\s+(.+)\s+→\s+Retroceder página$/, "✓ $1 → Previous page"],
    [/^Señal detectada:\s*(.+)\s+\(sin asignar — usa los botones de abajo\)$/, "Signal detected: $1 (unassigned — use the buttons below)"],
    [/^✓ Respaldo "(.+)" restaurado con éxito\.$/, '✓ Backup "$1" restored successfully.'],
    [/^Inicio A:\s*(.+?)\s*\(marca B para repetir\)$/, "Start A: $1 (set B to loop)"],
    [/^y\s+(\d+)\s+avisos más\.\.\.$/, "and $1 more warnings..."]
  ];

  function translateDynamicText(raw) {
    if (raw === null || raw === undefined) return "";
    const str = String(raw);
    if (currentLang === DEFAULT_LANG || !str.trim()) return str;
    const norm = str.replace(/\s+/g, " ").trim();
    const exactKey = ES_TEXT_TO_KEY[norm];
    if (exactKey) return t(exactKey);
    if (currentLang === "en") {
      for (let i = 0; i < EN_DYNAMIC_PATTERNS.length; i++) {
        const pair = EN_DYNAMIC_PATTERNS[i];
        if (pair[0].test(norm)) {
          return norm.replace(pair[0], pair[1]);
        }
      }
    }
    return str;
  }

  let domObserver = null;
  let pendingRoots = new Set();
  let observerRaf = 0;
  let isApplyingI18n = false;

  function flushObservedRoots() {
    observerRaf = 0;
    if (currentLang === DEFAULT_LANG) {
      pendingRoots.clear();
      return;
    }
    const roots = Array.from(pendingRoots);
    pendingRoots.clear();
    for (let i = 0; i < roots.length; i++) {
      const r = roots[i];
      if (r && r.isConnected) applyI18n(r);
    }
  }

  function ensureDomObserver() {
    if (currentLang === DEFAULT_LANG) {
      if (domObserver) {
        domObserver.disconnect();
        domObserver = null;
      }
      pendingRoots.clear();
      return;
    }
    if (domObserver || typeof MutationObserver !== "function" || !document.body) return;
    domObserver = new MutationObserver(function (mutations) {
      if (currentLang === DEFAULT_LANG || isApplyingI18n) return;
      for (let i = 0; i < mutations.length; i++) {
        const m = mutations[i];
        if (m.type === "childList" && m.addedNodes && m.addedNodes.length) {
          for (let j = 0; j < m.addedNodes.length; j++) {
            const n = m.addedNodes[j];
            if (n.nodeType === 1) {
              const tag = n.tagName;
              if (tag === "CANVAS" || tag === "SVG" || tag === "PATH" || tag === "SCRIPT" || tag === "STYLE") continue;
              pendingRoots.add(n);
            } else if (n.nodeType === 3 && n.parentElement) {
              pendingRoots.add(n.parentElement);
            }
          }
        } else if (m.type === "characterData" && m.target && m.target.parentElement) {
          pendingRoots.add(m.target.parentElement);
        } else if (m.type === "attributes" && m.target && m.target.nodeType === 1) {
          pendingRoots.add(m.target);
        }
      }
      if (pendingRoots.size && !observerRaf && typeof requestAnimationFrame === "function") {
        observerRaf = requestAnimationFrame(flushObservedRoots);
      }
    });
    domObserver.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["title", "placeholder", "aria-label"]
    });
  }

  function t(key, vars) {
    const langDict = FLAT[currentLang] || FLAT[DEFAULT_LANG];
    let val = langDict[key];
    if (val === undefined) val = FLAT[DEFAULT_LANG][key];
    if (val === undefined) return key;
    return interpolate(val, vars);
  }

  function getLang() {
    return currentLang;
  }

  function syncLanguageSwitchUI() {
    const sw = document.getElementById("langModeSwitch");
    if (!sw) return;
    sw.setAttribute("data-active-mode", currentLang === "en" ? "dark" : "light");
    const btnEs = document.getElementById("btnLangEs");
    const btnEn = document.getElementById("btnLangEn");
    if (btnEs) {
      btnEs.classList.toggle("active", currentLang === "es");
      btnEs.setAttribute("aria-checked", currentLang === "es" ? "true" : "false");
    }
    if (btnEn) {
      btnEn.classList.toggle("active", currentLang === "en");
      btnEn.setAttribute("aria-checked", currentLang === "en" ? "true" : "false");
    }
  }

  function applyAttr(el, attrName, dataAttr) {
    const raw = el.getAttribute(attrName);
    const origAttr = dataAttr + "-orig";
    let key = el.getAttribute(dataAttr);
    if (key) {
      // If JS overwrote the attribute with a brand-new Spanish string, re-bind
      const currentExpectedEs = FLAT.es[key];
      const currentExpectedEn = FLAT.en && FLAT.en[key];
      const normRaw = raw ? raw.replace(/\s+/g, " ").trim() : "";
      if (normRaw && normRaw !== currentExpectedEs && normRaw !== currentExpectedEn && ES_TEXT_TO_KEY[normRaw]) {
        key = ES_TEXT_TO_KEY[normRaw];
        el.setAttribute(dataAttr, key);
      }
      const translated = t(key);
      if (raw !== translated) el.setAttribute(attrName, translated);
      return;
    }
    if (!raw) return;
    const norm = raw.replace(/\s+/g, " ").trim();
    key = ES_TEXT_TO_KEY[norm];
    if (key) {
      el.setAttribute(dataAttr, key);
      const translated = t(key);
      if (raw !== translated) el.setAttribute(attrName, translated);
      return;
    }
    if (currentLang === DEFAULT_LANG) {
      const orig = el.getAttribute(origAttr);
      if (orig && raw !== orig) el.setAttribute(attrName, orig);
    } else {
      const dyn = translateDynamicText(norm);
      if (dyn !== norm) {
        el.setAttribute(origAttr, norm);
        if (raw !== dyn) el.setAttribute(attrName, dyn);
      }
    }
  }

  function applyI18n(root) {
    const scope = root || document;
    if (!scope || !scope.querySelectorAll) return;
    isApplyingI18n = true;
    try {

    // 1. Explicit data-i18n attributes
    const explicitText = scope.querySelectorAll("[data-i18n]");
    for (let i = 0; i < explicitText.length; i++) {
      const el = explicitText[i];
      const key = el.getAttribute("data-i18n");
      if (key) {
        const translated = t(key);
        if (el.textContent !== translated) el.textContent = translated;
      }
    }

    const explicitHtml = scope.querySelectorAll("[data-i18n-html]");
    for (let i = 0; i < explicitHtml.length; i++) {
      const el = explicitHtml[i];
      const key = el.getAttribute("data-i18n-html");
      if (key) {
        const translated = t(key);
        if (el.innerHTML !== translated) el.innerHTML = translated;
      }
    }

    // 2. Attributes: placeholder, title, aria-label (including scope itself when triggered on a single mutated element)
    const attrNodes = Array.from(
      scope.querySelectorAll(
        "[placeholder], [title], [aria-label], [data-i18n-placeholder], [data-i18n-title], [data-i18n-aria-label]"
      )
    );
    if (
      scope.nodeType === 1 &&
      (scope.hasAttribute("placeholder") ||
        scope.hasAttribute("title") ||
        scope.hasAttribute("aria-label") ||
        scope.hasAttribute("data-i18n-placeholder") ||
        scope.hasAttribute("data-i18n-title") ||
        scope.hasAttribute("data-i18n-aria-label"))
    ) {
      attrNodes.unshift(scope);
    }
    for (let i = 0; i < attrNodes.length; i++) {
      const el = attrNodes[i];
      if (el.hasAttribute("placeholder") || el.hasAttribute("data-i18n-placeholder")) {
        applyAttr(el, "placeholder", "data-i18n-placeholder");
      }
      if (el.hasAttribute("title") || el.hasAttribute("data-i18n-title")) {
        applyAttr(el, "title", "data-i18n-title");
      }
      if (el.hasAttribute("aria-label") || el.hasAttribute("data-i18n-aria-label")) {
        applyAttr(el, "aria-label", "data-i18n-aria-label");
      }
    }

    // 3. Walk text nodes to bind & translate static Spanish strings cleanly without touching SVGs/scripts
    const walkerRoot = scope === document ? document.body : scope;
    if (walkerRoot && typeof document.createTreeWalker === "function") {
      const walker = document.createTreeWalker(walkerRoot, NodeFilter.SHOW_TEXT, null);
      let node;
      while ((node = walker.nextNode())) {
        const parent = node.parentElement;
        if (!parent) continue;
        const tag = parent.tagName;
        if (tag === "SCRIPT" || tag === "STYLE" || tag === "NOSCRIPT") continue;
        if (parent.hasAttribute("data-i18n") || parent.hasAttribute("data-i18n-html")) continue;

        let key = textNodeKeyMap.get(node);
        let translated = null;
        const norm = node.nodeValue.replace(/\s+/g, " ").trim();
        if (key) {
          // If app JS overwrote this text node with a different Spanish string, re-resolve it
          const expEs = FLAT.es[key];
          const expEn = FLAT.en && FLAT.en[key];
          if (norm && norm !== expEs && norm !== expEn) {
            const newKey = (norm === "La" && !parent.closest("#tunerPopover, #tunerLiveChip")) ? null : ES_TEXT_TO_KEY[norm];
            if (newKey) {
              key = newKey;
              textNodeKeyMap.set(node, key);
              translated = t(key);
            } else if (currentLang !== DEFAULT_LANG) {
              const dyn = translateDynamicText(norm);
              if (dyn !== norm) {
                textNodeKeyMap.delete(node);
                dynamicOriginalEsMap.set(node, norm);
                translated = dyn;
              } else {
                textNodeKeyMap.delete(node);
              }
            } else {
              textNodeKeyMap.delete(node);
            }
          } else {
            translated = t(key);
          }
        } else {
          if (norm.length < 2) continue;
          if (currentLang === DEFAULT_LANG && dynamicOriginalEsMap.has(node)) {
            translated = dynamicOriginalEsMap.get(node);
          } else {
            key = (norm === "La" && !parent.closest("#tunerPopover, #tunerLiveChip")) ? null : ES_TEXT_TO_KEY[norm];
            if (key) {
              textNodeKeyMap.set(node, key);
              translated = t(key);
            } else if (currentLang !== DEFAULT_LANG) {
              const dyn = translateDynamicText(norm);
              if (dyn !== norm) {
                dynamicOriginalEsMap.set(node, norm);
                translated = dyn;
              }
            }
          }
        }
        if (translated === null) continue;

        const leadingSpace = /^\s/.test(node.nodeValue) ? " " : "";
        const trailingSpace = /\s$/.test(node.nodeValue) ? " " : "";
        const nextVal = leadingSpace + translated + trailingSpace;
        if (node.nodeValue !== nextVal) {
          node.nodeValue = nextVal;
        }
      }
    }

    if (scope === document) {
      document.documentElement.lang = currentLang;
      document.title = t("common.appTitle");
      syncLanguageSwitchUI();
      ensureDomObserver();
    }
    } finally {
      isApplyingI18n = false;
    }
  }

  function setLang(lang, opts) {
    const next = normalizeLang(lang);
    if (!next) return currentLang;
    const changed = next !== currentLang;
    currentLang = next;
    try {
      if (global.localStorage) global.localStorage.setItem(STORAGE_KEY, currentLang);
    } catch (_) {}

    applyI18n(document);

    if (changed && !(opts && opts.fromCloud)) {
      if (typeof global.syncCadenzaLangToCloud === "function") {
        try { global.syncCadenzaLangToCloud(currentLang); } catch (_) {}
      }
    }

    if (changed && typeof global.dispatchEvent === "function") {
      try {
        global.dispatchEvent(new CustomEvent("cadenza:langchange", { detail: { lang: currentLang } }));
      } catch (_) {}
    }
    return currentLang;
  }

  // Expose API
  const api = {
    STORAGE_KEY,
    SUPPORTED_LANGS,
    DEFAULT_LANG,
    DICTIONARIES,
    t,
    getLang,
    setLang,
    applyI18n,
    translateDynamicText,
    syncLanguageSwitchUI
  };

  global.CadenzaI18n = api;
  global.t = t;
  global.getCadenzaLang = getLang;
  global.setCadenzaLang = setLang;
  global.applyCadenzaI18n = applyI18n;
  global.trCadenza = translateDynamicText;

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      applyI18n(document);
    });
  } else {
    applyI18n(document);
  }
})(window);
