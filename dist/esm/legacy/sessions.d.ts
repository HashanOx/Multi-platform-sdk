import { EventEmitter } from "node:events";
import { Platform, type PlatformOptions } from "./platform-class.js";
export declare class SessionError extends Error {
    code: string;
    constructor(message: string, code: string);
}
export type AccountStatus = "stopped" | "starting" | "online" | "offline" | "loggedOut";
export interface AccountInfo {
    id: string;
    platform: string;
    status: AccountStatus;
    phoneNumber: string;
    updatedAt: number;
}
export interface CreateAccountOptions extends PlatformOptions {
    phoneNumber?: string;
    pairingCode?: string;
    forceRecreate?: boolean;
    clearSession?: boolean;
}
export interface SessionsOptions {
    dir?: string;
    onEvent?: (accountId: string, evt: string, data: unknown) => void;
}
export declare function validateSession(dir: string): {
    valid: boolean;
    reason?: string;
};
export declare class Sessions extends EventEmitter {
    readonly dir: string;
    private accounts;
    private onEvent?;
    constructor(opts?: SessionsOptions);
    loadAll(): string[];
    info(id: string): AccountInfo | null;
    allInfo(): AccountInfo[];
    socket(id: string): unknown;
    status(id: string): AccountStatus | null;
    private emitAccount;
    create(id: string, opts?: CreateAccountOptions): Promise<Platform>;
    stop(id: string): Promise<boolean>;
    destroySession(id: string): Promise<boolean>;
    stopAll(): Promise<void>;
    destroyAll(): Promise<void>;
}
export declare function createSessions(opts?: SessionsOptions): Sessions;
