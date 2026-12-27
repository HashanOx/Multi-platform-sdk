import path from "node:path";
import { Database } from "../lib/database.js";
import type { DatabaseDriver } from "../lib/database.js";
import { createModel } from "./models.js";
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
export class PersistentStore {
  readonly name: string;
  private data: Record<string, unknown>;
  private driver?: DatabaseDriver;
  private dirty = false;
  private saving: Promise<void> | null = null;
  private closed = false;
  private closing: Promise<void> | null = null;
  private writeError: unknown = null;
  private readonly onError?: (error: unknown) => void;

  constructor(
    driver?: DatabaseDriver,
    initial: Record<string, unknown> = {},
    name = "store",
    onError?: (error: unknown) => void
  ) {
    this.driver = driver;
    this.data = Object.assign(Object.create(null) as Record<string, unknown>, initial || {});
    this.name = name;
    this.onError = onError;
  }

  /** Open (and load) a store from a file path or database URL. */
  static async open(opts: StoreOptions = {}): Promise<PersistentStore> {
    const name = opts.name || "sdk";
    let driver = opts.driver;
    if (!driver) {
      const target = opts.url ?? path.join(process.cwd(), "data", `${name}.json`);
      const system = Database.create(target, name);
      driver = system.database;
    }
    let initial: Record<string, unknown> = {};
    try {
      const fetched = await driver.fetch();
      if (fetched && typeof fetched === "object") initial = fetched;
    } catch (e: any) {
      if (e && e.code !== "ENOENT") throw e;
    }
    return new PersistentStore(driver, initial, name, opts.onError);
  }

  private assertOpen(): void {
    if (this.closed) throw new Error("PersistentStore is closed");
  }

  get<T = unknown>(key: string): T | undefined {
    if (!Object.prototype.hasOwnProperty.call(this.data, key)) return undefined;
    return this.data[key] as T | undefined;
  }

  has(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.data, key);
  }

  set(key: string, value: unknown): void {
    this.assertOpen();
    this.data[key] = value;
    this.persist();
  }

  delete(key: string): boolean {
    this.assertOpen();
    if (!Object.prototype.hasOwnProperty.call(this.data, key)) return false;
    delete this.data[key];
    this.persist();
    return true;
  }

  keys(prefix = ""): string[] {
    return Object.keys(this.data).filter((k) => k.startsWith(prefix));
  }

  entries(prefix = ""): [string, unknown][] {
    return this.keys(prefix).map((k) => [k, this.data[k]]);
  }

  snapshot(): Record<string, unknown> {
    return Object.fromEntries(Object.entries(this.data));
  }

  /** Create a typed model backed by this store. */
  model<T = Record<string, unknown>>(options: Omit<ModelOptions<T>, "store">): TypedModel<T> {
    return createModel<T>({ ...options, store: this });
  }

  /** Resolves when all queued writes have completed; rejects if the latest write failed. */
  async flush(): Promise<void> {
    while (this.saving) await this.saving;
    if (this.writeError !== null) throw this.writeError;
  }

  private persist(): void {
    if (this.closed || !this.driver) return;
    this.dirty = true;
    if (!this.saving) this.saving = this.drainWrites();
  }

  /**
   * Save the latest snapshot, then keep looping while new writes arrived
   * during the save. Multiple `set()` calls made while a write is in flight
   * collapse into a single follow-up save instead of queueing one per call.
   */
  private async drainWrites(): Promise<void> {
    const driver = this.driver;
    try {
      while (this.dirty && driver) {
        this.dirty = false;
        try {
          await driver.save({ ...this.data });
          this.writeError = null;
        } catch (error) {
          this.writeError = error;
          try {
            this.onError?.(error);
          } catch {}
        }
      }
    } finally {
      this.saving = null;
    }
  }

  /** Flush pending writes and release the driver. Rejects if a write failed. */
  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = (async () => {
      let failed: unknown = null;
      try {
        await this.flush();
      } catch (error) {
        failed = error;
      }
      this.closed = true;
      try {
        await this.driver?.close?.();
      } catch {}
      if (failed !== null) throw failed;
    })();
    return this.closing;
  }
}

/** Open a store from options, or pass through an existing store. */
export async function openStore(store?: PersistentStore | StoreOptions): Promise<PersistentStore> {
  if (store instanceof PersistentStore) return store;
  return PersistentStore.open(store || {});
}
