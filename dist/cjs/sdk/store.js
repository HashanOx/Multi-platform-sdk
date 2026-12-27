"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.PersistentStore = void 0;
exports.openStore = openStore;
const node_path_1 = __importDefault(require("node:path"));
const database_js_1 = require("../lib/database.js");
const models_js_1 = require("./models.js");
/**
 * Small namespaced key-value store backed by lib's `Database` drivers.
 *
 * Reads are synchronous against an in-memory cache once `open()` resolves;
 * writes update the cache immediately and persist asynchronously (in order,
 * coalescing concurrent writes). `flush()` waits for pending writes.
 */
class PersistentStore {
    name;
    data;
    driver;
    dirty = false;
    saving = null;
    closed = false;
    closing = null;
    writeError = null;
    onError;
    constructor(driver, initial = {}, name = "store", onError) {
        this.driver = driver;
        this.data = Object.assign(Object.create(null), initial || {});
        this.name = name;
        this.onError = onError;
    }
    /** Open (and load) a store from a file path or database URL. */
    static async open(opts = {}) {
        const name = opts.name || "sdk";
        let driver = opts.driver;
        if (!driver) {
            const target = opts.url ?? node_path_1.default.join(process.cwd(), "data", `${name}.json`);
            const system = database_js_1.Database.create(target, name);
            driver = system.database;
        }
        let initial = {};
        try {
            const fetched = await driver.fetch();
            if (fetched && typeof fetched === "object")
                initial = fetched;
        }
        catch (e) {
            if (e && e.code !== "ENOENT")
                throw e;
        }
        return new PersistentStore(driver, initial, name, opts.onError);
    }
    assertOpen() {
        if (this.closed)
            throw new Error("PersistentStore is closed");
    }
    get(key) {
        if (!Object.prototype.hasOwnProperty.call(this.data, key))
            return undefined;
        return this.data[key];
    }
    has(key) {
        return Object.prototype.hasOwnProperty.call(this.data, key);
    }
    set(key, value) {
        this.assertOpen();
        this.data[key] = value;
        this.persist();
    }
    delete(key) {
        this.assertOpen();
        if (!Object.prototype.hasOwnProperty.call(this.data, key))
            return false;
        delete this.data[key];
        this.persist();
        return true;
    }
    keys(prefix = "") {
        return Object.keys(this.data).filter((k) => k.startsWith(prefix));
    }
    entries(prefix = "") {
        return this.keys(prefix).map((k) => [k, this.data[k]]);
    }
    snapshot() {
        return Object.fromEntries(Object.entries(this.data));
    }
    /** Create a typed model backed by this store. */
    model(options) {
        return (0, models_js_1.createModel)({ ...options, store: this });
    }
    /** Resolves when all queued writes have completed; rejects if the latest write failed. */
    async flush() {
        while (this.saving)
            await this.saving;
        if (this.writeError !== null)
            throw this.writeError;
    }
    persist() {
        if (this.closed || !this.driver)
            return;
        this.dirty = true;
        if (!this.saving)
            this.saving = this.drainWrites();
    }
    /**
     * Save the latest snapshot, then keep looping while new writes arrived
     * during the save. Multiple `set()` calls made while a write is in flight
     * collapse into a single follow-up save instead of queueing one per call.
     */
    async drainWrites() {
        const driver = this.driver;
        try {
            while (this.dirty && driver) {
                this.dirty = false;
                try {
                    await driver.save({ ...this.data });
                    this.writeError = null;
                }
                catch (error) {
                    this.writeError = error;
                    try {
                        this.onError?.(error);
                    }
                    catch { }
                }
            }
        }
        finally {
            this.saving = null;
        }
    }
    /** Flush pending writes and release the driver. Rejects if a write failed. */
    close() {
        if (this.closing)
            return this.closing;
        this.closing = (async () => {
            let failed = null;
            try {
                await this.flush();
            }
            catch (error) {
                failed = error;
            }
            this.closed = true;
            try {
                await this.driver?.close?.();
            }
            catch { }
            if (failed !== null)
                throw failed;
        })();
        return this.closing;
    }
}
exports.PersistentStore = PersistentStore;
/** Open a store from options, or pass through an existing store. */
async function openStore(store) {
    if (store instanceof PersistentStore)
        return store;
    return PersistentStore.open(store || {});
}
