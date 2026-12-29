import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import chokidar from "chokidar";
import syntaxError from "syntax-error";
import qrcode from "qrcode-terminal";
import { serializeM } from "./serialize.js";
import * as WA from "../sdk/whatsapp.js";
import { freshRequire, need, needAsync } from "../sdk/loader.js";
import { getProxyAgent } from "../sdk/common/proxy.js";
import { boundedSet } from "../sdk/common/lru.js";
import { createFolderAuthState } from "./auth.js";

let cachedBaileys: Promise<any> | null = null;
let downloadCounter = 0;

async function baileys(): Promise<any> {
  if (!cachedBaileys) {
    cachedBaileys = (async () => {
      try {
        return need("@whiskeysockets/baileys");
      } catch {
        return needAsync("baileys");
      }
    })();
  }
  return cachedBaileys;
}

function loadConfigFile(): Record<string, any> {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.cwd(), "config.json"), "utf8"));
  } catch {
    return {};
  }
}

const PLUGIN_EXTENSIONS = new Set([".js", ".cjs"]);
const MAX_PLUGIN_FILE_SIZE = 2 * 1024 * 1024;

function isPluginFileName(name: string): boolean {
  if (!name || name.startsWith(".") || name.startsWith("#") || name.endsWith("~") || name.endsWith(".swp")) {
    return false;
  }
  return PLUGIN_EXTENSIONS.has(path.extname(name).toLowerCase());
}

function pluginHasName(pl: ConnectionPlugin): boolean {
  const names = (pl.names as unknown) ?? pl.command ?? pl.name;
  if (Array.isArray(names)) return names.some((n) => typeof n === "string" && n.trim().length > 0);
  return typeof names === "string" && names.trim().length > 0;
}

const FORWARD_EVENTS = [
  "messages.update",
  "message-receipt.update",
  "messages.reaction",
  "presence.update",
  "chats.update",
  "contacts.update",
  "groups.update",
  "group-participants.update",
  "group.join-request",
  "blocklist.set",
  "blocklist.update",
  "call"
];

export interface PairingOptions {
  state?: boolean;
  number?: string;
  code?: string;
}

export interface ConnectionOptions {
  plugins_dir?: string;
  /** Set false to disable the legacy plugin loader (used by the modern adapter). */
  load_plugins?: boolean;
  session_dir?: string;
  online?: boolean;
  presence?: boolean | Record<string, unknown>;
  pairing?: PairingOptions;
  browser?: unknown;
  version?: unknown;
  syncFullHistory?: boolean;
  prefix?: string;
  bot?: ((id: string) => boolean) | null;
  /** Proxy URL for the Baileys socket and its HTTP requests (media, previews). */
  proxy?: string;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  /** Synchronous guard run before credential/auth state writes. */
  writeGuard?: () => void;
  [key: string]: unknown;
}

export interface ConnectionPlugin {
  run?: (m: any, ctx: any) => Promise<unknown> | unknown;
  command?: string | string[];
  name?: string;
  [key: string]: unknown;
}

export class Connection extends EventEmitter {
  opts: ConnectionOptions;
  extra: Record<string, unknown>;
  config: Record<string, any>;
  prefix: string;
  sock: any = null;
  /** Kept for compatibility; Baileys no longer ships an in-memory store. */
  store: any = null;
  messageCache = new Map<string, unknown>();
  plugins = new Map<string, ConnectionPlugin>();
  private closed = false;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempts = 0;
  private reconnectBaseMs = 1000;
  private reconnectMaxMs = 30000;
  private connecting: Promise<unknown> | null = null;
  private watcher: any = null;
  private handshakeReady = false;

  constructor(opts: ConnectionOptions = {}, extra: Record<string, unknown> = {}) {
    super();
    this.opts = Object.assign(
      {
        plugins_dir: "plugins",
        session_dir: "./session-legacy",
        online: false,
        presence: false,
        pairing: { state: false, number: "" },
        browser: null,
        version: null,
        syncFullHistory: false
      },
      opts
    );
    this.extra = extra || {};
    this.config = loadConfigFile();
    this.prefix = (opts.prefix as string) || this.config.prefix || ".";
    if (Number(opts.reconnectBaseMs) > 0) this.reconnectBaseMs = Number(opts.reconnectBaseMs);
    if (Number(opts.reconnectMaxMs) > 0) this.reconnectMaxMs = Number(opts.reconnectMaxMs);
  }

  pluginDir(): string {
    const d = (this.opts.plugins_dir as string) || "plugins";
    return path.isAbsolute(d) ? d : path.join(process.cwd(), d);
  }

