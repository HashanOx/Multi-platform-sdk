"use strict";

const fs = require("node:fs");
const path = require("node:path");

function loadSdk() {
  try {
    return require("@hashanox/sdk");
  } catch (firstError) {
    // When running this file straight from the SDK repository (without a local
    // website/node_modules install), fall back to the repository root package.
    try {
      return require(path.resolve(__dirname, "../../.."));
    } catch {
      throw firstError;
    }
  }
}

const sdk = loadSdk();
const { createBot, defineCommand, toSyncCommands, validateAccountId, SDK_VERSION } = sdk;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

const PLATFORMS = ["whatsapp", "telegram", "discord"];

function truncate(value, max) {
  const text = String(value == null ? "" : value);
  return text.length > max ? text.slice(0, max - 1) + "…" : text;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}

function maskPhone(number) {
  const digits = String(number || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length <= 6) return `+${digits}`;
  return `+${digits.slice(0, 2)} •••• ${digits.slice(-4)}`;
}

function sanitizeIdentity(info) {
  const data = info && typeof info === "object" ? info : {};
  const clean = (value, max) => truncate(value == null ? "" : String(value), max || 120);
  return {
    id: clean(data.id, 80),
    username: clean(data.username, 80),
    name: clean(data.name, 120)
  };
}

function extractPairingCode(message) {
  const match = /pairing code:\s*([A-Za-z0-9-]+)/i.exec(String(message || ""));
  return match ? match[1].toUpperCase() : "";
}

function parseList(value) {
  return String(value || "")
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

async function fetchJson(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {}
    return { ok: response.ok, status: response.status, data, text };
  } finally {
    clearTimeout(timer);
  }
}

async function defaultValidateTelegram(token) {
  const result = await fetchJson(`https://api.telegram.org/bot${token}/getMe`);
  if (!result.ok || !result.data || result.data.ok !== true) {
    const detail = (result.data && result.data.description) || result.text || `HTTP ${result.status}`;
    throw new HttpError(400, `Telegram rejected the bot token: ${truncate(detail, 180)}`);
  }
  const bot = result.data.result || {};
  return sanitizeIdentity({
    id: bot.id,
    username: bot.username,
    name: bot.first_name || bot.username
  });
}

async function defaultValidateDiscord(token) {
  const result = await fetchJson("https://discord.com/api/v10/users/@me", {
    headers: { Authorization: `Bot ${token}` }
  });
  if (!result.ok || !result.data) {
    const detail = (result.data && result.data.message) || result.text || `HTTP ${result.status}`;
    throw new HttpError(400, `Discord rejected the bot token: ${truncate(detail, 180)}`);
  }
  const user = result.data;
  return sanitizeIdentity({
    id: user.id,
    username: user.username,
    name: user.global_name || user.username
  });
}

async function defaultRenderQr(text) {
  const QRCode = require("qrcode");
  return QRCode.toDataURL(String(text), {
    errorCorrectionLevel: "M",
    margin: 1,
    width: 300
  });
}

class ShowcaseManager {
  constructor(options = {}) {
    this.commandsDir =
      options.commandsDir || process.env.COMMANDS_DIR || path.resolve(__dirname, "..", "commands");
    this.dataDir =
      options.dataDir || process.env.DATA_DIR || path.resolve(__dirname, "..", "data");
    this.sessionsDir =
      options.sessionsDir || process.env.SESSIONS_DIR || path.join(this.dataDir, "sessions");
    this.prefix = options.prefix || process.env.BOT_PREFIX || "!";
    this.owners = options.owners || parseList(process.env.OWNER_IDS);
    const customValidators = options.validators || {};
    this.validators = {
      telegram: customValidators.telegram || options.validateTelegram || defaultValidateTelegram,
      discord: customValidators.discord || options.validateDiscord || defaultValidateDiscord
    };
    this.renderQr = options.renderQr || defaultRenderQr;
    this._seq = 0;
    this._logs = [];
    this._maxLogs = 400;
    this._pairing = new Map();
    this._statuses = new Map();
    this._initialized = false;
    this._metaFile = path.join(this.dataDir, "meta.json");
    this._meta = readJson(this._metaFile, { sessions: {} });
    if (!this._meta || typeof this._meta !== "object") this._meta = { sessions: {} };
    if (!this._meta.sessions || typeof this._meta.sessions !== "object") this._meta.sessions = {};
    this._ownsBot = !options.bot;
    this.bot = options.bot || this._createBot();
    this._attach();
    this._registerInlineCommands();
  }

