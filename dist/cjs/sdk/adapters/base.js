"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.BaseAdapter = void 0;
const node_events_1 = require("node:events");
const session_types_js_1 = require("../session-types.js");
class BaseAdapter extends node_events_1.EventEmitter {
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
        if (!(0, session_types_js_1.isValidTransition)(from, next)) {
            // Late/duplicate platform events (e.g. a reconnect arriving while stopping)
            // must never crash the bot, so ignore the impossible transition.
            return;
        }
        this._status = next;
        this._error = error;
        if (error)
            this.safeEmit("error", { sessionId: this.sessionId, error });
        this.safeEmit("status", this.info);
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
        let interaction;
        if (msg.interaction) {
            interaction = {
                ...msg.interaction,
                platform: this.platform,
                sessionId: this.sessionId,
                accountId: this.accountId
            };
        }
        const { interaction: _rawInteraction, ...rest } = msg;
        const full = {
            ...rest,
            ...(interaction ? { interaction } : {}),
            sessionId: this.sessionId,
            platform: this.platform,
            accountId: this.accountId
        };
        this.safeEmit("message", full);
        if (interaction)
            this.safeEmit("interaction", interaction);
    }
    /** Emit a unified interaction event (button, select menu or modal submit). */
    emitInteraction(interaction) {
        const full = {
            ...interaction,
            platform: this.platform,
            sessionId: this.sessionId,
            accountId: this.accountId
        };
        this.safeEmit("interaction", full);
    }
}
exports.BaseAdapter = BaseAdapter;
