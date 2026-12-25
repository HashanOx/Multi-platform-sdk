import path from "node:path";
import { Database } from "../lib/database.js";
import type { DatabaseDriver } from "../lib/database.js";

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
  private saveChain: Promise<void> = Promise.resolve();
  private closed = false;

  constructor(driver?: DatabaseDriver, initial: Record<string, unknown> = {}, name = "store") {
    this.driver = driver;
    this.data = { ...initial };
    this.name = name;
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
    return new PersistentStore(driver, initial, name);
  }

  get<T = unknown>(key: string): T | undefined {
    return this.data[key] as T | undefined;
  }

  has(key: string): boolean {
    return Object.prototype.hasOwnProperty.call(this.data, key);
  }

  set(key: string, value: unknown): void {
    this.data[key] = value;
    this.persist();
  }

  delete(key: string): boolean {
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
    return { ...this.data };
  }

  /** Resolves when all queued writes have completed. */
  async flush(): Promise<void> {
    await this.saveChain;
  }

  private persist(): void {
    if (this.closed || !this.driver) return;
    const run = async () => {
      await this.driver!.save({ ...this.data });
    };
    this.saveChain = this.saveChain.then(run, run).catch(() => {});
  }

  /** Flush pending writes and release the driver. */
  async close(): Promise<void> {
    await this.flush();
    this.closed = true;
    try {
      await this.driver?.close?.();
    } catch {}
  }
}

/** Open a store from options, or pass through an existing store. */
export async function openStore(store?: PersistentStore | StoreOptions): Promise<PersistentStore> {
  if (store instanceof PersistentStore) return store;
  return PersistentStore.open(store || {});
}
