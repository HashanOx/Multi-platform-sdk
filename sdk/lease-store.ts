import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { need } from "./loader.js";

export const PROCESS_LEASE_FILE = ".process.lease";

export interface LeaseRecord {
  version: 1;
  epoch: number;
  owner: string | null;
  pid?: number;
  pidStart?: string | null;
  hostname?: string;
  acquiredAt?: number;
  renewedAt?: number;
  expiresAt?: number;
  releasedAt?: number;
}

export interface LeaseClaim {
  pid: number;
  pidStart: string | null;
  hostname: string;
  now: number;
  ttlMs: number;
}

export type LeaseClaimResult =
  { acquired: true; record: LeaseRecord } | { acquired: false; current: LeaseRecord | null };

export interface MongoLeaseStoreOptions {
  /** MongoDB connection string (`mongodb://` or `mongodb+srv://`). */
  uri?: string;
  /** Optional database name. Falls back to the database in `uri`. */
  dbName?: string;
  /** Collection holding process lease documents (default `sdk_process_leases`). */
  collection?: string;
  /** Document key/namespace inside the collection (default `default`). */
  key?: string;
  /** Optional MongoClient factory, mainly for tests or embedding. */
  clientFactory?: (uri: string) => any | Promise<any>;
  /** Close the client on `close()` (default `true`). */
  closeClient?: boolean;
}

export interface ProcessLeaseStore {
  /** Store kind (`file` or `mongo`). */
  readonly kind: string;
  read(): Promise<LeaseRecord | null>;
  claim(input: LeaseClaim): Promise<LeaseClaimResult>;
  renew(token: string, epoch: number, now: number, ttlMs: number): Promise<LeaseRecord | null>;
  release(token: string, epoch: number, now: number): Promise<boolean>;
  /** Optional synchronous read for local stores, used by fail-closed checks. */
  readSync?(): LeaseRecord | null;
  close?(): Promise<void> | void;
}

/** Linux process start time (field 22 of /proc/<pid>/stat), used to detect PID reuse. */
export function processStartMarker(pid: number): string | null {
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const close = stat.lastIndexOf(")");
    if (close < 0) return null;
    const fields = stat
      .slice(close + 2)
      .trim()
      .split(/\s+/);
    return fields[19] || null;
  } catch {
    return null;
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  if (pid === process.pid) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === "EPERM";
  }
}

function numberOrUndefined(value: unknown): number | undefined {
  if (value === undefined || value === null) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function normalizeLeaseRecord(doc: any): LeaseRecord | null {
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return null;
  const epoch = numberOrUndefined(doc.epoch);
  if (epoch === undefined) return null;
  const rawOwner = doc.owner;
  const owner =
    rawOwner === null || rawOwner === undefined
      ? null
      : typeof rawOwner === "string"
        ? rawOwner
        : String(rawOwner);
  const acquiredAt = numberOrUndefined(doc.acquiredAt);
  const renewedAt = numberOrUndefined(doc.renewedAt);
  const expiresAt = numberOrUndefined(doc.expiresAt);
  const releasedAt = numberOrUndefined(doc.releasedAt);
  return {
    version: 1,
    epoch,
    owner,
    ...(doc.pid !== undefined && doc.pid !== null ? { pid: numberOrUndefined(doc.pid) } : {}),
    ...(doc.pidStart !== undefined && doc.pidStart !== null ? { pidStart: String(doc.pidStart) } : {}),
    ...(doc.hostname !== undefined && doc.hostname !== null ? { hostname: String(doc.hostname) } : {}),
    ...(acquiredAt !== undefined ? { acquiredAt } : {}),
    ...(renewedAt !== undefined ? { renewedAt } : {}),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    ...(releasedAt !== undefined ? { releasedAt } : {})
  };
}

function writeFileLeaseAtomic(filePath: string, record: LeaseRecord): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(record, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {}
  } catch (error) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw error;
  }
}

export class FileLeaseStore implements ProcessLeaseStore {
  readonly kind = "file";
  private readonly leaseFilePath: string;
  private readonly mutexPath: string;

  constructor(dir: string) {
    this.leaseFilePath = path.join(dir, PROCESS_LEASE_FILE);
    this.mutexPath = `${this.leaseFilePath}.mutex`;
  }

  readSync(): LeaseRecord | null {
    try {
      const raw = fs.readFileSync(this.leaseFilePath, "utf8");
      return normalizeLeaseRecord(JSON.parse(raw));
    } catch (e: any) {
      if (e?.code === "ENOENT") return null;
      throw e;
    }
  }