  _createBot() {
    return createBot({
      sessions: { dir: this.sessionsDir },
      commands: { dir: this.commandsDir, owners: this.owners },
      prefix: this.prefix,
      owners: this.owners,
      logLevel: "silent",
      syncCommandsOnStart: false
    });
  }

  _registerInlineCommands() {
    try {
      this.bot.commands.register(
        defineCommand({
          name: "help",
          aliases: ["h", "menu"],
          description: "List available commands",
          help: "Show the command overview",
          run: async (ctx) => ctx.reply(this.bot.commands.help())
        }),
        "general"
      );
    } catch {
      // Already registered (e.g. hot reload or an injected test bot).
    }
  }

  _attach() {
    const bot = this.bot;
    bot.on("session:prepare", (data) => this._handlePrepare(data));
    bot.on("session:status", (data) => this._handleStatus(data));
    bot.on("session:error", (data) => {
      const detail = data && (data.error || data.message);
      if (detail) {
        const text = String(detail);
        if (data && data.sessionId && /pairing failed/i.test(text)) {
          this._pairing.delete(data.sessionId);
        }
        this._log("error", `${(data && data.sessionId) || "session"}: ${truncate(text, 240)}`, {
          sessionId: data && data.sessionId
        });
      }
    });
    bot.on("session:failed", (data) => {
      const error = data && data.error;
      if (data && data.sessionId) this._pairing.delete(data.sessionId);
      this._log(
        "error",
        `${(data && data.sessionId) || "session"} failed${error ? `: ${truncate(error, 200)}` : ""}`,
        { sessionId: data && data.sessionId }
      );
    });
    bot.on("session:ready", (data) => {
      if (data && data.sessionId) this._pairing.delete(data.sessionId);
    });
    bot.on("session:stopped", (data) => {
      const sid = data && data.sessionId;
      if (!sid) return;
      this._pairing.delete(sid);
      this._statuses.set(sid, "stopped");
    });
    bot.on("session:destroyed", (data) => {
      const sid = data && data.sessionId;
      if (sid) {
        this._pairing.delete(sid);
        this._statuses.delete(sid);
      }
      this._log("info", `${sid || "session"} removed`, { sessionId: sid });
    });
    bot.on("session:reconnecting", (data) => {
      const detail = data && data.message;
      this._log(
        "warn",
        `${(data && data.sessionId) || "session"} reconnecting${detail ? `: ${truncate(detail, 200)}` : ""}`,
        { sessionId: data && data.sessionId }
      );
    });
    bot.on("session:disconnected", (data) => {
      this._log("warn", `${(data && data.sessionId) || "session"} disconnected`, {
        sessionId: data && data.sessionId
      });
    });
    bot.on("message", (msg) => {
      const text = msg && msg.message && msg.message.text;
      const who = (msg && msg.sender && (msg.sender.name || msg.sender.id)) || "user";
      this._log("message", `[${msg.platform}] ${who}: ${truncate(text || "(no text)", 180)}`, {
        platform: msg.platform,
        sessionId: msg.sessionId
      });
    });
    bot.on("command:executed", (payload) => {
      const ctx = payload.ctx || {};
      this._log(
        "command",
        `[${ctx.platform || "bot"}] ${ctx.prefix || this.prefix}${payload.command} → ${payload.resolved} (${payload.durationMs}ms)`,
        { platform: ctx.platform, sessionId: ctx.sessionId }
      );
    });
    bot.on("command:error", (payload) => {
      const ctx = payload.ctx || {};
      const message = (payload.error && payload.error.message) || String(payload.error || "error");
      this._log(
        "error",
        `[${ctx.platform || "bot"}] ${ctx.prefix || this.prefix}${payload.command} failed: ${truncate(message, 200)}`,
        { platform: ctx.platform, sessionId: ctx.sessionId }
      );
    });
    bot.on("unknown", (payload) => {
      const ctx = (payload && payload.ctx) || {};
      this._log(
        "debug",
        `[${ctx.platform || "bot"}] unknown command ${ctx.prefix || this.prefix}${payload.command}`,
        { platform: ctx.platform, sessionId: ctx.sessionId }
      );
    });
    bot.on("bot:error", (payload) => {
      const message = (payload && payload.error && payload.error.message) || "unknown error";
      this._log("error", `bot error: ${truncate(message, 240)}`);
    });
    bot.on("commands:error", (payload) => {
      this._log(
        "error",
        `command load failed (${path.basename(String(payload.file || ""))}): ${truncate(payload.error, 200)}`
      );
    });
  }

