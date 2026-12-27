import { EventEmitter } from "node:events";
import type { SessionPlatform, SessionStatus, SessionInfo, PlatformAdapter } from "../session-types.js";
import { isValidTransition } from "../session-types.js";
import type { IncomingMessage, IncomingMessageFields } from "../message.js";
import type { Interaction, InteractionFields } from "../interactions.js";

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
    this.safeEmit("status", this.info);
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
    let interaction: Interaction | undefined;
    if (msg.interaction) {
      interaction = {
        ...msg.interaction,
        platform: this.platform,
        sessionId: this.sessionId,
        accountId: this.accountId
      };
    }
    const { interaction: _rawInteraction, ...rest } = msg;
    const full: IncomingMessage = {
      ...rest,
      ...(interaction ? { interaction } : {}),
      sessionId: this.sessionId,
      platform: this.platform,
      accountId: this.accountId
    };
    this.safeEmit("message", full);
    if (interaction) this.safeEmit("interaction", interaction);
  }

  /** Emit a unified interaction event (button, select menu or modal submit). */
  protected emitInteraction(interaction: InteractionFields): void {
    const full: Interaction = {
      ...interaction,
      platform: this.platform,
      sessionId: this.sessionId,
      accountId: this.accountId
    };
    this.safeEmit("interaction", full);
  }
}
