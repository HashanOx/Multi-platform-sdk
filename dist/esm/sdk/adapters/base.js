import { EventEmitter } from "node:events";
import { isValidTransition } from "../session-types.js";
export class BaseAdapter extends EventEmitter {
    _status = "stopped";
    _error;
    get status() {
        return this._status;
    }
    get info() {
        return {
            sessionId: this.sessionId,
            platform: this.platform,
            accountId: this.accountId,
            status: this._status,
            updatedAt: Date.now(),
            ...(this._error ? { error: this._error } : {})
        };
    }
    setStatus(next, error) {
        const from = this._status;
        if (!isValidTransition(from, next)) {
            // Late/duplicate platform events (e.g. a reconnect arriving while stopping)
            // must never crash the bot, so ignore the impossible transition.
            return;
        }
        this._status = next;
        this._error = error;
        if (error)
            this.safeEmit("error", { sessionId: this.sessionId, error });
        this.emit("status", this.info);
    }
    /** EventEmitter throws on an unhandled "error" event; avoid crashing the process. */
    safeEmit(evt, data) {
        if (evt === "error" && this.listenerCount("error") === 0)
            return;
        try {
            this.emit(evt, data);
        }
        catch { }
    }
    emitEvent(evt, data) {
        this.safeEmit(evt, { sessionId: this.sessionId, platform: this.platform, ...data });
    }
    /** Emit a normalized incoming message event (same shape on every platform). */
    emitMessage(msg) {
        const full = {
            ...msg,
            sessionId: this.sessionId,
            platform: this.platform,
            accountId: this.accountId
        };
        this.safeEmit("message", full);
    }
}