  _log(level, message, meta = {}) {
    const entry = {
      seq: ++this._seq,
      ts: Date.now(),
      level,
      message: String(message)
    };
    if (meta.platform) entry.platform = meta.platform;
    if (meta.sessionId) entry.sessionId = meta.sessionId;
    this._logs.push(entry);
    if (this._logs.length > this._maxLogs) {
      this._logs.splice(0, this._logs.length - this._maxLogs);
    }
    const line = `[${new Date(entry.ts).toISOString()}] [${entry.level}] ${entry.message}`;
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
    return entry;
  }

  _handleStatus(data) {
    const sid = data && data.sessionId;
    const status = data && data.status;
    if (!sid || !status) return;
    const previous = this._statuses.get(sid);
    if (previous === status) return;
    this._statuses.set(sid, status);
    if (["online", "stopped", "destroyed", "failed", "logged_out"].includes(status)) {
      this._pairing.delete(sid);
    }
    if (status === "online") {
      this._log("success", `${sid} connected`, { sessionId: sid });
    } else if (status === "awaiting_auth") {
      this._log("info", `${sid} is awaiting pairing`, { sessionId: sid });
    } else if (status === "reconnecting" || status === "offline" || status === "logged_out") {
      this._log("warn", `${sid} is ${status}`, { sessionId: sid });
    } else if (status === "failed") {
      this._log(
        "error",
        `${sid} failed${data.error ? `: ${truncate(data.error, 200)}` : ""}`,
        { sessionId: sid }
      );
    } else if (status === "stopped") {
      this._log("info", `${sid} stopped`, { sessionId: sid });
    }
  }

  _handlePrepare(data) {
    const sid = data && data.sessionId;
    if (!sid) return;
    const display = data.display;
    if (display === "pairing") {
      const rawCode = (data.code && String(data.code).toUpperCase()) || extractPairingCode(data.message);
      const code = String(rawCode || "")
        .replace(/[^A-Z0-9]/g, "")
        .toUpperCase();
      if (!code) return;
      const formatted =
        (data.formatted && String(data.formatted).toUpperCase()) ||
        (code.match(/.{1,4}/g) || [code]).join("-");
      this._pairing.set(sid, {
        type: "pairing",
        code,
        formatted,
        updatedAt: Date.now()
      });
      this._log("info", `Pairing code for ${sid}: ${formatted}`, { sessionId: sid });
      return;
    }
    if (display === "paired") {
      this._log("success", `${sid} linked on phone — reconnecting...`, { sessionId: sid });
      return;
    }
    if (display === "qr" && data.qr) {
      const entry = {
        type: "qr",
        updatedAt: Date.now(),
        pending: true,
        qrDataUrl: null
      };
      this._pairing.set(sid, entry);
      Promise.resolve()
        .then(() => this.renderQr(String(data.qr)))
        .then((qrDataUrl) => {
          if (this._pairing.get(sid) !== entry) return;
          entry.qrDataUrl = qrDataUrl;
          entry.pending = false;
          this._log("info", `QR code ready for ${sid} — scan in WhatsApp → Linked devices`, {
            sessionId: sid
          });
        })
        .catch((error) => {
          if (this._pairing.get(sid) === entry) {
            entry.pending = false;
            entry.error = truncate((error && error.message) || String(error), 160);
          }
          this._log(
            "error",
            `QR code render failed for ${sid}: ${truncate((error && error.message) || error, 180)}`,
            { sessionId: sid }
          );
        });
    }
  }