  async read(): Promise<LeaseRecord | null> {
    return this.readSync();
  }

  async claim(input: LeaseClaim): Promise<LeaseClaimResult> {
    return this.withMutex(() => {
      const current = this.readSync();
      if (current && current.owner && Number(current.expiresAt || 0) > input.now) {
        return { acquired: false, current };
      }
      const epoch = Math.max(0, Math.trunc(Number(current?.epoch) || 0)) + 1;
      const record: LeaseRecord = {
        version: 1,
        epoch,
        owner: crypto.randomUUID(),
        pid: input.pid,
        pidStart: input.pidStart,
        hostname: input.hostname,
        acquiredAt: input.now,
        renewedAt: input.now,
        expiresAt: input.now + input.ttlMs
      };
      writeFileLeaseAtomic(this.leaseFilePath, record);
      return { acquired: true, record };
    });
  }

  async renew(token: string, epoch: number, now: number, ttlMs: number): Promise<LeaseRecord | null> {
    return this.withMutex(() => {
      const current = this.readSync();
      if (!current || current.owner !== token || current.epoch !== epoch) return null;
      if (now >= Number(current.expiresAt || 0)) return null;
      const next: LeaseRecord = {
        ...current,
        renewedAt: now,
        expiresAt: now + ttlMs
      };
      writeFileLeaseAtomic(this.leaseFilePath, next);
      return next;
    });
  }

  async release(token: string, epoch: number, now: number): Promise<boolean> {
    return this.withMutex(() => {
      const current = this.readSync();
      if (!current || current.owner !== token || current.epoch !== epoch) return false;
      writeFileLeaseAtomic(this.leaseFilePath, {
        ...current,
        owner: null,
        expiresAt: 0,
        releasedAt: now
      });
      return true;
    });
  }

  private withMutex<T>(fn: () => T): T {
    const hostname = os.hostname();
    const token = crypto.randomUUID();
    const payload = JSON.stringify({
      pid: process.pid,
      pidStart: processStartMarker(process.pid),
      hostname,
      token,
      acquiredAt: Date.now()
    });
    const deadline = Date.now() + 2_000;
    for (;;) {
      try {
        const fd = fs.openSync(this.mutexPath, "wx", 0o600);
        try {
          fs.writeFileSync(fd, payload, "utf8");
        } finally {
          fs.closeSync(fd);
        }
        try {
          return fn();
        } finally {
          try {
            const raw = JSON.parse(fs.readFileSync(this.mutexPath, "utf8"));
            if (raw && raw.token === token) fs.unlinkSync(this.mutexPath);
          } catch {}
        }
      } catch (e: any) {
        if (e?.code !== "EEXIST") throw e;
      }

      let info: any = null;
      try {
        info = JSON.parse(fs.readFileSync(this.mutexPath, "utf8"));
      } catch {}
      let stale = false;
      if (!info || typeof info !== "object") {
        try {
          const stat = fs.statSync(this.mutexPath);
          stale = Date.now() - stat.mtimeMs > 5_000;
        } catch {
          stale = true;
        }
      } else if (String(info.hostname || "") === hostname) {
        const pid = Number(info.pid);
        if (!isPidAlive(pid)) stale = true;
        else if (info.pidStart) {
          const currentStart = processStartMarker(pid);
          if (currentStart && String(info.pidStart) !== currentStart) stale = true;
        }
      } else if (Date.now() - Number(info.acquiredAt || 0) > 5_000) {
        stale = true;
      }
      if (stale) {
        try {
          const raw = fs.readFileSync(this.mutexPath, "utf8");
          const current = JSON.parse(raw);
          if (!info || !current || current.token === info.token) {
            const tomb = `${this.mutexPath}.stale.${process.pid}.${crypto.randomUUID()}`;
            try {
              fs.renameSync(this.mutexPath, tomb);
              fs.unlinkSync(tomb);
            } catch {}
          }
        } catch {
          try {
            fs.unlinkSync(this.mutexPath);
          } catch {}
        }
        continue;
      }
      if (Date.now() >= deadline) {
        throw new Error("Could not acquire process lease state lock");
      }
      try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
      } catch {
        const until = Date.now() + 5;
        while (Date.now() < until) {
          /* spin fallback where Atomics.wait is unavailable */
        }
      }
    }
  }
}

