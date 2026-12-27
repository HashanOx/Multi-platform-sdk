"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.setErrorHandler = setErrorHandler;
exports.registerHandler = registerHandler;
exports.attachStore = attachStore;
exports.detachStore = detachStore;
exports.useStore = useStore;
exports.schedule = schedule;
exports.stop = stop;
exports.list = list;
exports.persisted = persisted;
exports.stopAll = stopAll;
exports.restore = restore;
exports.createScheduler = createScheduler;
const node_cron_1 = __importDefault(require("node-cron"));
const store_js_1 = require("./store.js");
const jobs = new Map();
const handlers = new Map();
let store = null;
let errorHandler = null;
const JOB_PREFIX = "job:";
/**
 * Default reporter for job failures when no per-job `onError` is given.
 * Without one, failures are logged to stderr instead of being swallowed.
 * Pass `null` to restore the default logging behavior.
 */
function setErrorHandler(fn) {
    errorHandler = typeof fn === "function" ? fn : null;
}
function reportJobError(error, name, opts) {
    const handler = opts.onError || errorHandler;
    if (handler) {
        try {
            handler(error, name);
            return;
        }
        catch { }
    }
    try {
        const detail = error instanceof Error ? error.stack || error.message : String(error);
        console.error(`[SDK] schedule "${name}" failed: ${detail}`);
    }
    catch { }
}
/** Register a named handler so persisted schedules can be restored after a restart. */
function registerHandler(name, fn) {
    const id = String(name);
    handlers.set(id, fn);
    return () => {
        if (handlers.get(id) === fn)
            handlers.delete(id);
    };
}
function attachStore(target) {
    store = target;
}
function detachStore() {
    store = null;
}
/** Open (or reuse) a persistent store for scheduler metadata. */
async function useStore(target) {
    store = await (0, store_js_1.openStore)(target);
    return store;
}
function schedule(name, expr, fn, opts = {}) {
    const id = String(name);
    const handler = fn || handlers.get(id);
    if (!handler) {
        throw new Error(`No handler registered for schedule "${id}" — pass fn or call registerHandler("${id}", fn) first`);
    }
    if (!node_cron_1.default.validate(expr))
        throw new Error("Invalid cron expression: " + expr);
    const replacingLiveJob = jobs.has(id);
    stop(id, { persist: false });
    const job = node_cron_1.default.schedule(expr, () => {
        // `Promise.resolve().then(handler)` also catches synchronous throws from
        // the handler; failures are reported instead of silently swallowed.
        void Promise.resolve()
            .then(() => handler())
            .catch((error) => reportJobError(error, id, opts));
    }, opts.timezone ? { timezone: opts.timezone } : undefined);
    jobs.set(id, job);
    handlers.set(id, handler);
    if (store) {
        if (opts.persist !== false) {
            store.set(JOB_PREFIX + id, {
                expr,
                ...(opts.timezone ? { timezone: opts.timezone } : {}),
                createdAt: Date.now()
            });
        }
        else if (replacingLiveJob) {
            // Explicitly rescheduling an existing job without persistence must not
            // leave the previous persisted entry behind to be restored later.
            store.delete(JOB_PREFIX + id);
        }
    }
    return job;
}
function stop(name, opts = {}) {
    const id = String(name);
    if (opts.persist !== false && store)
        store.delete(JOB_PREFIX + id);
    const job = jobs.get(id);
    if (!job)
        return false;
    try {
        job.stop();
    }
    catch { }
    try {
        if (typeof job.destroy === "function")
            job.destroy();
    }
    catch { }
    jobs.delete(id);
    return true;
}
function list() {
    return [...jobs.keys()];
}
function persisted() {
    return store ? store.keys(JOB_PREFIX).map((k) => k.slice(JOB_PREFIX.length)) : [];
}
function stopAll(opts = {}) {
    for (const name of [...jobs.keys()])
        stop(name, opts);
}
/**
 * Re-schedule every persisted job whose handler is registered.
 * Jobs with no registered handler are reported in `missing` (and kept in the store).
 */
async function restore() {
    const restored = [];
    const missing = [];
    if (!store)
        return { restored, missing };
    for (const [key, value] of store.entries(JOB_PREFIX)) {
        const id = key.slice(JOB_PREFIX.length);
        const meta = value;
        if (!meta || typeof meta.expr !== "string" || !node_cron_1.default.validate(meta.expr)) {
            missing.push(id);
            continue;
        }
        const handler = handlers.get(id);
        if (!handler) {
            missing.push(id);
            continue;
        }
        if (jobs.has(id)) {
            // Already running in this process; keep its persisted metadata intact.
            restored.push(id);
            continue;
        }
        try {
            schedule(id, meta.expr, handler, {
                ...(meta.timezone ? { timezone: meta.timezone } : {}),
                persist: false
            });
            restored.push(id);
        }
        catch (error) {
            // One invalid/corrupt entry (for example a timezone removed from the
            // runtime) must not prevent the remaining jobs from being restored.
            reportJobError(error, id, {});
            missing.push(id);
        }
    }
    return { restored, missing };
}
/**
 * Attach a store (and by default restore persisted jobs). Register handlers
 * first so restore() can bind them:
 *
 * ```js
 * registerHandler("daily", runDaily)
 * const sched = await createScheduler({ store: { url: "./data/scheduler.json" } })
 * sched.schedule("daily", "0 9 * * *", undefined, { timezone: "Asia/Colombo" })
 * ```
 */
async function createScheduler(opts = {}) {
    if (opts.store)
        await useStore(opts.store);
    const result = opts.autoRestore === false ? { restored: [], missing: [] } : await restore();
    return {
        schedule,
        stop,
        list,
        stopAll,
        restore,
        persisted,
        register: registerHandler,
        store,
        ...result
    };
}
