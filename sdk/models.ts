import type { PersistentStore } from "./store.js";
import type { Clock } from "./clock.js";

export type ModelFieldType = "string" | "number" | "boolean" | "object" | "array" | "date" | "any";

export interface ModelFieldSpec {
  type?: ModelFieldType;
  required?: boolean;
  default?: unknown | (() => unknown);
  min?: number;
  max?: number;
  enum?: readonly unknown[];
  validate?: (value: unknown) => boolean | string;
}

export type ModelSchema<T> = Partial<Record<keyof T & string, ModelFieldSpec>>;

export interface ModelOptions<T> {
  name: string;
  store: PersistentStore;
  /** Key prefix (default `model:<name>:`). */
  prefix?: string;
  /** Runtime field validation/defaults. */
  schema?: ModelSchema<T>;
  /** Default values applied before schema defaults (object or factory). */
  defaults?: Partial<T> | (() => Partial<T>);
  /** Schema version stored with each record (default 1). */
  version?: number;
  /** Transform an older stored value into the current version. */
  migrate?: (value: unknown, fromVersion: number, toVersion: number) => unknown;
  /** Default record TTL in ms (0/undefined = no expiry). */
  ttlMs?: number;
  /** Optional clock used for TTL/migration timestamps (default system time). */
  clock?: Clock;
  /** Custom whole-object validator (return the final value or throw). */
  validate?: (value: unknown) => T;
}

export interface ModelSetOptions {
  /** Override the model/default TTL for this write (ms; 0 disables expiry). */
  ttlMs?: number;
}

interface StoredRecord<T> {
  __sdkModel: 1;
  version: number;
  value: T;
  createdAt: number;
  updatedAt: number;
  expiresAt?: number;
}

export class ModelValidationError extends Error {
  readonly model: string;
  readonly issues: string[];

