import path from "node:path";
import { Database } from "../lib/database.js";
import { createModel } from "./models.js";
/**
 * Small namespaced key-value store backed by lib's `Database` drivers.
 *
 * Reads are synchronous against an in-memory cache once `open()` resolves;
 * writes update the cache immediately and persist asynchronously (in order,
 * coalescing concurrent writes). `flush()` waits for pending writes.
 */
export class PersistentStore {
    name;
    data;
    driver;
    saveChain = Promise.resolve();
    closed = false;
    writeError = null;
    onError;
    constructor(driver, initial = {}, name = "store", onError) {
        this.driver = driver;
        this.data = { ...initial };
        this.name = name;
        this.onError = onError;
    }
    /** Open (and load) a store from a file path or database URL. */
    static async open(opts = {}) {
        const name = opts.name || "sdk";
        let driver = opts.driver;
        if (!driver) {
            const target = opts.url ?? path.join(process.cwd(), "data", `${name}.json`);
            const system = Database.create(target, name);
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
    get(key) {
        return this.data[key];
    }
    has(key) {
        return Object.prototype.hasOwnProperty.call(this.data, key);
    }
    set(key, value) {
        this.data[key] = value;
        this.persist();
    }
    delete(key) {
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
        return { ...this.data };
    }
    /** Create a typed model backed by this store. */
    model(options) {
        return createModel({ ...options, store: this });
    }
    /** Resolves when all queued writes have completed; rejects if the latest write failed. */
    async flush() {
        await this.saveChain;
        if (this.writeError !== null)
            throw this.writeError;
    }
    persist() {
        if (this.closed || !this.driver)
            return;
        const driver = this.driver;
        const run = async () => {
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
        };
        this.saveChain = this.saveChain.then(run, run);
    }
    /** Flush pending writes and release the driver. Rejects if a write failed. */
    async close() {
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
    }
}
/** Open a store from options, or pass through an existing store. */
export async function openStore(store) {
    if (store instanceof PersistentStore)
        return store;
    return PersistentStore.open(store || {});
}
