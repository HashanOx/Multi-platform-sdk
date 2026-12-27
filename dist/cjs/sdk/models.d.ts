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
export declare class ModelValidationError extends Error {
    readonly model: string;
    readonly issues: string[];
    constructor(model: string, issues: string[]);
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
export declare class TypedModel<T = Record<string, unknown>> {
    readonly name: string;
    readonly store: PersistentStore;
    readonly prefix: string;
    private readonly opts;
    private readonly version;
    constructor(opts: ModelOptions<T>);
    private now;
    private key;
    private clone;
    private ensureDefined;
    private defaults;
    private validateField;
    private normalize;
    private decode;
    get(id: unknown): T | undefined;
    has(id: unknown): boolean;
    /** Remaining TTL for a record in ms (`undefined` when no expiry / missing). */
    ttl(id: unknown): number | undefined;
    set(id: unknown, value: T, options?: ModelSetOptions): T;
    update(id: unknown, updater: (current: T | undefined) => T, options?: ModelSetOptions): T;
    /** Shallow-merge changes into an existing object record (or create from changes/defaults). */
    patch(id: unknown, changes: Partial<T>, options?: ModelSetOptions): T;
    delete(id: unknown): boolean;
    /** Return every non-expired record, optionally filtered. */
    list(predicate?: (value: T, id: string) => boolean): T[];
    /** Return `[id, value]` pairs for every non-expired record. */
    entries(): [string, T][];
    find(predicate: (value: T, id: string) => boolean): T | undefined;
    filter(predicate: (value: T, id: string) => boolean): T[];
    count(): number;
    /** Delete every record in this model/namespace. Returns the number removed. */
    clear(): number;
    /** Remove expired records from the store. Returns the number removed. */
    prune(): number;
    /** Create a namespaced view sharing this model's schema/store (e.g. per user/group/chat). */
    scope(namespace: string): TypedModel<T>;
}
/** Define a typed model over a `PersistentStore`. */
export declare function defineModel<T = Record<string, unknown>>(options: ModelOptions<T>): TypedModel<T>;
/** Alias for `defineModel()`. */
export declare function createModel<T = Record<string, unknown>>(options: ModelOptions<T>): TypedModel<T>;
