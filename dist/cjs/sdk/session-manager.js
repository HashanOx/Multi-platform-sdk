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
exports.SessionManager = exports.SESSION_LOCK_FILE = void 0;
exports.createSessionManager = createSessionManager;
const node_fs_1 = __importDefault(require("node:fs"));
const node_os_1 = __importDefault(require("node:os"));
const node_path_1 = __importDefault(require("node:path"));
const node_crypto_1 = __importDefault(require("node:crypto"));
const node_events_1 = require("node:events");
const session_types_js_1 = require("./session-types.js");
const crypto_js_1 = require("./crypto.js");
const META_FILE = "session.json";
exports.SESSION_LOCK_FILE = ".session.lock";
/** Linux process start time (field 22 of /proc/<pid>/stat), used to detect PID reuse. */
function processStartMarker(pid) {
    if (!Number.isInteger(pid) || pid <= 0)
        return null;
    try {
        const stat = node_fs_1.default.readFileSync(`/proc/${pid}/stat`, "utf8");
        const close = stat.lastIndexOf(")");
        if (close < 0)
            return null;
        const fields = stat
            .slice(close + 2)
            .trim()
            .split(/\s+/);
        return fields[19] || null;
    }
    catch {
        return null;
    }
}
class SessionManager extends node_events_1.EventEmitter {
    dir;
    sessions = new Map();
    customPlatforms = new Map();
    onEvent;
    adapterFactory;
    encryptionSetting;
    encryptionKey = null;
    shuttingDown = false;
    shutdownPromise = null;
    recoverPromise = null;
    opLocks = new Map();
    processLocks = new Map();
    lockSettings;
    reconnectPolicy;
    reconnectTimers = new Map();
    reconnectAttempts = new Map();
    constructor(opts = {}) {
        super();
        this.dir = opts.dir || "./sessions";
        this.onEvent = opts.onEvent;
        this.adapterFactory = opts.adapterFactory;
        this.encryptionSetting = opts.encryption;
        this.encryptionKey = (0, crypto_js_1.resolveEncryptionKey)(opts.encryption);
        const lockOpts = typeof opts.lock === "object" && opts.lock ? opts.lock : {};
        this.lockSettings = {
            enabled: opts.lock === false ? false : lockOpts.enabled !== false,
            stealStale: lockOpts.stealStale !== false,
            staleMs: Math.max(0, Number(lockOpts.staleMs) || 0)
        };
        const rc = typeof opts.reconnect === "object" && opts.reconnect ? opts.reconnect : {};
        const finite = (value, fallback) => {
            const n = Number(value);
            return Number.isFinite(n) ? n : fallback;
        };
        this.reconnectPolicy = {
            enabled: opts.reconnect === false ? false : rc.enabled !== false,
            maxAttempts: Math.max(0, Math.trunc(finite(rc.maxAttempts ?? 5, 5))),
            baseDelayMs: Math.max(0, finite(rc.baseDelayMs ?? 1000, 1000)),
            maxDelayMs: Math.max(0, finite(rc.maxDelayMs ?? 30000, 30000)),
            jitter: Math.min(1, Math.max(0, finite(rc.jitter ?? 0.2, 0.2)))
        };
        if (opts.customPlatforms) {
            for (const [name, factory] of Object.entries(opts.customPlatforms)) {
                this.registerPlatform(name, factory);
            }
        }
        try {
            node_fs_1.default.mkdirSync(this.dir, { recursive: true });
        }
        catch { }
    }
    /**
     * Register a custom platform adapter factory. The platform name is used in
     * session IDs (`<platform>:<accountId>`) and session directories, so it must
     * be a lowercase name matching `/^[a-z][a-z0-9_-]{0,31}$/`. Built-in names
     * cannot be redefined (use `adapterFactory` for that).
     */
    registerPlatform(platform, factory) {
        if (!(0, session_types_js_1.validatePlatformName)(platform)) {
            throw new Error(`Invalid platform name: ${platform}`);
        }
        if ((0, session_types_js_1.isBuiltinPlatform)(platform)) {
            throw new Error(`Built-in platform cannot be redefined: ${platform}`);
        }
        if (platform === "all") {
            throw new Error(`Reserved platform name: ${platform}`);
        }
        if (typeof factory !== "function") {
            throw new Error("Platform adapter factory must be a function");
        }
        this.customPlatforms.set(platform, factory);
        return this;
    }
    /** Built-in and registered custom platform names. */
    listPlatforms() {
        const names = [...session_types_js_1.BUILTIN_PLATFORMS];
        for (const name of this.customPlatforms.keys()) {
            if (!names.includes(name))
                names.push(name);
        }
        return names;
    }
    isKnownPlatform(platform) {
        if (!(0, session_types_js_1.validatePlatformName)(platform))
            return false;
        if ((0, session_types_js_1.isBuiltinPlatform)(platform))
            return true;
        if (this.customPlatforms.has(platform))
            return true;
        // The test adapter factory can handle any syntactically valid platform.
        return !!this.adapterFactory;
    }
    sessionPath(platform, accountId) {
        return node_path_1.default.join(this.dir, platform, accountId);
    }
    /**
     * Adapters are loaded lazily so a bot that only uses one platform never pays
     * the import cost (discord.js, grammy, ...) for the others.
     */
    async loadAdapter(platform) {
        if (platform === "whatsapp")
            return (await Promise.resolve().then(() => __importStar(require("./adapters/whatsapp.js")))).WhatsAppAdapter;
        if (platform === "telegram")
            return (await Promise.resolve().then(() => __importStar(require("./adapters/telegram.js")))).TelegramAdapter;
        if (platform === "discord")
            return (await Promise.resolve().then(() => __importStar(require("./adapters/discord.js")))).DiscordAdapter;
        throw new Error(`Unknown platform: ${platform}`);
    }
    async createAdapter(sessionId, platform, accountId, opts) {
        try {
            node_fs_1.default.mkdirSync(this.sessionPath(platform, accountId), { recursive: true });
        }
        catch { }
        const sessionDir = typeof opts.session_dir === "string" && opts.session_dir
            ? opts.session_dir
            : this.sessionPath(platform, accountId);
        try {
            node_fs_1.default.mkdirSync(sessionDir, { recursive: true });
        }
        catch { }
        const normalisedOpts = {
            ...opts,
            ...(opts.encryption === undefined && this.encryptionSetting !== undefined
                ? { encryption: this.encryptionSetting }
                : {}),
            session_dir: sessionDir
        };
        const factory = this.adapterFactory || this.customPlatforms.get(platform);
        if (factory) {
            return await factory(platform, sessionId, accountId, normalisedOpts);
        }
        if (!(0, session_types_js_1.isBuiltinPlatform)(platform)) {
            throw new Error(`Unknown platform: ${platform}`);
        }
        const Adapter = await this.loadAdapter(platform);
        return new Adapter(sessionId, accountId, normalisedOpts);
    }
    saveMeta(platform, accountId, opts) {
        let tempFile = null;
        try {
            const dir = this.sessionPath(platform, accountId);
            node_fs_1.default.mkdirSync(dir, { recursive: true });
            const meta = { platform, accountId };
            // Persist every JSON-serializable session option so custom platform
            // adapters keep their configuration across recover(). The encryption
            // setting is intentionally not stored (it may contain a key; supply it
            // on the SessionManager instead).
            for (const key of Object.keys(opts)) {
                if (key === "encryption" || key === "platform" || key === "accountId")
                    continue;
                const value = opts[key];
                if (value === undefined ||
                    typeof value === "function" ||
                    typeof value === "symbol" ||
                    typeof value === "bigint") {
                    continue;
                }
                try {
                    if (JSON.stringify(value) === undefined)
                        continue;
                    meta[key] = value;
                }
                catch {
                    // Skip circular/non-serializable custom options instead of failing
                    // to persist the rest of the session metadata.
                }
            }
            const file = node_path_1.default.join(dir, META_FILE);
            const text = this.encryptionKey ? (0, crypto_js_1.encryptJSON)(meta, this.encryptionKey) : JSON.stringify(meta, null, 2);
            // Write to a sibling temp file and rename so a crash mid-write cannot
            // leave a truncated session.json behind.
            tempFile = `${file}.${process.pid}.${Date.now()}.tmp`;
            node_fs_1.default.writeFileSync(tempFile, text, { mode: 0o600 });
            node_fs_1.default.renameSync(tempFile, file);
            tempFile = null;
            try {
                node_fs_1.default.chmodSync(file, 0o600);
            }
            catch { }
        }
        catch (error) {
            if (tempFile) {
                try {
                    node_fs_1.default.unlinkSync(tempFile);
                }
                catch { }
            }
            this.reportStorageError(platform, accountId, "write", error);
        }
    }
    reportStorageError(platform, accountId, action, error) {
        this.emitSession((0, session_types_js_1.qualifySessionId)(platform, accountId), "storage:error", {
            file: META_FILE,
            action,
            error: String(error?.message || error)
        });
    }
    readMeta(platform, accountId) {
        try {
            const file = node_path_1.default.join(this.sessionPath(platform, accountId), META_FILE);
            const text = node_fs_1.default.readFileSync(file, "utf8");
            const meta = (0, crypto_js_1.isEncrypted)(text)
                ? (0, crypto_js_1.decryptJSON)(text, this.encryptionKey)
                : JSON.parse(text);
            if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
                throw new Error("session metadata is not a JSON object");
            }
            return { ...meta, platform, accountId };
        }
        catch (error) {
            if (error && error.code === "ENOENT")
                return null;
            this.reportStorageError(platform, accountId, "read", error);
            return null;
        }
    }
    // --- cross-process session locks --------------------------------------
    lockFilePath(platform, accountId) {
        return node_path_1.default.join(this.sessionPath(platform, accountId), exports.SESSION_LOCK_FILE);
    }
    isPidAlive(pid) {
        if (!Number.isInteger(pid) || pid <= 0)
            return false;
        if (pid === process.pid)
            return true;
        try {
            process.kill(pid, 0);
            return true;
        }
        catch (e) {
            return e?.code === "EPERM";
        }
    }
    acquireProcessLock(sessionId, platform, accountId) {
        if (!this.lockSettings.enabled)
            return;
        if (this.processLocks.has(sessionId))
            return;
        let dir;
        try {
            dir = this.sessionPath(platform, accountId);
            node_fs_1.default.mkdirSync(dir, { recursive: true });
        }
        catch (e) {
            throw new Error(`Cannot prepare session directory for lock: ${String(e?.message || e)}`, { cause: e });
        }
        const file = node_path_1.default.join(dir, exports.SESSION_LOCK_FILE);
        const hostname = node_os_1.default.hostname();
        const token = node_crypto_1.default.randomUUID();
        const payload = JSON.stringify({
            pid: process.pid,
            pidStart: processStartMarker(process.pid),
            hostname,
            token,
            acquiredAt: Date.now()
        });
        for (let attempt = 0; attempt < 3; attempt++) {
            try {
                const fd = node_fs_1.default.openSync(file, "wx", 0o600);
                try {
                    node_fs_1.default.writeFileSync(fd, payload, "utf8");
                }
                finally {
                    node_fs_1.default.closeSync(fd);
                }
                this.processLocks.set(sessionId, { file, token });
                return;
            }
            catch (e) {
                if (e?.code !== "EEXIST") {
                    throw new Error(`Could not acquire session lock for ${sessionId}: ${String(e?.message || e)}`, {
                        cause: e
                    });
                }
            }
            let info = null;
            try {
                info = JSON.parse(node_fs_1.default.readFileSync(file, "utf8"));
            }
            catch { }
            let stale = false;
            if (!info || typeof info !== "object") {
                try {
                    const stat = node_fs_1.default.statSync(file);
                    const ageMs = Date.now() - stat.mtimeMs;
                    const threshold = this.lockSettings.staleMs > 0 ? this.lockSettings.staleMs : 5000;
                    // A corrupt/partial lock is only replaced once it is clearly stale,
                    // so a concurrent writer that has just created the file is not raced.
                    stale = this.lockSettings.stealStale && ageMs > threshold;
                }
                catch {
                    stale = true;
                }
            }
            else if (String(info.hostname || "") === hostname) {
                const pid = Number(info.pid);
                if (!this.isPidAlive(pid)) {
                    stale = this.lockSettings.stealStale;
                }
                else if (this.lockSettings.stealStale && info.pidStart) {
                    // Same PID but a different process start time means the PID was reused
                    // (e.g. after a reboot), so the lock belongs to a dead process.
                    const currentStart = processStartMarker(pid);
                    if (currentStart && String(info.pidStart) !== currentStart)
                        stale = true;
                }
            }
            else if (this.lockSettings.staleMs > 0 &&
                Date.now() - Number(info.acquiredAt || 0) > this.lockSettings.staleMs) {
                stale = true;
            }
            if (stale) {
                this.removeStaleLock(file, info && typeof info === "object" ? String(info.token || "") : "");
                continue;
            }
            const who = info && info.pid
                ? `pid ${info.pid}${info.hostname ? " on " + info.hostname : ""}`
                : "another process";
            throw new Error(`Session is locked by another process (${who}): ${sessionId}`);
        }
        throw new Error(`Could not acquire session lock for ${sessionId}`);
    }
    /**
     * Remove a lock we judged stale. The rename is atomic, and after the rename
     * we verify nobody replaced the lock with a fresh one in the meantime; if
     * they did, we put it back instead of stealing their session.
     */
    removeStaleLock(file, expectedToken) {
        const tomb = `${file}.stale.${process.pid}.${node_crypto_1.default.randomUUID()}`;
        try {
            node_fs_1.default.renameSync(file, tomb);
        }
        catch {
            return false;
        }
        let token = "";
        try {
            const parsed = JSON.parse(node_fs_1.default.readFileSync(tomb, "utf8"));
            if (parsed && typeof parsed === "object")
                token = String(parsed.token || "");
        }
        catch { }
        if (expectedToken && token && token !== expectedToken) {
            try {
                if (!node_fs_1.default.existsSync(file))
                    node_fs_1.default.renameSync(tomb, file);
                else
                    node_fs_1.default.unlinkSync(tomb);
            }
            catch {
                try {
                    node_fs_1.default.unlinkSync(tomb);
                }
                catch { }
            }
            return false;
        }
        try {
            node_fs_1.default.unlinkSync(tomb);
        }
        catch { }
        return true;
    }
    releaseProcessLock(sessionId) {
        const held = this.processLocks.get(sessionId);
        if (!held)
            return;
        this.processLocks.delete(sessionId);
        try {
            const raw = JSON.parse(node_fs_1.default.readFileSync(held.file, "utf8"));
            if (raw && raw.token === held.token)
                node_fs_1.default.unlinkSync(held.file);
        }
        catch { }
    }
    // --- reconnect policy --------------------------------------------------
    reconnectDelay(attempt) {
        const raw = this.reconnectPolicy.baseDelayMs * Math.pow(2, attempt);
        const capped = Math.min(this.reconnectPolicy.maxDelayMs, raw);
        if (!this.reconnectPolicy.jitter)
            return Math.round(capped);
        const spread = capped * this.reconnectPolicy.jitter;
        return Math.max(0, Math.round(capped - spread + Math.random() * spread * 2));
    }
    cancelReconnectTimer(sessionId) {
        const timer = this.reconnectTimers.get(sessionId);
        if (timer) {
            clearTimeout(timer);
            this.reconnectTimers.delete(sessionId);
        }
    }
    cancelReconnect(sessionId) {
        this.cancelReconnectTimer(sessionId);
        this.reconnectAttempts.delete(sessionId);
    }
    scheduleReconnect(sessionId, reason) {
        if (!this.reconnectPolicy.enabled || this.shuttingDown)
            return;
        const entry = this.sessions.get(sessionId);
        if (!entry || entry.startedAt === undefined)
            return;
        if (this.reconnectTimers.has(sessionId))
            return;
        const attempts = this.reconnectAttempts.get(sessionId) || 0;
        if (attempts >= this.reconnectPolicy.maxAttempts) {
            this.emitSession(sessionId, "reconnect", { state: "exhausted", attempts, reason });
            return;
        }
        const attempt = attempts + 1;
        const delayMs = this.reconnectDelay(attempts);
        this.reconnectAttempts.set(sessionId, attempt);
        this.emitSession(sessionId, "reconnect", { state: "scheduled", attempt, delayMs, reason });
        const timer = setTimeout(() => {
            this.reconnectTimers.delete(sessionId);
            if (this.shuttingDown)
                return;
            const entryNow = this.sessions.get(sessionId);
            if (!entryNow || entryNow.startedAt === undefined)
                return;
            const status = this.getStatus(sessionId);
            if (status !== "failed" && status !== "offline")
                return;
            this.emitSession(sessionId, "reconnect", { state: "attempt", attempt, delayMs, reason });
            void this.reconnectSession(sessionId, reason);
        }, delayMs);
        // Keep the process alive while a reconnect is pending.
        this.reconnectTimers.set(sessionId, timer);
    }
    async reconnectSession(sessionId, reason) {
        try {
            await this.withLock(sessionId, async () => {
                const entry = this.sessions.get(sessionId);
                if (!entry || this.shuttingDown || entry.startedAt === undefined)
                    return;
                try {
                    this.updateInfo(sessionId, { status: "stopping" });
                    await entry.adapter.disconnect();
                    this.updateInfo(sessionId, { status: "stopped", error: undefined });
                    this.emitSession(sessionId, "stopped", { reconnect: true });
                }
                catch { }
                this.releaseProcessLock(sessionId);
                await this.startEntry(sessionId, entry);
            });
        }
        catch (e) {
            const error = String(e?.message || e);
            this.emitSession(sessionId, "error", { message: "reconnect failed: " + error });
            if (!this.shuttingDown && !/locked by another process/.test(error)) {
                this.scheduleReconnect(sessionId, reason);
            }
        }
    }
    // --- serialized operations --------------------------------------------
    async withLock(sessionId, fn) {
        // Serialize per-session operations. The lock stores an always-resolving
        // promise so a failed operation never poisons the next waiter, and each
        // waiter chains onto the latest tail so they cannot overlap.
        const prev = this.opLocks.get(sessionId);
        // Assigned after `run` is created, but only read from the async finally block.
        // eslint-disable-next-line prefer-const
        let current;
        const run = (async () => {
            if (prev) {
                try {
                    await prev;
                }
                catch { }
            }
            try {
                return await fn();
            }
            finally {
                if (this.opLocks.get(sessionId) === current)
                    this.opLocks.delete(sessionId);
            }
        })();
        current = run.then(() => { }, () => { });
        this.opLocks.set(sessionId, current);
        return run;
    }
    emitSession(sessionId, evt, data) {
        const payload = { sessionId, ...data };
        try {
            // EventEmitter throws on an unhandled "error" event. Only emit when a
            // listener exists so error events do not get lost (and `onEvent` still runs).
            if (evt !== "error" || this.listenerCount("error") > 0)
                this.emit(evt, payload);
        }
        catch { }
        try {
            this.onEvent?.(sessionId, evt, data);
        }
        catch { }
    }
    updateInfo(sessionId, patch) {
        const entry = this.sessions.get(sessionId);
        if (!entry)
            return;
        entry.info = { ...entry.info, ...patch, updatedAt: Date.now() };
    }
    wireAdapter(sessionId, adapter) {
        adapter.on("status", (data) => {
            const info = data;
            const status = info && info.status;
            if (typeof status === "string") {
                this.updateInfo(sessionId, { status: status, error: info.error });
                if (status === "online") {
                    const attempts = this.reconnectAttempts.get(sessionId) || 0;
                    this.reconnectAttempts.delete(sessionId);
                    this.cancelReconnectTimer(sessionId);
                    if (attempts > 0) {
                        this.emitSession(sessionId, "reconnect", { state: "recovered", attempts });
                    }
                }
                else if (status === "reconnecting" || status === "connecting" || status === "starting") {
                    this.cancelReconnectTimer(sessionId);
                }
                else if (status === "failed" || status === "offline") {
                    this.scheduleReconnect(sessionId, status);
                }
                else if (status === "stopped" || status === "stopping" || status === "logged_out") {
                    this.cancelReconnectTimer(sessionId);
                    if (status === "logged_out")
                        this.reconnectAttempts.delete(sessionId);
                }
            }
            this.emitSession(sessionId, "status", info);
        });
        adapter.on("error", (data) => {
            const entry = this.sessions.get(sessionId);
            const before = entry?.info.status;
            const online = entry && (before === "online" || before === "reconnecting");
            if (entry && !online) {
                this.updateInfo(sessionId, {
                    status: "failed",
                    error: String((data && data.error) || (data && data.message) || data)
                });
                if (before !== "stopping" && before !== "stopped" && before !== "logged_out") {
                    this.scheduleReconnect(sessionId, "error");
                }
            }
            else if (entry && data && (data.error || data.message)) {
                this.updateInfo(sessionId, { error: String(data.error || data.message) });
            }
            this.emitSession(sessionId, "error", data);
        });
        adapter.on("ready", (data) => this.emitSession(sessionId, "ready", data));
        adapter.on("prepare", (data) => this.emitSession(sessionId, "prepare", data));
        adapter.on("connect", (data) => this.emitSession(sessionId, "connect", data));
        adapter.on("reconnecting", (data) => this.emitSession(sessionId, "reconnecting", data));
        adapter.on("disconnected", (data) => this.emitSession(sessionId, "disconnected", data));
        adapter.on("message", (data) => this.emitSession(sessionId, "message", data));
        adapter.on("interaction", (data) => this.emitSession(sessionId, "interaction", data));
        adapter.on("message_update", (data) => this.emitSession(sessionId, "message_update", data));
    }
    listSessions() {
        return [...this.sessions.values()].map((e) => ({ ...e.info }));
    }
    getSession(sessionId) {
        return this.sessions.get(sessionId)?.adapter || null;
    }
    getSessionOptions(sessionId) {
        const entry = this.sessions.get(sessionId);
        return entry ? { ...entry.opts } : null;
    }
    /** Internal read-only view of a session's options (no per-message copy). */
    peekSessionOptions(sessionId) {
        const entry = this.sessions.get(sessionId);
        return entry ? entry.opts : null;
    }
    getStatus(sessionId) {
        return this.sessions.get(sessionId)?.info.status || null;
    }
    async startEntry(sessionId, entry) {
        const { platform, accountId } = entry.info;
        try {
            this.acquireProcessLock(sessionId, platform, accountId);
            entry.startedAt = Date.now();
            this.updateInfo(sessionId, { status: "starting", error: undefined });
            await entry.adapter.initialize();
            await entry.adapter.connect();
            const actual = entry.adapter.status;
            if (actual === "online" || actual === "awaiting_auth" || actual === "connecting") {
                this.updateInfo(sessionId, { status: actual, error: undefined });
            }
            else {
                this.updateInfo(sessionId, { status: "online", error: undefined });
            }
            this.emitSession(sessionId, "started", {});
        }
        catch (e) {
            this.releaseProcessLock(sessionId);
            const error = String(e?.message || e);
            this.updateInfo(sessionId, { status: "failed", error });
            this.emitSession(sessionId, "failed", { error });
            // Adapters that simply throw from connect() do not emit a status event;
            // schedule the same recovery path unless this was a lock conflict.
            if (!/locked by another process/.test(error))
                this.scheduleReconnect(sessionId, "failed");
            throw e;
        }
    }
    async add(opts) {
        const platform = (opts.platform || "whatsapp");
        if (!this.isKnownPlatform(platform)) {
            throw new Error(`Unknown platform: ${platform}`);
        }
        const accountId = String(opts.accountId || "");
        if (!(0, session_types_js_1.validateAccountId)(accountId)) {
            throw new Error(`Invalid account ID: ${accountId}`);
        }
        const sessionId = (0, session_types_js_1.qualifySessionId)(platform, accountId);
        return this.withLock(sessionId, async () => {
            if (this.sessions.has(sessionId)) {
                throw new Error(`Session already exists: ${sessionId}`);
            }
            const normalised = { ...opts, platform, accountId };
            // Create the adapter first so a failing adapter factory does not leave
            // stale metadata behind for recover() to pick up on the next boot.
            const entryAdapter = await this.createAdapter(sessionId, platform, accountId, normalised);
            const info = {
                sessionId,
                platform,
                accountId,
                status: "stopped",
                updatedAt: Date.now()
            };
            this.sessions.set(sessionId, { adapter: entryAdapter, info, opts: normalised });
            this.wireAdapter(sessionId, entryAdapter);
            this.saveMeta(platform, accountId, normalised);
            return entryAdapter;
        });
    }
    async start(sessionId) {
        if (!this.sessions.has(sessionId))
            throw new Error(`Session not found: ${sessionId}`);
        this.cancelReconnect(sessionId);
        return this.withLock(sessionId, async () => {
            const entry = this.sessions.get(sessionId);
            if (!entry)
                throw new Error(`Session not found: ${sessionId}`);
            const { info } = entry;
            if (info.status === "online" || info.status === "connecting" || info.status === "starting")
                return;
            await this.startEntry(sessionId, entry);
        });
    }
    async stop(sessionId) {
        if (!this.sessions.has(sessionId))
            return false;
        this.cancelReconnect(sessionId);
        return this.withLock(sessionId, async () => {
            const entry = this.sessions.get(sessionId);
            if (!entry)
                return false;
            entry.startedAt = undefined;
            try {
                this.updateInfo(sessionId, { status: "stopping" });
                await entry.adapter.disconnect();
                this.updateInfo(sessionId, { status: "stopped", error: undefined });
                this.emitSession(sessionId, "stopped", {});
                return true;
            }
            catch (e) {
                this.updateInfo(sessionId, { status: "failed", error: String(e?.message || e) });
                throw e;
            }
            finally {
                this.releaseProcessLock(sessionId);
            }
        });
    }
    async destroy(sessionId) {
        if (!this.sessions.has(sessionId))
            return false;
        this.cancelReconnect(sessionId);
        return this.withLock(sessionId, async () => {
            const entry = this.sessions.get(sessionId);
            if (!entry)
                return false;
            entry.startedAt = undefined;
            try {
                await entry.adapter.destroy();
            }
            catch { }
            this.releaseProcessLock(sessionId);
            this.sessions.delete(sessionId);
            // Remove persisted session data so it is not resurrected by recover().
            try {
                const parsed = (0, session_types_js_1.parseSessionId)(sessionId);
                if (parsed)
                    node_fs_1.default.rmSync(this.sessionPath(parsed.platform, parsed.accountId), { recursive: true, force: true });
            }
            catch { }
            this.emitSession(sessionId, "destroyed", {});
            return true;
        });
    }
    async restart(sessionId) {
        if (!this.sessions.has(sessionId))
            throw new Error(`Session not found: ${sessionId}`);
        this.cancelReconnect(sessionId);
        return this.withLock(sessionId, async () => {
            const entry = this.sessions.get(sessionId);
            if (!entry)
                throw new Error(`Session not found: ${sessionId}`);
            entry.startedAt = undefined;
            try {
                this.updateInfo(sessionId, { status: "stopping" });
                await entry.adapter.disconnect();
                this.updateInfo(sessionId, { status: "stopped", error: undefined });
                this.emitSession(sessionId, "stopped", { restart: true });
            }
            catch (e) {
                this.updateInfo(sessionId, { status: "failed", error: String(e?.message || e) });
                this.releaseProcessLock(sessionId);
                throw e;
            }
            this.releaseProcessLock(sessionId);
            await this.startEntry(sessionId, entry);
        });
    }
    async stopAll() {
        const ids = [...this.sessions.keys()];
        await Promise.all(ids.map((id) => this.stop(id).catch(() => { })));
    }
    async destroyAll() {
        const ids = [...this.sessions.keys()];
        await Promise.all(ids.map((id) => this.destroy(id).catch(() => { })));
    }
    recover() {
        if (this.recoverPromise)
            return this.recoverPromise;
        const run = this.runRecover().finally(() => {
            if (this.recoverPromise === run)
                this.recoverPromise = null;
        });
        this.recoverPromise = run;
        return run;
    }
    async runRecover() {
        const recovered = [];
        const failed = [];
        let dirs;
        try {
            dirs = node_fs_1.default
                .readdirSync(this.dir, { withFileTypes: true })
                .filter((e) => e.isDirectory())
                .map((e) => e.name);
        }
        catch {
            return { recovered, failed };
        }
        for (const platformName of dirs) {
            if (!this.isKnownPlatform(platformName))
                continue;
            const platform = platformName;
            const platformDir = node_path_1.default.join(this.dir, platformName);
            let accounts;
            try {
                accounts = node_fs_1.default
                    .readdirSync(platformDir, { withFileTypes: true })
                    .filter((e) => e.isDirectory())
                    .map((e) => e.name);
            }
            catch {
                continue;
            }
            for (const accountId of accounts) {
                if (!(0, session_types_js_1.validateAccountId)(accountId))
                    continue;
                const sessionId = (0, session_types_js_1.qualifySessionId)(platform, accountId);
                if (this.sessions.has(sessionId))
                    continue;
                const meta = this.readMeta(platform, accountId);
                // WhatsApp can recover from creds.json alone; bots need their saved token.
                if (!meta) {
                    if (platform !== "whatsapp")
                        continue;
                    let hasCreds = false;
                    try {
                        hasCreds = node_fs_1.default.existsSync(node_path_1.default.join(platformDir, accountId, "creds.json"));
                    }
                    catch { }
                    if (!hasCreds)
                        continue;
                }
                const sessionOpts = meta || { platform, accountId };
                let locked = false;
                try {
                    const adapter = await this.createAdapter(sessionId, platform, accountId, sessionOpts);
                    const info = {
                        sessionId,
                        platform,
                        accountId,
                        status: "stopped",
                        updatedAt: Date.now()
                    };
                    const entry = { adapter, info, opts: sessionOpts };
                    this.sessions.set(sessionId, entry);
                    this.wireAdapter(sessionId, adapter);
                    try {
                        this.reconnectAttempts.delete(sessionId);
                        this.acquireProcessLock(sessionId, platform, accountId);
                        locked = true;
                        entry.startedAt = Date.now();
                        this.updateInfo(sessionId, { status: "starting" });
                        await adapter.initialize();
                        await adapter.connect();
                        const actual = adapter.status;
                        this.updateInfo(sessionId, {
                            status: actual === "online" || actual === "awaiting_auth" || actual === "connecting"
                                ? actual
                                : "online",
                            error: undefined
                        });
                        recovered.push(sessionId);
                        this.emitSession(sessionId, "started", { recovered: true });
                    }
                    catch (e) {
                        if (locked)
                            this.releaseProcessLock(sessionId);
                        const error = String(e?.message || e);
                        failed.push({ sessionId, error });
                        this.updateInfo(sessionId, { status: "failed", error });
                        this.emitSession(sessionId, "failed", { error });
                        if (!/locked by another process/.test(error))
                            this.scheduleReconnect(sessionId, "failed");
                    }
                }
                catch (e) {
                    failed.push({ sessionId, error: String(e?.message || e) });
                }
            }
        }
        return { recovered, failed };
    }
    shutdown() {
        if (this.shutdownPromise)
            return this.shutdownPromise;
        this.shuttingDown = true;
        for (const id of [...this.reconnectTimers.keys()])
            this.cancelReconnectTimer(id);
        this.reconnectAttempts.clear();
        this.shutdownPromise = Promise.allSettled([...this.sessions.keys()].map((id) => this.stop(id).catch(() => { }))).then(() => {
            // Release any locks left over from sessions whose disconnect failed.
            for (const id of [...this.processLocks.keys()])
                this.releaseProcessLock(id);
        });
        return this.shutdownPromise;
    }
}
exports.SessionManager = SessionManager;
function createSessionManager(opts = {}) {
    return new SessionManager(opts);
}