function unwrapFindOneAndUpdateResult(result: any): any {
  if (
    result &&
    typeof result === "object" &&
    !Array.isArray(result) &&
    Object.prototype.hasOwnProperty.call(result, "value") &&
    (Object.prototype.hasOwnProperty.call(result, "ok") ||
      Object.prototype.hasOwnProperty.call(result, "lastErrorObject"))
  ) {
    return result.value;
  }
  return result;
}

function isDuplicateKeyError(error: any): boolean {
  return Number(error?.code) === 11_000 || /E11000/.test(String(error?.message || ""));
}

export class MongoLeaseStore implements ProcessLeaseStore {
  readonly kind = "mongo";
  private readonly uri: string;
  private readonly dbName?: string;
  private readonly collectionName: string;
  private readonly key: string;
  private readonly clientFactory?: (uri: string) => any | Promise<any>;
  private readonly closeClient: boolean;
  private clientPromise: Promise<any> | null = null;

  constructor(opts: MongoLeaseStoreOptions) {
    if (!opts || typeof opts.uri !== "string" || !opts.uri) {
      throw new Error("MongoLeaseStore requires a MongoDB URI");
    }
    this.uri = opts.uri;
    this.dbName = opts.dbName;
    this.collectionName = opts.collection || "sdk_process_leases";
    this.key = opts.key || "default";
    this.clientFactory = opts.clientFactory;
    this.closeClient = opts.closeClient !== false;
  }

  private async client(): Promise<any> {
    if (!this.clientPromise) {
      this.clientPromise = Promise.resolve()
        .then(() => (this.clientFactory ? this.clientFactory(this.uri) : this.connectDefaultClient()))
        .catch((error) => {
          this.clientPromise = null;
          throw error;
        });
      // Reset on failure so a later attempt can reconnect.
      this.clientPromise.catch(() => {});
    }
    return this.clientPromise;
  }

  private async connectDefaultClient(): Promise<any> {
    const { MongoClient } = need("mongodb");
    const client = new MongoClient(this.uri);
    await client.connect();
    return client;
  }

  private async collection(): Promise<any> {
    const client = await this.client();
    const db = this.dbName ? client.db(this.dbName) : client.db();
    return db.collection(this.collectionName);
  }

  async read(): Promise<LeaseRecord | null> {
    const coll = await this.collection();
    const doc = await coll.findOne({ _id: this.key });
    return normalizeLeaseRecord(doc);
  }

  async claim(input: LeaseClaim): Promise<LeaseClaimResult> {
    const coll = await this.collection();
    const token = crypto.randomUUID();
    const filter = {
      _id: this.key,
      $or: [{ owner: null }, { owner: { $exists: false } }, { expiresAt: { $lte: input.now } }]
    };
    const update = {
      $inc: { epoch: 1 },
      $set: {
        version: 1,
        owner: token,
        pid: input.pid,
        pidStart: input.pidStart,
        hostname: input.hostname,
        acquiredAt: input.now,
        renewedAt: input.now,
        expiresAt: input.now + input.ttlMs
      },
      $unset: { releasedAt: "" }
    };
    try {
      const result = await coll.findOneAndUpdate(filter, update, {
        upsert: true,
        returnDocument: "after"
      });
      const record = normalizeLeaseRecord(unwrapFindOneAndUpdateResult(result));
      if (record && record.owner === token) return { acquired: true, record };
      if (record) return { acquired: false, current: record };
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;
    }
    return { acquired: false, current: await this.read() };
  }

  async renew(token: string, epoch: number, now: number, ttlMs: number): Promise<LeaseRecord | null> {
    const coll = await this.collection();
    const result = await coll.updateOne(
      { _id: this.key, owner: token, epoch, expiresAt: { $gt: now } },
      { $set: { renewedAt: now, expiresAt: now + ttlMs } }
    );
    if (!result || Number(result.matchedCount || 0) === 0) return null;
    return this.read();
  }

  async release(token: string, epoch: number, now: number): Promise<boolean> {
    const coll = await this.collection();
    const result = await coll.updateOne(
      { _id: this.key, owner: token, epoch },
      { $set: { owner: null, expiresAt: 0, releasedAt: now } }
    );
    return !!(result && Number(result.matchedCount || 0) > 0);
  }

  async close(): Promise<void> {
    if (!this.closeClient) return;
    const pending = this.clientPromise;
    this.clientPromise = null;
    if (!pending) return;
    try {
      const client = await pending;
      if (client && typeof client.close === "function") await client.close();
    } catch {
      // Closing an idle connection must not mask shutdown.
    }
  }
}
