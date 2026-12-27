import { EventEmitter } from "node:events";

interface QueueWaiter {
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout> | null;
}

export class Queue<T = unknown> extends EventEmitter {
  private items = new Set<T>();
  private waiters = new Map<T, Set<QueueWaiter>>();

  add(item: T): void {
    this.items.add(item);
  }

  has(item: T): boolean {
    return this.items.has(item);
  }

  delete(item: T): boolean {
    return this.items.delete(item);
  }

  first(): T | undefined {
    return [...this.items][0];
  }

  isFirst(item: T): boolean {
    return this.first() === item;
  }

  isEmpty(): boolean {
    return this.items.size === 0;
  }

  unqueue(item?: T): void {
    const q = item ?? this.first();
    if (q !== undefined) {
      this.delete(q);
      if (typeof q === "string" || typeof q === "symbol") this.emit(q);
      const waiting = this.waiters.get(q);
      if (waiting) {
        this.waiters.delete(q);
        for (const waiter of waiting) {
          if (waiter.timer) clearTimeout(waiter.timer);
          // Preserve the original grace delay for in-flight processing.
          setTimeout(() => waiter.resolve(), 5000);
        }
      }
    }
  }

  async waitQueue(item: T, timeout = 60000): Promise<void> {
    if (!this.has(item)) throw new Error("not found in queue");
    const rawTimeout = Number(timeout);
    const timeoutMs = Number.isFinite(rawTimeout) ? Math.max(0, rawTimeout) : 60000;
    if (this.isFirst(item)) {
      const delay = Math.min(5000, timeoutMs);
      await new Promise<void>((resolve) => setTimeout(resolve, delay));
      return;
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: QueueWaiter = {
        resolve,
        reject,
        timer: null
      };
      if (timeoutMs > 0) {
        waiter.timer = setTimeout(() => {
          const set = this.waiters.get(item);
          if (set) {
            set.delete(waiter);
            if (!set.size) this.waiters.delete(item);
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
