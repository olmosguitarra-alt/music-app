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
