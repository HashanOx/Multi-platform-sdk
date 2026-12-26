export type AuthProtocol = "json" | "sqlite" | "mongodb" | "redis" | "mysql" | "pg";
export interface AuthState {
    creds: unknown;
    keys: {
        get: (type: string, ids: string[]) => Promise<Record<string, unknown>>;
        set: (data: Record<string, Record<string, unknown>>) => Promise<void>;
    };
}
export interface AuthHandle {
    state: AuthState;
    saveCreds: () => Promise<void>;
    clear: () => Promise<void>;
    readonly creds: unknown;
    readonly keys: unknown;
}
export interface CreateAuthStateOptions {
    /** Encrypt credentials/keys at rest (falls back to `SDK_SESSION_KEY`). */
    key?: string | boolean;
}
export declare function createAuthState(databaseUrl?: string | null, name?: string, opts?: CreateAuthStateOptions): Promise<AuthHandle>;
export declare class AuthFileCorruptError extends Error {
    path: string;
    cause?: unknown;
    constructor(filePath: string, cause?: unknown);
}
/**
 * Folder-backed auth state in Baileys' multi-file layout (`creds.json` plus one
 * file per Signal key, `.tmp`/`.bak` companions for atomic writes). Byte
 * compatible with existing session folders, without relying on Baileys'
 * deprecated `useMultiFileAuthState()`.
 */
export declare function createFolderAuthState(folder: string, B?: any): Promise<AuthHandle>;
export declare function authUrl(protocol: AuthProtocol, target: string): string;