  _saveMeta() {
    writeJsonAtomic(this._metaFile, this._meta);
  }

  _pruneMeta() {
    const active = new Set(this.bot.listSessions().map((session) => session.sessionId));
    let changed = false;
    for (const sessionId of Object.keys(this._meta.sessions)) {
      if (!active.has(sessionId)) {
        delete this._meta.sessions[sessionId];
        changed = true;
      }
    }
    if (changed) this._saveMeta();
  }

  async init() {
    if (this._initialized) return this;
    this._initialized = true;
    try {
      const loaded = this.bot.commands.load(this.commandsDir);
      this._log(
        "info",
        `Loaded ${loaded.commands} showcase command files across ${loaded.categories} categories`
      );
    } catch (error) {
      this._log("error", `Could not load commands: ${truncate((error && error.message) || error, 200)}`);
    }
    if (this._ownsBot) {
      try {
        const recovered = await this.bot.recover();
        if (recovered.recovered.length) {
          this._log("info", `Recovered sessions: ${recovered.recovered.join(", ")}`);
        }
        for (const failure of recovered.failed) {
          this._log(
            "error",
            `Could not recover ${failure.sessionId}: ${truncate(failure.error, 200)}`,
            { sessionId: failure.sessionId }
          );
        }
      } catch (error) {
        this._log("error", `Session recovery failed: ${truncate((error && error.message) || error, 200)}`);
      }
      this._pruneMeta();
      await this._syncPlatform(["telegram", "discord"], true);
    }
    return this;
  }

  async close() {
    try {
      if (this._ownsBot) await this.bot.shutdown();
    } catch {}
  }

  _requireSession(sessionId) {
    const info = this.bot.listSessions().find((session) => session.sessionId === sessionId);
    if (!info) throw new HttpError(404, `Session not found: ${sessionId}`);
    return info;
  }

  _sessionView(info) {
    const meta = this._meta.sessions[info.sessionId] || {};
    const pairing = this._pairing.get(info.sessionId) || null;
    return {
      ...info,
      identity: meta.identity || null,
      addedAt: meta.addedAt || null,
      mode: meta.mode || null,
      phone: meta.phone ? maskPhone(meta.phone) : null,
      pairing
    };
  }

  async _validate(platform, token) {
    try {
      return sanitizeIdentity(await this.validators[platform](token));
    } catch (error) {
      if (error instanceof HttpError) throw error;
      const message = (error && error.message) || String(error);
      throw new HttpError(400, `Could not verify the ${platform} token: ${truncate(message, 180)}`);
    }
  }

  async _syncPlatform(platforms, quiet = false) {
    const list = Array.isArray(platforms) ? platforms : [platforms];
    const all = this.bot.commands.registry.listCommands();
    const results = [];
    for (const platform of list) {
      for (const session of this.bot.listSessions()) {
        if (session.platform !== platform || session.status !== "online") continue;
        const adapter = this.bot.getSession(session.sessionId);
        if (!adapter || typeof adapter.syncCommands !== "function") continue;
        const commands = toSyncCommands(all, platform, {});
        try {
          const out = await adapter.syncCommands(commands, {});
          const count = out && typeof out.count === "number" ? out.count : commands.length;
          const warning = out && typeof out.warning === "string" ? out.warning : "";
          results.push({
            sessionId: session.sessionId,
            platform,
            ok: true,
            count,
            ...(warning ? { warning } : {})
          });
          this._log(
            "info",
            `Synced ${count} commands to ${session.sessionId}${
              out && out.scope === "guild" && out.guilds ? ` (${out.guilds} server${out.guilds === 1 ? "" : "s"})` : ""
            }`,
            {
              platform,
              sessionId: session.sessionId
            }
          );
          if (warning) {
            this._log("warn", `Command sync note for ${session.sessionId}: ${truncate(warning, 200)}`, {
              platform,
              sessionId: session.sessionId
            });
          }
        } catch (error) {
          const message = truncate((error && error.message) || String(error), 200);
          results.push({ sessionId: session.sessionId, platform, ok: false, error: message });
          this._log(
            quiet ? "warn" : "error",
            `Command sync failed for ${session.sessionId}: ${message}`,
            { platform, sessionId: session.sessionId }
          );
        }
      }
    }
    return results;
  }

