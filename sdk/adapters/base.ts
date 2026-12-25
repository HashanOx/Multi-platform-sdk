import { EventEmitter } from "node:events";
import type {
  SessionPlatform,
  SessionStatus,
  SessionInfo,
  PlatformAdapter
} from "../session-types.js";
import { isValidTransition } from "../session-types.js";
import type { IncomingMessage, IncomingMessageFields } from "../message.js";

export abstract class BaseAdapter extends EventEmitter implements PlatformAdapter {
  abstract readonly platform: SessionPlatform;
  abstract readonly sessionId: string;
  abstract readonly accountId: string;

  private _status: SessionStatus = "stopped";
  private _error: string | undefined;

  get status(): SessionStatus {
    return this._status;
  }

  get info(): SessionInfo {
    return {
      sessionId: this.sessionId,
      platform: this.platform,
      accountId: this.accountId,
      status: this._status,
      updatedAt: Date.now(),
      ...(this._error ? { error: this._error } : {})
    };
  }

  protected setStatus(next: SessionStatus, error?: string): void {
    const from = this._status;
    if (!isValidTransition(from, next)) {
      // Late/duplicate platform events (e.g. a reconnect arriving while stopping)
      // must never crash the bot, so ignore the impossible transition.
      return;
    }
    this._status = next;
    this._error = error;
    if (error) this.safeEmit("error", { sessionId: this.sessionId, error });
    this.emit("status", this.info);
  }

  abstract initialize(): Promise<void>;
  abstract connect(): Promise<void>;
  abstract disconnect(): Promise<void>;
  abstract destroy(): Promise<void>;
  abstract sendMessage(chatId: string, content: unknown): Promise<unknown>;
  abstract getCapabilities(): string[];

  /** EventEmitter throws on an unhandled "error" event; avoid crashing the process. */
  protected safeEmit(evt: string, data: unknown): void {
    if (evt === "error" && this.listenerCount("error") === 0) return;
    try {
      this.emit(evt, data);
    } catch {}
  }

  protected emitEvent(evt: string, data: unknown): void {
    this.safeEmit(evt, { sessionId: this.sessionId, platform: this.platform, ...(data as object) });
  }

  /** Emit a normalized incoming message event (same shape on every platform). */
  protected emitMessage(msg: IncomingMessageFields): void {
    const full: IncomingMessage & { sessionId: string; platform: SessionPlatform } = {
      ...msg,
      sessionId: this.sessionId,
      platform: this.platform,
      accountId: this.accountId
    };
    this.safeEmit("message", full);
  }
}
