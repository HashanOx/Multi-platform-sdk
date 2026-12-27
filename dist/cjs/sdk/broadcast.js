"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.BroadcastEngine = void 0;
exports.isOptOutMessage = isOptOutMessage;
exports.optOutKey = optOutKey;
exports.createBroadcastEngine = createBroadcastEngine;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_events_1 = require("node:events");
const session_types_js_1 = require("./session-types.js");
const DEFAULT_OPT_OUT = [/^\/(stop|unsubscribe|optout|opt-out)$/i, /^stop$/i];
/** True when a message text is an unsubscribe request. */
function isOptOutMessage(text, patterns = DEFAULT_OPT_OUT) {
    const t = String(text == null ? "" : text).trim();
    if (!t)
        return false;
    return patterns.some((re) => {
        try {
            if (re.global || re.sticky)
                re.lastIndex = 0;
            const matched = re.test(t);
            if (re.global || re.sticky)
                re.lastIndex = 0;
            return matched;
        }
        catch {
            return false;
        }
    });
}
function optOutKey(platform, chatId) {
    return `${platform}:${chatId}`;
}
function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
function extractMessageId(out) {
    if (!out || typeof out !== "object")
        return null;
    const id = out?.key?.id ?? out?.message_id ?? out?.id ?? null;
    return id === null || id === undefined ? null : String(id);
}
function renderTemplate(tpl, vars) {
    return tpl.replace(/\{\{\s*(\w+)\s*\}\}|\{(\w+)\}/g, (match, a, b) => {
        const key = a ?? b ?? "";
        return Object.prototype.hasOwnProperty.call(vars, key) ? vars[key] : match;
    });
}
/**
 * Reservation-based rate limiter. `wait()` claims the next send slot, so
 * concurrent workers never exceed the configured rate.
 */
class SlotLimiter {
    nextAt = 0;
    intervalMs;
    constructor(ratePerSecond) {
        this.intervalMs = ratePerSecond > 0 ? 1000 / ratePerSecond : 0;
    }
    async wait() {
        if (this.intervalMs <= 0)
            return;
        const now = Date.now();
        const slot = Math.max(now, this.nextAt);
        this.nextAt = slot + this.intervalMs;
        if (slot > now)
            await sleep(slot - now);
    }
}
/**
 * Cross-platform broadcast engine with throttling (global + per-platform),
 * concurrency, retries, opt-outs, checkpoint/resume and per-recipient results.
 * Accepts unified rich content (`{ image, caption, buttons }`, etc.) as well as
 * plain strings.
 */
