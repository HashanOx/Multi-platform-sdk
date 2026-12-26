import { EventEmitter } from "node:events";
import type { SessionPlatform, SessionStatus, SessionInfo, PlatformAdapter } from "../session-types.js";
import type { IncomingMessageFields } from "../message.js";
import type { InteractionFields } from "../interactions.js";
export declare abstract class BaseAdapter extends EventEmitter implements PlatformAdapter {
    abstract readonly platform: SessionPlatform;
    abstract readonly sessionId: string;
    abstract readonly accountId: string;
    private _status;
    private _error;
    get status(): SessionStatus;
    get info(): SessionInfo;
    protected setStatus(next: SessionStatus, error?: string): void;
    abstract initialize(): Promise<void>;
    abstract connect(): Promise<void>;
    abstract disconnect(): Promise<void>;
    abstract destroy(): Promise<void>;
    abstract sendMessage(chatId: string, content: unknown): Promise<unknown>;
    abstract getCapabilities(): string[];
    /** EventEmitter throws on an unhandled "error" event; avoid crashing the process. */
    protected safeEmit(evt: string, data: unknown): void;
    protected emitEvent(evt: string, data: unknown): void;
    /** Emit a normalized incoming message event (same shape on every platform). */
    protected emitMessage(msg: IncomingMessageFields): void;
    /** Emit a unified interaction event (button, select menu or modal submit). */
    protected emitInteraction(interaction: InteractionFields): void;
}
