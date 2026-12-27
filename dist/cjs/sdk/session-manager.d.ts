import { EventEmitter } from "node:events";
import { SessionPlatform, SessionStatus, SessionInfo, SessionOptions, SessionManagerOptions, PlatformAdapter, PlatformAdapterFactory } from "./session-types.js";
export declare const SESSION_LOCK_FILE = ".session.lock";
export declare class SessionManager extends EventEmitter {
    readonly dir: string;
    private sessions;
    private customPlatforms;
    private onEvent?;
    private adapterFactory?;
    private encryptionSetting?;
    private encryptionKey;
    private shuttingDown;
    private shutdownPromise;
    private recoverPromise;
    private opLocks;
    private processLocks;
    private lockSettings;
    private reconnectPolicy;
    private reconnectTimers;
    private reconnectAttempts;
    constructor(opts?: SessionManagerOptions);
    /**
     * Register a custom platform adapter factory. The platform name is used in
     * session IDs (`<platform>:<accountId>`) and session directories, so it must
     * be a lowercase name matching `/^[a-z][a-z0-9_-]{0,31}$/`. Built-in names
     * cannot be redefined (use `adapterFactory` for that).
     */
    registerPlatform(platform: string, factory: PlatformAdapterFactory): this;
    /** Built-in and registered custom platform names. */
    listPlatforms(): SessionPlatform[];
    private isKnownPlatform;
    private sessionPath;
    /**
     * Adapters are loaded lazily so a bot that only uses one platform never pays
     * the import cost (discord.js, grammy, ...) for the others.
     */
    private loadAdapter;
    private createAdapter;
    private saveMeta;
    private reportStorageError;
    private readMeta;
    private lockFilePath;
    private isPidAlive;
    private acquireProcessLock;
    /**
     * Remove a lock we judged stale. The rename is atomic, and after the rename
     * we verify nobody replaced the lock with a fresh one in the meantime; if
     * they did, we put it back instead of stealing their session.
     */
    private removeStaleLock;
    private releaseProcessLock;
    private reconnectDelay;
    private cancelReconnectTimer;
    private cancelReconnect;
    private scheduleReconnect;
    private reconnectSession;
    private withLock;
    private emitSession;
    private updateInfo;
    private wireAdapter;
    listSessions(): SessionInfo[];
    getSession(sessionId: string): PlatformAdapter | null;
    getSessionOptions(sessionId: string): SessionOptions | null;
    /** Internal read-only view of a session's options (no per-message copy). */
    peekSessionOptions(sessionId: string): SessionOptions | null;
    getStatus(sessionId: string): SessionStatus | null;
    private startEntry;
    add(opts: SessionOptions): Promise<PlatformAdapter>;
    start(sessionId: string): Promise<void>;
    stop(sessionId: string): Promise<boolean>;
    destroy(sessionId: string): Promise<boolean>;
    restart(sessionId: string): Promise<void>;
    stopAll(): Promise<void>;
    destroyAll(): Promise<void>;
    recover(): Promise<{
        recovered: string[];
        failed: {
            sessionId: string;
            error: string;
        }[];
    }>;
    private runRecover;
    shutdown(): Promise<void>;
}
export declare function createSessionManager(opts?: SessionManagerOptions): SessionManager;
