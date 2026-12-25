export interface TrackedMessage {
    id: string;
    chat: string;
    sender: string;
    text: string;
    mtype: string;
    at: number;
    raw: unknown;
}
export interface MessageEvents {
    on: (evt: string, fn: (data: any) => void) => unknown;
}
export declare class AntiDeleteStore {
    private items;
    private max;
    constructor(max?: number);
    track(msg: TrackedMessage): void;
    resolve(keyOrId: unknown): TrackedMessage | null;
    forget(id: string): boolean;
    clear(chat?: string): number;
    get size(): number;
}
export declare function trackFromSerialized(m: any): TrackedMessage | null;
export declare function watchAntiDelete(conn: MessageEvents, fn: (deleted: TrackedMessage, key: unknown) => void, store?: AntiDeleteStore): AntiDeleteStore;
export interface DiscordDeletedMessage {
    id: string;
    chat: string;
    author: string;
    text: string;
    raw: unknown;
}
export declare function watchAntiDeleteDiscord(client: {
    on: (evt: string, fn: (msg: any) => void) => unknown;
}, fn: (deleted: DiscordDeletedMessage) => void): void;
