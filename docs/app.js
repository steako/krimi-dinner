(function () {
  "use strict";

  const SCENARIOS = window.KRIMI_SCENARIOS;
  const ENGINE = window.KRIMI_ENGINE;
  const CASE_FORMAT = window.KRIMI_CASE_FORMAT;
  const STORY = window.KRIMI_STORYTELLER;
  const SYNC = window.KRIMI_SYNC;

  const LS_KEY_GEMINI = "krimi_dinner_gemini_key";
  const LS_KEY_THEME = "krimi_dinner_theme";
  const LS_KEY_NICK = "krimi_dinner_nickname";
  const LS_KEY_CUSTOM_SCENARIOS = "krimi_dinner_custom_scenarios";
  const LS_KEY_SESSION_PREFIX = "krimi_dinner_tok_";
  const LS_KEY_NOTEBOOK_PREFIX = "krimi_dinner_notes_";

  const appRoot = document.getElementById("appRoot");
  const footerGate = document.getElementById("footerGate");
  const toastHost = document.getElementById("toastHost");
  const topRoomPill = document.getElementById("topRoomPill");
  const leaveBtn = document.getElementById("leaveBtn");
  const themeToggleBtn = document.getElementById("themeToggleBtn");
  const brandBtn = document.getElementById("brandBtn");

  // Module-scoped host/client instances (never exposed to DOM/debug before reveal!)
  let hostRoom = null;
  let clientRoom = null;
  let offlineFullGame = null;
  let aiAbortCtrl = null;

  const state = {
    view: "home", // home | host-setup | join-setup | offline-setup | session
    mode: null, // host | client | offline
    roomCode: "",
    nickname: localStorage.getItem(LS_KEY_NICK) || "",
    testTabMode: false,
    offlineSlot: 0,
    offlinePhaseIdx: 0, // index into ["onboarding",...,"finale","reveal"]
    offlineVote: null,

    // Setup form state
    form: {
      profileId: "erwachsene",
      scenarioId: "random",
      playerCount: 6,
      victimMode: "npc",
      seed: "",
      customTheme: "",
      model: "gemini-3.5-flash-lite",
      thinkingMode: "minimal",
      apiKey: localStorage.getItem(LS_KEY_GEMINI) || "",
      showApiKey: false,
      autoFallback: true,
    },

    // External case / scenario import state
    customScenarios: loadCustomScenarios(),
    activeExternalFixed: null, // { id, title, profileId, playerCount, victimMode, verificationStatus, game, warnings }
    importRawText: "",
    importResult: null,
    openImportPanel: false,
    showLobbyTestPanel: false,

    aiStatus: "",
    aiBusy: false,
    aiLogs: [],
    p2pLogs: [],

    // Live spoiler-free player packet
    packet: null,
    myReady: false,
    myVoted: false,
    lastRenderedPhase: null,

    // UI toggles preserved across same-phase updates
    roleCollapsed: false,
    roleMasked: false,
    activeClueRound: 0, // 0 = aktuelle/neueste
    showNotebook: false,
    showCast: false,
    showLogicIds: {},
    showVoteForm: { culpritIdx: "", zugang: "", gegenstand: "", motiv: "" },
    connecting: false,
    setupError: "",
  };

  function loadCustomScenarios() {
    try {
      const raw = localStorage.getItem(LS_KEY_CUSTOM_SCENARIOS);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }

  function saveCustomScenarios(list) {
    try {
      localStorage.setItem(LS_KEY_CUSTOM_SCENARIOS, JSON.stringify(list));
    } catch (_) {}
  }

  function downloadJsonFile(obj, filename) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function getActiveStorage() {
    return state.testTabMode ? window.sessionStorage : window.localStorage;
  }

  function escHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function showToast(msg, kind = "info", durationMs = 3800) {
    const el = document.createElement("div");
    el.className = `toast-item ${kind === "ok" ? "ok" : kind === "err" ? "err" : ""}`;
    el.textContent = msg;
    toastHost.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity 0.25s ease";
      setTimeout(() => el.remove(), 260);
    }, durationMs);
  }

  function pushAiLog(line, level = "info") {
    const ts = new Date().toLocaleTimeString("de-DE", { hour12: false });
    state.aiLogs.push({ ts, line: STORY.sanitizeErrorText(line), level });
    if (state.aiLogs.length > 80) state.aiLogs.shift();
    const box = document.getElementById("aiLogBox");
    if (box) {
      box.innerHTML = renderLogLines(state.aiLogs);
      box.scrollTop = box.scrollHeight;
    }
  }

  function pushP2pLog(line, level = "info") {
    const ts = new Date().toLocaleTimeString("de-DE", { hour12: false });
    state.p2pLogs.push({ ts, line, level });
    if (state.p2pLogs.length > 60) state.p2pLogs.shift();
    const box = document.getElementById("p2pLogBox");
    if (box) {
      box.classList.remove("hidden");
      box.innerHTML = renderLogLines(state.p2pLogs);
      box.scrollTop = box.scrollHeight;
    }
  }

  function renderLogLines(list) {
    return list
      .map((item) => {
        const cls = item.level === "ok" ? "log-ok" : item.level === "warn" ? "log-warn" : item.level === "err" ? "log-err" : "";
        return `<div class="${cls}">[${escHtml(item.ts)}] ${escHtml(item.line)}</div>`;
      })
      .join("");
  }

  function getNotebookKey() {
    if (state.mode === "offline" && state.packet) {
      return `${LS_KEY_NOTEBOOK_PREFIX}seed_${state.packet.seed}_slot_${state.offlineSlot}`;
    }
    if (state.roomCode) {
      return `${LS_KEY_NOTEBOOK_PREFIX}room_${state.roomCode}`;
    }
    return `${LS_KEY_NOTEBOOK_PREFIX}temp`;
  }

  function loadNotebook() {
    try {
      const raw = getActiveStorage().getItem(getNotebookKey());
      const parsed = raw ? JSON.parse(raw) : {};
      return {
        marks: parsed.marks && typeof parsed.marks === "object" ? parsed.marks : {},
        personNotes: parsed.personNotes && typeof parsed.personNotes === "object" ? parsed.personNotes : {},
        doneGoals: parsed.doneGoals && typeof parsed.doneGoals === "object" ? parsed.doneGoals : {},
        readClues: parsed.readClues && typeof parsed.readClues === "object" ? parsed.readClues : {},
        text: typeof parsed.text === "string" ? parsed.text : "",
      };
    } catch (_) {
      return { marks: {}, personNotes: {}, doneGoals: {}, readClues: {}, text: "" };
    }
  }

  function saveNotebook(nb) {
    try {
      getActiveStorage().setItem(getNotebookKey(), JSON.stringify(nb));
    } catch (_) {}
  }

  function getSessionToken(roomCode) {
    const store = getActiveStorage();
    const k = LS_KEY_SESSION_PREFIX + roomCode.toUpperCase();
    let tok = store.getItem(k);
    if (!tok) {
      tok = SYNC.generateToken();
      store.setItem(k, tok);
    }
    return tok;
  }

  function applyTheme(theme) {
    if (theme === "dark" || theme === "light") {
      document.documentElement.setAttribute("data-theme", theme);
      localStorage.setItem(LS_KEY_THEME, theme);
    } else {
      document.documentElement.removeAttribute("data-theme");
      localStorage.removeItem(LS_KEY_THEME);
    }
  }

  function initTheme() {
    const saved = localStorage.getItem(LS_KEY_THEME);
    if (saved) applyTheme(saved);
  }

  function toggleTheme() {
    const cur = document.documentElement.getAttribute("data-theme");
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    if (!cur) applyTheme(prefersDark ? "light" : "dark");
    else applyTheme(cur === "dark" ? "light" : "dark");
  }

  function updateHeader() {
    if (state.view === "session" && state.packet) {
      topRoomPill.classList.remove("hidden");
      topRoomPill.textContent = state.mode === "offline" ? `SEED ${state.packet.seed}` : `CODE ${state.roomCode}`;
      leaveBtn.classList.remove("hidden");
    } else {
      topRoomPill.classList.add("hidden");
      leaveBtn.classList.add("hidden");
    }
  }

  function cleanupSession() {
    if (aiAbortCtrl) {
      aiAbortCtrl.abort();
      aiAbortCtrl = null;
    }
    if (hostRoom) {
      hostRoom.destroy();
      hostRoom = null;
    }
    if (clientRoom) {
      clientRoom.destroy();
      clientRoom = null;
    }
    offlineFullGame = null;
    state.mode = null;
    state.packet = null;
    state.roomCode = "";
    state.myReady = false;
    state.myVoted = false;
    state.offlineVote = null;
    state.lastRenderedPhase = null;
    state.activeClueRound = 0;
    state.showVoteForm = { culpritIdx: "", zugang: "", gegenstand: "", motiv: "" };
    state.roleMasked = false;
    state.setupError = "";
    footerGate.classList.add("hidden");
    footerGate.innerHTML = "";
  }

  // Offline-Gating nutzt exakt dieselbe Filterlogik wie sync.js!
  function buildOfflinePacket() {
    if (!offlineFullGame) return null;
    const allPhaseIds = [...ENGINE.PHASES.map((p) => p.id), "reveal"];
    const phaseId = allPhaseIds[state.offlinePhaseIdx] || "onboarding";
    const votes = state.offlineVote ? { [state.offlineSlot]: state.offlineVote } : {};
    const reveal = phaseId === "reveal" ? ENGINE.buildRevealPacket(offlineFullGame, votes) : null;
    const filtered = ENGINE.filterPlayerPacketForPhase(offlineFullGame, state.offlineSlot, phaseId, null, reveal);

    return {
      ...filtered,
      roster: [],
      readyCount: 0,
      totalPlayers: offlineFullGame.playerCount,
      votedCount: state.offlineVote ? 1 : 0,
    };
  }

  function handleIncomingPacket(packet) {
    const prevPhase = state.lastRenderedPhase;
    state.packet = packet;

    // Sync local ready/voted state with authoritative host packet
    if (packet.roster && packet.roster.length > 0 && packet.myRole) {
      const me = packet.roster[packet.myRole.playerIdx];
      if (me) {
        state.myReady = !!me.ready;
        state.myVoted = !!me.voted;
      }
    }

    if (prevPhase !== packet.phase) {
      state.lastRenderedPhase = packet.phase;
      if (packet.phase === "runde_1") state.activeClueRound = 1;
      if (packet.phase === "runde_2") state.activeClueRound = 2;
      if (packet.phase === "runde_3") state.activeClueRound = 3;
      if (prevPhase !== null && packet.phase !== "lobby") {
        const meta = ENGINE.PHASES.find((p) => p.id === packet.phase);
        showToast(packet.phase === "reveal" ? "Alle Stimmen sind da — Enthüllung!" : `Neue Phase: ${meta ? meta.label : packet.phase}`, "ok");
      }
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      // Same-phase update (e.g. another player joined or marked ready): update live blocks without resetting scroll/inputs!
      updateDynamicRegions();
    }
  }

  function updateDynamicRegions() {
    if (state.view !== "session" || !state.packet) return;
    if (state.packet.phase === "lobby") {
      const rosterHost = document.getElementById("lobbyRoster");
      if (rosterHost) rosterHost.innerHTML = renderRosterCards(state.packet);
      const countBadge = document.getElementById("lobbyCountBadge");
      if (countBadge) {
        const claimed = (state.packet.roster || []).filter((r) => r.claimed).length;
        countBadge.textContent = `${claimed} / ${state.packet.totalPlayers} beigetreten`;
      }
    }
    if (state.packet.phase === "finale") {
      const voteStat = document.getElementById("voteStatusText");
      if (voteStat) {
        voteStat.textContent = `${state.packet.votedCount} / ${state.packet.totalPlayers} abgestimmt`;
      }
    }
    renderFooterGate();
  }

  function render() {
    updateHeader();
    if (state.view === "home") {
      footerGate.classList.add("hidden");
      appRoot.innerHTML = renderHome();
      bindHome();
    } else if (state.view === "host-setup") {
      footerGate.classList.add("hidden");
      appRoot.innerHTML = renderHostSetup();
      bindHostSetup();
    } else if (state.view === "join-setup") {
      footerGate.classList.add("hidden");
      appRoot.innerHTML = renderJoinSetup();
      bindJoinSetup();
    } else if (state.view === "offline-setup") {
      footerGate.classList.add("hidden");
      appRoot.innerHTML = renderOfflineSetup();
      bindOfflineSetup();
    } else if (state.view === "session" && state.packet) {
      renderSession();
    }
  }

  // ===================== VIEWS =====================

  function renderHome() {
    return `
      <section style="padding:1.25rem 0 1rem;text-align:center;">
        <div class="badge badge-accent" style="margin-bottom:0.85rem;">5–12 Spieler · Ohne Spielleiter · Kostenlos</div>
        <h1 class="font-serif-display" style="font-size:clamp(2rem,7vw,3rem);line-height:1.12;margin:0 0 0.75rem;">
          Ein dunkles Dinner.<br/>Kein Spielleiter.
        </h1>
        <p class="muted" style="max-width:520px;margin:0 auto;line-height:1.55;font-size:0.98rem;">
          Jede Person spielt mit dem eigenen Smartphone. Ein mathematisch geprüfter Logik-Solver garantiert 100&nbsp;% schlüssige Fälle ohne Widersprüche — die Phasen schalten automatisch weiter, sobald alle bereit sind.
        </p>
      </section>

      <div style="display:grid;gap:0.9rem;margin-top:1.1rem;">
        <button id="goHostBtn" class="card" style="text-align:left;padding:1.15rem 1.2rem;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:1rem;color:var(--text);">
          <div>
            <div style="font-weight:700;font-size:1.08rem;margin-bottom:0.2rem;">🕯️ Neues Spiel erstellen (Host)</div>
            <div class="muted" style="font-size:0.87rem;line-height:1.4;">Erwachsene-Krimi oder Familien-Geheimnis wählen, Raumcode teilen — auch du siehst nur deine eigene geheime Rolle.</div>
          </div>
          <span style="font-size:1.3rem;color:var(--accent);">→</span>
        </button>

        <button id="goJoinBtn" class="card" style="text-align:left;padding:1.15rem 1.2rem;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:1rem;color:var(--text);">
          <div>
            <div style="font-weight:700;font-size:1.08rem;margin-bottom:0.2rem;">🔑 Mit Raumcode beitreten</div>
            <div class="muted" style="font-size:0.87rem;line-height:1.4;">Gib den 5-stelligen Raumcode ein und synchronisiere dich live per Peer-to-Peer mit dem Tisch.</div>
          </div>
          <span style="font-size:1.3rem;color:var(--accent);">→</span>
        </button>

        <button id="goImportBtn" class="card" style="text-align:left;padding:1.15rem 1.2rem;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:1rem;color:var(--text);">
          <div>
            <div style="font-weight:700;font-size:1.08rem;margin-bottom:0.2rem;">📂 Eigenen Fall / Szenario mitbringen (JSON)</div>
            <div class="muted" style="font-size:0.87rem;line-height:1.4;">Importiere eigene Szenario-Pakete oder fertige Fälle im Format <code>krimi-case/v1</code> — inkl. Validierung &amp; Logik-Prüfung.</div>
          </div>
          <span style="font-size:1.3rem;color:var(--accent);">→</span>
        </button>

        <button id="goOfflineBtn" class="card" style="text-align:left;padding:1.15rem 1.2rem;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:1rem;color:var(--text);">
          <div>
            <div style="font-weight:700;font-size:1.08rem;margin-bottom:0.2rem;">🎲 Offline / Seed-Modus (Fallback)</div>
            <div class="muted" style="font-size:0.87rem;line-height:1.4;">Falls WebRTC im WLAN blockiert ist: Alle geben denselben Seed und ihre Rollennummer #1–N ein.</div>
          </div>
          <span style="font-size:1.3rem;color:var(--accent);">→</span>
        </button>
      </div>

      <section class="card-soft" style="margin-top:1.35rem;padding:1rem 1.1rem;">
        <div style="font-weight:700;font-size:0.9rem;margin-bottom:0.45rem;">So läuft ein Abend ab</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:0.65rem;font-size:0.82rem;line-height:1.4;" class="muted">
          <div><strong style="color:var(--text);">1. Onboarding</strong><br/>Rollen & Geheimnisse</div>
          <div><strong style="color:var(--text);">2. Vor der Tat</strong><br/>Smalltalk & Aufgaben</div>
          <div><strong style="color:var(--text);">3. Die Tat</strong><br/>Tatort, Zeit & Twist</div>
          <div><strong style="color:var(--text);">4. Runden 1–3</strong><br/>Wahre Indizien & Bluff</div>
          <div><strong style="color:var(--text);">5. Finale</strong><br/>Geheime Abstimmung</div>
          <div><strong style="color:var(--text);">6. Enthüllung</strong><br/>Beweiskette & Punkte</div>
        </div>
      </section>
    `;
  }

  function bindHome() {
    document.getElementById("goHostBtn").onclick = () => {
      state.setupError = "";
      state.openImportPanel = false;
      state.view = "host-setup";
      render();
    };
    document.getElementById("goJoinBtn").onclick = () => {
      state.setupError = "";
      state.view = "join-setup";
      render();
    };
    document.getElementById("goImportBtn").onclick = () => {
      state.setupError = "";
      state.openImportPanel = true;
      state.view = "host-setup";
      render();
    };
    document.getElementById("goOfflineBtn").onclick = () => {
      state.setupError = "";
      state.view = "offline-setup";
      render();
    };
  }

  function getScenarioOptionsHtml(profileId, selectedId, includeCustom = true) {
    const profile = SCENARIOS.getProfile(profileId);
    let html = `<option value="random" ${selectedId === "random" ? "selected" : ""}>🎲 Zufälliges Szenario</option>`;
    for (const s of profile.scenarios) {
      html += `<option value="${escHtml(s.id)}" ${selectedId === s.id ? "selected" : ""}>${escHtml(s.title)}</option>`;
    }
    if (includeCustom && state.customScenarios.length > 0) {
      const matching = state.customScenarios.filter((c) => c.profileId === profileId || c.profileId === "erwachsene" || c.profileId === "familie");
      if (matching.length > 0) {
        html += `<optgroup label="Importierte Szenarien">`;
        for (const c of matching) {
          html += `<option value="${escHtml(c.id)}" ${selectedId === c.id ? "selected" : ""}>📂 ${escHtml(c.title)} (max. ${Math.min(12, c.characters.length)} Sp.)</option>`;
        }
        html += `</optgroup>`;
      }
    }
    return html;
  }

  function findCustomScenarioById(id) {
    return state.customScenarios.find((s) => s.id === id) || null;
  }

  function renderImportResultBox(res) {
    if (!res) return "";
    if (!res.ok) {
      return `
        <div class="card-soft" role="alert" style="padding:0.75rem 0.9rem;border-color:var(--danger);color:var(--danger);font-size:0.84rem;">
          <strong>Import fehlgeschlagen:</strong>
          <ul style="margin:0.35rem 0 0;padding-left:1.15rem;">
            ${(res.errors || []).map((e) => `<li>${escHtml(e)}</li>`).join("")}
          </ul>
        </div>
      `;
    }
    const badgeLabel =
      res.mode === "scenario"
        ? "Szenario-Vorlage (Solver aktiv)"
        : res.verificationStatus === "verified_logic"
        ? "Fester Fall · Logik 100 % verifiziert"
        : "Fester Fall · Freitext-Hinweise";
    return `
      <div class="card-soft" style="padding:0.75rem 0.9rem;border-color:var(--ok);font-size:0.84rem;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.4rem;">
          <span class="badge badge-ok">✅ ${escHtml(badgeLabel)}</span>
          <strong>${escHtml(res.title)}</strong>
        </div>
        ${
          res.warnings && res.warnings.length > 0
            ? `<ul class="muted" style="margin:0.4rem 0 0;padding-left:1.15rem;font-size:0.79rem;">
                ${res.warnings.map((w) => `<li>${escHtml(w)}</li>`).join("")}
              </ul>`
            : ""
        }
      </div>
    `;
  }

  function renderHostSetup() {
    const f = state.form;
    const extFixed = state.activeExternalFixed;
    const modelOpts = Object.entries(STORY.GEMINI_MODEL_CONFIG)
      .map(([id, cfg]) => `<option value="${escHtml(id)}" ${f.model === id ? "selected" : ""}>${escHtml(cfg.label)}</option>`)
      .join("");

    const savedScenariosHtml =
      state.customScenarios.length > 0
        ? `
        <div style="display:grid;gap:0.35rem;">
          <div class="label" style="margin:0;">Gespeicherte eigene Szenarien</div>
          ${state.customScenarios
            .map(
              (s) => `
            <div class="card-soft" style="padding:0.45rem 0.65rem;display:flex;align-items:center;justify-content:space-between;gap:0.5rem;font-size:0.82rem;">
              <span><strong>${escHtml(s.title)}</strong> <span class="muted">(${escHtml(s.profileId)}, ${s.characters.length} Rollen)</span></span>
              <button type="button" class="btn btn-ghost delete-custom-scenario-btn" data-sid="${escHtml(s.id)}" style="color:var(--danger);padding:0.2rem 0.45rem;font-size:0.76rem;">Entfernen</button>
            </div>`
            )
            .join("")}
        </div>`
        : "";

    return `
      <div style="display:flex;align-items:center;gap:0.5rem;margin-bottom:0.85rem;">
        <button id="backHomeBtn" class="btn btn-ghost">← Zurück</button>
        <h2 class="font-serif-display" style="margin:0;font-size:1.45rem;">Neues Spiel erstellen</h2>
      </div>

      ${state.setupError ? `<div class="card-soft" role="alert" style="padding:0.75rem 0.9rem;margin-bottom:0.9rem;border-color:var(--danger);color:var(--danger);font-size:0.88rem;">${escHtml(state.setupError)}</div>` : ""}

      <div class="card" style="padding:1.15rem;display:grid;gap:0.95rem;">
        <div>
          <label class="label" for="hostNick">Dein Name / Spitzname am Tisch</label>
          <input id="hostNick" class="input" type="text" maxlength="24" placeholder="z. B. Stefan" value="${escHtml(state.nickname)}" />
        </div>

        ${
          extFixed
            ? `
          <div class="card-soft" style="padding:0.85rem 0.95rem;border-color:var(--accent);display:grid;gap:0.45rem;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;flex-wrap:wrap;">
              <span class="badge badge-accent">📂 Externer fester Fall aktiv</span>
              <button id="clearExternalFixedBtn" type="button" class="btn btn-ghost" style="padding:0.2rem 0.5rem;font-size:0.78rem;">Zurück zum Generator</button>
            </div>
            <div style="font-weight:700;font-size:1rem;">${escHtml(extFixed.title)}</div>
            <div class="muted" style="font-size:0.82rem;">
              ${extFixed.playerCount} feste Rollen · ${extFixed.victimMode === "player" ? "Spieler-Opfer" : "NPC-Opfer"} ·
              ${extFixed.verificationStatus === "verified_logic" ? "Logik 100 % verifiziert" : "Freitext-Hinweise"}
            </div>
          </div>
        `
            : `
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:0.8rem;">
          <div>
            <label class="label" for="profileSelect">Setting & Altersprofil</label>
            <select id="profileSelect" class="select">
              <option value="erwachsene" ${f.profileId === "erwachsene" ? "selected" : ""}>Erwachsene-Krimi (ab 14 J.)</option>
              <option value="familie" ${f.profileId === "familie" ? "selected" : ""}>Familien-Geheimnis (ab 8–10 J., gewaltfrei)</option>
            </select>
          </div>
          <div>
            <label class="label" for="scenarioSelect">Szenario</label>
            <select id="scenarioSelect" class="select">
              ${getScenarioOptionsHtml(f.profileId, f.scenarioId)}
            </select>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:0.8rem;">
          <div>
            <label class="label" for="playerCountSelect">Anzahl Mitspieler</label>
            <select id="playerCountSelect" class="select">
              ${Array.from({ length: 8 }, (_, i) => i + 5)
                .map((n) => `<option value="${n}" ${Number(f.playerCount) === n ? "selected" : ""}>${n} Spieler</option>`)
                .join("")}
            </select>
          </div>
          <div>
            <label class="label" for="victimModeSelect">Opfer-Modus</label>
            <select id="victimModeSelect" class="select">
              <option value="npc" ${f.victimMode === "npc" ? "selected" : ""}>NPC-Opfer (alle ermitteln)</option>
              <option value="player" ${f.victimMode === "player" ? "selected" : ""}>Spieler-Opfer (1 Geist-Zeuge)</option>
            </select>
          </div>
          <div>
            <label class="label" for="seedInput">Seed (optional)</label>
            <input id="seedInput" class="input" type="number" placeholder="zufällig" value="${escHtml(f.seed)}" />
          </div>
        </div>
        `
        }
      </div>

      <details id="importDetails" class="card" style="margin-top:0.9rem;padding:1rem 1.15rem;" ${state.openImportPanel ? "open" : ""}>
        <summary style="cursor:pointer;font-weight:700;font-size:0.96rem;display:flex;align-items:center;justify-content:space-between;list-style:none;">
          <span>📂 Externen Fall / Szenario mitbringen (JSON)</span>
          <span class="badge badge-neutral">${escHtml(CASE_FORMAT.FORMAT_VERSION)}</span>
        </summary>
        <div style="margin-top:0.9rem;display:grid;gap:0.8rem;">
          <p class="muted" style="margin:0;font-size:0.83rem;line-height:1.45;">
            Lade eine <code>.json</code>-Datei hoch oder füge JSON ein — entweder als <strong>Szenario-Vorlage</strong> (unser Solver baut daraus beliebig viele eindeutige Fälle) oder als <strong>festen Fall</strong> (5–12 Rollen, optional mit Logik-Struktur). Deine Gäste brauchen keine Datei!
          </p>

          <div style="display:flex;flex-wrap:wrap;gap:0.5rem;">
            <label class="btn btn-secondary" style="cursor:pointer;font-size:0.84rem;padding:0.5rem 0.85rem;">
              📁 JSON-Datei wählen
              <input id="importFileInput" type="file" accept=".json,application/json" class="hidden" />
            </label>
            <button id="dlExampleScenarioBtn" type="button" class="btn btn-ghost" style="font-size:0.82rem;">⬇ Beispiel: Szenario</button>
            <button id="dlExampleFixedBtn" type="button" class="btn btn-ghost" style="font-size:0.82rem;">⬇ Beispiel: Fester Fall</button>
          </div>

          <div>
            <label class="label" for="importJsonTextarea">JSON einfügen</label>
            <textarea id="importJsonTextarea" class="textarea" rows="5" placeholder='{"format":"krimi-case/v1","mode":"scenario", ...}' style="font-family:monospace;font-size:0.78rem;">${escHtml(state.importRawText)}</textarea>
          </div>

          <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
            <button id="validateImportBtn" type="button" class="btn btn-primary" style="font-size:0.88rem;padding:0.55rem 0.95rem;">✓ Prüfen &amp; übernehmen</button>
            <button id="clearImportTextBtn" type="button" class="btn btn-ghost" style="font-size:0.82rem;">Leeren</button>
          </div>

          ${renderImportResultBox(state.importResult)}
          ${savedScenariosHtml}
        </div>
      </details>

      <details class="card" style="margin-top:0.9rem;padding:1rem 1.15rem;" ${f.apiKey || state.aiLogs.length > 0 ? "open" : ""}>
        <summary style="cursor:pointer;font-weight:700;font-size:0.96rem;display:flex;align-items:center;justify-content:space-between;list-style:none;">
          <span>✨ Optional: KI-Story-Veredelung (Gemini Free Tier)</span>
          <span class="badge badge-neutral">nur Host</span>
        </summary>
        <div style="margin-top:0.9rem;display:grid;gap:0.8rem;">
          <p class="muted" style="margin:0;font-size:0.83rem;line-height:1.45;">
            Dein API Key bleibt <strong>ausschließlich lokal auf deinem Gerät</strong> und wird niemals an andere Spieler gesendet. Die fertigen, geprüften Rollen-Texte verteilt dein Gerät direkt per P2P.
          </p>

          <div>
            <label class="label" for="geminiKeyInput">Gemini API Key</label>
            <div style="display:flex;gap:0.45rem;">
              <input id="geminiKeyInput" class="input" type="${f.showApiKey ? "text" : "password"}" autocomplete="off" placeholder="AIza..." value="${escHtml(f.apiKey)}" />
              <button id="toggleKeyVisBtn" type="button" class="btn btn-secondary" title="Anzeigen/Verbergen">${f.showApiKey ? "🙈" : "👁️"}</button>
              <button id="clearKeyBtn" type="button" class="btn btn-danger" title="Lokal gespeicherten Key löschen">Löschen</button>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:0.75rem;">
            <div>
              <label class="label" for="geminiModelSelect">Modell</label>
              <select id="geminiModelSelect" class="select">${modelOpts}</select>
            </div>
            <div>
              <label class="label" for="thinkingSelect">Denktiefe / Tempo</label>
              <select id="thinkingSelect" class="select">
                <option value="minimal" ${f.thinkingMode === "minimal" ? "selected" : ""}>Ultraschnell (empfohlen)</option>
                <option value="low" ${f.thinkingMode === "low" ? "selected" : ""}>Niedrig (ausgewogen)</option>
                <option value="medium" ${f.thinkingMode === "medium" ? "selected" : ""}>Mittel</option>
                <option value="high" ${f.thinkingMode === "high" ? "selected" : ""}>Hoch (langsamer)</option>
              </select>
            </div>
          </div>

          <div>
            <label class="label" for="customThemeInput">Wunsch-Motto / Atmosphäre (optional)</label>
            <input id="customThemeInput" class="input" type="text" maxlength="120" placeholder="z. B. Silvesterabend mit trockenem Humor" value="${escHtml(f.customTheme)}" />
          </div>

          ${state.aiStatus ? `<div class="badge badge-accent" style="width:fit-content;">${escHtml(state.aiStatus)}</div>` : ""}

          <div id="aiLogBox" class="log-box ${state.aiLogs.length === 0 ? "hidden" : ""}">${renderLogLines(state.aiLogs)}</div>
        </div>
      </details>

      <div style="display:flex;flex-wrap:wrap;gap:0.65rem;margin-top:1rem;">
        <button id="startTemplateBtn" class="btn btn-primary" style="flex:1;min-width:200px;" ${state.aiBusy ? "disabled" : ""}>
          ${extFixed ? "⚡ Importierten Fall starten" : "⚡ Sofort mit Vorlagen starten"}
        </button>
        ${
          extFixed && extFixed.verificationStatus === "text_only"
            ? ""
            : `<button id="startAiBtn" class="btn btn-secondary" style="flex:1;min-width:200px;" ${state.aiBusy ? "disabled" : ""}>
                ${state.aiBusy ? "⏳ Generiere KI-Story..." : "✨ Mit KI-Story starten"}
              </button>`
        }
        ${state.aiBusy ? `<button id="abortAiBtn" class="btn btn-danger">Abbrechen</button>` : ""}
      </div>
      <p class="muted" style="font-size:0.8rem;margin:0.65rem 0 0;line-height:1.4;">
        Hinweis: Auch als Host siehst du <strong>zu keinem Zeitpunkt</strong> die Lösung oder fremde Rollen — der Fall wird im Arbeitsspeicher erzeugt und erst im Finale enthüllt.
      </p>
    `;
  }

  function syncHostFormFromDom() {
    const nick = document.getElementById("hostNick");
    if (nick) {
      state.nickname = nick.value.trim();
      localStorage.setItem(LS_KEY_NICK, state.nickname);
    }
    const profileEl = document.getElementById("profileSelect");
    if (profileEl) state.form.profileId = profileEl.value;
    const scenarioEl = document.getElementById("scenarioSelect");
    if (scenarioEl) state.form.scenarioId = scenarioEl.value;
    const countEl = document.getElementById("playerCountSelect");
    if (countEl) state.form.playerCount = Number(countEl.value);
    const victimEl = document.getElementById("victimModeSelect");
    if (victimEl) state.form.victimMode = victimEl.value;
    const seedEl = document.getElementById("seedInput");
    if (seedEl) state.form.seed = seedEl.value.trim();
    const keyEl = document.getElementById("geminiKeyInput");
    if (keyEl) {
      state.form.apiKey = keyEl.value.trim();
      if (state.form.apiKey) localStorage.setItem(LS_KEY_GEMINI, state.form.apiKey);
    }
    const modelEl = document.getElementById("geminiModelSelect");
    if (modelEl) state.form.model = modelEl.value;
    const thinkEl = document.getElementById("thinkingSelect");
    if (thinkEl) state.form.thinkingMode = thinkEl.value;
    const themeEl = document.getElementById("customThemeInput");
    if (themeEl) state.form.customTheme = themeEl.value.trim();
    const impEl = document.getElementById("importJsonTextarea");
    if (impEl) state.importRawText = impEl.value;
  }

  function handleApplyExternalJson(rawText) {
    state.importRawText = rawText;
    const res = CASE_FORMAT.parseAndValidateExternalCase(rawText, ENGINE, SCENARIOS);
    state.importResult = res;
    if (res.ok && res.mode === "scenario") {
      // Save/replace in customScenarios and select immediately
      state.customScenarios = state.customScenarios.filter((s) => s.id !== res.scenario.id);
      state.customScenarios.unshift(res.scenario);
      saveCustomScenarios(state.customScenarios);
      state.activeExternalFixed = null;
      state.form.profileId = res.profileId;
      state.form.scenarioId = res.scenario.id;
      if (state.form.playerCount > res.maxPlayers) {
        state.form.playerCount = res.maxPlayers;
      }
      showToast(`Szenario „${res.title}“ importiert & gespeichert!`, "ok");
    } else if (res.ok && res.mode === "fixed_case") {
      state.activeExternalFixed = res;
      state.form.profileId = res.profileId;
      showToast(`Fester Fall „${res.title}“ übernommen!`, "ok");
    } else {
      showToast("Import-Prüfung fehlgeschlagen — siehe Hinweise.", "err");
    }
    state.openImportPanel = true;
    render();
  }

  function bindHostSetup() {
    document.getElementById("backHomeBtn").onclick = () => {
      syncHostFormFromDom();
      state.view = "home";
      render();
    };
    const importDet = document.getElementById("importDetails");
    if (importDet) importDet.ontoggle = () => { state.openImportPanel = importDet.open; };

    const clearFixedBtn = document.getElementById("clearExternalFixedBtn");
    if (clearFixedBtn) {
      clearFixedBtn.onclick = () => {
        syncHostFormFromDom();
        state.activeExternalFixed = null;
        render();
      };
    }

    const profSel = document.getElementById("profileSelect");
    if (profSel) {
      profSel.onchange = (e) => {
        syncHostFormFromDom();
        state.form.profileId = e.target.value;
        state.form.scenarioId = "random";
        document.getElementById("scenarioSelect").innerHTML = getScenarioOptionsHtml(state.form.profileId, "random");
      };
    }

    const fileInput = document.getElementById("importFileInput");
    if (fileInput) {
      fileInput.onchange = (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          syncHostFormFromDom();
          handleApplyExternalJson(String(reader.result || ""));
        };
        reader.readAsText(file, "utf-8");
      };
    }

    document.getElementById("dlExampleScenarioBtn").onclick = () => {
      downloadJsonFile(CASE_FORMAT.getExampleScenarioJson(), "beispiel_szenario.krimi.json");
      showToast("Beispiel-Szenario heruntergeladen!", "ok");
    };
    document.getElementById("dlExampleFixedBtn").onclick = () => {
      downloadJsonFile(CASE_FORMAT.getExampleFixedCaseJson(ENGINE, SCENARIOS), "beispiel_fester_fall.krimi.json");
      showToast("Beispiel-Fall heruntergeladen!", "ok");
    };
    document.getElementById("validateImportBtn").onclick = () => {
      syncHostFormFromDom();
      handleApplyExternalJson(state.importRawText);
    };
    document.getElementById("clearImportTextBtn").onclick = () => {
      state.importRawText = "";
      state.importResult = null;
      render();
    };
    document.querySelectorAll(".delete-custom-scenario-btn").forEach((btn) => {
      btn.onclick = () => {
        const sid = btn.getAttribute("data-sid");
        state.customScenarios = state.customScenarios.filter((s) => s.id !== sid);
        saveCustomScenarios(state.customScenarios);
        if (state.form.scenarioId === sid) state.form.scenarioId = "random";
        showToast("Szenario entfernt.", "ok");
        render();
      };
    });

    document.getElementById("toggleKeyVisBtn").onclick = () => {
      syncHostFormFromDom();
      state.form.showApiKey = !state.form.showApiKey;
      render();
    };
    document.getElementById("clearKeyBtn").onclick = () => {
      state.form.apiKey = "";
      localStorage.removeItem(LS_KEY_GEMINI);
      showToast("Gespeicherter Gemini API Key wurde lokal gelöscht.", "ok");
      render();
    };
    document.getElementById("startTemplateBtn").onclick = () => launchHostRoom(false);
    const startAiBtn = document.getElementById("startAiBtn");
    if (startAiBtn) startAiBtn.onclick = () => launchHostRoom(true);
    const abortBtn = document.getElementById("abortAiBtn");
    if (abortBtn) {
      abortBtn.onclick = () => {
        if (aiAbortCtrl) aiAbortCtrl.abort();
      };
    }
  }

  async function launchHostRoom(useAi) {
    syncHostFormFromDom();
    state.setupError = "";
    const hostName = state.nickname || "Host";

    if (useAi && !state.form.apiKey) {
      state.setupError = "Bitte gib zuerst einen Gemini API Key ein — oder starte sofort mit den geprüften Vorlagen.";
      render();
      return;
    }

    // 1. Fest importierten Fall nutzen ODER deterministischen Fall berechnen (inkl. customScenario!)
    let game;
    if (state.activeExternalFixed && state.activeExternalFixed.game) {
      game = state.activeExternalFixed.game;
    } else {
      const customScenario = findCustomScenarioById(state.form.scenarioId);
      const effectiveCount = customScenario
        ? Math.min(state.form.playerCount, Math.min(12, customScenario.characters.length))
        : state.form.playerCount;
      game = ENGINE.generateGame({
        playerCount: effectiveCount,
        victimMode: state.form.victimMode,
        profileId: state.form.profileId,
        scenarioId: state.form.scenarioId,
        seed: state.form.seed || undefined,
        customScenario,
      });
    }

    if (!game.verification || !game.verification.ok) {
      state.setupError = "Der Solver konnte für diese Kombination keinen konfliktfreien Fall finden. Bitte anderen Seed versuchen.";
      render();
      return;
    }

    let storyOverlay = null;
    if (useAi) {
      state.aiBusy = true;
      state.aiLogs = [];
      state.aiStatus = "Starte Gemini-Veredelung...";
      aiAbortCtrl = new AbortController();
      render();
      const box = document.getElementById("aiLogBox");
      if (box) box.classList.remove("hidden");
      try {
        const res = await STORY.enrichGameWithGemini({
          apiKey: state.form.apiKey,
          game,
          model: state.form.model,
          thinkingMode: state.form.thinkingMode,
          customTheme: state.form.customTheme,
          idleTimeoutSec: 45,
          autoFallback: true,
          onLog: pushAiLog,
          onStatus: (s) => {
            state.aiStatus = s;
          },
          signal: aiAbortCtrl.signal,
        });
        storyOverlay = res.overlay;
        showToast(`KI-Story bereit (${res.modelUsed}, ${(res.elapsedMs / 1000).toFixed(1)}s)`, "ok");
      } catch (err) {
        pushAiLog(`Fallback auf Vorlagen: ${err.message}`, "warn");
        showToast("KI nicht erreichbar — starte sauber mit den geprüften Vorlagen.", "err", 4800);
        storyOverlay = null;
      } finally {
        state.aiBusy = false;
        aiAbortCtrl = null;
      }
    }

    // 2. P2P-Raum starten (mit automatischem Fallback-Hinweis falls PeerJS blockiert ist)
    const roomCode = SYNC.generateRoomCode(5);
    state.p2pLogs = [];
    state.roomCode = roomCode;
    state.mode = "host";

    hostRoom = new SYNC.KrimiHostRoom({
      roomCode,
      game,
      storyOverlay,
      engine: ENGINE,
      onStateChange: handleIncomingPacket,
      onLog: pushP2pLog,
    });

    const hostToken = getSessionToken(roomCode);
    hostRoom.registerHostPlayer(hostToken, hostName);
    state.view = "session";
    render();

    try {
      await hostRoom.startPeer();
      showToast(`Raum ${roomCode} ist live!`, "ok");
      try {
        const url = new URL(window.location.href);
        url.searchParams.set("room", roomCode);
        window.history.replaceState({}, "", url.toString());
      } catch (_) {}
    } catch (err) {
      pushP2pLog(`P2P nicht verfügbar: ${err.message}`, "err");
      showToast(`P2P-Hinweis: ${err.message} — Offline-Seed ist ${game.seed}!`, "err", 6500);
    }
  }

  function renderJoinSetup() {
    return `
      <div style="display:flex;align-items:center;gap:0.5rem;margin-bottom:0.85rem;">
        <button id="backHomeBtn" class="btn btn-ghost">← Zurück</button>
        <h2 class="font-serif-display" style="margin:0;font-size:1.45rem;">Mit Raumcode beitreten</h2>
      </div>

      ${state.setupError ? `<div class="card-soft" role="alert" style="padding:0.75rem 0.9rem;margin-bottom:0.9rem;border-color:var(--danger);color:var(--danger);font-size:0.88rem;">${escHtml(state.setupError)}</div>` : ""}

      <div class="card" style="padding:1.15rem;display:grid;gap:0.9rem;">
        <div>
          <label class="label" for="joinRoomInput">5-stelliger Raumcode</label>
          <input id="joinRoomInput" class="input" type="text" maxlength="8" placeholder="z. B. A7K9P" value="${escHtml(state.roomCode)}" style="text-transform:uppercase;font-family:monospace;font-size:1.2rem;letter-spacing:0.15em;" />
        </div>
        <div>
          <label class="label" for="joinNickInput">Dein Name / Spitzname</label>
          <input id="joinNickInput" class="input" type="text" maxlength="24" placeholder="z. B. Mia" value="${escHtml(state.nickname)}" />
        </div>
        <label style="display:flex;align-items:center;gap:0.55rem;font-size:0.84rem;cursor:pointer;">
          <input id="testTabModeCheck" type="checkbox" ${state.testTabMode ? "checked" : ""} />
          <span>🧪 <strong>Test-Tab-Modus</strong> (eigenes Spieler-Token nur für diesen Tab — ideal zum Testen mit mehreren Tabs im selben Browser)</span>
        </label>
        <button id="connectBtn" class="btn btn-primary" ${state.connecting ? "disabled" : ""}>
          ${state.connecting ? "⏳ Verbinde..." : "🔑 Raum beitreten"}
        </button>

        <div id="p2pLogBox" class="log-box ${state.p2pLogs.length === 0 ? "hidden" : ""}">${renderLogLines(state.p2pLogs)}</div>
      </div>

      <p class="muted" style="font-size:0.82rem;margin:0.85rem 0 0;line-height:1.45;">
        Falls du kurz die Seite neu lädst, bekommst du über dein lokales Token automatisch wieder exakt deine Rolle zurück. Klappt WebRTC im WLAN/Mobilfunk (z. B. bei aktivem VPN) nicht? Wechsle auf den <button id="switchOfflineLink" class="btn-ghost" style="padding:0;text-decoration:underline;color:var(--accent);">Offline / Seed-Modus</button>.
      </p>
    `;
  }

  function bindJoinSetup() {
    document.getElementById("backHomeBtn").onclick = () => {
      state.view = "home";
      render();
    };
    document.getElementById("switchOfflineLink").onclick = () => {
      state.view = "offline-setup";
      render();
    };
    const testCheck = document.getElementById("testTabModeCheck");
    if (testCheck) {
      testCheck.onchange = () => {
        state.testTabMode = testCheck.checked;
      };
    }
    document.getElementById("connectBtn").onclick = async () => {
      const code = document.getElementById("joinRoomInput").value.trim().toUpperCase();
      const nick = document.getElementById("joinNickInput").value.trim() || "Gast";
      if (testCheck) state.testTabMode = testCheck.checked;
      if (!code || code.length < 4) {
        state.setupError = "Bitte gib einen gültigen Raumcode ein.";
        render();
        return;
      }
      state.roomCode = code;
      state.nickname = nick;
      if (!state.testTabMode) {
        localStorage.setItem(LS_KEY_NICK, nick);
      }
      state.setupError = "";
      state.connecting = true;
      state.p2pLogs = [];
      render();

      const token = getSessionToken(code);
      clientRoom = new SYNC.KrimiClientRoom({
        roomCode: code,
        token,
        nickname: nick,
        onStateChange: handleIncomingPacket,
        onError: (msg) => {
          showToast(msg, "err", 5000);
        },
        onLog: pushP2pLog,
      });

      try {
        state.mode = "client";
        const initialPacket = await clientRoom.connect();
        state.connecting = false;
        state.view = "session";
        handleIncomingPacket(initialPacket);
        showToast(`Verbunden mit Raum ${code}!`, "ok");
      } catch (err) {
        if (clientRoom) {
          clientRoom.destroy();
          clientRoom = null;
        }
        state.mode = null;
        state.connecting = false;
        state.setupError = err.message || "Verbindung fehlgeschlagen.";
        render();
      }
    };
  }

  function renderOfflineSetup() {
    const f = state.form;
    const slotOptions = Array.from({ length: Number(f.playerCount) }, (_, i) => {
      return `<option value="${i}" ${state.offlineSlot === i ? "selected" : ""}>Rolle #${i + 1}</option>`;
    }).join("");

    return `
      <div style="display:flex;align-items:center;gap:0.5rem;margin-bottom:0.85rem;">
        <button id="backHomeBtn" class="btn btn-ghost">← Zurück</button>
        <h2 class="font-serif-display" style="margin:0;font-size:1.45rem;">Offline / Seed-Modus</h2>
      </div>

      ${state.setupError ? `<div class="card-soft" role="alert" style="padding:0.75rem 0.9rem;margin-bottom:0.9rem;border-color:var(--danger);color:var(--danger);font-size:0.88rem;">${escHtml(state.setupError)}</div>` : ""}

      <div class="card" style="padding:1.15rem;display:grid;gap:0.9rem;">
        <p class="muted" style="margin:0;font-size:0.85rem;line-height:1.45;">
          Ohne Internet oder bei blockiertem WebRTC: Alle Geräte stellen exakt denselben <strong>Seed</strong>, dasselbe Szenario und dieselbe Spielerzahl ein — und jede Person wählt nur ihre eigene <strong>Rollennummer #1–N</strong>!
        </p>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:0.8rem;">
          <div>
            <label class="label" for="offProfile">Setting</label>
            <select id="offProfile" class="select">
              <option value="erwachsene" ${f.profileId === "erwachsene" ? "selected" : ""}>Erwachsene-Krimi (ab 14 J.)</option>
              <option value="familie" ${f.profileId === "familie" ? "selected" : ""}>Familien-Geheimnis (ab 8–10 J.)</option>
            </select>
          </div>
          <div>
            <label class="label" for="offScenario">Szenario</label>
            <select id="offScenario" class="select">${getScenarioOptionsHtml(f.profileId, f.scenarioId)}</select>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:0.8rem;">
          <div>
            <label class="label" for="offCount">Mitspieler</label>
            <select id="offCount" class="select">
              ${Array.from({ length: 8 }, (_, i) => i + 5)
                .map((n) => `<option value="${n}" ${Number(f.playerCount) === n ? "selected" : ""}>${n} Spieler</option>`)
                .join("")}
            </select>
          </div>
          <div>
            <label class="label" for="offVictim">Opfer-Modus</label>
            <select id="offVictim" class="select">
              <option value="npc" ${f.victimMode === "npc" ? "selected" : ""}>NPC-Opfer</option>
              <option value="player" ${f.victimMode === "player" ? "selected" : ""}>Spieler-Opfer</option>
            </select>
          </div>
          <div>
            <label class="label" for="offSeed">Gemeinsamer Seed</label>
            <input id="offSeed" class="input" type="number" placeholder="z. B. 4219" value="${escHtml(f.seed || "4219")}" />
          </div>
          <div>
            <label class="label" for="offSlot">Deine Rollennummer</label>
            <select id="offSlot" class="select">${slotOptions}</select>
          </div>
        </div>

        <button id="startOfflineBtn" class="btn btn-primary">🎲 Meine geheime Rolle öffnen</button>
      </div>
    `;
  }

  function bindOfflineSetup() {
    document.getElementById("backHomeBtn").onclick = () => {
      state.view = "home";
      render();
    };
    document.getElementById("offProfile").onchange = (e) => {
      state.form.profileId = e.target.value;
      state.form.scenarioId = "random";
      document.getElementById("offScenario").innerHTML = getScenarioOptionsHtml(state.form.profileId, "random");
    };
    document.getElementById("offCount").onchange = (e) => {
      state.form.playerCount = Number(e.target.value);
      if (state.offlineSlot >= state.form.playerCount) state.offlineSlot = 0;
      const sel = document.getElementById("offSlot");
      sel.innerHTML = Array.from({ length: state.form.playerCount }, (_, i) => `<option value="${i}" ${state.offlineSlot === i ? "selected" : ""}>Rolle #${i + 1}</option>`).join("");
    };
    document.getElementById("startOfflineBtn").onclick = () => {
      state.form.profileId = document.getElementById("offProfile").value;
      state.form.scenarioId = document.getElementById("offScenario").value;
      state.form.playerCount = Number(document.getElementById("offCount").value);
      state.form.victimMode = document.getElementById("offVictim").value;
      state.form.seed = document.getElementById("offSeed").value.trim() || "4219";
      state.offlineSlot = Number(document.getElementById("offSlot").value);

      offlineFullGame = ENGINE.generateGame({
        playerCount: state.form.playerCount,
        victimMode: state.form.victimMode,
        profileId: state.form.profileId,
        scenarioId: state.form.scenarioId,
        seed: Number(state.form.seed),
      });
      if (!offlineFullGame.verification || !offlineFullGame.verification.ok) {
        state.setupError = "Ungültiger Seed für diese Kombination. Bitte eine andere Zahl wählen.";
        render();
        return;
      }
      state.mode = "offline";
      state.offlinePhaseIdx = 0;
      state.offlineVote = null;
      state.lastRenderedPhase = null;
      state.view = "session";
      handleIncomingPacket(buildOfflinePacket());
    };
  }

  // ===================== SESSION (LOBBY / GAME / FINALE / REVEAL) =====================

  function renderSession() {
    const p = state.packet;
    if (!p) return;

    if (p.phase === "lobby") {
      appRoot.innerHTML = renderLobby(p);
      bindLobby(p);
    } else if (p.phase === "finale") {
      appRoot.innerHTML = renderFinale(p);
      bindFinale(p);
    } else if (p.phase === "reveal") {
      appRoot.innerHTML = renderReveal(p);
      bindReveal();
    } else {
      appRoot.innerHTML = renderGamePhase(p);
      bindGamePhase(p);
    }
    renderFooterGate();
  }

  function renderLobby(p) {
    const baseOrigin = `${window.location.origin}${window.location.pathname}`;
    const inviteUrl = `${baseOrigin}?room=${encodeURIComponent(state.roomCode)}`;
    const claimed = (p.roster || []).filter((r) => r.claimed).length;
    const openSlots = Math.max(0, p.totalPlayers - claimed);
    const botCount = (p.roster || []).filter((r) => r.isBot).length;
    const testTabLinks = Array.from({ length: openSlots }, (_, i) => {
      const label = `Test ${claimed + i + 1}`;
      const href = `${baseOrigin}?room=${encodeURIComponent(state.roomCode)}&test=1&nick=${encodeURIComponent(label)}`;
      return `<a href="${escHtml(href)}" target="_blank" rel="noopener" class="btn btn-secondary" style="font-size:0.78rem;padding:0.4rem 0.65rem;">↗ ${escHtml(label)}</a>`;
    }).join("");

    const extBadge = p.verificationSummary?.isExternal
      ? p.verificationSummary.textOnly
        ? `<span class="badge badge-neutral" style="font-size:0.7rem;">📂 Extern · Freitext</span>`
        : `<span class="badge badge-ok" style="font-size:0.7rem;">📂 Extern · Logik OK</span>`
      : "";

    return `
      <section class="card" style="padding:1.25rem;text-align:center;">
        <div style="display:flex;justify-content:center;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.5rem;">
          <span class="badge badge-accent">${escHtml(p.profile.shortLabel)} · ${p.victimMode === "player" ? "Spieler-Opfer" : "NPC-Opfer"}</span>
          ${extBadge}
        </div>
        <h2 class="font-serif-display" style="margin:0 0 0.35rem;font-size:1.55rem;">${escHtml(p.scenario.title)}</h2>
        <p class="muted" style="margin:0 0 1rem;font-size:0.86rem;">
          Teile diesen Raumcode — sobald alle <strong>${p.totalPlayers}</strong> Personen beigetreten sind und „Bereit“ tippen, startet das Spiel automatisch.
        </p>

        <div class="card-soft" style="padding:0.9rem;display:inline-block;min-width:210px;">
          <div class="muted" style="font-size:0.72rem;font-weight:700;letter-spacing:0.12em;">RAUMCODE</div>
          <div class="room-code-big">${escHtml(state.roomCode)}</div>
        </div>

        <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:0.55rem;margin-top:0.95rem;">
          <button id="copyInviteBtn" class="btn btn-secondary">🔗 Einladungslink kopieren</button>
          <button id="copyCodeBtn" class="btn btn-ghost">Code kopieren</button>
        </div>
        <div class="muted" style="font-size:0.76rem;margin-top:0.75rem;">
          Fallback-Seed (falls P2P blockiert): <code style="font-family:monospace;">${escHtml(p.seed)}</code>
          ${p.usedAiStory ? ` · <span class="badge badge-ok" style="font-size:0.7rem;">✨ KI-Story aktiv</span>` : ""}
        </div>
      </section>

      <section class="card" style="padding:1.1rem;margin-top:0.95rem;">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;margin-bottom:0.7rem;">
          <div style="font-weight:700;">Tisch-Besetzung</div>
          <span id="lobbyCountBadge" class="badge badge-neutral">${claimed} / ${p.totalPlayers} beigetreten</span>
        </div>
        <div id="lobbyRoster" style="display:grid;gap:0.45rem;">
          ${renderRosterCards(p)}
        </div>
        <p class="muted" style="font-size:0.78rem;margin:0.7rem 0 0;">
          Rollen bleiben bis zum Start geheim — niemand (auch der Host nicht) sieht fremde Zuteilungen.
        </p>
      </section>

      ${
        state.mode === "host"
          ? `
          <details id="lobbyTestDetails" class="card" style="margin-top:0.9rem;padding:0.85rem 1rem;" ${state.showLobbyTestPanel ? "open" : ""}>
            <summary style="cursor:pointer;font-size:0.88rem;font-weight:700;display:flex;align-items:center;justify-content:space-between;list-style:none;">
              <span>🧪 Test-Modus (ohne 5 Handys testen)</span>
              <span class="badge badge-neutral">${openSlots} frei${botCount > 0 ? ` · ${botCount} Bot(s)` : ""}</span>
            </summary>
            <div style="margin-top:0.75rem;display:grid;gap:0.75rem;">
              <div style="font-size:0.82rem;line-height:1.45;" class="muted">
                <strong>Variante A — Allein durchspielen (1 Tab):</strong> Test-Bots füllen die leeren Plätze, klicken automatisch „Bereit“ und stimmen im Finale zufällig ab — du steuerst das Tempo komplett selbst.
              </div>
              <div style="display:flex;flex-wrap:wrap;gap:0.5rem;">
                ${openSlots > 0 ? `<button id="fillBotsBtn" type="button" class="btn btn-primary" style="font-size:0.84rem;padding:0.5rem 0.9rem;">🤖 ${openSlots} freie Plätze mit Test-Bots füllen</button>` : ""}
                ${botCount > 0 ? `<button id="removeBotsBtn" type="button" class="btn btn-danger" style="font-size:0.82rem;padding:0.45rem 0.8rem;">Test-Bots entfernen</button>` : ""}
              </div>
              ${
                openSlots > 0
                  ? `
                <div style="font-size:0.82rem;line-height:1.45;" class="muted">
                  <strong>Variante B — Echtes P2P in mehreren Tabs:</strong> Jeder Link öffnet einen Tab mit eigenem <code>sessionStorage</code>-Token im selben Browser.
                </div>
                <div style="display:flex;flex-wrap:wrap;gap:0.4rem;">
                  ${testTabLinks}
                </div>`
                  : ""
              }
            </div>
          </details>

          <details class="card-soft" style="margin-top:0.75rem;padding:0.75rem 0.9rem;">
            <summary style="cursor:pointer;font-size:0.84rem;font-weight:600;" class="muted">Verbindungs-Log anzeigen</summary>
            <div id="p2pLogBox" class="log-box" style="margin-top:0.55rem;">${renderLogLines(state.p2pLogs)}</div>
          </details>`
          : ""
      }
      <input id="hiddenInviteVal" type="hidden" value="${escHtml(inviteUrl)}" />
    `;
  }

  function renderRosterCards(p) {
    return (p.roster || [])
      .map((r) => {
        const isMe = p.myRole && r.slotNumber - 1 === p.myRole.playerIdx;
        const statusBadge = !r.claimed
          ? `<span class="badge badge-neutral">Frei</span>`
          : r.ready
          ? `<span class="badge badge-ok">Bereit</span>`
          : r.connected
          ? `<span class="badge badge-accent">Verbunden</span>`
          : `<span class="badge badge-danger">Getrennt</span>`;
        return `
          <div class="card-soft" style="padding:0.6rem 0.8rem;display:flex;align-items:center;justify-content:space-between;gap:0.5rem;">
            <div style="display:flex;align-items:center;gap:0.55rem;min-width:0;">
              <span class="muted" style="font-family:monospace;font-size:0.8rem;width:1.7rem;">#${r.slotNumber}</span>
              <span style="font-weight:${r.claimed ? "600" : "400"};overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">
                ${r.claimed ? escHtml(r.nickname) : '<span class="muted">Wartet auf Spieler*in...</span>'}
                ${isMe ? ' <span class="badge badge-neutral" style="font-size:0.68rem;">Du</span>' : ""}
                ${r.isHost ? ' <span class="badge badge-neutral" style="font-size:0.68rem;">Host</span>' : ""}
                ${r.isBot ? ' <span class="badge badge-neutral" style="font-size:0.68rem;">🤖 Bot</span>' : ""}
              </span>
            </div>
            ${statusBadge}
          </div>
        `;
      })
      .join("");
  }

  function bindLobby() {
    document.getElementById("copyInviteBtn").onclick = async () => {
      const url = document.getElementById("hiddenInviteVal").value;
      try {
        await navigator.clipboard.writeText(url);
        showToast("Einladungslink kopiert!", "ok");
      } catch (_) {
        showToast(url, "info", 5000);
      }
    };
    document.getElementById("copyCodeBtn").onclick = async () => {
      try {
        await navigator.clipboard.writeText(state.roomCode);
        showToast(`Raumcode ${state.roomCode} kopiert!`, "ok");
      } catch (_) {
        showToast(state.roomCode, "info");
      }
    };
    const testDet = document.getElementById("lobbyTestDetails");
    if (testDet) testDet.ontoggle = () => { state.showLobbyTestPanel = testDet.open; };
    const fillBtn = document.getElementById("fillBotsBtn");
    if (fillBtn && hostRoom) {
      fillBtn.onclick = () => {
        state.showLobbyTestPanel = true;
        const added = hostRoom.fillWithTestBots();
        if (added > 0) showToast(`${added} Test-Bot(s) beigetreten — tippe „Bereit zum Starten“!`, "ok");
        render();
      };
    }
    const remBtn = document.getElementById("removeBotsBtn");
    if (remBtn && hostRoom) {
      remBtn.onclick = () => {
        state.showLobbyTestPanel = true;
        const removed = hostRoom.removeTestBots();
        if (removed > 0) showToast(`${removed} Test-Bot(s) entfernt.`, "ok");
        render();
      };
    }
  }

  function renderPhaseStepper(currentPhaseId) {
    const order = ENGINE.PHASES;
    const curIdx = currentPhaseId === "reveal" ? order.length : order.findIndex((p) => p.id === currentPhaseId);
    return `
      <div class="stepper-scroll" style="display:flex;gap:0.35rem;padding-bottom:0.25rem;margin-bottom:0.85rem;">
        ${order
          .map((ph, i) => {
            const cls = i === curIdx ? "badge-accent" : i < curIdx ? "badge-ok" : "badge-neutral";
            const style = i === curIdx ? "border:1px solid var(--accent);" : "";
            return `<span class="badge ${cls}" style="${style}">${i < curIdx ? "✓ " : ""}${escHtml(ph.shortLabel)}</span>`;
          })
          .join("")}
      </div>
    `;
  }

  function intensityBadgeHtml(intensity) {
    if (intensity >= 3) return `<span class="badge badge-danger">🔴 Brisant</span>`;
    if (intensity === 2) return `<span class="badge badge-accent">🟠 Angespannt</span>`;
    return `<span class="badge badge-neutral">⚪ Flüchtig</span>`;
  }

  function renderMyRoleCard(p) {
    const role = p.myRole;
    const phaseIdx = ENGINE.PHASES.findIndex((x) => x.id === p.phase);
    const hasTat = phaseIdx >= 2;
    const isGhost = hasTat && role.isVictim;
    const isCulprit = role.isCulprit;
    const attrLabels = p.profile.attrLabels || {
      aufenthalt: "Aufenthalt vor der Tat",
      zeitluecke: "Zeitlücke",
      zugang: "Zugang",
      gegenstand: "Gegenstand",
      spur: "Spur",
      motiv: "Motiv",
      alibi: "Alibi-Status",
    };

    const statusBannerHtml = state.roleMasked
      ? ""
      : isGhost
      ? `<div class="card-soft" style="padding:0.75rem 0.9rem;border:1px solid var(--accent);background:var(--accent-soft);margin-top:0.7rem;">
          <div style="font-weight:800;font-size:0.95rem;color:var(--accent);">👻 ${escHtml(p.profile.ghostTitle.toUpperCase())}</div>
          <div style="font-size:0.84rem;line-height:1.45;margin-top:0.2rem;">Du bist das Opfer dieses Abends und aus dem Täterkreis ausgeschieden. Hilf mit deinen exklusiven Kernbeweisen bei der Aufklärung!</div>
        </div>`
      : isCulprit
      ? `<div class="card-soft" style="padding:0.85rem 0.95rem;border:2px solid var(--danger);background:var(--danger-soft);margin-top:0.7rem;">
          <div style="font-weight:800;font-size:0.98rem;color:var(--danger);">🩸 ${escHtml(p.profile.culpritBadge || "DU BIST DER/DIE TÄTER*IN")}</div>
          ${
            role.culpritBriefing
              ? `<div style="font-size:0.86rem;line-height:1.48;margin-top:0.35rem;">${escHtml(role.culpritBriefing.summary)}</div>
                 <div class="muted" style="font-size:0.8rem;line-height:1.42;margin-top:0.35rem;">${escHtml(role.culpritBriefing.ruleReminder)}</div>
                 <details style="margin-top:0.55rem;">
                   <summary style="cursor:pointer;font-size:0.82rem;font-weight:700;color:var(--danger);">🎭 Deine geheime Cover-Story &amp; Bluff-Tipps anzeigen</summary>
                   <ul style="margin:0.4rem 0 0;padding-left:1.15rem;font-size:0.82rem;line-height:1.45;display:grid;gap:0.25rem;">
                     <li><strong>Ort:</strong> ${escHtml(role.culpritBriefing.coverStory.aufenthalt)}</li>
                     <li><strong>Zeit:</strong> ${escHtml(role.culpritBriefing.coverStory.zeitluecke)}</li>
                     <li><strong>Gegenstand:</strong> ${escHtml(role.culpritBriefing.coverStory.gegenstand)}</li>
                     <li><strong>Alibi-Taktik:</strong> ${escHtml(role.culpritBriefing.coverStory.alibiTip)}</li>
                   </ul>
                 </details>`
              : ""
          }
        </div>`
      : role.innocentBriefing
      ? `<div class="card-soft" style="padding:0.75rem 0.9rem;border:1px solid var(--ok);background:var(--ok-soft);margin-top:0.7rem;">
          <div style="font-weight:800;font-size:0.94rem;color:var(--ok);">🛡️ STATUS: ${escHtml(role.innocentBriefing.headline || "DU BIST UNSCHULDIG")}</div>
          <div style="font-size:0.83rem;line-height:1.42;margin-top:0.2rem;">${escHtml(role.innocentBriefing.text)}</div>
        </div>`
      : "";

    const victimRelHtml = role.victimRelation
      ? `<div class="card-soft" style="padding:0.75rem 0.85rem;border-left:3px solid ${role.victimRelation.intensity >= 3 ? "var(--danger)" : "var(--accent)"};">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.25rem;">
            <span style="font-size:0.73rem;font-weight:700;letter-spacing:0.05em;color:var(--accent);">DEINE BEZIEHUNG ZUM OPFER (${escHtml(role.victimRelation.targetName)})</span>
            ${intensityBadgeHtml(role.victimRelation.intensity)}
          </div>
          <div style="font-weight:700;font-size:0.88rem;margin-bottom:0.15rem;">${escHtml(role.victimRelation.label)}</div>
          <div class="muted" style="font-size:0.84rem;line-height:1.45;">${escHtml(role.victimRelation.detail)}</div>
        </div>`
      : "";

    const rels = role.relationships || [];
    const relsHtml = rels.length > 0
      ? `<details open class="card-soft" style="padding:0.75rem 0.85rem;">
          <summary style="cursor:pointer;font-weight:700;font-size:0.84rem;">🤝 Deine Beziehungen am Tisch (${rels.length})</summary>
          <div style="margin-top:0.55rem;display:grid;gap:0.5rem;">
            ${rels
              .map(
                (rel) => `
              <div style="padding:0.55rem 0.65rem;border-radius:10px;border:1px solid ${rel.isVictimTarget ? "var(--accent)" : "var(--border)"};background:var(--bg-elev);">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:0.35rem;flex-wrap:wrap;">
                  <div style="font-size:0.85rem;font-weight:700;">
                    ${escHtml(rel.otherName)}
                    <span class="muted" style="font-weight:400;font-size:0.76rem;">(${escHtml(rel.otherRole)})</span>
                    ${rel.isVictimTarget ? ` <span class="badge badge-accent" style="font-size:0.66rem;">⚡ Das Opfer</span>` : ""}
                  </div>
                  ${intensityBadgeHtml(rel.intensity)}
                </div>
                <div style="font-size:0.78rem;font-weight:600;color:var(--accent);margin-top:0.2rem;">${escHtml(rel.label)}</div>
                <div class="muted" style="font-size:0.81rem;line-height:1.4;margin-top:0.12rem;">${escHtml(rel.text)}</div>
              </div>`
              )
              .join("")}
          </div>
        </details>`
      : "";

    return `
      <section class="card" style="padding:1rem 1.1rem;margin-bottom:0.9rem;${isGhost ? "border-color:var(--accent);" : isCulprit ? "border-color:var(--danger);" : ""}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;">
          <div>
            <div class="muted" style="font-size:0.72rem;font-weight:700;letter-spacing:0.08em;">DEINE GEHEIME ROLLE</div>
            <div class="font-serif-display" style="font-size:1.3rem;font-weight:700;margin-top:0.1rem;">
              ${state.roleMasked ? "••••••••••" : escHtml(role.name)}
            </div>
          </div>
          <div style="display:flex;gap:0.3rem;">
            <button id="toggleMaskBtn" class="btn btn-ghost" title="Diskret verbergen">${state.roleMasked ? "👁️ Zeigen" : "🙈 Verbergen"}</button>
            <button id="toggleCollapseRoleBtn" class="btn btn-ghost">${state.roleCollapsed ? "▾" : "▴"}</button>
          </div>
        </div>

        ${statusBannerHtml}

        ${
          state.roleMasked || state.roleCollapsed
            ? ""
            : `
          <div style="margin-top:0.75rem;display:grid;gap:0.65rem;">
            <div style="display:flex;flex-wrap:wrap;gap:0.35rem;align-items:center;">
              <span class="badge badge-neutral">${escHtml(role.role)}</span>
            </div>
            <div style="font-size:0.88rem;line-height:1.5;">
              ${escHtml(role.intro || role.backstory || role.vibe)}
            </div>
            ${
              role.speakingTip
                ? `<div class="muted" style="font-size:0.81rem;font-style:italic;border-left:2px solid var(--border);padding-left:0.6rem;">
                    <strong>Spieltipp am Tisch:</strong> ${escHtml(role.speakingTip)}
                   </div>`
                : ""
            }

            <div class="card-soft" style="padding:0.7rem 0.8rem;">
              <div style="font-size:0.72rem;font-weight:700;letter-spacing:0.06em;margin-bottom:0.2rem;color:var(--accent);">
                DEIN PERSÖNLICHES GEHEIMNIS (HARMLOS, NICHT DIE TAT)
              </div>
              <div style="font-size:0.86rem;line-height:1.45;">${escHtml(role.secret)}</div>
            </div>

            ${victimRelHtml}
            ${relsHtml}

            ${
              role.ownFacts
                ? `
              <div style="margin-top:0.2rem;">
                <div style="font-size:0.73rem;font-weight:700;letter-spacing:0.06em;color:var(--text-muted);margin-bottom:0.4rem;">
                  DEIN ABENDVERLAUF &amp; DEINE 7 FAKTEN (NICHT MIT DEN TAT-FAKTEN OBEN VERWECHSELN)
                </div>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:0.45rem;">
                  ${["aufenthalt", "zeitluecke", "zugang", "gegenstand", "spur", "motiv", "alibi"]
                    .filter((k) => role.ownFacts[k])
                    .map(
                      (k) => `<div class="card-soft" style="padding:0.5rem 0.65rem;font-size:0.8rem;">
                        <span class="muted">${escHtml(attrLabels[k] || k)}:</span><br/>
                        <strong>${escHtml(role.ownFacts[k])}</strong>
                      </div>`
                    )
                    .join("")}
                </div>
              </div>
            `
                : isGhost
                ? `<div class="muted" style="font-size:0.81rem;">Als ${escHtml(p.profile.ghostTitle)} bist du aus dem Täterkreis ausgeschieden — du erhältst ab Runde 1 exklusive Kernbeweise!</div>`
                : `<div class="muted" style="font-size:0.8rem;">Deine 7 persönlichen Abend-Fakten werden ab „Die Tat“ freigeschaltet.</div>`
            }
          </div>
        `
        }
      </section>
    `;
  }

  function renderCrimeFactsStrip(p) {
    const cf = p.crimeFacts || {};
    const labels = p.profile.crimeLabels || {
      tatort: "Tatort",
      zeitluecke: "Tat-Zeitlücke",
      zugang: "Genutzter Zugang",
      gegenstand: "Tatmittel / Indiz",
      spur: "Forensische Spur",
      motiv: "Tatmotiv",
    };
    const order = ["tatort", "zeitluecke", "zugang", "gegenstand", "spur", "motiv"];
    const chips = [];
    for (const k of order) {
      if (cf[k]) chips.push({ label: labels[k] || k, val: cf[k] });
    }
    if (chips.length === 0) return "";

    return `
      <section class="card-soft" style="padding:0.85rem 0.95rem;margin-bottom:0.9rem;border:1px solid var(--accent);">
        <div style="font-size:0.74rem;font-weight:700;letter-spacing:0.08em;color:var(--accent);margin-bottom:0.5rem;">
          BEKANNTE TAT-FAKTEN (${chips.length} / 6 ERMITTELT)
        </div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:0.45rem;">
          ${chips.map((c) => `<div style="font-size:0.83rem;"><span class="muted">${escHtml(c.label)}:</span><br/><strong>${escHtml(c.val)}</strong></div>`).join("")}
        </div>
      </section>
    `;
  }

  function renderPhasePlanCard(p) {
    const plan = p.myRole.phasePlan && p.myRole.phasePlan[p.phase];
    const fallbackTask = p.myRole.tasks && p.myRole.tasks[p.phase];
    if (!plan && !fallbackTask) return "";

    const nb = loadNotebook();
    const goals = plan && Array.isArray(plan.goals) ? plan.goals : [fallbackTask];

    return `
      <section class="card" style="padding:0.95rem 1.05rem;margin-bottom:0.9rem;border-left:4px solid var(--accent);">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.4rem;margin-bottom:0.45rem;">
          <div style="font-size:0.74rem;font-weight:700;letter-spacing:0.06em;color:var(--accent);">DEINE AUFGABEN IN DIESER PHASE</div>
          ${plan?.suggestedMinutes ? `<span class="badge badge-neutral">⏱ ca. ${plan.suggestedMinutes} Min.</span>` : ""}
        </div>
        ${plan?.headline ? `<div style="font-weight:700;font-size:0.95rem;margin-bottom:0.5rem;">${escHtml(plan.headline)}</div>` : ""}

        <div style="display:grid;gap:0.4rem;">
          ${goals
            .map((g, idx) => {
              const gKey = `${p.phase}_${idx}`;
              const checked = !!nb.doneGoals[gKey];
              return `
                <label style="display:flex;align-items:flex-start;gap:0.5rem;font-size:0.88rem;line-height:1.42;cursor:pointer;${checked ? "opacity:0.6;text-decoration:line-through;" : ""}">
                  <input type="checkbox" class="goal-check" data-gkey="${escHtml(gKey)}" ${checked ? "checked" : ""} style="margin-top:0.2rem;flex-shrink:0;" />
                  <span>${escHtml(g)}</span>
                </label>`;
            })
            .join("")}
        </div>

        ${
          plan?.conversationPrompt
            ? `<div class="card-soft" style="margin-top:0.65rem;padding:0.55rem 0.75rem;font-size:0.83rem;line-height:1.42;">
                <strong>💬 Gesprächsstarter:</strong> ${escHtml(plan.conversationPrompt)}
               </div>`
            : ""
        }

        ${
          plan?.culpritTip && p.myRole.isCulprit && !state.roleMasked
            ? `<div class="card-soft" style="margin-top:0.55rem;padding:0.55rem 0.75rem;font-size:0.82rem;line-height:1.42;border-color:var(--danger);background:var(--danger-soft);">
                <strong style="color:var(--danger);">🩸 Geheimer Täter-Tipp:</strong> ${escHtml(plan.culpritTip)}
               </div>`
            : ""
        }
      </section>
    `;
  }

  function renderCluesSection(p, phaseIdx) {
    const maxRound = phaseIdx === 3 ? 1 : phaseIdx === 4 ? 2 : phaseIdx >= 5 ? 3 : 0;
    if (maxRound === 0) return "";
    if (state.activeClueRound < 1 || state.activeClueRound > maxRound) {
      state.activeClueRound = maxRound;
    }

    const nb = loadNotebook();
    const activeList = p.myRole.clues[state.activeClueRound] || [];
    const tabs = [];
    for (let r = 1; r <= maxRound; r++) {
      const cnt = (p.myRole.clues[r] || []).length;
      const active = r === state.activeClueRound;
      tabs.push(`
        <button class="btn ${active ? "btn-primary" : "btn-secondary"} clue-tab-btn" data-round="${r}" style="padding:0.45rem 0.8rem;font-size:0.84rem;">
          Runde ${r} (${cnt})
        </button>
      `);
    }

    return `
      <section class="card" style="padding:1.05rem 1.1rem;margin-bottom:0.9rem;">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:0.5rem;margin-bottom:0.7rem;">
          <div style="font-weight:700;">🔍 Deine wahren Indizien</div>
          <div style="display:flex;gap:0.35rem;flex-wrap:wrap;">${tabs.join("")}</div>
        </div>

        <div style="display:grid;gap:0.6rem;">
          ${
            activeList.length === 0
              ? `<div class="muted" style="font-size:0.86rem;">Keine Hinweise für diese Runde.</div>`
              : activeList
                  .map((c) => {
                    const showOrig = !!state.showLogicIds[c.id];
                    const canToggle = p.usedAiStory && c.logicOriginal && c.logicOriginal !== c.text;
                    const isRead = !!nb.readClues[c.id];
                    return `
                      <div class="card-soft" style="padding:0.75rem 0.85rem;border-left:3px solid ${c.core ? "var(--accent)" : "var(--border)"};${isRead ? "opacity:0.72;" : ""}">
                        <div style="display:flex;align-items:center;justify-content:space-between;gap:0.4rem;flex-wrap:wrap;margin-bottom:0.25rem;">
                          <div style="display:flex;gap:0.3rem;flex-wrap:wrap;align-items:center;">
                            <span class="badge ${c.core ? "badge-accent" : "badge-neutral"}">${escHtml(c.id)} · ${c.core ? "Kernbeweis" : "Beobachtung"}</span>
                            ${c.attrLabel ? `<span class="badge badge-neutral" style="font-size:0.68rem;">${escHtml(c.attrLabel)}</span>` : ""}
                          </div>
                          ${canToggle ? `<button class="btn btn-ghost logic-toggle-btn" data-cid="${escHtml(c.id)}" style="padding:0.15rem 0.45rem;font-size:0.74rem;">${showOrig ? "Story zeigen" : "Exakte Logik"}</button>` : ""}
                        </div>
                        <div style="font-size:0.93rem;line-height:1.5;">
                          ${escHtml(showOrig ? c.logicOriginal : c.text)}
                        </div>
                        <label style="display:inline-flex;align-items:center;gap:0.4rem;margin-top:0.45rem;font-size:0.76rem;cursor:pointer;" class="muted">
                          <input type="checkbox" class="clue-read-check" data-cid="${escHtml(c.id)}" ${isRead ? "checked" : ""} />
                          <span>Am Tisch vorgelesen</span>
                        </label>
                      </div>
                    `;
                  })
                  .join("")
          }
        </div>
        <div class="muted" style="font-size:0.76rem;margin-top:0.65rem;line-height:1.4;">
          100&nbsp;% wahrheitsgetreu: Lies diese App-Hinweise niemals verfälscht vor. (Mündlich bluffen bleibt bei Geheimnissen und Cover-Stories erlaubt!)
        </div>
      </section>
    `;
  }

  function renderNotebookAndCast(p) {
    const nb = loadNotebook();
    const markLabels = {
      "": { text: "Unklar", cls: "badge-neutral" },
      suspect: { text: "Verdächtig", cls: "badge-danger" },
      clear: { text: "Ausgeschlossen", cls: "badge-ok" },
    };

    const castRows = p.castPublic
      .map((c) => {
        const isMe = c.playerIdx === p.myRole.playerIdx;
        const m = nb.marks[c.playerIdx] || "";
        const ml = markLabels[m] || markLabels[""];
        const pNote = nb.personNotes[c.playerIdx] || "";
        return `
          <div class="card-soft" style="padding:0.6rem 0.72rem;display:grid;gap:0.35rem;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:0.5rem;">
              <div style="min-width:0;">
                <div style="font-weight:600;font-size:0.88rem;">${escHtml(c.name)}${isMe ? ' <span class="muted">(Du)</span>' : ""}</div>
                <div class="muted" style="font-size:0.75rem;">${escHtml(c.role)}</div>
              </div>
              <button class="btn ${ml.cls} mark-cycle-btn" data-pidx="${c.playerIdx}" style="padding:0.28rem 0.65rem;font-size:0.74rem;border:1px solid transparent;">
                ${escHtml(ml.text)}
              </button>
            </div>
            <input type="text" class="input person-note-input" data-pidx="${c.playerIdx}" placeholder="Kurze Notiz (Ort, Alibi, Widerspruch...)" value="${escHtml(pNote)}" style="padding:0.38rem 0.6rem;font-size:0.8rem;" />
          </div>
        `;
      })
      .join("");

    const catRef = [
      { label: "Orte", list: p.scenario.orte },
      { label: "Zeitfenster", list: p.scenario.zeitfenster },
      { label: "Zugänge", list: p.scenario.zugaenge || [] },
      { label: "Gegenstände", list: p.scenario.gegenstaende },
      { label: "Spuren", list: p.scenario.spuren || [] },
      { label: "Motive", list: p.scenario.motive },
      { label: "Alibi-Status", list: p.scenario.alibis || [] },
    ].filter((x) => x.list && x.list.length > 0);

    return `
      <details class="card" style="padding:0.95rem 1.05rem;margin-bottom:0.9rem;" ${state.showNotebook ? "open" : ""} id="notebookDetails">
        <summary style="cursor:pointer;font-weight:700;font-size:0.94rem;">🗒️ Mein Detektiv-Notizbuch (nur auf diesem Gerät)</summary>
        <div style="margin-top:0.75rem;display:grid;gap:0.5rem;">
          ${castRows}
          <div style="margin-top:0.35rem;">
            <label class="label" for="notebookFreeText">Allgemeine Notizen &amp; Beweisketten</label>
            <textarea id="notebookFreeText" class="textarea" rows="3" placeholder="Offene Fragen, Verdachtskombinationen...">${escHtml(nb.text || "")}</textarea>
          </div>
        </div>
      </details>

      <details class="card-soft" style="padding:0.85rem 1rem;margin-bottom:0.75rem;">
        <summary style="cursor:pointer;font-weight:600;font-size:0.86rem;" class="muted">🗂️ Referenzliste aller 7 Kategorien &amp; Werte</summary>
        <div style="margin-top:0.65rem;display:grid;gap:0.55rem;font-size:0.81rem;">
          ${catRef
            .map(
              (c) => `<div><strong>${escHtml(c.label)}:</strong> <span class="muted">${c.list.map((v) => escHtml(v)).join(" · ")}</span></div>`
            )
            .join("")}
        </div>
      </details>

      <details class="card-soft" style="padding:0.85rem 1rem;" ${state.showCast ? "open" : ""} id="castDetails">
        <summary style="cursor:pointer;font-weight:600;font-size:0.88rem;" class="muted">Alle Charaktere &amp; Spielregel</summary>
        <div style="margin-top:0.65rem;display:grid;gap:0.5rem;font-size:0.83rem;">
          <div style="padding:0.6rem 0.7rem;border-radius:10px;border:1px solid var(--border);line-height:1.45;">
            <strong>Wahrheitsregel:</strong> ${escHtml(p.profile.truthRule)}
          </div>
          ${p.castPublic
            .map((c) => `<div><strong>${escHtml(c.name)}</strong> — ${escHtml(c.role)}<br/><span class="muted">${escHtml(c.vibe)}</span></div>`)
            .join("")}
        </div>
      </details>
    `;
  }

  function renderGamePhase(p) {
    const phaseMeta = ENGINE.PHASES.find((x) => x.id === p.phase) || ENGINE.PHASES[0];
    const phaseIdx = phaseMeta.order;
    const fb = (p.forensicBriefings && p.forensicBriefings[p.phase]) || null;
    const timeBadge = phaseMeta.suggestedMinutes ? ` · ⏱ ~${phaseMeta.suggestedMinutes} Min.` : "";

    let phaseNarrative = "";
    if (p.phase === "onboarding") {
      phaseNarrative = `
        <div class="badge badge-accent" style="margin-bottom:0.4rem;">Phase 1 · Onboarding${timeBadge}</div>
        <h2 class="font-serif-display" style="margin:0 0 0.45rem;font-size:1.55rem;">${escHtml(p.scenario.title)}</h2>
        <div class="muted" style="font-size:0.9rem;line-height:1.55;white-space:pre-line;">${escHtml(p.scenario.settingSummary)}</div>
      `;
    } else if (p.phase === "vor_der_tat") {
      phaseNarrative = `
        <div class="badge badge-accent" style="margin-bottom:0.4rem;">Phase 2 · Vor der Tat${timeBadge}</div>
        <h2 class="font-serif-display" style="margin:0 0 0.4rem;font-size:1.45rem;">Die Ruhe vor dem Sturm</h2>
        <p style="margin:0;font-size:0.91rem;line-height:1.55;">${escHtml(p.scenario.preCrimeEvent || "Noch ist nichts geschehen. Spielt eure Beziehungen aus und erledigt eure Aufgaben.")}</p>
      `;
    } else if (p.phase === "tat") {
      phaseNarrative = `
        <div class="badge badge-danger" style="margin-bottom:0.4rem;">Phase 3 · ${escHtml(p.profile.crimeNoun)}${timeBadge}</div>
        <h2 class="font-serif-display" style="margin:0 0 0.35rem;font-size:1.5rem;">${escHtml(p.victimInfoPublic.name)}</h2>
        <div class="muted" style="font-size:0.8rem;margin-bottom:0.45rem;">${escHtml(p.victimInfoPublic.role)}</div>
        <p style="margin:0 0 0.55rem;font-size:0.92rem;line-height:1.52;">${escHtml(p.scenario.crimeIntro)}</p>
        ${fb ? `<div class="card-soft" style="padding:0.7rem 0.85rem;margin-top:0.5rem;font-size:0.86rem;line-height:1.48;"><strong>${escHtml(fb.title)}:</strong> ${escHtml(fb.text)}</div>` : ""}
      `;
    } else if (p.phase === "runde_1") {
      phaseNarrative = `
        <div class="badge badge-accent" style="margin-bottom:0.4rem;">Ermittlungsrunde 1 · Bestandsaufnahme${timeBadge}</div>
        <h2 class="font-serif-display" style="margin:0 0 0.35rem;font-size:1.4rem;">${escHtml(fb?.title || "Alle bleiben noch im Rennen!")}</h2>
        <p class="muted" style="margin:0;font-size:0.89rem;line-height:1.5;">${escHtml(fb?.text || "Klärt Aufenthaltsorte, Alibis und Beziehungen — in Runde 1 scheidet noch niemand aus!")}</p>
      `;
    } else if (p.phase === "runde_2") {
      phaseNarrative = `
        <div class="badge badge-accent" style="margin-bottom:0.4rem;">Ermittlungsrunde 2 · Forensik #2${timeBadge}</div>
        <h2 class="font-serif-display" style="margin:0 0 0.35rem;font-size:1.4rem;">${escHtml(fb?.title || "Neue Tat-Fakten entdeckt!")}</h2>
        <p class="muted" style="margin:0;font-size:0.89rem;line-height:1.5;">${escHtml(fb?.text || "Kombiniert die neuen Hinweise mit Runde 1.")}</p>
      `;
    } else if (p.phase === "runde_3") {
      phaseNarrative = `
        <div class="badge badge-danger" style="margin-bottom:0.4rem;">Ermittlungsrunde 3 · Forensik #3${timeBadge}</div>
        <h2 class="font-serif-display" style="margin:0 0 0.35rem;font-size:1.4rem;">${escHtml(fb?.title || "Die letzten Puzzleteile")}</h2>
        <p class="muted" style="margin:0;font-size:0.89rem;line-height:1.5;">${escHtml(fb?.text || "Mit allen Hinweisen zusammen ist exakt 1 Person eindeutig überführbar!")}</p>
      `;
    }

    return `
      ${renderPhaseStepper(p.phase)}
      <section class="card" style="padding:1.1rem 1.15rem;margin-bottom:0.9rem;">
        ${phaseNarrative}
      </section>
      ${renderCrimeFactsStrip(p)}
      ${renderMyRoleCard(p)}
      ${renderPhasePlanCard(p)}
      ${renderCluesSection(p, phaseIdx)}
      ${renderNotebookAndCast(p)}
    `;
  }

  function bindGamePhase(p) {
    const maskBtn = document.getElementById("toggleMaskBtn");
    if (maskBtn) {
      maskBtn.onclick = () => {
        state.roleMasked = !state.roleMasked;
        render();
      };
    }
    const collapseBtn = document.getElementById("toggleCollapseRoleBtn");
    if (collapseBtn) {
      collapseBtn.onclick = () => {
        state.roleCollapsed = !state.roleCollapsed;
        render();
      };
    }

    document.querySelectorAll(".goal-check").forEach((cb) => {
      cb.onchange = () => {
        const gKey = cb.getAttribute("data-gkey");
        const nb = loadNotebook();
        nb.doneGoals[gKey] = cb.checked;
        saveNotebook(nb);
        render();
      };
    });

    document.querySelectorAll(".clue-read-check").forEach((cb) => {
      cb.onchange = () => {
        const cid = cb.getAttribute("data-cid");
        const nb = loadNotebook();
        nb.readClues[cid] = cb.checked;
        saveNotebook(nb);
        render();
      };
    });

    document.querySelectorAll(".clue-tab-btn").forEach((btn) => {
      btn.onclick = () => {
        state.activeClueRound = Number(btn.getAttribute("data-round"));
        render();
      };
    });

    document.querySelectorAll(".logic-toggle-btn").forEach((btn) => {
      btn.onclick = () => {
        const cid = btn.getAttribute("data-cid");
        state.showLogicIds[cid] = !state.showLogicIds[cid];
        render();
      };
    });

    const nbDet = document.getElementById("notebookDetails");
    if (nbDet) nbDet.ontoggle = () => { state.showNotebook = nbDet.open; };
    const cDet = document.getElementById("castDetails");
    if (cDet) cDet.ontoggle = () => { state.showCast = cDet.open; };

    document.querySelectorAll(".mark-cycle-btn").forEach((btn) => {
      btn.onclick = () => {
        const pidx = btn.getAttribute("data-pidx");
        const nb = loadNotebook();
        const cur = nb.marks[pidx] || "";
        const next = cur === "" ? "suspect" : cur === "suspect" ? "clear" : "";
        nb.marks[pidx] = next;
        saveNotebook(nb);
        render();
      };
    });

    document.querySelectorAll(".person-note-input").forEach((inp) => {
      inp.oninput = () => {
        const pidx = inp.getAttribute("data-pidx");
        const nb = loadNotebook();
        nb.personNotes[pidx] = inp.value;
        saveNotebook(nb);
      };
    });

    const freeText = document.getElementById("notebookFreeText");
    if (freeText) {
      freeText.oninput = () => {
        const nb = loadNotebook();
        nb.text = freeText.value;
        saveNotebook(nb);
      };
    }
  }

  function renderFinale(p) {
    const suspectOptions = p.castPublic
      .filter((c) => !(p.victimMode === "player" && p.victimInfoPublic && c.name === p.victimInfoPublic.name))
      .map((c) => `<option value="${c.playerIdx}" ${String(state.showVoteForm.culpritIdx) === String(c.playerIdx) ? "selected" : ""}>${escHtml(c.name)} (${escHtml(c.role)})</option>`)
      .join("");

    const zugList = p.scenario.zugaenge || [];
    const zugOptions = zugList
      .map((z) => `<option value="${escHtml(z)}" ${state.showVoteForm.zugang === z ? "selected" : ""}>${escHtml(z)}</option>`)
      .join("");

    const gegOptions = p.scenario.gegenstaende
      .map((g) => `<option value="${escHtml(g)}" ${state.showVoteForm.gegenstand === g ? "selected" : ""}>${escHtml(g)}</option>`)
      .join("");

    const motivOptions = p.scenario.motive
      .map((m) => `<option value="${escHtml(m)}" ${state.showVoteForm.motiv === m ? "selected" : ""}>${escHtml(m)}</option>`)
      .join("");

    return `
      ${renderPhaseStepper("finale")}
      <section class="card" style="padding:1.2rem;margin-bottom:0.9rem;">
        <div class="badge badge-danger" style="margin-bottom:0.45rem;">Finale · Geheime Abstimmung · ⏱ ca. 20 Min.</div>
        <h2 class="font-serif-display" style="margin:0 0 0.35rem;font-size:1.55rem;">Wer war es — und wie genau?</h2>
        <p class="muted" style="margin:0 0 0.8rem;font-size:0.89rem;line-height:1.45;">
          Gib deine geheime Stimme ab (max. 6 Punkte: <strong>3 P.</strong> ${escHtml(p.profile.culpritLabel)}, <strong>+1 P.</strong> ${escHtml(p.profile.crimeLabels?.zugang || "Zugang")}, <strong>+1 P.</strong> ${escHtml(p.profile.itemLabel)}, <strong>+1 P.</strong> ${escHtml(p.profile.motiveLabel)}).
        </p>

        <div id="voteStatusText" class="badge badge-accent" style="margin-bottom:0.9rem;">
          ${p.votedCount} / ${p.totalPlayers} abgestimmt
        </div>

        ${
          state.myVoted && state.mode !== "offline"
            ? `<div class="card-soft" style="padding:1rem;text-align:center;border-color:var(--ok);">
                <div style="font-size:1.4rem;margin-bottom:0.3rem;">✅</div>
                <div style="font-weight:700;">Deine geheime Stimme ist eingegangen!</div>
                <div class="muted" style="font-size:0.84rem;margin-top:0.2rem;">Wartet kurz auf die übrigen Gäste...</div>
              </div>`
            : `
          <div style="display:grid;gap:0.85rem;">
            <div>
              <label class="label" for="voteCulprit">1. Wer ist ${escHtml(p.profile.culpritLabel)}? (3 P.)</label>
              <select id="voteCulprit" class="select">
                <option value="">— Bitte wählen —</option>
                ${suspectOptions}
              </select>
            </div>
            ${
              zugList.length > 0
                ? `<div>
                    <label class="label" for="voteZugang">2. ${escHtml(p.profile.crimeLabels?.zugang || "Genutzter Zugang")} (+1 P.)</label>
                    <select id="voteZugang" class="select">
                      <option value="">— Bitte wählen —</option>
                      ${zugOptions}
                    </select>
                  </div>`
                : ""
            }
            <div>
              <label class="label" for="voteGeg">3. ${escHtml(p.profile.itemLabel)} (+1 P.)</label>
              <select id="voteGeg" class="select">
                <option value="">— Bitte wählen —</option>
                ${gegOptions}
              </select>
            </div>
            <div>
              <label class="label" for="voteMotiv">4. ${escHtml(p.profile.motiveLabel)} (+1 P.)</label>
              <select id="voteMotiv" class="select">
                <option value="">— Bitte wählen —</option>
                ${motivOptions}
              </select>
            </div>
            <button id="submitVoteBtn" class="btn btn-primary">🗳️ Stimme geheim abgeben</button>
          </div>
        `
        }
      </section>

      ${renderCrimeFactsStrip(p)}
      ${renderPhasePlanCard(p)}
      ${renderCluesSection(p, 5)}
      ${renderNotebookAndCast(p)}
    `;
  }

  function bindFinale(p) {
    bindGamePhase(p);
    const submitBtn = document.getElementById("submitVoteBtn");
    if (!submitBtn) return;

    const cEl = document.getElementById("voteCulprit");
    const zEl = document.getElementById("voteZugang");
    const gEl = document.getElementById("voteGeg");
    const mEl = document.getElementById("voteMotiv");
    cEl.onchange = () => { state.showVoteForm.culpritIdx = cEl.value; };
    if (zEl) zEl.onchange = () => { state.showVoteForm.zugang = zEl.value; };
    gEl.onchange = () => { state.showVoteForm.gegenstand = gEl.value; };
    mEl.onchange = () => { state.showVoteForm.motiv = mEl.value; };

    submitBtn.onclick = () => {
      if (cEl.value === "" || (zEl && !zEl.value) || !gEl.value || !mEl.value) {
        showToast("Bitte fülle alle Auswahlfelder für die Abstimmung aus.", "err");
        return;
      }
      const vote = {
        culpritIdx: Number(cEl.value),
        zugang: zEl ? zEl.value : "",
        gegenstand: gEl.value,
        motiv: mEl.value,
      };
      state.myVoted = true;

      if (state.mode === "host" && hostRoom) {
        hostRoom.submitVote(hostRoom.hostPlayerIdx, vote);
        showToast("Stimme abgegeben!", "ok");
      } else if (state.mode === "client" && clientRoom) {
        clientRoom.sendVote(vote);
        showToast("Stimme abgegeben!", "ok");
        render();
      } else if (state.mode === "offline") {
        state.offlineVote = vote;
        state.offlinePhaseIdx = ENGINE.PHASES.length; // reveal
        handleIncomingPacket(buildOfflinePacket());
      }
    };
  }

  function renderReveal(p) {
    const rev = p.reveal;
    if (!rev) return `<div class="card" style="padding:1.5rem;text-align:center;">Enthüllung wird geladen...</div>`;
    const cl = p.profile.crimeLabels || {
      tatort: "Tatort",
      zeitluecke: "Zeitlücke",
      zugang: "Zugang",
      gegenstand: "Tatmittel",
      spur: "Spur",
      motiv: "Motiv",
    };

    const boardRows = rev.scoreboard
      .slice()
      .sort((a, b) => b.score - a.score)
      .filter((row) => state.mode !== "offline" || row.playerIdx === p.myRole.playerIdx)
      .map(
        (row, idx) => `
        <tr>
          <td><strong>${state.mode === "offline" ? "Du" : `#${idx + 1}`}</strong></td>
          <td>${escHtml(row.name)}${row.isCulprit ? ' <span class="badge badge-danger" style="font-size:0.65rem;">Täter*in</span>' : ""}${row.isVictim ? ' <span class="badge badge-accent" style="font-size:0.65rem;">Geist</span>' : ""}</td>
          <td>${row.hitCulprit ? "✅" : "—"}</td>
          <td>${row.hitZugang ? "✅" : "—"}</td>
          <td>${row.hitGeg ? "✅" : "—"}</td>
          <td>${row.hitMotiv ? "✅" : "—"}</td>
          <td><strong>${row.score} P.</strong></td>
        </tr>
      `
      )
      .join("");

    return `
      <section class="card reveal-banner" style="padding:1.35rem;text-align:center;margin-bottom:1rem;">
        <div class="badge badge-danger" style="margin-bottom:0.45rem;">Die Enthüllung</div>
        <div class="muted" style="font-size:0.85rem;">${escHtml(p.profile.culpritLabel)} war:</div>
        <h2 class="font-serif-display" style="font-size:clamp(1.85rem,6vw,2.5rem);margin:0.2rem 0 0.25rem;">
          ${escHtml(rev.culpritName)}
        </h2>
        <div class="muted" style="font-size:0.9rem;margin-bottom:0.95rem;">${escHtml(rev.culpritRole)}</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:0.5rem;text-align:left;">
          ${["tatort", "zeitluecke", "zugang", "gegenstand", "spur", "motiv"]
            .filter((k) => rev.crimeFacts[k])
            .map(
              (k) => `<div class="card" style="padding:0.6rem 0.75rem;box-shadow:none;"><span class="muted" style="font-size:0.74rem;">${escHtml(cl[k] || k)}</span><br/><strong>${escHtml(rev.crimeFacts[k])}</strong></div>`
            )
            .join("")}
        </div>
      </section>

      <section class="card" style="padding:1.1rem;margin-bottom:0.9rem;">
        <h3 style="margin:0 0 0.65rem;font-size:1.02rem;">🏆 Punktestand${state.mode === "offline" ? " (dein Ergebnis)" : ""} (max. 6 P.)</h3>
        <div style="overflow-x:auto;">
          <table class="notebook-table">
            <thead>
              <tr><th>Rang</th><th>Rolle</th><th>Täter*in</th><th>Zugang</th><th>Indiz</th><th>Motiv</th><th>Punkte</th></tr>
            </thead>
            <tbody>${boardRows}</tbody>
          </table>
        </div>
      </section>

      <section class="card" style="padding:1.1rem;margin-bottom:0.9rem;">
        <h3 style="margin:0 0 0.6rem;font-size:1.02rem;">🧩 Exakte Beweiskette</h3>
        <ol style="margin:0;padding-left:1.25rem;display:grid;gap:0.45rem;font-size:0.9rem;line-height:1.45;">
          ${rev.proofSteps.map((s) => `<li>${escHtml(s)}</li>`).join("")}
        </ol>
        <details style="margin-top:0.85rem;">
          <summary style="cursor:pointer;font-size:0.85rem;font-weight:600;color:var(--accent);">Alle entscheidenden Kernbeweise (${rev.coreClues.length}) anzeigen</summary>
          <div style="margin-top:0.55rem;display:grid;gap:0.4rem;">
            ${rev.coreClues
              .map((c) => `<div class="card-soft" style="padding:0.5rem 0.7rem;font-size:0.83rem;"><strong>${escHtml(c.id)} (Runde ${c.round}):</strong> ${escHtml(c.text)}</div>`)
              .join("")}
          </div>
        </details>
      </section>

      <details class="card" style="padding:1rem 1.1rem;margin-bottom:1rem;">
        <summary style="cursor:pointer;font-weight:700;font-size:0.94rem;">📋 Vollständige Wahrheitstabelle (alle 7 Kategorien)</summary>
        <div style="overflow-x:auto;margin-top:0.65rem;">
          <table class="notebook-table" style="min-width:740px;">
            <thead>
              <tr>
                <th>Person</th>
                <th>Aufenthalt</th>
                <th>Zeitlücke</th>
                <th>Zugang</th>
                <th>Gegenstand</th>
                <th>Spur</th>
                <th>Motiv</th>
                <th>Alibi</th>
              </tr>
            </thead>
            <tbody>
              ${rev.table
                .map(
                  (r) => `<tr style="${r.isCulprit ? "background:var(--danger-soft);" : ""}">
                    <td><strong>${escHtml(r.name)}</strong>${r.isCulprit ? " 🩸" : r.isVictim ? " 👻" : ""}</td>
                    <td>${escHtml(r.aufenthalt)}</td>
                    <td>${escHtml(r.zeitluecke)}</td>
                    <td>${escHtml(r.zugang)}</td>
                    <td>${escHtml(r.gegenstand)}</td>
                    <td>${escHtml(r.spur)}</td>
                    <td>${escHtml(r.motiv)}</td>
                    <td>${escHtml(r.alibi)}</td>
                  </tr>`
                )
                .join("")}
            </tbody>
          </table>
        </div>
      </details>

      <div style="display:flex;flex-wrap:wrap;justify-content:center;gap:0.65rem;">
        ${
          hostRoom || offlineFullGame
            ? `<button id="exportCaseJsonBtn" class="btn btn-secondary">💾 Fall als JSON exportieren</button>`
            : ""
        }
        <button id="newGameBtn" class="btn btn-primary">🕯️ Neues Krimi-Dinner starten</button>
      </div>
    `;
  }

  function bindReveal() {
    const expBtn = document.getElementById("exportCaseJsonBtn");
    if (expBtn) {
      expBtn.onclick = () => {
        const g = (hostRoom && hostRoom.game) || offlineFullGame;
        if (!g) return;
        const jsonObj = CASE_FORMAT.exportGameAsExternalJson(g);
        const fname = `${(g.scenario.id || "krimi_fall").replace(/[^a-z0-9_-]/gi, "_")}_${g.seed}.krimi.json`;
        downloadJsonFile(jsonObj, fname);
        showToast("Fall als krimi-case/v1 JSON exportiert!", "ok");
      };
    }
    document.getElementById("newGameBtn").onclick = () => {
      cleanupSession();
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("room");
        url.searchParams.delete("test");
        url.searchParams.delete("tab");
        url.searchParams.delete("nick");
        window.history.replaceState({}, "", url.toString());
      } catch (_) {}
      state.view = "home";
      render();
    };
  }

  // ===================== FOOTER READY-GATE =====================

  function renderFooterGate() {
    const p = state.packet;
    if (state.view !== "session" || !p || p.phase === "reveal") {
      footerGate.classList.add("hidden");
      footerGate.innerHTML = "";
      return;
    }

    footerGate.classList.remove("hidden");

    if (state.mode === "offline") {
      const canBack = state.offlinePhaseIdx > 0;
      const isLastPlay = p.phase === "finale";
      footerGate.innerHTML = `
        <div style="max-width:780px;margin:0 auto;padding:0.7rem 1rem 0;display:flex;align-items:center;justify-content:space-between;gap:0.6rem;">
          <button id="offPrevBtn" class="btn btn-secondary" ${canBack ? "" : "disabled"}>← Zurück</button>
          <span class="muted" style="font-size:0.8rem;">Offline · Rolle #${state.offlineSlot + 1}</span>
          ${isLastPlay ? `<span class="badge badge-accent">Oben abstimmen</span>` : `<button id="offNextBtn" class="btn btn-primary">Nächste Phase →</button>`}
        </div>
      `;
      document.getElementById("offPrevBtn").onclick = () => {
        if (state.offlinePhaseIdx > 0) {
          state.offlinePhaseIdx--;
          handleIncomingPacket(buildOfflinePacket());
        }
      };
      const nextBtn = document.getElementById("offNextBtn");
      if (nextBtn) {
        nextBtn.onclick = () => {
          state.offlinePhaseIdx++;
          handleIncomingPacket(buildOfflinePacket());
        };
      }
      return;
    }

    if (p.phase === "finale") {
      footerGate.innerHTML = `
        <div style="max-width:780px;margin:0 auto;padding:0.7rem 1rem 0;display:flex;align-items:center;justify-content:space-between;gap:0.6rem;flex-wrap:wrap;">
          <div style="font-size:0.86rem;">
            <strong>${p.votedCount} / ${p.totalPlayers}</strong> abgestimmt
          </div>
          ${
            state.mode === "host"
              ? `<button id="hostForceAdvanceBtn" class="btn btn-ghost" style="font-size:0.76rem;">Trotzdem enthüllen (Host)</button>`
              : `<span class="muted" style="font-size:0.8rem;">Automatische Enthüllung nach letzter Stimme</span>`
          }
        </div>
      `;
      const fBtn = document.getElementById("hostForceAdvanceBtn");
      if (fBtn && hostRoom) {
        fBtn.onclick = () => {
          if (window.confirm("Wirklich schon enthüllen, bevor alle abgestimmt haben?")) {
            hostRoom.advancePhase();
          }
        };
      }
      return;
    }

    const pendingNames = (p.roster || [])
      .filter((r) => r.claimed && !r.ready)
      .map((r) => r.nickname);
    const missingSlots = p.totalPlayers - (p.roster || []).filter((r) => r.claimed).length;

    let waitHint = "";
    if (p.phase === "lobby" && missingSlots > 0) {
      waitHint = `Noch ${missingSlots} ${missingSlots === 1 ? "Platz" : "Plätze"} frei`;
    } else if (pendingNames.length > 0) {
      waitHint = `Wartet auf: ${pendingNames.slice(0, 3).join(", ")}${pendingNames.length > 3 ? ` (+${pendingNames.length - 3})` : ""}`;
    } else {
      waitHint = "Alle bereit!";
    }

    const readyLabel = p.phase === "lobby" ? (state.myReady ? "✓ Bereit (Start wartet...)" : "Bereit zum Starten") : state.myReady ? "✓ Bereit (warten...)" : "Bereit für nächste Phase";

    footerGate.innerHTML = `
      <div style="max-width:780px;margin:0 auto;padding:0.7rem 1rem 0;display:flex;align-items:center;justify-content:space-between;gap:0.7rem;flex-wrap:wrap;">
        <div style="min-width:0;flex:1;">
          <div style="font-size:0.84rem;font-weight:700;">${p.readyCount} / ${p.totalPlayers} bereit</div>
          <div class="muted" style="font-size:0.76rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escHtml(waitHint)}</div>
        </div>
        <div style="display:flex;align-items:center;gap:0.45rem;">
          ${
            state.mode === "host" && p.phase !== "lobby"
              ? `<button id="hostForceAdvanceBtn" class="btn btn-ghost" style="font-size:0.74rem;padding:0.35rem 0.5rem;" title="Nur falls ein Handy ausgefallen ist">Skip</button>`
              : ""
          }
          <button id="readyToggleBtn" class="btn ${state.myReady ? "btn-ok" : "btn-primary"}" style="white-space:nowrap;">
            ${readyLabel}
          </button>
        </div>
      </div>
    `;

    document.getElementById("readyToggleBtn").onclick = () => {
      const next = !state.myReady;
      state.myReady = next;
      if (state.mode === "host" && hostRoom) {
        hostRoom.setPlayerReady(hostRoom.hostPlayerIdx, next);
      } else if (state.mode === "client" && clientRoom) {
        clientRoom.sendReady(next);
        renderFooterGate();
      }
    };

    const forceBtn = document.getElementById("hostForceAdvanceBtn");
    if (forceBtn && hostRoom) {
      forceBtn.onclick = () => {
        if (window.confirm("Phase manuell weiterschalten, obwohl noch nicht alle bereit sind?")) {
          hostRoom.advancePhase();
        }
      };
    }
  }

  // ===================== BOOT =====================

  themeToggleBtn.onclick = toggleTheme;
  brandBtn.onclick = () => {
    if (state.view === "session") {
      if (!window.confirm("Aktuelle Runde verlassen und zur Startseite zurückkehren?")) return;
    }
    cleanupSession();
    state.view = "home";
    render();
  };
  leaveBtn.onclick = () => {
    if (window.confirm("Möchtest du diese Runde wirklich verlassen?")) {
      cleanupSession();
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete("room");
        window.history.replaceState({}, "", url.toString());
      } catch (_) {}
      state.view = "home";
      render();
    }
  };

  initTheme();

  // Auto-open Join view if URL contains ?room=XXXXX (+ optional ?test=1 / ?tab=N / ?nick=NAME)
  try {
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get("room");
    const testParam = params.get("test");
    const tabParam = params.get("tab");
    const nickParam = params.get("nick");
    if (testParam === "1" || testParam === "true" || tabParam) {
      state.testTabMode = true;
    }
    if (nickParam) {
      state.nickname = nickParam.trim().slice(0, 24);
    } else if (tabParam && !roomParam) {
      state.nickname = `Test ${tabParam}`;
    }
    if (roomParam) {
      state.roomCode = roomParam.trim().toUpperCase();
      state.view = "join-setup";
    }
  } catch (_) {}

  render();
})();
