import type { PersistentStore } from "./store.js";
export interface WizardStep {
    prompt: string | ((data: Record<string, unknown>) => string);
    key?: string;
    parse?: (text: string) => {
        ok: true;
        value: unknown;
    } | {
        ok: false;
        error: string;
    };
}
export type WizardResult = {
    done: false;
    text: string;
} | {
    done: true;
    data: Record<string, unknown>;
};
/** Serializable wizard progress (persisted by WizardRunner when a store is set). */
export interface WizardState {
    index: number;
    data: Record<string, unknown>;
}
export declare class Wizard {
    readonly steps: WizardStep[];
    private index;
    private data;
    constructor(steps?: WizardStep[]);
    private render;
    start(): WizardResult;
    next(answer: string): WizardResult;
    get progress(): {
        step: number;
        total: number;
    };
    /** Serializable snapshot of the current step index and collected answers. */
    snapshot(): WizardState;
    /** Restore a snapshot (e.g. after a restart) so the wizard resumes in place. */
    restore(state: WizardState | null | undefined): void;
}
export interface WizardRunnerOptions {
    send: (key: string, text: string) => Promise<unknown>;
    onDone?: (key: string, data: Record<string, unknown>) => Promise<unknown> | unknown;
    timeoutMs?: number;
    /** Optional persistent store: wizard progress survives restarts and can resume. */
    store?: PersistentStore;
    /** Stored wizard sessions older than this are discarded (default 24h; 0 disables). */
    maxAgeMs?: number;
    /** Key prefix in the store (default `"wizard:"`). */
    keyPrefix?: string;
}
export declare class WizardRunner {
    private sessions;
    private make;
    private opts;
    private readonly maxAgeMs;
    private readonly keyPrefix;
    constructor(make: () => Wizard, opts: WizardRunnerOptions);
    private storeKey;
    private save;
    private drop;
    /** True when `key` has an active wizard (in memory or persisted and not expired). */
    active(key: string): boolean;
    private readStored;
    /** Resume a persisted wizard into memory (called lazily by `handle`). */
    private hydrate;
    start(key: string): Promise<void>;
    handle(key: string, text: string): Promise<boolean>;
    cancel(key: string): boolean;
    private arm;
}