  constructor(model: string, issues: string[]) {
    super(`${model}: ${issues.join("; ")}`);
    this.name = "ModelValidationError";
    this.model = model;
    this.issues = issues;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

/**
 * Typed model backed by a `PersistentStore`. Records are stored under a
 * dedicated prefix (default `model:<name>:`) with version, timestamps and
 * optional TTL; `scope()` creates per-user/group/chat namespace views.
 *
 * ```js
 * const Users = defineModel({
 *   name: "users",
 *   store,
 *   schema: {
 *     name: { type: "string", required: true },
 *     xp: { type: "number", default: 0, min: 0 }
 *   }
 * });
 * Users.set("42", { name: "Ada" });
 * Users.update("42", (u) => ({ ...u, xp: u.xp + 10 }));
 * ```
 */
export class TypedModel<T = Record<string, unknown>> {
  readonly name: string;
  readonly store: PersistentStore;
  readonly prefix: string;
  private readonly opts: ModelOptions<T>;
  private readonly version: number;

  constructor(opts: ModelOptions<T>) {
    if (!opts || !opts.name) throw new Error("Model name is required");
    if (!opts.store) throw new Error("Model store is required");
    this.opts = opts;
    this.name = String(opts.name);
    this.store = opts.store;
    const rawPrefix = String(opts.prefix || `model:${this.name}:`);
    this.prefix = rawPrefix.endsWith(":") ? rawPrefix : rawPrefix + ":";
    const version = Number(opts.version === undefined ? 1 : opts.version);
    this.version = Number.isFinite(version) ? Math.max(0, Math.trunc(version)) : 1;
  }

  private now(): number {
    const value = this.opts.clock?.now();
    return typeof value === "number" && Number.isFinite(value) ? value : Date.now();
  }

  private key(id: unknown): string {
    return this.prefix + String(id);
  }

  private clone<U>(value: U): U {
    if (value === null || typeof value !== "object") return value;
    try {
      return structuredClone(value);
    } catch {
      try {
        return JSON.parse(JSON.stringify(value)) as U;
      } catch {
        throw new ModelValidationError(this.name, ["value must be JSON-serializable"]);
      }
    }
  }

  private ensureDefined<U>(value: U): U {
    if (value === undefined) {
      throw new ModelValidationError(this.name, ["value cannot be undefined"]);
    }
    return value;
  }

  private defaults(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (typeof this.opts.defaults === "function") {
      Object.assign(out, this.clone(this.opts.defaults()));
    } else if (isRecord(this.opts.defaults)) {
      Object.assign(out, this.clone(this.opts.defaults));
    }
    if (this.opts.schema) {
      for (const [key, spec] of Object.entries(this.opts.schema) as [string, ModelFieldSpec][]) {
        if (!spec || spec.default === undefined || out[key] !== undefined) continue;
        out[key] =
          typeof spec.default === "function" ? (spec.default as () => unknown)() : this.clone(spec.default);
      }
    }
    return out;
  }

  private validateField(key: string, spec: ModelFieldSpec, value: unknown, issues: string[]): unknown {
    if (value === undefined || value === null) {
      if (spec.required) issues.push(`${key} is required`);
      return value;
    }
    let next = value;
    const type = spec.type || "any";
    if (type !== "any") {
      if (type === "string") {
        if (typeof value !== "string") issues.push(`${key} must be a string`);
      } else if (type === "number") {
        if (typeof value !== "number" || !Number.isFinite(value))
          issues.push(`${key} must be a finite number`);
      } else if (type === "boolean") {
        if (typeof value !== "boolean") issues.push(`${key} must be a boolean`);
      } else if (type === "object") {
        if (!isRecord(value)) issues.push(`${key} must be an object`);
      } else if (type === "array") {
        if (!Array.isArray(value)) issues.push(`${key} must be an array`);
      } else if (type === "date") {
        if (value instanceof Date) {
          if (Number.isNaN(value.getTime())) issues.push(`${key} must be a valid date`);
        } else if (typeof value === "string" || typeof value === "number") {
          const date = new Date(value);
          if (Number.isNaN(date.getTime())) issues.push(`${key} must be a valid date`);
          else next = date;
        } else {
          issues.push(`${key} must be a date`);
        }
      }
    }
    if (spec.enum && !spec.enum.includes(next)) {
      issues.push(`${key} must be one of: ${spec.enum.map((v) => String(v)).join(", ")}`);
    }
    if (spec.min !== undefined || spec.max !== undefined) {
      const comparable =
        typeof next === "number"
          ? next
          : typeof next === "string" || Array.isArray(next)
            ? next.length
            : undefined;
      if (comparable !== undefined) {
        if (spec.min !== undefined && comparable < spec.min) issues.push(`${key} must be >= ${spec.min}`);
        if (spec.max !== undefined && comparable > spec.max) issues.push(`${key} must be <= ${spec.max}`);
      }
    }
    if (spec.validate) {
      try {
        const result = spec.validate(next);
        if (result === false) issues.push(`${key} failed validation`);
        else if (typeof result === "string" && result) issues.push(`${key}: ${result}`);
      } catch (error: any) {
        issues.push(`${key}: ${String(error?.message || error)}`);
      }
    }
    return next;
  }

  private normalize(input: unknown): T {
    if (!this.opts.schema && !this.opts.defaults) {
      if (this.opts.validate) {
        try {
          return this.ensureDefined(this.clone(this.opts.validate(input)));
        } catch (error: any) {
          if (error instanceof ModelValidationError) throw error;
          throw new ModelValidationError(this.name, [String(error?.message || error)]);
        }
      }
      return this.ensureDefined(this.clone(input as T));
    }
    if (input === null || input === undefined || typeof input !== "object" || Array.isArray(input)) {
      throw new ModelValidationError(this.name, ["value must be an object"]);
    }
    const merged: Record<string, unknown> = {
      ...this.defaults(),
      ...(input as Record<string, unknown>)
    };
    const issues: string[] = [];
    if (this.opts.schema) {
      for (const [key, spec] of Object.entries(this.opts.schema) as [string, ModelFieldSpec][]) {
        if (!spec) continue;
        merged[key] = this.validateField(key, spec, merged[key], issues);
      }
    }
    if (issues.length) throw new ModelValidationError(this.name, issues);
    let result: unknown = merged;
    if (this.opts.validate) {
      try {
        result = this.opts.validate(result);
      } catch (error: any) {
        if (error instanceof ModelValidationError) throw error;
        throw new ModelValidationError(this.name, [String(error?.message || error)]);
      }
    }
    return this.ensureDefined(this.clone(result as T));
  }

  private decode(key: string, raw: unknown): T | undefined {
    if (raw === undefined) return undefined;
    const record = raw as StoredRecord<T>;
    if (!record || typeof record !== "object" || record.__sdkModel !== 1 || !("value" in record)) {
      return this.normalize(raw);
    }
    const now = this.now();
    if (record.expiresAt !== undefined && record.expiresAt <= now) {
      this.store.delete(key);
      return undefined;
    }
    const fromVersion = Number.isFinite(Number(record.version))
      ? Math.max(0, Math.trunc(Number(record.version)))
      : 0;
    let value: unknown = record.value;
    if (fromVersion < this.version && this.opts.migrate) {
      value = this.opts.migrate(value, fromVersion, this.version);
      const normalized = this.normalize(value);
      this.store.set(key, {
        __sdkModel: 1,
        version: this.version,
        value: normalized,
        createdAt: record.createdAt ?? now,
        updatedAt: now,
        ...(record.expiresAt !== undefined ? { expiresAt: record.expiresAt } : {})
      } satisfies StoredRecord<T>);
      return this.clone(normalized);
    }
    return this.clone(this.normalize(value));
  }

  get(id: unknown): T | undefined {
    const key = this.key(id);
    return this.decode(key, this.store.get(key));
  }

  has(id: unknown): boolean {
    return this.get(id) !== undefined;
  }

  /** Remaining TTL for a record in ms (`undefined` when no expiry / missing). */
  ttl(id: unknown): number | undefined {
    const raw = this.store.get<StoredRecord<T>>(this.key(id));
    if (!raw || typeof raw !== "object" || raw.__sdkModel !== 1 || raw.expiresAt === undefined)
      return undefined;
    return Math.max(0, raw.expiresAt - this.now());
  }

  set(id: unknown, value: T, options: ModelSetOptions = {}): T {
    const key = this.key(id);
    const normalized = this.normalize(value);
    const now = this.now();
    const previous = this.store.get<StoredRecord<T>>(key);
    const createdAt =
      previous &&
      typeof previous === "object" &&
      previous.__sdkModel === 1 &&
      Number.isFinite(previous.createdAt)
        ? previous.createdAt
        : now;
    const rawTtl = options.ttlMs !== undefined ? options.ttlMs : this.opts.ttlMs;
    const ttl = Number(rawTtl);
    const expiresAt = Number.isFinite(ttl) && ttl > 0 ? now + ttl : undefined;
    this.store.set(key, {
      __sdkModel: 1,
      version: this.version,
      value: normalized,
      createdAt,
      updatedAt: now,
      ...(expiresAt !== undefined ? { expiresAt } : {})
    } satisfies StoredRecord<T>);
    return this.clone(normalized);
  }

  update(id: unknown, updater: (current: T | undefined) => T, options: ModelSetOptions = {}): T {
    if (typeof updater !== "function") throw new Error("update requires an updater function");
    const current = this.get(id);
    const next = updater(current === undefined ? undefined : this.clone(current));
    return this.set(id, next, options);
  }

  /** Shallow-merge changes into an existing object record (or create from changes/defaults). */
  patch(id: unknown, changes: Partial<T>, options: ModelSetOptions = {}): T {
    if (!isRecord(changes)) throw new ModelValidationError(this.name, ["patch requires an object"]);
    const current = this.get(id);
    if (current === undefined) return this.set(id, changes as unknown as T, options);
    if (!isRecord(current)) {
      throw new ModelValidationError(this.name, ["patch requires an object model value"]);
    }
    const merged = { ...(current as Record<string, unknown>), ...(changes as Record<string, unknown>) };
    return this.set(id, this.normalize(merged), options);
  }

  delete(id: unknown): boolean {
    return this.store.delete(this.key(id));
  }

  /** Return every non-expired record, optionally filtered. */
  list(predicate?: (value: T, id: string) => boolean): T[] {
    const out: T[] = [];
    for (const [key, raw] of this.store.entries(this.prefix)) {
      const value = this.decode(key, raw);
      if (value === undefined) continue;
      const id = key.slice(this.prefix.length);
      if (!predicate || predicate(value, id)) out.push(value);
    }
    return out;
  }

  /** Return `[id, value]` pairs for every non-expired record. */
  entries(): [string, T][] {
    const out: [string, T][] = [];
    for (const [key, raw] of this.store.entries(this.prefix)) {
      const value = this.decode(key, raw);
      if (value !== undefined) out.push([key.slice(this.prefix.length), value]);
    }
    return out;
  }

  find(predicate: (value: T, id: string) => boolean): T | undefined {
    for (const [key, raw] of this.store.entries(this.prefix)) {
      const value = this.decode(key, raw);
      if (value === undefined) continue;
      const id = key.slice(this.prefix.length);
      if (predicate(value, id)) return value;
    }
    return undefined;
  }

  filter(predicate: (value: T, id: string) => boolean): T[] {
    return this.list(predicate);
  }

  count(): number {
    let total = 0;
    for (const [key, raw] of this.store.entries(this.prefix)) {
      if (this.decode(key, raw) !== undefined) total++;
    }
    return total;
  }

  /** Delete every record in this model/namespace. Returns the number removed. */
  clear(): number {
    let removed = 0;
    for (const [key] of this.store.entries(this.prefix)) {
      if (this.store.delete(key)) removed++;
    }
    return removed;
  }

  /** Remove expired records from the store. Returns the number removed. */
  prune(): number {
    const now = this.now();
    let removed = 0;
    for (const [key, raw] of this.store.entries(this.prefix)) {
      const record = raw as StoredRecord<T>;
      if (
        record &&
        typeof record === "object" &&
        record.__sdkModel === 1 &&
        record.expiresAt !== undefined &&
        record.expiresAt <= now
      ) {
        if (this.store.delete(key)) removed++;
      }
    }
    return removed;
  }

  /** Create a namespaced view sharing this model's schema/store (e.g. per user/group/chat). */
  scope(namespace: string): TypedModel<T> {
    const ns = String(namespace || "").replace(/:+$/, "");
    const base = this.prefix.endsWith(":") ? this.prefix.slice(0, -1) : this.prefix;
    return new TypedModel<T>({
      ...this.opts,
      prefix: ns ? `${base}[${ns}]:` : this.prefix
    });
  }
}

/** Define a typed model over a `PersistentStore`. */
export function defineModel<T = Record<string, unknown>>(options: ModelOptions<T>): TypedModel<T> {
  return new TypedModel<T>(options);
}

/** Alias for `defineModel()`. */
export function createModel<T = Record<string, unknown>>(options: ModelOptions<T>): TypedModel<T> {
  return defineModel<T>(options);
}
