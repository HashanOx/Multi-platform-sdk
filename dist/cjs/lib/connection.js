"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.Connection = void 0;
const node_events_1 = require("node:events");
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const chokidar_1 = __importDefault(require("chokidar"));
const syntax_error_1 = __importDefault(require("syntax-error"));
const qrcode_terminal_1 = __importDefault(require("qrcode-terminal"));
const serialize_js_1 = require("./serialize.js");
const WA = __importStar(require("../sdk/whatsapp.js"));
const loader_js_1 = require("../sdk/loader.js");
const proxy_js_1 = require("../sdk/common/proxy.js");
const lru_js_1 = require("../sdk/common/lru.js");
const auth_js_1 = require("./auth.js");
let cachedBaileys = null;
let downloadCounter = 0;
async function baileys() {
    if (!cachedBaileys) {
        cachedBaileys = (async () => {
            try {
                return (0, loader_js_1.need)("@whiskeysockets/baileys");
            }
            catch {
                return (0, loader_js_1.needAsync)("baileys");
            }
        })();
    }
    return cachedBaileys;
}
function loadConfigFile() {
    try {
        return JSON.parse(node_fs_1.default.readFileSync(node_path_1.default.join(process.cwd(), "config.json"), "utf8"));
    }
    catch {
        return {};
    }
}
const PLUGIN_EXTENSIONS = new Set([".js", ".cjs"]);
const MAX_PLUGIN_FILE_SIZE = 2 * 1024 * 1024;
function isPluginFileName(name) {
    if (!name || name.startsWith(".") || name.startsWith("#") || name.endsWith("~") || name.endsWith(".swp")) {
        return false;
    }
    return PLUGIN_EXTENSIONS.has(node_path_1.default.extname(name).toLowerCase());
}
function pluginHasName(pl) {
    const names = pl.names ?? pl.command ?? pl.name;
    if (Array.isArray(names))
        return names.some((n) => typeof n === "string" && n.trim().length > 0);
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
class Connection extends node_events_1.EventEmitter {
    opts;
    extra;
    config;
    prefix;
    sock = null;
    /** Kept for compatibility; Baileys no longer ships an in-memory store. */
    store = null;
    messageCache = new Map();
    plugins = new Map();
    closed = false;
    reconnectTimer = null;
    reconnectAttempts = 0;
    reconnectBaseMs = 1000;
    reconnectMaxMs = 30000;
    connecting = null;
    watcher = null;
    handshakeReady = false;
    constructor(opts = {}, extra = {}) {
        super();
        this.opts = Object.assign({
            plugins_dir: "plugins",
            session_dir: "./session-legacy",
            online: false,
            presence: false,
            pairing: { state: false, number: "" },
            browser: null,
            version: null,
            syncFullHistory: false
        }, opts);
        this.extra = extra || {};
        this.config = loadConfigFile();
        this.prefix = opts.prefix || this.config.prefix || ".";
        if (Number(opts.reconnectBaseMs) > 0)
            this.reconnectBaseMs = Number(opts.reconnectBaseMs);
        if (Number(opts.reconnectMaxMs) > 0)
            this.reconnectMaxMs = Number(opts.reconnectMaxMs);
    }
    pluginDir() {
        const d = this.opts.plugins_dir || "plugins";
        return node_path_1.default.isAbsolute(d) ? d : node_path_1.default.join(process.cwd(), d);
    }
    matchCommand(plugin, command) {
        const names = plugin.names || plugin.command || plugin.name || [];
        const list = Array.isArray(names) ? names : [names];
        return list.some((n) => String(n).toLowerCase() === String(command).toLowerCase());
    }
    safePluginPath(full) {
        const root = node_path_1.default.resolve(this.pluginDir());
        const target = node_path_1.default.resolve(full);
        const rel = node_path_1.default.relative(root, target);
        if (rel.startsWith("..") || node_path_1.default.isAbsolute(rel))
            return null;
        try {
            const lstat = node_fs_1.default.lstatSync(target);
            if (lstat.isSymbolicLink()) {
                const realRoot = node_fs_1.default.realpathSync(root);
                const realFile = node_fs_1.default.realpathSync(target);
                const realRel = node_path_1.default.relative(realRoot, realFile);
                if (realRel.startsWith("..") || node_path_1.default.isAbsolute(realRel))
                    return null;
            }
            const stat = node_fs_1.default.statSync(target);
            if (!stat.isFile() || stat.size > MAX_PLUGIN_FILE_SIZE)
                return null;
            return target;
        }
        catch {
            return null;
        }
    }
    loadPluginFile(full) {
        if (!isPluginFileName(node_path_1.default.basename(full)))
            return;
        const target = this.safePluginPath(full);
        if (!target) {
            this.emitError({ message: "Plugin rejected (invalid path, symlink or too large): " + node_path_1.default.basename(full) });
            return;
        }
        try {
            const src = node_fs_1.default.readFileSync(target, "utf8");
            const err = (0, syntax_error_1.default)(src, target);
            if (err) {
                this.emitError({ message: "Plugin syntax error " + node_path_1.default.basename(target) + ": " + err.message });
                return;
            }
            const loaded = (0, loader_js_1.freshRequire)(target);
            const pl = (loaded.whatsapp || loaded.wa || loaded);
            if (!pl || typeof pl !== "object" || typeof pl.run !== "function" || !pluginHasName(pl)) {
                this.emitError({
                    message: "Plugin invalid " + node_path_1.default.basename(target) + ": expected a run() handler and a command name"
                });
                return;
            }
            this.plugins.set(target, pl);
        }
        catch (e) {
            this.emitError({ message: "Plugin load failed " + node_path_1.default.basename(target) + ": " + ((e && e.message) || e) });
        }
    }
    loadPlugins() {
        const dir = this.pluginDir();
        let files;
        try {
            files = node_fs_1.default
                .readdirSync(dir)
                .filter((f) => isPluginFileName(f))
                .sort()
                .map((f) => node_path_1.default.join(dir, f));
        }
        catch {
            return;
        }
        for (const f of files)
            this.loadPluginFile(f);
        const keep = new Set(files.map((f) => node_path_1.default.resolve(f)));
        for (const key of [...this.plugins.keys()]) {
            if (!keep.has(node_path_1.default.resolve(key)))
                this.plugins.delete(key);
        }
        try {
            if (!this.watcher) {
                this.watcher = chokidar_1.default.watch(dir, {
                    ignoreInitial: true,
                    ignorePermissionErrors: true,
                    awaitWriteFinish: { stabilityThreshold: 100, pollInterval: 20 }
                });
                this.watcher.on("add", (f) => {
                    if (isPluginFileName(f))
                        this.loadPluginFile(f);
                });
                this.watcher.on("change", (f) => {
                    if (isPluginFileName(f))
                        this.loadPluginFile(f);
                });
                this.watcher.on("unlink", (f) => this.plugins.delete(node_path_1.default.resolve(f)));
                this.watcher.on("error", (error) => this.emitError({ message: "Plugin watcher error: " + String(error?.message || error) }));
                this.watcher.on("ready", () => {
                    try {
                        const current = node_fs_1.default.readdirSync(dir).filter((f) => isPluginFileName(f)).map((f) => node_path_1.default.join(dir, f));
                        for (const f of current) {
                            if (!this.plugins.has(node_path_1.default.resolve(f)))
                                this.loadPluginFile(f);
                        }
                    }
                    catch { }
                });
            }
        }
        catch { }
    }
    parseCommand(text) {
        const t = String(text || "");
        if (!t.startsWith(this.prefix))
            return null;
        const parts = t.slice(this.prefix.length).trim().split(/\s+/);
        if (!parts[0])
            return null;
        return { command: parts[0].toLowerCase(), args: parts.slice(1) };
    }
    emitError(data) {
        if (this.listenerCount("error") > 0) {
            try {
                this.emit("error", data);
            }
            catch { }
            return;
        }
        try {
            const msg = data?.message || data;
            console.error("[SDK] " + String(msg));
        }
        catch { }
    }
    waLogLevel() {
        const configured = this.opts.logLevel || process.env.BAILEYS_LOG_LEVEL || "silent";
        return String(configured || "silent");
    }
    traceEvent(label, payload) {
        if (this.waLogLevel() === "silent")
            return;
        try {
            console.log(`[WA ${label}] ${JSON.stringify(payload)}`);
        }
        catch { }
    }
    async connect() {
        if (this.connecting)
            return this.connecting;
        if (this.sock && !this.closed) {
            try {
                const ws = this.sock.ws;
                const dead = ws && (ws.isClosed === true || (typeof ws.readyState === "number" && ws.readyState === 3));
                if (!dead)
                    return this.sock;
            }
            catch {
                return this.sock;
            }
        }
        this.closed = false;
        this.connecting = this.link().finally(() => {
            this.connecting = null;
        });
        return this.connecting;
    }
    async link() {
        const B = await baileys();
        try {
            if (this.sock) {
                if (this.sock.ev && typeof this.sock.ev.removeAllListeners === "function")
                    this.sock.ev.removeAllListeners();
                if (this.sock.ws && typeof this.sock.ws.close === "function")
                    this.sock.ws.close();
            }
        }
        catch { }
        this.sock = null;
        this.handshakeReady = false;
        const pino = (0, loader_js_1.need)("pino");
        const sessionDir = this.opts.session_dir;
        let state;
        let saveCreds;
        if (typeof sessionDir === "string") {
            const auth = await (0, auth_js_1.createFolderAuthState)(sessionDir, B);
            state = auth.state;
            saveCreds = auth.saveCreds;
        }
        else if (sessionDir && sessionDir.state && sessionDir.state.creds) {
            // AuthHandle returned by auth.createAuthState(): use its state + saveCreds.
            state = sessionDir.state;
            saveCreds = sessionDir.saveCreds || (async () => { });
        }
        else if (sessionDir && sessionDir.creds) {
            state = sessionDir;
            saveCreds = sessionDir.saveCreds || (async () => { });
        }
        else {
            throw new Error("session_dir must be a path string or an auth state object.");
        }
        let version = this.opts.version;
        if (!version) {
            try {
                version = (await B.fetchLatestBaileysVersion()).version;
            }
            catch {
                version = undefined;
            }
        }
        const cache = (() => {
            try {
                const NodeCache = (0, loader_js_1.need)("@cacheable/node-cache").NodeCache || (0, loader_js_1.need)("@cacheable/node-cache");
                return new NodeCache({ stdTTL: 60 });
            }
            catch {
                return new Map();
            }
        })();
        const groupCache = (() => {
            try {
                const NodeCache = (0, loader_js_1.need)("@cacheable/node-cache").NodeCache || (0, loader_js_1.need)("@cacheable/node-cache");
                return new NodeCache({ stdTTL: 300, useClones: false });
            }
            catch {
                return null;
            }
        })();
        const messageCache = this.messageCache;
        const rememberMessage = (raw) => {
            try {
                const id = raw && raw.key && raw.key.id;
                if (!id)
                    return;
                (0, lru_js_1.boundedSet)(messageCache, String(id), raw, 1000);
            }
            catch { }
        };
        const proxyAgent = (0, proxy_js_1.getProxyAgent)("https://web.whatsapp.com", this.opts.proxy ? { proxy: String(this.opts.proxy) } : {});
        const makeSocket = typeof B.makeWASocket === "function" ? B.makeWASocket : B.default;
        if (typeof makeSocket !== "function")
            throw new Error("Baileys makeWASocket is not available.");
        const sock = makeSocket(Object.assign({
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
                ? async (jid) => {
                    try {
                        const hit = groupCache.get(jid);
                        if (hit)
                            return hit;
                        const meta = await sock.groupMetadata(jid);
                        if (meta)
                            groupCache.set(jid, meta);
                        return meta;
                    }
                    catch {
                        return undefined;
                    }
                }
                : undefined,
            getMessage: async (key) => {
                try {
                    const id = key && key.id;
                    const cached = id ? messageCache.get(id) : undefined;
                    if (cached && typeof cached === "object" && "message" in cached)
                        return cached.message;
                    return cached;
                }
                catch { }
                return undefined;
            }
        }, this.extra));
        if (this.closed) {
            try {
                if (sock.ws)
                    sock.ws.close();
            }
            catch { }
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
                .catch((error) => {
                this.emitError({ message: "Failed to save credentials: " + ((error && error.message) || error) });
            });
        });
        sock.ev.on("creds.update", (update) => {
            try {
                const creds = update || {};
                this.traceEvent("creds.update", {
                    registered: creds.registered === true,
                    hasMe: !!(creds.me && creds.me.id),
                    hasAccount: !!creds.account,
                    signalIdentities: Array.isArray(creds.signalIdentities) ? creds.signalIdentities.length : 0,
                    hasPairingCode: !!creds.pairingCode
                });
            }
            catch { }
        });
        for (const ev of FORWARD_EVENTS) {
            sock.ev.on(ev, (data) => {
                try {
                    this.emit("baileys:" + ev, data);
                }
                catch { }
            });
        }
        sock.ev.on("call", (data) => {
            try {
                this.emit("call", data);
            }
            catch { }
        });
        sock.ev.on("connection.update", (update) => {
            this.onConnectionUpdate(update, B, state).catch((e) => {
                this.emitError({ message: "connection.update: " + ((e && e.message) || e) });
            });
        });
        sock.ev.on("messages.upsert", ({ messages, type }) => {
            for (const raw of messages || [])
                rememberMessage(raw);
            if (type !== "notify")
                return;
            if (!Array.isArray(messages))
                return;
            for (const raw of messages) {
                try {
                    this.handleMessage(raw).catch((e) => {
                        this.emitError({ message: "handleMessage: " + ((e && e.message) || e) });
                    });
                }
                catch (e) {
                    this.emitError({ message: "handleMessage: " + ((e && e.message) || e) });
                }
            }
        });
        sock.ev.on("messages.update", (updates) => {
            try {
                this.emit("messages.update", updates);
            }
            catch { }
        });
        sock.ev.on("group-participants.update", (u) => {
            try {
                this.onGroupParticipants(u);
            }
            catch (e) {
                this.emitError({ message: "group-participants.update: " + ((e && e.message) || e) });
            }
        });
        sock.ev.on("groups.update", (updates) => {
            if (!Array.isArray(updates))
                return;
            for (const u of updates) {
                try {
                    if (u && u.id && groupCache)
                        groupCache.set(u.id, u);
                }
                catch { }
                this.onGroupsUpdate(u);
            }
        });
        if (this.opts.load_plugins !== false)
            this.loadPlugins();
        this.emit("prepare", { display: "prepare", message: "Session ready, plugins loaded." });
        this.maybePairing(sock, state).catch((e) => {
            this.emitError({ message: "Pairing failed: " + ((e && e.message) || e) });
        });
        return sock;
    }
    wantsPairingCode() {
        const p = (this.opts.pairing || {});
        const creds = this.sock && this.sock.authState && this.sock.authState.creds;
        return !!(p.state && !(creds && creds.registered) && String(p.number || "").replace(/\D/g, ""));
    }
    waitForPairingReady(sock) {
        return new Promise((resolve) => {
            if (this.handshakeReady)
                return resolve();
            let done = false;
            function finish() {
                if (done)
                    return;
                done = true;
                try {
                    if (sock.ev && typeof sock.ev.off === "function")
                        sock.ev.off("connection.update", onUpdate);
                    else if (sock.ev && typeof sock.ev.removeListener === "function") {
                        sock.ev.removeListener("connection.update", onUpdate);
                    }
                }
                catch { }
                clearTimeout(timer);
                resolve();
            }
            function onUpdate(update) {
                if (!update)
                    return;
                if (update.qr || update.connection === "open" || update.connection === "close")
                    finish();
            }
            const timer = setTimeout(finish, 10000);
            try {
                sock.ev.on("connection.update", onUpdate);
            }
            catch {
                finish();
            }
        });
    }
    async maybePairing(sock, state) {
        const p = (this.opts.pairing || {});
        if (!p.state || (state.creds && state.creds.registered))
            return;
        const number = String(p.number || "").replace(/\D/g, "");
        if (!number) {
            this.emitError({ message: "pairing.state is true but pairing.number is empty." });
            return;
        }
        // The server's pair-device/QR frame means the Noise handshake is complete.
        // Calling requestPairingCode earlier sends the IQ before transport is ready.
        await this.waitForPairingReady(sock);
        if (this.closed || this.sock !== sock)
            return;
        for (let i = 1; i <= 5; i++) {
            if (this.closed || this.sock !== sock)
                return;
            try {
                const rawCode = await sock.requestPairingCode(number, p.code || undefined);
                if (this.closed || this.sock !== sock)
                    return;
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
            }
            catch (e) {
                if (this.closed || this.sock !== sock)
                    return;
                const detail = (e && e.message) || String(e);
                this.traceEvent("pairing-code", { ok: false, attempt: i, error: detail.slice(0, 200) });
                if (i === 5)
                    this.emitError({ message: "Pairing failed: " + detail });
                else
                    await new Promise((r) => setTimeout(r, 3000));
            }
        }
    }
    async onConnectionUpdate(update, B, _state) {
        void _state;
        const { connection, lastDisconnect, qr, isNewLogin } = update || {};
        this.traceEvent("connection.update", {
            connection: connection || null,
            isNewLogin: !!isNewLogin,
            hasQr: !!qr,
            code: lastDisconnect?.error?.output?.statusCode ?? null,
            error: lastDisconnect?.error?.message || null,
            passkeyRequired: !!(update && update.passkeyRequired)
        });
        if (update && update.passkeyRequired) {
            this.emitError({
                message: "WhatsApp requested a passkey confirmation to link this device; passkey linking is not supported by Baileys yet."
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
                    qrcode_terminal_1.default.generate(qr, { small: true });
                }
                catch { }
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
                if (this.opts.presence && this.sock)
                    await this.sock.sendPresenceUpdate("available");
            }
            catch { }
            this.emit("connect", { display: "connect", message: "WhatsApp connected." });
        }
        if (connection === "close") {
            const code = lastDisconnect?.error?.output?.statusCode;
            if (code === (B.DisconnectReason && B.DisconnectReason.loggedOut)) {
                this.sock = null;
                this.emitError({ message: "Logged out. Delete session_dir and scan again." });
                return;
            }
            if (this.closed)
                return;
            this.sock = null;
            this.handshakeReady = false;
            this.reconnectAttempts += 1;
            const delay = Math.min(this.reconnectMaxMs, this.reconnectBaseMs * 2 ** (this.reconnectAttempts - 1)) + Math.floor(Math.random() * 500);
            this.emit("reconnecting", { display: "reconnecting", message: `Connection closed (${code || "?"}). Retry ${this.reconnectAttempts} in ${delay}ms.` });
            if (this.reconnectTimer)
                clearTimeout(this.reconnectTimer);
            this.reconnectTimer = setTimeout(() => {
                this.connect().catch((e) => {
                    this.emitError({ message: "Reconnect failed: " + ((e && e.message) || e) });
                });
            }, delay);
        }
    }
    onGroupParticipants(u) {
        const map = { add: "group.add", remove: "group.remove", promote: "group.promote", demote: "group.demote" };
        const ev = map[u.action];
        if (!ev)
            return;
        for (const member of u.participants || []) {
            try {
                this.emit(ev, { action: u.action, jid: u.id, author: u.author, member });
            }
            catch { }
        }
    }
    onGroupsUpdate(u) {
        const emit = (ev, extra) => {
            try {
                this.emit(ev, Object.assign({ jid: u.id }, extra));
            }
            catch { }
        };
        if (u.subject)
            emit("group.subject", { subject: u.subject });
        if (u.desc !== undefined)
            emit("group.desc", { desc: u.desc });
        if (u.announce !== undefined)
            emit("group.announce", { announce: u.announce });
        if (u.restrict !== undefined)
            emit("group.restrict", { restrict: u.restrict });
        if (u.memberAddMode !== undefined)
            emit("group.memberAddMode", { mode: u.memberAddMode });
        if (u.joinApprovalMode !== undefined)
            emit("group.joinApprovalMode", { mode: u.joinApprovalMode });
    }
    botFn() {
        const b = this.opts.bot;
        if (typeof b === "function")
            return b;
        return null;
    }
    serializeCtx() {
        return {
            store: this.store,
            botFn: this.botFn(),
            emit: (ev, data) => {
                try {
                    this.emit(ev, data);
                }
                catch { }
            }
        };
    }
    isOwnNoise(m) {
        if (!m)
            return true;
        if (m.isBaileys)
            return true;
        const chat = String(m.chat || "");
        const sender = String(m.sender || "");
        if (/@(newsletter|broadcast)/i.test(chat) || /@(newsletter|broadcast)/i.test(sender))
            return true;
        if (chat === "status@broadcast")
            return true;
        return false;
    }
    async handleMessage(raw) {
        const m = await (0, serialize_js_1.serializeM)(this.sock, raw, this.serializeCtx());
        if (!m || !m.message)
            return;
        if (this.isOwnNoise(m))
            return;
        const parsed = this.parseCommand(m.text);
        const payload = { m, command: (parsed && parsed.command) || "", args: (parsed && parsed.args) || [], isCommand: !!parsed };
        if (parsed) {
            m.command = parsed.command;
            m.args = parsed.args;
            m.isCommand = true;
        }
        else {
            m.isCommand = false;
        }
        try {
            this.emit("import", payload);
        }
        catch { }
        if (!parsed) {
            if (m.tapId)
                await this.runTapCommand(m, m.tapId);
            return;
        }
        for (const pl of this.plugins.values()) {
            if (!this.matchCommand(pl, parsed.command))
                continue;
            try {
                await pl.run?.(m, { conn: this, args: parsed.args, command: parsed.command });
            }
            catch (e) {
                this.emitError({ message: "Plugin " + parsed.command + ": " + ((e && e.message) || e) });
            }
        }
    }
    async runTapCommand(m, tapId) {
        m.command = tapId;
        m.args = [];
        m.isCommand = true;
        let ran = false;
        for (const pl of this.plugins.values()) {
            if (!this.matchCommand(pl, tapId))
                continue;
            ran = true;
            try {
                await pl.run?.(m, { conn: this, args: [], command: tapId });
            }
            catch (e) {
                this.emitError({ message: "Plugin " + tapId + ": " + ((e && e.message) || e) });
            }
        }
        return ran;
    }
    extendSock(sock, B) {
        // Expose the configured proxy to v1 senders/helpers so media they fetch
        // directly uses the same proxy as the Baileys socket.
        if (typeof this.opts.proxy === "string" && this.opts.proxy)
            sock.proxy = this.opts.proxy;
        sock.decodeJid = (jid) => {
            try {
                if (!jid)
                    return jid;
                if (B.jidNormalizedUser)
                    return B.jidNormalizedUser(jid);
                if (B.jidDecode) {
                    const d = B.jidDecode(jid);
                    if (d && d.user)
                        return d.user + "@" + (d.server || "s.whatsapp.net");
                }
            }
            catch { }
            return jid;
        };
        sock.getName = (jid) => {
            if (!jid)
                return "";
            return (B.jidDecode && B.jidDecode(jid)?.user) || String(jid).split("@")[0];
        };
        sock.downloadM = async (msg, type, save) => {
            const stream = await B.downloadContentFromMessage(msg, type);
            const chunks = [];
            for await (const chunk of stream)
                chunks.push(chunk);
            const buf = Buffer.concat(chunks);
            if (save) {
                const out = typeof save === "string" ? save : node_path_1.default.join(node_os_1.default.tmpdir(), `dl_${Date.now()}_${++downloadCounter}_${Math.random().toString(16).slice(2, 8)}`);
                await node_fs_1.default.promises.writeFile(out, buf);
                return out;
            }
            return buf;
        };
        sock.reply = (jid, text, quoted, options) => sock.sendMessage(jid, Object.assign({ text: String(text == null ? "" : text) }, options), quoted ? { quoted } : {});
        sock.sendFile = (jid, file, filename, caption, quoted) => WA.file(sock, jid, file, filename, caption, quoted);
        sock.copyNForward = (jid, msg, force, options) => sock.sendMessage(jid, Object.assign({ forward: msg, forceForward: force !== false }, options || {}));
        sock.forwardMessage = (jid, msg, force) => sock.copyNForward(jid, msg, force === true);
        sock.cMod = (jid, msg, text, _sender, options) => sock.sendMessage(jid, Object.assign({ forward: msg, caption: text || undefined }, options || {}));
    }
    get conn() {
        return this.sock;
    }
    requireSock() {
        if (!this.sock)
            throw new Error("WhatsApp not connected");
        return this.sock;
    }
    async sendMessage(jid, content, options) {
        if (!this.sock || typeof this.sock.sendMessage !== "function") {
            throw new Error("WhatsApp not connected");
        }
        // Baileys expects a content object; a bare string throws when it checks
        // message properties. Normalize string input to `{ text }`.
        const payload = typeof content === "string" ? { text: content } : content;
        return this.sock.sendMessage(jid, payload, (options || {}));
    }
    async reply(jid, text, quoted) {
        if (!this.sock || typeof this.sock.reply !== "function") {
            throw new Error("WhatsApp not connected");
        }
        return this.sock.reply(jid, text, quoted);
    }
    async sendPoll(jid, question, opts, quoted) {
        const o = Array.isArray(opts) ? { options: opts } : opts || {};
        return WA.poll(this.requireSock(), jid, question, o.options || [], quoted);
    }
    async sendMessageModify(jid, text, quoted, preview = {}) {
        const content = { text: String(text == null ? "" : text) };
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
    async sendFile(jid, src, filename, caption, quoted) {
        return WA.file(this.requireSock(), jid, src, filename, caption, quoted);
    }
    async sendSticker(jid, bufOrPath, quoted, meta) {
        return WA.sticker(this.requireSock(), jid, bufOrPath, quoted, meta);
    }
    async groupStatus(jid, content) {
        if (!this.sock || typeof this.sock.sendMessage !== "function") {
            throw new Error("WhatsApp not connected");
        }
        const payload = typeof content === "string" ? { text: content } : content;
        return this.sock.sendMessage("status@broadcast", payload, {});
    }
    async sendReact(jid, key, emoji) {
        return this.requireSock().sendMessage(jid, { react: { text: String(emoji || ""), key } });
    }
    async rejectCall(callId, callFrom) {
        return WA.rejectCall(this.requireSock(), callId, callFrom);
    }
    watchCalls(fn) {
        return WA.watchCalls(this.requireSock(), fn);
    }
    async sendContact(jid, name, number, quoted) {
        const num = String(number || name || "").replace(/\D/g, "");
        const display = String(name || num);
        const vcard = "BEGIN:VCARD\nVERSION:3.0\nFN:" + display + "\nTEL;type=CELL;type=VOICE;waid=" + num + ":+" + num + "\nEND:VCARD";
        return this.requireSock().sendMessage(jid, { contacts: { displayName: display, contacts: [{ vcard }] } }, quoted ? { quoted } : {});
    }
    async sendLinkPreview(jid, text, quoted, preview) {
        return this.sendMessageModify(jid, text, quoted, preview);
    }
    async sendPtv(jid, src, quoted, caption) {
        const content = { video: src, ptv: true, gifPlayback: false };
        if (caption)
            content.caption = String(caption);
        return this.requireSock().sendMessage(jid, content, quoted ? { quoted } : {});
    }
    async sendAlbumMessage(jid, items, quoted) {
        const out = [];
        for (const it of items || []) {
            out.push(await WA.file(this.requireSock(), jid, it.src || it, it.filename, it.caption, quoted));
        }
        return out;
    }
    async sendProgress(jid, text, steps, quoted) {
        steps = steps || [];
        const sock = this.requireSock();
        let key = await sock.sendMessage(jid, { text: String(text) }, quoted ? { quoted } : {});
        for (const s of steps) {
            await new Promise((r) => setTimeout(r, 800));
            try {
                key = await sock.sendMessage(jid, { text: String(s), edit: key.key });
            }
            catch { }
        }
        return key;
    }
    async replyAI(jid, text, quoted) {
        return this.reply(jid, text, quoted);
    }
    async copyNForward(jid, msg, force, options) {
        return this.requireSock().copyNForward(jid, msg, force, options);
    }
    async forward(jid, msg, force = true, options) {
        return WA.forward(this.requireSock(), jid, msg, force, options);
    }
    async downloadMediaMessage(msg, kind) {
        return WA.download(msg, kind || "buffer", this.requireSock(), msg);
    }
    getCachedMessage(key) {
        try {
            const id = key && (typeof key === "string" ? key : key.id);
            if (id)
                return this.messageCache.get(id);
        }
        catch { }
        return undefined;
    }
    watchPoll(fn) {
        WA.watchPoll(this.requireSock(), async (key) => this.getCachedMessage(key), fn);
    }
    async groupAdmin(chat, action, users) {
        return WA.groupAdmin(this.requireSock(), chat, action, users);
    }
    async groupApprove(chat, users, approve = true) {
        return WA.groupApprove(this.requireSock(), chat, users, approve);
    }
    async broadcast(jids, content, gapMs) {
        return WA.broadcast(this.requireSock(), jids, content, gapMs);
    }
    async typing(chat, action, ms) {
        return WA.typing(this.requireSock(), chat, action, ms);
    }
    async sendButtons(jid, text, list, footer, quoted, media, flow) {
        return WA.buttons(this.requireSock(), jid, text, list, footer, quoted, media, flow);
    }
    async sendIAMessage(jid, list, quoted, opts) {
        return WA.sendIAMessage(this.requireSock(), jid, list, quoted, opts);
    }
    async sendGroupInvite(participant, groupJid, inviteCode, inviteTtl, groupName, caption) {
        return WA.groupInvite(this.requireSock(), participant, groupJid, inviteCode, inviteTtl, groupName, caption);
    }
    async newsletterQuery(type, jid) {
        return WA.newsletterQuery(this.requireSock(), type, jid);
    }
    async sendHtml(jid, opts) {
        return WA.sendHtml(this.requireSock(), jid, opts);
    }
    async sendAd(jid, text, ad, quoted) {
        return WA.sendAd(this.requireSock(), jid, text, ad, quoted);
    }
    async sendRichResponse(jid, blocks, opts) {
        return WA.sendRichResponse(this.requireSock(), jid, blocks, opts);
    }
    async deleteMessage(jid, keyOrId) {
        return WA.deleteMessage(this.requireSock(), jid, keyOrId);
    }
    async sendMetaMsg(jid, blocks, opts) {
        return WA.sendMetaMsg(this.requireSock(), jid, blocks, opts);
    }
    async carousel(jid, cards, opts) {
        return WA.carousel(this.requireSock(), jid, cards, opts);
    }
    async close() {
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
        }
        catch { }
        try {
            if (this.opts.presence && this.sock)
                await this.sock.sendPresenceUpdate("unavailable");
        }
        catch { }
        try {
            if (this.sock && this.sock.ws)
                this.sock.ws.close();
        }
        catch { }
        try {
            if (this.sock && this.sock.ev && typeof this.sock.ev.removeAllListeners === "function")
                this.sock.ev.removeAllListeners();
        }
        catch { }
        this.sock = null;
    }
}
exports.Connection = Connection;
exports.default = Connection;
