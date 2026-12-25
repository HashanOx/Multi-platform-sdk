"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WizardRunner = exports.Wizard = void 0;
class Wizard {
    steps;
    index = 0;
    data = {};
    constructor(steps = []) {
        this.steps = steps;
    }
    render(step) {
        return typeof step.prompt === "function" ? step.prompt(this.data) : String(step.prompt);
    }
    start() {
        this.index = 0;
        this.data = {};
        if (!this.steps.length)
            return { done: true, data: {} };
        return { done: false, text: this.render(this.steps[0]) };
    }
    next(answer) {
        const step = this.steps[this.index];
        if (!step)
            return { done: true, data: { ...this.data } };
        const text = String(answer || "").trim();
        if (step.parse) {
            const parsed = step.parse(text);
            if (!parsed.ok)
                return { done: false, text: String(parsed.error || "Invalid input.") };
            this.data[step.key ?? String(this.index)] = parsed.value;
        }
        else {
            this.data[step.key ?? String(this.index)] = text;
        }
        this.index++;
        const following = this.steps[this.index];
        if (!following)
            return { done: true, data: { ...this.data } };
        return { done: false, text: this.render(following) };
    }
    get progress() {
        return { step: Math.min(this.index + 1, this.steps.length), total: this.steps.length };
    }
    /** Serializable snapshot of the current step index and collected answers. */
    snapshot() {
        return { index: this.index, data: { ...this.data } };
    }
    /** Restore a snapshot (e.g. after a restart) so the wizard resumes in place. */
    restore(state) {
        const rawIndex = state && Number.isFinite(Number(state.index)) ? Number(state.index) : 0;
        this.index = Math.max(0, Math.min(this.steps.length, Math.trunc(rawIndex)));
        this.data = state && state.data && typeof state.data === "object" ? { ...state.data } : {};
    }
}
exports.Wizard = Wizard;
const DEFAULT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
class WizardRunner {
    sessions = new Map();
    make;
    opts;
    maxAgeMs;
    keyPrefix;
    constructor(make, opts) {
        this.make = make;
        this.opts = opts;
        this.maxAgeMs = opts.maxAgeMs === undefined ? DEFAULT_MAX_AGE_MS : opts.maxAgeMs;
        this.keyPrefix = opts.keyPrefix || "wizard:";
    }
    storeKey(id) {
        return this.keyPrefix + id;
    }
    save(id) {
        if (!this.opts.store)
            return;
        const session = this.sessions.get(id);
        if (!session)
            return;
        const snap = session.wizard.snapshot();
        this.opts.store.set(this.storeKey(id), { ...snap, updatedAt: Date.now() });
    }
    drop(id) {
        this.sessions.delete(id);
        if (this.opts.store)
            this.opts.store.delete(this.storeKey(id));
    }
    /** True when `key` has an active wizard (in memory or persisted and not expired). */
    active(key) {
        const id = String(key);
        if (this.sessions.has(id))
            return true;
        const stored = this.readStored(id);
        return !!stored;
    }
    readStored(id) {
        if (!this.opts.store)
            return null;
        const raw = this.opts.store.get(this.storeKey(id));
        if (!raw || typeof raw !== "object")
            return null;
        if (this.maxAgeMs > 0 && raw.updatedAt && Date.now() - raw.updatedAt > this.maxAgeMs) {
            this.opts.store.delete(this.storeKey(id));
            return null;
        }
        return raw;
    }
    /** Resume a persisted wizard into memory (called lazily by `handle`). */
    hydrate(id) {
        const existing = this.sessions.get(id);
        if (existing)
            return existing.wizard;
        const stored = this.readStored(id);
        if (!stored)
            return null;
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
    async start(key) {
        const id = String(key);
        this.cancel(id);
        const wizard = this.make();
        const first = wizard.start();
        if (first.done === true) {
            await this.opts.onDone?.(id, first.data);
            return;
        }
        this.sessions.set(id, { wizard });
        this.save(id);
        this.arm(id);
        await this.opts.send(id, first.text);
    }
    async handle(key, text) {
        const id = String(key);
        const wizard = this.hydrate(id);
        if (!wizard)
            return false;
        const result = wizard.next(text);
        if (result.done === true) {
            const session = this.sessions.get(id);
            try {
                if (session?.timer)
                    clearTimeout(session.timer);
            }
            catch { }
            this.drop(id);
            await this.opts.onDone?.(id, result.data);
            return true;
        }
        this.save(id);
        this.arm(id);
        await this.opts.send(id, result.text);
        return true;
    }
    cancel(key) {
        const id = String(key);
        const session = this.sessions.get(id);
        const hadStored = !!this.opts.store?.has(this.storeKey(id));
        if (!session && !hadStored)
            return false;
        if (session?.timer)
            clearTimeout(session.timer);
        this.drop(id);
        return true;
    }
    arm(id) {
        const session = this.sessions.get(id);
        if (!session)
            return;
        if (session.timer)
            clearTimeout(session.timer);
        if (this.opts.timeoutMs && this.opts.timeoutMs > 0) {
            session.timer = setTimeout(() => this.cancel(id), this.opts.timeoutMs);
            if (typeof session.timer.unref === "function") {
                session.timer.unref();
            }
        }
    }
}
exports.WizardRunner = WizardRunner;
