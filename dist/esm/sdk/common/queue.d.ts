import { EventEmitter } from "node:events";
export declare class Queue<T = unknown> extends EventEmitter {
    private items;
    private waiters;
    add(item: T): void;
    has(item: T): boolean;
    delete(item: T): boolean;
    first(): T | undefined;
    isFirst(item: T): boolean;
    isEmpty(): boolean;
    unqueue(item?: T): void;
    waitQueue(item: T, timeout?: number): Promise<void>;
}
