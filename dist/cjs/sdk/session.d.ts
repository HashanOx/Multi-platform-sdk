export interface SessionOptions {
    defaults?: Record<string, unknown> | ((id: string) => Record<string, unknown>);
    load?: (id: string) => Promise<Record<string, unknown> | null | undefined>;
    save?: (id: string, data: Record<string, unknown>) => Promise<unknown>;
}
export interface UserSession {
    id: string;
    data: Record<string, unknown>;
    save: () => Promise<void>;
    clear: () => Promise<void>;
}
export declare function createSession(opts?: SessionOptions): {
    get: (id: string) => Promise<Record<string, unknown>>;
    set: (id: string, patch: Record<string, unknown>) => Promise<Record<string, unknown>>;
    session: (id: string) => Promise<UserSession>;
    clear: (id: string) => Promise<boolean>;
};