class BroadcastEngine extends node_events_1.EventEmitter {
    bot;
    opts;
    optOuts = new Set();
    constructor(bot, opts = {}) {
        super();
        this.bot = bot;
        this.opts = { ratePerSecond: 5, maxRetries: 2, retryDelayMs: 500, dedupe: true, concurrency: 1, ...opts };
        if (this.opts.optOutFile)
            this.loadOptOuts(this.opts.optOutFile);
    }
    /** Emit without letting a user listener break broadcast internals. */
    emitSafe(event, payload) {
        try {
            this.emit(event, payload);
        }
        catch { }
    }
    storageError(kind, action, file, error) {
        const detail = String(error?.message || error);
        try {
            this.opts.logger?.warn?.("broadcast storage error", { kind, action, file, error: detail });
        }
        catch { }
        try {
            this.opts.onStorageError?.(error, { kind, action, file });
        }
        catch { }
        this.emitSafe("storage:error", { kind, action, file, error: detail });
    }
    loadOptOuts(file) {
        let raw;
        try {
            raw = node_fs_1.default.readFileSync(file, "utf8");
        }
        catch (error) {
            if (error && error.code === "ENOENT")
                return;
            this.storageError("optout", "load", file, error);
            return;
        }
        try {
            const parsed = JSON.parse(raw);
            if (!Array.isArray(parsed))
                throw new Error("opt-out file must contain a JSON array");
            for (const key of parsed)
                if (typeof key === "string" && key)
                    this.optOuts.add(key);
        }
        catch (error) {
            this.storageError("optout", "load", file, error);
        }
    }
    saveOptOuts() {
        const file = this.opts.optOutFile;
        if (!file)
            return;
        const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
        try {
            node_fs_1.default.mkdirSync(node_path_1.default.dirname(node_path_1.default.resolve(file)), { recursive: true });
            node_fs_1.default.writeFileSync(tmp, JSON.stringify([...this.optOuts], null, 2));
            node_fs_1.default.renameSync(tmp, file);
        }
        catch (error) {
            try {
                node_fs_1.default.unlinkSync(tmp);
            }
            catch { }
            this.storageError("optout", "save", file, error);
        }
    }
    /** Record an opt-out for a chat. Persisted immediately when `optOutFile` is set. */
    optOut(platform, chatId) {
        const key = optOutKey(String(platform), String(chatId));
        if (!this.optOuts.has(key)) {
            this.optOuts.add(key);
            this.saveOptOuts();
            this.emitSafe("optout", { platform: String(platform), chatId: String(chatId), key });
        }
        return key;
    }
    /** Remove an opt-out. Returns true when one existed. */
    optIn(platform, chatId) {
        const had = this.optOuts.delete(optOutKey(String(platform), String(chatId)));
        if (had)
            this.saveOptOuts();
        return had;
    }
    isOptedOut(platform, chatId) {
        return this.optOuts.has(optOutKey(String(platform), String(chatId)));
    }
    getOptOuts() {
        return [...this.optOuts];
    }
    /**
     * Listen to incoming messages and opt chats out automatically when they send
     * `/stop`, `/unsubscribe` or `stop`. Returns an unsubscribe function.
     */
    attach(bot = this.bot) {
        if (!bot || typeof bot.on !== "function")
            return () => { };
        const listener = (msg) => {
            if (!msg || !msg.platform || !msg.chat || !msg.chat.id)
                return;
            const text = msg.message ? msg.message.text : msg.text;
            if (!isOptOutMessage(text, this.opts.optOutPatterns))
                return;
            this.optOut(msg.platform, msg.chat.id);
            this.emitSafe("optout:message", msg);
        };
        bot.on("message", listener);
        return () => {
            if (typeof bot.off === "function")
                bot.off("message", listener);
        };
    }
    async resolveContent(message, recipient) {
        const vars = {
            name: recipient.name ?? "",
            chatId: recipient.chatId,
            platform: recipient.platform,
            key: optOutKey(recipient.platform, recipient.chatId)
        };
        if (recipient.vars) {
            for (const [k, v] of Object.entries(recipient.vars))
                vars[k] = String(v);
        }
        if (typeof message === "string")
            return renderTemplate(message, vars);
        if (message && typeof message === "object") {
            if (typeof message.render === "function")
                return await message.render(recipient);
            if (message.content !== undefined) {
                return typeof message.content === "string" ? renderTemplate(message.content, vars) : message.content;
            }
            return renderTemplate(message.text ?? "", vars);
        }
        return String(message ?? "");
    }
    resolveSession(recipient) {
        let sessionId = recipient.sessionId;
        if (!sessionId && recipient.accountId) {
            sessionId = (0, session_types_js_1.qualifySessionId)(recipient.platform, recipient.accountId);
        }
        if (!sessionId) {
            let sessions;
            try {
                sessions = (this.bot.listSessions?.() || []).filter((s) => s.platform === recipient.platform);
            }
            catch {
                sessions = [];
            }
            const online = sessions.filter((s) => s.status === "online");
            const pool = online.length ? online : sessions;
            if (pool.length === 1)
                sessionId = pool[0].sessionId;
            else if (pool.length === 0)
                return { reason: "no_session" };
            else
                return { reason: "ambiguous_session" };
        }
        const adapter = this.bot.getSession(sessionId);
        if (!adapter)
            return { sessionId, reason: "no_session" };
        return { sessionId, adapter };
    }
    loadCheckpoint(file, resume) {
        if (!resume)
            return null;
        let raw;
        try {
            raw = node_fs_1.default.readFileSync(file, "utf8");
        }
        catch (error) {
            if (error && error.code === "ENOENT")
                return null;
            this.storageError("checkpoint", "load", file, error);
            return null;
        }
        try {
            const parsed = JSON.parse(raw);
            if (!parsed ||
                typeof parsed !== "object" ||
                Array.isArray(parsed) ||
                !parsed.completed ||
                typeof parsed.completed !== "object" ||
                Array.isArray(parsed.completed)) {
                throw new Error("invalid checkpoint file");
            }
            return parsed;
        }
        catch (error) {
            this.storageError("checkpoint", "load", file, error);
            return null;
        }
    }
    saveCheckpoint(file, cp, lastSaveAt) {
        const now = Date.now();
        if (now - lastSaveAt < 150)
            return lastSaveAt;
        const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
        try {
            cp.updatedAt = now;
            node_fs_1.default.mkdirSync(node_path_1.default.dirname(node_path_1.default.resolve(file)), { recursive: true });
            node_fs_1.default.writeFileSync(tmp, JSON.stringify(cp, null, 2));
            node_fs_1.default.renameSync(tmp, file);
        }
        catch (error) {
            try {
                node_fs_1.default.unlinkSync(tmp);
            }
            catch { }
            this.storageError("checkpoint", "save", file, error);
        }
        return now;
    }
    /**
     * Send one message to many recipients. Per-recipient failures never throw —
     * inspect the returned `results`.
     */
    async broadcast(recipients, message, overrides = {}) {
        const startedAt = Date.now();
        const opts = { ...this.opts, ...overrides };
        const finite = (value, fallback) => {
            const n = Number(value);
            return Number.isFinite(n) ? n : fallback;
        };
        const rate = Math.max(0, finite(opts.ratePerSecond ?? 5, 5));
        const maxRetries = Math.max(0, Math.trunc(finite(opts.maxRetries ?? 2, 2)));
        const retryDelayMs = Math.max(0, finite(opts.retryDelayMs ?? 500, 500));
        const concurrency = Math.min(50, Math.max(1, Math.trunc(finite(opts.concurrency ?? 1, 1))));
        const jobId = opts.jobId || `job-${startedAt}-${Math.random().toString(36).slice(2, 8)}`;
        // Dedupe recipients, keeping their order.
        const queue = [];
        const seen = new Set();
        for (const raw of recipients || []) {
            if (!raw || !raw.platform || !raw.chatId)
                continue;
            const recipient = { ...raw, chatId: String(raw.chatId) };
            const key = optOutKey(recipient.platform, recipient.chatId);
            if (opts.dedupe !== false) {
                if (seen.has(key))
                    continue;
                seen.add(key);
            }
            queue.push(recipient);
        }
        const total = queue.length;
        // Checkpoint setup (resumable jobs).
        const stateFile = opts.stateFile;
        let checkpoint = null;
        if (stateFile) {
            const existing = this.loadCheckpoint(stateFile, !!opts.resume);
            checkpoint = existing || { jobId, createdAt: startedAt, updatedAt: startedAt, completed: {} };
            if (!existing) {
                try {
                    node_fs_1.default.mkdirSync(node_path_1.default.dirname(node_path_1.default.resolve(stateFile)), { recursive: true });
                    node_fs_1.default.writeFileSync(stateFile, JSON.stringify(checkpoint, null, 2));
                }
                catch (error) {
                    this.storageError("checkpoint", "save", stateFile, error);
                }
            }
        }
        let lastCheckpointSave = 0;
        const persistCheckpoint = (force = false) => {
            if (!stateFile || !checkpoint)
                return;
            if (force)
                lastCheckpointSave = 0;
            lastCheckpointSave = this.saveCheckpoint(stateFile, checkpoint, lastCheckpointSave);
        };
        const globalLimiter = new SlotLimiter(rate);
        const platformLimiters = new Map();
        for (const [platform, platformRate] of Object.entries(opts.platformRateLimits || {})) {
            if (typeof platformRate === "number") {
                platformLimiters.set(platform, new SlotLimiter(platformRate));
            }
        }
        const limiterFor = (platform) => platformLimiters.get(platform) || globalLimiter;
        const results = new Array(total);
        let sent = 0;
        let failed = 0;
        let skipped = 0;
        let cursor = 0;
        let stopFlag = false;
        let fatal;
        const finish = (index, result, cpKey) => {
            results[index] = result;
            if (result.status === "sent")
                sent++;
            else if (result.status === "failed")
                failed++;
            else
                skipped++;
            if (checkpoint && cpKey && !result.resumed) {
                checkpoint.completed[cpKey] = {
                    status: result.status,
                    attempts: result.attempts,
                    ...(result.messageId !== undefined ? { messageId: result.messageId } : {}),
                    ...(result.reason ? { reason: result.reason } : {}),
                    ...(result.error ? { error: result.error } : {}),
                    at: Date.now()
                };
                persistCheckpoint();
            }
            const progress = { index, total, result, sent, failed, skipped };
            try {
                opts.onProgress?.(progress);
            }
            catch { }
            this.emitSafe("progress", progress);
            if (result.status === "failed" && opts.stopOnError)
                stopFlag = true;
        };
        const processOne = async (index) => {
            const recipient = queue[index];
            const key = optOutKey(recipient.platform, recipient.chatId);
            const base = { platform: recipient.platform, chatId: recipient.chatId };
            // Resume: skip items already completed in a previous run.
            if (checkpoint && opts.resume) {
                const done = checkpoint.completed[key];
                if (done && (done.status === "sent" || done.status === "skipped")) {
                    finish(index, {
                        ...base,
                        status: done.status,
                        attempts: done.attempts || 0,
                        ...(done.messageId !== undefined ? { messageId: done.messageId } : {}),
                        ...(done.reason ? { reason: done.reason } : {}),
                        resumed: true
                    });
                    return;
                }
            }
            if (this.optOuts.has(key)) {
                finish(index, { ...base, status: "skipped", attempts: 0, reason: "opted_out" }, key);
                return;
            }
            const resolved = this.resolveSession(recipient);
            if (!resolved.adapter) {
                finish(index, {
                    ...base,
                    ...(resolved.sessionId ? { sessionId: resolved.sessionId } : {}),
                    status: "skipped",
                    attempts: 0,
                    reason: resolved.reason || "no_session"
                }, key);
                return;
            }
            let content;
            try {
                content = await this.resolveContent(message, recipient);
            }
            catch (e) {
                finish(index, {
                    ...base,
                    sessionId: resolved.sessionId,
                    status: "failed",
                    attempts: 0,
                    error: "render: " + String(e?.message || e)
                }, key);
                return;
            }
            const maxAttempts = 1 + maxRetries;
            let attempts = 0;
            let messageId = null;
            let lastError;
            const limiter = limiterFor(recipient.platform);
            for (let attempt = 1; attempt <= maxAttempts; attempt++) {
                attempts = attempt;
                await limiter.wait();
                try {
                    const out = await resolved.adapter.sendMessage(recipient.chatId, content);
                    messageId = extractMessageId(out);
                    lastError = undefined;
                    break;
                }
                catch (e) {
                    lastError = e;
                    if (attempt < maxAttempts && retryDelayMs > 0) {
                        await sleep(retryDelayMs * Math.pow(2, attempt - 1));
                    }
                }
            }
            if (lastError === undefined) {
                finish(index, { ...base, sessionId: resolved.sessionId, status: "sent", attempts, messageId }, key);
            }
            else {
                finish(index, {
                    ...base,
                    sessionId: resolved.sessionId,
                    status: "failed",
                    attempts,
                    error: String(lastError?.message || lastError)
                }, key);
            }
        };
        try {
            const workers = [];
            for (let w = 0; w < Math.min(concurrency, Math.max(1, total)); w++) {
                workers.push((async () => {
                    while (!stopFlag && !fatal) {
                        const i = cursor++;
                        if (i >= total)
                            break;
                        await processOne(i);
                    }
                })());
            }
            await Promise.all(workers);
        }
        catch (e) {
            fatal = e;
        }
        if (fatal)
            throw fatal;
        // Include jobs completed before a crash that were not in this queue? No —
        // results cover this queue; resumed entries are flagged.
        const finalResults = results.filter((r) => !!r);
        persistCheckpoint(true);
        opts.logger?.info?.("broadcast finished", {
            jobId: checkpoint?.jobId || jobId,
            total,
            sent,
            failed,
            skipped,
            durationMs: Date.now() - startedAt
        });
        const finishedAt = Date.now();
        return {
            total,
            sent,
            failed,
            skipped,
            results: finalResults,
            startedAt,
            finishedAt,
            durationMs: finishedAt - startedAt,
            jobId: checkpoint?.jobId || jobId
        };
    }
}
exports.BroadcastEngine = BroadcastEngine;
function createBroadcastEngine(bot, opts = {}) {
    return new BroadcastEngine(bot, opts);
}