  async addSession(input = {}) {
    const platform = String(input.platform || "").toLowerCase();
    if (!PLATFORMS.includes(platform)) {
      throw new HttpError(400, "Choose a valid platform: WhatsApp, Telegram or Discord");
    }
    const accountId = String(input.accountId || "").trim();
    if (!validateAccountId(accountId)) {
      throw new HttpError(
        400,
        "Account ID must be 1-128 characters using only letters, numbers, dots, dashes or underscores"
      );
    }
    const sessionId = `${platform}:${accountId}`;
    if (
      this.bot.listSessions().some((session) => session.sessionId === sessionId) ||
      this._meta.sessions[sessionId]
    ) {
      throw new HttpError(409, `Session ${sessionId} already exists. Use a different account ID.`);
    }

    if (platform === "telegram" || platform === "discord") {
      const token = String(input.token || "").trim();
      if (!token) throw new HttpError(400, `A ${platform} bot token is required`);
      if (/\s/.test(token)) throw new HttpError(400, "The bot token must not contain spaces");
      const identity = await this._validate(platform, token);
      try {
        if (platform === "telegram") await this.bot.telegramAdd({ accountId, token });
        else await this.bot.discordAdd({ accountId, token });
        await this.bot.start(sessionId);
      } catch (error) {
        try {
          await this.bot.destroy(sessionId);
        } catch {}
        throw new HttpError(
          400,
          `Could not start ${sessionId}: ${truncate((error && error.message) || error, 200)}`
        );
      }
      this._meta.sessions[sessionId] = {
        platform,
        accountId,
        addedAt: Date.now(),
        identity
      };
      this._saveMeta();
      this._log("info", `Added ${sessionId}${identity.username ? ` (@${identity.username})` : ""}`, {
        platform,
        sessionId
      });
      await this._syncPlatform([platform]);
      return this._sessionView(this._requireSession(sessionId));
    }

    const rawNumber = String(input.number || "").trim();
    const number = rawNumber.replace(/\D/g, "");
    if (rawNumber && (number.length < 6 || number.length > 15)) {
      throw new HttpError(
        400,
        "Enter a valid phone number with country code (digits only) or leave it empty for QR pairing"
      );
    }
    const pairing = number ? { state: true, number } : { state: false };
    try {
      await this.bot.whatsappAdd({
        accountId,
        pairing,
        online: true,
        presence: true,
        prefix: this.prefix
      });
      await this.bot.start(sessionId);
    } catch (error) {
      try {
        await this.bot.destroy(sessionId);
      } catch {}
      throw new HttpError(
        400,
        `Could not start ${sessionId}: ${truncate((error && error.message) || error, 200)}`
      );
    }
    this._meta.sessions[sessionId] = {
      platform,
      accountId,
      addedAt: Date.now(),
      mode: number ? "pairing" : "qr",
      ...(number ? { phone: number } : {})
    };
    this._saveMeta();
    this._log(
      "info",
      `Added ${sessionId} (${number ? "pairing code" : "QR code"} mode) — waiting for WhatsApp`,
      { platform, sessionId }
    );
    return this._sessionView(this._requireSession(sessionId));
  }

  async startSession(sessionId) {
    this._requireSession(sessionId);
    this._pairing.delete(sessionId);
    this._log("info", `Starting ${sessionId}...`, { sessionId });
    try {
      await this.bot.start(sessionId);
    } catch (error) {
      throw new HttpError(
        400,
        `Could not start ${sessionId}: ${truncate((error && error.message) || error, 200)}`
      );
    }
    const platform = sessionId.split(":")[0];
    if (platform === "telegram" || platform === "discord") await this._syncPlatform([platform]);
    return this._sessionView(this._requireSession(sessionId));
  }

