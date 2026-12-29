"use strict";

const PLATFORMS = ["whatsapp", "telegram", "discord"];

const PLATFORM_META = {
  whatsapp: {
    label: "WhatsApp",
    short: "WA",
    placeholder: "main",
    accountHint:
      "A short label for this WhatsApp account, e.g. main, sales or support. Only letters, numbers, dots, dashes and underscores."
  },
  telegram: {
    label: "Telegram",
    short: "TG",
    placeholder: "main",
    accountHint:
      "A short label for this Telegram bot, e.g. main, alerts or support. Only letters, numbers, dots, dashes and underscores."
  },
  discord: {
    label: "Discord",
    short: "DC",
    placeholder: "main",
    accountHint:
      "A short label for this Discord bot, e.g. main, community or mod. Only letters, numbers, dots, dashes and underscores."
  }
};

const STATUS_LABELS = {
  online: "Online",
  awaiting_auth: "Awaiting pairing",
  starting: "Starting",
  connecting: "Connecting",
  reconnecting: "Reconnecting",
  offline: "Offline",
  stopped: "Stopped",
  stopping: "Stopping",
  failed: "Failed",
  logged_out: "Logged out",
  running: "Running",
  idle: "Idle",
  degraded: "Degraded"
};

const state = {
  view: "login",
  data: null,
  logs: [],
  lastSeq: 0,
  logDirty: true,
  filter: "all",
  busy: new Set(),
  modal: null,
  addPlatform: "telegram",
  pollTimer: null,
  fetching: false
};

const $ = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value == null ? "" : value).replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });
}

