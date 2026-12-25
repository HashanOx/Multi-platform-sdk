import { EventEmitter } from "node:events";
export class Queue extends EventEmitter {
    items = new Set();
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
            this.emit(q);
        }
    }
    async waitQueue(item, timeout = 60000) {
        return new Promise((resolve, reject) => {
            if (!this.has(item))
                return reject(new Error("not found in queue"));
            if (this.isFirst(item)) {
                setTimeout(() => resolve(), 5000);
            }
            else {
                const timer = setTimeout(() => {
                    this.delete(item);
                    reject(new Error("queue timeout"));
                }, timeout);
                this.once(item, async () => {
                    clearTimeout(timer);
                    await new Promise((r) => setTimeout(r, 5000));
                    resolve();
                });
            }
        });
    }
}