  matchCommand(plugin: ConnectionPlugin, command: string): boolean {
    const names = (plugin as any).names || plugin.command || plugin.name || [];
    const list = Array.isArray(names) ? names : [names];
    return list.some((n) => String(n).toLowerCase() === String(command).toLowerCase());
  }

  private safePluginPath(full: string): string | null {
    const root = path.resolve(this.pluginDir());
    const target = path.resolve(full);
    const rel = path.relative(root, target);
    if (rel.startsWith("..") || path.isAbsolute(rel)) return null;
    try {
      const lstat = fs.lstatSync(target);
      if (lstat.isSymbolicLink()) {
        const realRoot = fs.realpathSync(root);
        const realFile = fs.realpathSync(target);
        const realRel = path.relative(realRoot, realFile);
        if (realRel.startsWith("..") || path.isAbsolute(realRel)) return null;
      }
      const stat = fs.statSync(target);
      if (!stat.isFile() || stat.size > MAX_PLUGIN_FILE_SIZE) return null;
      return target;
    } catch {
      return null;
    }
  }

  loadPluginFile(full: string): void {
    if (!isPluginFileName(path.basename(full))) return;
    const target = this.safePluginPath(full);
    if (!target) {
      this.emitError({ message: "Plugin rejected (invalid path, symlink or too large): " + path.basename(full) });
      return;
    }
    try {
      const src = fs.readFileSync(target, "utf8");
      const err = syntaxError(src, target);
      if (err) {
        this.emitError({ message: "Plugin syntax error " + path.basename(target) + ": " + err.message });
        return;
      }
      const loaded = freshRequire(target) as ConnectionPlugin;
      const pl = ((loaded as any).whatsapp || (loaded as any).wa || loaded) as ConnectionPlugin;
      if (!pl || typeof pl !== "object" || typeof pl.run !== "function" || !pluginHasName(pl)) {
        this.emitError({
          message: "Plugin invalid " + path.basename(target) + ": expected a run() handler and a command name"
        });
        return;
      }
      this.plugins.set(target, pl);
    } catch (e: any) {
      this.emitError({ message: "Plugin load failed " + path.basename(target) + ": " + ((e && e.message) || e) });
    }
  }