function formatTime(ts) {
  const date = new Date(Number(ts) || Date.now());
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function formatShortDate(ts) {
  const date = new Date(Number(ts));
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return formatTime(ts);
  return date.toLocaleDateString([], { month: "short", day: "numeric" });
}

function formatUptime(ms) {
  const total = Math.max(0, Math.floor(Number(ms) / 1000));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}

async function api(path, options = {}) {
  const fetchOptions = {
    method: options.method || "GET",
    credentials: "same-origin",
    headers: { ...(options.headers || {}) }
  };
  if (options.body !== undefined) {
    fetchOptions.headers["Content-Type"] = "application/json";
    fetchOptions.body = JSON.stringify(options.body);
  }
  const response = await fetch(path, fetchOptions);
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {}
  if (
    response.status === 401 &&
    path !== "/api/login" &&
    path !== "/api/auth"
  ) {
    showLogin(true);
    throw new Error("Session expired. Sign in again.");
  }
  if (!response.ok) {
    throw new Error((data && data.error) || `Request failed (${response.status})`);
  }
  return data;
}

function toast(message, kind = "info") {
  const root = $("toast-root");
  const element = document.createElement("div");
  element.className = `toast ${kind}`;
  element.textContent = message;
  root.appendChild(element);
  setTimeout(() => {
    element.style.opacity = "0";
    element.style.transform = "translateY(-4px)";
    setTimeout(() => element.remove(), 220);
  }, 4200);
}

/* ---------- Auth ---------- */

function setLoginError(message) {
  $("login-error").textContent = message || "";
}

function showLogin(expired) {
  stopPolling();
  state.view = "login";
  state.modal = null;
  $("modal-root").innerHTML = "";
  $("login-view").classList.remove("hidden");
  $("app-view").classList.add("hidden");
  setLoginError(expired ? "Your session expired. Sign in again." : "");
  setTimeout(() => {
    try {
      $("login-password").focus();
    } catch {}
  }, 40);
}

function showApp() {
  state.view = "app";
  $("login-view").classList.add("hidden");
  $("app-view").classList.remove("hidden");
}

async function handleLogin(event) {
  event.preventDefault();
  const password = $("login-password").value;
  if (!password) {
    setLoginError("Enter the dashboard password.");
    return;
  }
  const button = $("login-submit");
  button.disabled = true;
  button.textContent = "Signing in…";
  setLoginError("");
  try {
    await api("/api/login", { method: "POST", body: { password } });
    $("login-password").value = "";
    showApp();
    await refresh(true);
    startPolling();
  } catch (error) {
    setLoginError(error.message || "Could not sign in.");
  } finally {
    button.disabled = false;
    button.textContent = "Sign in";
  }
}

async function handleLogout() {
  stopPolling();
  try {
    await api("/api/logout", { method: "POST", body: {} });
  } catch {}
  state.data = null;
  state.logs = [];
  state.lastSeq = 0;
  state.logDirty = true;
  showLogin(false);
}

async function checkAuth() {
  try {
    const result = await api("/api/auth");
    if (result.authenticated) {
      showApp();
      await refresh(true);
      startPolling();
    } else {
      showLogin(false);
    }
  } catch {
    showLogin(false);
    setLoginError("Could not reach the bot dashboard.");
  }
}

/* ---------- Polling ---------- */

function startPolling() {
  stopPolling();
  state.pollTimer = setInterval(() => void refresh(false), 2000);
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

async function refresh(immediate = false) {
  if (state.fetching || state.view !== "app") return;
  state.fetching = true;
  try {
    const query = state.lastSeq > 0 ? `?since=${state.lastSeq}` : "";
    const data = await api(`/api/state${query}`);
    if (state.lastSeq > 0 && data.lastSeq < state.lastSeq) {
      state.logs = [];
      state.logDirty = true;
    }
    if (Array.isArray(data.logs) && data.logs.length) {
      const known = new Set(state.logs.map((entry) => entry.seq));
      let added = false;
      for (const entry of data.logs) {
        if (!known.has(entry.seq)) {
          state.logs.push(entry);
          added = true;
        }
      }
      if (added) {
        state.logs.sort((a, b) => a.seq - b.seq);
        if (state.logs.length > 320) state.logs = state.logs.slice(-320);
        state.logDirty = true;
      }
    }
    if (typeof data.lastSeq === "number") state.lastSeq = data.lastSeq;
    state.data = data;
    render();
    if (immediate && state.logDirty) renderLogs();
  } catch (error) {
    if (state.view === "app") {
      $("footer-status").textContent = `Reconnecting… (${error.message})`;
    }
  } finally {
    state.fetching = false;
  }
}

/* ---------- Rendering ---------- */

function render() {
  const data = state.data;
  if (!data) return;
  renderHeader(data);
  renderStats(data);
  renderFilterTabs(data);
  renderSessions(data);
  renderCommands(data);
  renderLogs();
  $("footer-status").textContent = `Updated ${formatTime(data.now)} · uptime ${formatUptime(
    data.health.uptimeMs
  )}`;
}

function renderHeader(data) {
  const health = data.health;
  const pill = $("health-pill");
  pill.className = `status-pill status-${health.status}`;
  pill.textContent = STATUS_LABELS[health.status] || health.status;
  $("version-pill").textContent = `SDK v${data.version}`;
  $("prefix-chip").textContent = data.prefix;
}

function renderStats(data) {
  const { platforms, health } = data;
  const online = health.totals.online;
  const total = health.totals.sessions;
  const metrics = health.metrics;
  const cards = [
    {
      label: "Sessions online",
      value: `${online}<small>/ ${total}</small>`,
      foot: `WA ${platforms.whatsapp.online}/${platforms.whatsapp.total} · TG ${platforms.telegram.online}/${platforms.telegram.total} · DC ${platforms.discord.online}/${platforms.discord.total}`
    },
    {
      label: "Showcase commands",
      value: `${health.totals.commands}`,
      foot: `${health.totals.categories} categories · prefix ${escapeHtml(data.prefix)}`
    },
    {
      label: "Messages received",
      value: `${metrics.messagesReceived}`,
      foot: `Uptime ${formatUptime(health.uptimeMs)}`
    },
    {
      label: "Commands executed",
      value: `${metrics.commandsExecuted}`,
      foot: `${metrics.commandErrors} errors · ${metrics.unknownCommands} unknown`
    }
  ];
  $("stats").innerHTML = cards
    .map(
      (card) => `<div class="stat-card">
        <div class="stat-label">${escapeHtml(card.label)}</div>
        <div class="stat-value">${card.value}</div>
        <div class="stat-foot">${card.foot}</div>
      </div>`
    )
    .join("");
}

function renderFilterTabs(data) {
  const counts = { all: data.sessions.length };
  for (const platform of PLATFORMS) counts[platform] = data.platforms[platform].total;
  const tabs = [{ id: "all", label: "All" }, ...PLATFORMS.map((id) => ({ id, label: PLATFORM_META[id].label }))];
  if (!tabs.some((tab) => tab.id === state.filter)) state.filter = "all";
  $("filter-tabs").innerHTML = tabs
    .map(
      (tab) =>
        `<button type="button" class="filter-tab${state.filter === tab.id ? " active" : ""}" data-filter="${
          tab.id
        }" role="tab" aria-selected="${state.filter === tab.id}">${escapeHtml(tab.label)} ${
          counts[tab.id] || 0
        }</button>`
    )
    .join("");
}

function identityLine(session) {
  const bits = [];
  if (session.identity && session.identity.username) bits.push(`@${session.identity.username}`);
  else if (session.identity && session.identity.name) bits.push(session.identity.name);
  if (session.phone) bits.push(session.phone);
  if (session.mode) bits.push(session.mode === "pairing" ? "pairing code" : "QR pairing");
  if (session.addedAt) bits.push(`added ${formatShortDate(session.addedAt)}`);
  return bits.map((bit) => escapeHtml(bit)).join('<span class="meta-dot"></span>');
}

function renderPairing(session) {
  const pairing = session.pairing;
  const meta = PLATFORM_META[session.platform];
  if (!pairing) {
    if (session.status === "awaiting_auth") {
      return `<div class="pairing-box">
        <div class="pairing-label">Preparing ${meta.label} pairing…</div>
        <p class="pairing-help">Pairing details will appear here in a moment.</p>
      </div>`;
    }
    return "";
  }
  if (pairing.type === "pairing" && pairing.code) {
    return `<div class="pairing-box">
      <div class="pairing-label">WhatsApp pairing code</div>
      <div class="pairing-code">${escapeHtml(pairing.code)}</div>
      <button type="button" class="btn tiny ghost" data-copy="${escapeHtml(pairing.code)}">Copy code</button>
      <p class="pairing-help">Open WhatsApp → Linked devices → Link with phone number${
        session.phone ? ` for ${escapeHtml(session.phone)}` : ""
      }, then enter these 8 characters (no dash). Restart the session for a fresh code.</p>
    </div>`;
  }
  if (pairing.type === "qr") {
    if (pairing.error) {
      return `<div class="pairing-box">
        <div class="pairing-label">QR code unavailable</div>
        <p class="pairing-help">${escapeHtml(pairing.error)}</p>
      </div>`;
    }
    if (pairing.pending || !pairing.qrDataUrl) {
      return `<div class="pairing-box">
        <div class="pairing-label">Generating QR code…</div>
        <p class="pairing-help">A fresh QR code will appear here automatically.</p>
      </div>`;
    }
    return `<div class="pairing-box">
      <div class="pairing-label">Scan with WhatsApp</div>
      <div class="qr-wrap"><img src="${escapeHtml(pairing.qrDataUrl)}" alt="WhatsApp pairing QR code" width="200" height="200"></div>
      <p class="pairing-help">Open WhatsApp → Linked devices → Link a device and scan this code. It refreshes automatically when it expires.</p>
    </div>`;
  }
  return "";
}

function sessionCard(session) {
  const meta = PLATFORM_META[session.platform] || { label: session.platform, short: "??" };
  const busy = state.busy.has(session.sessionId);
  const transitional = ["starting", "connecting", "reconnecting", "stopping"].includes(session.status);
  const canStart = ["stopped", "offline", "failed", "logged_out"].includes(session.status);
  const canStop = ["online", "awaiting_auth", "starting", "connecting", "reconnecting", "offline"].includes(
    session.status
  );
  const canRestart = session.status !== "stopping";
  const restartLabel = session.status === "awaiting_auth" ? "New code" : "Restart";
  const identity = identityLine(session);
  return `<article class="session-card${session.status === "online" ? " is-online" : ""}">
    <div class="session-top">
      <span class="platform-badge ${escapeHtml(session.platform)}">${escapeHtml(meta.short)}</span>
      <div class="session-title">
        <div class="session-id">${escapeHtml(session.sessionId)}</div>
        ${identity ? `<div class="session-identity">${identity}</div>` : ""}
      </div>
      <span class="status-pill status-${escapeHtml(session.status)}">${escapeHtml(
        STATUS_LABELS[session.status] || session.status
      )}</span>
    </div>
    ${session.error ? `<div class="session-error">${escapeHtml(session.error)}</div>` : ""}
    ${renderPairing(session)}
    <div class="session-actions">
      <button type="button" class="btn tiny primary" data-action="start" data-session="${escapeHtml(
        session.sessionId
      )}" ${busy || !canStart || transitional ? "disabled" : ""}>Start</button>
      <button type="button" class="btn tiny ghost" data-action="stop" data-session="${escapeHtml(
        session.sessionId
      )}" ${busy || !canStop ? "disabled" : ""}>Stop</button>
      <button type="button" class="btn tiny ghost" data-action="restart" data-session="${escapeHtml(
        session.sessionId
      )}" ${busy || !canRestart ? "disabled" : ""}>${restartLabel}</button>
      <button type="button" class="btn tiny danger" data-remove-session="${escapeHtml(
        session.sessionId
      )}" ${busy ? "disabled" : ""}>Remove</button>
    </div>
  </article>`;
}

function renderSessions(data) {
  const container = $("sessions-container");
  if (!data.sessions.length) {
    container.innerHTML = `<div class="empty-state">
      <strong>No sessions yet</strong>
      <span>Add your first Telegram, Discord or WhatsApp session — then add more accounts on any platform to run them side by side.</span>
      <button type="button" class="btn primary" data-add-platform="telegram">+ Add session</button>
    </div>`;
    return;
  }
  const platforms = state.filter === "all" ? PLATFORMS : [state.filter];
  const html = [];
  for (const platform of platforms) {
    const meta = PLATFORM_META[platform];
    const sessions = data.sessions.filter((session) => session.platform === platform);
    const online = sessions.filter((session) => session.status === "online").length;
    html.push(`<div class="platform-group">
      <div class="platform-group-head">
        <div class="platform-group-title">
          <span class="platform-badge ${platform}">${meta.short}</span>
          <span>${escapeHtml(meta.label)}</span>
          <span class="platform-count">${online}/${sessions.length} online</span>
        </div>
        <button type="button" class="btn tiny ghost" data-add-platform="${platform}">+ Add ${escapeHtml(
          meta.label
        )}</button>
      </div>
      ${
        sessions.length
          ? `<div class="session-grid">${sessions.map(sessionCard).join("")}</div>`
          : `<div class="empty-state"><span>No ${escapeHtml(
              meta.label
            )} sessions yet. Add another account to run multiple ${escapeHtml(
              meta.label
            )} sessions at once.</span></div>`
      }
    </div>`);
  }
  container.innerHTML = html.join("");
}

function renderCommands(data) {
  $("commands-sub").textContent = `${data.commands.length} commands shared across every connected platform.`;
  const container = $("commands-container");
  if (!data.commands.length) {
    container.innerHTML = `<div class="empty-state"><span>No commands were loaded from the commands folder.</span></div>`;
    return;
  }
  const categories = [];
  const byCategory = new Map();
  for (const command of data.commands) {
    if (!byCategory.has(command.category)) {
      byCategory.set(command.category, []);
      categories.push(command.category);
    }
    byCategory.get(command.category).push(command);
  }
  container.innerHTML = categories
    .map((category) => {
      const items = byCategory
        .get(category)
        .map((command) => {
          const badges = [];
          if (command.aliases.length) badges.push(`<span class="badge-mini">${escapeHtml(command.aliases.join(", "))}</span>`);
          if (command.ownerOnly) badges.push(`<span class="badge-mini owner">owner</span>`);
          if (command.cooldown) badges.push(`<span class="badge-mini">${command.cooldown}s cooldown</span>`);
          if (command.options.length) {
            badges.push(
              `<span class="badge-mini">${command.options.length} option${
                command.options.length === 1 ? "" : "s"
              }</span>`
            );
          }
          if (!command.platforms.includes("all")) {
            badges.push(`<span class="badge-mini">${escapeHtml(command.platforms.join(", "))}</span>`);
          }
          const usage = command.usage
            ? `<div class="command-usage">${escapeHtml(command.usage)}</div>`
            : command.options.length
              ? `<div class="command-usage">${escapeHtml(
                  command.options
                    .map((option) => `${option.required ? "<" : "["}${option.name}${option.required ? ">" : "]"}`)
                    .join(" ")
                )}</div>`
              : "";
          return `<div class="command-item">
            <div class="command-line">
              <span class="command-name">${escapeHtml(data.prefix + command.name)}</span>
              <span class="command-badges">${badges.join("")}</span>
            </div>
            ${command.description ? `<div class="command-desc">${escapeHtml(command.description)}</div>` : ""}
            ${usage}
          </div>`;
        })
        .join("");
      return `<div class="command-category">
        <div class="command-category-title">${escapeHtml(category)}</div>
        ${items}
      </div>`;
    })
    .join("");
}

function renderLogs() {
  if (!state.logDirty) return;
  const container = $("logs-container");
  if (!container) return;
  const autoScroll = $("log-autoscroll").checked;
  const previousTop = container.scrollTop;
  if (!state.logs.length) {
    container.innerHTML = `<div class="log-empty">Waiting for activity… Messages, pairing events and commands will appear here.</div>`;
  } else {
    container.innerHTML = state.logs
      .slice(-300)
      .map(
        (entry) =>
          `<div class="log-line level-${escapeHtml(entry.level)}"><span class="log-time">${escapeHtml(
            formatTime(entry.ts)
          )}</span><span class="log-level">${escapeHtml(entry.level)}</span><span class="log-msg">${escapeHtml(
            entry.message
          )}</span></div>`
      )
      .join("");
  }
  if (autoScroll) container.scrollTop = container.scrollHeight;
  else container.scrollTop = previousTop;
  state.logDirty = false;
}

/* ---------- Actions ---------- */

async function performSessionAction(sessionId, action) {
  if (state.busy.has(sessionId)) return;
  state.busy.add(sessionId);
  render();
  try {
    await api(`/api/sessions/${encodeURIComponent(sessionId)}/${action}`, {
      method: "POST",
      body: {}
    });
    const labels = { start: "Started", stop: "Stopped", restart: "Restarted" };
    toast(`${labels[action] || "Updated"} ${sessionId}`, "success");
    await refresh(true);
  } catch (error) {
    toast(error.message, "error");
  } finally {
    state.busy.delete(sessionId);
    render();
  }
}

async function confirmRemove(sessionId) {
  try {
    closeModal();
    await api(`/api/sessions/${encodeURIComponent(sessionId)}`, { method: "DELETE" });
    toast(`Removed ${sessionId}`, "success");
    await refresh(true);
  } catch (error) {
    toast(error.message, "error");
  }
}

async function handleSync() {
  const button = $("sync-btn");
  button.disabled = true;
  const original = button.textContent;
  button.textContent = "Syncing…";
  try {
    const result = await api("/api/sync", { method: "POST", body: {} });
    const results = Array.isArray(result.results) ? result.results : [];
    if (!results.length) {
      toast("No Telegram or Discord sessions are online to sync yet.", "info");
    } else {
      const ok = results.filter((entry) => entry.ok);
      const failed = results.filter((entry) => !entry.ok);
      if (ok.length) {
        toast(
          `Synced commands to ${ok.length} session${ok.length === 1 ? "" : "s"}${
            ok[0].count ? ` (${ok[0].count} commands)` : ""
          }`,
          "success"
        );
      }
      const warned = ok.find((entry) => entry.warning);
      if (warned) toast(warned.warning, "info");
      if (failed.length) {
        toast(`Sync failed for ${failed[0].sessionId}: ${failed[0].error || "unknown error"}`, "error");
      }
    }
    await refresh(true);
  } catch (error) {
    toast(error.message, "error");
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

async function copyCode(code, button) {
  try {
    await navigator.clipboard.writeText(code);
    toast(`Copied ${code}`, "success");
    const previous = button.textContent;
    button.textContent = "Copied";
    setTimeout(() => {
      button.textContent = previous;
    }, 1400);
  } catch {
    toast("Clipboard is unavailable — select and copy the code manually.", "error");
  }
}

/* ---------- Modals ---------- */

function closeModal() {
  state.modal = null;
  $("modal-root").innerHTML = "";
}

function openModal(html) {
  $("modal-root").innerHTML = html;
  state.modal = true;
}

function selectAddPlatform(platform) {
  state.addPlatform = platform;
  const root = $("modal-root");
  if (!root) return;
  for (const button of root.querySelectorAll("[data-platform-choice]")) {
    const selected = button.dataset.platformChoice === platform;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-checked", String(selected));
  }
  const meta = PLATFORM_META[platform];
  const accountInput = $("add-account-id");
  if (accountInput) accountInput.placeholder = meta.placeholder;
  const accountHint = $("add-account-hint");
  if (accountHint) accountHint.textContent = meta.accountHint;
  const tokenSection = root.querySelector("[data-token-section]");
  const whatsappSection = root.querySelector('[data-platform-section="whatsapp"]');
  if (tokenSection) tokenSection.classList.toggle("hidden", platform === "whatsapp");
  if (whatsappSection) whatsappSection.classList.toggle("hidden", platform !== "whatsapp");
  const tokenLabel = $("add-token-label");
  const tokenInput = $("add-token");
  const tokenHint = $("add-token-hint");
  if (platform === "telegram") {
    if (tokenLabel) tokenLabel.textContent = "Telegram bot token";
    if (tokenInput) tokenInput.placeholder = "123456789:ABCdefGhIJKlmNoPQRsTUVwxyZ";
    if (tokenHint) {
      tokenHint.innerHTML =
        'Create a bot with <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> in Telegram and paste the token it gives you.';
    }
  } else if (platform === "discord") {
    if (tokenLabel) tokenLabel.textContent = "Discord bot token";
    if (tokenInput) tokenInput.placeholder = "Discord bot token from Developer Portal";
    if (tokenHint) {
      tokenHint.innerHTML =
        'From the <a href="https://discord.com/developers/applications" target="_blank" rel="noopener">Discord Developer Portal</a> → your app → Bot → Reset Token. Enable the Message Content intent for text commands, and invite the bot with the <code>applications.commands</code> scope so slash commands appear when typing <code>/</code>.';
    }
  }
  const submit = $("add-submit");
  if (submit) {
    submit.textContent =
      platform === "whatsapp"
        ? "Add & pair WhatsApp"
        : platform === "telegram"
          ? "Connect Telegram bot"
          : "Connect Discord bot";
  }
}

function openAddModal(platform = "telegram") {
  state.modal = "add";
  openModal(`<div class="modal-overlay" data-modal-overlay>
    <div class="modal" role="dialog" aria-modal="true" aria-labelledby="add-modal-title">
      <div class="modal-head">
        <div>
          <h2 id="add-modal-title">Connect a session</h2>
          <p class="modal-sub">Each account ID becomes its own session on that platform. Add as many as you like — all of them run together on the same command registry.</p>
        </div>
        <button type="button" class="modal-close" data-close-modal aria-label="Close">×</button>
      </div>
      <form id="add-session-form" autocomplete="off">
        <div class="platform-picker" role="radiogroup" aria-label="Platform">
          <button type="button" class="platform-option" data-platform-choice="whatsapp" role="radio">
            <span class="platform-badge whatsapp">WA</span><span>WhatsApp</span>
          </button>
          <button type="button" class="platform-option" data-platform-choice="telegram" role="radio">
            <span class="platform-badge telegram">TG</span><span>Telegram</span>
          </button>
          <button type="button" class="platform-option" data-platform-choice="discord" role="radio">
            <span class="platform-badge discord">DC</span><span>Discord</span>
          </button>
        </div>
        <div class="form-field">
          <label for="add-account-id">Account ID</label>
          <input id="add-account-id" name="accountId" type="text" maxlength="128" placeholder="main" required>
          <span class="form-hint" id="add-account-hint"></span>
        </div>
        <div class="form-field" data-token-section>
          <label for="add-token" id="add-token-label">Bot token</label>
          <div class="input-wrap">
            <input id="add-token" name="token" type="password" placeholder="" autocomplete="off">
            <button type="button" class="ghost-icon" id="toggle-token">Show</button>
          </div>
          <span class="form-hint" id="add-token-hint"></span>
        </div>
        <div class="form-field hidden" data-platform-section="whatsapp">
          <label for="add-number">WhatsApp phone number <span class="form-hint">(optional)</span></label>
          <input id="add-number" name="number" type="tel" inputmode="numeric" placeholder="94771234567">
          <span class="form-hint">Enter digits with country code for a pairing code (WhatsApp → Linked devices → Link with phone number). Leave blank to pair with a QR code instead.</span>
        </div>
        <p id="add-error" class="form-error" role="alert"></p>
        <div class="modal-actions">
          <button type="button" class="btn ghost" data-close-modal>Cancel</button>
          <button type="submit" class="btn primary" id="add-submit">Connect session</button>
        </div>
      </form>
    </div>
  </div>`);
  selectAddPlatform(platform);
  const form = $("add-session-form");
  if (form) form.addEventListener("submit", handleAddSubmit);
  setTimeout(() => {
    try {
      $("add-account-id").focus();
    } catch {}
  }, 40);
}

async function handleAddSubmit(event) {
  event.preventDefault();
  const platform = state.addPlatform;
  const accountId = $("add-account-id").value.trim();
  const errorBox = $("add-error");
  errorBox.textContent = "";
  if (!accountId) {
    errorBox.textContent = "Enter an account ID.";
    return;
  }
  const payload = { platform, accountId };
  if (platform === "whatsapp") {
    const number = $("add-number").value.trim();
    if (number) payload.number = number;
  } else {
    const token = $("add-token").value.trim();
    if (!token) {
      errorBox.textContent = `Enter the ${PLATFORM_META[platform].label} bot token.`;
      return;
    }
    payload.token = token;
  }
  const submit = $("add-submit");
  const original = submit.textContent;
  submit.disabled = true;
  submit.textContent = "Connecting…";
  try {
    const result = await api("/api/sessions", { method: "POST", body: payload });
    closeModal();
    const session = result && result.session;
    toast(
      session && platform === "whatsapp"
        ? `Added ${session.sessionId} — pairing details are on its card`
        : `Added ${session ? session.sessionId : accountId}`,
      "success"
    );
    await refresh(true);
  } catch (error) {
    errorBox.textContent = error.message || "Could not add the session.";
  } finally {
    if (submit) {
      submit.disabled = false;
      submit.textContent = original;
    }
  }
}

function openRemoveModal(sessionId) {
  state.modal = "remove";
  openModal(`<div class="modal-overlay" data-modal-overlay>
    <div class="modal narrow" role="dialog" aria-modal="true" aria-labelledby="remove-modal-title">
      <div class="modal-head">
        <div>
          <h2 id="remove-modal-title">Remove session?</h2>
          <p class="modal-sub">This stops the session immediately.</p>
        </div>
        <button type="button" class="modal-close" data-close-modal aria-label="Close">×</button>
      </div>
      <div class="warning-box">Removing <strong>${escapeHtml(
        sessionId
      )}</strong> signs it out and deletes its saved credentials and tokens from this server. This cannot be undone.</div>
      <div class="modal-actions">
        <button type="button" class="btn ghost" data-close-modal>Cancel</button>
        <button type="button" class="btn danger" data-confirm-remove="${escapeHtml(sessionId)}">Remove session</button>
      </div>
    </div>
  </div>`);
}

function handleModalClick(event) {
  const target = event.target;
  const overlay = target.closest("[data-modal-overlay]");
  if (target === overlay) {
    closeModal();
    return;
  }
  if (target.closest("[data-close-modal]")) {
    closeModal();
    return;
  }
  const platformChoice = target.closest("[data-platform-choice]");
  if (platformChoice) {
    selectAddPlatform(platformChoice.dataset.platformChoice);
    return;
  }
  if (target.closest("#toggle-token")) {
    const input = $("add-token");
    const toggle = target.closest("#toggle-token");
    if (input) {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      toggle.textContent = show ? "Hide" : "Show";
    }
    return;
  }
  const confirmButton = target.closest("[data-confirm-remove]");
  if (confirmButton) {
    void confirmRemove(confirmButton.dataset.confirmRemove);
  }
}

/* ---------- Events ---------- */

function bindEvents() {
  $("login-form").addEventListener("submit", handleLogin);
  $("login-toggle").addEventListener("click", () => {
    const input = $("login-password");
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    $("login-toggle").textContent = show ? "Hide" : "Show";
  });
  $("logout-btn").addEventListener("click", () => void handleLogout());
  $("add-session-btn").addEventListener("click", () => openAddModal("telegram"));
  $("sync-btn").addEventListener("click", () => void handleSync());
  $("clear-logs-btn").addEventListener("click", () => {
    state.logs = [];
    state.logDirty = true;
    renderLogs();
  });
  $("log-autoscroll").addEventListener("change", () => {
    if ($("log-autoscroll").checked) {
      const container = $("logs-container");
      container.scrollTop = container.scrollHeight;
    }
  });
  $("filter-tabs").addEventListener("click", (event) => {
    const button = event.target.closest("[data-filter]");
    if (!button) return;
    state.filter = button.dataset.filter;
    render();
  });
  $("sessions-container").addEventListener("click", (event) => {
    const addButton = event.target.closest("[data-add-platform]");
    if (addButton) {
      openAddModal(addButton.dataset.addPlatform);
      return;
    }
    const removeButton = event.target.closest("[data-remove-session]");
    if (removeButton) {
      openRemoveModal(removeButton.dataset.removeSession);
      return;
    }
    const actionButton = event.target.closest("[data-action]");
    if (actionButton) {
      void performSessionAction(actionButton.dataset.session, actionButton.dataset.action);
      return;
    }
    const copyButton = event.target.closest("[data-copy]");
    if (copyButton) void copyCode(copyButton.dataset.copy, copyButton);
  });
  $("modal-root").addEventListener("click", handleModalClick);
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && state.modal) closeModal();
  });
}

bindEvents();
void checkAuth();
