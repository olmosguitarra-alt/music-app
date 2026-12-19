# Checklist de Pre-Lanzamiento — Cadenza

Lista de verificación obligatoria antes de abrir Cadenza al público general (500+ usuarios).

## 1. Autenticación y Correos (Supabase Auth)
- [ ] **Conectar SMTP personalizado con Resend** (u otro proveedor equivalente) en **Supabase → Project Settings → Authentication → SMTP Settings** para eliminar el límite de 2 correos/hora del servidor gratuito integrado.
- [ ] **Reactivar "Confirm email"** en **Supabase → Authentication → Providers → Email** una vez que Resend esté configurado y probado.
- [ ] **Verificar URL Configuration** en **Supabase → Authentication → URL Configuration**:
  - **Site URL:** `https://olmosguitarra-alt.github.io/music-app/prototype/index.html` (o dominio propio definitivo).
  - **Redirect URLs:** incluir el dominio de producción (`https://olmosguitarra-alt.github.io/**` y/o dominio propio).
- [ ] Personalizar la plantilla del correo de confirmación en español con la identidad de **Cadenza**.

## 2. Almacenamiento y Limpieza Automática (Supabase Storage)
- [ ] Configurar limpieza periódica automática (pg_cron / Edge Function) de archivos expirados (`expires_at < now()`) en `public.pdf_transfers` y el bucket `cadenza-transfers` por si algún destinatario nunca abre ni omite un envío.
- [ ] Evaluar el paso a **Supabase Pro** cuando haya usuarios activos recurrentes para eliminar la pausa automática por inactividad (7 días) y ampliar cuotas de Realtime/Storage.

## 3. Verificación Final en Dispositivos
- [ ] Probar flujo completo en **iPad / iPhone (Safari + PWA)**, **tablet/teléfono Android (Chrome + PWA)** y **escritorio (Chrome/Edge)**:
  - Registro, confirmación de correo y elección de `@usuario`.
  - Importación de PDFs individuales, múltiples y carpetas.
  - Compartir archivo, Guardar PDF con anotaciones, Enviar a usuario y Anotaciones en vivo.

## 4. Etapa Beta Cerrada (antes de invitar a los primeros 20–50 músicos)
*Activar justo después de completar los puntos centrales del Issue #2 (stylus, pedal Bluetooth, BachGPT, limpieza del Modo Editor y revisión de menús).*
- [ ] **Perfil musical ligero en `public.profiles`** (2 selecciones rápidas y opcionales al crear cuenta):
  - `primary_instrument` (Guitarra, Piano, Cuerdas, Vientos, Canto, Otro).
  - `musical_role` (Estudiante, Maestro, Concertista/Profesional, Aficionado).
- [ ] **Métricas ligeras y anónimas de uso (`public.usage_events` + `last_seen_at`):**
  - Registrar retención (última visita y días activos), tipo de dispositivo (iPad, tablet Android, celular, PC), cantidad aproximada de PDFs (nunca el contenido de las partituras) y uso por módulo (*Estudio, Concierto, Anotar, Editor PDF, Escáner, Pedal Bluetooth, Metrónomo, Enviar a usuario, Anotaciones en vivo, BachGPT*).
- [ ] **Aviso breve de privacidad:** explicar claramente que los PDFs personales viven en el dispositivo del músico y solo se transfieren temporalmente al compartirlos o usar sesiones en vivo.

## 5. Etapa Lanzamiento y Monetización (tras validar uso recurrente semanal)
*Activar cuando haya 50–150+ músicos activos recurrentes y datos reales de qué funciones generan más valor.*
- [ ] **Tabla `public.subscriptions` y arquitectura Freemium:**
  - **Plan Gratuito:** biblioteca local, lector Estudio/Concierto, herramientas base y tope mensual razonable en funciones de nube (crecimiento viral vía envíos e invitaciones).
  - **Plan Pro / Maestro:** *Anotaciones en vivo* ilimitadas, sincronización en la nube de anotaciones/programas entre dispositivos propios, **BachGPT** avanzado y herramientas pro.
  - **Plan Academias / Ensambles (mediano plazo):** cuentas grupales para conservatorios y directores.
- [ ] Integrar pasarela de pagos (ej. Stripe) y pasar el proyecto de Supabase a **Plan Pro** cuando la base activa lo justifique.
