"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Queue = void 0;
const node_events_1 = require("node:events");
class Queue extends node_events_1.EventEmitter {
    items = new Set();
    waiters = new Map();
    add(item) {
        this.items.add(item);
    }
    has(item) {
        return this.items.has(item);
    }
    delete(item) {
        return this.items.delete(item);
    }
    first() {
        return [...this.items][0];
    }
    isFirst(item) {
        return this.first() === item;
    }
    isEmpty() {
        return this.items.size === 0;
    }
    unqueue(item) {
        const q = item ?? this.first();
        if (q !== undefined) {
            this.delete(q);
            if (typeof q === "string" || typeof q === "symbol")
                this.emit(q);
            const waiting = this.waiters.get(q);
            if (waiting) {
                this.waiters.delete(q);
                for (const waiter of waiting) {
                    if (waiter.timer)
                        clearTimeout(waiter.timer);
                    // Preserve the original grace delay for in-flight processing.
                    setTimeout(() => waiter.resolve(), 5000);
                }
            }
        }
    }
    async waitQueue(item, timeout = 60000) {
        if (!this.has(item))
            throw new Error("not found in queue");
        const rawTimeout = Number(timeout);
        const timeoutMs = Number.isFinite(rawTimeout) ? Math.max(0, rawTimeout) : 60000;
        if (this.isFirst(item)) {
            const delay = Math.min(5000, timeoutMs);
            await new Promise((resolve) => setTimeout(resolve, delay));
            return;
        }
        return new Promise((resolve, reject) => {
            const waiter = {
                resolve,
                reject,
                timer: null
            };
            if (timeoutMs > 0) {
                waiter.timer = setTimeout(() => {
                    const set = this.waiters.get(item);
                    if (set) {
                        set.delete(waiter);
                        if (!set.size)
                            this.waiters.delete(item);
                    }
                    this.delete(item);
                    reject(new Error("queue timeout"));
                }, timeoutMs);
            }
            let set = this.waiters.get(item);
            if (!set) {
                set = new Set();
                this.waiters.set(item, set);
            }
            set.add(waiter);
        });
    }
}
exports.Queue = Queue;
