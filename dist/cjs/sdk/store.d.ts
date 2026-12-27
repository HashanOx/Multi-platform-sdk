import type { DatabaseDriver } from "../lib/database.js";
import type { ModelOptions, TypedModel } from "./models.js";
export interface StoreOptions {
    /**
     * Storage target, resolved through lib's Database (JSON file path, bare path,
     * or `sqlite://` / `redis://` / `mysql://` / `postgres://` / `mongodb://`).
     * Defaults to `<cwd>/data/<name>.json`.
     */
    url?: string | null;
    /** Store name used for default file paths / DB tables (default `"sdk"`). */
    name?: string;
    /** Optional pre-built driver (advanced). */
    driver?: DatabaseDriver;
    /**
     * Called when a background write fails. `flush()` and `close()` also reject
     * with the last write error so callers can handle it synchronously.
     */
    onError?: (error: unknown) => void;
}
/**
 * Small namespaced key-value store backed by lib's `Database` drivers.
 *
 * Reads are synchronous against an in-memory cache once `open()` resolves;
 * writes update the cache immediately and persist asynchronously (in order,
 * coalescing concurrent writes). `flush()` waits for pending writes.
 */
export declare class PersistentStore {
    readonly name: string;
    private data;
    private driver?;
    private dirty;
    private saving;
    private closed;
    private closing;
    private writeError;
    private readonly onError?;
    constructor(driver?: DatabaseDriver, initial?: Record<string, unknown>, name?: string, onError?: (error: unknown) => void);
    /** Open (and load) a store from a file path or database URL. */
    static open(opts?: StoreOptions): Promise<PersistentStore>;
    private assertOpen;
    get<T = unknown>(key: string): T | undefined;
    has(key: string): boolean;
    set(key: string, value: unknown): void;
    delete(key: string): boolean;
    keys(prefix?: string): string[];
    entries(prefix?: string): [string, unknown][];
    snapshot(): Record<string, unknown>;
    /** Create a typed model backed by this store. */
    model<T = Record<string, unknown>>(options: Omit<ModelOptions<T>, "store">): TypedModel<T>;
    /** Resolves when all queued writes have completed; rejects if the latest write failed. */
    flush(): Promise<void>;
    private persist;
    /**
     * Save the latest snapshot, then keep looping while new writes arrived
     * during the save. Multiple `set()` calls made while a write is in flight
     * collapse into a single follow-up save instead of queueing one per call.
     */
    private drainWrites;
    /** Flush pending writes and release the driver. Rejects if a write failed. */
    close(): Promise<void>;
}
/** Open a store from options, or pass through an existing store. */
export declare function openStore(store?: PersistentStore | StoreOptions): Promise<PersistentStore>;