  loadPlugins(): void {
    const dir = this.pluginDir();
    let files: string[];
    try {
      files = fs
        .readdirSync(dir)
        .filter((f) => isPluginFileName(f))
        .sort()
        .map((f) => path.join(dir, f));
    } catch {
      return;
    }
    for (const f of files) this.loadPluginFile(f);
    const keep = new Set(files.map((f) => path.resolve(f)));
    for (const key of [...this.plugins.keys()]) {
      if (!keep.has(path.resolve(key))) this.plugins.delete(key);
    }
    try {
      if (!this.watcher) {
        this.watcher = chokidar.watch(dir, {
          ignoreInitial: true,
          ignorePermissionErrors: true,
          awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 20 }
        });
        this.watcher.on("add", (f: string) => {
          if (isPluginFileName(f)) this.loadPluginFile(f);
        });
        this.watcher.on("change", (f: string) => {
          if (isPluginFileName(f)) this.loadPluginFile(f);
        });
        this.watcher.on("unlink", (f: string) => this.plugins.delete(path.resolve(f)));
        this.watcher.on("error", (error: unknown) =>
          this.emitError({ message: "Plugin watcher error: " + String((error as any)?.message || error) })
        );
        this.watcher.on("ready", () => {
          try {
            const current = fs.readdirSync(dir).filter((f) => isPluginFileName(f)).map((f) => path.join(dir, f));
            for (const f of current) {
              if (!this.plugins.has(path.resolve(f))) this.loadPluginFile(f);
            }
          } catch {}
        });
      }
    } catch {  }
  }

  parseCommand(text: unknown): { command: string; args: string[] } | null {
    const t = String(text || "");
    if (!t.startsWith(this.prefix)) return null;
    const parts = t.slice(this.prefix.length).trim().split(/\s+/);
    if (!parts[0]) return null;
    return { command: parts[0].toLowerCase(), args: parts.slice(1) };
  }

  private emitError(data: unknown): void {
    if (this.listenerCount("error") > 0) {
      try { this.emit("error", data); } catch {}
      return;
    }
    try {
      const msg = (data as any)?.message || data;
      console.error("[SDK] " + String(msg));
    } catch {}
  }

  private waLogLevel(): string {
    const configured = (this.opts as any).logLevel || process.env.BAILEYS_LOG_LEVEL || "silent";
    return String(configured || "silent");
  }

  private traceEvent(label: string, payload: Record<string, unknown>): void {
    if (this.waLogLevel() === "silent") return;
    try {
      console.log(`[WA ${label}] ${JSON.stringify(payload)}`);
    } catch {}
  }

  async connect(): Promise<unknown> {
    if (this.connecting) return this.connecting;
    if (this.sock && !this.closed) {
      try {
        const ws: any = (this.sock as any).ws;
        const dead =
          ws && (ws.isClosed === true || (typeof ws.readyState === "number" && ws.readyState === 3));
        if (!dead) return this.sock;
      } catch {
        return this.sock;
      }
    }
    this.closed = false;
    this.connecting = this.link().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async link(): Promise<unknown> {
    const B = await baileys();
    try {
      if (this.sock) {
        if (this.sock.ev && typeof this.sock.ev.removeAllListeners === "function") this.sock.ev.removeAllListeners();
        if (this.sock.ws && typeof this.sock.ws.close === "function") this.sock.ws.close();
      }
    } catch {}
    this.sock = null;
    this.handshakeReady = false;
    const pino = need("pino");
    const sessionDir = this.opts.session_dir;
    let state: any;
    let saveCreds: () => Promise<void>;
    if (typeof sessionDir === "string") {
      const auth = await createFolderAuthState(
        sessionDir,
        B,
        typeof this.opts.writeGuard === "function"
          ? { assertWritable: this.opts.writeGuard as () => void }
          : {}
      );
      state = auth.state;
      saveCreds = auth.saveCreds;
    } else if (sessionDir && (sessionDir as any).state && (sessionDir as any).state.creds) {
      // AuthHandle returned by auth.createAuthState(): use its state + saveCreds.
      state = (sessionDir as any).state;
      saveCreds = (sessionDir as any).saveCreds || (async () => {});
    } else if (sessionDir && (sessionDir as any).creds) {
      state = sessionDir;
      saveCreds = (sessionDir as any).saveCreds || (async () => {});
    } else {
      throw new Error("session_dir must be a path string or an auth state object.");
    }
    let version = this.opts.version;
    if (!version) {
      try {
        version = (await B.fetchLatestBaileysVersion()).version;
      } catch {
        version = undefined;
      }
    }
    const cache = (() => {
      try {
        const NodeCache = need("@cacheable/node-cache").NodeCache || need("@cacheable/node-cache");
        return new NodeCache({ stdTTL: 60 });
      } catch {
        return new Map();
      }
    })();
    const groupCache = (() => {
      try {
        const NodeCache = need("@cacheable/node-cache").NodeCache || need("@cacheable/node-cache");
        return new NodeCache({ stdTTL: 300, useClones: false });
      } catch {
        return null;
      }
    })();
    const messageCache = this.messageCache;
    const rememberMessage = (raw: any) => {
      try {
        const id = raw && raw.key && raw.key.id;
        if (!id) return;
        boundedSet(messageCache, String(id), raw, 1000);
      } catch {  }
    };
    const proxyAgent = getProxyAgent(
      "https://web.whatsapp.com",
      this.opts.proxy ? { proxy: String(this.opts.proxy) } : {}
    );
    const makeSocket = typeof B.makeWASocket === "function" ? B.makeWASocket : B.default;
    if (typeof makeSocket !== "function") throw new Error("Baileys makeWASocket is not available.");
    const sock = makeSocket(
      Object.assign(
        {
          version,
          logger: pino({ level: this.waLogLevel() }),
          browser: this.opts.browser || (B.Browsers ? B.Browsers.macOS("Firefox") : ["Mac OS", "Firefox", "14.4.1"]),
          auth: {
            creds: state.creds,
            keys: B.makeCacheableSignalKeyStore ? B.makeCacheableSignalKeyStore(state.keys, pino({ level: "silent" })) : state.keys
          },
          markOnlineOnConnect: !!this.opts.online,
          syncFullHistory: !!this.opts.syncFullHistory,
          ...(proxyAgent ? { agent: proxyAgent, fetchAgent: proxyAgent } : {}),
          msgRetryCounterCache: cache,
          cachedGroupMetadata: groupCache
            ? async (jid: string) => {
                try {
                  const hit = groupCache.get(jid);
                  if (hit) return hit;
                  const meta = await sock.groupMetadata(jid);
                  if (meta) groupCache.set(jid, meta);
                  return meta;
                } catch {
                  return undefined;
                }
              }
            : undefined,
          getMessage: async (key: any) => {
            try {
              const id = key && key.id;
              const cached: any = id ? messageCache.get(id) : undefined;
              if (cached && typeof cached === "object" && "message" in cached) return cached.message;
              return cached;
            } catch {  }
            return undefined;
          }
        },
        this.extra
      )
    );
    if (this.closed) {
      try {
        if (sock.ws) sock.ws.close();
      } catch {  }
      return;
    }
    this.sock = sock;
    this.store = null;
    this.extendSock(sock, B);
    sock.ev.on("creds.update", () => {
      // Baileys does not await this listener; report persistence failures
      // instead of turning them into unhandled promise rejections.
      Promise.resolve()
        .then(() => saveCreds())
        .catch((error: any) => {
          this.emitError({ message: "Failed to save credentials: " + ((error && error.message) || error) });
        });
    });
    sock.ev.on("creds.update", (update: any) => {
      try {
        const creds = update || {};
        this.traceEvent("creds.update", {
          registered: creds.registered === true,
          hasMe: !!(creds.me && creds.me.id),
          hasAccount: !!creds.account,
          signalIdentities: Array.isArray(creds.signalIdentities) ? creds.signalIdentities.length : 0,
          hasPairingCode: !!creds.pairingCode
        });
      } catch {}
    });
    for (const ev of FORWARD_EVENTS) {
      sock.ev.on(ev, (data: unknown) => {
        try {
          this.emit("baileys:" + ev, data);
        } catch {  }
      });
    }
    sock.ev.on("call", (data: unknown) => {
      try {
        this.emit("call", data);
      } catch {  }
    });
    sock.ev.on("connection.update", (update: unknown) => {
      this.onConnectionUpdate(update, B, state).catch((e: any) => {
        this.emitError({ message: "connection.update: " + ((e && e.message) || e) });
      });
    });
    sock.ev.on("messages.upsert", ({ messages, type }: any) => {
      for (const raw of messages || []) rememberMessage(raw);
      if (type !== "notify") return;
      if (!Array.isArray(messages)) return;
      for (const raw of messages) {
        try {
          this.handleMessage(raw).catch((e: any) => {
            this.emitError({ message: "handleMessage: " + ((e && e.message) || e) });
          });
        } catch (e: any) {
          this.emitError({ message: "handleMessage: " + ((e && e.message) || e) });
        }
      }
    });
    sock.ev.on("messages.update", (updates: unknown) => {
      try {
        this.emit("messages.update", updates);
      } catch {  }
    });
    sock.ev.on("group-participants.update", (u: any) => {
      try {
        this.onGroupParticipants(u);
      } catch (e: any) {
        this.emitError({ message: "group-participants.update: " + ((e && e.message) || e) });
      }
    });
    sock.ev.on("groups.update", (updates: any[]) => {
      if (!Array.isArray(updates)) return;
      for (const u of updates) {
        try {
          if (u && u.id && groupCache) groupCache.set(u.id, u);
        } catch {  }
        this.onGroupsUpdate(u);
      }
    });
    if (this.opts.load_plugins !== false) this.loadPlugins();
    this.emit("prepare", { display: "prepare", message: "Session ready, plugins loaded." });
    this.maybePairing(sock, state).catch((e: any) => {
      this.emitError({ message: "Pairing failed: " + ((e && e.message) || e) });
    });
    return sock;
  }

  private wantsPairingCode(): boolean {
    const p = (this.opts.pairing || {}) as PairingOptions;
    const creds = this.sock && (this.sock as any).authState && (this.sock as any).authState.creds;
    return !!(p.state && !(creds && creds.registered) && String(p.number || "").replace(/\D/g, ""));
  }

  private waitForPairingReady(sock: any): Promise<void> {
    return new Promise((resolve) => {
      if (this.handshakeReady) return resolve();
      let done = false;
      function finish() {
        if (done) return;
        done = true;
        try {
          if (sock.ev && typeof sock.ev.off === "function") sock.ev.off("connection.update", onUpdate);
          else if (sock.ev && typeof sock.ev.removeListener === "function") {
            sock.ev.removeListener("connection.update", onUpdate);
          }
        } catch {}
        clearTimeout(timer);
        resolve();
      }
      function onUpdate(update: any) {
        if (!update) return;
        if (update.qr || update.connection === "open" || update.connection === "close") finish();
      }
      const timer = setTimeout(finish, 10000);
      try {
        sock.ev.on("connection.update", onUpdate);
      } catch {
        finish();
      }
    });
  }

  async maybePairing(sock: any, state: any): Promise<void> {
    const p = (this.opts.pairing || {}) as PairingOptions;
    if (!p.state || (state.creds && state.creds.registered)) return;
    const number = String(p.number || "").replace(/\D/g, "");
    if (!number) {
      this.emitError({ message: "pairing.state is true but pairing.number is empty." });
      return;
    }
    // The server's pair-device/QR frame means the Noise handshake is complete.
    // Calling requestPairingCode earlier sends the IQ before transport is ready.
    await this.waitForPairingReady(sock);
    if (this.closed || this.sock !== sock) return;
    for (let i = 1; i <= 5; i++) {
      if (this.closed || this.sock !== sock) return;
      try {
        const rawCode = await sock.requestPairingCode(number, p.code || undefined);
        if (this.closed || this.sock !== sock) return;
        const code = String(rawCode || "").toUpperCase();
        const formatted = code.match(/.{1,4}/g)?.join("-") || code;
        this.traceEvent("pairing-code", { ok: true, attempt: i, hasCode: !!code });
        this.emit("prepare", {
          display: "pairing",
          message: "Pairing code: " + formatted,
          code,
          formatted,
          number
        });
        return;
      } catch (e: any) {
        if (this.closed || this.sock !== sock) return;
        const detail = (e && e.message) || String(e);
        this.traceEvent("pairing-code", { ok: false, attempt: i, error: detail.slice(0, 200) });
        if (i === 5) this.emitError({ message: "Pairing failed: " + detail });
        else await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  async onConnectionUpdate(update: any, B: any, _state: unknown): Promise<void> {
    void _state;
    const { connection, lastDisconnect, qr, isNewLogin } = update || {};
    this.traceEvent("connection.update", {
      connection: connection || null,
      isNewLogin: !!isNewLogin,
      hasQr: !!qr,
      code: lastDisconnect?.error?.output?.statusCode ?? null,
      error: lastDisconnect?.error?.message || null,
      passkeyRequired: !!(update && (update as any).passkeyRequired)
    });
    if (update && (update as any).passkeyRequired) {
      this.emitError({
        message:
          "WhatsApp requested a passkey confirmation to link this device; passkey linking is not supported by Baileys yet."
      });
    }
    if (isNewLogin) {
      this.emit("prepare", {
        display: "paired",
        message: "Device linked — reconnecting with the new credentials..."
      });
    }
    if (qr) {
      this.handshakeReady = true;
      if (!this.wantsPairingCode()) {
        try {
          qrcode.generate(qr, { small: true });
        } catch {  }
        this.emit("prepare", { display: "qr", message: "Scan the QR code above.", qr });
      }
    }
    if (connection === "open") {
      this.handshakeReady = true;
      this.reconnectAttempts = 0;
      if (this.reconnectTimer) {
        clearTimeout(this.reconnectTimer);
        this.reconnectTimer = null;
      }
      try {
        if (this.opts.presence && this.sock) await this.sock.sendPresenceUpdate("available");
      } catch {  }
      this.emit("connect", { display: "connect", message: "WhatsApp connected." });
    }
    if (connection === "close") {
      const code = lastDisconnect?.error?.output?.statusCode;
      if (code === (B.DisconnectReason && B.DisconnectReason.loggedOut)) {
        this.sock = null;
        this.emitError({ message: "Logged out. Delete session_dir and scan again." });
        return;
      }
      if (this.closed) return;
      this.sock = null;
      this.handshakeReady = false;
      this.reconnectAttempts += 1;
      const delay = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * 2 ** (this.reconnectAttempts - 1)) + Math.floor(Math.random() * 500);
      this.emit("reconnecting", { display: "reconnecting", message: `Connection closed (${code || "?"}). Retry ${this.reconnectAttempts} in ${delay}ms.` });
      if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
      this.reconnectTimer = setTimeout(() => {
        this.connect().catch((e: any) => {
          this.emitError({ message: "Reconnect failed: " + ((e && e.message) || e) });
        });
      }, delay);
    }
  }

  onGroupParticipants(u: any): void {
    const map: Record<string, string> = { add: "group.add", remove: "group.remove", promote: "group.promote", demote: "group.demote" };
    const ev = map[u.action];
    if (!ev) return;
    for (const member of u.participants || []) {
      try {
        this.emit(ev, { action: u.action, jid: u.id, author: u.author, member });
      } catch {  }
    }
  }

  onGroupsUpdate(u: any): void {
    const emit = (ev: string, extra: unknown) => {
      try {
        this.emit(ev, Object.assign({ jid: u.id }, extra));
      } catch {  }
    };
    if (u.subject) emit("group.subject", { subject: u.subject });
    if (u.desc !== undefined) emit("group.desc", { desc: u.desc });
    if (u.announce !== undefined) emit("group.announce", { announce: u.announce });
    if (u.restrict !== undefined) emit("group.restrict", { restrict: u.restrict });
    if (u.memberAddMode !== undefined) emit("group.memberAddMode", { mode: u.memberAddMode });
    if (u.joinApprovalMode !== undefined) emit("group.joinApprovalMode", { mode: u.joinApprovalMode });
  }

  botFn(): ((id: string) => boolean) | null {
    const b = this.opts.bot;
    if (typeof b === "function") return b as (id: string) => boolean;
    return null;
  }

  serializeCtx(): Record<string, unknown> {
    return {
      store: this.store,
      botFn: this.botFn(),
      emit: (ev: string, data: unknown) => {
        try {
          this.emit(ev, data);
        } catch {  }
      }
    };
  }

  isOwnNoise(m: any): boolean {
    if (!m) return true;
    if (m.isBaileys) return true;
    const chat = String(m.chat || "");
    const sender = String(m.sender || "");
    if (/@(newsletter|broadcast)/i.test(chat) || /@(newsletter|broadcast)/i.test(sender)) return true;
    if (chat === "status@broadcast") return true;
    return false;
  }

  async handleMessage(raw: unknown): Promise<void> {
    const m = await serializeM(this.sock, raw, this.serializeCtx());
    if (!m || !m.message) return;
    if (this.isOwnNoise(m)) return;
    const parsed = this.parseCommand(m.text);
    const payload = { m, command: (parsed && parsed.command) || "", args: (parsed && parsed.args) || [], isCommand: !!parsed };
    if (parsed) {
      m.command = parsed.command;
      m.args = parsed.args;
      m.isCommand = true;
    } else {
      m.isCommand = false;
    }
    try {
      this.emit("import", payload);
    } catch {  }
    if (!parsed) {
      if (m.tapId) await this.runTapCommand(m, m.tapId);
      return;
    }
    for (const pl of this.plugins.values()) {
      if (!this.matchCommand(pl, parsed.command)) continue;
      try {
        await pl.run?.(m, { conn: this, args: parsed.args, command: parsed.command });
      } catch (e: any) {
        this.emitError({ message: "Plugin " + parsed.command + ": " + ((e && e.message) || e) });
      }
    }
  }

  async runTapCommand(m: any, tapId: string): Promise<boolean> {
    m.command = tapId;
    m.args = [];
    m.isCommand = true;
    let ran = false;
    for (const pl of this.plugins.values()) {
      if (!this.matchCommand(pl, tapId)) continue;
      ran = true;
      try {
        await pl.run?.(m, { conn: this, args: [], command: tapId });
      } catch (e: any) {
        this.emitError({ message: "Plugin " + tapId + ": " + ((e && e.message) || e) });
      }
    }
    return ran;
  }

  extendSock(sock: any, B: any): void {
    // Expose the configured proxy to v1 senders/helpers so media they fetch
    // directly uses the same proxy as the Baileys socket.
    if (typeof this.opts.proxy === "string" && this.opts.proxy) sock.proxy = this.opts.proxy;
    sock.decodeJid = (jid: string) => {
      try {
        if (!jid) return jid;
        if (B.jidNormalizedUser) return B.jidNormalizedUser(jid);
        if (B.jidDecode) {
          const d = B.jidDecode(jid);
          if (d && d.user) return d.user + "@" + (d.server || "s.whatsapp.net");
        }
      } catch {  }
      return jid;
    };
    sock.getName = (jid: string) => {
      if (!jid) return "";
      return (B.jidDecode && B.jidDecode(jid)?.user) || String(jid).split("@")[0];
    };
    sock.downloadM = async (msg: unknown, type: string, save?: string | boolean) => {
      const stream = await B.downloadContentFromMessage(msg, type);
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk as Buffer);
      const buf = Buffer.concat(chunks);
      if (save) {
        const out = typeof save === "string" ? save : path.join(os.tmpdir(), `dl_${Date.now()}_${++downloadCounter}_${Math.random().toString(16).slice(2, 8)}`);
        await fs.promises.writeFile(out, buf);
        return out;
      }
      return buf;
    };
    sock.reply = (jid: string, text: unknown, quoted?: unknown, options?: Record<string, unknown>) =>
      sock.sendMessage(jid, Object.assign({ text: String(text == null ? "" : text) }, options), quoted ? { quoted } : {});
    sock.sendFile = (jid: string, file: unknown, filename?: string, caption?: string, quoted?: unknown) => WA.file(sock, jid, file, filename, caption, quoted);
    sock.copyNForward = (jid: string, msg: unknown, force?: boolean, options?: Record<string, unknown>) =>
      sock.sendMessage(jid, Object.assign({ forward: msg, forceForward: force !== false }, options || {}));
    sock.forwardMessage = (jid: string, msg: unknown, force?: boolean) => sock.copyNForward(jid, msg, force === true);
    sock.cMod = (jid: string, msg: unknown, text: string, _sender: unknown, options?: Record<string, unknown>) =>
      sock.sendMessage(jid, Object.assign({ forward: msg, caption: text || undefined }, options || {}));
  }

  get conn(): any {
    return this.sock;
  }

  private requireSock(): any {
    if (!this.sock) throw new Error("WhatsApp not connected");
    return this.sock;
  }

  async sendMessage(jid: string, content: unknown, options?: unknown): Promise<unknown> {
    if (!this.sock || typeof this.sock.sendMessage !== "function") {
      throw new Error("WhatsApp not connected");
    }
    // Baileys expects a content object; a bare string throws when it checks
    // message properties. Normalize string input to `{ text }`.
    const payload = typeof content === "string" ? { text: content } : content;
    return this.sock.sendMessage(jid, payload, (options || {}) as object);
  }

  async reply(jid: string, text: unknown, quoted?: unknown): Promise<unknown> {
    if (!this.sock || typeof this.sock.reply !== "function") {
      throw new Error("WhatsApp not connected");
    }
    return this.sock.reply(jid, text, quoted);
  }

  async sendPoll(jid: string, question: string, opts: string[] | { options?: string[] }, quoted?: unknown): Promise<unknown> {
    const o = Array.isArray(opts) ? { options: opts } : opts || {};
    return WA.poll(this.requireSock(), jid, question, o.options || [], quoted);
  }

  async sendMessageModify(jid: string, text: unknown, quoted?: unknown, preview: Record<string, any> = {}): Promise<unknown> {
    const content: Record<string, unknown> = { text: String(text == null ? "" : text) };
    if (preview.url || preview.title) {
      content.linkPreview = {
        head: preview.title || "",
        body: preview.body || "",
        thumbnail: preview.thumbnail,
        url: preview.url || ""
      };
    }
    return this.requireSock().sendMessage(jid, content, quoted ? { quoted } : {});
  }

  async sendFile(jid: string, src: unknown, filename?: string, caption?: string, quoted?: unknown): Promise<unknown> {
    return WA.file(this.requireSock(), jid, src, filename, caption, quoted);
  }

  async sendSticker(jid: string, bufOrPath: Buffer, quoted?: unknown, meta?: { packname?: string; author?: string }): Promise<unknown> {
    return WA.sticker(this.requireSock(), jid, bufOrPath, quoted, meta);
  }

  async groupStatus(jid: string, content: unknown): Promise<unknown> {
    if (!this.sock || typeof this.sock.sendMessage !== "function") {
      throw new Error("WhatsApp not connected");
    }
    const payload = typeof content === "string" ? { text: content } : content;
    return this.sock.sendMessage("status@broadcast", payload, {});
  }

  async sendReact(jid: string, key: unknown, emoji?: string): Promise<unknown> {
    return this.requireSock().sendMessage(jid, { react: { text: String(emoji || ""), key } });
  }

  async rejectCall(callId: string, callFrom: string): Promise<unknown> {
    return WA.rejectCall(this.requireSock(), callId, callFrom);
  }

  watchCalls(fn: (call: any) => void): unknown {
    return WA.watchCalls(this.requireSock(), fn);
  }

  async sendContact(jid: string, name: string, number: string, quoted?: unknown): Promise<unknown> {
    const num = String(number || name || "").replace(/\D/g, "");
    const display = String(name || num);
    const vcard = "BEGIN:VCARD\nVERSION:3.0\nFN:" + display + "\nTEL;type=CELL;type=VOICE;waid=" + num + ":+" + num + "\nEND:VCARD";
    return this.requireSock().sendMessage(
      jid,
      { contacts: { displayName: display, contacts: [{ vcard }] } },
      quoted ? { quoted } : {}
    );
  }

  async sendLinkPreview(jid: string, text: unknown, quoted?: unknown, preview?: Record<string, any>): Promise<unknown> {
    return this.sendMessageModify(jid, text, quoted, preview);
  }

  async sendPtv(jid: string, src: unknown, quoted?: unknown, caption?: string): Promise<unknown> {
    const content: Record<string, unknown> = { video: src, ptv: true, gifPlayback: false };
    if (caption) content.caption = String(caption);
    return this.requireSock().sendMessage(jid, content, quoted ? { quoted } : {});
  }

  async sendAlbumMessage(jid: string, items: any[], quoted?: unknown): Promise<unknown[]> {
    const out: unknown[] = [];
    for (const it of items || []) {
      out.push(await WA.file(this.requireSock(), jid, it.src || it, it.filename, it.caption, quoted));
    }
    return out;
  }

  async sendProgress(jid: string, text: unknown, steps: string[], quoted?: unknown): Promise<unknown> {
    steps = steps || [];
    const sock = this.requireSock();
    let key = await sock.sendMessage(jid, { text: String(text) }, quoted ? { quoted } : {});
    for (const s of steps) {
      await new Promise((r) => setTimeout(r, 800));
      try {
        key = await sock.sendMessage(jid, { text: String(s), edit: key.key });
      } catch {  }
    }
    return key;
  }

  async replyAI(jid: string, text: unknown, quoted?: unknown): Promise<unknown> {
    return this.reply(jid, text, quoted);
  }

  async copyNForward(jid: string, msg: unknown, force?: boolean, options?: Record<string, unknown>): Promise<unknown> {
    return this.requireSock().copyNForward(jid, msg, force, options);
  }

  async forward(jid: string, msg: unknown, force = true, options?: Record<string, unknown>): Promise<unknown> {
    return WA.forward(this.requireSock(), jid, msg, force, options);
  }

  async downloadMediaMessage(msg: unknown, kind?: string): Promise<Buffer> {
    return WA.download(msg, kind || "buffer", this.requireSock(), msg);
  }

  getCachedMessage(key: any): unknown {
    try {
      const id = key && (typeof key === "string" ? key : key.id);
      if (id) return this.messageCache.get(id);
    } catch {  }
    return undefined;
  }

  watchPoll(fn: (key: any, tally: unknown, updates: unknown[]) => void): void {
    WA.watchPoll(this.requireSock(), async (key: any) => this.getCachedMessage(key), fn);
  }

  async groupAdmin(chat: string, action: WA.GroupAdminAction, users: string | string[]): Promise<unknown> {
    return WA.groupAdmin(this.requireSock(), chat, action, users);
  }

  async groupApprove(chat: string, users: string | string[], approve = true): Promise<unknown> {
    return WA.groupApprove(this.requireSock(), chat, users, approve);
  }

  async broadcast(jids: string[], content: (jid: string) => unknown, gapMs?: number): Promise<WA.BroadcastResult[]> {
    return WA.broadcast(this.requireSock(), jids, content, gapMs);
  }

  async typing(chat: string, action?: WA.PresenceAction, ms?: number): Promise<unknown> {
    return WA.typing(this.requireSock(), chat, action, ms);
  }

  async sendButtons(jid: string, text: unknown, list: WA.ButtonInput[], footer?: string | null, quoted?: any, media?: WA.ButtonMedia, flow?: { messageParamsJson?: string }): Promise<unknown> {
    return WA.buttons(this.requireSock(), jid, text, list, footer, quoted, media, flow);
  }

  async sendIAMessage(jid: string, list: WA.ButtonInput[], quoted?: any, opts?: WA.IAMessageOptions): Promise<unknown> {
    return WA.sendIAMessage(this.requireSock(), jid, list, quoted, opts);
  }

  async sendGroupInvite(participant: string, groupJid: string, inviteCode: string, inviteTtl?: number | string, groupName?: string, caption?: string): Promise<unknown> {
    return WA.groupInvite(this.requireSock(), participant, groupJid, inviteCode, inviteTtl, groupName, caption);
  }

  async newsletterQuery(type: string, jid: string): Promise<unknown> {
    return WA.newsletterQuery(this.requireSock(), type, jid);
  }

  async sendHtml(jid: string, opts?: WA.HtmlOptions): Promise<unknown> {
    return WA.sendHtml(this.requireSock(), jid, opts);
  }

  async sendAd(jid: string, text: unknown, ad: WA.AdReplyOptions, quoted?: unknown): Promise<unknown> {
    return WA.sendAd(this.requireSock(), jid, text, ad, quoted);
  }

  async sendRichResponse(jid: string, blocks: WA.RichBlock[], opts?: WA.RichOptions): Promise<unknown> {
    return WA.sendRichResponse(this.requireSock(), jid, blocks, opts);
  }

  async deleteMessage(jid: string, keyOrId: unknown): Promise<unknown> {
    return WA.deleteMessage(this.requireSock(), jid, keyOrId);
  }

  async sendMetaMsg(jid: string, blocks: WA.MetaBlock[], opts?: WA.MetaOptions): Promise<unknown> {
    return WA.sendMetaMsg(this.requireSock(), jid, blocks, opts);
  }

  async carousel(jid: string, cards: WA.CarouselCard[], opts?: WA.CarouselOptions): Promise<unknown> {
    return WA.carousel(this.requireSock(), jid, cards, opts);
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    try {
      if (this.watcher) {
        await this.watcher.close();
        this.watcher = null;
      }
    } catch {  }
    try {
      if (this.opts.presence && this.sock) await this.sock.sendPresenceUpdate("unavailable");
    } catch {  }
    try {
      if (this.sock && this.sock.ws) this.sock.ws.close();
    } catch {  }
    try {
      if (this.sock && this.sock.ev && typeof this.sock.ev.removeAllListeners === "function") this.sock.ev.removeAllListeners();
    } catch {  }
    this.sock = null;
  }
}

export default Connection;
