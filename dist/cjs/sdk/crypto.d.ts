export type EncryptionSetting = boolean | string | {
    key?: string | boolean;
} | null | undefined;
export declare function isEncrypted(value: unknown): boolean;
export declare function encryptString(plain: string, passphrase: string): string;
export declare function decryptString(payload: string, passphrase?: string | null): string;
export declare function encryptJSON(value: unknown, passphrase: string): string;
export declare function decryptJSON<T = unknown>(payload: string, passphrase?: string | null): T;
/**
 * Resolve the active encryption passphrase from an option or the environment.
 * `false` explicitly disables encryption; `true` uses `SDK_SESSION_KEY`.
 */
export declare function resolveEncryptionKey(setting?: EncryptionSetting, envVar?: string): string | null;
