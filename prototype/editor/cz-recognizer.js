/* ==========================================================================
   Cadenza Staff Editor — MOTOR ENTRENABLE DE ESCRITURA ($P Multi-Stroke)
   - 100% local, offline y $0 (sin APIs externas ni dependencias).
   - Catálogo completo de los 139 símbolos 🟢 Nivel 1 en 2 categorías y 18 subcategorías
     (12 Notación musical universal + 6 Indicaciones por instrumento).
   - Algoritmo $P Point-Cloud multi-trazo (invariante a escala, posición y orden de trazos)
     combinado con rasgos de orden, número de trazos y relación de aspecto.
   - Biblioteca de fábrica + personalización por símbolo en IndexedDB (con respaldo localStorage)
     y exportación/importación JSON para incorporar entrenamientos de fábrica.
   ========================================================================== */
const CzRecognizer = (() => {
  const N_POINTS = 32;
  const DB_NAME = "cadenza-ink-trainer-db";
  const STORE = "profiles";
  const LS_KEY = "cadenza_ink_user_templates_v1";

  // Catálogo oficial de los 139 elementos 🟢 Nivel 1 (2 categorías × 18 subcategorías)
  const CATALOG = {
    universal: {
      label: "Notación musical universal",
      subs: [
        {
          id: "u-1", label: "1. Estructura del sistema y pentagramas",
          items: [
            { id: "u_staff", glyph: "𝄚", name: "Pentagrama estándar", hint: "5 líneas y 4 espacios" },
            { id: "u_ledger", glyph: "—", name: "Líneas adicionales", hint: "Extensión sobre/bajo el pentagrama" },
            { id: "u_brace", glyph: "𝄔", name: "Llave (Brace)", hint: "Une dos pentagramas de un instrumento" },
            { id: "u_bracket", glyph: "𝄕", name: "Corchete (Bracket)", hint: "Agrupa familia instrumental" },
            { id: "u_barnum", glyph: "12", name: "Numeración de compases", hint: "Referencia numérica de compás" }
          ]
        },
        {
          id: "u-2", label: "2. Claves y octavación",
          items: [
            { id: "u_clef_g", glyph: "𝄞", name: "Clave de Sol", hint: "Sol4 en 2.ª línea" },
            { id: "u_clef_f", glyph: "𝄢", name: "Clave de Fa", hint: "Fa3 en 4.ª línea" },
            { id: "u_8va", glyph: "8va", name: "Octava alta (8va)", hint: "Suena una octava arriba" },
            { id: "u_loco", glyph: "loco", name: "Loco", hint: "Cancela octavación" }
          ]
        },
        {
          id: "u-3", label: "3. Figuras rítmicas, silencios y agrupaciones",
          items: [
            { id: "note_w", glyph: "𝅝", name: "Redonda", hint: "4 tiempos (en 4/4)", dur: "w" },
            { id: "note_h", glyph: "𝅗𝅥", name: "Blanca", hint: "2 tiempos", dur: "h" },
            { id: "note_q", glyph: "♩", name: "Negra", hint: "1 tiempo", dur: "q" },
            { id: "note_8", glyph: "♪", name: "Corchea", hint: "1/2 tiempo", dur: "8" },
            { id: "note_16", glyph: "𝅘𝅥𝅯", name: "Semicorchea", hint: "1/4 de tiempo", dur: "16" },
            { id: "note_32", glyph: "𝅘𝅥𝅰", name: "Fusa", hint: "1/8 de tiempo", dur: "32" },
            { id: "note_64", glyph: "𝅘𝅥𝅱", name: "Semifusa", hint: "1/16 de tiempo", dur: "64" },
            { id: "rest_w", glyph: "𝄻", name: "Silencio de redonda", hint: "Silencio de compás completo", rest: "w" },
            { id: "rest_h", glyph: "𝄼", name: "Silencio de blanca", hint: "Silencio de 2 tiempos", rest: "h" },
            { id: "rest_q", glyph: "𝄽", name: "Silencio de negra", hint: "Silencio de 1 tiempo", rest: "q" },
            { id: "rest_8", glyph: "𝄾", name: "Silencio de corchea", hint: "Silencio de 1/2 tiempo", rest: "8" },
            { id: "rest_16", glyph: "𝄿", name: "Silencio de semicorchea", hint: "Silencio de 1/4 tiempo", rest: "16" },
            { id: "mod_dot", glyph: "•", name: "Puntillo simple", hint: "Aumenta la mitad del valor" },
            { id: "mod_beam", glyph: "♫", name: "Barras de unión (Beams)", hint: "Agrupa corcheas/semicorcheas" },
            { id: "tup_3", glyph: "3", name: "Tresillo (3:2)", hint: "3 figuras en el tiempo de 2", tuplet: 3 }
          ]
        },
        {
          id: "u-3b", label: "3b. Combinaciones rítmicas (Binarias y Ternarias)",
          items: [
            // Subdivisiones binarias (2/4, 3/4, 4/4)
            { id: "rc_b_2e", glyph: "♫", name: "Binaria: 2 corcheas", hint: "Pulso binario en 2 partes iguales", cell: [{ dur: "8" }, { dur: "8" }] },
            { id: "rc_b_4s", glyph: "♬♬", name: "Binaria: 4 semicorcheas", hint: "Pulso binario en 4 partes iguales", cell: [{ dur: "16" }, { dur: "16" }, { dur: "16" }, { dur: "16" }] },
            { id: "rc_b_e2s", glyph: "♪♬", name: "Binaria: Corchea + 2 semicorcheas", hint: "Galopa directa (1/2 + 1/4 + 1/4)", cell: [{ dur: "8" }, { dur: "16" }, { dur: "16" }] },
            { id: "rc_b_2se", glyph: "♬♪", name: "Binaria: 2 semicorcheas + corchea", hint: "Galopa inversa (1/4 + 1/4 + 1/2)", cell: [{ dur: "16" }, { dur: "16" }, { dur: "8" }] },
            { id: "rc_b_ses", glyph: "𝅘𝅥𝅯♪𝅘𝅥𝅯", name: "Binaria: Semi + corchea + semi", hint: "Síncopa interna de pulso (1/4 + 1/2 + 1/4)", cell: [{ dur: "16" }, { dur: "8" }, { dur: "16" }] },
            { id: "rc_b_des", glyph: "♪.𝅘𝅥𝅯", name: "Binaria: Corchea puntillo + semi", hint: "Saltillo largo-corto (3/4 + 1/4)", cell: [{ dur: "8", dots: 1 }, { dur: "16" }] },
            { id: "rc_b_sde", glyph: "𝅘𝅥𝅯♪.", name: "Binaria: Semi + corchea puntillo", hint: "Ritmo lombardo corto-largo (1/4 + 3/4)", cell: [{ dur: "16" }, { dur: "8", dots: 1 }] },
            { id: "rc_b_re_e", glyph: "𝄾♪", name: "Binaria: Contratiempo de corchea", hint: "Silencio de corchea + corchea", cell: [{ dur: "8", rest: true }, { dur: "8" }] },
            { id: "rc_b_rs_3s", glyph: "𝄿♬𝅘𝅥𝅯", name: "Binaria: Silencio semi + 3 semis", hint: "Entrada en 2.ª semicorchea", cell: [{ dur: "16", rest: true }, { dur: "16" }, { dur: "16" }, { dur: "16" }] },
            { id: "rc_b_8f", glyph: "8×𝅘𝅥𝅰", name: "Binaria: 8 fusas", hint: "Subdivisión binaria en 8 fusas", cell: [{ dur: "32" }, { dur: "32" }, { dur: "32" }, { dur: "32" }, { dur: "32" }, { dur: "32" }, { dur: "32" }, { dur: "32" }] },
            { id: "rc_b_e4f", glyph: "♪4𝅘𝅥𝅰", name: "Binaria: Corchea + 4 fusas", hint: "Mitad corchea + mitad 4 fusas", cell: [{ dur: "8" }, { dur: "32" }, { dur: "32" }, { dur: "32" }, { dur: "32" }] },
            { id: "rc_b_4fe", glyph: "4𝅘𝅥𝅰♪", name: "Binaria: 4 fusas + corchea", hint: "Mitad 4 fusas + mitad corchea", cell: [{ dur: "32" }, { dur: "32" }, { dur: "32" }, { dur: "32" }, { dur: "8" }] },
            { id: "rc_b_tup3", glyph: "♪♪♪³", name: "Tresillo regular de corcheas", hint: "3 corcheas en 1 pulso (3:2)", cell: [{ dur: "8", tuplet: 3 }, { dur: "8", tuplet: 3 }, { dur: "8", tuplet: 3 }] },
            { id: "rc_b_tup_qe", glyph: "♩♪³", name: "Tresillo mixto: Negra + corchea", hint: "2 + 1 dentro de tresillo (3:2)", cell: [{ dur: "q", tuplet: 3 }, { dur: "8", tuplet: 3 }] },
            { id: "rc_b_tup_eq", glyph: "♪♩³", name: "Tresillo mixto: Corchea + negra", hint: "1 + 2 dentro de tresillo (3:2)", cell: [{ dur: "8", tuplet: 3 }, { dur: "q", tuplet: 3 }] },
            // Subdivisiones ternarias (6/8, 9/8, 12/8)
            { id: "rc_t_dq", glyph: "♩.", name: "Ternaria: Negra con puntillo", hint: "Pulso compuesto completo (3 corcheas)", cell: [{ dur: "q", dots: 1 }] },
            { id: "rc_t_3e", glyph: "♪♪♪", name: "Ternaria: 3 corcheas", hint: "División ternaria natural (1+1+1)", cell: [{ dur: "8" }, { dur: "8" }, { dur: "8" }] },
            { id: "rc_t_qe", glyph: "♩♪", name: "Ternaria: Negra + corchea", hint: "Agrupación ternaria 2 + 1", cell: [{ dur: "q" }, { dur: "8", unbeamed: true }] },
            { id: "rc_t_eq", glyph: "♪♩", name: "Ternaria: Corchea + negra", hint: "Agrupación ternaria 1 + 2", cell: [{ dur: "8", unbeamed: true }, { dur: "q" }] },
            { id: "rc_t_sic", glyph: "♪.𝅘𝅥𝅯♪", name: "Ternaria: Siciliana (♪. 𝅘𝅥𝅯 ♪)", hint: "Corchea puntillo + semi + corchea", cell: [{ dur: "8", dots: 1 }, { dur: "16" }, { dur: "8" }] },
            { id: "rc_t_sici", glyph: "♪𝅘𝅥𝅯♪.", name: "Ternaria: Siciliana inv. (♪ 𝅘𝅥𝅯 ♪.)", hint: "Corchea + semi + corchea puntillo", cell: [{ dur: "8" }, { dur: "16" }, { dur: "8", dots: 1 }] },
            { id: "rc_t_sde_e", glyph: "𝅘𝅥𝅯♪.♪", name: "Ternaria: Semi + corchea punt. + corchea", hint: "Lombardo ternario inicial", cell: [{ dur: "16" }, { dur: "8", dots: 1 }, { dur: "8" }] },
            { id: "rc_t_e_des", glyph: "♪♪.𝅘𝅥𝅯", name: "Ternaria: Corchea + corchea punt. + semi", hint: "Puntillo ternario al final", cell: [{ dur: "8" }, { dur: "8", dots: 1 }, { dur: "16" }] },
            { id: "rc_t_6s", glyph: "6×𝅘𝅥𝅯", name: "Ternaria: 6 semicorcheas", hint: "Subdivisión completa del pulso ternario", cell: [{ dur: "16" }, { dur: "16" }, { dur: "16" }, { dur: "16" }, { dur: "16" }, { dur: "16" }] },
            { id: "rc_t_2s2e", glyph: "♬♪♪", name: "Ternaria: 2 semis + 2 corcheas", hint: "Subdivisión en 1.ª corchea (♬ ♪ ♪)", cell: [{ dur: "16" }, { dur: "16" }, { dur: "8" }, { dur: "8" }] },
            { id: "rc_t_e2se", glyph: "♪♬♪", name: "Ternaria: Corchea + 2 semis + corchea", hint: "Subdivisión en 2.ª corchea (♪ ♬ ♪)", cell: [{ dur: "8" }, { dur: "16" }, { dur: "16" }, { dur: "8" }] },
            { id: "rc_t_2e2s", glyph: "♪♪♬", name: "Ternaria: 2 corcheas + 2 semis", hint: "Subdivisión en 3.ª corchea (♪ ♪ ♬)", cell: [{ dur: "8" }, { dur: "8" }, { dur: "16" }, { dur: "16" }] },
            { id: "rc_t_4se", glyph: "♬♬♪", name: "Ternaria: 4 semis + corchea", hint: "Subdivisión en 1.ª y 2.ª corchea", cell: [{ dur: "16" }, { dur: "16" }, { dur: "16" }, { dur: "16" }, { dur: "8" }] },
            { id: "rc_t_e4s", glyph: "♪♬♬", name: "Ternaria: Corchea + 4 semis", hint: "Subdivisión en 2.ª y 3.ª corchea", cell: [{ dur: "8" }, { dur: "16" }, { dur: "16" }, { dur: "16" }, { dur: "16" }] },
            { id: "rc_t_2se2s", glyph: "♬♪♬", name: "Ternaria: 2 semis + corchea + 2 semis", hint: "Subdivisión en extremos (♬ ♪ ♬)", cell: [{ dur: "16" }, { dur: "16" }, { dur: "8" }, { dur: "16" }, { dur: "16" }] },
            { id: "rc_t_dq_dd", glyph: "♩..𝅘𝅥𝅯", name: "Ternaria: Negra doble puntillo + semi", hint: "5/6 + 1/6 del pulso ternario", cell: [{ dur: "q", dots: 2 }, { dur: "16" }] },
            { id: "rc_t_re2e", glyph: "𝄾♪♪", name: "Ternaria: Silencio corchea + 2 corcheas", hint: "Contratiempo ternario inicial", cell: [{ dur: "8", rest: true }, { dur: "8" }, { dur: "8" }] },
            { id: "rc_t_ere", glyph: "♪𝄾♪", name: "Ternaria: Corchea + silencio + corchea", hint: "Hueco central ternario", cell: [{ dur: "8" }, { dur: "8", rest: true }, { dur: "8" }] },
            { id: "rc_t_dup2", glyph: "♪♪²", name: "Ternaria: Dosillo (2 en 3)", hint: "División binaria de pulso ternario (♪. + ♪.)", cell: [{ dur: "8", dots: 1 }, { dur: "8", dots: 1 }] }
          ]
        },
        {
          id: "u-4", label: "4. Compases, métrica y barras",
          items: [
            { id: "ts_44", glyph: "4/4", name: "Compás 4/4", hint: "Cuaternario simple" },
            { id: "ts_34", glyph: "3/4", name: "Compás 3/4", hint: "Ternario simple" },
            { id: "ts_24", glyph: "2/4", name: "Compás 2/4", hint: "Binario simple" },
            { id: "ts_68", glyph: "6/8", name: "Compás 6/8", hint: "Binario compuesto" },
            { id: "ts_c", glyph: "𝄴", name: "Compasillo (C)", hint: "Equivalente a 4/4" },
            { id: "ts_cut", glyph: "𝄵", name: "Alla breve (¢)", hint: "Equivalente a 2/2" },
            { id: "bar_single", glyph: "𝄀", name: "Barra simple", hint: "Divisoria de compás" },
            { id: "bar_double", glyph: "𝄁", name: "Doble barra", hint: "Cambio de sección", barline: "double" },
            { id: "bar_end", glyph: "𝄂", name: "Barra final", hint: "Fin de la obra", barline: "end" },
            { id: "bar_rep_b", glyph: "𝄆", name: "Inicio repetición", hint: "Abre pasaje repetido", barline: "repeat-begin" },
            { id: "bar_rep_e", glyph: "𝄇", name: "Fin repetición", hint: "Cierra pasaje repetido", barline: "repeat-end" }
          ]
        },
        {
          id: "u-5", label: "5. Alturas, alteraciones y armaduras",
          items: [
            { id: "acc_sharp", glyph: "♯", name: "Sostenido", hint: "Sube medio tono", acc: "#" },
            { id: "acc_flat", glyph: "♭", name: "Bemol", hint: "Baja medio tono", acc: "b" },
            { id: "acc_nat", glyph: "♮", name: "Becuadro", hint: "Cancela alteración", acc: "n" },
            { id: "acc_dsharp", glyph: "𝄪", name: "Doble sostenido", hint: "Sube un tono completo", acc: "##" },
            { id: "acc_dflat", glyph: "𝄫", name: "Doble bemol", hint: "Baja un tono completo", acc: "bb" },
            { id: "u_keysig", glyph: "♯/♭", name: "Armadura estándar", hint: "0 a 7 sostenidos o bemoles" }
          ]
        },
        {
          id: "u-6", label: "6. Dinámicas",
          items: [
            { id: "dyn_pp", glyph: "pp", name: "Pianissimo", hint: "Muy suave", dyn: "pp" },
            { id: "dyn_p", glyph: "p", name: "Piano", hint: "Suave", dyn: "p" },
            { id: "dyn_mp", glyph: "mp", name: "Mezzopiano", hint: "Medio suave", dyn: "mp" },
            { id: "dyn_mf", glyph: "mf", name: "Mezzoforte", hint: "Medio fuerte", dyn: "mf" },
            { id: "dyn_f", glyph: "f", name: "Forte", hint: "Fuerte", dyn: "f" },
            { id: "dyn_ff", glyph: "ff", name: "Fortissimo", hint: "Muy fuerte", dyn: "ff" },
            { id: "dyn_fp", glyph: "fp", name: "Forte-piano", hint: "Ataque fuerte y suave súbito", dyn: "fp" },
            { id: "dyn_sfz", glyph: "sfz", name: "Sforzando", hint: "Acento súbito intenso", dyn: "sfz" },
            { id: "dyn_cresc_h", glyph: "＜", name: "Regulador crescendo", hint: "Aumentar intensidad" },
            { id: "dyn_dim_h", glyph: "＞", name: "Regulador diminuendo", hint: "Disminuir intensidad" },
            { id: "dyn_cresc", glyph: "cresc.", name: "Crescendo (texto)", hint: "Aumento gradual" },
            { id: "dyn_dim", glyph: "dim.", name: "Diminuendo (texto)", hint: "Disminución gradual" }
          ]
        },
        {
          id: "u-7", label: "7. Articulaciones, acentos y ataques",
          items: [
            { id: "art_stacc", glyph: "·", name: "Staccato", hint: "Nota corta separada", art: "a." },
            { id: "art_ten", glyph: "—", name: "Tenuto", hint: "Valor completo sostenido", art: "a-" },
            { id: "art_acc", glyph: ">", name: "Acento", hint: "Ataque enfatizado", art: "a>" },
            { id: "art_ferm", glyph: "𝄐", name: "Calderón / Fermata", hint: "Prolongación libre", art: "a@a" },
            { id: "art_breath", glyph: "𝄒", name: "Coma de respiración", hint: "Breve pausa de fraseo" }
          ]
        },
        {
          id: "u-8", label: "8. Ligaduras y líneas continuas",
          items: [
            { id: "line_tie", glyph: "⌒", name: "Ligadura de prolongación (Tie)", hint: "Suma valores de misma altura" },
            { id: "line_slur", glyph: "︵", name: "Ligadura de fraseo (Slur)", hint: "Ejecución legato entre notas" },
            { id: "line_trill", glyph: "tr~~~", name: "Línea de trino", hint: "Extensión de trino" }
          ]
        },
        {
          id: "u-9", label: "9. Ornamentos y adornos",
          items: [
            { id: "orn_tr", glyph: "tr", name: "Trino", hint: "Alternancia rápida con grado superior" },
            { id: "orn_acc", glyph: "♪/", name: "Acciaccatura", hint: "Nota de adorno tachada" }
          ]
        },
        {
          id: "u-10", label: "10. Tempo, agógica y carácter",
          items: [
            { id: "tmp_bpm", glyph: "♩=90", name: "Indicación metronómica", hint: "Pulsos por minuto (BPM)" },
            { id: "tmp_adagio", glyph: "Adagio", name: "Adagio", hint: "Lento y reposado" },
            { id: "tmp_andante", glyph: "Andante", name: "Andante", hint: "Paso tranquilo" },
            { id: "tmp_mod", glyph: "Moderato", name: "Moderato", hint: "Velocidad moderada" },
            { id: "tmp_allto", glyph: "Allegretto", name: "Allegretto", hint: "Ligero y ágil" },
            { id: "tmp_allegro", glyph: "Allegro", name: "Allegro", hint: "Rápido y animado" },
            { id: "tmp_rit", glyph: "rit.", name: "Ritardando", hint: "Retardar gradualmente" },
            { id: "tmp_rall", glyph: "rall.", name: "Rallentando", hint: "Aflojar el pulso" },
            { id: "tmp_accel", glyph: "accel.", name: "Accelerando", hint: "Acelerar gradualmente" },
            { id: "tmp_atempo", glyph: "a tempo", name: "A tempo", hint: "Volver al pulso original" },
            { id: "tmp_espr", glyph: "espress.", name: "Espressivo", hint: "Con expresión cantabile" },
            { id: "tmp_legato", glyph: "legato", name: "Legato", hint: "Ligado sin cortes" }
          ]
        },
        {
          id: "u-11", label: "11. Navegación y repeticiones",
          items: [
            { id: "nav_volta", glyph: "1. / 2.", name: "Casillas 1.ª / 2.ª vuelta", hint: "Finales alternativos" },
            { id: "nav_dc", glyph: "D.C.", name: "Da Capo", hint: "Volver al principio" },
            { id: "nav_ds", glyph: "D.S.", name: "Dal Segno", hint: "Volver al signo" },
            { id: "nav_segno", glyph: "𝄋", name: "Segno", hint: "Marca de retorno" },
            { id: "nav_coda", glyph: "𝄌", name: "Coda", hint: "Salto a sección final" },
            { id: "nav_fine", glyph: "Fine", name: "Fine", hint: "Fin en repetición" }
          ]
        },
        {
          id: "u-12", label: "12. Armonía, polifonía y texto musical",
          items: [
            { id: "harm_v", glyph: "V1–V4", name: "Voces independientes", hint: "Polifonía en un pentagrama" },
            { id: "harm_ch", glyph: "Cmaj7", name: "Cifrado americano", hint: "Acorde moderno" },
            { id: "harm_lyr", glyph: "la—", name: "Texto lírico / melisma", hint: "Sílabas y canto" }
          ]
        }
      ]
    },
    instruments: {
      label: "Indicaciones por instrumento",
      subs: [
        {
          id: "i-1", label: "1. Cuerda pulsada — Guitarra clásica y Arpa",
          items: [
            { id: "ig_lh", glyph: "1 2 3 4", name: "Digitación mano izq.", hint: "Índice a meñique" },
            { id: "ig_rh", glyph: "p i m a", name: "Digitación mano der.", hint: "Pulgar, índice, medio, anular" },
            { id: "ig_str", glyph: "①–⑥", name: "Número de cuerda", hint: "Cuerda en círculo" },
            { id: "ig_bar", glyph: "C V · ½C", name: "Cejilla / Media cejilla", hint: "C / B / ½C" },
            { id: "ig_pos", glyph: "II · V", name: "Posición (romanos)", hint: "Traste de referencia" },
            { id: "ih_fing", glyph: "1 2 3 4", name: "Digitación de arpa", hint: "Pulgar a anular" },
            { id: "ih_ped", glyph: "D♮ C♯", name: "Pedales de arpa (texto)", hint: "Cambio de pedal" },
            { id: "ih_diag", glyph: "┰┸│┰", name: "Diagrama Salzedo", hint: "Posición visual de pedales" },
            { id: "ih_gliss", glyph: "gliss.", name: "Glissando de arpa", hint: "Deslizamiento sobre cuerdas" }
          ]
        },
        {
          id: "i-2", label: "2. Teclado — Piano",
          items: [
            { id: "ip_fing", glyph: "1–5", name: "Digitación pianística", hint: "Pulgar 1 a meñique 5" },
            { id: "ip_sub", glyph: "4–5", name: "Sustitución de dedo", hint: "Cambio silencioso" },
            { id: "ip_ped", glyph: "Ped. *", name: "Pedal sustain (Ped. / *)", hint: "Pisar y soltar resonancia" },
            { id: "ip_brk", glyph: "└─∧─┘", name: "Línea de pedal", hint: "Cambios limpios de pedal" },
            { id: "ip_hand", glyph: "m.d. / m.s.", name: "Mano derecha / izq.", hint: "Distribución de manos" }
          ]
        },
        {
          id: "i-3", label: "3. Cuerdas frotadas — Violín, Viola, Chelo y Contrabajo",
          items: [
            { id: "is_dn", glyph: "Π", name: "Arco abajo", hint: "Tirar (Down-bow)" },
            { id: "is_up", glyph: "V", name: "Arco arriba", hint: "Empujar (Up-bow)" },
            { id: "is_det", glyph: "détaché", name: "Détaché", hint: "Arco separado y pleno" },
            { id: "is_spic", glyph: "spicc.", name: "Spiccato / Saltando", hint: "Rebote controlado" },
            { id: "is_pizz", glyph: "pizz.", name: "Pizzicato / Arco", hint: "Pulsado con dedo" },
            { id: "is_04", glyph: "0 1 2 3 4", name: "Al aire y digitación", hint: "0 = cuerda al aire" },
            { id: "is_sul", glyph: "sul G", name: "Indicación de cuerda", hint: "sul G / sul D / I–IV" },
            { id: "is_sord", glyph: "con sord.", name: "Con / Senza sordina", hint: "Colocar o retirar sordina" },
            { id: "is_harm", glyph: "○", name: "Armónico natural", hint: "Círculo sobre la nota" },
            { id: "is_div", glyph: "div. / unis.", name: "Divisi / Unisono", hint: "División de atriles" }
          ]
        },
        {
          id: "i-4", label: "4. Maderas — Flauta, Oboe, Corno inglés, Clarinete y Fagot",
          items: [
            { id: "iw_br_f", glyph: "𝄒", name: "Respiración (Flauta)", hint: "Toma de aire" },
            { id: "iw_br_o", glyph: "𝄒", name: "Respiración (Oboe)", hint: "Control de caña doble" },
            { id: "iw_ci", glyph: "in F", name: "Corno inglés en Fa", hint: "Transposición 5.ª grave" },
            { id: "iw_cl", glyph: "in B♭/A", name: "Cambio Clarinete", hint: "Si♭ ↔ La" },
            { id: "iw_fg_c", glyph: "𝄢 / 𝄡₄", name: "Clave Fa / Tenor (Fagot)", hint: "Cambio de registro" },
            { id: "iw_br_fg", glyph: "𝄒", name: "Respiración (Fagot)", hint: "Fraseo de aire" }
          ]
        },
        {
          id: "i-5", label: "5. Metales — Corno, Trompeta, Trombón y Tuba",
          items: [
            { id: "ib_stop", glyph: "+", name: "Tapado (Corno)", hint: "Stopped / Bouché" },
            { id: "ib_open", glyph: "o", name: "Abierto (Corno)", hint: "Sonido abierto" },
            { id: "ib_sord_h", glyph: "con sord.", name: "Sordina (Corno)", hint: "Con / Senza sordina" },
            { id: "ib_str", glyph: "straight", name: "Sordina Straight", hint: "Trompeta recta" },
            { id: "ib_cup", glyph: "cup", name: "Sordina Cup", hint: "Trompeta copa" },
            { id: "ib_harm", glyph: "Harmon", name: "Sordina Harmon (+/o)", hint: "Wah-wah" },
            { id: "ib_pos", glyph: "I–VII", name: "Posiciones de vara", hint: "Trombón I a VII" },
            { id: "ib_gliss", glyph: "gliss.", name: "Glissando de vara", hint: "Deslizamiento continuo" },
            { id: "ib_sord_tb", glyph: "con sord.", name: "Sordinas (Trombón)", hint: "Straight / Cup / Plunger" },
            { id: "ib_sord_tu", glyph: "con sord.", name: "Sordina (Tuba)", hint: "Con / Senza sordina" },
            { id: "ib_br_tu", glyph: "𝄒", name: "Respiración (Tuba)", hint: "Toma de aire grave" }
          ]
        },
        {
          id: "i-6", label: "6. Percusión orquestal — Timbales, Bombo y Percusiones",
          items: [
            { id: "ipc_tun", glyph: "G–C–D–F", name: "Afinación timbales", hint: "Notas y muta" },
            { id: "ipc_roll", glyph: "𝅩 / tr", name: "Redoble (Timbales)", hint: "Trémolo / trino" },
            { id: "ipc_mal", glyph: "hard/soft", name: "Tipo de baquetas", hint: "Duras / medias / blandas" },
            { id: "ipc_damp", glyph: "⊕ / secco", name: "Apagado (Timbales)", hint: "Muffle / secco" },
            { id: "ipc_bd_m", glyph: "maza", name: "Maza de bombo", hint: "Blanda / doble / madera" },
            { id: "ipc_bd_r", glyph: "𝅩", name: "Redoble de bombo", hint: "Redoble continuo" },
            { id: "ipc_bd_d", glyph: "⊕", name: "Apagado de bombo", hint: "Con mano o rodilla" },
            { id: "ipc_lv", glyph: "L.V.", name: "Laissez vibrer", hint: "Dejar resonar" },
            { id: "ipc_sn_on", glyph: "snares", name: "Tarola (Bordonera)", hint: "Con / Senza corda" },
            { id: "ipc_flam", glyph: "♪/♩", name: "Flam / Drag (Tarola)", hint: "Apoyatura de redoble" },
            { id: "ipc_cym", glyph: "a 2/susp.", name: "Platillos", hint: "Choque o suspendido" },
            { id: "ipc_cym_d", glyph: "L.V. / ⊕", name: "Platillos L.V. / Secco", hint: "Resonar o apagar" },
            { id: "ipc_tri", glyph: "△", name: "Triángulo", hint: "Abierto, trino o apagado" },
            { id: "ipc_tam", glyph: "pandereta", name: "Pandereta", hint: "Golpe, shake o pulgar" },
            { id: "ipc_xyl", glyph: "xilófono", name: "Xilófono", hint: "Suena 8.ª alta" },
            { id: "ipc_mar", glyph: "marimba", name: "Marimba", hint: "2 o 4 baquetas" },
            { id: "ipc_vib_m", glyph: "vib. mot.", name: "Vibráfono (Motor)", hint: "On / Off / Slow / Fast" },
            { id: "ipc_vib_p", glyph: "Ped.", name: "Vibráfono (Pedal)", hint: "Apagador y L.V." },
            { id: "ipc_glk", glyph: "glock.", name: "Glockenspiel", hint: "Suena 15.ª alta" }
          ]
        }
      ]
    }
  };

  // Mapa plano id → metadatos del símbolo + rol contextual
  const ITEM_BY_ID = {};
  Object.keys(CATALOG).forEach(catKey => {
    CATALOG[catKey].subs.forEach(sub => {
      sub.items.forEach(it => {
        let role = "other";
        if (it.cell) role = "rcell";
        else if (it.dur) role = "note";
        else if (it.rest) role = "rest";
        else if (it.acc) role = "acc";
        else if (it.art || it.id === "art_breath") role = "art";
        else if (it.dyn || sub.id === "u-6") role = "dyn";
        else if (it.barline || it.id === "bar_single") role = "barline";
        else if (it.id === "mod_dot") role = "dot";
        else if (it.tuplet) role = "tuplet";
        else if (sub.id === "u-8") role = "line";
        else if (sub.id === "u-9") role = "orn";
        else if (catKey === "instruments") role = "tech";
        ITEM_BY_ID[it.id] = { ...it, catKey, subId: sub.id, subLabel: sub.label, role };
      });
    });
  });

  // Subconjunto curado «Esenciales 🟢» (símbolos y células rítmicas más frecuentes en escritura libre)
  const ESSENTIAL_UNIVERSAL_IDS = new Set([
    "note_w", "note_h", "note_q", "note_8", "note_16",
    "rest_w", "rest_h", "rest_q", "rest_8", "rest_16", "mod_dot", "tup_3",
    "rc_b_e2s", "rc_b_2se", "rc_b_ses", "rc_b_des", "rc_b_sde",
    "rc_t_3e", "rc_t_qe", "rc_t_eq", "rc_t_sic", "rc_t_6s",
    "bar_double", "bar_end", "bar_rep_b", "bar_rep_e",
    "acc_sharp", "acc_flat", "acc_nat", "acc_dsharp", "acc_dflat",
    "dyn_pp", "dyn_p", "dyn_mf", "dyn_f", "dyn_ff", "dyn_sfz",
    "art_stacc", "art_ten", "art_acc", "art_ferm", "art_breath",
    "line_tie", "line_slur"
  ]);

  function instrumentSubIdFor(inst) {
    if (inst === "guitar") return "i-1";
    if (inst === "piano") return "i-2";
    if (["violin", "viola", "cello", "bass"].includes(inst)) return "i-3";
    if (["flute", "clarinet"].includes(inst)) return "i-4";
    if (["trumpet", "trombone"].includes(inst)) return "i-5";
    return "i-4";
  }

  function essentialInstrumentIds(inst) {
    if (inst === "guitar") return new Set(["ig_lh", "ig_rh", "ig_str", "ig_bar"]);
    if (inst === "piano") return new Set(["ip_fing", "ip_ped", "ip_hand"]);
    if (["violin", "viola", "cello", "bass"].includes(inst)) return new Set(["is_dn", "is_up", "is_pizz", "is_harm"]);
    if (["trumpet", "trombone"].includes(inst)) return new Set(["ib_stop", "ib_open", "ib_sord_h"]);
    return new Set(["iw_br_f"]);
  }

  function isEssential(id, instrument = "piano") {
    return ESSENTIAL_UNIVERSAL_IDS.has(id) || essentialInstrumentIds(instrument).has(id);
  }

  function validateSample(strokes, symbolId) {
    if (!strokes || !strokes.length) return { ok: false, reason: "Dibuja el signo en el lienzo derecho antes de guardar." };
    let totalPts = 0, totalLen = 0;
    strokes.forEach(s => {
      if (!s || !s.length) return;
      totalPts += s.length;
      totalLen += pathLength(s);
    });
    const allowDot = symbolId === "mod_dot" || symbolId === "art_stacc";
    if (allowDot) {
      if (totalPts < 1) return { ok: false, reason: "Trazo vacío." };
      return { ok: true };
    }
    if (totalPts < 3 || totalLen < 8) {
      return { ok: false, reason: "Trazo demasiado corto (parece un toque accidental). Dibújalo con claridad." };
    }
    return { ok: true };
  }

  // ========================================================================
  // Algoritmo $P Point-Cloud Multi-Stroke (Vatavu, Anthony & Wobbrock)
  // ========================================================================
  function pathLength(pts) {
    let d = 0;
    for (let i = 1; i < pts.length; i++) d += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    return d;
  }

  function resampleStrokes(strokes, n = N_POINTS) {
    const clean = strokes.filter(s => s && s.length > 0);
    if (!clean.length) return [];
    let totalLen = 0;
    clean.forEach(s => { totalLen += Math.max(0.01, pathLength(s)); });
    const step = totalLen / Math.max(1, n - 1);
    const out = [];

    clean.forEach((s, sid) => {
      const pts = s.map(p => ({ x: p.x, y: p.y, sid }));
      if (pts.length === 1) { out.push({ x: pts[0].x, y: pts[0].y, sid }); return; }
      out.push({ x: pts[0].x, y: pts[0].y, sid });
      let D = 0;
      for (let i = 1; i < pts.length; i++) {
        const d = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
        if (D + d >= step) {
          const t = (step - D) / (d || 1);
          const q = { x: pts[i - 1].x + t * (pts[i].x - pts[i - 1].x), y: pts[i - 1].y + t * (pts[i].y - pts[i - 1].y), sid };
          out.push(q);
          pts.splice(i, 0, q);
          D = 0;
        } else {
          D += d;
        }
      }
    });
    while (out.length < n) {
      const last = out[out.length - 1];
      out.push({ x: last.x, y: last.y, sid: last.sid });
    }
    return out.slice(0, n);
  }

  function normalizeCloud(strokes) {
    const pts = resampleStrokes(strokes, N_POINTS);
    if (!pts.length) return { pts: [], strokeCount: 0, aspect: 1 };
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    pts.forEach(p => {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    });
    const w = maxX - minX, h = maxY - minY;
    const size = Math.max(w, h, 1);
    const scaled = pts.map(p => ({ x: (p.x - minX) / size, y: (p.y - minY) / size, sid: p.sid }));
    let cx = 0, cy = 0;
    scaled.forEach(p => { cx += p.x; cy += p.y; });
    cx /= scaled.length; cy /= scaled.length;
    const centered = scaled.map(p => ({
      x: Number((p.x - cx).toFixed(4)),
      y: Number((p.y - cy).toFixed(4)),
      sid: p.sid
    }));
    const aspect = Number((Math.max(1, w) / Math.max(1, h)).toFixed(3));
    return { pts: centered, strokeCount: strokes.length, aspect };
  }

  function cloudDistance(pts1, pts2, start) {
    const n = pts1.length;
    const matched = new Array(n).fill(false);
    let sum = 0;
    let i = start;
    do {
      let minD = Infinity, bestJ = -1;
      for (let j = 0; j < n; j++) {
        if (!matched[j]) {
          const d = Math.hypot(pts1[i].x - pts2[j].x, pts1[i].y - pts2[j].y);
          if (d < minD) { minD = d; bestJ = j; }
        }
      }
      if (bestJ >= 0) matched[bestJ] = true;
      const weight = 1 - ((i - start + n) % n) / n;
      sum += weight * minD;
      i = (i + 1) % n;
    } while (i !== start);
    return sum;
  }

  function greedyCloudMatch(pts1, pts2) {
    const n = pts1.length;
    const step = Math.max(1, Math.floor(Math.pow(n, 0.5)));
    let minD = Infinity;
    for (let i = 0; i < n; i += step) {
      const d1 = cloudDistance(pts1, pts2, i);
      const d2 = cloudDistance(pts2, pts1, i);
      if (d1 < minD) minD = d1;
      if (d2 < minD) minD = d2;
    }
    return minD;
  }

  // ========================================================================
  // Plantillas de fábrica + Personalización por símbolo (IndexedDB / localStorage)
  // ========================================================================
  const FACTORY_TEMPLATES = {}; // Se puebla al arrancar con prototipos vectoriales limpios (reemplazables por el usuario)
  let userTemplates = {};       // { [symbolId]: { samples: [ { pts, strokeCount, aspect, raw } ], updatedAt } }
  let initialized = false;

  function poly(pairs) { return pairs.map(([x, y]) => ({ x, y })); }
  function seedFactory(id, variants) {
    FACTORY_TEMPLATES[id] = {
      samples: variants.map(strokes => normalizeCloud(strokes)),
      updatedAt: 0,
      factory: true
    };
  }
  function seedFactoryTemplates() {
    if (Object.keys(FACTORY_TEMPLATES).length) return;
    // Sostenido (#): 2 verticales + 2 horizontales ligeramente inclinadas
    seedFactory("acc_sharp", [
      [poly([[30, 10], [30, 90]]), poly([[65, 10], [65, 90]]), poly([[15, 38], [85, 30]]), poly([[15, 68], [85, 60]])],
      [poly([[35, 12], [28, 88]]), poly([[70, 12], [63, 88]]), poly([[12, 36], [86, 32]]), poly([[12, 66], [86, 62]])],
      [poly([[15, 38], [85, 32]]), poly([[15, 66], [85, 60]]), poly([[32, 10], [32, 90]]), poly([[68, 10], [68, 90]])]
    ]);
    // Bemol (b): tallo vertical + barriga inferior derecha
    seedFactory("acc_flat", [
      [poly([[25, 10], [25, 90], [45, 78], [58, 62], [45, 52], [25, 60]])],
      [poly([[28, 10], [28, 88]]), poly([[28, 58], [52, 52], [62, 64], [48, 78], [28, 88]])],
      [poly([[26, 8], [26, 92], [50, 80], [56, 64], [42, 55], [26, 62]])]
    ]);
    // Becuadro (♮): L izquierda + ┐ derecha
    seedFactory("acc_nat", [
      [poly([[25, 10], [25, 65], [65, 58]]), poly([[25, 38], [65, 32], [65, 90]])],
      [poly([[28, 12], [28, 68], [66, 62]]), poly([[28, 40], [66, 34], [66, 88]])],
      [poly([[24, 10], [24, 66], [64, 60]]), poly([[26, 36], [64, 30], [64, 92]])]
    ]);
    // Doble sostenido (x): aspa pequeña compacta
    seedFactory("acc_dsharp", [
      [poly([[20, 20], [80, 80]]), poly([[80, 20], [20, 80]])],
      [poly([[22, 24], [78, 78]]), poly([[76, 22], [22, 78]])],
      [poly([[18, 22], [82, 82]]), poly([[82, 18], [18, 82]])]
    ]);
    // Doble bemol (bb)
    seedFactory("acc_dflat", [
      [poly([[15, 10], [15, 88], [34, 76], [40, 62], [28, 54], [15, 60]]), poly([[52, 10], [52, 88], [72, 76], [78, 62], [66, 54], [52, 60]])],
      [poly([[18, 12], [18, 86], [36, 74], [38, 60], [18, 58]]), poly([[54, 12], [54, 86], [72, 74], [74, 60], [54, 58]])],
      [poly([[15, 10], [15, 88]]), poly([[15, 58], [38, 62], [15, 86]]), poly([[55, 10], [55, 88]]), poly([[55, 58], [78, 62], [55, 86]])]
    ]);
    // Silencio de negra (zigzag Z + curva C inferior)
    seedFactory("rest_q", [
      [poly([[35, 10], [62, 32], [35, 54], [62, 74], [42, 84], [50, 94]])],
      [poly([[38, 8], [66, 30], [34, 52], [64, 72], [38, 88]])],
      [poly([[32, 12], [60, 34], [36, 56], [58, 76], [40, 90]])]
    ]);
    // Silencio de corchea (7 curvo)
    seedFactory("rest_8", [
      [poly([[28, 26], [42, 34], [64, 24], [44, 88]])],
      [poly([[26, 28], [44, 36], [66, 22], [42, 90]])],
      [poly([[30, 24], [46, 32], [62, 24], [46, 86]])]
    ]);
    // Dinámica p (piano)
    seedFactory("dyn_p", [
      [poly([[32, 92], [44, 24], [66, 26], [70, 48], [46, 58]])],
      [poly([[36, 20], [28, 92]]), poly([[36, 26], [64, 28], [66, 48], [34, 56]])],
      [poly([[34, 90], [42, 22], [68, 28], [64, 50], [40, 56]])]
    ]);
    // Dinámica f (forte)
    seedFactory("dyn_f", [
      [poly([[72, 14], [54, 12], [46, 48], [36, 86], [22, 88]]), poly([[28, 48], [66, 46]])],
      [poly([[70, 16], [52, 14], [44, 50], [34, 88]]), poly([[26, 50], [64, 48]])],
      [poly([[68, 12], [50, 16], [44, 86], [26, 90]]), poly([[30, 46], [66, 44]])]
    ]);
    // Acento (>)
    seedFactory("art_acc", [
      [poly([[15, 25], [85, 50], [15, 75]])],
      [poly([[18, 28], [82, 50], [18, 72]])],
      [poly([[12, 22], [88, 52], [12, 78]])]
    ]);
    // Marcato (^)
    seedFactory("art_marc", [
      [poly([[20, 80], [50, 20], [80, 80]])],
      [poly([[24, 78], [50, 22], [76, 78]])],
      [poly([[18, 82], [50, 18], [82, 82]])]
    ]);
    // Tenuto (-)
    seedFactory("art_ten", [
      [poly([[15, 50], [85, 50]])],
      [poly([[18, 52], [82, 48]])],
      [poly([[12, 48], [88, 52]])]
    ]);
    // Calderón (fermata: arco + punto)
    seedFactory("art_ferm", [
      [poly([[12, 72], [30, 32], [50, 22], [70, 32], [88, 72]]), poly([[48, 66], [52, 68]])],
      [poly([[15, 70], [50, 24], [85, 70]]), poly([[49, 64], [51, 66]])],
      [poly([[10, 74], [32, 30], [68, 30], [90, 74]]), poly([[48, 68], [52, 68]])]
    ]);
    // Tresillo (dígito 3 de dos lóbulos a la derecha)
    seedFactory("tup_3", [
      [poly([[25, 18], [58, 14], [72, 28], [56, 46], [38, 50], [62, 54], [76, 72], [58, 88], [24, 84]])],
      [poly([[28, 20], [62, 16], [70, 32], [44, 50], [72, 68], [58, 86], [26, 82]])],
      [poly([[22, 16], [60, 16], [68, 34], [42, 48], [70, 66], [60, 86], [22, 84]])]
    ]);
  }
  seedFactoryTemplates();

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!window.indexedDB) return reject(new Error("no-idb"));
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function init() {
    if (initialized) return userTemplates;
    initialized = true;
    try {
      const db = await openDb();
      const tx = db.transaction(STORE, "readonly");
      const req = tx.objectStore(STORE).get("user-library");
      const rec = await new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
      if (rec && rec.templates) userTemplates = rec.templates;
    } catch (e) {
      try {
        const raw = localStorage.getItem(LS_KEY);
        if (raw) userTemplates = JSON.parse(raw) || {};
      } catch (_) {}
    }
    return userTemplates;
  }

  async function persist() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify(userTemplates));
    } catch (_) {}
    try {
      const db = await openDb();
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ id: "user-library", templates: userTemplates, updatedAt: Date.now() });
    } catch (_) {}
  }

  function getActiveTemplates() {
    // El entrenamiento del usuario reemplaza símbolo por símbolo a la biblioteca de fábrica
    return { ...FACTORY_TEMPLATES, ...userTemplates };
  }

  function getSymbolStatus(symbolId) {
    const u = userTemplates[symbolId];
    const f = FACTORY_TEMPLATES[symbolId];
    const samples = u ? u.samples : (f ? f.samples : []);
    return {
      count: samples.length,
      registered: samples.length >= 3,
      isCustom: !!u,
      isFactory: !u && !!f
    };
  }

  function countTrained() {
    const active = getActiveTemplates();
    return Object.keys(active).filter(id => active[id] && active[id].samples && active[id].samples.length >= 3).length;
  }

  async function saveSymbolSamples(symbolId, strokeGroups) {
    const samples = strokeGroups.map(strokes => {
      const norm = normalizeCloud(strokes);
      return { ...norm, raw: strokes };
    });
    userTemplates[symbolId] = { samples, updatedAt: Date.now() };
    await persist();
    return getSymbolStatus(symbolId);
  }

  async function resetSymbol(symbolId) {
    delete userTemplates[symbolId];
    await persist();
    return getSymbolStatus(symbolId);
  }

  async function resetAll() {
    userTemplates = {};
    await persist();
    return countTrained();
  }

  function exportLibraryJSON() {
    const active = getActiveTemplates();
    // Exportación limpia lista para incrustar como biblioteca oficial de fábrica
    const cleanTemplates = {};
    Object.keys(active).forEach(id => {
      if (active[id] && Array.isArray(active[id].samples) && active[id].samples.length >= 3) {
        cleanTemplates[id] = {
          samples: active[id].samples.map(s => ({ pts: s.pts, strokeCount: s.strokeCount, aspect: s.aspect })),
          updatedAt: active[id].updatedAt || Date.now()
        };
      }
    });
    const payload = {
      schema: "cadenza-factory-ink-library-v1",
      exportedAt: new Date().toISOString(),
      trainedSymbols: Object.keys(cleanTemplates).length,
      templates: cleanTemplates
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "cadenza_biblioteca_fabrica.json";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1500);
  }

  async function importLibraryJSON(jsonText) {
    const parsed = JSON.parse(jsonText);
    const tpls = parsed && (parsed.templates || parsed);
    if (!tpls || typeof tpls !== "object") throw new Error("Formato inválido");
    Object.keys(tpls).forEach(id => {
      if (tpls[id] && Array.isArray(tpls[id].samples) && tpls[id].samples.length) {
        userTemplates[id] = tpls[id];
      }
    });
    await persist();
    return countTrained();
  }

  // Reconoce un grupo de trazos con filtrado contextual (near-note vs. free-space) y umbral de similitud
  function recognize(strokes, optsOrLimit = 3) {
    const opts = typeof optsOrLimit === "number" ? { limit: optsOrLimit } : (optsOrLimit || {});
    const limit = opts.limit || 3;
    const context = opts.context || "any"; // "near-note" | "free-space" | "any"
    const instrument = opts.instrument || "piano";
    const minConfidence = opts.minConfidence !== undefined ? opts.minConfidence : 0.56;

    const active = getActiveTemplates();
    const activeInstSub = instrumentSubIdFor(instrument);
    const ids = Object.keys(active).filter(id => {
      if (!active[id] || !active[id].samples || active[id].samples.length < 3) return false;
      const meta = ITEM_BY_ID[id];
      if (!meta) return false;
      // Filtrado por instrumento activo: nunca comparar técnicas de instrumentos ajenos
      if (meta.catKey === "instruments" && meta.subId !== activeInstSub && context !== "any") return false;
      if (context === "near-note") {
        return ["acc", "art", "orn", "dot", "dyn", "tech", "tuplet", "other"].includes(meta.role);
      }
      if (context === "free-space") {
        return ["note", "rcell", "rest", "dyn", "barline", "line", "orn", "tech", "tuplet", "other"].includes(meta.role);
      }
      if (context === "rcell-only") {
        return meta.role === "rcell";
      }
      return true;
    });
    if (!ids.length) return [];

    const query = normalizeCloud(strokes);
    if (!query.pts.length) return [];

    const bestPerSymbol = [];
    ids.forEach(id => {
      const dists = [];
      active[id].samples.forEach(sample => {
        if (!sample.pts || sample.pts.length !== query.pts.length) return;
        let d = greedyCloudMatch(query.pts, sample.pts);
        const strokeDiff = Math.abs((sample.strokeCount || 1) - query.strokeCount);
        const aspectRatio = Math.max(sample.aspect || 1, query.aspect) / Math.max(0.1, Math.min(sample.aspect || 1, query.aspect));
        d += strokeDiff * 0.45 + Math.max(0, aspectRatio - 1.6) * 0.35;
        dists.push(d);
      });
      if (dists.length) {
        dists.sort((a, b) => a - b);
        const minD = dists[0];
        const avgD = dists.reduce((s, v) => s + v, 0) / dists.length;
        // Distancia combinada (mínima + promedio de las 3 muestras)
        const blendedD = minD * 0.65 + avgD * 0.35;
        const conf = Number(Math.max(0, Math.min(0.99, Math.exp(-blendedD / 5.4))).toFixed(2));
        if (conf >= minConfidence) {
          const meta = ITEM_BY_ID[id] || { id, name: id, glyph: "?" };
          bestPerSymbol.push({ id, name: meta.name, glyph: meta.glyph, meta, dist: Number(blendedD.toFixed(3)), confidence: conf });
        }
      }
    });

    bestPerSymbol.sort((a, b) => a.dist - b.dist);
    if (opts.minMargin && bestPerSymbol.length >= 2) {
      const top = bestPerSymbol[0], second = bestPerSymbol[1];
      if (top.meta.role !== second.meta.role && (second.dist - top.dist) < opts.minMargin && top.confidence < 0.78) {
        return [];
      }
    }
    return bestPerSymbol.slice(0, limit);
  }

  return {
    CATALOG, ITEM_BY_ID,
    init, getSymbolStatus, countTrained, isEssential, validateSample,
    saveSymbolSamples, resetSymbol, resetAll,
    exportLibraryJSON, importLibraryJSON,
    recognize
  };
})();