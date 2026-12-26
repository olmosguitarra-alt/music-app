/* ==========================================================================
   CADENZA CLOUD (Supabase) — Fase 1: Cuentas, @usuario y Base Colaborativa
   ========================================================================== */
(function () {
  const SUPABASE_URL = "https://hexkfcbhhsrqxpevghrj.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_ga-p5MEmsG1Jhdjtzb3Pew_xfUQz8tU";
  const RECENT_CONTACTS_KEY = "cadenza_cloud_recent_contacts_v1";
  const USERNAME_REGEX = /^[a-z0-9._]{3,24}$/;

  const STORAGE_BUCKET = "cadenza-transfers";
  const AVATAR_BUCKET = "cadenza-avatars";
  const LOCAL_AVATAR_KEY = "cadenza_avatar_local_v1";

  let sbClient = null;
  let currentUser = null;
  let currentProfile = null;
  let authMode = "login"; // 'login' | 'signup' | 'username'
  let authBusy = false;
  let pendingPostAuthAction = null;

  // Estado de Fase 2: Enviar a usuario + Recepción instantánea
  let activeShareCloudAction = "send"; // 'send' | 'live'
  let resolvedRecipientProfile = null;
  let lookupDebounceTimer = null;
  let sendTransferBusy = false;
  let incomingTransferQueue = [];
  let incomingToastBusy = false;
  let incomingTransfersChannel = null;
  const senderProfileCache = new Map();

  // Estado de Fase 3 + Fase 2 Multiusuario: Anotaciones en vivo (Realtime Broadcast + Presence)
  const LIVE_HOST_COLOR = "#2c4a6e"; // Azul Prusia editorial
  const LIVE_GUEST_COLOR = "#9e3b33"; // Burdeos / Terracota editorial
  const LIVE_PARTICIPANT_PALETTE = ["#9e3b33", "#2e6b4e", "#b5741d", "#6b3fa0", "#c05a3c", "#3b6e8c"];
  let selectedLiveInviteRole = "editor"; // 'editor' | 'viewer'
  let liveInviteQueue = [];
  let liveInviteBusy = false;
  let liveInvitesChannel = null;
  let liveParticipantsChannel = null;
  let activeLiveSession = null;
  let activeLiveChannel = null;
  let pendingLiveRetentionSession = null;
  // Buffers ligeros para streaming incremental de trazos en tiempo real (~45 ms)
  const localStrokeStreamState = { id: null, sentCount: 0, lastSentAt: 0 };
  const remoteLiveStrokesBuffer = new Map();
  const remoteLiveStrokeTimers = new Map();

  function getSupabaseClient() {
    if (sbClient) return sbClient;
    if (window.supabase && typeof window.supabase.createClient === "function") {
      sbClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      });
    }
    return sbClient;
  }

  function sanitizeUsername(raw) {
    return String(raw || "")
      .trim()
      .replace(/^@+/, "")
      .toLowerCase()
      .replace(/[^a-z0-9._]/g, "");
  }

  function isValidUsername(u) {
    return USERNAME_REGEX.test(u);
  }

  function setAuthMessage(msg, isError = false) {
    const el = document.getElementById("cadenzaAuthMsg");
    if (!el) return;
    if (!msg) {
      el.textContent = "";
      el.classList.add("hidden");
      el.classList.remove("is-error");
      return;
    }
    el.textContent = msg;
    el.classList.toggle("is-error", Boolean(isError));
    el.classList.remove("hidden");
  }

  const LOCAL_MUSICAL_PROFILE_KEY = "cadenza_musical_profile_v1";
  let profileSaveDebounceTimer = null;
  let appearanceSyncDebounceTimer = null;

  function computeAccountInitials(name, handle) {
    const clean = String(name || "").trim();
    if (clean && clean !== "Cuenta Cadenza" && !clean.includes("@")) {
      const parts = clean.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
      return clean.slice(0, 2).toUpperCase();
    }
    const h = String(handle || "").replace(/^@+/, "").trim();
    return h ? h.slice(0, 2).toUpperCase() : "C";
  }

  function loadLocalMusicalProfileFallback() {
    try {
      const raw = localStorage.getItem(LOCAL_MUSICAL_PROFILE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      primary_instrument: "",
      musician_role: "concertista",
      institution: "",
      allow_incoming_transfers: true,
      sync_appearance_prefs: true,
    };
  }

  function saveLocalMusicalProfileFallback(data) {
    try {
      localStorage.setItem(LOCAL_MUSICAL_PROFILE_KEY, JSON.stringify(data));
    } catch (_) {}
  }

  function setAccountSaveFeedback(text) {
    const el = document.getElementById("accountProfileSaveFeedback");
    if (!el) return;
    if (!text) {
      el.classList.add("hidden");
      return;
    }
    el.textContent = typeof window.trCadenza === "function" ? window.trCadenza(text) : text;
    el.classList.remove("hidden");
    clearTimeout(el._hideTimer);
    el._hideTimer = setTimeout(() => el.classList.add("hidden"), 2200);
  }

  window.addEventListener("cadenza:langchange", () => {
    try { renderSettingsAccountWidget(); } catch (_) {}
  });

  function renderSettingsAccountWidget() {
    const loggedOutEl = document.getElementById("settingsAccountLoggedOut");
    const loggedInEl = document.getElementById("settingsAccountLoggedIn");
    const handleEl = document.getElementById("settingsAccountHandle");
    const nameEl = document.getElementById("settingsAccountName");
    const avatarEl = document.getElementById("settingsAccountAvatar");
    const badgeEl = document.getElementById("settingsAccountMemberBadge");
    const syncPill = document.getElementById("accountSyncStatusPill");
    if (!loggedOutEl || !loggedInEl) return;

    const isSignedIn = Boolean(currentUser);
    loggedOutEl.classList.toggle("hidden", isSignedIn);
    loggedInEl.classList.toggle("hidden", !isSignedIn);

    if (syncPill) {
      syncPill.textContent = isSignedIn ? "Conectado · Nube" : "Solo local";
      syncPill.classList.toggle("is-connected", isSignedIn);
    }

    const src = isSignedIn && currentProfile ? currentProfile : loadLocalMusicalProfileFallback();

    let avatarUrl = "";
    if (isSignedIn && currentProfile?.avatar_url) {
      avatarUrl = currentProfile.avatar_url;
    } else {
      try { avatarUrl = localStorage.getItem(LOCAL_AVATAR_KEY) || ""; } catch (_) {}
    }
    const hasAvatar = Boolean(avatarUrl);

    const imgGuest = document.getElementById("settingsAccountAvatarImgGuest");
    const iniGuest = document.getElementById("settingsAccountAvatarInitialsGuest");
    const rmGuest = document.getElementById("btnRemoveAvatarGuest");
    if (imgGuest && iniGuest) {
      imgGuest.src = hasAvatar ? avatarUrl : "";
      imgGuest.classList.toggle("hidden", !hasAvatar);
      iniGuest.classList.toggle("hidden", hasAvatar);
    }
    if (rmGuest) rmGuest.classList.toggle("hidden", !hasAvatar);

    if (isSignedIn) {
      const displayName = currentProfile?.display_name || currentUser.email || "Cuenta Cadenza";
      const handle = currentProfile?.username ? `@${currentProfile.username}` : "Sin @usuario todavía";
      if (handleEl) handleEl.textContent = handle;
      if (nameEl) nameEl.textContent = displayName;

      const imgAuth = document.getElementById("settingsAccountAvatarImg");
      const iniAuth = document.getElementById("settingsAccountAvatarInitials");
      const rmAuth = document.getElementById("btnRemoveAvatarAuth");
      if (iniAuth) iniAuth.textContent = computeAccountInitials(displayName, handle);
      if (imgAuth && iniAuth) {
        imgAuth.src = hasAvatar ? avatarUrl : "";
        imgAuth.classList.toggle("hidden", !hasAvatar);
        iniAuth.classList.toggle("hidden", hasAvatar);
      }
      if (rmAuth) rmAuth.classList.toggle("hidden", !hasAvatar);
      if (badgeEl) {
        const yr = currentProfile?.created_at ? new Date(currentProfile.created_at).getFullYear() : "";
        badgeEl.textContent = yr ? `Cadenza Studio · ${yr}` : "Cadenza Studio";
      }
    }

    const instSel = document.getElementById("profileInstrumentSelect");
    const roleSel = document.getElementById("profileRoleSelect");
    const orgInp = document.getElementById("profileInstitutionInput");
    const syncChk = document.getElementById("profileSyncAppearanceToggle");
    const xferChk = document.getElementById("profileAllowTransfersToggle");

    if (instSel) instSel.value = src.primary_instrument || "";
    if (roleSel) roleSel.value = src.musician_role || "concertista";
    if (orgInp && document.activeElement !== orgInp) orgInp.value = src.institution || "";
    if (syncChk) {
      syncChk.checked = isSignedIn && src.sync_appearance_prefs !== false;
      syncChk.disabled = !isSignedIn;
    }
    if (xferChk) {
      xferChk.checked = isSignedIn && src.allow_incoming_transfers !== false;
      xferChk.disabled = !isSignedIn;
    }

    if (typeof syncSettingsCategorySummaries === "function") syncSettingsCategorySummaries();
  }

  function applyCloudAppearancePrefsIfEnabled(profile) {
    if (!profile || profile.sync_appearance_prefs === false) return;
    const prefs = profile.appearance_prefs;
    if (!prefs || typeof prefs !== "object") return;
    if (prefs.palette && typeof setPalette === "function") setPalette(prefs.palette, null, null, false);
    if (prefs.themeMode && typeof setThemeMode === "function") setThemeMode(prefs.themeMode, null, false);
    if (prefs.pdfPaper && typeof setPdfPaperMode === "function") setPdfPaperMode(prefs.pdfPaper, false);
    if (prefs.lang && typeof window.setCadenzaLang === "function") window.setCadenzaLang(prefs.lang, { fromCloud: true });
  }

  async function loadCurrentUserProfile() {
    const sb = getSupabaseClient();
    if (!sb || !currentUser) {
      currentProfile = null;
      renderSettingsAccountWidget();
      return null;
    }
    try {
      const { data, error } = await sb
        .from("profiles")
        .select("id, username, display_name, created_at, primary_instrument, musician_role, institution, allow_incoming_transfers, sync_appearance_prefs, appearance_prefs, avatar_url")
        .eq("id", currentUser.id)
        .maybeSingle();
      if (!error && data) {
        currentProfile = data;
        applyCloudAppearancePrefsIfEnabled(data);
      } else {
        currentProfile = null;
      }
    } catch (_) {
      currentProfile = null;
    }
    renderSettingsAccountWidget();
    return currentProfile;
  }

  function getCurrentAppearancePrefsSnapshot() {
    const activePal = ["palette-atelier", "palette-terracotta", "palette-nocturne", "palette-sage"]
      .find((p) => document.body.classList.contains(p)) || "palette-atelier";
    const themeMode = document.body.classList.contains("theme-dark") ? "dark" : "light";
    const pdfPaper = document.body.dataset.pdfPaper || "white";
    const lang = typeof window.getCadenzaLang === "function" ? window.getCadenzaLang() : "es";
    return { palette: activePal, themeMode, pdfPaper, lang };
  }

  window.syncCadenzaLangToCloud = function () {
    if (!currentUser || (currentProfile && currentProfile.sync_appearance_prefs === false)) return;
    clearTimeout(appearanceSyncDebounceTimer);
    appearanceSyncDebounceTimer = setTimeout(() => {
      saveCadenzaMusicalProfile(true);
    }, 450);
  };

  async function saveCadenzaMusicalProfile(includeAppearanceSnapshot = false) {
    const payload = {
      primary_instrument: document.getElementById("profileInstrumentSelect")?.value || "",
      musician_role: document.getElementById("profileRoleSelect")?.value || "concertista",
      institution: String(document.getElementById("profileInstitutionInput")?.value || "").trim().slice(0, 80),
      sync_appearance_prefs: document.getElementById("profileSyncAppearanceToggle")?.checked !== false,
      allow_incoming_transfers: document.getElementById("profileAllowTransfersToggle")?.checked !== false,
    };
    saveLocalMusicalProfileFallback(payload);

    const sb = getSupabaseClient();
    if (!sb || !currentUser) {
      setAccountSaveFeedback("Guardado local ✓");
      return;
    }
    setAccountSaveFeedback("Guardando...");
    const updateBody = {
      ...payload,
      updated_at: new Date().toISOString(),
    };
    if (includeAppearanceSnapshot || payload.sync_appearance_prefs) {
      updateBody.appearance_prefs = getCurrentAppearancePrefsSnapshot();
    }
    try {
      const { data, error } = await sb
        .from("profiles")
        .update(updateBody)
        .eq("id", currentUser.id)
        .select("id, username, display_name, created_at, primary_instrument, musician_role, institution, allow_incoming_transfers, sync_appearance_prefs, appearance_prefs, avatar_url")
        .maybeSingle();
      if (!error && data) {
        currentProfile = data;
        setAccountSaveFeedback("Guardado en la nube ✓");
      } else {
        setAccountSaveFeedback("Guardado local ✓");
      }
    } catch (_) {
      setAccountSaveFeedback("Guardado local ✓");
    }
  }

  function scheduleCadenzaMusicalProfileSave() {
    clearTimeout(profileSaveDebounceTimer);
    profileSaveDebounceTimer = setTimeout(() => {
      saveCadenzaMusicalProfile(false);
    }, 550);
  }

  function syncAppearancePrefsToCloud() {
    if (!currentUser || !currentProfile || currentProfile.sync_appearance_prefs === false) return;
    clearTimeout(appearanceSyncDebounceTimer);
    appearanceSyncDebounceTimer = setTimeout(async () => {
      const sb = getSupabaseClient();
      if (!sb || !currentUser) return;
      const snapshot = getCurrentAppearancePrefsSnapshot();
      try {
        await sb
          .from("profiles")
          .update({ appearance_prefs: snapshot, updated_at: new Date().toISOString() })
          .eq("id", currentUser.id);
        if (currentProfile) currentProfile.appearance_prefs = snapshot;
      } catch (_) {}
    }, 450);
  }

  async function copyCadenzaHandle() {
    const handle = currentProfile?.username ? `@${currentProfile.username}` : "";
    if (!handle) return;
    try {
      await navigator.clipboard.writeText(handle);
      const lbl = document.getElementById("copyHandleLabel");
      if (lbl) {
        lbl.textContent = "Copiado ✓";
        setTimeout(() => { lbl.textContent = "Copiar"; }, 1800);
      }
    } catch (_) {}
  }

  async function sendCadenzaPasswordReset() {
    const sb = getSupabaseClient();
    const email = currentUser?.email;
    const btn = document.getElementById("btnSendPasswordReset");
    if (!sb || !email) return;
    if (btn) btn.disabled = true;
    try {
      const { error } = await sb.auth.resetPasswordForEmail(email);
      if (btn) btn.textContent = error ? "Error al enviar" : "Correo enviado ✓";
    } catch (_) {
      if (btn) btn.textContent = "Error al enviar";
    } finally {
      setTimeout(() => {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Cambiar contraseña";
        }
      }, 2800);
    }
  }

  function triggerCadenzaAvatarPicker() {
    const inp = document.getElementById("profileAvatarFileInput");
    if (inp) {
      inp.value = "";
      inp.click();
    }
  }

  function compressAvatarImage(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("No se pudo leer la imagen"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Formato de imagen no compatible"));
        img.onload = () => {
          const size = 256;
          const canvas = document.createElement("canvas");
          canvas.width = size;
          canvas.height = size;
          const ctx = canvas.getContext("2d");
          const minSide = Math.min(img.width, img.height);
          const sx = (img.width - minSide) / 2;
          const sy = (img.height - minSide) / 2;
          ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.86);
          canvas.toBlob((blob) => resolve({ blob, dataUrl }), "image/jpeg", 0.86);
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function handleCadenzaAvatarSelected(files) {
    const file = files && files[0];
    if (!file) return;
    setAccountSaveFeedback("Procesando foto...");
    try {
      const { blob, dataUrl } = await compressAvatarImage(file);
      try { localStorage.setItem(LOCAL_AVATAR_KEY, dataUrl); } catch (_) {}

      const sb = getSupabaseClient();
      if (sb && currentUser && blob) {
        const path = `${currentUser.id}/avatar.jpg`;
        const { error: upErr } = await sb.storage
          .from(AVATAR_BUCKET)
          .upload(path, blob, { contentType: "image/jpeg", upsert: true });

        let finalUrl = dataUrl;
        if (!upErr) {
          const { data: pub } = sb.storage.from(AVATAR_BUCKET).getPublicUrl(path);
          if (pub?.publicUrl) finalUrl = `${pub.publicUrl}?t=${Date.now()}`;
        }

        const { data, error } = await sb
          .from("profiles")
          .update({ avatar_url: finalUrl, updated_at: new Date().toISOString() })
          .eq("id", currentUser.id)
          .select("id, username, display_name, created_at, primary_instrument, musician_role, institution, allow_incoming_transfers, sync_appearance_prefs, appearance_prefs, avatar_url")
          .maybeSingle();

        if (!error && data) currentProfile = data;
        setAccountSaveFeedback("Foto guardada en la nube ✓");
      } else {
        setAccountSaveFeedback("Foto guardada local ✓");
      }
      renderSettingsAccountWidget();
    } catch (_) {
      setAccountSaveFeedback("Error al cargar foto");
    }
  }

  async function removeCadenzaAvatar() {
    try { localStorage.removeItem(LOCAL_AVATAR_KEY); } catch (_) {}
    const sb = getSupabaseClient();
    if (sb && currentUser) {
      setAccountSaveFeedback("Quitando foto...");
      try {
        await sb.storage.from(AVATAR_BUCKET).remove([`${currentUser.id}/avatar.jpg`]);
      } catch (_) {}
      try {
        const { data } = await sb
          .from("profiles")
          .update({ avatar_url: "", updated_at: new Date().toISOString() })
          .eq("id", currentUser.id)
          .select("id, username, display_name, created_at, primary_instrument, musician_role, institution, allow_incoming_transfers, sync_appearance_prefs, appearance_prefs, avatar_url")
          .maybeSingle();
        if (data) currentProfile = data;
      } catch (_) {}
      setAccountSaveFeedback("Foto eliminada ✓");
    } else {
      setAccountSaveFeedback("Foto eliminada ✓");
    }
    renderSettingsAccountWidget();
  }

  function getCadenzaMusicalProfile() {
    const src = currentProfile || loadLocalMusicalProfileFallback();
    return {
      displayName: currentProfile?.display_name || "",
      username: currentProfile?.username || "",
      instrument: src.primary_instrument || "",
      role: src.musician_role || "concertista",
      institution: src.institution || "",
    };
  }

  async function initCadenzaCloud() {
    const sb = getSupabaseClient();
    if (!sb) {
      renderSettingsAccountWidget();
      return;
    }
    try {
      const { data } = await sb.auth.getSession();
      currentUser = data?.session?.user || null;
      if (currentUser) {
        await loadCurrentUserProfile();
        pullBachCloudState();
        startIncomingTransfersSubscription();
        fetchPendingIncomingTransfers();
        startLiveInvitesSubscription();
        fetchPendingLiveInvites();
      } else {
        currentProfile = null;
        renderSettingsAccountWidget();
      }

      sb.auth.onAuthStateChange((_event, session) => {
        const prevUid = currentUser?.id || null;
        currentUser = session?.user || null;
        if (currentUser) {
          const uid = currentUser.id;
          // Diferir llamadas a Supabase fuera del lock interno de onAuthStateChange (evita deadlock en refreshSession)
          setTimeout(() => {
            if (!currentUser || currentUser.id !== uid) return;
            loadCurrentUserProfile();
            pullBachCloudState();
            if (uid !== prevUid || !incomingTransfersChannel) {
              startIncomingTransfersSubscription();
              fetchPendingIncomingTransfers();
            }
            if (uid !== prevUid || !liveInvitesChannel) {
              startLiveInvitesSubscription();
              fetchPendingLiveInvites();
            }
          }, 0);
        } else {
          stopIncomingTransfersSubscription();
          stopLiveInvitesSubscription();
          if (activeLiveSession) {
            teardownActiveLiveChannel();
            activeLiveSession = null;
            renderLiveSessionPill();
            if (typeof showPilotBanner === "function") {
              showPilotBanner("Tu sesión en la nube expiró y la sala en vivo se cerró.", { duration: 4800 });
            }
          }
          incomingTransferQueue = [];
          liveInviteQueue = [];
          renderIncomingTransferToast();
          renderLiveInviteToast();
          currentProfile = null;
          renderSettingsAccountWidget();
        }
      });
    } catch (err) {
      console.warn("Cadenza Cloud init warning:", err);
      renderSettingsAccountWidget();
    }
  }

  function switchCadenzaAuthMode(mode) {
    authMode = mode === "signup" ? "signup" : mode === "username" ? "username" : "login";
    setAuthMessage("");

    const tabs = document.getElementById("cadenzaAuthTabs");
    const tabLogin = document.getElementById("tabAuthLogin");
    const tabSignup = document.getElementById("tabAuthSignup");
    const credsFields = document.getElementById("cadenzaAuthCredsFields");
    const profileFields = document.getElementById("cadenzaAuthProfileFields");
    const titleEl = document.getElementById("cadenzaAuthTitle");
    const subEl = document.getElementById("cadenzaAuthSub");
    const submitBtn = document.getElementById("btnCadenzaAuthSubmit");

    if (tabs) tabs.classList.toggle("hidden", authMode === "username");
    if (tabLogin) tabLogin.classList.toggle("active", authMode === "login");
    if (tabSignup) tabSignup.classList.toggle("active", authMode === "signup");
    if (credsFields) credsFields.classList.toggle("hidden", authMode === "username");
    if (profileFields) profileFields.classList.toggle("hidden", authMode === "login");

    if (titleEl) {
      if (authMode === "signup") titleEl.textContent = "Crear cuenta Cadenza";
      else if (authMode === "username") titleEl.textContent = "Tu @usuario";
      else titleEl.textContent = "Iniciar sesión";
    }
    if (subEl) {
      if (authMode === "signup") subEl.textContent = "Elige tu @usuario para compartir partituras y anotar en vivo.";
      else if (authMode === "username") subEl.textContent = "Así podrán encontrarte otros músicos en Cadenza.";
      else subEl.textContent = "Accede para enviar partituras y usar Anotaciones en vivo.";
    }
    if (submitBtn) {
      if (authMode === "signup") submitBtn.textContent = "Crear cuenta";
      else if (authMode === "username") submitBtn.textContent = "Guardar @usuario";
      else submitBtn.textContent = "Entrar";
    }

    if (authMode === "username") {
      const uInp = document.getElementById("cadenzaAuthUsername");
      const nInp = document.getElementById("cadenzaAuthDisplayName");
      if (uInp) uInp.value = currentProfile?.username || "";
      if (nInp) nInp.value = currentProfile?.display_name || "";
    }
  }

  function openCadenzaAuthModal(mode = "login", postAuthCallback = null) {
    if (typeof toggleSettingsDrawer === "function") toggleSettingsDrawer(false);
    if (typeof closeSharePdfPopover === "function") closeSharePdfPopover();
    pendingPostAuthAction = typeof postAuthCallback === "function" ? postAuthCallback : null;

    const targetMode =
      mode === "username" || (currentUser && !currentProfile?.username)
        ? "username"
        : mode === "signup"
        ? "signup"
        : "login";

    switchCadenzaAuthMode(targetMode);
    document.getElementById("cadenzaAuthBackdrop")?.classList.remove("hidden");
  }

  function closeCadenzaAuthModal() {
    pendingPostAuthAction = null;
    document.getElementById("cadenzaAuthBackdrop")?.classList.add("hidden");
  }

  async function saveProfileUsername(usernameRaw, displayNameRaw) {
    const sb = getSupabaseClient();
    if (!sb) throw new Error("No se pudo conectar con Supabase.");
    const { data: sessData } = await sb.auth.getSession();
    const sessionUser = sessData?.session?.user || null;
    if (!sessionUser) {
      currentUser = null;
      renderSettingsAccountWidget();
      switchCadenzaAuthMode("login");
      throw new Error("Inicia sesión con tu correo y contraseña antes de guardar tu @usuario.");
    }
    currentUser = sessionUser;

    const username = sanitizeUsername(usernameRaw);
    if (!isValidUsername(username)) {
      throw new Error("El @usuario debe tener entre 3 y 24 caracteres (letras, números, punto o guion bajo).");
    }
    const displayName = String(displayNameRaw || "").trim() || username;

    const { data, error } = await sb
      .from("profiles")
      .upsert(
        {
          id: sessionUser.id,
          username,
          display_name: displayName,
          updated_at: new Date().toISOString()
        },
        { onConflict: "id" }
      )
      .select("id, username, display_name, primary_instrument, musician_role, institution, allow_incoming_transfers, sync_appearance_prefs, appearance_prefs, avatar_url, created_at")
      .single();

    if (error) {
      if (error.code === "23505" || /duplicate|unique/i.test(error.message || "")) {
        throw new Error(`@${username} ya está en uso. Prueba con otro nombre.`);
      }
      throw new Error(error.message || "No se pudo guardar tu @usuario.");
    }

    currentProfile = { ...(currentProfile || {}), ...(data || {}) };
    renderSettingsAccountWidget();
    return currentProfile;
  }

  async function submitCadenzaAuthForm(e) {
    if (e) e.preventDefault();
    if (authBusy) return;
    const sb = getSupabaseClient();
    if (!sb) {
      setAuthMessage("No se pudo conectar con Supabase. Verifica tu conexión a internet.", true);
      return;
    }

    const email = (document.getElementById("cadenzaAuthEmail")?.value || "").trim();
    const password = document.getElementById("cadenzaAuthPassword")?.value || "";
    const usernameRaw = document.getElementById("cadenzaAuthUsername")?.value || "";
    const displayNameRaw = document.getElementById("cadenzaAuthDisplayName")?.value || "";
    const submitBtn = document.getElementById("btnCadenzaAuthSubmit");

    authBusy = true;
    if (submitBtn) submitBtn.disabled = true;
    setAuthMessage("");

    try {
      if (authMode === "username") {
        await saveProfileUsername(usernameRaw, displayNameRaw);
        const cb = pendingPostAuthAction;
        closeCadenzaAuthModal();
        if (typeof showPilotBanner === "function") {
          showPilotBanner(`✓ Perfil listo: @${currentProfile.username}`);
        }
        if (cb) cb();
        return;
      }

      if (!email || !password) {
        setAuthMessage("Ingresa tu correo y contraseña.", true);
        return;
      }

      if (authMode === "signup") {
        const cleanUser = sanitizeUsername(usernameRaw);
        if (!isValidUsername(cleanUser)) {
          setAuthMessage("El @usuario debe tener 3–24 caracteres (letras, números, . o _).", true);
          return;
        }
        if (password.length < 6) {
          setAuthMessage("La contraseña debe tener al menos 6 caracteres.", true);
          return;
        }

        const redirectUrl = `${window.location.origin}${window.location.pathname}`;
        const { data, error } = await sb.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: redirectUrl }
        });
        if (error) {
          setAuthMessage(error.message || "No se pudo crear la cuenta.", true);
          return;
        }

        currentUser = data?.session?.user || null;
        if (data?.session && currentUser) {
          await saveProfileUsername(cleanUser, displayNameRaw || cleanUser);
          const cb = pendingPostAuthAction;
          closeCadenzaAuthModal();
          if (typeof showPilotBanner === "function") {
            showPilotBanner(`✓ Bienvenido a Cadenza, @${currentProfile.username}`);
          }
          if (cb) cb();
        } else {
          // Si Supabase tiene confirmación por correo activada
          try {
            localStorage.setItem(
              "cadenza_pending_profile_v1",
              JSON.stringify({ username: cleanUser, displayName: displayNameRaw.trim() || cleanUser })
            );
          } catch (_) {}
          setAuthMessage("Revisa tu correo para confirmar tu cuenta y luego inicia sesión.");
        }
        return;
      }

      // Login
      const { data, error } = await sb.auth.signInWithPassword({ email, password });
      if (error) {
        setAuthMessage("Correo o contraseña incorrectos.", true);
        return;
      }
      currentUser = data?.user || null;
      await loadCurrentUserProfile();

      // Si había un @usuario pendiente de un registro previo con confirmación de email
      if (!currentProfile) {
        try {
          const pendingRaw = localStorage.getItem("cadenza_pending_profile_v1");
          if (pendingRaw) {
            const parsed = JSON.parse(pendingRaw);
            if (parsed?.username) {
              await saveProfileUsername(parsed.username, parsed.displayName || parsed.username);
              localStorage.removeItem("cadenza_pending_profile_v1");
            }
          }
        } catch (_) {}
      }

      if (!currentProfile) {
        switchCadenzaAuthMode("username");
        setAuthMessage("Elige tu @usuario para completar tu perfil.");
        return;
      }

      const cb = pendingPostAuthAction;
      closeCadenzaAuthModal();
      if (typeof showPilotBanner === "function") {
        showPilotBanner(`✓ Sesión iniciada como @${currentProfile.username}`);
      }
      if (cb) cb();
    } catch (err) {
      setAuthMessage(err?.message || "Ocurrió un error al autenticar.", true);
    } finally {
      authBusy = false;
      if (submitBtn) submitBtn.disabled = false;
    }
  }

  async function signOutCadenzaCloud() {
    const sb = getSupabaseClient();
    stopIncomingTransfersSubscription();
    stopLiveInvitesSubscription();
    teardownActiveLiveChannel();
    activeLiveSession = null;
    renderLiveSessionPill();
    incomingTransferQueue = [];
    liveInviteQueue = [];
    renderIncomingTransferToast();
    renderLiveInviteToast();
    if (!sb) return;
    try {
      await sb.auth.signOut();
    } catch (_) {}
    currentUser = null;
    currentProfile = null;
    renderSettingsAccountWidget();
    if (typeof showPilotBanner === "function") {
      showPilotBanner("Sesión cerrada en este dispositivo.");
    }
  }

  async function ensureActiveCloudSession(forceRefresh = false) {
    const sb = getSupabaseClient();
    if (!sb) return null;
    try {
      const { data } = await sb.auth.getSession();
      let session = data?.session || null;
      const nowSec = Math.floor(Date.now() / 1000);
      const expiresAt = Number(session?.expires_at || 0);
      const needsRefresh =
        forceRefresh || (session && expiresAt > 0 && expiresAt - nowSec < 90);

      if (session && needsRefresh) {
        const refreshed = await sb.auth.refreshSession();
        if (refreshed?.data?.session) {
          session = refreshed.data.session;
        }
      }
      currentUser = session?.user || null;
      if (currentUser && !currentProfile) {
        await loadCurrentUserProfile();
      }
      return session;
    } catch (_) {
      return null;
    }
  }

  async function lookupCadenzaUserByUsername(rawUsername) {
    const sb = getSupabaseClient();
    const clean = sanitizeUsername(rawUsername);
    if (!sb || !isValidUsername(clean)) return { status: "invalid", profile: null };

    const session = await ensureActiveCloudSession(false);
    if (!session?.user) {
      return { status: "auth_error", profile: null, message: "Inicia sesión de nuevo para buscar usuarios." };
    }

    const queryOnce = () =>
      sb
        .from("profiles")
        .select("id, username, display_name, allow_incoming_transfers")
        .eq("username", clean)
        .maybeSingle();

    try {
      let { data, error } = await queryOnce();
      if (error) {
        // Reintentar 1 vez tras refrescar token (muy común al volver de segundo plano en PWA)
        await ensureActiveCloudSession(true);
        const retry = await queryOnce();
        data = retry.data;
        error = retry.error;
      }
      if (error) {
        return {
          status: "error",
          profile: null,
          message: "Sin respuesta del servidor. Reintenta en un momento."
        };
      }
      if (!data) return { status: "not_found", profile: null };
      if (activeShareCloudAction === "send" && data.allow_incoming_transfers === false) {
        return {
          status: "error",
          profile: null,
          message: `@${data.username} tiene desactivada la recepción de envíos de partituras.`
        };
      }
      return { status: "found", profile: data };
    } catch (_) {
      return {
        status: "error",
        profile: null,
        message: "Error de conexión al buscar usuario."
      };
    }
  }

  function getRecentCadenzaContacts() {
    try {
      const parsed = JSON.parse(localStorage.getItem(RECENT_CONTACTS_KEY) || "[]");
      return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
    } catch (_) {
      return [];
    }
  }

  function rememberCadenzaContact(profile) {
    if (!profile || !profile.username) return;
    const list = getRecentCadenzaContacts().filter((c) => c.username !== profile.username);
    list.unshift({
      id: profile.id,
      username: profile.username,
      display_name: profile.display_name || profile.username
    });
    try {
      localStorage.setItem(RECENT_CONTACTS_KEY, JSON.stringify(list.slice(0, 5)));
    } catch (_) {}
  }

  // ========================================================================
  // FASE 2: ENVIAR A USUARIO + RECEPCIÓN INSTANTÁNEA (GUARDAR / OMITIR)
  // ========================================================================
  function showSharePdfMainView() {
    document.getElementById("pdfShareUserView")?.classList.add("hidden");
    document.getElementById("pdfShareMainView")?.classList.remove("hidden");
  }

  function setShareLookupFeedback(msg, isError = false) {
    const el = document.getElementById("pdfShareLookupMsg");
    if (!el) return;
    if (!msg) {
      el.textContent = "";
      el.classList.add("hidden");
      el.classList.remove("is-error");
      return;
    }
    el.textContent = msg;
    el.classList.toggle("is-error", Boolean(isError));
    el.classList.remove("hidden");
  }

  function renderShareRecentChips() {
    const wrap = document.getElementById("pdfShareRecentChips");
    if (!wrap) return;
    const contacts = getRecentCadenzaContacts();
    if (contacts.length === 0) {
      wrap.innerHTML = "";
      wrap.classList.add("hidden");
      return;
    }
    wrap.innerHTML = contacts
      .map(
        (c) =>
          `<button type="button" class="pdf-share-recent-chip" onclick="selectRecentRecipientChip('${String(c.username).replace(/'/g, "")}')">@${c.username}</button>`
      )
      .join("");
    wrap.classList.remove("hidden");
  }

  function setLiveInviteRole(role) {
    selectedLiveInviteRole = role === "viewer" ? "viewer" : "editor";
    document.getElementById("btnLiveRoleEditor")?.classList.toggle("active", selectedLiveInviteRole === "editor");
    document.getElementById("btnLiveRoleViewer")?.classList.toggle("active", selectedLiveInviteRole === "viewer");
  }

  function openShareToUserView(actionKey = "send") {
    activeShareCloudAction = actionKey === "live" ? "live" : "send";
    resolvedRecipientProfile = null;

    const titleEl = document.getElementById("pdfShareUserViewTitle");
    const submitBtn = document.getElementById("btnPdfShareSendNow");
    const inp = document.getElementById("pdfShareRecipientInput");
    const userAnnWrap = document.getElementById("pdfShareUserAnnToggleWrap");
    const roleWrap = document.getElementById("pdfShareLiveRoleWrap");
    const isAddingToActiveHostSession =
      activeShareCloudAction === "live" && activeLiveSession && activeLiveSession.role === "host";

    if (titleEl) {
      titleEl.textContent =
        activeShareCloudAction === "live"
          ? isAddingToActiveHostSession
            ? "Invitar a la sala en vivo"
            : "Anotaciones en vivo"
          : "Enviar a usuario";
    }
    if (userAnnWrap) {
      userAnnWrap.classList.toggle("hidden", activeShareCloudAction === "live");
    }
    if (roleWrap) {
      roleWrap.classList.toggle("hidden", activeShareCloudAction !== "live");
    }
    if (activeShareCloudAction === "live") {
      setLiveInviteRole(selectedLiveInviteRole || "editor");
    }
    const codeBox = document.getElementById("pdfShareLiveCodeBox");
    if (codeBox) {
      if (isAddingToActiveHostSession && activeLiveSession.joinCode) {
        renderActiveLiveCodeBoxUi();
        codeBox.classList.remove("hidden");
      } else {
        codeBox.classList.add("hidden");
      }
    }
    if (submitBtn) {
      submitBtn.textContent =
        activeShareCloudAction === "live"
          ? isAddingToActiveHostSession
            ? "Sumar a la sala"
            : "Invitar a sesión"
          : "Enviar";
      submitBtn.disabled = true;
    }
    if (inp) inp.value = "";
    setShareLookupFeedback("");
    renderShareRecentChips();

    // Refrescar sesión en segundo plano para que la búsqueda y el envío respondan al instante
    ensureActiveCloudSession(false);

    document.getElementById("pdfShareMainView")?.classList.add("hidden");
    document.getElementById("pdfShareUserView")?.classList.remove("hidden");
    setTimeout(() => inp?.focus(), 30);
  }

  function selectRecentRecipientChip(username) {
    const inp = document.getElementById("pdfShareRecipientInput");
    if (inp) {
      inp.value = username;
      onShareRecipientInputChanged(username, true);
    }
  }

  function onShareRecipientInputChanged(rawVal, immediate = false) {
    const clean = sanitizeUsername(rawVal);
    resolvedRecipientProfile = null;
    const submitBtn = document.getElementById("btnPdfShareSendNow");
    if (submitBtn) submitBtn.disabled = true;

    if (lookupDebounceTimer) {
      clearTimeout(lookupDebounceTimer);
      lookupDebounceTimer = null;
    }

    if (!clean) {
      setShareLookupFeedback("");
      return;
    }
    if (clean.length < 3) {
      setShareLookupFeedback("Escribe al menos 3 caracteres.");
      return;
    }
    if (!isValidUsername(clean)) {
      setShareLookupFeedback("Solo letras, números, punto o guion bajo.", true);
      return;
    }
    if (currentProfile?.username && clean === currentProfile.username) {
      setShareLookupFeedback("Ese es tu propio @usuario.", true);
      return;
    }

    const runLookup = async () => {
      setShareLookupFeedback("Buscando...");
      const res = await lookupCadenzaUserByUsername(clean);
      const currentInput = sanitizeUsername(document.getElementById("pdfShareRecipientInput")?.value || "");
      if (currentInput !== clean) return;

      if (res.status === "error" || res.status === "auth_error") {
        resolvedRecipientProfile = null;
        setShareLookupFeedback(res.message || "Error de conexión al buscar usuario.", true);
        if (submitBtn) submitBtn.disabled = true;
        return;
      }

      const found = res.profile;
      if (!found) {
        resolvedRecipientProfile = null;
        setShareLookupFeedback(`No existe @${clean} en Cadenza.`, true);
        if (submitBtn) submitBtn.disabled = true;
        return;
      }
      if (currentUser && found.id === currentUser.id) {
        resolvedRecipientProfile = null;
        setShareLookupFeedback("Ese es tu propio @usuario.", true);
        if (submitBtn) submitBtn.disabled = true;
        return;
      }

      resolvedRecipientProfile = found;
      const label = found.display_name && found.display_name !== found.username
        ? `✓ ${found.display_name} (@${found.username})`
        : `✓ @${found.username}`;
      setShareLookupFeedback(label, false);
      if (submitBtn) submitBtn.disabled = false;
    };

    if (immediate) runLookup();
    else lookupDebounceTimer = setTimeout(runLookup, 260);
  }

  function collectEditableAnnotationsForScore(scoreId) {
    const prefix = `${Number(scoreId)}:`;
    const strokesByPage = {};
    const moldsByPage = {};
    let hasAny = false;

    const fallbackRect =
      typeof getActivePdfContentRect === "function"
        ? getActivePdfContentRect(0)
        : { x: 0, y: 0, w: Math.min(820, window.innerWidth || 760), h: Math.round(Math.min(820, window.innerWidth || 760) * 1.414) };

    if (typeof studyPageStrokes === "object" && studyPageStrokes) {
      Object.keys(studyPageStrokes).forEach((k) => {
        if (k.startsWith(prefix) && Array.isArray(studyPageStrokes[k]) && studyPageStrokes[k].length > 0) {
          const p = k.slice(prefix.length);
          strokesByPage[p] = studyPageStrokes[k].map((s) => ({
            ...s,
            refX: Number(s.refW) > 20 ? (Number(s.refX) || 0) : fallbackRect.x,
            refY: Number(s.refW) > 20 ? (Number(s.refY) || 0) : fallbackRect.y,
            refW: Number(s.refW) > 20 ? s.refW : fallbackRect.w,
            refH: Number(s.refH) > 20 ? s.refH : fallbackRect.h
          }));
          hasAny = true;
        }
      });
    }

    if (typeof studyPageMoldItems === "object" && studyPageMoldItems) {
      Object.keys(studyPageMoldItems).forEach((k) => {
        if (k.startsWith(prefix) && Array.isArray(studyPageMoldItems[k]) && studyPageMoldItems[k].length > 0) {
          const p = k.slice(prefix.length);
          moldsByPage[p] = studyPageMoldItems[k].map((m) => ({
            ...m,
            refX: Number(m.refW) > 20 ? (Number(m.refX) || 0) : fallbackRect.x,
            refY: Number(m.refW) > 20 ? (Number(m.refY) || 0) : fallbackRect.y,
            refW: Number(m.refW) > 20 ? m.refW : fallbackRect.w,
            refH: Number(m.refH) > 20 ? m.refH : fallbackRect.h
          }));
          hasAny = true;
        }
      });
    }

    if (!hasAny) return null;
    return { strokesByPage, moldsByPage };
  }

  function applyIncomingAnnotationsToScore(newScoreId, annotationsJson) {
    if (!annotationsJson || typeof annotationsJson !== "object") return;
    let changed = false;

    if (annotationsJson.strokesByPage && typeof studyPageStrokes === "object") {
      Object.entries(annotationsJson.strokesByPage).forEach(([p, arr]) => {
        if (Array.isArray(arr) && arr.length > 0) {
          studyPageStrokes[`${newScoreId}:${p}`] = JSON.parse(JSON.stringify(arr));
          changed = true;
        }
      });
    }

    if (annotationsJson.moldsByPage && typeof studyPageMoldItems === "object") {
      Object.entries(annotationsJson.moldsByPage).forEach(([p, arr]) => {
        if (Array.isArray(arr) && arr.length > 0) {
          studyPageMoldItems[`${newScoreId}:${p}`] = JSON.parse(JSON.stringify(arr));
          changed = true;
        }
      });
    }

    if (changed && typeof persistStudyAnnotationsToStorage === "function") {
      persistStudyAnnotationsToStorage();
    }
  }

  async function submitShareToUserForm(e) {
    if (e) e.preventDefault();
    if (sendTransferBusy) return;

    const sb = getSupabaseClient();
    const submitBtn = document.getElementById("btnPdfShareSendNow");
    sendTransferBusy = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = "Enviando...";
    }
    setShareLookupFeedback("Preparando envío...");

    try {
      const session = await ensureActiveCloudSession(false);
      if (!sb || !session?.user || !currentProfile?.username) {
        sendTransferBusy = false;
        openCadenzaAuthModal("login");
        return;
      }

      const rawInput = document.getElementById("pdfShareRecipientInput")?.value || "";
      const clean = sanitizeUsername(rawInput);
      if (!resolvedRecipientProfile || resolvedRecipientProfile.username !== clean) {
        const res = await lookupCadenzaUserByUsername(clean);
        const found = res.profile;
        if (!found || found.id === currentUser.id) {
          setShareLookupFeedback(res.message || "Ingresa un @usuario válido de Cadenza.", true);
          return;
        }
        resolvedRecipientProfile = found;
      }

      const targetScore =
        typeof window.getSharePdfTargetScore === "function" ? window.getSharePdfTargetScore() : null;
      if (!targetScore || !targetScore.isRealPdf) {
        setShareLookupFeedback("Solo se pueden compartir archivos PDF reales.", true);
        return;
      }

      if (activeShareCloudAction === "live") {
        if (activeLiveSession && activeLiveSession.role === "host") {
          await inviteAdditionalParticipantToActiveSession(resolvedRecipientProfile, selectedLiveInviteRole);
        } else {
          await startLiveSessionAsHost(targetScore, resolvedRecipientProfile, selectedLiveInviteRole);
        }
        return;
      }

      setShareLookupFeedback("Subiendo partitura...");
      const pdfBytes =
        targetScore.pdfBytes ||
        (typeof loadRealPdfBytesFromDb === "function"
          ? await loadRealPdfBytesFromDb(targetScore.id)
          : null);

      if (!pdfBytes || pdfBytes.byteLength === 0) {
        throw new Error("No se encontró el archivo PDF en este dispositivo.");
      }

      const includeAnn = Boolean(document.getElementById("pdfShareIncludeAnnCheck")?.checked);
      const annotationsPayload = includeAnn ? collectEditableAnnotationsForScore(targetScore.id) : null;

      const safeFileSlug = String(targetScore.clean || targetScore.title || "partitura")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .replace(/[^a-zA-Z0-9._-]+/g, "_")
        .slice(0, 64);
      const storagePath = `${currentUser.id}/${resolvedRecipientProfile.id}/${Date.now()}_${safeFileSlug || "partitura"}.pdf`;

      const pdfBlob = new Blob([pdfBytes], { type: "application/pdf" });
      const { error: uploadErr } = await sb.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, pdfBlob, {
          contentType: "application/pdf",
          upsert: false
        });

      if (uploadErr) {
        throw new Error(uploadErr.message || "No se pudo subir el PDF.");
      }

      const { error: insertErr } = await sb.from("pdf_transfers").insert({
        sender_id: currentUser.id,
        recipient_id: resolvedRecipientProfile.id,
        score_title: targetScore.clean || targetScore.title || "Partitura",
        composer: targetScore.composer || "",
        file_path: storagePath,
        file_size: pdfBytes.byteLength,
        page_count: targetScore.pageCount || 1,
        has_annotations: Boolean(annotationsPayload),
        annotations_json: annotationsPayload,
        status: "pending"
      });

      if (insertErr) {
        // Limpiar archivo si falló el registro en tabla
        sb.storage.from(STORAGE_BUCKET).remove([storagePath]).catch(() => {});
        throw new Error(insertErr.message || "No se pudo registrar el envío.");
      }

      rememberCadenzaContact(resolvedRecipientProfile);
      const sentTo = resolvedRecipientProfile.username;
      if (typeof closeSharePdfPopover === "function") closeSharePdfPopover();
      if (typeof showPilotBanner === "function") {
        showPilotBanner(`✓ "${targetScore.clean || targetScore.title}" enviada a @${sentTo}.`);
      }
    } catch (err) {
      setShareLookupFeedback(err?.message || "No se pudo enviar la partitura.", true);
    } finally {
      sendTransferBusy = false;
      if (submitBtn) {
        submitBtn.textContent = "Enviar";
        submitBtn.disabled = !resolvedRecipientProfile;
      }
    }
  }

  async function resolveSenderProfile(senderId) {
    if (!senderId) return { username: "usuario", display_name: "Un músico" };
    if (senderProfileCache.has(senderId)) return senderProfileCache.get(senderId);
    const sb = getSupabaseClient();
    if (!sb) return { username: "usuario", display_name: "Un músico" };
    try {
      const { data } = await sb
        .from("profiles")
        .select("id, username, display_name")
        .eq("id", senderId)
        .maybeSingle();
      if (data) {
        senderProfileCache.set(senderId, data);
        return data;
      }
    } catch (_) {}
    return { username: "usuario", display_name: "Un músico" };
  }

  async function enqueueIncomingTransfer(row) {
    if (!row || !row.id || row.status !== "pending") return;
    if (incomingTransferQueue.some((item) => item.id === row.id)) return;
    const sender = await resolveSenderProfile(row.sender_id);
    incomingTransferQueue.push({ ...row, _sender: sender });
    renderIncomingTransferToast();
  }

  async function fetchPendingIncomingTransfers() {
    const sb = getSupabaseClient();
    if (!sb || !currentUser) return;
    if (currentProfile && currentProfile.allow_incoming_transfers === false) return;
    try {
      const { data, error } = await sb
        .from("pdf_transfers")
        .select("*")
        .eq("recipient_id", currentUser.id)
        .eq("status", "pending")
        .order("created_at", { ascending: true })
        .limit(10);
      if (!error && Array.isArray(data)) {
        for (const row of data) {
          await enqueueIncomingTransfer(row);
        }
      }
    } catch (_) {}
  }

  function startIncomingTransfersSubscription() {
    const sb = getSupabaseClient();
    if (!sb || !currentUser) return;
    stopIncomingTransfersSubscription();

    incomingTransfersChannel = sb
      .channel(`cadenza-transfers-${currentUser.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "pdf_transfers",
          filter: `recipient_id=eq.${currentUser.id}`
        },
        (payload) => {
          if (currentProfile && currentProfile.allow_incoming_transfers === false) return;
          if (payload?.new) {
            enqueueIncomingTransfer(payload.new);
          }
        }
      )
      .subscribe();
  }

  function stopIncomingTransfersSubscription() {
    const sb = getSupabaseClient();
    if (sb && incomingTransfersChannel) {
      try {
        sb.removeChannel(incomingTransfersChannel);
      } catch (_) {}
    }
    incomingTransfersChannel = null;
  }

  function renderIncomingTransferToast() {
    const toast = document.getElementById("cadenzaIncomingToast");
    if (!toast) return;
    if (incomingTransferQueue.length === 0) {
      toast.classList.add("hidden");
      return;
    }
    // En Modo Concierto: no interrumpir la interpretación; se mostrará al salir de Concierto
    if (document.body.classList.contains("mode-concert-active")) {
      toast.classList.add("hidden");
      return;
    }

    const current = incomingTransferQueue[0];
    const senderLabel = current._sender?.username ? `@${current._sender.username}` : "Un músico";
    const titleEl = document.getElementById("cadenzaIncomingTitle");
    const metaEl = document.getElementById("cadenzaIncomingMeta");
    const acceptBtn = document.getElementById("btnIncomingAccept");
    const dismissBtn = document.getElementById("btnIncomingDismiss");

    if (titleEl) {
      titleEl.textContent = `${senderLabel} te envió «${current.score_title}»`;
    }
    if (metaEl) {
      const sizeStr =
        typeof formatStorageBytes === "function" ? formatStorageBytes(current.file_size || 0) : "";
      const parts = [
        sizeStr,
        current.has_annotations ? "✎ Con anotaciones" : "",
        incomingTransferQueue.length > 1 ? `1 de ${incomingTransferQueue.length}` : ""
      ].filter(Boolean);
      metaEl.textContent = parts.join(" · ");
    }
    if (acceptBtn) {
      acceptBtn.disabled = incomingToastBusy;
      acceptBtn.textContent = incomingToastBusy ? "Guardando..." : "Guardar";
    }
    if (dismissBtn) {
      dismissBtn.disabled = incomingToastBusy;
    }

    toast.classList.remove("hidden");
  }

  async function acceptIncomingPdfTransfer() {
    if (incomingToastBusy || incomingTransferQueue.length === 0) return;
    const sb = getSupabaseClient();
    const item = incomingTransferQueue[0];
    if (!sb || !item) return;

    incomingToastBusy = true;
    renderIncomingTransferToast();

    try {
      // 1. Verificar cuota antes de descargar/guardar
      if (typeof checkStorageBeforePdfSave === "function" && item.file_size) {
        const preCheck = await checkStorageBeforePdfSave(item.file_size, item.score_title);
        if (!preCheck.ok) {
          throw new Error(preCheck.message);
        }
      }

      // 2. Descargar PDF desde Storage privado
      const { data: blob, error: dlErr } = await sb.storage
        .from(STORAGE_BUCKET)
        .download(item.file_path);
      if (dlErr || !blob) {
        throw new Error("El archivo ya no está disponible o expiró.");
      }

      const uint8 = new Uint8Array(await blob.arrayBuffer());
      const inspection =
        typeof inspectPdfBytesForImport === "function"
          ? await inspectPdfBytesForImport(uint8)
          : { ok: true, numPages: item.page_count || 1, thumbUrl: null };
      if (!inspection.ok) {
        throw new Error(inspection.errorMessage || "El PDF recibido está dañado.");
      }

      const contentHash =
        typeof computePdfContentHash === "function" ? await computePdfContentHash(uint8) : "";
      const inferred =
        typeof inferMusicMetadataFromFilename === "function"
          ? inferMusicMetadataFromFilename(`${item.score_title}.pdf`)
          : { composer: item.composer || "Compositor por clasificar", period: "Siglo XX", group: "Guitarra Sola", aiData: {} };

      const newId =
        typeof generateUniqueScoreId === "function" ? generateUniqueScoreId() : Date.now();
      const numPages = inspection.numPages || item.page_count || 1;
      const senderHandle = item._sender?.username ? `@${item._sender.username}` : "otro usuario";

      const newScore = {
        id: newId,
        title: item.score_title,
        clean: item.score_title,
        rawFilename: `${item.score_title}.pdf`,
        subtitle: `Recibido de ${senderHandle}`,
        composer: item.composer || inferred.composer,
        period: inferred.period,
        group: inferred.group,
        program: "Recibidos en Cadenza",
        pages: `${numPages} ${numPages === 1 ? "pág." : "págs."}`,
        pageCount: numPages,
        tuning: "PDF Real",
        raw: false,
        isRealPdf: true,
        hasPdfBlob: true,
        fileSize: uint8.byteLength,
        contentHash,
        thumbDataUrl: inspection.thumbUrl || null,
        aiData: inferred.aiData
      };

      await saveRealPdfToDb(newScore, uint8);
      scores.unshift(newScore);

      if (item.has_annotations && item.annotations_json) {
        applyIncomingAnnotationsToScore(newId, item.annotations_json);
      }

      // 3. Marcar como aceptado y limpiar archivo temporal de Storage
      await sb.from("pdf_transfers").update({ status: "accepted" }).eq("id", item.id);
      sb.storage.from(STORAGE_BUCKET).remove([item.file_path]).catch(() => {});

      incomingTransferQueue.shift();
      if (typeof refreshDynamicLibraryFilters === "function") refreshDynamicLibraryFilters();
      if (typeof renderLibrary === "function") renderLibrary();
      if (typeof renderSetlistDrawer === "function") renderSetlistDrawer();
      if (typeof refreshSettingsStorageWidget === "function") refreshSettingsStorageWidget();
      if (typeof showCadenzaToast === "function") {
        showCadenzaToast(`"${item.score_title}" guardada en tu biblioteca`, {
          actionLabel: "Abrir ahora",
          duration: 6800,
          onAction: () => {
            if (typeof openScoreById === "function") {
              openScoreById(newId, "study", 1);
            }
          }
        });
      } else if (typeof showPilotBanner === "function") {
        showPilotBanner(`✓ "${item.score_title}" guardada en tu biblioteca.`);
      }
    } catch (err) {
      if (typeof showPilotBanner === "function") {
        showPilotBanner(err?.message || "No se pudo guardar la partitura recibida.", { duration: 7500 });
      }
    } finally {
      incomingToastBusy = false;
      renderIncomingTransferToast();
    }
  }

  async function dismissIncomingPdfTransfer() {
    if (incomingToastBusy || incomingTransferQueue.length === 0) return;
    const sb = getSupabaseClient();
    const item = incomingTransferQueue.shift();
    renderIncomingTransferToast();
    if (!sb || !item) return;

    try {
      await sb.from("pdf_transfers").update({ status: "dismissed" }).eq("id", item.id);
      sb.storage.from(STORAGE_BUCKET).remove([item.file_path]).catch(() => {});
    } catch (_) {}
  }

  function handleShareCloudOptionClick(featureKey) {
    if (!currentUser || !currentProfile?.username) {
      if (typeof closeSharePdfPopover === "function") closeSharePdfPopover();
      openCadenzaAuthModal("login", () => {
        if (typeof showPilotBanner === "function") {
          showPilotBanner(`✓ Cuenta lista (@${currentProfile.username}). Vuelve a tocar Compartir para continuar.`);
        }
      });
      return;
    }

    if (featureKey === "send") {
      openShareToUserView("send");
      return;
    }

    // Fase 3: Anotaciones en vivo
    openShareToUserView("live");
  }

  // Exponer API pública limpia para app.js e index.html
  window.CadenzaCloud = {
    getClient: getSupabaseClient,
    getUser: () => currentUser,
    getProfile: () => currentProfile,
    sanitizeUsername,
    isValidUsername,
    lookupUser: lookupCadenzaUserByUsername,
    getRecentContacts: getRecentCadenzaContacts,
    rememberContact: rememberCadenzaContact
  };

  window.openCadenzaAuthModal = openCadenzaAuthModal;
  window.closeCadenzaAuthModal = closeCadenzaAuthModal;
  window.switchCadenzaAuthMode = switchCadenzaAuthMode;
  window.submitCadenzaAuthForm = submitCadenzaAuthForm;
  window.signOutCadenzaCloud = signOutCadenzaCloud;
  window.handleShareCloudOptionClick = handleShareCloudOptionClick;
  window.showSharePdfMainView = showSharePdfMainView;
  window.onShareRecipientInputChanged = onShareRecipientInputChanged;
  window.selectRecentRecipientChip = selectRecentRecipientChip;
  window.submitShareToUserForm = submitShareToUserForm;
  window.acceptIncomingPdfTransfer = acceptIncomingPdfTransfer;
  window.dismissIncomingPdfTransfer = dismissIncomingPdfTransfer;

  // ========================================================================
  // FASE 3: ANOTACIONES EN VIVO (INVITACIÓN, REALTIME BROADCAST Y RETENCIÓN)
  // ========================================================================
  function applyLiveInkColor(hexColor) {
    if (!hexColor) return;
    try {
      if (typeof setInkColor === "function") {
        setInkColor(hexColor);
      } else if (typeof inkColor !== "undefined") {
        inkColor = hexColor;
      }
    } catch (_) {}
  }

  function syncLiveViewerModeUI() {
    const isViewer = Boolean(activeLiveSession && activeLiveSession.permission === "viewer");
    document.body.classList.toggle("live-viewer-mode", isViewer);
    if (isViewer && typeof toggleToolRailCollapse === "function") {
      toggleToolRailCollapse(false);
    }
  }

  let hiddenLiveAuthorUids = new Set();
  let liveLaserMode = false;
  let liveLaserLastSentAt = 0;

  function setLiveLaserMode(nextOn) {
    liveLaserMode = Boolean(nextOn) && Boolean(activeLiveSession);
    document.body.classList.toggle("live-laser-active", liveLaserMode);
    const btn = document.getElementById("btnLiveLaserPointer");
    if (btn) btn.classList.toggle("is-active", liveLaserMode);
  }

  function toggleLiveLaserPointer() {
    if (!activeLiveSession) return;
    setLiveLaserMode(!liveLaserMode);
    if (liveLaserMode && typeof showCadenzaToast === "function") {
      const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
      showCadenzaToast(
        isEn ? "Laser pointer active · Tap or slide on the score without drawing" : "Puntero láser activo · Toca o desliza en la partitura sin rayar",
        { icon: "◎", duration: 2800 }
      );
    }
  }

  function spawnLiveLaserHaloOnPage(targetPage, normX, normY, color, label) {
    if (typeof pageNum === "undefined") return;
    const leftPg = Math.max(1, Number(pageNum) || 1);
    let container = null;
    if (Number(targetPage) === leftPg) {
      container = document.getElementById("performerPdfPaperSurface");
    } else if (Number(targetPage) === leftPg + 1) {
      const rSurf = document.getElementById("performerPdfPaperSurfaceRight");
      if (rSurf && !rSurf.classList.contains("hidden")) container = rSurf;
    }
    if (!container) return;

    const halo = document.createElement("div");
    halo.className = "live-laser-halo";
    halo.style.left = `${(Math.max(0, Math.min(1, Number(normX) || 0)) * 100).toFixed(2)}%`;
    halo.style.top = `${(Math.max(0, Math.min(1, Number(normY) || 0)) * 100).toFixed(2)}%`;
    halo.style.setProperty("--laser-color", color || "#b05a32");
    if (label) {
      const lbl = document.createElement("span");
      lbl.className = "live-laser-halo-lbl";
      lbl.textContent = String(label).slice(0, 18);
      halo.appendChild(lbl);
    }
    container.appendChild(halo);
    setTimeout(() => halo.remove(), 2200);
  }

  function handleLiveLaserPointerEvent(ev) {
    if (!liveLaserMode || !activeLiveSession) return;
    const surf = ev.target?.closest?.("#performerPdfPaperSurface, #performerPdfPaperSurfaceRight");
    if (!surf) return;
    if (ev.type === "pointermove" && ev.buttons === 0) return;

    ev.preventDefault();
    ev.stopPropagation();

    const now = performance.now();
    if (ev.type === "pointermove" && now - liveLaserLastSentAt < 90) return;
    liveLaserLastSentAt = now;

    const rect = surf.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
    const isRight = surf.id === "performerPdfPaperSurfaceRight";
    const targetPage = Math.max(1, (Number(pageNum) || 1) + (isRight ? 1 : 0));
    const myColor = activeLiveSession.myColor || LIVE_HOST_COLOR;
    const myLabel = currentProfile?.username ? `@${currentProfile.username}` : "";

    spawnLiveLaserHaloOnPage(targetPage, x, y, myColor, "");

    if (activeLiveChannel && currentUser) {
      activeLiveChannel.send({
        type: "broadcast",
        event: "laser_ping",
        payload: {
          senderId: currentUser.id,
          username: myLabel,
          page: targetPage,
          x: Number(x.toFixed(4)),
          y: Number(y.toFixed(4)),
          color: myColor
        }
      });
    }
  }

  document.addEventListener("pointerdown", handleLiveLaserPointerEvent, true);
  document.addEventListener("pointermove", handleLiveLaserPointerEvent, true);

  function toggleLiveParticipantLayerVisibility(uid) {
    const key = String(uid || "");
    if (!key) return;
    if (hiddenLiveAuthorUids.has(key)) hiddenLiveAuthorUids.delete(key);
    else hiddenLiveAuthorUids.add(key);
    renderLiveParticipantsList();
    if (typeof redrawStudyCanvas === "function") redrawStudyCanvas();
    if (typeof renderMoldLayer === "function") renderMoldLayer();
  }

  function summonLiveParticipantsToMyPage() {
    if (!activeLiveSession || activeLiveSession.role !== "host" || !activeLiveChannel) return;
    const curP = Math.max(1, Number(pageNum) || 1);
    const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
    activeLiveChannel.send({
      type: "broadcast",
      event: "summon_page",
      payload: {
        senderId: currentUser?.id,
        username: currentProfile?.username ? `@${currentProfile.username}` : "",
        page: curP
      }
    });
    toggleLiveParticipantsPopover(false);
    if (typeof showCadenzaToast === "function") {
      showCadenzaToast(
        isEn ? `All stands aligned to Page ${curP}` : `Todos los atriles alineados a la Pág. ${curP}`,
        { icon: "→", duration: 2800 }
      );
    }
  }

  function renderLiveParticipantsList() {
    const listEl = document.getElementById("cadenzaLiveParticipantsList");
    if (!listEl || !activeLiveSession) return;
    const isHost = activeLiveSession.role === "host";
    const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
    const entries = Array.isArray(activeLiveSession.participants) ? activeLiveSession.participants : [];

    const rows = [
      {
        uid: currentUser?.id || "me",
        username: currentProfile?.username || "tú",
        color: activeLiveSession.myColor,
        role: activeLiveSession.role,
        permission: activeLiveSession.permission || "editor",
        page: typeof pageNum === "number" ? pageNum : 1,
        isSelf: true
      },
      ...entries.filter((p) => p && p.uid !== currentUser?.id)
    ];

    const eyeOnSvg = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7-11-7-11-7z"/><circle cx="12" cy="12" r="3"/></svg>`;
    const eyeOffSvg = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/></svg>`;

    const rowsHtml = rows
      .map((p) => {
        const layerKey = p.isSelf ? "me" : String(p.uid);
        const isHidden = hiddenLiveAuthorUids.has(layerKey);
        const handle = p.isSelf ? `@${p.username} (${isEn ? "You" : "Tú"})` : `@${p.username || (isEn ? "musician" : "músico")}`;
        const roleLabel =
          p.role === "host"
            ? (isEn ? "Host" : "Anfitrión")
            : p.permission === "viewer"
            ? (isEn ? "Viewer" : "Espectador")
            : (isEn ? "Editor" : "Editor");
        const toggleBtn =
          isHost && !p.isSelf
            ? `<button type="button" class="cadenza-live-role-toggle-btn" onclick="toggleParticipantRoleInLive('${p.uid}')">${
                p.permission === "viewer" ? (isEn ? "Allow edit" : "Dar edición") : (isEn ? "View only" : "Solo ver")
              }</button>`
            : "";
        const eyeBtn = `<button type="button" class="cadenza-live-eye-btn ${isHidden ? "is-hidden-layer" : ""}" onclick="toggleLiveParticipantLayerVisibility('${layerKey}')" title="${isHidden ? (isEn ? "Show annotations" : "Mostrar anotaciones") : (isEn ? "Hide annotations" : "Ocultar anotaciones")}">${isHidden ? eyeOffSvg : eyeOnSvg}</button>`;
        return `
          <div class="cadenza-live-part-row">
            <div class="cadenza-live-part-id">
              <span class="cadenza-live-part-dot" style="background:${p.color || LIVE_GUEST_COLOR}"></span>
              <div style="min-width:0">
                <div class="cadenza-live-part-name">${handle}</div>
                <div class="cadenza-live-part-meta">${roleLabel} · ${isEn ? "P." : "Pág."} ${p.page || 1}</div>
              </div>
            </div>
            <div class="cadenza-live-part-actions">
              ${eyeBtn}
              ${toggleBtn}
            </div>
          </div>
        `;
      })
      .join("");

    const summonHtml = isHost
      ? `<div class="cadenza-live-summon-bar">
          <button type="button" class="cadenza-live-summon-btn" onclick="summonLiveParticipantsToMyPage()">
            ${isEn ? `Bring everyone to my page (P. ${typeof pageNum === "number" ? pageNum : 1})` : `Traer a todos a mi página (Pág. ${typeof pageNum === "number" ? pageNum : 1})`}
          </button>
        </div>`
      : "";

    listEl.innerHTML = `${rowsHtml}${summonHtml}`;
  }

  function toggleLiveParticipantsPopover(forceState) {
    if (forceState && typeof forceState.stopPropagation === "function") {
      forceState.stopPropagation();
    }
    const pop = document.getElementById("cadenzaLiveParticipantsPopover");
    if (!pop || !activeLiveSession) return;
    const shouldOpen =
      typeof forceState === "boolean" ? forceState : pop.classList.contains("hidden");
    pop.classList.toggle("hidden", !shouldOpen);
    if (shouldOpen) renderLiveParticipantsList();
  }

  function toggleLiveFollowHost() {
    if (!activeLiveSession || activeLiveSession.role === "host") return;
    activeLiveSession.followHostPage = !activeLiveSession.followHostPage;
    renderLiveSessionPill();
    if (activeLiveSession.followHostPage && activeLiveSession.hostPage) {
      if (typeof pageNum !== "undefined" && typeof renderActiveScorePage === "function") {
        pageNum = Math.max(1, Number(activeLiveSession.hostPage) || 1);
        renderActiveScorePage();
      }
    }
    if (typeof showCadenzaToast === "function") {
      showCadenzaToast(
        activeLiveSession.followHostPage
          ? "Siguiendo la página del anfitrión"
          : "Navegación de página independiente",
        { duration: 2400 }
      );
    }
  }

  function openInviteMoreToLiveSession(e) {
    if (e) e.stopPropagation();
    if (!activeLiveSession || activeLiveSession.role !== "host") return;
    toggleLiveParticipantsPopover(false);
    const anchor = document.getElementById("btnLiveInviteMore");
    if (typeof openSharePdfPopover === "function") {
      openSharePdfPopover(null, activeLiveSession.scoreId, anchor?.getBoundingClientRect() || null, "below");
      openShareToUserView("live");
    }
  }

  async function toggleParticipantRoleInLive(targetUserId) {
    if (!activeLiveSession || activeLiveSession.role !== "host" || !targetUserId) return;
    const list = Array.isArray(activeLiveSession.participants) ? activeLiveSession.participants : [];
    const target = list.find((p) => p.uid === targetUserId);
    if (!target) return;
    const nextPerm = target.permission === "viewer" ? "editor" : "viewer";
    target.permission = nextPerm;
    renderLiveParticipantsList();

    const sb = getSupabaseClient();
    if (sb) {
      sb.from("live_session_participants")
        .update({ role: nextPerm })
        .eq("session_id", activeLiveSession.id)
        .eq("user_id", targetUserId)
        .then(() => {})
        .catch(() => {});
    }
    if (activeLiveChannel) {
      activeLiveChannel.send({
        type: "broadcast",
        event: "role_change",
        payload: { senderId: currentUser?.id, targetUserId, newPermission: nextPerm }
      });
    }
    if (typeof showCadenzaToast === "function") {
      showCadenzaToast(
        `@${target.username || "usuario"} ahora es ${nextPerm === "viewer" ? "Espectador" : "Editor"}`,
        { duration: 2600 }
      );
    }
  }

  function renderLiveSessionPill() {
    const pill = document.getElementById("cadenzaLivePill");
    if (!pill) return;
    if (!activeLiveSession) {
      pill.classList.add("hidden");
      document.getElementById("cadenzaLiveParticipantsPopover")?.classList.add("hidden");
      syncLiveViewerModeUI();
      return;
    }

    syncLiveViewerModeUI();

    const dot = document.getElementById("cadenzaLivePillDot");
    const textEl = document.getElementById("cadenzaLivePillText");
    const legendEl = document.getElementById("cadenzaLiveLegend");
    const followBtn = document.getElementById("btnLiveFollowHost");
    const inviteBtn = document.getElementById("btnLiveInviteMore");
    const endBtn = document.getElementById("btnLiveEndSession");

    const remoteList = (activeLiveSession.participants || []).filter((p) => p && p.uid !== currentUser?.id);
    const totalOnline = 1 + remoteList.length;
    const isHost = activeLiveSession.role === "host";
    const isViewer = activeLiveSession.permission === "viewer";

    if (dot) dot.classList.toggle("is-waiting", remoteList.length === 0);
    if (textEl) {
      if (isViewer) {
        textEl.textContent =
          remoteList.length > 0
            ? `👁 Espectador · ${totalOnline} en sala`
            : "👁 Espectador · Conectando…";
      } else if (remoteList.length === 0) {
        const partnerHandle = activeLiveSession.partnerProfile?.username
          ? `@${activeLiveSession.partnerProfile.username}`
          : "invitados";
        textEl.textContent = `Esperando a ${partnerHandle}…`;
      } else if (remoteList.length === 1) {
        const p = remoteList[0];
        textEl.textContent = `@${p.username || "compañero"} · Pág. ${p.page || 1}`;
      } else {
        textEl.textContent = `En vivo · ${totalOnline} músicos`;
      }
    }

    if (legendEl) {
      const swatches = [
        { color: activeLiveSession.myColor, title: "Tu color" },
        ...remoteList.slice(0, 4).map((p) => ({
          color: p.color || LIVE_GUEST_COLOR,
          title: `@${p.username || "músico"}`
        }))
      ];
      legendEl.innerHTML = swatches
        .map((s) => `<span class="cadenza-live-swatch" style="background:${s.color}" title="${s.title}"></span>`)
        .join("");
    }

    if (followBtn) {
      followBtn.classList.toggle("hidden", isHost);
      followBtn.classList.toggle("active", Boolean(activeLiveSession.followHostPage));
      followBtn.textContent = activeLiveSession.followHostPage ? "✓ Siguiendo" : "Seguir pág.";
    }
    if (inviteBtn) {
      inviteBtn.classList.toggle("hidden", !isHost);
    }
    if (endBtn) {
      endBtn.textContent = isHost ? "Finalizar" : "Salir";
    }

    pill.classList.remove("hidden");
    const pop = document.getElementById("cadenzaLiveParticipantsPopover");
    if (pop && !pop.classList.contains("hidden")) {
      renderLiveParticipantsList();
    }
  }

  function clearRemoteLiveStrokeBuffer(strokeId = null) {
    if (strokeId) {
      remoteLiveStrokesBuffer.delete(strokeId);
      const t = remoteLiveStrokeTimers.get(strokeId);
      if (t) clearTimeout(t);
      remoteLiveStrokeTimers.delete(strokeId);
      if (typeof window.clearRemoteLiveStrokeProgress === "function") {
        window.clearRemoteLiveStrokeProgress(strokeId);
      }
      return;
    }
    remoteLiveStrokesBuffer.clear();
    remoteLiveStrokeTimers.forEach((t) => clearTimeout(t));
    remoteLiveStrokeTimers.clear();
    if (typeof window.clearRemoteLiveStrokeProgress === "function") {
      window.clearRemoteLiveStrokeProgress(null);
    }
  }

  function teardownActiveLiveChannel() {
    const sb = getSupabaseClient();
    if (sb && activeLiveChannel) {
      try {
        sb.removeChannel(activeLiveChannel);
      } catch (_) {}
    }
    activeLiveChannel = null;
    localStrokeStreamState.id = null;
    localStrokeStreamState.sentCount = 0;
    localStrokeStreamState.lastSentAt = 0;
    clearRemoteLiveStrokeBuffer(null);
  }

  function collectLiveSessionLocalSnapshot(session) {
    if (!session) return { strokes: [], molds: [] };
    const prefix = `${Number(session.scoreId)}:`;
    const strokes = [];
    const molds = [];

    if (typeof studyPageStrokes === "object" && studyPageStrokes) {
      Object.keys(studyPageStrokes).forEach((k) => {
        if (!k.startsWith(prefix)) return;
        const p = Number(k.slice(prefix.length)) || 1;
        (studyPageStrokes[k] || []).forEach((s) => {
          if (s && s.liveSessionId === session.id && s.liveAuthor === "me") {
            strokes.push({ page: p, stroke: s });
          }
        });
      });
    }

    if (typeof studyPageMoldItems === "object" && studyPageMoldItems) {
      Object.keys(studyPageMoldItems).forEach((k) => {
        if (!k.startsWith(prefix)) return;
        const p = Number(k.slice(prefix.length)) || 1;
        (studyPageMoldItems[k] || []).forEach((m) => {
          if (m && m.liveSessionId === session.id && m.liveAuthor === "me") {
            molds.push({ page: p, item: m });
          }
        });
      });
    }

    return { strokes, molds };
  }

  function applyRemoteLiveStrokeAdd(page, strokeData) {
    if (!activeLiveSession || !strokeData) return;
    if (strokeData.id) {
      clearRemoteLiveStrokeBuffer(strokeData.id);
    }
    const pNum = Math.max(1, Number(page) || 1);
    const key = `${activeLiveSession.scoreId}:${pNum}`;
    if (!studyPageStrokes[key]) studyPageStrokes[key] = [];

    const isOriginallyMine =
      strokeData.originalAuthorUid && currentUser && strokeData.originalAuthorUid === currentUser.id;
    const incoming = {
      ...strokeData,
      id: strokeData.id || `rst-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      color: strokeData.color || (isOriginallyMine ? activeLiveSession.myColor : activeLiveSession.partnerColor),
      liveSessionId: activeLiveSession.id,
      liveAuthor: isOriginallyMine ? "me" : "partner",
      originalAuthorUid: strokeData.originalAuthorUid || activeLiveSession.partnerProfile?.id || null
    };

    if (studyPageStrokes[key].some((s) => s.id === incoming.id)) return;
    studyPageStrokes[key].push(incoming);
    if (typeof persistStudyAnnotationsToStorage === "function") persistStudyAnnotationsToStorage();
    if (typeof activeScore !== "undefined" && activeScore && Number(activeScore.id) === Number(activeLiveSession.scoreId)) {
      if (typeof redrawStudyCanvas === "function") redrawStudyCanvas();
    }
  }

  function applyRemoteLiveStrokeRemove(page, strokeId) {
    if (!activeLiveSession || !strokeId) return;
    const pNum = Math.max(1, Number(page) || 1);
    const key = `${activeLiveSession.scoreId}:${pNum}`;
    const list = studyPageStrokes[key];
    if (!Array.isArray(list)) return;
    const next = list.filter((s) => s.id !== strokeId);
    if (next.length !== list.length) {
      studyPageStrokes[key] = next;
      if (typeof persistStudyAnnotationsToStorage === "function") persistStudyAnnotationsToStorage();
      if (typeof activeScore !== "undefined" && activeScore && Number(activeScore.id) === Number(activeLiveSession.scoreId)) {
        if (typeof redrawStudyCanvas === "function") redrawStudyCanvas();
      }
    }
  }

  function applyRemoteLiveMoldAdd(page, moldData) {
    if (!activeLiveSession || !moldData || !moldData.id) return;
    const pNum = Math.max(1, Number(page) || 1);
    const key = `${activeLiveSession.scoreId}:${pNum}`;
    if (!studyPageMoldItems[key]) studyPageMoldItems[key] = [];

    const isOriginallyMine =
      moldData.originalAuthorUid && currentUser && moldData.originalAuthorUid === currentUser.id;
    const incoming = {
      ...moldData,
      color: moldData.color || (isOriginallyMine ? activeLiveSession.myColor : activeLiveSession.partnerColor),
      liveSessionId: activeLiveSession.id,
      liveAuthor: isOriginallyMine ? "me" : "partner",
      originalAuthorUid: moldData.originalAuthorUid || activeLiveSession.partnerProfile?.id || null
    };

    const idx = studyPageMoldItems[key].findIndex((m) => m.id === incoming.id);
    if (idx !== -1) studyPageMoldItems[key][idx] = incoming;
    else studyPageMoldItems[key].push(incoming);

    if (typeof persistStudyAnnotationsToStorage === "function") persistStudyAnnotationsToStorage();
    if (typeof activeScore !== "undefined" && activeScore && Number(activeScore.id) === Number(activeLiveSession.scoreId)) {
      if (typeof renderMoldLayer === "function") renderMoldLayer();
    }
  }

  function applyRemoteLiveMoldRemove(page, moldId) {
    if (!activeLiveSession || !moldId) return;
    const pNum = Math.max(1, Number(page) || 1);
    const key = `${activeLiveSession.scoreId}:${pNum}`;
    const list = studyPageMoldItems[key];
    if (!Array.isArray(list)) return;
    const next = list.filter((m) => m.id !== moldId);
    if (next.length !== list.length) {
      studyPageMoldItems[key] = next;
      if (typeof persistStudyAnnotationsToStorage === "function") persistStudyAnnotationsToStorage();
      if (typeof activeScore !== "undefined" && activeScore && Number(activeScore.id) === Number(activeLiveSession.scoreId)) {
        if (typeof renderMoldLayer === "function") renderMoldLayer();
      }
    }
  }

  function connectActiveLiveChannel(session) {
    const sb = getSupabaseClient();
    if (!sb || !session || !currentUser) return;
    teardownActiveLiveChannel();

    const ch = sb.channel(`cadenza-live-${session.id}`, {
      config: {
        broadcast: { self: false },
        presence: { key: currentUser.id }
      }
    });

    ch.on("broadcast", { event: "stroke_progress" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      const sid = payload.id;
      if (!sid) return;
      let existing = remoteLiveStrokesBuffer.get(sid);
      if (!existing) {
        existing = {
          id: sid,
          tool: payload.tool || "pen",
          color: payload.color || activeLiveSession.partnerColor,
          baseWidth: Number(payload.baseWidth) || 2.2,
          opacity: Number(payload.opacity) || 1,
          refX: Number(payload.refX) || 0,
          refY: Number(payload.refY) || 0,
          refW: Number(payload.refW) || 0,
          refH: Number(payload.refH) || 0,
          points: []
        };
        remoteLiveStrokesBuffer.set(sid, existing);
      }
      if (Array.isArray(payload.pointsDelta) && payload.pointsDelta.length > 0) {
        for (let i = 0; i < payload.pointsDelta.length; i++) {
          existing.points.push(payload.pointsDelta[i]);
        }
      }
      if (typeof window.applyRemoteLiveStrokeProgress === "function") {
        window.applyRemoteLiveStrokeProgress(payload.page || 1, existing);
      }
      const prevTimer = remoteLiveStrokeTimers.get(sid);
      if (prevTimer) clearTimeout(prevTimer);
      remoteLiveStrokeTimers.set(
        sid,
        setTimeout(() => clearRemoteLiveStrokeBuffer(sid), 4500)
      );
    });

    ch.on("broadcast", { event: "stroke_add" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      applyRemoteLiveStrokeAdd(payload.page, payload.stroke);
    });

    ch.on("broadcast", { event: "stroke_remove" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      applyRemoteLiveStrokeRemove(payload.page, payload.strokeId);
    });

    ch.on("broadcast", { event: "mold_add" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      applyRemoteLiveMoldAdd(payload.page, payload.item);
    });

    ch.on("broadcast", { event: "mold_remove" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      applyRemoteLiveMoldRemove(payload.page, payload.moldId);
    });

    ch.on("broadcast", { event: "page_change" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      const nextP = Math.max(1, Number(payload.page) || 1);
      activeLiveSession.partnerPage = nextP;
      if (Array.isArray(activeLiveSession.participants)) {
        const entry = activeLiveSession.participants.find((p) => p.uid === payload.senderId);
        if (entry) entry.page = nextP;
      }
      if (payload.isHost) {
        activeLiveSession.hostPage = nextP;
        if (activeLiveSession.role !== "host" && activeLiveSession.followHostPage) {
          if (typeof pageNum !== "undefined" && pageNum !== nextP && typeof renderActiveScorePage === "function") {
            pageNum = nextP;
            renderActiveScorePage();
          }
        }
      }
      renderLiveSessionPill();
    });

    ch.on("broadcast", { event: "summon_page" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      const nextP = Math.max(1, Number(payload.page) || 1);
      activeLiveSession.hostPage = nextP;
      if (typeof pageNum !== "undefined" && typeof renderActiveScorePage === "function") {
        pageNum = nextP;
        renderActiveScorePage();
      }
      if (typeof showCadenzaToast === "function") {
        const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
        const who = payload.username || (isEn ? "Host" : "El anfitrión");
        showCadenzaToast(
          isEn ? `${who} brought you to Page ${nextP}` : `${who} te llevó a la Pág. ${nextP}`,
          { icon: "→", duration: 3000 }
        );
      }
    });

    ch.on("broadcast", { event: "laser_ping" }, ({ payload }) => {
      if (!activeLiveSession || !payload || payload.senderId === currentUser?.id) return;
      spawnLiveLaserHaloOnPage(payload.page, payload.x, payload.y, payload.color, payload.username || "");
    });

    ch.on("broadcast", { event: "role_change" }, ({ payload }) => {
      if (!activeLiveSession || !payload) return;
      if (payload.targetUserId === currentUser?.id) {
        const nextPerm = payload.newPermission === "viewer" ? "viewer" : "editor";
        activeLiveSession.permission = nextPerm;
        if (nextPerm === "viewer") {
          activeLiveSession.followHostPage = true;
        }
        syncLiveViewerModeUI();
        renderLiveSessionPill();
        ch.track({
          uid: currentUser.id,
          username: currentProfile?.username || "",
          role: activeLiveSession.role,
          permission: activeLiveSession.permission,
          color: activeLiveSession.myColor,
          page: typeof pageNum !== "undefined" ? pageNum : 1
        }).catch(() => {});
        if (typeof showCadenzaToast === "function") {
          showCadenzaToast(
            nextPerm === "viewer"
              ? "El anfitrión activó tu Modo Espectador (solo lectura)"
              : "El anfitrión te dio permiso de edición",
            { icon: nextPerm === "viewer" ? "👁" : "✎", duration: 3600 }
          );
        }
      } else if (Array.isArray(activeLiveSession.participants)) {
        const target = activeLiveSession.participants.find((p) => p.uid === payload.targetUserId);
        if (target) target.permission = payload.newPermission === "viewer" ? "viewer" : "editor";
        renderLiveSessionPill();
      }
    });

    ch.on("broadcast", { event: "sync_request" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      const snap = collectLiveSessionLocalSnapshot(activeLiveSession);
      ch.send({
        type: "broadcast",
        event: "sync_snapshot",
        payload: { senderId: currentUser.id, strokes: snap.strokes, molds: snap.molds }
      });
    });

    ch.on("broadcast", { event: "sync_snapshot" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      // Reconciliar trazos/sellos borrados por el compañero mientras estuvimos desconectados
      const incomingStrokeIds = new Set((payload.strokes || []).map((e) => e?.stroke?.id).filter(Boolean));
      const incomingMoldIds = new Set((payload.molds || []).map((e) => e?.item?.id).filter(Boolean));
      const scorePrefix = `${activeLiveSession.scoreId}:`;
      let removedAny = false;
      if (typeof studyPageStrokes === "object" && studyPageStrokes) {
        Object.keys(studyPageStrokes).forEach((k) => {
          if (!k.startsWith(scorePrefix) || !Array.isArray(studyPageStrokes[k])) return;
          const before = studyPageStrokes[k].length;
          studyPageStrokes[k] = studyPageStrokes[k].filter((st) => {
            if (!st || st.liveSessionId !== activeLiveSession.id || st.liveAuthor !== "partner") return true;
            if (payload.senderId && st.originalAuthorUid && st.originalAuthorUid !== payload.senderId) return true;
            return incomingStrokeIds.has(st.id);
          });
          if (studyPageStrokes[k].length !== before) removedAny = true;
        });
      }
      if (typeof studyPageMoldItems === "object" && studyPageMoldItems) {
        Object.keys(studyPageMoldItems).forEach((k) => {
          if (!k.startsWith(scorePrefix) || !Array.isArray(studyPageMoldItems[k])) return;
          const before = studyPageMoldItems[k].length;
          studyPageMoldItems[k] = studyPageMoldItems[k].filter((m) => {
            if (!m || m.liveSessionId !== activeLiveSession.id || m.liveAuthor !== "partner") return true;
            if (payload.senderId && m.originalAuthorUid && m.originalAuthorUid !== payload.senderId) return true;
            return incomingMoldIds.has(m.id);
          });
          if (studyPageMoldItems[k].length !== before) removedAny = true;
        });
      }
      (payload.strokes || []).forEach((entry) => applyRemoteLiveStrokeAdd(entry.page, entry.stroke));
      (payload.molds || []).forEach((entry) => applyRemoteLiveMoldAdd(entry.page, entry.item));
      if (removedAny) {
        if (typeof redrawStudyCanvas === "function") redrawStudyCanvas();
        if (typeof renderMoldLayer === "function") renderMoldLayer();
        if (typeof persistStudyAnnotationsToStorage === "function") persistStudyAnnotationsToStorage();
      }
    });

    ch.on("broadcast", { event: "session_declined" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      const declinerName = payload?.username
        ? `@${payload.username}`
        : activeLiveSession.partnerProfile?.username
        ? `@${activeLiveSession.partnerProfile.username}`
        : "El invitado";
      const otherConnected = (activeLiveSession.participants || []).filter(
        (p) => p.uid !== currentUser?.id && p.uid !== payload?.senderId
      ).length;
      if (payload?.isMultiUser || otherConnected > 0) {
        if (typeof showPilotBanner === "function") {
          showPilotBanner(`${declinerName} no puede unirse a la sala en este momento.`, { duration: 3800 });
        }
        return;
      }
      finalizeLiveSessionLocally(false);
      if (typeof showPilotBanner === "function") {
        showPilotBanner(`${declinerName} no puede unirse a Anotaciones en vivo en este momento.`);
      }
    });

    ch.on("broadcast", { event: "session_ended" }, ({ payload }) => {
      if (!activeLiveSession || payload?.senderId === currentUser?.id) return;
      openLiveSessionEndModal("El compañero finalizó la sesión.");
    });

    ch.on("presence", { event: "sync" }, () => {
      if (!activeLiveSession) return;
      const state = ch.presenceState();
      const prevIds = new Set((activeLiveSession.participants || []).map((p) => p.uid));
      const nextParticipants = [];

      Object.keys(state).forEach((key) => {
        const entries = state[key];
        if (!Array.isArray(entries) || entries.length === 0) return;
        const meta = entries[0] || {};
        const uid = meta.uid || key;
        if (uid === currentUser?.id) return;
        const item = {
          uid,
          username: meta.username || "músico",
          role: meta.role || "guest",
          permission: meta.permission || "editor",
          color: meta.color || activeLiveSession.partnerColor || LIVE_GUEST_COLOR,
          page: Number(meta.page) || 1
        };
        nextParticipants.push(item);
        if (item.role === "host") {
          activeLiveSession.hostPage = item.page;
        }
      });

      const newlyJoined = nextParticipants.filter((p) => !prevIds.has(p.uid));
      activeLiveSession.participants = nextParticipants;
      activeLiveSession.partnerOnline = nextParticipants.length > 0;
      if (nextParticipants.length > 0) {
        activeLiveSession.partnerPage = nextParticipants[0].page || 1;
      }
      renderLiveSessionPill();

      if (newlyJoined.length > 0 && typeof showCadenzaToast === "function") {
        const joined = newlyJoined[0];
        const roleTag = joined.permission === "viewer" ? " (Espectador)" : "";
        showCadenzaToast(`@${joined.username}${roleTag} se unió a la sesión`, { icon: "●", duration: 3200 });
      }
    });

    ch.subscribe(async (status) => {
      if (status === "SUBSCRIBED" && activeLiveSession) {
        try {
          await ch.track({
            uid: currentUser.id,
            username: currentProfile?.username || "",
            role: activeLiveSession.role || "guest",
            permission: activeLiveSession.permission || "editor",
            color: activeLiveSession.myColor || LIVE_HOST_COLOR,
            page: typeof pageNum !== "undefined" ? pageNum : 1
          });
          ch.send({
            type: "broadcast",
            event: "sync_request",
            payload: { senderId: currentUser.id }
          });
        } catch (_) {}
      }
    });

    activeLiveChannel = ch;
    renderLiveSessionPill();
  }

  async function inviteAdditionalParticipantToActiveSession(recipientProfile, role = "editor") {
    const sb = getSupabaseClient();
    if (!sb || !currentUser || !activeLiveSession || activeLiveSession.role !== "host" || !recipientProfile) {
      return;
    }
    const perm = role === "viewer" ? "viewer" : "editor";
    const idx = Number(activeLiveSession.invitedCount || 1);
    const assignedColor = LIVE_PARTICIPANT_PALETTE[idx % LIVE_PARTICIPANT_PALETTE.length];

    setShareLookupFeedback("Enviando invitación a la sala...");
    const { error } = await sb.from("live_session_participants").upsert(
      {
        session_id: activeLiveSession.id,
        host_id: currentUser.id,
        user_id: recipientProfile.id,
        role: perm,
        color: assignedColor,
        status: "invited"
      },
      { onConflict: "session_id,user_id" }
    );
    if (error) {
      throw new Error(error.message || "No se pudo invitar a este usuario.");
    }
    activeLiveSession.invitedCount = idx + 1;
    rememberCadenzaContact(recipientProfile);
    if (typeof closeSharePdfPopover === "function") closeSharePdfPopover();
    if (typeof showCadenzaToast === "function") {
      showCadenzaToast(
        `Invitación enviada a @${recipientProfile.username} (${perm === "viewer" ? "Espectador" : "Editor"})`,
        { icon: perm === "viewer" ? "👁" : "✎", duration: 3600 }
      );
    }
  }

  async function startLiveSessionAsHost(targetScore, recipientProfile, guestRole = "editor") {
    const sb = getSupabaseClient();
    if (!sb || !currentUser || !targetScore || !recipientProfile) return;

    if (activeLiveSession) {
      setShareLookupFeedback("Ya tienes una sesión de Anotaciones en vivo activa. Finalízala primero.", true);
      return;
    }

    const perm = guestRole === "viewer" ? "viewer" : "editor";
    const firstGuestColor = LIVE_PARTICIPANT_PALETTE[0] || LIVE_GUEST_COLOR;
    setShareLookupFeedback("Preparando sesión en vivo...");

    const pdfBytes =
      targetScore.pdfBytes ||
      (typeof loadRealPdfBytesFromDb === "function"
        ? await loadRealPdfBytesFromDb(targetScore.id)
        : null);

    if (!pdfBytes || pdfBytes.byteLength === 0) {
      throw new Error("No se encontró el archivo PDF en este dispositivo.");
    }

    const safeFileSlug = String(targetScore.clean || targetScore.title || "partitura")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-zA-Z0-9._-]+/g, "_")
      .slice(0, 64);
    const storagePath = `${currentUser.id}/${recipientProfile.id}/live_${Date.now()}_${safeFileSlug || "partitura"}.pdf`;

    const { error: uploadErr } = await sb.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, new Blob([pdfBytes], { type: "application/pdf" }), {
        contentType: "application/pdf",
        upsert: false
      });

    if (uploadErr) {
      throw new Error(uploadErr.message || "No se pudo subir el PDF para la sesión.");
    }

    const joinCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let generatedJoinCode = "";
    for (let i = 0; i < 6; i++) {
      generatedJoinCode += joinCodeAlphabet[Math.floor(Math.random() * joinCodeAlphabet.length)];
    }

    const { data: created, error: insertErr } = await sb
      .from("live_sessions")
      .insert({
        host_id: currentUser.id,
        guest_id: recipientProfile.id,
        score_title: targetScore.clean || targetScore.title || "Partitura",
        composer: targetScore.composer || "",
        file_path: storagePath,
        file_size: pdfBytes.byteLength,
        page_count: targetScore.pageCount || 1,
        host_color: LIVE_HOST_COLOR,
        guest_color: LIVE_GUEST_COLOR,
        join_code: generatedJoinCode,
        status: "invited"
      })
      .select("*")
      .single();

    if (insertErr || !created) {
      sb.storage.from(STORAGE_BUCKET).remove([storagePath]).catch(() => {});
      throw new Error(insertErr?.message || "No se pudo crear la invitación en vivo.");
    }

    // Registrar también al primer invitado en live_session_participants con su rol (editor/viewer)
    try {
      await sb
        .from("live_session_participants")
        .upsert(
          {
            session_id: created.id,
            host_id: currentUser.id,
            user_id: recipientProfile.id,
            role: perm,
            color: firstGuestColor,
            status: "invited"
          },
          { onConflict: "session_id,user_id" }
        );
    } catch (_) {}

    rememberCadenzaContact(recipientProfile);
    if (typeof closeSharePdfPopover === "function") closeSharePdfPopover();

    const prevColor = typeof inkColor !== "undefined" ? inkColor : "#1b1c1f";
    hiddenLiveAuthorUids.clear();
    activeLiveSession = {
      id: created.id,
      joinCode: created.join_code || generatedJoinCode,
      startedAt: Date.now(),
      role: "host",
      permission: "editor",
      scoreId: Number(targetScore.id),
      scoreTitle: created.score_title,
      filePath: created.file_path,
      myColor: created.host_color || LIVE_HOST_COLOR,
      partnerColor: firstGuestColor,
      partnerProfile: recipientProfile,
      partnerOnline: false,
      partnerPage: 1,
      hostPage: typeof pageNum === "number" ? pageNum : 1,
      followHostPage: false,
      participants: [],
      invitedCount: 1,
      prevInkColor: prevColor
    };

    applyLiveInkColor(activeLiveSession.myColor);

    if (typeof openScoreById === "function") {
      await openScoreById(targetScore.id, "study", typeof pageNum === "number" ? pageNum : 1);
    }

    connectActiveLiveChannel(activeLiveSession);
    if (typeof showCadenzaToast === "function") {
      showCadenzaToast(
        `Invitación enviada a @${recipientProfile.username} (${perm === "viewer" ? "Espectador" : "Editor"})`,
        { icon: "●", duration: 4000 }
      );
    }
  }

  async function enqueueLiveInvite(row, participantMeta = null) {
    if (!row || !row.id) return;
    if (row.status === "ended" || row.status === "declined") return;
    if (activeLiveSession && activeLiveSession.id === row.id) return;
    const existing = liveInviteQueue.find((i) => i.id === row.id);
    if (existing) {
      if (participantMeta) {
        existing._participantId = participantMeta.id || existing._participantId;
        existing._participantRole = participantMeta.role || existing._participantRole || "editor";
        existing._participantColor = participantMeta.color || existing._participantColor;
        renderLiveInviteToast();
      }
      return;
    }
    const host = await resolveSenderProfile(row.host_id);
    liveInviteQueue.push({
      ...row,
      _host: host,
      _participantId: participantMeta?.id || null,
      _participantRole: participantMeta?.role || "editor",
      _participantColor: participantMeta?.color || row.guest_color || LIVE_GUEST_COLOR
    });
    renderLiveInviteToast();
  }

  async function enqueueLiveInviteFromParticipantRow(partRow) {
    const sb = getSupabaseClient();
    if (!sb || !partRow || partRow.status !== "invited" || !partRow.session_id) return;
    try {
      const { data: sessionRow, error } = await sb
        .from("live_sessions")
        .select("*")
        .eq("id", partRow.session_id)
        .single();
      if (!error && sessionRow) {
        await enqueueLiveInvite(sessionRow, partRow);
      }
    } catch (_) {}
  }

  async function fetchPendingLiveInvites() {
    const sb = getSupabaseClient();
    if (!sb || !currentUser) return;
    try {
      const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString();
      // 1. Invitaciones multiusuario desde live_session_participants
      const { data: partRows } = await sb
        .from("live_session_participants")
        .select("*")
        .eq("user_id", currentUser.id)
        .eq("status", "invited")
        .gte("created_at", thirtyMinAgo)
        .order("created_at", { ascending: false })
        .limit(8);
      if (Array.isArray(partRows)) {
        for (const pr of partRows) {
          await enqueueLiveInviteFromParticipantRow(pr);
        }
      }

      // 2. Retrocompatibilidad con live_sessions directas
      const { data, error } = await sb
        .from("live_sessions")
        .select("*")
        .eq("guest_id", currentUser.id)
        .eq("status", "invited")
        .gte("created_at", thirtyMinAgo)
        .order("created_at", { ascending: false })
        .limit(5);
      if (!error && Array.isArray(data)) {
        for (const row of data) {
          await enqueueLiveInvite(row);
        }
      }
    } catch (_) {}
  }

  function startLiveInvitesSubscription() {
    const sb = getSupabaseClient();
    if (!sb || !currentUser) return;
    stopLiveInvitesSubscription();

    liveInvitesChannel = sb
      .channel(`cadenza-live-invites-${currentUser.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "live_sessions",
          filter: `guest_id=eq.${currentUser.id}`
        },
        (payload) => {
          if (payload?.new) {
            enqueueLiveInvite(payload.new);
          }
        }
      )
      .subscribe();

    liveParticipantsChannel = sb
      .channel(`cadenza-live-part-invites-${currentUser.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "live_session_participants",
          filter: `user_id=eq.${currentUser.id}`
        },
        (payload) => {
          if (payload?.new) {
            enqueueLiveInviteFromParticipantRow(payload.new);
          }
        }
      )
      .subscribe();
  }

  function stopLiveInvitesSubscription() {
    const sb = getSupabaseClient();
    if (sb && liveInvitesChannel) {
      try {
        sb.removeChannel(liveInvitesChannel);
      } catch (_) {}
    }
    if (sb && liveParticipantsChannel) {
      try {
        sb.removeChannel(liveParticipantsChannel);
      } catch (_) {}
    }
    liveInvitesChannel = null;
    liveParticipantsChannel = null;
  }

  function renderLiveInviteToast() {
    const toast = document.getElementById("cadenzaLiveInviteToast");
    if (!toast) return;
    if (liveInviteQueue.length === 0 || document.body.classList.contains("mode-concert-active")) {
      toast.classList.add("hidden");
      return;
    }

    const item = liveInviteQueue[0];
    const hostHandle = item._host?.username ? `@${item._host.username}` : "Un músico";
    const titleEl = document.getElementById("cadenzaLiveInviteTitle");
    const metaEl = document.getElementById("cadenzaLiveInviteMeta");
    const acceptBtn = document.getElementById("btnLiveInviteAccept");
    const declineBtn = document.getElementById("btnLiveInviteDecline");

    if (titleEl) {
      titleEl.textContent = `${hostHandle} te invita a Anotaciones en vivo`;
    }
    if (metaEl) {
      const sizeStr =
        typeof formatStorageBytes === "function" && item.file_size
          ? ` · ${formatStorageBytes(item.file_size)}`
          : "";
      const roleBadge = item._participantRole === "viewer" ? " · 👁 Espectador" : " · ✎ Editor";
      metaEl.textContent = `«${item.score_title}»${roleBadge}${sizeStr}`;
    }
    if (acceptBtn) {
      acceptBtn.disabled = liveInviteBusy;
      acceptBtn.textContent = liveInviteBusy ? "Abriendo..." : "Unirse";
    }
    if (declineBtn) {
      declineBtn.disabled = liveInviteBusy;
    }

    toast.classList.remove("hidden");
  }

  async function acceptLiveSessionInvite() {
    if (liveInviteBusy || liveInviteQueue.length === 0) return;
    const sb = getSupabaseClient();
    const item = liveInviteQueue[0];
    if (!sb || !item) return;

    liveInviteBusy = true;
    renderLiveInviteToast();

    try {
      if (typeof checkStorageBeforePdfSave === "function" && item.file_size) {
        const preCheck = await checkStorageBeforePdfSave(item.file_size, item.score_title);
        if (!preCheck.ok) throw new Error(preCheck.message);
      }

      const { data: blob, error: dlErr } = await sb.storage
        .from(STORAGE_BUCKET)
        .download(item.file_path);
      if (dlErr || !blob) {
        throw new Error("La sesión ya expiró o el PDF no está disponible.");
      }

      const uint8 = new Uint8Array(await blob.arrayBuffer());
      const inspection =
        typeof inspectPdfBytesForImport === "function"
          ? await inspectPdfBytesForImport(uint8)
          : { ok: true, numPages: item.page_count || 1, thumbUrl: null };
      if (!inspection.ok) throw new Error(inspection.errorMessage || "PDF inválido.");

      const contentHash =
        typeof computePdfContentHash === "function" ? await computePdfContentHash(uint8) : "";
      const inferred =
        typeof inferMusicMetadataFromFilename === "function"
          ? inferMusicMetadataFromFilename(`${item.score_title}.pdf`)
          : { composer: item.composer || "", period: "Siglo XX", group: "Guitarra Sola", aiData: {} };

      const newId =
        typeof generateUniqueScoreId === "function" ? generateUniqueScoreId() : Date.now();
      const numPages = inspection.numPages || item.page_count || 1;
      const hostHandle = item._host?.username ? `@${item._host.username}` : "otro músico";

      const newScore = {
        id: newId,
        title: item.score_title,
        clean: item.score_title,
        rawFilename: `${item.score_title}.pdf`,
        subtitle: `Sesión en vivo con ${hostHandle}`,
        composer: item.composer || inferred.composer,
        period: inferred.period,
        group: inferred.group,
        program: "Anotaciones en vivo",
        pages: `${numPages} ${numPages === 1 ? "pág." : "págs."}`,
        pageCount: numPages,
        tuning: "PDF Real",
        raw: false,
        isRealPdf: true,
        hasPdfBlob: true,
        fileSize: uint8.byteLength,
        contentHash,
        thumbDataUrl: inspection.thumbUrl || null,
        aiData: inferred.aiData
      };

      await saveRealPdfToDb(newScore, uint8);
      scores.unshift(newScore);
      if (typeof refreshDynamicLibraryFilters === "function") refreshDynamicLibraryFilters();
      if (typeof renderLibrary === "function") renderLibrary();

      try {
        await sb.from("live_sessions").update({ status: "active" }).eq("id", item.id);
      } catch (_) {}
      if (item._participantId) {
        try {
          await sb
            .from("live_session_participants")
            .update({ status: "joined" })
            .eq("id", item._participantId);
        } catch (_) {}
      }
      liveInviteQueue.shift();

      const myPerm = item._participantRole === "viewer" ? "viewer" : "editor";
      const prevColor = typeof inkColor !== "undefined" ? inkColor : "#1b1c1f";
      hiddenLiveAuthorUids.clear();
      activeLiveSession = {
        id: item.id,
        startedAt: Date.now(),
        role: "guest",
        permission: myPerm,
        participantId: item._participantId || null,
        scoreId: newId,
        scoreTitle: item.score_title,
        filePath: item.file_path,
        myColor: item._participantColor || item.guest_color || LIVE_GUEST_COLOR,
        partnerColor: item.host_color || LIVE_HOST_COLOR,
        partnerProfile: item._host || { id: item.host_id, username: "anfitrión" },
        partnerOnline: true,
        partnerPage: 1,
        hostPage: 1,
        followHostPage: myPerm === "viewer",
        participants: [],
        prevInkColor: prevColor
      };

      if (myPerm !== "viewer") {
        applyLiveInkColor(activeLiveSession.myColor);
      }
      syncLiveViewerModeUI();

      if (typeof openScoreById === "function") {
        await openScoreById(newId, "study", 1);
      }

      connectActiveLiveChannel(activeLiveSession);
      if (myPerm === "viewer" && typeof showCadenzaToast === "function") {
        showCadenzaToast("Unido en Modo Espectador · Siguiendo la página del anfitrión", { icon: "👁", duration: 4000 });
      }
    } catch (err) {
      if (typeof showPilotBanner === "function") {
        showPilotBanner(err?.message || "No se pudo unir a Anotaciones en vivo.", { duration: 7500 });
      }
    } finally {
      liveInviteBusy = false;
      renderLiveInviteToast();
    }
  }

  async function declineLiveSessionInvite() {
    if (liveInviteBusy || liveInviteQueue.length === 0) return;
    const sb = getSupabaseClient();
    const item = liveInviteQueue.shift();
    renderLiveInviteToast();
    if (!sb || !item) return;

    try {
      const isAlreadyActiveOrMulti = item.status === "active" || Boolean(item._participantRowId || item.guest_id !== currentUser?.id);
      if (currentUser?.id) {
        await sb
          .from("live_session_participants")
          .update({ status: "declined" })
          .eq("session_id", item.id)
          .eq("user_id", currentUser.id);
      }
      if (!isAlreadyActiveOrMulti) {
        await sb.from("live_sessions").update({ status: "declined" }).eq("id", item.id).eq("status", "pending");
        sb.storage.from(STORAGE_BUCKET).remove([item.file_path]).catch(() => {});
      }
      const tempCh = sb.channel(`cadenza-live-${item.id}`);
      tempCh.subscribe((status) => {
        if (status === "SUBSCRIBED") {
          tempCh.send({
            type: "broadcast",
            event: "session_declined",
            payload: {
              senderId: currentUser?.id,
              username: currentProfile?.username || "",
              isMultiUser: isAlreadyActiveOrMulti
            }
          });
          setTimeout(() => sb.removeChannel(tempCh), 400);
        }
      });
    } catch (_) {}
  }

  function jumpToLivePartnerPage() {
    if (!activeLiveSession) return;
    const targetP = Math.max(1, Number(activeLiveSession.partnerPage) || 1);
    if (typeof pageNum !== "undefined" && typeof renderActiveScorePage === "function") {
      pageNum = targetP;
      renderActiveScorePage();
    }
  }

  function finalizeLiveSessionLocally(openRetentionDialog = true, customSub = "") {
    const sess = activeLiveSession;
    setLiveLaserMode(false);
    hiddenLiveAuthorUids.clear();
    teardownActiveLiveChannel();
    activeLiveSession = null;
    renderLiveSessionPill();

    if (sess && sess.prevInkColor) {
      applyLiveInkColor(sess.prevInkColor);
    }

    if (openRetentionDialog && sess) {
      openLiveSessionEndModal(customSub, sess);
    }
  }

  function openLiveSessionEndModal(customSub = "", sessionOverride = null) {
    const sess = sessionOverride || activeLiveSession;
    if (!sess) return;
    setLiveLaserMode(false);
    hiddenLiveAuthorUids.clear();
    if (activeLiveSession && activeLiveSession.id === sess.id) {
      teardownActiveLiveChannel();
      activeLiveSession = null;
      renderLiveSessionPill();
      if (sess.prevInkColor) applyLiveInkColor(sess.prevInkColor);
    }

    pendingLiveRetentionSession = sess;
    const partnerHandle = sess.partnerProfile?.username ? `@${sess.partnerProfile.username}` : "el compañero";

    const subEl = document.getElementById("cadenzaLiveEndSub");
    const myDot = document.getElementById("liveEndMyDot");
    const partnerDot = document.getElementById("liveEndPartnerDot");
    const partnerLbl = document.getElementById("liveEndPartnerLabel");
    const partnerBtn = document.getElementById("btnLiveKeepPartnerOnly");

    if (subEl) {
      subEl.textContent =
        customSub || `Elige qué anotaciones de esta sesión con ${partnerHandle} conservar:`;
    }
    if (myDot) myDot.style.background = sess.myColor;
    if (partnerDot) partnerDot.style.background = sess.partnerColor;
    if (partnerLbl) partnerLbl.textContent = partnerHandle;
    if (partnerBtn) partnerBtn.textContent = `Solo las de ${partnerHandle}`;

    document.getElementById("cadenzaLiveEndBackdrop")?.classList.remove("hidden");
  }

  async function requestEndLiveSession() {
    if (!activeLiveSession) return;
    const sb = getSupabaseClient();
    const sess = activeLiveSession;
    const isHost = sess.role === "host";

    if (isHost && activeLiveChannel) {
      try {
        await activeLiveChannel.send({
          type: "broadcast",
          event: "session_ended",
          payload: { senderId: currentUser?.id }
        });
      } catch (_) {}
    }

    if (sb) {
      if (isHost) {
        sb.from("live_sessions")
          .update({ status: "ended", ended_at: new Date().toISOString() })
          .eq("id", sess.id)
          .then(() => {})
          .catch(() => {});
        if (sess.filePath) {
          sb.storage.from(STORAGE_BUCKET).remove([sess.filePath]).catch(() => {});
        }
      } else if (sess.participantId) {
        sb.from("live_session_participants")
          .update({ status: "left" })
          .eq("id", sess.participantId)
          .then(() => {})
          .catch(() => {});
      }
    }

    openLiveSessionEndModal(isHost ? "" : "Saliste de la sesión en vivo. Elige qué anotaciones conservar:", sess);
  }

  function resolveLiveSessionRetention(mode = "both") {
    const sess = pendingLiveRetentionSession;
    pendingLiveRetentionSession = null;
    document.getElementById("cadenzaLiveEndBackdrop")?.classList.add("hidden");
    if (!sess) return;

    const prefix = `${Number(sess.scoreId)}:`;
    let changed = false;

    const filterCollection = (dict) => {
      if (!dict || typeof dict !== "object") return;
      Object.keys(dict).forEach((k) => {
        if (!k.startsWith(prefix) || !Array.isArray(dict[k])) return;
        const next = [];
        for (const entry of dict[k]) {
          if (!entry || entry.liveSessionId !== sess.id) {
            next.push(entry);
            continue;
          }
          if (mode === "mine" && entry.liveAuthor === "partner") {
            changed = true;
            continue;
          }
          if (mode === "partner" && entry.liveAuthor === "me") {
            changed = true;
            continue;
          }
          const clean = { ...entry };
          delete clean.liveSessionId;
          delete clean.liveAuthor;
          next.push(clean);
          changed = true;
        }
        dict[k] = next;
      });
    };

    filterCollection(typeof studyPageStrokes !== "undefined" ? studyPageStrokes : null);
    filterCollection(typeof studyPageMoldItems !== "undefined" ? studyPageMoldItems : null);

    if (changed && typeof persistStudyAnnotationsToStorage === "function") {
      persistStudyAnnotationsToStorage();
    }
    if (typeof redrawStudyCanvas === "function") redrawStudyCanvas();
    if (typeof renderMoldLayer === "function") renderMoldLayer();

    // Punto 5: registrar sesión en vivo en la Bitácora de estudio si el usuario lo dejó marcado
    const logCheck = document.getElementById("liveEndLogToJournalCheck");
    if (logCheck && logCheck.checked && typeof ensureStudyJournalDay === "function" && typeof sjTodayIso === "function") {
      try {
        const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
        const today = sjTodayIso();
        const day = ensureStudyJournalDay(today);
        const mins = Math.max(5, Math.min(240, Math.round((Date.now() - (Number(sess.startedAt) || Date.now() - 15 * 60000)) / 60000)));
        const sessTitle = isEn ? "Live class / rehearsal" : "Clase / Ensayo en vivo";
        let targetSess = (day.sessions || []).find((s) => s.title === sessTitle);
        if (!targetSess) {
          targetSess = { id: `s-${Date.now()}`, title: sessTitle, items: [] };
          day.sessions.push(targetSess);
        }
        const partnerTag = sess.partnerProfile?.username ? `@${sess.partnerProfile.username}` : "";
        targetSess.items.push({
          id: `it-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          title: String(sess.scoreTitle || (isEn ? "Live score" : "Partitura en vivo")).slice(0, 80),
          minutes: mins,
          note: partnerTag ? (isEn ? `With ${partnerTag}` : `Con ${partnerTag}`) : ""
        });
        day.updatedAt = Date.now();
        if (typeof saveStudyJournalState === "function") saveStudyJournalState(today);
      } catch (_) {}
    }

    const summary =
      mode === "mine"
        ? "✓ Se conservaron solo tus anotaciones."
        : mode === "partner"
        ? `✓ Se conservaron solo las anotaciones de ${sess.partnerProfile?.username ? `@${sess.partnerProfile.username}` : "tu compañero"}.`
        : "✓ Se conservaron las anotaciones de ambos músicos.";

    if (typeof showPilotBanner === "function") {
      showPilotBanner(summary, { duration: 4500 });
    }
  }

  // API puente para hooks de app.js
  window.CadenzaLiveSession = {
    isActive: () => Boolean(activeLiveSession),
    isActiveForScore: (scoreId) =>
      Boolean(activeLiveSession && Number(activeLiveSession.scoreId) === Number(scoreId)),
    isEntryHiddenByLayer: (entry) => {
      if (!activeLiveSession || !entry || hiddenLiveAuthorUids.size === 0) return false;
      if (entry.liveSessionId !== activeLiveSession.id) return false;
      if (entry.liveAuthor === "me" && hiddenLiveAuthorUids.has("me")) return true;
      if (entry.originalAuthorUid && hiddenLiveAuthorUids.has(String(entry.originalAuthorUid))) return true;
      return false;
    },
    getActiveMetaForScore: (scoreId) => {
      if (!activeLiveSession || Number(activeLiveSession.scoreId) !== Number(scoreId)) return null;
      return {
        sessionId: activeLiveSession.id,
        myColor: activeLiveSession.myColor,
        partnerColor: activeLiveSession.partnerColor
      };
    },
    emitStrokeProgress: (page, stroke) => {
      if (!activeLiveChannel || !activeLiveSession || !currentUser || !stroke || !stroke.id) return;
      const pts = stroke.points || [];
      if (pts.length === 0) return;

      const isNewStroke = localStrokeStreamState.id !== stroke.id;
      const now = performance.now();
      if (!isNewStroke && now - localStrokeStreamState.lastSentAt < 45) return;

      const startIdx = isNewStroke ? 0 : localStrokeStreamState.sentCount;
      if (startIdx >= pts.length) return;
      const delta = pts.slice(startIdx);

      localStrokeStreamState.id = stroke.id;
      localStrokeStreamState.sentCount = pts.length;
      localStrokeStreamState.lastSentAt = now;

      const payload = {
        senderId: currentUser.id,
        page,
        id: stroke.id,
        pointsDelta: delta
      };
      if (isNewStroke) {
        payload.tool = stroke.tool;
        payload.color = stroke.color;
        payload.baseWidth = stroke.baseWidth;
        payload.opacity = stroke.opacity;
        payload.refX = stroke.refX;
        payload.refY = stroke.refY;
        payload.refW = stroke.refW;
        payload.refH = stroke.refH;
      }

      activeLiveChannel.send({
        type: "broadcast",
        event: "stroke_progress",
        payload
      });
    },
    emitStrokeAdd: (page, stroke) => {
      if (!activeLiveChannel || !activeLiveSession || !currentUser || !stroke) return;
      if (localStrokeStreamState.id === stroke.id) {
        localStrokeStreamState.id = null;
        localStrokeStreamState.sentCount = 0;
      }
      const authorUid =
        stroke.originalAuthorUid ||
        (stroke.liveAuthor === "partner" ? activeLiveSession.partnerProfile?.id : currentUser.id);
      const payloadStroke = { ...stroke, originalAuthorUid: authorUid };
      activeLiveChannel.send({
        type: "broadcast",
        event: "stroke_add",
        payload: { senderId: currentUser.id, page, stroke: payloadStroke }
      });
    },
    emitStrokeRemove: (page, strokeId) => {
      if (!activeLiveChannel || !activeLiveSession || !currentUser) return;
      activeLiveChannel.send({
        type: "broadcast",
        event: "stroke_remove",
        payload: { senderId: currentUser.id, page, strokeId }
      });
    },
    emitMoldAdd: (page, item) => {
      if (!activeLiveChannel || !activeLiveSession || !currentUser || !item) return;
      const authorUid =
        item.originalAuthorUid ||
        (item.liveAuthor === "partner" ? activeLiveSession.partnerProfile?.id : currentUser.id);
      const payloadItem = { ...item, originalAuthorUid: authorUid };
      activeLiveChannel.send({
        type: "broadcast",
        event: "mold_add",
        payload: { senderId: currentUser.id, page, item: payloadItem }
      });
    },
    emitMoldRemove: (page, moldId) => {
      if (!activeLiveChannel || !activeLiveSession || !currentUser) return;
      activeLiveChannel.send({
        type: "broadcast",
        event: "mold_remove",
        payload: { senderId: currentUser.id, page, moldId }
      });
    },
    isPartnerEraseAllowed: () => {
      if (!activeLiveSession) return true;
      return activeLiveSession.allowPartnerErase !== false;
    },
    setPartnerEraseAllowed: (allowed) => {
      if (!activeLiveSession) return;
      activeLiveSession.allowPartnerErase = Boolean(allowed);
    },
    isViewerForScore: (scoreId) => {
      if (!activeLiveSession) return false;
      if (Number(activeLiveSession.scoreId) !== Number(scoreId)) return false;
      return activeLiveSession.permission === "viewer";
    },
    notifyLocalPageChanged: (scoreId, newPage) => {
      if (!activeLiveChannel || !activeLiveSession || !currentUser) return;
      if (Number(activeLiveSession.scoreId) !== Number(scoreId)) return;
      const isHost = activeLiveSession.role === "host";
      if (isHost) activeLiveSession.hostPage = newPage;
      activeLiveChannel.send({
        type: "broadcast",
        event: "page_change",
        payload: { senderId: currentUser.id, page: newPage, isHost }
      });
      activeLiveChannel
        .track({
          uid: currentUser.id,
          username: currentProfile?.username || "",
          role: activeLiveSession.role || "guest",
          permission: activeLiveSession.permission || "editor",
          color: activeLiveSession.myColor || LIVE_HOST_COLOR,
          page: newPage
        })
        .catch(() => {});
    }
  };

  window.acceptLiveSessionInvite = acceptLiveSessionInvite;
  window.declineLiveSessionInvite = declineLiveSessionInvite;
  window.jumpToLivePartnerPage = jumpToLivePartnerPage;
  window.requestEndLiveSession = requestEndLiveSession;
  window.resolveLiveSessionRetention = resolveLiveSessionRetention;
  window.refreshIncomingTransferToast = function () {
    renderIncomingTransferToast();
    renderLiveInviteToast();
  };
  window.setLiveInviteRole = setLiveInviteRole;
  window.toggleLiveParticipantsPopover = toggleLiveParticipantsPopover;
  window.toggleLiveFollowHost = toggleLiveFollowHost;
  window.openInviteMoreToLiveSession = openInviteMoreToLiveSession;
  window.toggleParticipantRoleInLive = toggleParticipantRoleInLive;
  window.saveCadenzaMusicalProfile = saveCadenzaMusicalProfile;
  window.scheduleCadenzaMusicalProfileSave = scheduleCadenzaMusicalProfileSave;
  window.syncAppearancePrefsToCloud = syncAppearancePrefsToCloud;
  window.copyCadenzaHandle = copyCadenzaHandle;
  window.sendCadenzaPasswordReset = sendCadenzaPasswordReset;
  // ==========================================================================
  // BLOQUE 3 — BACHGPT CLOUD BRIDGE (Supabase Edge Function: bach-gpt)
  // Sin API keys en el cliente · JWT automático · Timeout y cancelación limpia
  // ==========================================================================
  function isCadenzaCloudSignedIn() {
    return Boolean(currentUser);
  }

  async function invokeBachGptCloud(payload, opts = {}) {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      return { ok: false, code: "OFFLINE", message: "Sin conexión a internet." };
    }

    let session = await ensureActiveCloudSession(false);
    if (!session || !session.access_token) {
      return {
        ok: false,
        code: "AUTH_REQUIRED",
        message: "Inicia sesión en Cadenza para usar SebastIAn en la nube."
      };
    }

    const endpoint = `${SUPABASE_URL}/functions/v1/bach-gpt`;
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : 18000;

    async function doFetch(accessToken) {
      const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        if (controller) controller.abort();
      }, timeoutMs);

      const externalSignal = opts.signal;
      const onExternalAbort = () => {
        if (controller) controller.abort();
      };
      if (externalSignal) {
        if (externalSignal.aborted) {
          clearTimeout(timer);
          return { ok: false, code: "ABORTED", message: "Consulta cancelada." };
        }
        externalSignal.addEventListener("abort", onExternalAbort, { once: true });
      }

      try {
        const resp = await fetch(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: SUPABASE_PUBLISHABLE_KEY,
            Authorization: `Bearer ${accessToken}`
          },
          body: JSON.stringify({
            lang: typeof window.getCadenzaLang === "function" ? window.getCadenzaLang() : "es",
            ...(payload || {})
          }),
          signal: controller ? controller.signal : undefined
        });

        const ct = String(resp.headers.get("content-type") || "").toLowerCase();
        if (resp.ok && ct.includes("audio/")) {
          const audioBlob = await resp.blob();
          return {
            ok: true,
            status: resp.status,
            audioBlob,
            mimeType: ct.split(";")[0] || "audio/mpeg"
          };
        }

        let data = null;
        try {
          data = await resp.json();
        } catch (_) {
          data = null;
        }

        if (resp.status === 401) {
          return {
            ok: false,
            status: 401,
            code: data?.code || "INVALID_SESSION",
            message: data?.message || "Tu sesión expiró."
          };
        }

        if (data && typeof data === "object") {
          return { ...data, status: resp.status };
        }

        return {
          ok: resp.ok,
          status: resp.status,
          code: resp.ok ? "OK" : "HTTP_ERROR",
          message: resp.ok ? "" : `Error del servidor (${resp.status}).`
        };
      } catch (err) {
        if (err && err.name === "AbortError") {
          return {
            ok: false,
            code: timedOut ? "TIMEOUT" : "ABORTED",
            message: timedOut
              ? "SebastIAn tardó demasiado en responder. Se usará el modo local."
              : "Consulta cancelada."
          };
        }
        return {
          ok: false,
          code: "NETWORK_ERROR",
          message: "No se pudo conectar con Cadenza Cloud."
        };
      } finally {
        clearTimeout(timer);
        if (externalSignal) {
          externalSignal.removeEventListener("abort", onExternalAbort);
        }
      }
    }

    let result = await doFetch(session.access_token);
    if (result.status === 401) {
      const refreshed = await ensureActiveCloudSession(true);
      if (refreshed && refreshed.access_token) {
        result = await doFetch(refreshed.access_token);
      }
    }
    return result;
  }

  async function fetchBachGptStatus() {
    return invokeBachGptCloud({ action: "status" }, { timeoutMs: 8000 });
  }

  async function requestBachGptTtsCloud(text, opts = {}) {
    const payload = {
      action: "tts",
      text: String(text || "").slice(0, 1500),
      binary: true
    };
    if (opts.voice) payload.voice = String(opts.voice);
    if (opts.isContinuation) payload.isContinuation = true;
    return invokeBachGptCloud(
      payload,
      { timeoutMs: 20000, signal: opts.signal }
    );
  }

  async function requestBachGptVisionCloud(payload, opts = {}) {
    return invokeBachGptCloud(
      { action: "vision", ...(payload || {}) },
      { timeoutMs: 26000, signal: opts.signal }
    );
  }

  async function normalizePdfMetadataCloud(payload) {
    return invokeBachGptCloud(
      { action: "normalize_metadata", ...(payload || {}) },
      { timeoutMs: 12000 }
    );
  }

  let bachCloudPushTimer = null;

  async function pullBachCloudState() {
    const sb = getSupabaseClient();
    if (!sb || !currentUser) return null;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
    try {
      const { data, error } = await sb
        .from("bach_user_state")
        .select("threads, coach_config, coach_tracker, prefs, updated_at")
        .eq("user_id", currentUser.id)
        .maybeSingle();
      if (!error && data && typeof window.applyBachCloudStateFromSupabase === "function") {
        window.applyBachCloudStateFromSupabase(data);
      }
      if (typeof window.syncNotebookSourcesFromCloud === "function") {
        window.syncNotebookSourcesFromCloud().catch(() => {});
      }
      if (!error && data) return data;
      // Si el usuario aún no tiene fila en la nube pero sí tiene datos locales, subirlos por primera vez
      if (!error && !data && typeof window.getBachLocalSyncSnapshot === "function") {
        const snap = window.getBachLocalSyncSnapshot();
        if (snap) pushBachCloudState(snap, true);
      }
      return data || null;
    } catch (_) {
      return null;
    }
  }

  function pushBachCloudState(snapshot, immediate = false) {
    if (!currentUser || !snapshot || typeof snapshot !== "object") return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    clearTimeout(bachCloudPushTimer);
    const runPush = async () => {
      const sb = getSupabaseClient();
      if (!sb || !currentUser) return;
      try {
        await sb.from("bach_user_state").upsert(
          {
            user_id: currentUser.id,
            threads: snapshot.threads || {},
            coach_config: snapshot.coach_config || {},
            coach_tracker: snapshot.coach_tracker || {},
            prefs: snapshot.prefs || {},
            updated_at: new Date().toISOString()
          },
          { onConflict: "user_id" }
        );
      } catch (_) {}
    };
    if (immediate) {
      runPush();
    } else {
      bachCloudPushTimer = setTimeout(runPush, 900);
    }
  }

  async function listCadenzaNotebookSourcesCloud() {
    const sb = getSupabaseClient();
    if (!sb || !currentUser) return [];
    if (typeof navigator !== "undefined" && navigator.onLine === false) return [];
    try {
      const { data, error } = await sb
        .from("user_notebook_sources")
        .select("id, title, total_pages, page_chunks, updated_at")
        .eq("user_id", currentUser.id)
        .order("updated_at", { ascending: false })
        .limit(10);
      if (error || !Array.isArray(data)) return [];
      return data;
    } catch (_) {
      return [];
    }
  }

  async function saveCadenzaNotebookSourceCloud(source) {
    const sb = getSupabaseClient();
    if (!sb || !currentUser || !source) return null;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return null;
    try {
      const cleanChunks = Array.isArray(source.pageChunks)
        ? source.pageChunks.slice(0, 40).map((c) => ({
            page: Number(c.page) || 1,
            text: String(c.text || "").slice(0, 1400)
          }))
        : [];
      const payload = {
        user_id: currentUser.id,
        title: String(source.title || "Documento PDF").slice(0, 160),
        total_pages: Math.max(1, Number(source.pages) || 1),
        page_chunks: cleanChunks,
        updated_at: new Date().toISOString()
      };
      if (source.cloudId) payload.id = source.cloudId;
      const { data, error } = await sb
        .from("user_notebook_sources")
        .upsert(payload, { onConflict: "id" })
        .select("id, title, total_pages, page_chunks, updated_at")
        .single();
      return !error && data ? data : null;
    } catch (_) {
      return null;
    }
  }

  async function deleteCadenzaNotebookSourceCloud(sourceId) {
    const sb = getSupabaseClient();
    if (!sb || !currentUser || !sourceId) return false;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
    try {
      const { error } = await sb
        .from("user_notebook_sources")
        .delete()
        .eq("id", sourceId)
        .eq("user_id", currentUser.id);
      return !error;
    } catch (_) {
      return false;
    }
  }

  async function getCadenzaCloudAuthHeaders() {
    const session = await ensureActiveCloudSession(false);
    if (!session || !session.access_token) return null;
    return {
      apikey: SUPABASE_PUBLISHABLE_KEY,
      Authorization: `Bearer ${session.access_token}`
    };
  }

  async function deleteCadenzaCloudAccount() {
    const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
    if (!currentUser) {
      if (typeof showPilotBanner === "function") {
        showPilotBanner(isEn ? "Sign in first to manage your account." : "Inicia sesión primero para gestionar tu cuenta.");
      }
      return;
    }
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (typeof showPilotBanner === "function") {
        showPilotBanner(isEn ? "Internet connection required to delete your account." : "Necesitas conexión a internet para eliminar tu cuenta.");
      }
      return;
    }

    const ask = typeof window.openCadenzaConfirm === "function"
      ? window.openCadenzaConfirm
      : async ({ message }) => window.confirm(message);

    const step1 = await ask({
      title: isEn ? "Delete Cadenza account" : "Eliminar cuenta de Cadenza",
      message: isEn
        ? "This permanently deletes your cloud account, profile, SebastIAn cloud memory, Study Journal sync, and pending transfers. Local PDFs on this device will NOT be erased."
        : "Esto eliminará permanentemente tu cuenta en la nube, perfil, memoria en la nube de SebastIAn, sincronización de Bitácora y envíos pendientes. Tus PDFs guardados en este dispositivo NO se borrarán.",
      confirmLabel: isEn ? "Continue" : "Continuar",
      cancelLabel: isEn ? "Cancel" : "Cancelar",
      danger: true
    });
    if (!step1) return;

    const step2 = await ask({
      title: isEn ? "Final confirmation" : "Confirmación final",
      message: isEn
        ? "This action cannot be undone. Are you sure you want to permanently delete your Cadenza account?"
        : "Esta acción no se puede deshacer. ¿Confirmas que deseas eliminar definitivamente tu cuenta de Cadenza?",
      confirmLabel: isEn ? "Delete permanently" : "Eliminar definitivamente",
      cancelLabel: isEn ? "Keep my account" : "Conservar cuenta",
      danger: true
    });
    if (!step2) return;

    try {
      const headers = await getCadenzaCloudAuthHeaders();
      if (!headers) {
        if (typeof showPilotBanner === "function") {
          showPilotBanner(isEn ? "Session expired. Please sign in again." : "Tu sesión expiró. Vuelve a iniciar sesión.");
        }
        return;
      }
      const resp = await fetch(`${SUPABASE_URL}/functions/v1/cadenza-delete-account`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ confirm: "DELETE_MY_CADENZA_ACCOUNT" })
      });
      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data?.ok) {
        if (typeof showPilotBanner === "function") {
          showPilotBanner(isEn ? "Could not delete account right now. Try again later." : "No fue posible eliminar la cuenta en este momento. Intenta más tarde.");
        }
        return;
      }

      teardownActiveLiveChannel();
      try {
        await sb.auth.signOut({ scope: "local" });
      } catch (_) {}
      currentUser = null;
      currentProfile = null;
      if (typeof renderCloudAccountUI === "function") renderCloudAccountUI();
      if (typeof showPilotBanner === "function") {
        showPilotBanner(isEn ? "Your Cadenza cloud account has been permanently deleted." : "Tu cuenta de Cadenza en la nube ha sido eliminada definitivamente.");
      }
    } catch (_) {
      if (typeof showPilotBanner === "function") {
        showPilotBanner(isEn ? "Connection error while deleting account." : "Error de conexión al intentar eliminar la cuenta.");
      }
    }
  }

  // Generador QR ISO/IEC 18004 Versión 5-L (37x37, hasta 106 bytes) 100% local en navegador (0 peticiones externas)
  function buildLocalQrSvgV5L(text) {
    const bytes = Array.from(new TextEncoder().encode(String(text || ""))).slice(0, 106);
    const bits = [];
    const pushBits = (val, len) => {
      for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
    };
    pushBits(0b0100, 4); // Modo Byte
    pushBits(bytes.length, 8);
    bytes.forEach((b) => pushBits(b, 8));
    pushBits(0, Math.min(4, 108 * 8 - bits.length));
    while (bits.length % 8 !== 0) bits.push(0);
    const data = [];
    for (let i = 0; i < bits.length; i += 8) {
      let v = 0;
      for (let j = 0; j < 8; j++) v = (v << 1) | bits[i + j];
      data.push(v);
    }
    const pads = [0xec, 0x11];
    let pi = 0;
    while (data.length < 108) data.push(pads[pi++ % 2]);

    // Reed-Solomon GF(256) (primitivo 0x11d) para 26 codewords de corrección (Versión 5-L)
    const exp = new Uint8Array(512);
    const log = new Uint8Array(256);
    let x = 1;
    for (let i = 0; i < 255; i++) {
      exp[i] = x;
      log[x] = i;
      x <<= 1;
      if (x & 0x100) x ^= 0x11d;
    }
    for (let i = 255; i < 512; i++) exp[i] = exp[i - 255];
    const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : exp[log[a] + log[b]]);

    let gen = [1];
    for (let i = 0; i < 26; i++) {
      const next = new Array(gen.length + 1).fill(0);
      for (let j = 0; j < gen.length; j++) {
        next[j] ^= gen[j];
        next[j + 1] ^= gfMul(gen[j], exp[i]);
      }
      gen = next;
    }

    const ec = new Uint8Array(26);
    for (const d of data) {
      const factor = d ^ ec[0];
      for (let i = 0; i < 25; i++) ec[i] = ec[i + 1] ^ gfMul(gen[i + 1], factor);
      ec[25] = gfMul(gen[26], factor);
    }

    const fullBytes = [...data, ...ec];
    const size = 37;
    const grid = Array.from({ length: size }, () => new Int8Array(size).fill(-1));

    const placeFinder = (r0, c0) => {
      for (let r = -1; r <= 7; r++) {
        for (let c = -1; c <= 7; c++) {
          const rr = r0 + r;
          const cc = c0 + c;
          if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
          const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const center = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          grid[rr][cc] = inOuter && (border || center) ? 1 : 0;
        }
      }
    };
    placeFinder(0, 0);
    placeFinder(0, size - 7);
    placeFinder(size - 7, 0);

    // Patrón de alineación (30, 30) para Versión 5
    for (let r = -2; r <= 2; r++) {
      for (let c = -2; c <= 2; c++) {
        const d = Math.max(Math.abs(r), Math.abs(c));
        grid[30 + r][30 + c] = d === 2 || d === 0 ? 1 : 0;
      }
    }

    // Líneas de temporización y módulo oscuro
    for (let i = 8; i < size - 8; i++) {
      if (grid[6][i] === -1) grid[6][i] = i % 2 === 0 ? 1 : 0;
      if (grid[i][6] === -1) grid[i][6] = i % 2 === 0 ? 1 : 0;
    }
    grid[size - 8][8] = 1;

    // Reservar información de formato (Nivel L, Máscara 0 -> 0x77C4)
    const fmt = 0x77c4;
    const setFormat = () => {
      const coordsA = [[8,0],[8,1],[8,2],[8,3],[8,4],[8,5],[8,7],[8,8],[7,8],[5,8],[4,8],[3,8],[2,8],[1,8],[0,8]];
      const coordsB = [[size-1,8],[size-2,8],[size-3,8],[size-4,8],[size-5,8],[size-6,8],[size-7,8],[8,size-8],[8,size-7],[8,size-6],[8,size-5],[8,size-4],[8,size-3],[8,size-2],[8,size-1]];
      for (let i = 0; i < 15; i++) {
        const bit = (fmt >> (14 - i)) & 1;
        grid[coordsA[i][0]][coordsA[i][1]] = bit;
        grid[coordsB[i][0]][coordsB[i][1]] = bit;
      }
    };
    setFormat();

    // Colocar bits de datos + ECC con máscara 0: (r + c) % 2 === 0
    let bitIdx = 0;
    const totalBits = fullBytes.length * 8;
    let upward = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let step = 0; step < size; step++) {
        const r = upward ? size - 1 - step : step;
        for (let dx = 0; dx < 2; dx++) {
          const c = col - dx;
          if (grid[r][c] !== -1) continue;
          let bit = 0;
          if (bitIdx < totalBits) {
            bit = (fullBytes[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
            bitIdx++;
          }
          grid[r][c] = (r + c) % 2 === 0 ? bit ^ 1 : bit;
        }
      }
      upward = !upward;
    }

    const q = 4;
    const vb = size + q * 2;
    let pathD = "";
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c] === 1) pathD += `M${c + q},${r + q}h1v1h-1z`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vb} ${vb}" class="pdf-share-qr-img" shape-rendering="crispEdges"><rect width="${vb}" height="${vb}" fill="#ffffff"/><path d="${pathD}" fill="#1c1a17"/></svg>`;
  }

  function renderActiveLiveCodeBoxUi() {
    if (!activeLiveSession?.joinCode) return;
    const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
    const codeRaw = String(activeLiveSession.joinCode).toUpperCase();
    const codeFmt = codeRaw.length === 6 ? `${codeRaw.slice(0, 3)}-${codeRaw.slice(3)}` : codeRaw;
    const valEl = document.getElementById("pdfShareLiveCodeVal");
    const headEl = document.getElementById("pdfShareLiveCodeTitle");
    const copyCodeBtn = document.getElementById("btnCopyLiveCode");
    const copyLinkBtn = document.getElementById("btnCopyLiveLink");
    const rotateBtn = document.getElementById("btnRotateLiveCode");
    const qrWrap = document.getElementById("pdfShareLiveQrWrap");

    if (valEl) valEl.textContent = codeFmt;
    if (headEl) headEl.textContent = isEn ? "Quick join (Viewer by default · Local QR)" : "Acceso rápido (Espectador por defecto · QR local)";
    if (copyCodeBtn) copyCodeBtn.textContent = isEn ? "Copy code" : "Copiar código";
    if (copyLinkBtn) copyLinkBtn.textContent = isEn ? "Link" : "Enlace";
    if (rotateBtn) rotateBtn.title = isEn ? "Generate new code & invalidate old one" : "Generar nuevo código e invalidar el anterior";
    if (qrWrap) {
      const shareLink = `${window.location.origin}${window.location.pathname}?live=${encodeURIComponent(codeRaw)}`;
      qrWrap.innerHTML = buildLocalQrSvgV5L(shareLink);
    }
  }

  async function rotateLiveSessionCode() {
    if (!activeLiveSession || activeLiveSession.role !== "host") return;
    const sb = getSupabaseClient();
    if (!sb) return;
    const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let nextCode = "";
    for (let i = 0; i < 6; i++) nextCode += alphabet[Math.floor(Math.random() * alphabet.length)];

    try {
      const { data, error } = await sb.rpc("rotate_live_session_join_code", {
        p_session_id: activeLiveSession.id,
        p_new_code: nextCode
      });
      if (error || !data || !data.ok) {
        if (typeof showCadenzaToast === "function") {
          showCadenzaToast(isEn ? "Could not rotate room code." : "No se pudo cambiar el código.", { duration: 2600 });
        }
        return;
      }
      activeLiveSession.joinCode = data.join_code || nextCode;
      renderActiveLiveCodeBoxUi();
      if (typeof showCadenzaToast === "function") {
        showCadenzaToast(
          isEn ? "New code active · previous code invalidated" : "Nuevo código activo · el anterior quedó invalidado",
          { duration: 3000 }
        );
      }
    } catch (_) {}
  }

  function copyLiveSessionCode() {
    if (!activeLiveSession?.joinCode) return;
    const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
    const code = String(activeLiveSession.joinCode).toUpperCase();
    navigator.clipboard?.writeText(code).catch(() => {});
    if (typeof showCadenzaToast === "function") {
      showCadenzaToast(isEn ? `Room code ${code} copied` : `Código ${code} copiado`, { duration: 2400 });
    }
  }

  function copyLiveSessionLink() {
    if (!activeLiveSession?.joinCode) return;
    const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
    const code = String(activeLiveSession.joinCode).toUpperCase();
    const link = `${window.location.origin}${window.location.pathname}?live=${encodeURIComponent(code)}`;
    navigator.clipboard?.writeText(link).catch(() => {});
    if (typeof showCadenzaToast === "function") {
      showCadenzaToast(isEn ? "Live room link copied" : "Enlace de sala en vivo copiado", { duration: 2400 });
    }
  }

  async function joinLiveSessionByShortCode(rawCode) {
    const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
    const clean = String(rawCode || "").replace(/[^A-Za-z0-9]/g, "").toUpperCase();
    if (clean.length !== 6) {
      if (typeof showPilotBanner === "function") {
        showPilotBanner(isEn ? "Enter a valid 6-character live room code." : "Ingresa un código válido de 6 caracteres.");
      }
      return;
    }

    const sb = getSupabaseClient();
    const session = await ensureActiveCloudSession(false);
    if (!sb || !session?.user) {
      try { sessionStorage.setItem("cadenza_pending_live_code", clean); } catch (_) {}
      if (typeof openCadenzaAuthModal === "function") openCadenzaAuthModal("login");
      if (typeof showPilotBanner === "function") {
        showPilotBanner(isEn ? "Sign in to join this live session." : "Inicia sesión para unirte a esta sala en vivo.");
      }
      return;
    }

    if (typeof showPilotBanner === "function") {
      showPilotBanner(isEn ? `Joining live room ${clean}…` : `Conectando a la sala ${clean}…`, { duration: 5000 });
    }

    try {
      const { data, error } = await sb.rpc("join_live_session_by_code", { p_code: clean });
      if (error || !data || !data.ok || !data.session) {
        const errCode = data?.error || "";
        const msg =
          errCode === "ALREADY_HOST"
            ? (isEn ? "You are already the host of this live room." : "Ya eres el anfitrión de esta sala en vivo.")
            : errCode === "ROOM_FULL"
            ? (isEn ? "This live room reached its 25-participant limit." : "Esta sala en vivo alcanzó el límite de 25 participantes.")
            : errCode === "SESSION_NOT_FOUND"
            ? (isEn ? "Live room not found or already ended." : "No se encontró una sala activa con ese código.")
            : (isEn ? "Could not join this live room." : "No se pudo unir a la sala en vivo.");
        if (typeof showPilotBanner === "function") showPilotBanner(msg, { duration: 5000 });
        return;
      }

      const s = data.session;
      const queuedItem = {
        id: s.id,
        host_id: s.host_id,
        guest_id: s.guest_id,
        score_title: s.score_title,
        composer: s.composer,
        file_path: s.file_path,
        file_size: s.file_size,
        page_count: s.page_count,
        host_color: s.host_color,
        guest_color: s.guest_color,
        status: s.status,
        _participantId: s.participant_id,
        _participantRole: s.participant_role || "editor",
        _participantColor: s.participant_color || LIVE_GUEST_COLOR,
        _host: { id: s.host_id, username: s.host_username || "anfitrión" }
      };

      liveInviteQueue = [queuedItem, ...liveInviteQueue.filter((x) => x.id !== queuedItem.id)];
      await acceptLiveSessionInvite();
    } catch (_) {
      if (typeof showPilotBanner === "function") {
        showPilotBanner(isEn ? "Connection error joining live room." : "Error de conexión al unirte a la sala en vivo.");
      }
    }
  }

  async function promptJoinLiveSessionByCode() {
    document.getElementById("importPdfMenu")?.classList.add("hidden");
    const isEn = typeof window.getCadenzaLang === "function" && window.getCadenzaLang() === "en";
    if (typeof openCadenzaPrompt !== "function") return;
    const code = await openCadenzaPrompt({
      title: isEn ? "Join live session" : "Unirse a sala en vivo",
      message: isEn ? "Enter the 6-character code shared by the host:" : "Ingresa el código de 6 caracteres compartido por el anfitrión:",
      placeholder: "Ej. K7M-4P9",
      confirmLabel: isEn ? "Join" : "Unirse",
      cancelLabel: isEn ? "Cancel" : "Cancelar"
    });
    if (code) await joinLiveSessionByShortCode(code);
  }

  function checkPendingLiveCodeFromUrlOrStorage() {
    let code = "";
    try {
      const url = new URL(window.location.href);
      const q = url.searchParams.get("live");
      if (q) {
        code = q.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
        url.searchParams.delete("live");
        window.history.replaceState({}, "", url.toString());
      } else {
        const stored = sessionStorage.getItem("cadenza_pending_live_code");
        if (stored) {
          code = stored;
          sessionStorage.removeItem("cadenza_pending_live_code");
        }
      }
    } catch (_) {}
    if (code && code.length === 6) {
      setTimeout(() => joinLiveSessionByShortCode(code), 900);
    }
  }

  window.rotateLiveSessionCode = rotateLiveSessionCode;
  window.copyLiveSessionCode = copyLiveSessionCode;
  window.copyLiveSessionLink = copyLiveSessionLink;
  window.promptJoinLiveSessionByCode = promptJoinLiveSessionByCode;
  window.joinLiveSessionByShortCode = joinLiveSessionByShortCode;
  window.toggleLiveLaserPointer = toggleLiveLaserPointer;
  window.toggleLiveParticipantLayerVisibility = toggleLiveParticipantLayerVisibility;
  window.summonLiveParticipantsToMyPage = summonLiveParticipantsToMyPage;
  window.getCadenzaCloudAuthHeaders = getCadenzaCloudAuthHeaders;
  window.deleteCadenzaCloudAccount = deleteCadenzaCloudAccount;
  window.getCadenzaMusicalProfile = getCadenzaMusicalProfile;
  window.isCadenzaCloudSignedIn = isCadenzaCloudSignedIn;
  window.invokeBachGptCloud = invokeBachGptCloud;
  window.fetchBachGptStatus = fetchBachGptStatus;
  window.requestBachGptTtsCloud = requestBachGptTtsCloud;
  window.requestBachGptVisionCloud = requestBachGptVisionCloud;
  window.normalizePdfMetadataCloud = normalizePdfMetadataCloud;
  window.pullBachCloudState = pullBachCloudState;
  window.pushBachCloudState = pushBachCloudState;
  window.listCadenzaNotebookSourcesCloud = listCadenzaNotebookSourcesCloud;
  window.saveCadenzaNotebookSourceCloud = saveCadenzaNotebookSourceCloud;
  window.deleteCadenzaNotebookSourceCloud = deleteCadenzaNotebookSourceCloud;
  window.triggerCadenzaAvatarPicker = triggerCadenzaAvatarPicker;
  window.handleCadenzaAvatarSelected = handleCadenzaAvatarSelected;
  window.removeCadenzaAvatar = removeCadenzaAvatar;

  window.addEventListener("DOMContentLoaded", () => {
    initCadenzaCloud();
    checkPendingLiveCodeFromUrlOrStorage();
  });

  // Reconexión automática en PWA al volver de segundo plano o recuperar red
  async function handleCloudResume() {
    const session = await ensureActiveCloudSession(false);
    if (session?.user) {
      pullBachCloudState();
      startIncomingTransfersSubscription();
      fetchPendingIncomingTransfers();
      startLiveInvitesSubscription();
      fetchPendingLiveInvites();
      if (activeLiveSession) {
        connectActiveLiveChannel(activeLiveSession);
      }
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      handleCloudResume();
    }
  });

  window.addEventListener("online", () => {
    handleCloudResume();
  });
})();
