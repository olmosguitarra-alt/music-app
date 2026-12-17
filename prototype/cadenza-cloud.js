/* ==========================================================================
   CADENZA CLOUD (Supabase) — Fase 1: Cuentas, @usuario y Base Colaborativa
   ========================================================================== */
(function () {
  const SUPABASE_URL = "https://hexkfcbhhsrqxpevghrj.supabase.co";
  const SUPABASE_PUBLISHABLE_KEY = "sb_publishable_ga-p5MEmsG1Jhdjtzb3Pew_xfUQz8tU";
  const RECENT_CONTACTS_KEY = "cadenza_cloud_recent_contacts_v1";
  const USERNAME_REGEX = /^[a-z0-9._]{3,24}$/;

  let sbClient = null;
  let currentUser = null;
  let currentProfile = null;
  let authMode = "login"; // 'login' | 'signup' | 'username'
  let authBusy = false;
  let pendingPostAuthAction = null;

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

  function renderSettingsAccountWidget() {
    const loggedOutEl = document.getElementById("settingsAccountLoggedOut");
    const loggedInEl = document.getElementById("settingsAccountLoggedIn");
    const handleEl = document.getElementById("settingsAccountHandle");
    const nameEl = document.getElementById("settingsAccountName");
    if (!loggedOutEl || !loggedInEl) return;

    const isSignedIn = Boolean(currentUser);
    loggedOutEl.classList.toggle("hidden", isSignedIn);
    loggedInEl.classList.toggle("hidden", !isSignedIn);

    if (isSignedIn) {
      if (handleEl) {
        handleEl.textContent = currentProfile?.username
          ? `@${currentProfile.username}`
          : "Sin @usuario todavía";
      }
      if (nameEl) {
        nameEl.textContent =
          currentProfile?.display_name || currentUser.email || "Cuenta Cadenza";
      }
    }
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
        .select("id, username, display_name, created_at")
        .eq("id", currentUser.id)
        .maybeSingle();
      if (!error && data) {
        currentProfile = data;
      } else {
        currentProfile = null;
      }
    } catch (_) {
      currentProfile = null;
    }
    renderSettingsAccountWidget();
    return currentProfile;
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
      } else {
        currentProfile = null;
        renderSettingsAccountWidget();
      }

      sb.auth.onAuthStateChange(async (_event, session) => {
        currentUser = session?.user || null;
        if (currentUser) {
          await loadCurrentUserProfile();
        } else {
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
    if (!sb || !currentUser) throw new Error("No hay sesión activa.");
    const username = sanitizeUsername(usernameRaw);
    if (!isValidUsername(username)) {
      throw new Error("El @usuario debe tener entre 3 y 24 caracteres (letras, números, punto o guion bajo).");
    }
    const displayName = String(displayNameRaw || "").trim() || username;

    const { data, error } = await sb
      .from("profiles")
      .upsert(
        {
          id: currentUser.id,
          username,
          display_name: displayName,
          updated_at: new Date().toISOString()
        },
        { onConflict: "id" }
      )
      .select("id, username, display_name, created_at")
      .single();

    if (error) {
      if (error.code === "23505" || /duplicate|unique/i.test(error.message || "")) {
        throw new Error(`@${username} ya está en uso. Prueba con otro nombre.`);
      }
      throw new Error(error.message || "No se pudo guardar tu @usuario.");
    }

    currentProfile = data;
    renderSettingsAccountWidget();
    return data;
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

        const { data, error } = await sb.auth.signUp({ email, password });
        if (error) {
          setAuthMessage(error.message || "No se pudo crear la cuenta.", true);
          return;
        }

        currentUser = data?.user || null;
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

  async function lookupCadenzaUserByUsername(rawUsername) {
    const sb = getSupabaseClient();
    const clean = sanitizeUsername(rawUsername);
    if (!sb || !currentUser || !isValidUsername(clean)) return null;
    const { data, error } = await sb
      .from("profiles")
      .select("id, username, display_name")
      .eq("username", clean)
      .maybeSingle();
    if (error || !data) return null;
    return data;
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

  function handleShareCloudOptionClick(featureKey) {
    if (typeof closeSharePdfPopover === "function") closeSharePdfPopover();
    if (!currentUser || !currentProfile?.username) {
      openCadenzaAuthModal("login", () => {
        if (typeof showPilotBanner === "function") {
          showPilotBanner(
            featureKey === "live"
              ? "Cuenta lista. En la siguiente fase activaremos Anotaciones en vivo."
              : "Cuenta lista. En la siguiente fase activaremos Enviar a usuario."
          );
        }
      });
      return;
    }
    if (typeof showPilotBanner === "function") {
      showPilotBanner(
        featureKey === "live"
          ? `Sesión lista (@${currentProfile.username}). Siguiente paso: activar Anotaciones en vivo.`
          : `Sesión lista (@${currentProfile.username}). Siguiente paso: activar Enviar a usuario.`
      );
    }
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

  window.addEventListener("DOMContentLoaded", () => {
    initCadenzaCloud();
  });
})();
