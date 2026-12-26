/**
 * Small clock abstraction used by models and test helpers. `FakeClock` lets
 * tests advance time deterministically without waiting on real timers, and can
 * temporarily replace the global timer functions / `Date.now` for SDK modules
 * that use them directly (cooldowns, wizard expiry, scheduler ticks, ...).
 */
export interface Clock {
  now(): number;
  setTimeout(fn: (...args: any[]) => void, ms?: number, ...args: unknown[]): unknown;
  clearTimeout(handle: unknown): void;
  setInterval(fn: (...args: any[]) => void, ms?: number, ...args: unknown[]): unknown;
  clearInterval(handle: unknown): void;
}

const realSetTimeout = globalThis.setTimeout.bind(globalThis);
const realClearTimeout = globalThis.clearTimeout.bind(globalThis);
const realSetInterval = globalThis.setInterval.bind(globalThis);
const realClearInterval = globalThis.clearInterval.bind(globalThis);

/** Real system clock (captured before any fake clock installs itself). */
export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms, ...args) => realSetTimeout(fn, ms, ...args),
  clearTimeout: (handle) => realClearTimeout(handle as any),
  setInterval: (fn, ms, ...args) => realSetInterval(fn, ms, ...args),
  clearInterval: (handle) => realClearInterval(handle as any)
};

interface FakeTask {
  id: number;
  fn: (...args: any[]) => void;
  args: unknown[];
  at: number;
  interval?: number;
}

function toDelay(ms: unknown): number {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.floor(n);
}

export class FakeClock implements Clock {
  private current: number;
  private nextId = 1;
  private tasks = new Map<number, FakeTask>();
  private restore?: () => void;

  constructor(start: number | Date = Date.now()) {
    this.current = start instanceof Date ? start.getTime() : Number(start);
    if (!Number.isFinite(this.current)) this.current = 0;
  }

  now(): number {
    return this.current;
  }

  setTimeout(fn: (...args: any[]) => void, ms?: number, ...args: unknown[]): number {
    if (typeof fn !== "function") throw new TypeError("setTimeout callback must be a function");
    const id = this.nextId++;
    this.tasks.set(id, { id, fn, args, at: this.current + toDelay(ms) });
    return id;
  }

  clearTimeout(handle: unknown): void {
    const id = Number(handle);
    if (Number.isFinite(id)) this.tasks.delete(id);
  }

  setInterval(fn: (...args: any[]) => void, ms?: number, ...args: unknown[]): number {
    if (typeof fn !== "function") throw new TypeError("setInterval callback must be a function");
    const id = this.nextId++;
    const interval = Math.max(1, toDelay(ms));
    this.tasks.set(id, { id, fn, args, at: this.current + interval, interval });
    return id;
  }

  clearInterval(handle: unknown): void {
    this.clearTimeout(handle);
  }

  /** Number of pending timers (intervals included). */
  get pending(): number {
    return this.tasks.size;
  }

  /** Number of pending one-shot timeouts (intervals excluded). */
  get pendingTimeouts(): number {
    let count = 0;
    for (const task of this.tasks.values()) if (task.interval === undefined) count++;
    return count;
  }

  /** Advance virtual time by `ms`, running every due callback in order. */
  tick(ms: number): void {
    const delta = Math.max(0, Number.isFinite(Number(ms)) ? Number(ms) : 0);
    const target = this.current + delta;
    let guard = 0;
    while (true) {
      let next: FakeTask | null = null;
      for (const task of this.tasks.values()) {
        if (task.at > target) continue;
        if (!next || task.at < next.at || (task.at === next.at && task.id < next.id)) next = task;
      }
      if (!next) break;
      if (++guard > 100_000) throw new Error("FakeClock tick exceeded 100000 callback executions");
      this.current = Math.max(this.current, next.at);
      if (next.interval !== undefined) next.at = this.current + Math.max(1, next.interval);
      else this.tasks.delete(next.id);
      next.fn(...next.args);
    }
    this.current = target;
  }

  /** Advance to and run all pending one-shot timeouts (intervals keep running). */
  runAll(maxSteps = 10_000): void {
    for (let step = 0; step < maxSteps; step++) {
      let earliest: FakeTask | null = null;
      for (const task of this.tasks.values()) {
        if (task.interval !== undefined) continue;
        if (!earliest || task.at < earliest.at) earliest = task;
      }
      if (!earliest) return;
      this.tick(Math.max(0, earliest.at - this.current));
    }
    throw new Error("FakeClock runAll exceeded step limit");
  }

  reset(start?: number | Date): void {
    this.tasks.clear();
    if (start !== undefined) this.current = start instanceof Date ? start.getTime() : Number(start) || 0;
  }

  /**
   * Temporarily replace global `Date.now`, `setTimeout`, `clearTimeout`,
   * `setInterval`, and `clearInterval`. Returns a restore function.
   */
  install(): () => void {
    if (this.restore) throw new Error("FakeClock is already installed");
    const g = globalThis as any;
    const originalNow = Date.now;
    const originalSetTimeout = g.setTimeout;
    const originalClearTimeout = g.clearTimeout;
    const originalSetInterval = g.setInterval;
    const originalClearInterval = g.clearInterval;
    Date.now = () => this.now();
    g.setTimeout = (fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) =>
      this.setTimeout(() => fn(...args), ms);
    g.clearTimeout = (handle: unknown) => this.clearTimeout(handle);
    g.setInterval = (fn: (...a: unknown[]) => void, ms?: number, ...args: unknown[]) =>
      this.setInterval(() => fn(...args), ms);
    g.clearInterval = (handle: unknown) => this.clearInterval(handle);
    const restore = () => {
      if (!this.restore) return;
      Date.now = originalNow;
      g.setTimeout = originalSetTimeout;
      g.clearTimeout = originalClearTimeout;
      g.setInterval = originalSetInterval;
      g.clearInterval = originalClearInterval;
      this.restore = undefined;
    };
    this.restore = restore;
    return restore;
  }

  /** Restore globals if `install()` was called. */
  uninstall(): void {
    this.restore?.();
  }
}
