import cron from "node-cron";
import { PersistentStore, openStore } from "./store.js";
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

interface PersistedJob {
  expr: string;
  timezone?: string;
  createdAt: number;
}

const jobs = new Map<string, ReturnType<typeof cron.schedule>>();
const handlers = new Map<string, () => void | Promise<unknown>>();
let store: PersistentStore | null = null;
let errorHandler: ((error: unknown, name: string) => void) | null = null;
const JOB_PREFIX = "job:";

/**
 * Default reporter for job failures when no per-job `onError` is given.
 * Without one, failures are logged to stderr instead of being swallowed.
 * Pass `null` to restore the default logging behavior.
 */
export function setErrorHandler(fn: ((error: unknown, name: string) => void) | null): void {
  errorHandler = typeof fn === "function" ? fn : null;
}

function reportJobError(error: unknown, name: string, opts: ScheduleOptions): void {
  const handler = opts.onError || errorHandler;
  if (handler) {
    try {
      handler(error, name);
      return;
    } catch {}
  }
  try {
    const detail = error instanceof Error ? error.stack || error.message : String(error);
    console.error(`[SDK] schedule "${name}" failed: ${detail}`);
  } catch {}
}

/** Register a named handler so persisted schedules can be restored after a restart. */
export function registerHandler(name: string, fn: () => void | Promise<unknown>): () => void {
  const id = String(name);
  handlers.set(id, fn);
  return () => {
    if (handlers.get(id) === fn) handlers.delete(id);
  };
}

export function attachStore(target: PersistentStore): void {
  store = target;
}

export function detachStore(): void {
  store = null;
}

/** Open (or reuse) a persistent store for scheduler metadata. */
export async function useStore(target?: PersistentStore | StoreOptions): Promise<PersistentStore> {
  store = await openStore(target);
  return store;
}

export function schedule(
  name: string,
  expr: string,
  fn?: () => void | Promise<unknown>,
  opts: ScheduleOptions = {}
): ReturnType<typeof cron.schedule> {
  const id = String(name);
  const handler = fn || handlers.get(id);
  if (!handler) {
    throw new Error(
      `No handler registered for schedule "${id}" — pass fn or call registerHandler("${id}", fn) first`
    );
  }
  if (!cron.validate(expr)) throw new Error("Invalid cron expression: " + expr);
  const replacingLiveJob = jobs.has(id);
  const previous = jobs.get(id);
  // Create the new job first: an invalid timezone or schedule option must not
  // tear down a working job when a reschedule fails.
  const job = cron.schedule(
    expr,
    () => {
      // `Promise.resolve().then(handler)` also catches synchronous throws from
      // the handler; failures are reported instead of silently swallowed.
      void Promise.resolve()
        .then(() => handler())
        .catch((error) => reportJobError(error, id, opts));
    },
    opts.timezone ? { timezone: opts.timezone } : undefined
  );
  if (previous) {
    try {
      previous.stop();
    } catch {}
    try {
      if (typeof (previous as any).destroy === "function") (previous as any).destroy();
    } catch {}
  }
  jobs.set(id, job);
  handlers.set(id, handler);
  if (store) {
    if (opts.persist !== false) {
      store.set(JOB_PREFIX + id, {
        expr,
        ...(opts.timezone ? { timezone: opts.timezone } : {}),
        createdAt: Date.now()
      } satisfies PersistedJob);
    } else if (replacingLiveJob) {
      // Explicitly rescheduling an existing job without persistence must not
      // leave the previous persisted entry behind to be restored later.
      store.delete(JOB_PREFIX + id);
    }
  }
  return job;
}

export function stop(name: string, opts: { persist?: boolean } = {}): boolean {
  const id = String(name);
  if (opts.persist !== false && store) store.delete(JOB_PREFIX + id);
  const job = jobs.get(id);
  if (!job) return false;
  try {
    job.stop();
  } catch {}
  try {
    if (typeof (job as any).destroy === "function") (job as any).destroy();
  } catch {}
  jobs.delete(id);
  return true;
}

export function list(): string[] {
  return [...jobs.keys()];
}

export function persisted(): string[] {
  return store ? store.keys(JOB_PREFIX).map((k) => k.slice(JOB_PREFIX.length)) : [];
}

export function stopAll(opts: { persist?: boolean } = {}): void {
  for (const name of [...jobs.keys()]) stop(name, opts);
}

/**
 * Re-schedule every persisted job whose handler is registered.
 * Jobs with no registered handler are reported in `missing` (and kept in the store).
 */
export async function restore(): Promise<SchedulerRestoreResult> {
  const restored: string[] = [];
  const missing: string[] = [];
  if (!store) return { restored, missing };
  for (const [key, value] of store.entries(JOB_PREFIX)) {
    const id = key.slice(JOB_PREFIX.length);
    const meta = value as PersistedJob;
    if (!meta || typeof meta.expr !== "string" || !cron.validate(meta.expr)) {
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
    } catch (error) {
      // One invalid/corrupt entry (for example a timezone removed from the
      // runtime) must not prevent the remaining jobs from being restored.
      reportJobError(error, id, {});
      missing.push(id);
    }
  }
  return { restored, missing };
}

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
export async function createScheduler(opts: CreateSchedulerOptions = {}) {
  if (opts.store) await useStore(opts.store);
  const result: SchedulerRestoreResult =
    opts.autoRestore === false ? { restored: [], missing: [] } : await restore();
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
