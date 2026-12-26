"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.InteractionRouter = void 0;
exports.createInteractionRouter = createInteractionRouter;
function matchesId(pattern, value) {
    if (pattern instanceof RegExp) {
        try {
            pattern.lastIndex = 0;
            return pattern.test(value);
        }
        catch {
            return false;
        }
    }
    return pattern === "*" || pattern === value;
}
/**
 * Small router/collector for unified interactions emitted by every adapter.
 *
 * ```js
 * bot.interactions
 *   .onButton("confirm", async (i) => i.edit("Confirmed"))
 *   .onSelect("menu", async (i) => i.reply(`Selected: ${i.values.join(", ")}`))
 *   .onSubmit("feedback", async (i) => i.reply(`Thanks ${i.fields.name}!`));
 * ```
 */
class InteractionRouter {
    routes = [];
    waiters = [];
    on(kind, id, handler) {
        if (typeof handler !== "function")
            throw new Error("Interaction handler must be a function");
        this.routes.push({ kind, id, handler });
        return this;
    }
    onButton(id, handler) {
        return this.on("button", id, handler);
    }
    onSelect(id, handler) {
        return this.on("select", id, handler);
    }
    onSubmit(id, handler) {
        return this.on("submit", id, handler);
    }
    /** Remove routes matching kind/id (and optionally a specific handler). */
    off(kind, id, handler) {
        this.routes = this.routes.filter((r) => !((!kind || r.kind === kind) && (!id || r.id === id) && (!handler || r.handler === handler)));
        return this;
    }
    clear() {
        this.routes = [];
        for (const waiter of this.waiters) {
            if (waiter.timer)
                clearTimeout(waiter.timer);
        }
        this.waiters = [];
        return this;
    }
    /** Number of registered routes. */
    get size() {
        return this.routes.length;
    }
    /**
     * Wait for the next matching interaction (component collector). Resolves with
     * the raw interaction before route handlers run.
     */
    waitFor(kind, id = "*", options = {}) {
        return new Promise((resolve, reject) => {
            const waiter = {
                kind,
                id,
                filter: options.filter,
                resolve,
                reject
            };
            const timeoutMs = options.timeoutMs === undefined ? 60_000 : Number(options.timeoutMs);
            if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
                waiter.timer = setTimeout(() => {
                    this.waiters = this.waiters.filter((w) => w !== waiter);
                    reject(new Error(`Timed out waiting for ${kind} interaction (${String(id)})`));
                }, timeoutMs);
                if (typeof waiter.timer.unref === "function")
                    waiter.timer.unref();
            }
            this.waiters.push(waiter);
        });
    }
    /** Dispatch an interaction to a matching waiter or route. */
    async handle(interaction) {
        if (!interaction || !interaction.kind || interaction.id === undefined) {
            return { matched: false };
        }
        for (let i = 0; i < this.waiters.length; i++) {
            const waiter = this.waiters[i];
            if (waiter.kind !== interaction.kind)
                continue;
            if (!matchesId(waiter.id, interaction.id))
                continue;
            if (waiter.filter) {
                try {
                    if (!waiter.filter(interaction))
                        continue;
                }
                catch {
                    continue;
                }
            }
            this.waiters.splice(i, 1);
            if (waiter.timer)
                clearTimeout(waiter.timer);
            waiter.resolve(interaction);
            return { matched: true };
        }
        for (const route of this.routes) {
            if (route.kind !== interaction.kind)
                continue;
            if (!matchesId(route.id, interaction.id))
                continue;
            try {
                const result = await route.handler(interaction);
                return { matched: true, result };
            }
            catch (error) {
                return {
                    matched: true,
                    error: error instanceof Error ? error : new Error(String(error))
                };
            }
        }
        return { matched: false };
    }
}
exports.InteractionRouter = InteractionRouter;
function createInteractionRouter() {
    return new InteractionRouter();
}
