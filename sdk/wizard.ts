import type { PersistentStore } from "./store.js";

export interface WizardStep {
  prompt: string | ((data: Record<string, unknown>) => string);
  key?: string;
  parse?: (text: string) => { ok: true; value: unknown } | { ok: false; error: string };
}

export type WizardResult = { done: false; text: string } | { done: true; data: Record<string, unknown> };

/** Serializable wizard progress (persisted by WizardRunner when a store is set). */
export interface WizardState {
  index: number;
  data: Record<string, unknown>;
}

export class Wizard {
  readonly steps: WizardStep[];
  private index = 0;
  private data: Record<string, unknown> = {};

  constructor(steps: WizardStep[] = []) {
    this.steps = steps;
  }

  private render(step: WizardStep): string {
    return typeof step.prompt === "function" ? step.prompt(this.data) : String(step.prompt);
  }

  start(): WizardResult {
    this.index = 0;
    this.data = {};
    if (!this.steps.length) return { done: true, data: {} };
    return { done: false, text: this.render(this.steps[0]) };
  }

  next(answer: string): WizardResult {
    const step = this.steps[this.index];
    if (!step) return { done: true, data: { ...this.data } };
    const text = String(answer || "").trim();
    if (step.parse) {
      const parsed = step.parse(text) as { ok: boolean; value?: unknown; error?: string };
      if (!parsed.ok) return { done: false, text: String(parsed.error || "Invalid input.") };
      this.data[step.key ?? String(this.index)] = parsed.value;
    } else {
      this.data[step.key ?? String(this.index)] = text;
    }
    this.index++;
    const following = this.steps[this.index];
    if (!following) return { done: true, data: { ...this.data } };
    return { done: false, text: this.render(following) };
  }

  get progress(): { step: number; total: number } {
    return { step: Math.min(this.index + 1, this.steps.length), total: this.steps.length };
  }

  /** Serializable snapshot of the current step index and collected answers. */
  snapshot(): WizardState {
    return { index: this.index, data: { ...this.data } };
  }

  /** Restore a snapshot (e.g. after a restart) so the wizard resumes in place. */
  restore(state: WizardState | null | undefined): void {
    const rawIndex = state && Number.isFinite(Number(state.index)) ? Number(state.index) : 0;
    this.index = Math.max(0, Math.min(this.steps.length, Math.trunc(rawIndex)));
    this.data = state && state.data && typeof state.data === "object" ? { ...state.data } : {};
  }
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

interface StoredWizard extends WizardState {
  updatedAt: number;
}

const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

export class WizardRunner {
  private sessions = new Map<string, { wizard: Wizard; timer?: ReturnType<typeof setTimeout> }>();
  private make: () => Wizard;
  private opts: WizardRunnerOptions;
  private readonly maxAgeMs: number;
  private readonly keyPrefix: string;

  constructor(make: () => Wizard, opts: WizardRunnerOptions) {
    this.make = make;
    this.opts = opts;
    this.maxAgeMs = opts.maxAgeMs === undefined ? DEFAULT_MAX_AGE_MS : opts.maxAgeMs;
    this.keyPrefix = opts.keyPrefix || "wizard:";
  }

  private storeKey(id: string): string {
    return this.keyPrefix + id;
  }

  private save(id: string): void {
    if (!this.opts.store) return;
    const session = this.sessions.get(id);
    if (!session) return;
    const snap = session.wizard.snapshot();
    this.opts.store.set(this.storeKey(id), { ...snap, updatedAt: Date.now() } satisfies StoredWizard);
  }

  private drop(id: string): void {
    this.sessions.delete(id);
    if (this.opts.store) this.opts.store.delete(this.storeKey(id));
  }

  /** True when `key` has an active wizard (in memory or persisted and not expired). */
  active(key: string): boolean {
    const id = String(key);
    if (this.sessions.has(id)) return true;
    const stored = this.readStored(id);
    return !!stored;
  }

  private readStored(id: string): StoredWizard | null {
    if (!this.opts.store) return null;
    const raw = this.opts.store.get<StoredWizard>(this.storeKey(id));
    if (!raw || typeof raw !== "object") return null;
    if (this.maxAgeMs > 0 && raw.updatedAt && Date.now() - raw.updatedAt > this.maxAgeMs) {
      this.opts.store.delete(this.storeKey(id));
      return null;
    }
    return raw;
  }

  /** Resume a persisted wizard into memory (called lazily by `handle`). */
  private hydrate(id: string): Wizard | null {
    const existing = this.sessions.get(id);
    if (existing) return existing.wizard;
    const stored = this.readStored(id);
    if (!stored) return null;
    const wizard = this.make();
    wizard.restore({ index: stored.index, data: stored.data || {} });
    if (wizard.snapshot().index >= wizard.steps.length) {
      this.opts.store?.delete(this.storeKey(id));
      return null;
    }
    this.sessions.set(id, { wizard });
    this.arm(id);
    return wizard;
  }

  async start(key: string): Promise<void> {
    const id = String(key);
    this.cancel(id);
    const wizard = this.make();
    const first = wizard.start();
    if (first.done === true) {
      await this.opts.onDone?.(id, (first as { data: Record<string, unknown> }).data);
      return;
    }
    this.sessions.set(id, { wizard });
    this.save(id);
    this.arm(id);
    await this.opts.send(id, (first as { text: string }).text);
  }

  async handle(key: string, text: string): Promise<boolean> {
    const id = String(key);
    const wizard = this.hydrate(id);
    if (!wizard) return false;
    const result = wizard.next(text);
    if (result.done === true) {
      const session = this.sessions.get(id);
      try {
        if (session?.timer) clearTimeout(session.timer);
      } catch {}
      this.drop(id);
      await this.opts.onDone?.(id, (result as { data: Record<string, unknown> }).data);
      return true;
    }
    this.save(id);
    this.arm(id);
    await this.opts.send(id, (result as { text: string }).text);
    return true;
  }

  cancel(key: string): boolean {
    const id = String(key);
    const session = this.sessions.get(id);
    const hadStored = !!this.opts.store?.has(this.storeKey(id));
    if (!session && !hadStored) return false;
    if (session?.timer) clearTimeout(session.timer);
    this.drop(id);
    return true;
  }

  private arm(id: string): void {
    const session = this.sessions.get(id);
    if (!session) return;
    if (session.timer) clearTimeout(session.timer);
    if (this.opts.timeoutMs && this.opts.timeoutMs > 0) {
      session.timer = setTimeout(() => this.cancel(id), this.opts.timeoutMs);
      if (typeof (session.timer as unknown as { unref?: () => void }).unref === "function") {
        (session.timer as unknown as { unref: () => void }).unref();
      }
    }
  }
}