  async stopSession(sessionId) {
    this._requireSession(sessionId);
    this._pairing.delete(sessionId);
    try {
      await this.bot.stop(sessionId);
    } catch (error) {
      throw new HttpError(
        400,
        `Could not stop ${sessionId}: ${truncate((error && error.message) || error, 200)}`
      );
    }
    return this._sessionView(this._requireSession(sessionId));
  }

  async restartSession(sessionId) {
    this._requireSession(sessionId);
    this._pairing.delete(sessionId);
    this._log("info", `Restarting ${sessionId}...`, { sessionId });
    try {
      await this.bot.restart(sessionId);
    } catch (error) {
      throw new HttpError(
        400,
        `Could not restart ${sessionId}: ${truncate((error && error.message) || error, 200)}`
      );
    }
    const platform = sessionId.split(":")[0];
    if (platform === "telegram" || platform === "discord") await this._syncPlatform([platform]);
    return this._sessionView(this._requireSession(sessionId));
  }

  async removeSession(sessionId) {
    const info = this._requireSession(sessionId);
    try {
      await this.bot.destroy(sessionId);
    } catch (error) {
      throw new HttpError(
        400,
        `Could not remove ${sessionId}: ${truncate((error && error.message) || error, 200)}`
      );
    }
    delete this._meta.sessions[sessionId];
    this._pairing.delete(sessionId);
    this._statuses.delete(sessionId);
    this._saveMeta();
    this._log("info", `Removed ${info.sessionId} and its saved credentials`, {
      platform: info.platform,
      sessionId
    });
    return { removed: true, sessionId };
  }

  async syncCommands() {
    return this._syncPlatform(["telegram", "discord"]);
  }

  getState(options = {}) {
    const health = this.bot.health();
    const sessions = this.bot.listSessions().map((info) => this._sessionView(info));
    const platforms = {};
    for (const platform of PLATFORMS) {
      const list = sessions.filter((session) => session.platform === platform);
      platforms[platform] = {
        total: list.length,
        online: list.filter((session) => session.status === "online").length,
        awaiting: list.filter((session) => session.status === "awaiting_auth").length
      };
    }

    const commands = [];
    for (const category of this.bot.commands.registry.listCategories()) {
      for (const command of category.commands) {
        if (!command || command.hidden) continue;
        const platformList = command.platform
          ? Array.isArray(command.platform)
            ? command.platform
            : [command.platform]
          : ["all"];
        commands.push({
          name: command.name,
          aliases: Array.isArray(command.aliases) ? command.aliases : [],
          description: command.description || "",
          usage: command.usage || "",
          category: category.category,
          ownerOnly: !!command.ownerOnly,
          cooldown: Number(command.cooldown) || 0,
          platforms: platformList,
          options: (Array.isArray(command.options) ? command.options : []).map((option) => ({
            name: option.name,
            description: option.description || "",
            type: typeof option.type === "string" ? option.type : "string",
            required: !!option.required
          }))
        });
      }
    }

    const since = Math.max(0, Math.floor(Number(options.since) || 0));
    const logs =
      since > 0 && since <= this._seq
        ? this._logs.filter((entry) => entry.seq > since)
        : this._logs.slice();

    return {
      now: Date.now(),
      version: SDK_VERSION,
      prefix: this.prefix,
      health: {
        ok: health.ok,
        status: health.status,
        uptimeMs: health.uptimeMs,
        memory: health.memory,
        totals: {
          sessions: health.sessions.total,
          online: health.sessions.online,
          commands: health.commands.total,
          categories: health.commands.categories
        },
        metrics: health.metrics
      },
      platforms,
      sessions,
      commands,
      logs,
      lastSeq: this._seq
    };
  }
}

module.exports = {
  ShowcaseManager,
  HttpError,
  PLATFORMS,
  defaultValidateTelegram,
  defaultValidateDiscord,
  defaultRenderQr
};
