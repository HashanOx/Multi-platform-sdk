import { EventEmitter } from "node:events";
import type {
  SessionPlatform,
  SessionStatus,
  SessionInfo,
  PlatformAdapter
} from "../session-types.js";
import { isValidTransition } from "../session-types.js";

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
      // Allow forced transitions from failed/stopped to anything reasonable
      if (!(from === "failed" && next === "starting") && !(from === "stopped" && next === "starting")) {
        throw new Error(`Invalid session transition ${from} -> ${next} for ${this.sessionId}`);
      }
    }
    this._status = next;
    this._error = error;
    if (error) this.emit("error", { sessionId: this.sessionId, error });
    this.emit("status", this.info);
  }

  abstract initialize(): Promise<void>;
  abstract connect(): Promise<void>;
  abstract disconnect(): Promise<void>;
  abstract destroy(): Promise<void>;
  abstract sendMessage(chatId: string, content: unknown): Promise<unknown>;
  abstract getCapabilities(): string[];

  protected emitEvent(evt: string, data: unknown): void {
    this.emit(evt, { sessionId: this.sessionId, platform: this.platform, ...(data as object) });
  }
}
