import cron from "node-cron";
import { PersistentStore } from "./store.js";
import type { StoreOptions } from "./store.js";
export interface ScheduleOptions {
    timezone?: string;
    /** Persist this job's schedule (requires an attached store; default true). */
    persist?: boolean;
    /** Called when the job handler throws or rejects (default: {@link setErrorHandler}). */
    onError?: (error: unknown, name: string) => void;
}
export interface SchedulerRestoreResult {
    restored: string[];
    missing: string[];
}
/**
 * Default reporter for job failures when no per-job `onError` is given.
 * Without one, failures are logged to stderr instead of being swallowed.
 * Pass `null` to restore the default logging behavior.
 */
export declare function setErrorHandler(fn: ((error: unknown, name: string) => void) | null): void;
/** Register a named handler so persisted schedules can be restored after a restart. */
export declare function registerHandler(name: string, fn: () => void | Promise<unknown>): () => void;
export declare function attachStore(target: PersistentStore): void;
export declare function detachStore(): void;
/** Open (or reuse) a persistent store for scheduler metadata. */
export declare function useStore(target?: PersistentStore | StoreOptions): Promise<PersistentStore>;
export declare function schedule(name: string, expr: string, fn?: () => void | Promise<unknown>, opts?: ScheduleOptions): ReturnType<typeof cron.schedule>;
export declare function stop(name: string, opts?: {
    persist?: boolean;
}): boolean;
export declare function list(): string[];
export declare function persisted(): string[];
export declare function stopAll(opts?: {
    persist?: boolean;
}): void;
/**
 * Re-schedule every persisted job whose handler is registered.
 * Jobs with no registered handler are reported in `missing` (and kept in the store).
 */
export declare function restore(): Promise<SchedulerRestoreResult>;
export interface CreateSchedulerOptions {
    /** Store instance or options (file path / DB URL). */
    store?: PersistentStore | StoreOptions;
    /** Automatically restore persisted jobs (default true). */
    autoRestore?: boolean;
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
export declare function createScheduler(opts?: CreateSchedulerOptions): Promise<{
    restored: string[];
    missing: string[];
    schedule: typeof schedule;
    stop: typeof stop;
    list: typeof list;
    stopAll: typeof stopAll;
    restore: typeof restore;
    persisted: typeof persisted;
    register: typeof registerHandler;
    store: PersistentStore | null;
}>;
