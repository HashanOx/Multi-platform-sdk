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
 * `false` explicitly disables encryption; `true` explicitly requires a key from
 * `SDK_SESSION_KEY` and throws when it is missing instead of silently writing
 * plaintext. `undefined`/`null` uses the environment when present.
 */
export declare function resolveEncryptionKey(setting?: EncryptionSetting, envVar?: string): string | null;
