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
/** Real system clock (captured before any fake clock installs itself). */
export declare const systemClock: Clock;
export declare class FakeClock implements Clock {
    private current;
    private nextId;
    private tasks;
    private restore?;
    constructor(start?: number | Date);
    now(): number;
    setTimeout(fn: (...args: any[]) => void, ms?: number, ...args: unknown[]): number;
    clearTimeout(handle: unknown): void;
    setInterval(fn: (...args: any[]) => void, ms?: number, ...args: unknown[]): number;
    clearInterval(handle: unknown): void;
    /** Number of pending timers (intervals included). */
    get pending(): number;
    /** Number of pending one-shot timeouts (intervals excluded). */
    get pendingTimeouts(): number;
    /** Advance virtual time by `ms`, running every due callback in order. */
    tick(ms: number): void;
    /** Advance to and run all pending one-shot timeouts (intervals keep running). */
    runAll(maxSteps?: number): void;
    reset(start?: number | Date): void;
    /**
     * Temporarily replace global `Date.now`, `setTimeout`, `clearTimeout`,
     * `setInterval`, and `clearInterval`. Returns a restore function.
     */
    install(): () => void;
    /** Restore globals if `install()` was called. */
    uninstall(): void;
}
