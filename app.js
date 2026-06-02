(function () {
  const API = "/api";
  let view = "dashboard";
  let cache = {};
  let notifOpen = true;
  let sidebarOpen = true;
  let calMonth = new Date().getMonth();
  let calYear = new Date().getFullYear();
  let currentUser = null;
  let aiChatOpen = true;
  let aiMessages = true;
  let adminAiHistory = true;
  let deferredInstallPrompt = null;
  let editMode = true;

  // ── Auth State ──
  function getSession() {
    try { return JSON.parse(localStorage.getItem("hmm_session") || "null"); } catch { return null; }
  }
  function setSession(user) {
    currentUser = user;
    localStorage.setItem("hmm_session", JSON.stringify(user));
  }
  function isAdmin() { return currentUser?.role === "admin"; }
  function isManagement() { return currentUser?.role === "management" || isAdmin(); }

  // ── API Helpers ──
  async function api(path, opts = {}) {
    let res;
    try {
      res = await fetch(API + path, {
        headers: { "Content-Type": "application/json" },
        ...opts,
        body: opts.body ? JSON.stringify(opts.body) : undefined,
      });
  const get = (p) => api(p);
  const post = (p, b) => api(p, { method: "POST", body: b });
  const put = (p, b) => api(p, { method: "PUT", body: b });
  const del = (p) => api(p, { method: "DELETE" });

  // ── Toast ──
  function toast(msg, type = "info") {
    let c = document.querySelector(".toast-container");
    if (!c) { c = document.createElement("div"); c.className = "toast-container"; document.body.appendChild(c); }
    const t = document.createElement("div");
    t.className = "toast " + type;
    t.textContent = msg;
    c.appendChild(t);
    setTimeout(() => { t.style.opacity = "0"; t.style.transform = "translateX(50px)";

  // ── Util ──
  function pillClass(val) {
    if (!val) return "";
    return String(val).toLowerCase().replace(/[\s\/]/g, "-");
  }
  function pillHtml(val) {
    if (!val) return "";
    return `<span class="pill ${pillClass(val)}">${val}</span>`;
  }
  function fmtDate(d) {
    if (!d) return "";
    const dt = new Date(d + "T00:00:00");
    return dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  }
  function relTime(d) {
    if (!d) return "";
    const now = new Date(), then = new Date(d);
    const diff = Math.floor((now - then) / 60000);
    if (diff < 1) return "just now";
    if (diff < 60) return diff + "m ago";
    if (diff < 1440) return Math.floor(diff / 60) + "h ago";
    return Math.floor(diff / 1440) + "d ago";
  }
  function isDueSoon(dateStr) {
    if (!dateStr) return false;
    const d = new Date(dateStr + "T00:00:00"), now = new Date();
    const diff = (d - now) / 86400000;
    return diff <= 2 && diff >= 0;
  }
  function isPastDue(dateStr) {
    if (!dateStr) return false;
    return new Date(dateStr + "T00:00:00") < new Date(new Date().toISOString().slice(0, 10) + "T00:00:00");
  }

  // ── SVG Bar Chart Builder ──
  function buildBarChart(data, opts = {}) {
    const { width = 500, height = 220, color = "var(--accent)", label = "" } = opts;
    if (!data.length) return '<div class="empty-state"><p>No data available</p></div>';
    const max = Math.max(...data.map(d => d.value), 1);
    const barW = Math.min(40, (width - 60) / data.length - 4);
    const chartH = height - 50;
    let bars = "";
    data.forEach((d, i) => {
      const bh = (d.value / max) * chartH;
      const x = 50 + i * (barW + 4);
      const y = chartH - bh + 10;
      bars += `<rect x="${x}" y="${y}" width="${barW}" height="${bh}" fill="${d.color || color}" rx="3" opacity="0.85"><animate attributeName="height" from="0" to="${bh}" dur="0.6s" fill="freeze"/><animate attributeName="y" from="${chartH + 10}" to="${y}" dur="0.6s" fill="freeze"/></rect>`;
      bars += `<text x="${x + barW / 2}" y="${chartH + 25}" text-anchor="middle" fill="var(--text3)" font-size="9" transform="rotate(-30 ${x + barW / 2} ${chartH + 25})">${d.label.slice(0, 10)}</text>`;
      bars += `<text x="${x + barW / 2}" y="${y - 4}" text-anchor="middle" fill="var(--text2)" font-size="10" font-weight="600">${d.value}</text>`;
    });
    // Y axis
    for (let i = 0; i <= 4; i++) {
      const yVal = Math.round((max / 4) * i);
      const yPos = chartH - (chartH / 4) * i + 10;
      bars += `<line x1="45" y1="${yPos}" x2="${width}" y2="${yPos}" stroke="var(--border)" stroke-dasharray="3"/>`;
      bars += `<text x="40" y="${yPos + 3}" text-anchor="end" fill="var(--text3)" font-size="10">${yVal}</text>`;
    }
    return `<svg viewBox="0 0 ${width} ${height}" style="width:100%;max-height:${height}px">${bars}</svg>`;
  }

  // ── Text-to-Speech ──
  let ttsEnabled = true;
  function speakText(text) {
    if (!ttsEnabled || !window.speechSynthesis) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 0.95;
    utterance.pitch = 1.1;
    const voices = window.speechSynthesis.getVoices();
    const femaleUS = voices.find(v => /female/i.test(v.name) && /en.*US/i.test(v.lang)) ||
      voices.find(v => /samantha|victoria|zira|jenny/i.test(v.name)) ||
      voices.find(v => /en.*US/i.test(v.lang));
    if (femaleUS) utterance.voice = femaleUS;
    utterance.lang = "en-US";
    window.speechSynthesis.speak(utterance);
  }

  function ttsToggleHtml(pageText) {
    return `<button class="btn sm tts-btn" title="Listen to page content"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/></svg> Listen</button>`;
  }

  // ── Editable Content ──
  function ec(key, text) {
    const val = contentOverrides[key] !== undefined ? contentOverrides[key] : text;
    return `<span data-ec="${key}">${val}</span>`;
  }

  async function loadContentOverrides() {
    try {
      const rows = await get("/site-content");
      contentOverrides = {};
      rows.forEach(r => { contentOverrides[r.contentKey] = r.contentValue; });
    } catch {}
  }

  async function saveContentEdit(key, value) {
    try {
      await api("/site-content/" + encodeURIComponent(key), {
        method: "PUT",
        body: { contentValue: value, updatedBy: currentUser?.email || "admin" },
      });
      contentOverrides[key] = value;
      toast("Saved", "success");

  async function saveInlineDataEdit(resource, recordId, field, value) {
    try {
      await api("/inline-edit", {
        method: "PUT",
        body: { resource, recordId, field, value },
      });
      toast("Saved", "success");

  function toggleEditMode() {
    editMode = !editMode;
    document.body.classList.toggle("inline-edit-mode", editMode);
    const btn = document.getElementById("editModeToggle");
    if (btn) {
      btn.classList.toggle("active", editMode);
      btn.innerHTML = editMode
        ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> Editing ON`
        : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg> Edit Mode`;
    }
    const fab = document.getElementById("editModeFab");
    if (fab) {
      fab.classList.toggle("active", editMode);
      fab.setAttribute("aria-pressed", editMode ? "true" : "false");
      fab.title = editMode ? "Inline editing is ON — click to finish editing" : "Toggle inline editing";
      fab.innerHTML = editModeFabInner();
    }
    if (editMode) activateEditableElements();
    else deactivateEditableElements();
  }

  function activateEditableElements() {
    document.querySelectorAll("[data-ec]").forEach(el => {
      el.setAttribute("contenteditable", "true");
      el.classList.add("ec-active");
      el.removeEventListener("blur", handleEcBlur);
      el.addEventListener("blur", handleEcBlur);
      el.removeEventListener("keydown", handleEcKeydown);
      el.addEventListener("keydown", handleEcKeydown);
    });
    document.querySelectorAll("td[data-field]").forEach(el => {
      el.classList.add("ec-active");
      el.removeEventListener("click", handleCellClick);
      el.addEventListener("click", handleCellClick);
    });
  }

  function deactivateEditableElements() {
    document.querySelectorAll("[data-ec]").forEach(el => {
      el.removeAttribute("contenteditable");
      el.classList.remove("ec-active");
    });
    document.querySelectorAll("td[data-field]").forEach(el => {
      el.classList.remove("ec-active");
    });
    document.querySelectorAll(".inline-cell-editor").forEach(el => el.remove());
  }

  function handleEcBlur(e) {
    const key = e.target.dataset.ec;
    const newVal = e.target.textContent.trim();
    if (key && newVal !== contentOverrides[key]) {
      saveContentEdit(key, newVal);
    }
  }

  function handleEcKeydown(e) {
    if (e.key === "Enter") { e.preventDefault(); e.target.blur(); }
    if (e.key === "Escape") { e.target.blur(); }
  }

  function handleCellClick(e) {
    if (!editMode || !isAdmin()) return;
    const td = e.target.closest("td[data-field]");
    if (!td || td.querySelector(".inline-cell-editor")) return;

    const resource = td.dataset.resource;
    const recordId = td.dataset.recordId;
    const field = td.dataset.field;
    const rawVal = td.dataset.rawValue || "";

    const input = document.createElement("input");
    input.className = "inline-cell-editor";
    input.value = rawVal;
    td.textContent = "";
    td.appendChild(input);
    input.focus();
    input.select();

    const save = () => {
      const newVal = input.value.trim();
      input.remove();
      td.textContent = newVal;
      td.dataset.rawValue = newVal;
      if (newVal !== rawVal) {
        saveInlineDataEdit(resource, recordId, field, newVal);
      }
    };

    input.addEventListener("blur", save);
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") { ev.preventDefault(); input.blur(); }
      if (ev.key === "Escape") { input.value = rawVal; input.blur(); }
    });
  }

  function editModeFabInner() {
    const icon = editMode
      ? `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg>`
      : `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
    return `${icon}<span class="edit-mode-fab-label">${editMode ? "Editing on" : "Edit"}</span>`;
  }

  function renderEditModeToggle() {
    if (!isAdmin()) return "";
    return `<button class="btn edit-mode-btn ${editMode ? "active" : ""}" id="editModeToggle">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
      ${editMode ? "Editing ON" : "Edit Mode"}
    </button>`;
  }

  function initEditModeToggle() {
    document.getElementById("editModeToggle")?.addEventListener("click", toggleEditMode);
    if (editMode) activateEditableElements();
  }

  // ── Icons ──
  const icons = {
    dashboard: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>`,
    kpi: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>`,
    workorders: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/></svg>`,
    request: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14"/></svg>`,
    update: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`,
    calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>`,
    scheduler: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>`,
    pm: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`,
    machines: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 12h.01M10 12h.01"/><path d="M14 12h4"/></svg>`,
    escalations: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><path d="M12 9v4M12 17h.01"/></svg>`,
    reports: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h2v4H8zM14 11h2v6h-2z"/></svg>`,
    settings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="3"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>`,
    bell: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>`,
    close: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>`,
    chevLeft: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M15 18l-6-6 6-6"/></svg>`,
    chevRight: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18l6-6-6-6"/></svg>`,
    search: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="8"/><path d="M21 21l-4.35-4.35"/></svg>`,
    download: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5M12 15V3"/></svg>`,
    upload: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M17 8l-5-5-5 5M12 3v12"/></svg>`,
    inbox: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 12h-6l-2 3H10l-2-3H2"/><path d="M5.45 5.11L2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/></svg>`,
    chat: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>`,
    management: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
    shiftlog: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>`,
    logout: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>`,
    integrations: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="20" rx="4"/><path d="M7 7h4v4H7zM13 7h4v4h-4zM7 13h4v4H7zM13 13h4v4h-4z"/></svg>`,
  };

  // ── Navigation ──
  function getNavItems() {
    const items = [
      { id: "dashboard", label: "Dashboard", section: "overview" },
      { id: "workorders", label: "Orders Submitted", section: "operations" },
      { id: "request", label: "New Request", section: "operations" },
      { id: "update", label: "WO Update", section: "operations" },
      { id: "calendar", label: "Calendar", section: "scheduling" },
      { id: "scheduler", label: "Daily Schedule", section: "scheduling" },
      { id: "pm", label: "PM Schedule", section: "scheduling" },
      { id: "machines", label: "Machine List", section: "assets" },
      { id: "management", label: "Management", section: "management" },
      { id: "escalations", label: "Escalations", section: "management" },
      { id: "reports", label: "Reports", section: "management" },
      { id: "shiftlog", label: "Shift Log", section: "logs" },
      { id: "inbox", label: "Inbox", section: "communication" },
      { id: "quickchat", label: "Quick Chat", section: "communication" },
    ];
    if (isAdmin()) {
      items.push({ id: "admininbox", label: "Admin Inbox", section: "admin" });
      items.push({ id: "integrations", label: "Integrations", section: "admin" });
      items.push({ id: "settings", label: "Settings", section: "admin" });
    }
    return items;
  }

  const sections = {
    overview: "Overview",
    operations: "Operations",
    scheduling: "Scheduling",
    assets: "Assets",
    management: "Management",
    logs: "Logs",
    communication: "Communication",
    admin: "Admin",
  };

  // ── Login Screen ──
  function renderLogin() {
    document.getElementById("app").innerHTML = `
      <div class="login-screen">
        <div class="login-card">
          <div class="login-brand">HMM</div>
          <div class="login-brand-sub">MAINTENANCE OPS</div>
          <p class="login-desc">Sign in to access your maintenance operations dashboard</p>
          <div id="loginForm">
            <div class="form-group"><label class="form-label">Email</label>
              <input class="input" id="loginEmail" type="email" placeholder="name@hexagonmachine.com" autocomplete="email"></div>
            <div class="form-group" id="pwGroup"><label class="form-label">Password</label>
              <input class="input" id="loginPassword" type="password" placeholder="Enter password" autocomplete="current-password"></div>
            <div class="form-group" id="pinGroup" style="display:none"><label class="form-label">4-Digit PIN</label>
              <input class="input" id="loginPin" type="password" maxlength="4" pattern="[0-9]{4}" placeholder="Enter PIN" inputmode="numeric"></div>
            <div id="loginToggle" style="margin-bottom:14px;display:none">
              <button class="btn sm" id="switchToPinBtn">Use PIN instead</button>
            </div>
            <button class="btn primary" id="loginBtn" style="width:100%;margin-top:8px">Sign In</button>
            <div id="loginError" style="color:var(--red);font-size:12px;margin-top:8px;display:none"></div>
            <div class="login-hint" id="loginHint">
              <p>First-time login: Use your @hexagonmachine.com email</p>
              <p>Password: [First Initial][Last Initial]@Hexagon</p>
              <p>Example: jon.doe → JD@Hexagon</p>
            </div>
          </div>
          <div id="firstLoginSetup" style="display:none">
            <h3 style="margin-bottom:12px">Welcome! Set up your account</h3>
            <div class="form-group"><label class="form-label">New Password (optional)</label>
              <input class="input" id="newPwInput" type="password" placeholder="Leave blank to keep current"></div>
            <div class="form-group"><label class="form-label">Set a 4-Digit PIN for quick access</label>
              <input class="input" id="newPinInput" type="password" maxlength="4" pattern="[0-9]{4}" placeholder="4-digit PIN" inputmode="numeric"></div>
            <button class="btn primary" id="completeSetupBtn" style="width:100%;margin-top:8px">Complete Setup</button>
            <button class="btn" id="skipSetupBtn" style="width:100%;margin-top:8px">Skip for now</button>
          </div>
        </div>
      </div>`;

    const emailEl = document.getElementById("loginEmail");
    const pwEl = document.getElementById("loginPassword");
    const pinEl = document.getElementById("loginPin");
    let usePin = true;

    document.getElementById("switchToPinBtn")?.addEventListener("click", () => {
      usePin = !usePin;
      document.getElementById("pwGroup").style.display = usePin ? "none" : "";
      document.getElementById("pinGroup").style.display = usePin ? "" : "none";
      document.getElementById("switchToPinBtn").textContent = usePin ? "Use password instead" : "Use PIN instead";
    });

    document.getElementById("loginBtn").addEventListener("click", async () => {
      const email = emailEl.value.trim().toLowerCase();
      const password = pwEl.value;
      const pin = pinEl.value;
      if (!email) { errEl.textContent = "Email is required"; errEl.style.display = ""; return; }

      try {
        // Try login
        const body = usePin ? { email, pin } : { email, password };
        const user = await post("/auth/login", body);
        setSession(user);

        if (!user.firstLoginDone) {
          document.getElementById("loginForm").style.display = "none";
          document.getElementById("firstLoginSetup").style.display = "";
          setupFirstLogin(user);
        } else {
          render();
        }
      } catch (e) {
        // If user doesn't exist and it's a @hexagonmachine.com email, auto-register
        if (email.endsWith("@hexagonmachine.com") && e.message === "Invalid credentials") {
          const parts = email.split("@")[0].split(".");
          const first = parts[0] || "";
          const last = parts[1] || "";
          const defaultPw = (first[0] || "").toUpperCase() + (last[0] || "").toUpperCase() + "@Hexagon";

          if (password === defaultPw) {
            try {
              const displayName = first.charAt(0).toUpperCase() + first.slice(1) + " " + last.charAt(0).toUpperCase() + last.slice(1);
              await post("/auth/register", { email, password: defaultPw, displayName, role: "employee" });
              const user = await post("/auth/login", { email, password: defaultPw });
              setSession(user);
              document.getElementById("loginForm").style.display = "none";
              document.getElementById("firstLoginSetup").style.display = "";
              setupFirstLogin(user);
              return;
            } catch (e2) {
              errEl.textContent = e2.message;
              errEl.style.display = "";
              return;
            }
          }
        }
        errEl.textContent = e.message || "Login failed";
        errEl.style.display = "";
      }
    });

    // Check if user previously had PIN enabled
    emailEl.addEventListener("blur", async () => {
      const email = emailEl.value.trim().toLowerCase();
      if (!email) return;
      try {
        const users = await get("/auth/users");
        const u = users.find(u => u.email === email);
        if (u?.usePin) {
          document.getElementById("loginToggle").style.display = "";
        }
      } catch {}
    });
  }

  function setupFirstLogin(user) {
    document.getElementById("completeSetupBtn").addEventListener("click", async () => {
      const newPw = document.getElementById("newPwInput").value;
      const newPin = document.getElementById("newPinInput").value;
      try {
        if (newPw) await post("/auth/change-password", { email: user.email, newPassword: newPw });
        if (newPin && newPin.length === 4) await post("/auth/setup-pin", { email: user.email, pin: newPin });
        else await post("/auth/complete-first-login", { email: user.email });
        user.firstLoginDone = true;
        setSession(user);
        toast("Account setup complete!", "success");
        render();
      } catch (e) { toast("Setup failed: " + e.message, "error"); }
    });

    document.getElementById("skipSetupBtn").addEventListener("click", async () => {
      await post("/auth/complete-first-login", { email: user.email });
      user.firstLoginDone = true;
      setSession(user);
      render();
    });
  }

  // ── Render Shell ──
  function renderShell(content) {
    const navItems = getNavItems();
    const grouped = {};
    navItems.forEach((n) => {
      if (!grouped[n.section]) grouped[n.section] = [];
      grouped[n.section].push(n);
    });

    let navHtml = "";
    for (const [sec, items] of Object.entries(grouped)) {
      navHtml += `<div class="sidebar-label">${sections[sec]}</div>`;
      items.forEach((n) => {
        const badge = n.id === "escalations" ? '<span class="nav-badge esc-badge"></span>' :
          n.id === "inbox" ? '<span class="nav-badge inbox-badge"></span>' :
          n.id === "admininbox" ? '<span class="nav-badge admin-badge"></span>' : "";
        navHtml += `<button class="nav-btn ${view === n.id ? "active" : ""}" data-view="${n.id}">
          <span class="nav-icon">${icons[n.id] || icons.dashboard}</span>${n.label}${badge}
        </button>`;
      });
    }
    navHtml += `<div class="sidebar-label" style="margin-top:auto;padding-top:16px">Account</div>
      <button class="nav-btn" id="logoutBtn"><span class="nav-icon">${icons.logout}</span>Sign Out</button>`;

    document.getElementById("app").innerHTML = `
      <div class="mobile-bar">
        <button class="ham" id="menuToggle"><span></span><span></span><span></span></button>
        <span style="font-weight:700;letter-spacing:1px;color:var(--accent)">HMM MAINTENANCE OPS</span>
        <button class="btn sm" id="notifBtnMobile">${icons.bell}</button>
      </div>
      <div class="overlay" id="overlay"></div>
      <div class="app-layout">
        <aside class="sidebar" id="sidebar">
          <div class="sidebar-brand"><h1>HMM</h1><span>MAINTENANCE OPS</span></div>
          <div class="sidebar-desc">${currentUser?.displayName || ""} &middot; ${currentUser?.role || ""}</div>
          <div class="sidebar-section">${navHtml}</div>
        </aside>
        <main class="main-content fade-in">${content}</main>
      </div>
      <div class="notif-panel" id="notifPanel"></div>
      ${isAdmin() ? `<button class="edit-mode-fab ${editMode ? "active" : ""}" id="editModeFab" type="button" title="Toggle inline editing" aria-label="Toggle inline editing" aria-pressed="${editMode ? "true" : "false"}">${editModeFabInner()}</button>` : ""}
      ${renderAIChatWidget()}
      ${renderInstallBar()}`;

    document.querySelectorAll(".nav-btn[data-view]").forEach((b) => {
      b.addEventListener("click", () => {
        view = b.dataset.view;
        sidebarOpen = true;
        render();
      });
    });

    document.getElementById("logoutBtn")?.addEventListener("click", () => {
      clearSession();
      renderLogin();
    });

    document.getElementById("menuToggle")?.addEventListener("click", () => {
      sidebarOpen = !sidebarOpen;
      document.getElementById("sidebar").classList.toggle("open", sidebarOpen);
      document.getElementById("overlay").classList.toggle("open", sidebarOpen);
    });
    document.getElementById("overlay")?.addEventListener("click", () => {
      sidebarOpen = true;
      notifOpen = true;
      document.getElementById("sidebar")?.classList.remove("open");
      document.getElementById("overlay")?.classList.remove("open");
      document.getElementById("notifPanel")?.classList.remove("open");
    });
    document.getElementById("notifBtnMobile")?.addEventListener("click", toggleNotif);

    loadEscBadge();
    loadInboxBadge();
    initAIChatEvents();
    initInstallBar();
    initTTSButtons();
    document.getElementById("editModeFab")?.addEventListener("click", toggleEditMode);
    if (editMode) setTimeout(() => activateEditableElements(), 50);
  }

  function initTTSButtons() {
    document.querySelectorAll(".tts-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        const main = document.querySelector(".main-content");
        if (!main) return;
        ttsEnabled = !ttsEnabled;
        btn.classList.toggle("active", ttsEnabled);
        if (ttsEnabled) {
          const text = main.innerText.slice(0, 2000);
          speakText(text);
        } else {
          window.speechSynthesis?.cancel();
        }
      });
    });
  }

  async function loadEscBadge() {
    try {
      const escs = await get("/escalations?status=Open");
      document.querySelectorAll(".esc-badge").forEach((b) => {
        b.textContent = escs.length || "";
        b.style.display = escs.length ? "inline" : "none";
      });
    } catch {}
  }

  async function loadInboxBadge() {
    if (!currentUser) return;
    try {
      const data = await get("/messages/unread-count?email=" + encodeURIComponent(currentUser.email));
      document.querySelectorAll(".inbox-badge").forEach((b) => {
        b.textContent = data.count || "";
        b.style.display = data.count ? "inline" : "none";
      });
      if (isAdmin()) {
        document.querySelectorAll(".admin-badge").forEach((b) => {
          b.textContent = data.count || "";
          b.style.display = data.count ? "inline" : "none";
        });
      }
    } catch {}
  }

  // ── PWA Install Bar ──
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const bar = document.getElementById("installBar");
    if (bar) bar.style.display = "flex";
  });

  function renderInstallBar() {
    return `<div class="install-bar" id="installBar" style="display:none">
      <span>Install HMM Maintenance Ops as an app for quick access</span>
      <button class="btn primary sm" id="installBtn">Install</button>
      <button class="btn sm" id="dismissInstall">${icons.close}</button>
    </div>`;
  }

  function initInstallBar() {
    if (deferredInstallPrompt) {
      const bar = document.getElementById("installBar");
      if (bar) bar.style.display = "flex";
    }
    document.getElementById("installBtn")?.addEventListener("click", async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      const result = await deferredInstallPrompt.userChoice;
      if (result.outcome === "accepted") toast("App installed!", "success");
      deferredInstallPrompt = null;
      document.getElementById("installBar").style.display = "none";
    });
    document.getElementById("dismissInstall")?.addEventListener("click", () => {
      document.getElementById("installBar").style.display = "none";
    });
  }

  // ── AI Chat Widget ──
  function renderAIChatWidget() {
    return `<div class="ai-chat-fab" id="aiChatFab" title="AI Assistant">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><circle cx="8" cy="10" r="1" fill="currentColor"/><circle cx="12" cy="10" r="1" fill="currentColor"/><circle cx="16" cy="10" r="1" fill="currentColor"/></svg>
      </div>
      <div class="ai-chat-panel" id="aiChatPanel">
        <div class="ai-chat-header">
          <span>AI Assistant</span>
          <button class="btn sm" id="aiChatClose">${icons.close}</button>
        </div>
        <div class="ai-chat-messages" id="aiChatMessages">
          <div class="ai-msg bot">Hello! I'm your HMM Maintenance AI assistant. Ask me anything about your operations, work orders, or maintenance procedures.</div>
        </div>
        <div class="ai-chat-input">
          <input class="input" id="aiChatInput" placeholder="Ask a question..." autocomplete="off">
          <button class="btn primary sm" id="aiChatSend">Send</button>
        </div>
      </div>`;
  }

  function initAIChatEvents() {
    document.getElementById("aiChatFab")?.addEventListener("click", () => {
      aiChatOpen = !aiChatOpen;
      document.getElementById("aiChatPanel")?.classList.toggle("open", aiChatOpen);
    });
    document.getElementById("aiChatClose")?.addEventListener("click", () => {
      aiChatOpen = false;
      document.getElementById("aiChatPanel")?.classList.remove("open");
    });
    document.getElementById("aiChatSend")?.addEventListener("click", sendAIMessage);
    document.getElementById("aiChatInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") sendAIMessage();
    });
  }

  async function sendAIMessage() {
    const input = document.getElementById("aiChatInput");
    const messagesEl = document.getElementById("aiChatMessages");
    const msg = input?.value?.trim();
    input.value = "";

    aiMessages.push({ role: "user", content: msg });
    messagesEl.innerHTML += `<div class="ai-msg user">${escHtml(msg)}</div>`;
    messagesEl.innerHTML += `<div class="ai-msg bot typing">Thinking...</div>`;
    messagesEl.scrollTop = messagesEl.scrollHeight;

    try {
      const resp = await post("/ai-chat", {
        message: msg,
        role: currentUser?.role || "employee",
        context: `User: ${currentUser?.displayName}, Page: ${view}`,
        history: aiMessages.slice(-20),
      });
      const typingEl = messagesEl.querySelector(".typing");
      if (typingEl) typingEl.remove();
      aiMessages.push({ role: "assistant", content: resp.reply });
      let replyHtml = formatAiReply(resp.reply);
      if (resp.actions && resp.actions.length) {
        replyHtml += `<div class="ai-actions-badge">${resp.actions.length} action(s) performed</div>`;
      }
      messagesEl.innerHTML += `<div class="ai-msg bot">${replyHtml}</div>`;
      if (resp.actions && resp.actions.length) {
        setTimeout(() => render(), 1500);
      }
    } catch {
      const typingEl = messagesEl.querySelector(".typing");
      if (typingEl) typingEl.remove();
      messagesEl.innerHTML += `<div class="ai-msg bot">Sorry, I couldn't process that request right now.</div>`;
    }
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function escHtml(s) {
    const d = document.createElement("div");
    d.textContent = s;
    return d.innerHTML;
  }

  function formatAiReply(text) {
    return text
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>')
      .replace(/\n/g, '<br>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');
  }

  // ── Notification Panel ──
  function toggleNotif() {
    notifOpen = !notifOpen;
    document.getElementById("notifPanel")?.classList.toggle("open", notifOpen);
    document.getElementById("overlay")?.classList.toggle("open", notifOpen);
    if (notifOpen) loadNotifications();
  }

  async function loadNotifications() {
    const panel = document.getElementById("notifPanel");
    try {
      const notifs = await get("/notifications");
      const unread = notifs.filter((n) => !n.read).length;
      panel.innerHTML = `
        <div class="notif-header">
          <h3>Notifications ${unread ? `(${unread})` : ""}</h3>
          <div style="display:flex;gap:6px">
            ${unread ? `<button class="btn sm" id="markAllRead">Mark all read</button>` : ""}
            <button class="btn sm" id="closeNotif">${icons.close}</button>
          </div>
        </div>
        ${notifs.length === 0 ? '<div class="notif-empty">No notifications yet</div>' : ""}
        ${notifs.slice(0, 50).map((n) => `
          <div class="notif-item ${n.read ? "" : "unread"} ${n.type === "critical" ? "critical" : ""}" data-nid="${n.id}">
            <div class="notif-title">${n.title}</div>
            <div class="notif-msg">${n.message}</div>
            <div class="notif-time">${relTime(n.createdAt)}</div>
          </div>
        `).join("")}`;

      panel.querySelector("#closeNotif")?.addEventListener("click", toggleNotif);
      panel.querySelector("#markAllRead")?.addEventListener("click", async () => {
        await post("/notifications/mark-all-read", {});
        toast("All notifications marked as read", "success");
        loadNotifications();
      });
      panel.querySelectorAll(".notif-item").forEach((el) => {
        el.addEventListener("click", async () => {
          await put("/notifications/" + el.dataset.nid, { read: true });
          el.classList.remove("unread");
        });
      });
    } catch {
      panel.innerHTML = `<div class="notif-empty">Could not load notifications</div>`;
    }
  }

  // ── PAGES ──

  // Dashboard
  async function renderDashboard() {
    renderShell(`
      <div class="page-header">
        <div><h2>${ec("dash-title", "Dashboard")}</h2><p>${ec("dash-desc", "Live maintenance operations overview")}</p></div>
        <div class="header-actions">
          ${ttsToggleHtml()}
          <button class="btn" id="notifBtn">${icons.bell} Notifications</button>
          <button class="btn primary" onclick="window.__nav('request')">+ New Request</button>
        </div>
      </div>
      <div class="card" style="margin-bottom:20px">
        <div style="display:flex;justify-content:space-between;gap:12px;align-items:center;flex-wrap:wrap">
          <h3 style="margin-bottom:0">${ec("dash-workbook", "Excel Workbook")}</h3>
          ${isAdmin() ? `<button class="btn sm" onclick="window.__nav('settings')">${icons.upload} Upload Workbook</button>` : ""}
        </div>
        <div id="dashboardWorkbook" style="margin-top:12px"><div class="skeleton" style="height:260px"></div></div>
      </div>
      <div class="card-grid cols-6" id="kpiCards">
        ${Array(6).fill('<div class="skeleton" style="height:85px"></div>').join("")}
      </div>
    `);
    document.getElementById("notifBtn")?.addEventListener("click", toggleNotif);
    window.__nav = (v) => { view = v; render(); };

    try {
      const metrics = await get("/metrics");
      cache.metrics = metrics;

      document.getElementById("kpiCards").innerHTML = `
        <div class="kpi-card blue"><div class="kpi-val">${metrics.open}</div><div class="kpi-label">${ec("kpi-open", "Open Orders")}</div></div>
        <div class="kpi-card red"><div class="kpi-val">${metrics.high}</div><div class="kpi-label">${ec("kpi-highcrit", "High / Critical")}</div></div>
        <div class="kpi-card amber"><div class="kpi-val">${metrics.impact}</div><div class="kpi-label">${ec("kpi-impact", "Production Impact")}</div></div>
        <div class="kpi-card cyan"><div class="kpi-val">${metrics.pmCount}</div><div class="kpi-label">${ec("kpi-pm", "PM Items")}</div></div>
        <div class="kpi-card green"><div class="kpi-val">${metrics.rate}%</div><div class="kpi-label">${ec("kpi-rate", "Completion Rate")}</div></div>
        <div class="kpi-card ${metrics.pastDue ? "red" : "amber"}"><div class="kpi-val">${metrics.pastDue || 0}</div><div class="kpi-label">${ec("kpi-pastdue", "Past Due")}</div></div>
      `;

      await loadWorkbookViewer("dashboardWorkbook");

    } catch (e) {
      document.getElementById("kpiCards").innerHTML = `
        <div class="kpi-card blue"><div class="kpi-val">--</div><div class="kpi-label">Open Orders</div></div>
        <div class="kpi-card red"><div class="kpi-val">--</div><div class="kpi-label">High / Critical</div></div>
        <div class="kpi-card amber"><div class="kpi-val">--</div><div class="kpi-label">Production Impact</div></div>
        <div class="kpi-card cyan"><div class="kpi-val">--</div><div class="kpi-label">PM Items</div></div>
        <div class="kpi-card green"><div class="kpi-val">--%</div><div class="kpi-label">Completion Rate</div></div>
        <div class="kpi-card amber"><div class="kpi-val">--</div><div class="kpi-label">Past Due</div></div>
      `;
  }

  // Management Page (includes KPI, machine uptime/downtime, escalation tracking)
  async function renderManagement() {
    renderShell(`
      <div class="page-header"><div><h2>${ec("mgmt-title", "Management")}</h2><p>${ec("mgmt-desc", "KPI metrics, escalation tracking, and machine health")}</p></div>
        <div class="header-actions">${ttsToggleHtml()}</div></div>
      <div class="card-grid cols-6" id="mgmtKpi" style="margin-bottom:20px">
        ${Array(6).fill('<div class="skeleton" style="height:85px"></div>').join("")}
      </div>
      <div class="card-grid cols-2" style="margin-bottom:16px">
        <div class="card"><h3>${ec("mgmt-esc-track", "Escalation Response Tracking")}</h3><div id="escTrackChart"><div class="skeleton" style="height:180px"></div></div></div>
        <div class="card"><h3>${ec("mgmt-prio-dist", "Priority Distribution")}</h3><div id="prioChart"><div class="skeleton" style="height:180px"></div></div></div>
      </div>
      <div class="card-grid cols-2" style="margin-bottom:16px">
        <div class="card"><h3>${ec("mgmt-downtime", "Machine Downtime (minutes)")}</h3><div id="downtimeChart"><div class="skeleton" style="height:200px"></div></div></div>
        <div class="card"><h3>${ec("mgmt-workload", "Workload by Category")}</h3><div id="catChart"><div class="skeleton" style="height:200px"></div></div></div>
      </div>
      ${isManagement() ? `<div class="card" style="margin-bottom:16px">
        <h3>Notes / Site Function Requests</h3>
        <textarea class="input" id="mgmtNotes" rows="3" placeholder="Leave notes or site function requests for admin..."></textarea>
        <button class="btn primary" id="sendMgmtNote" style="margin-top:8px">Send to Admin</button>
      </div>` : ""}
    `);

    document.getElementById("sendMgmtNote")?.addEventListener("click", async () => {
      const note = document.getElementById("mgmtNotes").value;
      if (!note) return;
      try {
        await post("/messages", {
          fromEmail: currentUser.email,
          fromName: currentUser.displayName,
          toEmail: "jay.graceffo@icloud.com",
          subject: "Management Note / Site Request",
          body: note,
          messageType: "site_request",
        });
        toast("Note sent to admin", "success");
        document.getElementById("mgmtNotes").value = "";
      } catch (e) { toast("Failed: " + e.message, "error"); }
    });

    try {
      const m = await get("/metrics");
      document.getElementById("mgmtKpi").innerHTML = `
        <div class="kpi-card blue"><div class="kpi-val">${m.total}</div><div class="kpi-label">${ec("mgmt-kpi-total", "Total Orders")}</div></div>
        <div class="kpi-card green"><div class="kpi-val">${m.rate}%</div><div class="kpi-label">${ec("mgmt-kpi-rate", "Completion Rate")}</div></div>
        <div class="kpi-card red"><div class="kpi-val">${m.escalationsOpen}</div><div class="kpi-label">${ec("mgmt-kpi-openesc", "Open Escalations")}</div></div>
        <div class="kpi-card cyan"><div class="kpi-val">${m.respondedEsc || 0}</div><div class="kpi-label">${ec("mgmt-kpi-resp", "Responded")}</div></div>
        <div class="kpi-card amber"><div class="kpi-val">${m.unrespondedEsc || 0}</div><div class="kpi-label">${ec("mgmt-kpi-notresp", "Not Responded")}</div></div>
        <div class="kpi-card ${m.pastDueEsc ? "red" : "green"}"><div class="kpi-val">${m.pastDueEsc || 0}</div><div class="kpi-label">${ec("mgmt-kpi-pastdue", "Past Due Esc.")}</div></div>
      `;

      const escData = [
        { label: "Responded", value: m.respondedEsc || 0, color: "var(--green)" },
        { label: "Open", value: m.unrespondedEsc || 0, color: "var(--red)" },
        { label: "Past Due", value: m.pastDueEsc || 0, color: "var(--amber)" },
      ];
      document.getElementById("escTrackChart").innerHTML = buildBarChart(escData);

      const prioData = Object.entries(m.byPriority || {}).map(([label, value]) => ({
        label, value, color: /critical/i.test(label) ? "var(--red)" : /high/i.test(label) ? "var(--amber)" : "var(--accent)",
      }));
      document.getElementById("prioChart").innerHTML = buildBarChart(prioData);

      const dtEntries = Object.entries(m.machineDowntime || {}).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
      document.getElementById("downtimeChart").innerHTML = dtEntries.length
        ? buildHorizBarChart(dtEntries, { color: "var(--red)" })
        : '<div class="empty-state"><p>No downtime recorded</p></div>';

      const catEntries = Object.entries(m.byCat || {}).sort((a, b) => b[1] - a[1]).slice(0, 8);
      document.getElementById("catChart").innerHTML = buildHorizBarChart(catEntries);

    } catch (e) {
      document.getElementById("mgmtKpi").innerHTML = '<div class="empty-state" style="grid-column:1/-1"><h4>Unable to load metrics</h4></div>';
      toast("Failed to load management data: " + e.message, "error");
    }
  }

  // Work Orders (renamed "Orders Submitted")
  async function renderWorkOrders() {
    renderShell(`
      <div class="page-header">
        <div><h2>${ec("wo-title", "Orders Submitted")}</h2><p>${ec("wo-desc", "All maintenance work orders")}</p></div>
        <div class="header-actions">
          ${ttsToggleHtml()}
          <button class="btn" id="exportCsv">${icons.download} Export CSV</button>
          <button class="btn primary" id="newWoBtn">+ New Work Order</button>
        </div>
      </div>
      <div class="toolbar">
        <input class="input" id="woSearch" placeholder="Search work orders..." style="max-width:360px">
        <select class="select" id="woStatusFilter" style="max-width:180px">
          <option value="">All Statuses</option>
          <option>Planned</option><option>Submitted</option><option>In Progress</option>
          <option>Waiting Parts</option><option>Holding Queue</option><option>Deferred</option>
          <option>Complete</option><option>Done</option>
        </select>
        <select class="select" id="woPriorityFilter" style="max-width:150px">
          <option value="">All Priorities</option>
          <option>Low</option><option>Normal</option><option>High</option><option>Critical</option>
        </select>
      </div>
      <div class="tabs" id="woTabs" style="margin-bottom:12px">
        <button class="tab-btn active" data-tab="active">Submitted work orders</button>
        <button class="tab-btn" data-tab="completed">Completed work orders</button>
      </div>
      <div class="card" id="woTableCard"><div class="skeleton" style="height:400px"></div></div>
      <div class="modal" id="woModal"><button class="modal-close" id="woModalClose">${icons.close}</button><div id="woModalContent"></div></div>
    `);

    document.getElementById("newWoBtn").addEventListener("click", () => { view = "request"; render(); });
    document.getElementById("woModalClose").addEventListener("click", () => document.getElementById("woModal").classList.remove("open"));

    let woTab = "active";
    const woNumber = (id) => Number(String(id || "").match(/\d+/)?.[0] || 0);
    const isCompleteStatus = (status) => /done|complete|closed/i.test(status || "");
    const loadWOs = async () => {
      const search = document.getElementById("woSearch")?.value || "";
      const status = document.getElementById("woStatusFilter")?.value || "";
      const priority = document.getElementById("woPriorityFilter")?.value || "";
      let params = new URLSearchParams();
      if (search) params.set("search", search);
      if (status) params.set("status", status);
      if (priority) params.set("priority", priority);
      try {
        const allRows = await get("/work-orders?" + params);
        const rows = allRows
          .filter((r) => woTab === "completed" ? isCompleteStatus(r.status) : !isCompleteStatus(r.status))
          .sort((a, b) => woNumber(a.woId) - woNumber(b.woId));
        cache.workOrders = rows;
        document.getElementById("woTableCard").innerHTML = rows.length
          ? renderTable(rows, [
            { key: "woId", label: "WO ID", noEdit: true },
            { key: "date", label: "Date", fmt: fmtDate },
            { key: "priority", label: "Priority", pill: true },
            { key: "category", label: "Category" },
            { key: "machineArea", label: "Machine / Area" },
            { key: "taskScope", label: "Task" },
            { key: "status", label: "Status", pill: true },
            { key: "dueDate", label: "Due", fmt: (d) => d ? `<span class="${isPastDue(d) ? "due-past" : isDueSoon(d) ? "due-soon" : ""}">${fmtDate(d)}</span>` : "" },
          ], showWoDetail, { resource: "work-orders", idField: "woId" })
          : '<div class="empty-state"><h4>No work orders found</h4></div>';
      } catch (e) {
        document.getElementById("woTableCard").innerHTML = '<div class="empty-state"><h4>Unable to load work orders</h4><p>' + e.message + '</p></div>';
        toast("Failed to load work orders: " + e.message, "error");
      }
    };

    let debounceTimer;
    document.getElementById("woSearch").addEventListener("input", () => { clearTimeout(debounceTimer); debounceTimer = setTimeout(loadWOs, 300); });
    document.getElementById("woStatusFilter").addEventListener("change", loadWOs);
    document.getElementById("woPriorityFilter").addEventListener("change", loadWOs);
    document.querySelectorAll("#woTabs .tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        woTab = btn.dataset.tab;
        document.querySelectorAll("#woTabs .tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        loadWOs();
      });
    });
    document.getElementById("exportCsv").addEventListener("click", () => exportCSV(cache.workOrders || [], "Orders_Submitted"));
    loadWOs();
  }

  function showWoDetail(row) {
    const modal = document.getElementById("woModal");
    document.getElementById("woModalContent").innerHTML = `
      <h3>Work Order: ${row.woId}</h3>
      <div class="detail-grid">
        <div class="detail-item"><div class="detail-label">Date</div><div class="detail-value">${fmtDate(row.date)}</div></div>
        <div class="detail-item"><div class="detail-label">Time</div><div class="detail-value">${row.startTime || ""} - ${row.endTime || ""}</div></div>
        <div class="detail-item"><div class="detail-label">Priority</div><div class="detail-value">${pillHtml(row.priority)}</div></div>
        <div class="detail-item"><div class="detail-label">Category</div><div class="detail-value">${row.category || ""}</div></div>
        <div class="detail-item"><div class="detail-label">Machine / Area</div><div class="detail-value">${row.machineArea || ""}</div></div>
        <div class="detail-item"><div class="detail-label">Status</div><div class="detail-value">${pillHtml(row.status)}</div></div>
        <div class="detail-item"><div class="detail-label">Production Impact</div><div class="detail-value">${pillHtml(row.productionImpact)}</div></div>
        <div class="detail-item"><div class="detail-label">Due Date</div><div class="detail-value">${row.dueDate ? `<span class="${isPastDue(row.dueDate) ? "due-past" : ""}">${fmtDate(row.dueDate)}</span>` : "Not set"}</div></div>
      </div>
      <div style="margin-top:16px"><div class="detail-label">Task / Scope</div><div class="detail-value" style="margin-top:4px">${row.taskScope || "N/A"}</div></div>
      <div style="margin-top:12px"><div class="detail-label">Follow-Up</div><div class="detail-value" style="margin-top:4px">${row.followUp || "None"}</div></div>
      <div style="margin-top:20px;display:flex;gap:8px;flex-wrap:wrap">
        ${!/done|complete|closed/i.test(row.status || "") ? `<button class="btn primary" id="goUpdate">Update WO</button>` : ""}
        ${!row.escalated ? `<button class="btn danger" id="escalateBtn">Escalate</button>` : ""}
      </div>`;
    modal.classList.add("open");

    document.getElementById("goUpdate")?.addEventListener("click", () => {
      modal.classList.remove("open");
      cache.selectedWo = row.woId;
      view = "update";
      render();
    });
    document.getElementById("escalateBtn")?.addEventListener("click", async () => {
      const reason = prompt("Escalation reason:");
      if (!reason) return;
      try {
        await post("/escalations", { woId: row.woId, reason, priority: row.priority || "High" });
        toast("Escalated " + row.woId, "warning");
        modal.classList.remove("open");
        render();
      } catch (e) { toast("Failed: " + e.message, "error"); }
    });
  }

  // Request Page
  async function renderRequest() {
    renderShell(`
      <div class="page-header"><div><h2>${ec("req-title", "New Employee Request")}</h2><p>${ec("req-desc", "Submit a maintenance work order request")}</p></div></div>
      <div class="card" style="max-width:750px">
        <div class="form-grid">
          <div class="form-group"><label class="form-label">Employee Name</label><input class="input" id="reqName" value="${currentUser?.displayName || ""}"></div>
          <div class="form-group"><label class="form-label">Machine / Area</label><input class="input" id="reqMachine"></div>
          <div class="form-group"><label class="form-label">Category</label>
            <select class="select" id="reqCategory">
              <option>Machine</option><option>Facilities</option><option>Safety</option><option>Tooling</option>
              <option>Coolant</option><option>Cleaning</option><option>Maintenance</option><option>Utilities</option><option>Other</option>
            </select></div>
          <div class="form-group"><label class="form-label">Priority</label>
            <select class="select" id="reqPriority">
              <option>Low</option><option selected>Normal</option><option>High</option><option>Critical</option>
            </select></div>
          <div class="form-group"><label class="form-label">Production Impact</label>
            <select class="select" id="reqImpact"><option>No</option><option>Yes</option></select></div>
          <div class="form-group"><label class="form-label">Machine Down</label>
            <select class="select" id="reqDown"><option>No</option><option>Yes</option></select></div>
          <div class="form-group"><label class="form-label">Requested Date</label>
            <input class="input" type="date" id="reqDate" value="${new Date().toISOString().slice(0, 10)}"></div>
          <div class="form-group"><label class="form-label">Start Time</label>
            <input class="input" id="reqStart" value="08:00 AM"></div>
          <div class="form-group full"><label class="form-label">Issue Description</label>
            <textarea class="input" id="reqDesc" rows="4" placeholder="Describe the issue or work needed..."></textarea></div>
        </div>
        <div style="margin-top:18px;display:flex;gap:8px">
          <button class="btn primary" id="submitReq">Submit Work Order</button>
          <button class="btn" onclick="window.__nav('workorders')">Cancel</button>
        </div>
      </div>
    `);
    window.__nav = (v) => { view = v; render(); };

    document.getElementById("submitReq").addEventListener("click", async () => {
      const machine = document.getElementById("reqMachine").value;
      const desc = document.getElementById("reqDesc").value;
      if (!machine || !desc) { toast("Machine and description are required", "error"); return; }
      try {
        const wo = await post("/work-orders", {
          employeeName: document.getElementById("reqName").value,
          machineArea: machine,
          category: document.getElementById("reqCategory").value,
          priority: document.getElementById("reqPriority").value,
          productionImpact: document.getElementById("reqImpact").value,
          machineDown: document.getElementById("reqDown").value,
          date: document.getElementById("reqDate").value,
          startTime: document.getElementById("reqStart").value,
          endTime: "09:00 AM",
          taskScope: desc,
        });
        toast("Created " + wo.woId, "success");
        view = "workorders";
        render();
      } catch (e) { toast("Failed: " + e.message, "error"); }
    });
  }

  // Maintenance Update
  async function renderUpdate() {
    let woList = [];
    try { woList = await get("/work-orders"); } catch {}
    const openWOs = woList.filter((w) => !/done|complete|closed/i.test(w.status || ""));

    renderShell(`
      <div class="page-header"><div><h2>${ec("upd-title", "Maintenance Update")}</h2><p>${ec("upd-desc", "Technician closeout and update form")}</p></div></div>
      <div class="card" style="max-width:750px">
        <div class="form-grid">
          <div class="form-group"><label class="form-label">Work Order</label>
            <select class="select" id="updWo">
              ${openWOs.map((w) => `<option value="${w.woId}" ${cache.selectedWo === w.woId ? "selected" : ""}>${w.woId} - ${w.machineArea} - ${(w.taskScope || "").slice(0, 40)}</option>`).join("")}
            </select></div>
          <div class="form-group"><label class="form-label">Technician</label><input class="input" id="updTech" value="${currentUser?.displayName || ""}"></div>
          <div class="form-group"><label class="form-label">Status</label>
            <select class="select" id="updStatus">
              <option>Planned</option><option>Submitted</option><option>In Progress</option>
              <option>Waiting Parts</option><option>Holding Queue</option><option>Deferred</option>
              <option>Complete</option><option>Done</option>
            </select></div>
          <div class="form-group"><label class="form-label">Downtime Minutes</label>
            <input class="input" type="number" id="updDowntime" value="0"></div>
          <div class="form-group"><label class="form-label">Safety Concern</label>
            <select class="select" id="updSafety"><option>No</option><option>Yes</option></select></div>
          <div class="form-group"><label class="form-label">Follow-Up Required</label>
            <select class="select" id="updFollowUp"><option>No</option><option>Yes</option></select></div>
          <div class="form-group"><label class="form-label">Next Due Date</label>
            <input class="input" type="date" id="updNextDue"></div>
          <div class="form-group"><label class="form-label">Parts Used</label>
            <input class="input" id="updParts" placeholder="none"></div>
          <div class="form-group full"><label class="form-label">Work Performed</label>
            <textarea class="input" id="updWork" rows="4" placeholder="Describe the work done..."></textarea></div>
        </div>
        <div style="margin-top:18px"><button class="btn primary" id="submitUpd">Update Work Order</button></div>
      </div>
    `);

    document.getElementById("submitUpd").addEventListener("click", async () => {
      const woId = document.getElementById("updWo").value;
      if (!woId) { toast("Select a work order", "error"); return; }
      try {
        await post("/maintenance-updates", {
          woId,
          technician: document.getElementById("updTech").value,
          status: document.getElementById("updStatus").value,
          downtimeMinutes: parseInt(document.getElementById("updDowntime").value) || 0,
          safetyConcern: document.getElementById("updSafety").value,
          followUpRequired: document.getElementById("updFollowUp").value,
          nextDueDate: document.getElementById("updNextDue").value,
          partsUsed: document.getElementById("updParts").value,
          workPerformed: document.getElementById("updWork").value,
        });
        toast("Updated " + woId, "success");
        cache.selectedWo = null;
        view = "workorders";
        render();
      } catch (e) { toast("Failed: " + e.message, "error"); }
    });
  }

  // Calendar
  async function renderCalendar() {
    renderShell(`
      <div class="page-header"><div><h2>${ec("cal-title", "Maintenance Calendar")}</h2><p>${ec("cal-desc", "Full calendar view of scheduled work and PM tasks")}</p></div></div>
      <div class="tabs" id="calTabs">
        <button class="tab-btn active" data-tab="wo">Work Orders</button>
        <button class="tab-btn" data-tab="pm">PM Schedule</button>
        <button class="tab-btn" data-tab="all">Combined</button>
      </div>
      <div class="cal-nav">
        <button class="btn sm" id="calPrev">${icons.chevLeft}</button>
        <h3 id="calTitle"></h3>
        <button class="btn sm" id="calNext">${icons.chevRight}</button>
        <button class="btn sm" id="calToday">Today</button>
      </div>
      <div class="calendar-grid" id="calGrid"></div>
    `);

    let calTab = "wo";
    const monthNames = ["January","February","March","April","May","June","July","August","September","October","November","December"];

    document.querySelectorAll("#calTabs .tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#calTabs .tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        calTab = btn.dataset.tab;
        buildCal();
      });
    });
    document.getElementById("calPrev").addEventListener("click", () => { calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; } buildCal(); });
    document.getElementById("calNext").addEventListener("click", () => { calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; } buildCal(); });
    document.getElementById("calToday").addEventListener("click", () => { calMonth = new Date().getMonth(); calYear = new Date().getFullYear(); buildCal(); });

    let woData = [], pmData = [];
    try { [woData, pmData] = await Promise.all([get("/work-orders"), get("/pm-schedule")]); } catch {}

    function buildCal() {
      document.getElementById("calTitle").textContent = `${monthNames[calMonth]} ${calYear}`;
      const grid = document.getElementById("calGrid");
      const first = new Date(calYear, calMonth, 1);
      const startDay = first.getDay();
      const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
      const today = new Date().toISOString().slice(0, 10);

      let html = ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map((d) => `<div class="cal-header">${d}</div>`).join("");
      for (let i = 0; i < startDay; i++) html += '<div class="cal-day other-month"></div>';

      for (let d = 1; d <= daysInMonth; d++) {
        const dateStr = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
        let events = [];
        if (calTab === "wo" || calTab === "all") {
          woData.filter((w) => w.date === dateStr).forEach((w) => {
            events.push({ text: `${w.woId}: ${(w.taskScope || "").slice(0, 25)}`, cls: /high|critical/i.test(w.priority || "") ? "high" : "normal" });
          });
        }
        if (calTab === "pm" || calTab === "all") {
          pmData.filter((p) => p.nextDue === dateStr).forEach((p) => {
            events.push({ text: `PM: ${p.machine} - ${(p.pmTask || "").slice(0, 20)}`, cls: "pm" });
          });
        }
        html += `<div class="cal-day ${dateStr === today ? "today" : ""}">
          <div class="cal-day-num">${d}</div>
          ${events.slice(0, 3).map((e) => `<div class="cal-event ${e.cls}">${e.text}</div>`).join("")}
          ${events.length > 3 ? `<div style="font-size:10px;color:var(--text3)">+${events.length - 3} more</div>` : ""}
        </div>`;
      }
      grid.innerHTML = html;
    }
    buildCal();
  }

  // Daily Scheduler
  async function renderScheduler() {
    renderShell(`
      <div class="page-header">
        <div><h2>${ec("sch-title", "Daily Schedule")}</h2><p>${ec("sch-desc", "Daily work coordination and scheduling queue")}</p></div>
        <div class="header-actions">
          <button class="btn" id="exportSchCsv">${icons.download} Export CSV</button>
          <button class="btn primary" id="addSchBtn">+ Add Entry</button>
        </div>
      </div>
      <div class="toolbar">
        <input class="input" type="date" id="schDateFilter" style="max-width:200px" value="${new Date().toISOString().slice(0, 10)}">
        <button class="btn" id="schClearDate">Show All</button>
      </div>
      <div class="card" id="schTable"><div class="skeleton" style="height:300px"></div></div>
      <div class="modal" id="schModal"><button class="modal-close" id="schModalClose">${icons.close}</button><div id="schModalContent"></div></div>
    `);

    document.getElementById("schModalClose").addEventListener("click", () => document.getElementById("schModal").classList.remove("open"));

    const loadSch = async (dateVal) => {
      let params = dateVal ? `?date=${dateVal}` : "";
      try {
        const rows = await get("/daily-scheduler" + params);
        cache.scheduler = rows;
        document.getElementById("schTable").innerHTML = rows.length ? renderTable(rows, [
          { key: "date", label: "Date", fmt: fmtDate },
          { key: "timeBlock", label: "Time Block" },
          { key: "machineArea", label: "Machine / Area" },
          { key: "scheduledWork", label: "Scheduled Work" },
          { key: "priority", label: "Priority", pill: true },
          { key: "status", label: "Status", pill: true },
        ], null, { resource: "daily-scheduler", idField: "id" }) : '<div class="empty-state"><h4>No entries for this date</h4></div>';
      } catch (e) {
        document.getElementById("schTable").innerHTML = '<div class="empty-state"><h4>Unable to load schedule</h4><p>' + e.message + '</p></div>';
        toast("Failed: " + e.message, "error");
      }
    };

    document.getElementById("schDateFilter").addEventListener("change", (e) => loadSch(e.target.value));
    document.getElementById("schClearDate").addEventListener("click", () => { document.getElementById("schDateFilter").value = ""; loadSch(""); });
    document.getElementById("exportSchCsv").addEventListener("click", () => exportCSV(cache.scheduler || [], "Daily_Schedule"));
    document.getElementById("addSchBtn").addEventListener("click", () => {
      const modal = document.getElementById("schModal");
      document.getElementById("schModalContent").innerHTML = `
        <h3>Add Schedule Entry</h3>
        <div class="form-grid">
          <div class="form-group"><label class="form-label">Date</label><input class="input" type="date" id="schDate" value="${new Date().toISOString().slice(0, 10)}"></div>
          <div class="form-group"><label class="form-label">Time Block</label><input class="input" id="schTime" placeholder="08:00 AM - 09:00 AM"></div>
          <div class="form-group"><label class="form-label">Machine / Area</label><input class="input" id="schMachine"></div>
          <div class="form-group"><label class="form-label">Priority</label>
            <select class="select" id="schPriority"><option>Low</option><option selected>Normal</option><option>High</option><option>Critical</option></select></div>
          <div class="form-group full"><label class="form-label">Scheduled Work</label>
            <textarea class="input" id="schWork" rows="3"></textarea></div>
        </div>
        <button class="btn primary" id="submitSch" style="margin-top:14px">Add Entry</button>`;
      modal.classList.add("open");
      document.getElementById("submitSch").addEventListener("click", async () => {
        try {
          await post("/daily-scheduler", {
            date: document.getElementById("schDate").value,
            timeBlock: document.getElementById("schTime").value,
            machineArea: document.getElementById("schMachine").value,
            scheduledWork: document.getElementById("schWork").value,
            priority: document.getElementById("schPriority").value,
          });
          toast("Entry added", "success");
          modal.classList.remove("open");
          loadSch(document.getElementById("schDateFilter").value);
        } catch (e) { toast("Failed: " + e.message, "error"); }
      });
    });
    loadSch(document.getElementById("schDateFilter")?.value || "");
  }

  // PM Schedule
  async function renderPM() {
    renderShell(`
      <div class="page-header">
        <div><h2>${ec("pm-title", "PM Schedule")}</h2><p>${ec("pm-desc", "Preventive maintenance schedule for all machines")}</p></div>
        <div class="header-actions">
          <button class="btn" id="exportPmCsv">${icons.download} Export CSV</button>
          <button class="btn primary" id="addPmBtn">+ Add PM Task</button>
        </div>
      </div>
      <div class="toolbar"><input class="input" id="pmSearch" placeholder="Filter by machine..." style="max-width:360px"></div>
      <div class="card" id="pmTable"><div class="skeleton" style="height:400px"></div></div>
      <div class="modal" id="pmModal"><button class="modal-close" id="pmModalClose">${icons.close}</button><div id="pmModalContent"></div></div>
    `);
    document.getElementById("pmModalClose").addEventListener("click", () => document.getElementById("pmModal").classList.remove("open"));

    const loadPM = async () => {
      const search = document.getElementById("pmSearch")?.value || "";
      try {
        const rows = await get("/pm-schedule" + (search ? "?machine=" + encodeURIComponent(search) : ""));
        cache.pmSchedule = rows;
        document.getElementById("pmTable").innerHTML = rows.length ? renderTable(rows, [
          { key: "machine", label: "Machine" },
          { key: "frequency", label: "Frequency" },
          { key: "pmTask", label: "PM Task" },
          { key: "status", label: "Status", pill: true },
          { key: "nextDue", label: "Next Due", fmt: fmtDate },
          { key: "requiresDowntime", label: "Downtime", pill: true },
          { key: "notes", label: "Notes" },
        ], null, { resource: "pm-schedule", idField: "id" }) : '<div class="empty-state"><h4>No PM tasks found</h4></div>';
      } catch (e) {
        document.getElementById("pmTable").innerHTML = '<div class="empty-state"><h4>Unable to load PM schedule</h4><p>' + e.message + '</p></div>';
        toast("Failed: " + e.message, "error");
      }
    };

    let dt;
    document.getElementById("pmSearch").addEventListener("input", () => { clearTimeout(dt); dt = setTimeout(loadPM, 300); });
    document.getElementById("exportPmCsv").addEventListener("click", () => exportCSV(cache.pmSchedule || [], "PM_Schedule"));
    document.getElementById("addPmBtn").addEventListener("click", () => {
      const modal = document.getElementById("pmModal");
      document.getElementById("pmModalContent").innerHTML = `
        <h3>Add PM Task</h3>
        <div class="form-grid">
          <div class="form-group"><label class="form-label">Machine</label><input class="input" id="pmMachine"></div>
          <div class="form-group"><label class="form-label">Frequency</label>
            <select class="select" id="pmFreq"><option>Weekly</option><option>Monthly</option><option>Quarterly</option><option>Semi-Annual</option><option>Annual</option></select></div>
          <div class="form-group full"><label class="form-label">PM Task</label><input class="input" id="pmTask"></div>
          <div class="form-group"><label class="form-label">Next Due Date</label><input class="input" type="date" id="pmDue"></div>
          <div class="form-group"><label class="form-label">Requires Downtime</label>
            <select class="select" id="pmDowntime"><option>No</option><option>Yes</option></select></div>
          <div class="form-group full"><label class="form-label">Notes</label><textarea class="input" id="pmNotes" rows="2"></textarea></div>
        </div>
        <button class="btn primary" id="submitPm" style="margin-top:14px">Add PM Task</button>`;
      modal.classList.add("open");
      document.getElementById("submitPm").addEventListener("click", async () => {
        try {
          await post("/pm-schedule", {
            machine: document.getElementById("pmMachine").value,
            frequency: document.getElementById("pmFreq").value,
            pmTask: document.getElementById("pmTask").value,
            nextDue: document.getElementById("pmDue").value,
            requiresDowntime: document.getElementById("pmDowntime").value,
            notes: document.getElementById("pmNotes").value,
          });
          toast("PM task added", "success");
          modal.classList.remove("open");
          loadPM();
        } catch (e) { toast("Failed: " + e.message, "error"); }
      });
    });
    loadPM();
  }

  // Machine List
  async function renderMachines() {
    renderShell(`
      <div class="page-header">
        <div><h2>${ec("mach-title", "Machine List")}</h2><p>${ec("mach-desc", "Asset inventory and machine status")}</p></div>
        <div class="header-actions">
          ${ttsToggleHtml()}
          <button class="btn" id="exportMachCsv">${icons.download} Export CSV</button>
          <button class="btn primary" id="addMachBtn">+ Add Machine</button>
        </div>
      </div>
      ${currentUser ? `<div class="notice" style="margin-bottom:16px">
        <strong>Your machine today:</strong> ${currentUser.selectedMachine || "Not selected"} &nbsp;
        <button class="btn sm" id="selectMachineBtn">Change</button>
      </div>` : ""}
      <div class="toolbar"><input class="input" id="machSearch" placeholder="Search machines..." style="max-width:360px"></div>
      <div class="card" id="machTable"><div class="skeleton" style="height:400px"></div></div>
      <div class="modal" id="machModal"><button class="modal-close" id="machModalClose">${icons.close}</button><div id="machModalContent"></div></div>
    `);
    document.getElementById("machModalClose").addEventListener("click", () => document.getElementById("machModal").classList.remove("open"));

    document.getElementById("selectMachineBtn")?.addEventListener("click", async () => {
      try {
        const machList = await get("/machines");
        const choice = prompt("Enter machine (e.g. VF4, T14):\n\nAvailable: " + machList.map(m => m.model).join(", "));
        if (choice) {
          await post("/auth/select-machine", { email: currentUser.email, machine: choice });
          currentUser.selectedMachine = choice;
          setSession(currentUser);
          toast("Machine set to " + choice, "success");
          render();
        }
      } catch (e) { toast("Failed: " + e.message, "error"); }
    });

    const loadMach = async () => {
      const search = document.getElementById("machSearch")?.value || "";
      try {
        const rows = await get("/machines" + (search ? "?search=" + encodeURIComponent(search) : ""));
        cache.machines = rows;
        document.getElementById("machTable").innerHTML = rows.length ? renderTable(rows, [
          { key: "manufacturer", label: "Manufacturer" },
          { key: "model", label: "Model" },
          { key: "year", label: "Year" },
          { key: "machineType", label: "Machine Type" },
          { key: "serialNumber", label: "Serial Number" },
          { key: "tier", label: "Tier", pill: true },
          { key: "status", label: "Status", pill: true },
        ], null, { resource: "machines", idField: "id" }) : '<div class="empty-state"><h4>No machines found</h4></div>';
      } catch (e) {
        document.getElementById("machTable").innerHTML = '<div class="empty-state"><h4>Unable to load machines</h4><p>' + e.message + '</p></div>';
        toast("Failed: " + e.message, "error");
      }
    };

    let dt;
    document.getElementById("machSearch").addEventListener("input", () => { clearTimeout(dt); dt = setTimeout(loadMach, 300); });
    document.getElementById("exportMachCsv").addEventListener("click", () => exportCSV(cache.machines || [], "Machine_List"));
    document.getElementById("addMachBtn").addEventListener("click", () => {
      const modal = document.getElementById("machModal");
      document.getElementById("machModalContent").innerHTML = `
        <h3>Add Machine</h3>
        <div class="form-grid">
          <div class="form-group"><label class="form-label">Manufacturer</label><input class="input" id="machMfg"></div>
          <div class="form-group"><label class="form-label">Model</label><input class="input" id="machModel"></div>
          <div class="form-group"><label class="form-label">Year</label><input class="input" id="machYear"></div>
          <div class="form-group"><label class="form-label">Machine Type</label><input class="input" id="machType"></div>
          <div class="form-group"><label class="form-label">Serial Number</label><input class="input" id="machSerial"></div>
          <div class="form-group"><label class="form-label">Tier</label>
            <select class="select" id="machTier"><option>Tier 1</option><option>Tier 2</option><option>Tier 3</option></select></div>
          <div class="form-group"><label class="form-label">Status</label>
            <select class="select" id="machStatus"><option>Running</option><option>Down</option><option>Maintenance</option></select></div>
          <div class="form-group full"><label class="form-label">Notes</label><textarea class="input" id="machNotes" rows="2"></textarea></div>
        </div>
        <button class="btn primary" id="submitMach" style="margin-top:14px">Add Machine</button>`;
      modal.classList.add("open");
      document.getElementById("submitMach").addEventListener("click", async () => {
        try {
          await post("/machines", {
            manufacturer: document.getElementById("machMfg").value,
            model: document.getElementById("machModel").value,
            year: document.getElementById("machYear").value,
            machineType: document.getElementById("machType").value,
            serialNumber: document.getElementById("machSerial").value,
            tier: document.getElementById("machTier").value,
            status: document.getElementById("machStatus").value,
            notes: document.getElementById("machNotes").value,
          });
          toast("Machine added", "success");
          modal.classList.remove("open");
          loadMach();
        } catch (e) { toast("Failed: " + e.message, "error"); }
      });
    });
    loadMach();
  }

  // Escalations
  async function renderEscalations() {
    renderShell(`
      <div class="page-header"><div><h2>${ec("esc-title", "Escalation Queue")}</h2><p>${ec("esc-desc", "Management response queue for escalated items")}</p></div>
        <div class="header-actions">${ttsToggleHtml()}</div></div>
      <div class="tabs" id="escTabs">
        <button class="tab-btn active" data-status="Open">Open</button>
        <button class="tab-btn" data-status="Acknowledged">Acknowledged</button>
        <button class="tab-btn" data-status="Resolved">Resolved</button>
        <button class="tab-btn" data-status="">All</button>
      </div>
      <div id="escList"><div class="skeleton" style="height:300px"></div></div>
    `);

    let escStatus = "Open";
    document.querySelectorAll("#escTabs .tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#escTabs .tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        escStatus = btn.dataset.status;
        loadEsc();
      });
    });

    const loadEsc = async () => {
      try {
        const rows = await get("/escalations" + (escStatus ? "?status=" + escStatus : ""));
        document.getElementById("escList").innerHTML = rows.length ? rows.map((e) => `
          <div class="esc-item ${e.status.toLowerCase()}">
            <div class="esc-body">
              <div class="esc-title">${e.woId} ${pillHtml(e.priority)} ${e.dueDate ? `<span class="esc-due ${isPastDue(e.dueDate) ? "due-past" : isDueSoon(e.dueDate) ? "due-soon" : ""}">Due: ${fmtDate(e.dueDate)}</span>` : ""}</div>
              <div class="esc-reason">${e.reason}</div>
              <div class="esc-meta">
                Created ${relTime(e.createdAt)}
                ${e.respondedBy ? ` | Responded by ${e.respondedBy} ${relTime(e.respondedAt)}` : ""}
                ${e.responseNote ? ` | "${e.responseNote}"` : ""}
              </div>
            </div>
            <div class="esc-actions">
              ${e.status === "Open" ? `
                <button class="btn sm success esc-ack" data-id="${e.id}">Acknowledge</button>
                <button class="btn sm primary esc-resolve" data-id="${e.id}">Resolve</button>
              ` : ""}
              ${e.status === "Acknowledged" ? `<button class="btn sm primary esc-resolve" data-id="${e.id}">Resolve</button>` : ""}
            </div>
          </div>
        `).join("") : '<div class="empty-state"><h4>No escalations</h4></div>';

        document.querySelectorAll(".esc-ack").forEach((btn) => {
          btn.addEventListener("click", async () => {
            try {
              await put("/escalations/" + btn.dataset.id, { status: "Acknowledged", respondedBy: currentUser?.displayName || "Management", responseNote: "Acknowledged" });
              toast("Acknowledged", "success");
              loadEsc();
            } catch (e) { toast("Failed: " + e.message, "error"); }
          });
        });
        document.querySelectorAll(".esc-resolve").forEach((btn) => {
          btn.addEventListener("click", async () => {
            const note = prompt("Resolution note:");
            try {
              await put("/escalations/" + btn.dataset.id, { status: "Resolved", respondedBy: currentUser?.displayName || "Management", responseNote: note || "Resolved" });
              toast("Resolved", "success");
              loadEsc();
            } catch (e) { toast("Failed: " + e.message, "error"); }
          });
        });
      } catch (e) {
        document.getElementById("escList").innerHTML = '<div class="empty-state"><h4>Unable to load escalations</h4><p>' + e.message + '</p></div>';
        toast("Failed: " + e.message, "error");
      }
    };
    loadEsc();
  }

  // Reports (Manager Escalation Report with due dates and reply buttons)
  async function renderReports() {
    renderShell(`
      <div class="page-header"><div><h2>${ec("report-title", "Reports")}</h2><p>${ec("report-desc", "Escalation reports, export tools, and production summaries")}</p></div>
        <div class="header-actions">${ttsToggleHtml()}</div></div>
      <div class="tabs" id="reportTabs">
        <button class="tab-btn active" data-tab="esc">Manager Escalation Report</button>
        <button class="tab-btn" data-tab="summary">Summary Report</button>
      </div>
      <div id="reportContent"><div class="skeleton" style="height:300px"></div></div>
    `);

    let reportTab = "esc";
    document.querySelectorAll("#reportTabs .tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#reportTabs .tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        reportTab = btn.dataset.tab;
        loadReport();
      });
    });

    const loadReport = async () => {
      try {
        if (reportTab === "esc") {
          const [wos, escs] = await Promise.all([get("/work-orders"), get("/escalations")]);
          const esc = wos.filter((r) =>
            /high|critical/i.test(r.priority || "") || r.productionImpact === "Yes" || /waiting|defer|hold/i.test(r.status || "")
          ).filter((r) => !/done|complete|closed/i.test(r.status || ""));

          const escMap = {};
          escs.forEach(e => { escMap[e.woId] = e; });

          document.getElementById("reportContent").innerHTML = `
            <div class="card">
              <h3>Manager Escalation Report</h3>
              <p style="color:var(--text2);font-size:13px;margin-bottom:14px">Items requiring management response. Reply directly from this report.</p>
              ${esc.length ? esc.map((r) => {
                const escRecord = escMap[r.woId];
                const replied = escRecord?.status === "Resolved" || escRecord?.status === "Acknowledged";
                return `<div class="report-item ${isPastDue(r.dueDate || escRecord?.dueDate) ? "past-due" : ""}">
                  <div class="report-item-header">
                    <strong>${r.woId}</strong> ${pillHtml(r.priority)} ${pillHtml(r.status)}
                    ${r.dueDate ? `<span class="esc-due ${isPastDue(r.dueDate) ? "due-past" : isDueSoon(r.dueDate) ? "due-soon" : ""}">Due: ${fmtDate(r.dueDate)}</span>` : ""}
                  </div>
                  <div style="font-size:12px;color:var(--text2);margin:4px 0">${r.machineArea} | ${r.taskScope} | Impact: ${r.productionImpact}</div>
                  <div class="report-item-footer">
                    ${replied ? '<span class="replied-check">&#10004;</span>' : `<button class="btn sm primary reply-btn" data-woid="${r.woId}" data-escid="${escRecord?.id || ""}">Reply Now</button>`}
                  </div>
                </div>`;
              }).join("") : '<div class="empty-state"><h4>No active escalations</h4></div>'}
              <div style="margin-top:14px;display:flex;gap:8px">
                <button class="btn" id="dlWoCsv">${icons.download} Download CSV</button>
              </div>
            </div>`;

          document.querySelectorAll(".reply-btn").forEach(btn => {
            btn.addEventListener("click", async () => {
              const woId = btn.dataset.woid;
              const escId = btn.dataset.escid;
              const note = prompt(`Reply to ${woId}:`);
              if (!note) return;
              try {
                await post("/messages", {
                  fromEmail: currentUser?.email || "management@hexagonmachine.com",
                  fromName: "Jay D.",
                  toEmail: "jay.graceffo@icloud.com",
                  subject: `Reply to escalation: ${woId}`,
                  body: note,
                  relatedWoId: woId,
                  messageType: "escalation_reply",
                });
                if (escId) {
                  await put("/escalations/" + escId, {
                    status: "Acknowledged",
                    respondedBy: currentUser?.displayName || "Jay D.",
                    responseNote: note,
                  });
                }
                toast("Reply sent for " + woId, "success");
                btn.parentNode.innerHTML = '<span class="replied-check">&#10004;</span>';
              } catch (e) { toast("Failed: " + e.message, "error"); }
            });
          });
          document.getElementById("dlWoCsv")?.addEventListener("click", () => exportCSV(wos, "Orders_Submitted"));
        } else {
          const m = await get("/metrics");
          document.getElementById("reportContent").innerHTML = `
            <div class="card">
              <h3>Production Summary</h3>
              <div class="card-grid cols-3" style="margin-bottom:16px">
                <div class="kpi-card blue"><div class="kpi-val">${m.total}</div><div class="kpi-label">Total Orders</div></div>
                <div class="kpi-card green"><div class="kpi-val">${m.rate}%</div><div class="kpi-label">Completion Rate</div></div>
                <div class="kpi-card red"><div class="kpi-val">${m.high}</div><div class="kpi-label">High/Critical</div></div>
              </div>
              <div class="card-grid cols-2">
                <div><h4 style="margin-bottom:8px">By Category</h4>${buildHorizBarChart(Object.entries(m.byCat || {}).sort((a,b)=>b[1]-a[1]))}</div>
                <div><h4 style="margin-bottom:8px">By Status</h4>${buildHorizBarChart(Object.entries(m.byStatus || {}).sort((a,b)=>b[1]-a[1]))}</div>
              </div>
              <button class="btn" id="copySummary" style="margin-top:14px">${icons.download} Copy to Clipboard</button>
            </div>`;
          document.getElementById("copySummary")?.addEventListener("click", () => {
            const text = `HMM Maintenance Ops - Summary\nTotal: ${m.total}\nOpen: ${m.open}\nComplete: ${m.complete}\nRate: ${m.rate}%\nHigh/Critical: ${m.high}\nImpact: ${m.impact}`;
            navigator.clipboard.writeText(text).then(() => toast("Copied", "success"));
          });
        }
      } catch (e) {
        document.getElementById("reportContent").innerHTML = '<div class="empty-state"><h4>Unable to load report</h4><p>' + e.message + '</p></div>';
        toast("Failed: " + e.message, "error");
      }
    };
    loadReport();
  }

  // Inbox
  async function renderInbox() {
    renderShell(`
      <div class="page-header"><div><h2>${ec("inbox-title", "Inbox")}</h2><p>${ec("inbox-desc", "Messages and communications")}</p></div></div>
      <div class="tabs" id="inboxTabs">
        <button class="tab-btn active" data-folder="inbox">Inbox</button>
        <button class="tab-btn" data-folder="sent">Sent</button>
      </div>
      <div id="inboxContent"><div class="skeleton" style="height:300px"></div></div>
    `);

    let folder = "inbox";
    document.querySelectorAll("#inboxTabs .tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#inboxTabs .tab-btn").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        folder = btn.dataset.folder;
        loadInbox();
      });
    });

    const loadInbox = async () => {
      try {
        const msgs = await get(`/messages?email=${encodeURIComponent(currentUser.email)}&folder=${folder}`);
        document.getElementById("inboxContent").innerHTML = msgs.length ? msgs.map(m => `
          <div class="msg-item ${m.isRead ? "" : "unread"}" data-mid="${m.id}">
            <div class="msg-header">
              <strong>${folder === "inbox" ? m.fromName : "To: " + m.toEmail}</strong>
              <span class="msg-time">${relTime(m.createdAt)}</span>
            </div>
            <div class="msg-subject">${m.subject || "No subject"}</div>
            <div class="msg-body">${(m.body || "").slice(0, 120)}</div>
            ${m.relatedWoId ? `<span class="pill planned" style="margin-top:4px">${m.relatedWoId}</span>` : ""}
            ${m.replied ? '<span class="replied-check" style="margin-left:8px">&#10004;</span>' : ""}
          </div>
        `).join("") : '<div class="empty-state"><h4>No messages</h4></div>';

        document.querySelectorAll(".msg-item").forEach(el => {
          el.addEventListener("click", async () => {
            const mid = el.dataset.mid;
            await put("/messages/" + mid, { isRead: true });
            el.classList.remove("unread");
          });
        });
      } catch (e) {
        document.getElementById("inboxContent").innerHTML = '<div class="empty-state"><h4>Unable to load messages</h4><p>' + e.message + '</p></div>';
        toast("Failed: " + e.message, "error");
      }
    };
    loadInbox();
  }

  // Admin Inbox
  async function renderAdminInbox() {
    if (!isAdmin()) { view = "dashboard"; render(); return; }
    renderShell(`
      <div class="page-header"><div><h2>${ec("adminbox-title", "Admin Inbox")}</h2><p>${ec("adminbox-desc", "All system messages, updates, and requests")}</p></div>
        <div class="header-actions"><button class="btn" id="markAllAdminRead">Mark All Read</button></div></div>
      <div class="tabs" id="adminTabs">
        <button class="tab-btn active" data-type="">All</button>
        <button class="tab-btn" data-type="work_order">Work Orders</button>
        <button class="tab-btn" data-type="escalation">Escalations</button>
        <button class="tab-btn" data-type="site_request">Site Requests</button>
        <button class="tab-btn" data-type="chat">Chat</button>
      </div>
      <div id="adminInboxContent"><div class="skeleton" style="height:400px"></div></div>
    `);

    let msgType = "";
    document.querySelectorAll("#adminTabs .tab-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.querySelectorAll("#adminTabs .tab-btn").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
        msgType = btn.dataset.type;
        loadAdminInbox();
      });
    });

    document.getElementById("markAllAdminRead")?.addEventListener("click", async () => {
      await post("/messages/mark-all-read", { email: currentUser.email });
      toast("All marked read", "success");
      loadAdminInbox();
    });

    const loadAdminInbox = async () => {
      try {
        let url = `/messages?email=${encodeURIComponent(currentUser.email)}&folder=inbox`;
        if (msgType) url += `&type=${msgType}`;
        const msgs = await get(url);

        document.getElementById("adminInboxContent").innerHTML = msgs.length ? msgs.map(m => `
          <div class="msg-item ${m.isRead ? "" : "unread"}" data-mid="${m.id}">
            <div class="msg-header">
              <strong>${m.fromName}</strong>
              <span class="pill ${m.messageType}">${m.messageType}</span>
              <span class="msg-time">${relTime(m.createdAt)}</span>
            </div>
            <div class="msg-subject">${m.subject || "No subject"}</div>
            <div class="msg-body">${(m.body || "").replace(/\n/g, "<br>")}</div>
            ${m.relatedWoId ? `<span class="pill planned" style="margin-top:4px">${m.relatedWoId}</span>` : ""}
          </div>
        `).join("") : '<div class="empty-state"><h4>No messages</h4></div>';

        document.querySelectorAll(".msg-item").forEach(el => {
          el.addEventListener("click", async () => {
            await put("/messages/" + el.dataset.mid, { isRead: true });
            el.classList.remove("unread");
          });
        });
      } catch (e) {
        document.getElementById("adminInboxContent").innerHTML = '<div class="empty-state"><h4>Unable to load messages</h4><p>' + e.message + '</p></div>';
        toast("Failed: " + e.message, "error");
      }
    };
    loadAdminInbox();
  }

  // Quick Chat
  async function renderQuickChat() {
    renderShell(`
      <div class="page-header"><div><h2>${ec("chat-title", "Quick Chat")}</h2><p>${ec("chat-desc", "Send messages to team members")}</p></div></div>
      <div class="card" style="max-width:700px">
        <div class="form-grid">
          <div class="form-group"><label class="form-label">To</label>
            <select class="select" id="chatTo"><option value="jay.graceffo@icloud.com">Admin (Jay)</option></select></div>
          <div class="form-group"><label class="form-label">Subject</label>
            <input class="input" id="chatSubject" placeholder="Quick message"></div>
          <div class="form-group full"><label class="form-label">Message</label>
            <textarea class="input" id="chatBody" rows="4" placeholder="Type your message..."></textarea></div>
        </div>
        <button class="btn primary" id="sendChat" style="margin-top:12px">Send Message</button>
      </div>
      <div class="card" style="max-width:700px;margin-top:16px">
        <h3>Recent Messages</h3>
        <div id="chatHistory"><div class="skeleton" style="height:200px"></div></div>
      </div>
    `);

    // Load users into the To dropdown
    try {
      const users = await get("/auth/users");
      const select = document.getElementById("chatTo");
      users.forEach(u => {
        if (u.email !== currentUser.email) {
          const opt = document.createElement("option");
          opt.value = u.email;
          opt.textContent = u.displayName + " (" + u.role + ")";
          select.appendChild(opt);
        }
      });
    } catch {}

    document.getElementById("sendChat").addEventListener("click", async () => {
      const to = document.getElementById("chatTo").value;
      const subject = document.getElementById("chatSubject").value;
      const body = document.getElementById("chatBody").value;
      if (!body) { toast("Message is required", "error"); return; }
      try {
        await post("/messages", {
          fromEmail: currentUser.email,
          fromName: currentUser.displayName,
          toEmail: to,
          subject: subject || "Quick Chat",
          body,
          messageType: "chat",
        });
        toast("Message sent!", "success");
        document.getElementById("chatBody").value = "";
        document.getElementById("chatSubject").value = "";
        loadChatHistory();
      } catch (e) { toast("Failed: " + e.message, "error"); }
    });

    const loadChatHistory = async () => {
      try {
        const msgs = await get(`/messages?email=${encodeURIComponent(currentUser.email)}&folder=sent`);
        const recent = msgs.filter(m => m.messageType === "chat").slice(0, 10);
        document.getElementById("chatHistory").innerHTML = recent.length ? recent.map(m => `
          <div class="msg-item">
            <div class="msg-header"><strong>To: ${m.toEmail}</strong><span class="msg-time">${relTime(m.createdAt)}</span></div>
            <div class="msg-body">${m.body}</div>
          </div>
        `).join("") : '<div class="empty-state"><p>No sent messages yet</p></div>';
      } catch {
        document.getElementById("chatHistory").innerHTML = '<div class="empty-state"><p>Unable to load chat history</p></div>';
      }
    };
    loadChatHistory();
  }

  // Shift Log
  async function renderShiftLog() {
    renderShell(`
      <div class="page-header">
        <div><h2>${ec("shift-title", "Daily Shift Log")}</h2><p>${ec("shift-desc", "Record daily shift activities")}</p></div>
        <div class="header-actions">
          <button class="btn" id="exportShiftCsv">${icons.download} Export CSV</button>
          <button class="btn primary" id="addShiftBtn">+ New Entry</button>
        </div>
      </div>
      <div class="toolbar">
        <input class="input" type="date" id="shiftDateFilter" style="max-width:200px" value="${new Date().toISOString().slice(0, 10)}">
        <button class="btn" id="shiftClearDate">Show All</button>
      </div>
      <div class="card" id="shiftTable"><div class="skeleton" style="height:300px"></div></div>
      <div class="modal" id="shiftModal"><button class="modal-close" id="shiftModalClose">${icons.close}</button><div id="shiftModalContent"></div></div>
    `);

    document.getElementById("shiftModalClose").addEventListener("click", () => document.getElementById("shiftModal").classList.remove("open"));

    const loadShifts = async (dateVal) => {
      try {
        const rows = await get("/shift-logs" + (dateVal ? "?date=" + dateVal : ""));
        cache.shiftLogs = rows;
        document.getElementById("shiftTable").innerHTML = rows.length ? renderTable(rows, [
          { key: "logDate", label: "Date", fmt: fmtDate },
          { key: "shift", label: "Shift" },
          { key: "employeeName", label: "Employee" },
          { key: "machine", label: "Machine" },
          { key: "startTime", label: "Start" },
          { key: "endTime", label: "End" },
          { key: "notes", label: "Notes" },
          { key: "status", label: "Status", pill: true },
        ], null, { resource: "shift-logs", idField: "id" }) : '<div class="empty-state"><h4>No shift logs for this date</h4></div>';
      } catch (e) {
        document.getElementById("shiftTable").innerHTML = '<div class="empty-state"><h4>Unable to load shift logs</h4><p>' + e.message + '</p></div>';
        toast("Failed: " + e.message, "error");
      }
    };

    document.getElementById("shiftDateFilter").addEventListener("change", (e) => loadShifts(e.target.value));
    document.getElementById("shiftClearDate").addEventListener("click", () => { document.getElementById("shiftDateFilter").value = ""; loadShifts(""); });
    document.getElementById("exportShiftCsv").addEventListener("click", () => exportCSV(cache.shiftLogs || [], "Shift_Logs"));
    document.getElementById("addShiftBtn").addEventListener("click", () => {
      const modal = document.getElementById("shiftModal");
      document.getElementById("shiftModalContent").innerHTML = `
        <h3>New Shift Log Entry</h3>
        <div class="form-grid">
          <div class="form-group"><label class="form-label">Date</label><input class="input" type="date" id="slDate" value="${new Date().toISOString().slice(0, 10)}"></div>
          <div class="form-group"><label class="form-label">Shift</label>
            <select class="select" id="slShift"><option>Day</option><option>Night</option><option>Weekend</option></select></div>
          <div class="form-group"><label class="form-label">Employee Name</label><input class="input" id="slName" value="${currentUser?.displayName || ""}"></div>
          <div class="form-group"><label class="form-label">Machine</label><input class="input" id="slMachine" value="${currentUser?.selectedMachine || ""}"></div>
          <div class="form-group"><label class="form-label">Start Time</label><input class="input" id="slStart" value="06:00 AM"></div>
          <div class="form-group"><label class="form-label">End Time</label><input class="input" id="slEnd" value="02:30 PM"></div>
          <div class="form-group full"><label class="form-label">Notes</label><textarea class="input" id="slNotes" rows="3" placeholder="Shift notes..."></textarea></div>
        </div>
        <button class="btn primary" id="submitShift" style="margin-top:14px">Submit</button>`;
      modal.classList.add("open");
      document.getElementById("submitShift").addEventListener("click", async () => {
        try {
          await post("/shift-logs", {
            logDate: document.getElementById("slDate").value,
            shift: document.getElementById("slShift").value,
            employeeName: document.getElementById("slName").value,
            employeeEmail: currentUser?.email,
            machine: document.getElementById("slMachine").value,
            startTime: document.getElementById("slStart").value,
            endTime: document.getElementById("slEnd").value,
            notes: document.getElementById("slNotes").value,
          });
          toast("Shift log added", "success");
          modal.classList.remove("open");
          loadShifts(document.getElementById("shiftDateFilter").value);
        } catch (e) { toast("Failed: " + e.message, "error"); }
      });
    });
    loadShifts(document.getElementById("shiftDateFilter")?.value || new Date().toISOString().slice(0, 10));
  }

  // Settings (admin only)
  // ── Integrations Page (Admin) ──
  function renderIntegrations() {
    if (!isAdmin()) { view = "dashboard"; render(); return; }
    renderShell(`
      <div class="page-header"><div><h2>${ec("integrations-title", "Integrations")}</h2><p>${ec("integrations-desc", "Connect HMM Maintenance Ops with Microsoft productivity tools and external services")}</p></div></div>

      <div class="card-grid cols-3">
        <div class="card integration-card">
          <div class="integration-icon" style="background:linear-gradient(135deg,#464EB8,#7B83EB)">
            <svg viewBox="0 0 24 24" fill="white" style="width:32px;height:32px"><path d="M11.5 2v7.5H4V2h7.5zm1 0H20v7.5h-7.5V2zM4 10.5h7.5V18H4v-7.5zm8.5 0H20V18h-7.5v-7.5zM4 19h7.5v3H4v-3zm8.5 0H20v3h-7.5v-3z"/></svg>
          </div>
          <h3>Microsoft Teams</h3>
          <p style="color:var(--text2);font-size:13px;margin-bottom:14px">Collaborate with your maintenance team. Send notifications, share work orders, and coordinate in real-time through Teams channels.</p>
          <a href="https://teams.microsoft.com" target="_blank" rel="noopener noreferrer" class="btn primary" style="width:100%;text-align:center">Open Microsoft Teams</a>
          <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
            <h4 style="font-size:12px;color:var(--text3);margin-bottom:6px">Quick Links</h4>
            <a href="https://teams.microsoft.com/_#/conversations" target="_blank" rel="noopener noreferrer" class="integration-link">Chat</a>
            <a href="https://teams.microsoft.com/_#/calendarv2" target="_blank" rel="noopener noreferrer" class="integration-link">Calendar</a>
            <a href="https://teams.microsoft.com/_#/files" target="_blank" rel="noopener noreferrer" class="integration-link">Files</a>
          </div>
        </div>

        <div class="card integration-card">
          <div class="integration-icon" style="background:linear-gradient(135deg,#008272,#00B294)">
            <svg viewBox="0 0 24 24" fill="white" style="width:32px;height:32px"><path d="M4 4h16v16H4V4zm2 2v12h12V6H6zm2 2h8v2H8V8zm0 4h8v2H8v-2zm0 4h5v2H8v-2z"/></svg>
          </div>
          <h3>Microsoft Forms</h3>
          <p style="color:var(--text2);font-size:13px;margin-bottom:14px">Create surveys, quizzes, and forms for maintenance feedback, safety checklists, and equipment inspection reports.</p>
          <a href="https://forms.office.com" target="_blank" rel="noopener noreferrer" class="btn primary" style="width:100%;text-align:center">Open Microsoft Forms</a>
          <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
            <h4 style="font-size:12px;color:var(--text3);margin-bottom:6px">Quick Links</h4>
            <a href="https://forms.office.com/Pages/DesignPageV2.aspx" target="_blank" rel="noopener noreferrer" class="integration-link">New Form</a>
            <a href="https://forms.office.com/Pages/ResponsePage.aspx" target="_blank" rel="noopener noreferrer" class="integration-link">Responses</a>
          </div>
        </div>

        <div class="card integration-card">
          <div class="integration-icon" style="background:linear-gradient(135deg,#0066FF,#4A90D9)">
            <svg viewBox="0 0 24 24" fill="white" style="width:32px;height:32px"><path d="M12 2L3 7v10l9 5 9-5V7l-9-5zm0 2.18L18.36 7.5 12 10.82 5.64 7.5 12 4.18zM5 8.82l6 3.32v6.36l-6-3.32V8.82zm14 0v6.36l-6 3.32v-6.36l6-3.32z"/></svg>
          </div>
          <h3>Power Automate</h3>
          <p style="color:var(--text2);font-size:13px;margin-bottom:14px">Automate maintenance workflows. Trigger flows from work orders, send alerts on escalations, and connect to hundreds of services.</p>
          <a href="https://make.powerautomate.com" target="_blank" rel="noopener noreferrer" class="btn primary" style="width:100%;text-align:center">Open Power Automate</a>
          <div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
            <h4 style="font-size:12px;color:var(--text3);margin-bottom:6px">Quick Links</h4>
            <a href="https://make.powerautomate.com/flows" target="_blank" rel="noopener noreferrer" class="integration-link">My Flows</a>
            <a href="https://make.powerautomate.com/templates" target="_blank" rel="noopener noreferrer" class="integration-link">Templates</a>
            <a href="https://make.powerautomate.com/connectors" target="_blank" rel="noopener noreferrer" class="integration-link">Connectors</a>
          </div>
        </div>
      </div>

      <div class="card" style="margin-top:20px">
        <h3>Windows App Compatibility</h3>
        <p style="color:var(--text2);font-size:13px;margin-bottom:14px">HMM Maintenance Ops is designed to work alongside Microsoft 365 apps. Install it as a standalone app on Windows for the best experience, then pin it to your taskbar alongside Teams and other tools.</p>
        <div class="card-grid cols-2" style="margin-top:12px">
          <div style="padding:12px;background:var(--surface2);border-radius:8px">
            <h4 style="font-size:13px;margin-bottom:8px">Webhook Integration</h4>
            <p style="color:var(--text3);font-size:12px">Use Power Automate webhooks to trigger actions in HMM Ops from Teams messages or Forms submissions. Example payloads are available in <code>power_automate_payloads.json</code>.</p>
          </div>
          <div style="padding:12px;background:var(--surface2);border-radius:8px">
            <h4 style="font-size:13px;margin-bottom:8px">Share to Teams</h4>
            <p style="color:var(--text3);font-size:12px">Copy work order links and share them directly into Teams channels for real-time collaboration and status updates.</p>
          </div>
        </div>
      </div>
    `);
    initEditModeToggle();
  }

  async function renderSettings() {
    if (!isAdmin()) { view = "dashboard"; render(); return; }
    renderShell(`
      <div class="page-header"><div><h2>${ec("settings-title", "Settings")}</h2><p>${ec("settings-desc", "System configuration, data management, and AI administration")}</p></div></div>

      <div class="card admin-ai-console" style="margin-bottom:20px">
        <div class="admin-ai-header">
          <h3><svg viewBox="0 0 24 24" fill="none" stroke="var(--accent)" stroke-width="2" style="width:20px;height:20px;vertical-align:middle;margin-right:6px"><path d="M12 2a2 2 0 0 1 2 2c0 .74-.4 1.39-1 1.73V7h1a7 7 0 0 1 7 7h1a1 1 0 0 1 1 1v3a1 1 0 0 1-1 1h-1.07A7 7 0 0 1 14 23h-4a7 7 0 0 1-6.93-4H2a1 1 0 0 1-1-1v-3a1 1 0 0 1 1-1h1a7 7 0 0 1 7-7h1V5.73c-.6-.34-1-.99-1-1.73a2 2 0 0 1 2-2z"/><circle cx="9" cy="15" r="1.5" fill="var(--accent)"/><circle cx="15" cy="15" r="1.5" fill="var(--accent)"/></svg> Admin AI Agent</h3>
          <div class="admin-ai-caps">
            <span class="ai-cap-pill">Full CRUD</span>
            <span class="ai-cap-pill">Analytics</span>
            <span class="ai-cap-pill">Global Search</span>
            <span class="ai-cap-pill">Bulk Ops</span>
            <span class="ai-cap-pill">User Mgmt</span>
            <span class="ai-cap-pill">Messaging</span>
            <span class="ai-cap-pill">Scheduling</span>
            <span class="ai-cap-pill">Content Edit</span>
            <span class="ai-cap-pill">Versioning</span>
            <span class="ai-cap-pill" style="background:var(--green);color:var(--bg)">Web Search</span>
            <span class="ai-cap-pill" style="background:var(--green);color:var(--bg)">Web Fetch</span>
            <span class="ai-cap-pill" style="background:var(--cyan);color:var(--bg)">SQL Queries</span>
            <span class="ai-cap-pill" style="background:var(--cyan);color:var(--bg)">DB Schema</span>
            <span class="ai-cap-pill" style="background:var(--cyan);color:var(--bg)">Export</span>
            <span class="ai-cap-pill" style="background:var(--cyan);color:var(--bg)">Diagnostics</span>
          </div>
        </div>
        <div class="admin-ai-status" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin-bottom:8px">
          <span class="ai-cap-pill" style="background:var(--accent);color:var(--bg)" title="The Admin AI Agent holds the full Claude Agent permission set. It is locked on and cannot be revoked.">🔒 Permissions: Permanent · Cannot be revoked</span>
          <span class="ai-cap-pill" id="aiCreditBalance" style="background:var(--green);color:var(--bg)" title="Each inquiry costs a flat 1 credit, start to finish — metered per inquiry, not per token.">Credits: …</span>
        </div>
        <p style="color:var(--text2);font-size:13px;margin-bottom:8px">Autonomous AI agent with full system authority and internet access. Create, read, update, and delete any data. Search the web for maintenance resources, equipment docs, and best practices. Run SQL queries, export data, inspect the database schema, and execute system diagnostics. All changes are executed directly and versioned for rollback.</p>
        <div class="admin-ai-suggestions" style="margin-bottom:8px">
          <button class="btn sm ai-suggest-btn" data-prompt="Give me a full system summary — counts, alerts, and anything that needs attention">System Summary</button>
          <button class="btn sm ai-suggest-btn" data-prompt="Find all overdue items — work orders, PM entries, and escalations past their due date">Overdue Items</button>
          <button class="btn sm ai-suggest-btn" data-prompt="Run analytics on completion trends and show me KPI metrics">KPI Analytics</button>
          <button class="btn sm ai-suggest-btn" data-prompt="Show me all open escalations that need a response">Open Escalations</button>
          <button class="btn sm ai-suggest-btn" data-prompt="Find and show me any duplicate work orders">Find Duplicates</button>
        </div>
        <div class="admin-ai-suggestions" style="margin-bottom:8px">
          <button class="btn sm ai-suggest-btn" data-prompt="List all registered users and their roles">User List</button>
          <button class="btn sm ai-suggest-btn" data-prompt="Show me all activity from the last 24 hours">Activity Log</button>
          <button class="btn sm ai-suggest-btn" data-prompt="Run a downtime analysis — show total downtime and top causes">Downtime Analysis</button>
          <button class="btn sm ai-suggest-btn" data-prompt="Run PM compliance analytics — show overdue and compliance rate">PM Compliance</button>
          <button class="btn sm ai-suggest-btn" data-prompt="Show me employee workload distribution across all work orders">Workload Report</button>
        </div>
        <div class="admin-ai-suggestions" style="margin-bottom:12px">
          <button class="btn sm ai-suggest-btn" style="border-color:var(--green);color:var(--green)" data-prompt="Search the web for best practices on preventive maintenance scheduling for CNC machines">Web: PM Best Practices</button>
          <button class="btn sm ai-suggest-btn" style="border-color:var(--green);color:var(--green)" data-prompt="Search the web for the latest OSHA safety standards for machine maintenance in manufacturing">Web: Safety Standards</button>
          <button class="btn sm ai-suggest-btn" style="border-color:var(--cyan);color:var(--cyan)" data-prompt="Show me the complete database schema — all tables, columns, and types">DB Schema</button>
          <button class="btn sm ai-suggest-btn" style="border-color:var(--cyan);color:var(--cyan)" data-prompt="Run system diagnostics — table sizes, record counts, and health check">Diagnostics</button>
          <button class="btn sm ai-suggest-btn" style="border-color:var(--cyan);color:var(--cyan)" data-prompt="Export all data from every table as a JSON backup">Export Data</button>
        </div>
        <div id="adminAiMessages" class="admin-ai-messages"></div>
        <div style="display:flex;gap:8px">
          <input class="input" id="adminAiInput" placeholder="Tell the AI what to do... (e.g., 'Change the dashboard title to Operations Hub')" style="flex:1" autocomplete="off">
          <button class="btn primary" id="adminAiSend">Send</button>
        </div>
      </div>

      <div class="card-grid cols-2">
        <div class="card">
          <h3>Data Management</h3>
          <p style="color:var(--text2);font-size:13px;margin-bottom:14px">Export, import, and manage data. Upload an Excel workbook, JSON, or CSV file to replace the seed production data that feeds every page.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn primary" id="seedBtn">Seed Production Data</button>
            <button class="btn" id="uploadDataBtn">${icons.upload} Upload Excel / Data File</button>
            <button class="btn" id="exportAllBtn">${icons.download} Export All (JSON)</button>
            <button class="btn" id="exportApiBtn">${icons.download} Export via API</button>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:10px">
            <label for="uploadCsvTarget" style="font-size:12px;color:var(--text2)">CSV target table</label>
            <select class="select" id="uploadCsvTarget" style="max-width:200px">
              <option value="workOrders">Work Orders</option>
              <option value="pmSchedule">PM Schedule</option>
              <option value="machines">Machine List</option>
              <option value="dailyScheduler">Daily Scheduler</option>
            </select>
            <span style="font-size:11px;color:var(--text3)">JSON files auto-detect tables; CSV files use the selected table.</span>
          </div>
          <input type="file" id="uploadDataInput" accept=".xlsx,.xls,.json,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,application/json,text/csv" style="display:none">
          <div id="seedStatus" style="margin-top:12px"></div>
        </div>
        <div class="card">
          <h3>Duplicate Scanner</h3>
          <p style="color:var(--text2);font-size:13px;margin-bottom:14px">Scan for duplicate entries across resources and remove them.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn" id="scanDupesWO">Scan Work Orders</button>
            <button class="btn" id="scanDupesMach">Scan Machines</button>
            <button class="btn" id="scanDupesPM">Scan PM Schedule</button>
          </div>
          <div id="dupeResults" style="margin-top:12px"></div>
        </div>
        <div class="card">
          <h3>Version History</h3>
          <p style="color:var(--text2);font-size:13px;margin-bottom:14px">View and revert content changes. All edits by admin and AI are automatically versioned.</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px">
            <button class="btn" id="loadVersionsBtn">View Recent Changes</button>
            <button class="btn" id="revertHourBtn">Revert to 1 Hour Ago</button>
            <button class="btn" id="revertTodayBtn">Revert to Start of Day</button>
          </div>
          <div id="versionResults" style="max-height:300px;overflow-y:auto"></div>
        </div>
        <div class="card">
          <h3>Install as App</h3>
          <p style="color:var(--text2);font-size:13px;margin-bottom:14px">Install HMM Maintenance Ops as a native app on any device for quick access and offline support.</p>
          <button class="btn primary" id="installAppBtn" style="width:100%;margin-bottom:12px">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" style="width:16px;height:16px;vertical-align:middle;margin-right:6px"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="M7 10l5 5 5-5M12 15V3"/></svg>
            Install App
          </button>
          <div style="font-size:12px;color:var(--text3);line-height:1.7" id="installInstructions">
            <p><strong>Windows / Mac:</strong> Click "Install App" above or use the browser install option (address bar icon).</p>
            <p><strong>iPhone / iPad:</strong> Open in Safari, tap Share, then "Add to Home Screen".</p>
            <p><strong>Android:</strong> Open in Chrome, tap the menu, then "Install app" or "Add to Home Screen".</p>
            <p style="margin-top:8px;color:var(--cyan)">Once installed, the app works offline and can be pinned to your taskbar or home screen.</p>
          </div>
        </div>
        <div class="card">
          <h3>User Management</h3>
          <div id="userList"><div class="skeleton" style="height:100px"></div></div>
        </div>
        <div class="card">
          <h3>Quick Actions</h3>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn" id="clearNotifBtn">Clear All Notifications</button>
            <button class="btn" id="seedAdminBtn">Reset Admin Account</button>
          </div>
          <div style="margin-top:16px">
            <h4 style="font-size:13px;color:var(--text2);margin-bottom:8px">Admin Owner</h4>
            <div style="display:flex;align-items:center;gap:8px">
              <span class="pill admin">admin</span>
              <span style="font-size:13px">jay.graceffo@icloud.com</span>
              <span style="font-size:11px;color:var(--green)">&#x1f512; Protected</span>
            </div>
          </div>
        </div>
        <div class="card">
          <h3>About</h3>
          <p style="color:var(--text2);font-size:13px;line-height:1.7">
            <strong>HMM Maintenance Ops v2.0</strong><br>
            Production CMMS — portable, self-contained, data-independent.<br>
            Full data export/import for platform portability.<br>
            Installable as PWA on any device with offline support.<br>
            Admin AI Agent with internet access (Claude/Anthropic).<br>
            Developer tools: SQL queries, DB schema, diagnostics.<br>
            Full CRUD, analytics, global search, bulk ops.<br>
            Content versioning with hourly rollback support.<br>
            Admin: jay.graceffo@icloud.com
          </p>
        </div>
      </div>
    `);

    document.getElementById("seedBtn").addEventListener("click", seedData);
    document.getElementById("uploadDataBtn")?.addEventListener("click", () => {
      document.getElementById("uploadDataInput")?.click();
    });
    document.getElementById("uploadDataInput")?.addEventListener("change", uploadSeedFile);
    document.getElementById("exportAllBtn").addEventListener("click", exportAll);
    document.getElementById("exportApiBtn")?.addEventListener("click", async () => {
      try {
        const data = await get("/export");
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `hmm-maintenance-export-${new Date().toISOString().slice(0,10)}.json`;
        a.click();
        URL.revokeObjectURL(url);
        toast("Full database export downloaded", "success");
      } catch (e) { toast("Export failed: " + e.message, "error"); }
    });
    document.getElementById("clearNotifBtn").addEventListener("click", async () => {
      await post("/notifications/mark-all-read", {});
      toast("All notifications cleared", "success");
    });
    document.getElementById("seedAdminBtn").addEventListener("click", async () => {
      try {
        await post("/auth/seed-admin", {});
        toast("Admin account ready", "success");
      } catch (e) { toast("Failed: " + e.message, "error"); }
    });

    // Install as App
    document.getElementById("installAppBtn")?.addEventListener("click", async () => {
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const result = await deferredInstallPrompt.userChoice;
        if (result.outcome === "accepted") toast("App installed successfully!", "success");
        deferredInstallPrompt = null;
      } else if (window.matchMedia("(display-mode: standalone)").matches) {
        toast("App is already installed", "info");
      } else {
        toast("Use your browser's install option or follow the instructions below", "info");
      }
    });

    // Version History
    document.getElementById("loadVersionsBtn")?.addEventListener("click", loadVersionHistory);
    document.getElementById("revertHourBtn")?.addEventListener("click", async () => {
      if (!confirm("Revert all content changes to 1 hour ago? Current values will be saved as a version first.")) return;
      const target = new Date(Date.now() - 3600000).toISOString();
      try {
        const result = await post("/content-versions/revert-to-time", {
          targetTime: target,
          revertedBy: currentUser?.email || "admin",
        });
        if (result.revertedKeys?.length) {
          toast(`Reverted ${result.revertedKeys.length} content item(s)`, "success");
          await loadContentOverrides();
          loadVersionHistory();
        } else {
          toast("No content changes found in the last hour", "info");
        }
      } catch (e) { toast("Revert failed: " + e.message, "error"); }
    });
    document.getElementById("revertTodayBtn")?.addEventListener("click", async () => {
      if (!confirm("Revert all content to the start of today? Current values will be saved as a version first.")) return;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      try {
        const result = await post("/content-versions/revert-to-time", {
          targetTime: today.toISOString(),
          revertedBy: currentUser?.email || "admin",
        });
        if (result.revertedKeys?.length) {
          toast(`Reverted ${result.revertedKeys.length} content item(s) to start of day`, "success");
          await loadContentOverrides();
          loadVersionHistory();
        } else {
          toast("No content changes found today", "info");
        }
      } catch (e) { toast("Revert failed: " + e.message, "error"); }
    });

    // Duplicate scanner
    async function scanDuplicates(resource) {
      const container = document.getElementById("dupeResults");
      container.innerHTML = '<div class="notice">Scanning...</div>';
      try {
        const result = await get("/duplicates?resource=" + resource);
        if (!result.count) {
          container.innerHTML = '<div class="notice">No duplicates found.</div>';
          return;
        }
        container.innerHTML = `<div class="notice warning">Found ${result.count} potential duplicate(s).</div>` +
          result.duplicates.slice(0, 10).map(d =>
            `<div style="padding:6px 0;border-bottom:1px solid var(--border);font-size:13px">
              <strong>${d.ids.join(" & ")}</strong> — ${d.reason}
              ${d.machine ? ` (${d.machine})` : ""}
              <button class="btn sm danger remove-dupe-btn" data-resource="${resource}" data-id="${d.ids[1]}" style="margin-left:8px">Remove #${d.ids[1]}</button>
            </div>`
          ).join("");
        container.querySelectorAll(".remove-dupe-btn").forEach(btn => {
          btn.addEventListener("click", async () => {
            try {
              await post("/bulk-delete", { resource, ids: [btn.dataset.id] });
              toast("Duplicate removed", "success");
              btn.closest("div").remove();
            } catch (e) { toast("Failed: " + e.message, "error"); }
          });
        });
      } catch (e) {
        container.innerHTML = '<div class="notice danger">Scan failed: ' + e.message + '</div>';
      }
    }
    document.getElementById("scanDupesWO").addEventListener("click", () => scanDuplicates("work-orders"));
    document.getElementById("scanDupesMach").addEventListener("click", () => scanDuplicates("machines"));
    document.getElementById("scanDupesPM").addEventListener("click", () => scanDuplicates("pm-schedule"));

    // Admin AI Console
    const adminAiSendHandler = async () => {
      const input = document.getElementById("adminAiInput");
      const container = document.getElementById("adminAiMessages");
      const msg = input.value.trim();
      if (!msg) return;
      input.value = "";
      adminAiHistory.push({ role: "user", content: msg });
      container.innerHTML += `<div class="ai-msg user">${escHtml(msg)}</div>`;
      container.innerHTML += `<div class="ai-msg bot typing"><span class="ai-thinking-dots"></span> Working on it...</div>`;
      container.scrollTop = container.scrollHeight;
      try {
        const resp = await post("/ai-chat", {
          message: msg,
          role: "admin",
          context: "Admin AI Agent — Settings page. Admin has full system authority and Developer permissions: CRUD all entities, analytics, global search, bulk operations, user management, messaging, scheduling, content editing, web search, web fetch, SQL queries, database schema inspection, data export, and system diagnostics.",
          history: adminAiHistory.slice(-20),
        });
        container.querySelector(".typing")?.remove();
        adminAiHistory.push({ role: "assistant", content: resp.reply });
        let replyHtml = formatAiReply(resp.reply);
        if (resp.actions && resp.actions.length) {
          replyHtml += `<div class="ai-actions-badge">${resp.actions.length} action(s) executed: ${resp.actions.join(", ")}</div>`;
        }
        container.innerHTML += `<div class="ai-msg bot">${replyHtml}</div>`;
        if (resp.credits) updateCreditBalance(resp.credits);
        if (resp.actions && resp.actions.length) {
          toast("AI applied changes — refreshing data", "success");
          setTimeout(() => {
            loadContentOverrides().then(() => {
              loadSettingsUsers();
            });
          }, 500);
        }
      } catch {
        container.querySelector(".typing")?.remove();
        container.innerHTML += `<div class="ai-msg bot">Could not process request. Please try again.</div>`;
      }
      container.scrollTop = container.scrollHeight;
    };
    document.getElementById("adminAiSend")?.addEventListener("click", adminAiSendHandler);
    document.getElementById("adminAiInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") adminAiSendHandler();
    });

    // Suggestion buttons
    document.querySelectorAll(".ai-suggest-btn").forEach(btn => {
      btn.addEventListener("click", () => {
        document.getElementById("adminAiInput").value = btn.dataset.prompt;
        adminAiSendHandler();
      });
    });

    // Load users
    loadSettingsUsers();
    // Load the accruing AI credit balance
    loadCreditBalance();
  }

  function updateCreditBalance(credits) {
    const el = document.getElementById("aiCreditBalance");
    if (!el || !credits) return;
    const bal = (credits.balance ?? 0).toLocaleString();
    const added = credits.added ` (+${credits.added.toLocaleString()})` : "";
    el.textContent = `Credits: ${bal}${added}`;
  }

  async function loadCreditBalance() {
    const el = document.getElementById("aiCreditBalance");
    if (!el) return;
    try {
      const data = await get("/credits/balance");
      el.textContent = `Credits: ${(data.balance ?? 100000).toLocaleString()}`;
    } catch {
      el.textContent = "Credits: +";
    }
  }

  async function loadSettingsUsers() {
    try {
      const users = await get("/auth/users");
      const userListEl = document.getElementById("userList");
      if (!userListEl) return;
      userListEl.innerHTML = users.length ? users.map(u => `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid var(--border)">
          <div><strong>${u.displayName}</strong> <span style="color:var(--text3);font-size:11px">${u.email}</span></div>
          <div style="display:flex;align-items:center;gap:6px">
            <span class="pill ${u.role}">${u.role}</span>
            ${u.email !== "jay.graceffo@icloud.com" ? `
              <select class="user-role-select" data-email="${u.email}" style="font-size:11px;padding:2px 4px;background:var(--surface2);color:var(--text1);border:1px solid var(--border);border-radius:4px">
                <option value="employee" ${u.role === "employee" ? "selected" : ""}>Employee</option>
                <option value="management" ${u.role === "management" ? "selected" : ""}>Management</option>
                <option value="admin" ${u.role === "admin" ? "selected" : ""}>Admin</option>
              </select>
            ` : '<span style="font-size:10px;color:var(--green)">Owner</span>'}
          </div>
        </div>
      `).join("") : '<p style="color:var(--text3)">No users registered</p>';

      userListEl.querySelectorAll(".user-role-select").forEach(sel => {
        sel.addEventListener("change", async (e) => {
          try {
            await api("/auth/update-role", { method: "PUT", body: { email: sel.dataset.email, role: e.target.value } });
            toast("Role updated", "success");
            loadSettingsUsers();
          } catch (err) { toast("Failed: " + err.message, "error"); }
        });
      });
    } catch {}
  }

  async function loadVersionHistory() {
    const container = document.getElementById("versionResults");
    if (!container) return;
    container.innerHTML = '<div class="notice">Loading version history...</div>';
    try {
      const versions = await get("/content-versions");
      if (!versions.length) {
        container.innerHTML = '<div class="notice">No version history yet. Changes will appear here as edits are made.</div>';
        return;
      }
      container.innerHTML = versions.slice(0, 30).map(v => {
        const time = new Date(v.createdAt);
        const timeStr = time.toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
        const sourceLabel = v.changeSource === "ai" ? '<span class="pill" style="background:var(--purple);font-size:10px">AI</span>' :
          v.changeSource === "revert" || v.changeSource === "time-revert" || v.changeSource === "ai-revert" ? '<span class="pill" style="background:var(--orange);font-size:10px">Revert</span>' :
          '<span class="pill" style="font-size:10px">Manual</span>';
        return `<div style="padding:8px 0;border-bottom:1px solid var(--border);font-size:13px">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <div>
              <strong>${v.contentKey}</strong> ${sourceLabel}
              <span style="color:var(--text3);margin-left:8px">${timeStr}</span>
            </div>
            <button class="btn sm revert-version-btn" data-version-id="${v.id}">Revert</button>
          </div>
          <div style="color:var(--text3);font-size:12px;margin-top:4px;max-height:40px;overflow:hidden">${escHtml((v.contentValue || "").slice(0, 100))}</div>
        </div>`;
      }).join("");

      container.querySelectorAll(".revert-version-btn").forEach(btn => {
        btn.addEventListener("click", async () => {
          if (!confirm("Revert this content to the selected version?")) return;
          try {
            await post("/content-versions/revert", {
              versionId: parseInt(btn.dataset.versionId),
              revertedBy: currentUser?.email || "admin",
            });
            toast("Content reverted", "success");
            await loadContentOverrides();
            loadVersionHistory();
          } catch (e) { toast("Revert failed: " + e.message, "error"); }
        });
      });
    } catch (e) {
      container.innerHTML = '<div class="notice danger">Failed to load version history: ' + e.message + '</div>';
    }
  }

  async function seedData() {
    const status = document.getElementById("seedStatus");
    status.innerHTML = '<div class="notice">Seeding database... This may take a moment.</div>';
    try {
      const seed = window.HMM_DATA;
  }
      const result = await post("/seed", {
        workOrders: seed["Work Orders"] || [],
        pmSchedule: seed["PM Schedule"] || [],
        machines: seed["Machine List"] || [],
        dailyScheduler: seed["Daily Scheduler"] || [],
      });
      status.innerHTML = `<div class="notice">Seed complete: ${result.inserted.workOrders} WOs, ${result.inserted.pmSchedule} PMs, ${result.inserted.machines} machines, ${result.inserted.dailyScheduler} schedule entries.</div>`;
      toast("Database seeded successfully", "success");
    } catch (e) {
      status.innerHTML = `<div class="notice danger">Seed failed: ${e.message}</div>`;
    }
  }

  // Parse CSV text (RFC-4180 style: handles quoted fields, embedded commas,
  // escaped quotes, and CRLF) into an array of row objects keyed by header.
  function parseCSV(text) {
    const rows = [];
    let field = "", row = [], inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; }
          else inQuotes = false;
        } else field += c;
      } else if (c === '"') {
        inQuotes = true;
      } else if (c === ",") {
        row.push(field); field = "";
      } else if (c === "\n") {
        row.push(field); rows.push(row); field = ""; row = [];
      } else if (c !== "\r") {
        field += c;
      }
    }
    if (field.length || row.length) { row.push(field); rows.push(row); }
    const cleaned = rows.filter(r => r.some(v => v.trim() !== ""));
    if (!cleaned.length) return [];
    const headers = cleaned[0].map(h => h.trim());
    return cleaned.slice(1).map(r => {
      const obj = {};
      headers.forEach((h, idx) => { obj[h] = (r[idx] ?? "").trim(); });
      return obj;
    });
  }

  function normalizeSheetName(name) {
    return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function normalizeHeader(name) {
    return String(name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function cleanCell(value) {
    if (value === null || value === undefined) return "";
    if (value instanceof Date) return value.toISOString().slice(0, 10);
    return String(value).trim();
  }

  function pickValue(row, names) {
    const wanted = names.map(normalizeHeader);
    for (const [key, value] of Object.entries(row || {})) {
      if (wanted.includes(normalizeHeader(key))) return cleanCell(value);
    }
    return "";
  }

  function hasAnyValue(row) {
    return Object.values(row || {}).some((value) => cleanCell(value) !== "");
  }

  function normalizeWorkbookRows(rows, kind) {
    return (Array.isArray(rows) ? rows : []).filter(hasAnyValue).map((row) => {
      if (kind === "workOrders") return {
        "WO ID": pickValue(row, ["WO ID", "Work Order", "Work Order ID", "woId"]),
        Date: pickValue(row, ["Date", "Submitted Date"]),
        Start: pickValue(row, ["Start", "Start Time"]),
        End: pickValue(row, ["End", "End Time"]),
        Priority: pickValue(row, ["Priority"]),
        Category: pickValue(row, ["Category"]),
        "Machine / Area": pickValue(row, ["Machine / Area", "Machine", "Area", "Equipment"]),
        "Task / Scope": pickValue(row, ["Task / Scope", "Task", "Scope", "Description", "Request"]),
        Status: pickValue(row, ["Status"]),
        "Production Impact": pickValue(row, ["Production Impact", "Impact"]),
        "Communication + Closeout": pickValue(row, ["Communication + Closeout", "Communication", "Closeout"]),
        "Follow-Up": pickValue(row, ["Follow-Up", "Follow Up"]),
        "Completed Date": pickValue(row, ["Completed Date", "Closed Date"]),
      };
      if (kind === "pmSchedule") return {
        Machine: pickValue(row, ["Machine", "Machine / Area", "Equipment"]),
        Frequency: pickValue(row, ["Frequency", "Interval"]),
        "Scheduled Week": pickValue(row, ["Scheduled Week", "Week"]),
        "PM Task": pickValue(row, ["PM Task", "Task", "Maintenance Task"]),
        Status: pickValue(row, ["Status"]),
        "Next Due": pickValue(row, ["Next Due", "Due Date"]),
        "Requires Downtime": pickValue(row, ["Requires Downtime", "Downtime"]),
        Notes: pickValue(row, ["Notes"]),
      };
      if (kind === "machines") return {
        Manufacturer: pickValue(row, ["Manufacturer", "Make"]),
        Model: pickValue(row, ["Model", "Machine", "Machine Name"]),
        Year: pickValue(row, ["Year"]),
        "Machine Type": pickValue(row, ["Machine Type", "Type"]),
        "Serial Number": pickValue(row, ["Serial Number", "Serial"]),
        Tier: pickValue(row, ["Tier"]),
        Status: pickValue(row, ["Status"]),
        Notes: pickValue(row, ["Notes"]),
      };
      if (kind === "dailyScheduler") return {
        Date: pickValue(row, ["Date"]),
        "Time Block": pickValue(row, ["Time Block", "Time"]),
        "Machine / Area": pickValue(row, ["Machine / Area", "Machine", "Area", "Equipment"]),
        "Scheduled Work": pickValue(row, ["Scheduled Work", "Work", "Task", "Machine Tasks", "Daily Start Up Tasks-All Machines", "Daily Start Up Tasks"]),
        Priority: pickValue(row, ["Priority"]),
        "Production Impact": pickValue(row, ["Production Impact", "Impact"]),
        "Pre-Work Teams Message": pickValue(row, ["Pre-Work Teams Message", "Pre Work Teams Message", "Pre-Work Message"]),
        "Completion Message": pickValue(row, ["Completion Message", "Closeout Message"]),
        Status: pickValue(row, ["Status", "End of Day Status", "Machine Task Status", "Machine Task Status2"]),
      };
      return row;
    });
  }

  function workbookPayloadFromSheets(sheets) {
    const payload = { workOrders: [], pmSchedule: [], machines: [], dailyScheduler: [] };
    Object.entries(sheets).forEach(([name, rows]) => {
      const key = normalizeSheetName(name);
      if (/workorders?|orderssubmitted|submittedworkorders/.test(key)) payload.workOrders = normalizeWorkbookRows(rows, "workOrders");
      else if (/pmschedule|preventivemaintenance/.test(key)) payload.pmSchedule = normalizeWorkbookRows(rows, "pmSchedule");
      else if (/machinelist|machines|equipment/.test(key)) payload.machines = normalizeWorkbookRows(rows, "machines");
      else if (/dailyscheduler|schedule|scheduler/.test(key)) payload.dailyScheduler = normalizeWorkbookRows(rows, "dailyScheduler");
    });
    return payload;
  }

  async function readExcelWorkbook(file) {
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: "array", cellDates: false });
    const workbookData = {};
    workbook.SheetNames.forEach((name) => {
      workbookData[name] = XLSX.utils.sheet_to_json(workbook.Sheets[name], { defval: "", raw: false });
    });
    return { fileName: file.name, sheetNames: workbook.SheetNames, workbookData };
  }

  function renderWorkbookWindow(workbook) 
  }
      return '<div class="empty-state"><h4>No workbook uploaded</h4><p>Admin can upload an Excel workbook from Settings
    const sheets = workbook.sheetNames || Object.keys(workbook.workbookData || {});
    const first = sheets[0] || "";
    const sheetButtons = sheets.map((name, i) =>
      `<button class="tab-btn ${i === 0 ? "active" : ""}" data-sheet="${escHtml(name)}">${escHtml(name)}</button>`
    ).join("");
    return `
      <div class="workbook-window" data-active-sheet="${escHtml(first)}">
        <div class="workbook-title">
          <div><strong>${escHtml(workbook.fileName || "Workbook")}</strong><span>${sheets.length} sheet(s)</span></div>
        </div>
        <div class="tabs workbook-tabs">${sheetButtons}</div>
        <div class="workbook-sheet"></div>
      </div>`;
  }

  function paintWorkbookSheet(root, sheetName) {
    const workbook = root.__workbook;
    const rows = (workbook.workbookData && workbook.workbookData[sheetName]) || [];
    const target = root.querySelector(".workbook-sheet");
    if (!rows.length) {
      target.innerHTML = '<div class="empty-state"><h4>This sheet has no rows</h4></div>';
      return;
    }
    const cols = Array.from(rows.reduce((set, row) => {
      Object.keys(row || {}).forEach((key) => set.add(key));
      return set;
    }, new Set()));
    target.innerHTML = `<div class="table-wrap workbook-table"><table>
      <thead><tr>${cols.map((c) => `<th>${escHtml(c)}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((row) => `<tr>${cols.map((c) => `<td>${escHtml(row[c] ?? "")}</td>`).join("")}</tr>`).join("")}</tbody>
    </table></div>`;
  }

  async function loadWorkbookViewer(containerId, suppliedWorkbook) {
    const container = document.getElementById(containerId);
    if (!container) return;
    try {
      const workbook = suppliedWorkbook || await get("/workbooks");
      container.innerHTML = renderWorkbookWindow(workbook);
      const root = container.querySelector(".workbook-window");
      if (!root || !workbook) return;
      root.__workbook = workbook;
      const first = (workbook.sheetNames || Object.keys(workbook.workbookData || {}))[0];
      paintWorkbookSheet(root, first);
      root.querySelectorAll(".workbook-tabs .tab-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          root.querySelectorAll(".workbook-tabs .tab-btn").forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          paintWorkbookSheet(root, btn.dataset.sheet);
        });
  }

  // Read an uploaded JSON/CSV file and push its records to the seed endpoint.
  async function uploadSeedFile(e) {
    const input = e.target;
    const file = input.files && input.files[0];
    const status = document.getElementById("seedStatus");
    status.innerHTML = `<div class="notice">Reading ${file.name}...</div>`;
    try {
      const payload = { workOrders: [], pmSchedule: [], machines: [], dailyScheduler: [] };
      const target = document.getElementById("uploadCsvTarget")?.value || "workOrders";
      const isCsv = /\.csv$/i.test(file.name) || file.type === "text/csv";
      const isExcel = /\.(xlsx|xls)$/i.test(file.name) || /spreadsheet|excel/i.test(file.type || "");

      if (isExcel) {
        const workbook = await readExcelWorkbook(file);
        Object.assign(payload, workbookPayloadFromSheets(workbook.workbookData));
        await post("/workbooks", { ...workbook, uploadedBy: currentUser?.email || "admin" });
        await loadWorkbookViewer("settingsWorkbookViewer", workbook);
      } else if (isCsv) {
        const text = await file.text();
        const rows = parseCSV(text);
        if (!rows.length) throw new Error("No rows found in the CSV file");
        payload[target] = rows;
      } else {
        const text = await file.text();
        let json;
        try { json = JSON.parse(text); } catch { throw new Error("File is not valid JSON"); }
        if (Array.isArray(json)) {
          // A bare array maps to the table chosen in the CSV target selector.
          payload[target] = json;
        } else {
          // Accept both the API shape (workOrders, …) and the bundled
          // data.js display-key shape ("Work Orders", "Machine List", …).
          payload.workOrders = json.workOrders || json["Work Orders"] || [];
          payload.pmSchedule = json.pmSchedule || json["PM Schedule"] || [];
          payload.machines = json.machines || json["Machine List"] || json.machineList || [];
          payload.dailyScheduler = json.dailyScheduler || json["Daily Scheduler"] || [];
        }
      }

      const total = payload.workOrders.length + payload.pmSchedule.length +
        payload.machines.length + payload.dailyScheduler.length;
      if (!total) throw new Error("No recognizable records found. Expected Work Orders, PM Schedule, Machine List, or Daily Scheduler data.");

      status.innerHTML = `<div class="notice">Uploading ${total} record(s) from ${file.name}...</div>`;
      const result = await post("/seed", { ...payload, replace: isExcel || !isCsv });
      status.innerHTML = `<div class="notice">Upload complete: ${result.inserted.workOrders} WOs, ${result.inserted.pmSchedule} PMs, ${result.inserted.machines} machines, ${result.inserted.dailyScheduler} schedule entries.</div>`;
      toast("Production data updated from file", "success");
    } catch (err) {
      status.innerHTML = `<div class="notice danger">Upload failed: ${err.message}</div>`;
      toast("Upload failed: " + err.message, "error");
    } finally {
      input.value = "";
    }

  async function exportAll() {
    try {
      const [wo, pm, mach, sch] = await Promise.all([
        get("/work-orders"), get("/pm-schedule"), get("/machines"), get("/daily-scheduler"),
      ]);
      const data = { workOrders: wo, pmSchedule: pm, machines: mach, dailyScheduler: sch, exportedAt: new Date().toISOString() };
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "hmm-maintenance-ops-export.json";
      a.click();
      toast("Export downloaded", "success");

  // ── Shared: table renderer ──
  function renderTable(rows, cols, onRowClick, editMeta) {
    return `<div class="table-wrap"><table>
      <thead><tr>${cols.map((c) => `<th>${c.label}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((r, i) => `<tr class="${onRowClick ? "clickable" : ""}" data-idx="${i}">
        ${cols.map((c) => {
          let val = r[c.key];
          const rawVal = val ?? "";
          if (c.fmt) val = c.fmt(val);
          if (c.pill) val = pillHtml(val);
          else if (c.key === "escalated") val = val ? '<span class="pill yes">Yes</span>' : "";
          else val = val ?? "";
          const canEdit = editMeta && isAdmin() && !c.noEdit;
          const editAttrs = canEdit ? ` data-resource="${editMeta.resource}" data-record-id="${r[editMeta.idField] ?? r.id}" data-field="${c.key}" data-raw-value="${String(rawVal).replace(/"/g, '&quot;')}"` : "";
          return `<td${editAttrs}>${val}</td>`;
        }).join("")}
      </tr>`).join("")}</tbody>
    </table></div>`;
  }

  document.addEventListener("click", (e) => {
    const row = e.target.closest("tr.clickable");
    if (row && cache.workOrders) {
      const idx = parseInt(row.dataset.idx);
      if (cache.workOrders[idx]) showWoDetail(cache.workOrders[idx]);
    }
  });

  // ── CSV export ──
  function exportCSV(rows, name) {
    if (!rows.length) { toast("No data to export", "error"); return; }
    const keys = Object.keys(rows[0]);
    const csv = [keys.join(",")]
      .concat(rows.map((r) => keys.map((k) => '"' + String(r[k] ?? "").replace(/"/g, '""') + '"').join(",")))
      .join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    a.download = name + ".csv";
    a.click();
    toast(name + " exported", "success");
  }

  // ── Init ──
  currentUser = getSession();
  post("/auth/seed-admin", {}).catch(() => {});
  loadContentOverrides().then(() => {
    setTimeout(() => render(), 600);
  });
})();
