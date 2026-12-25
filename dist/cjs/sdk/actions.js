"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.scheduleTyping = scheduleTyping;
/**
 * Repeatedly call `send` every `intervalMs` until `durationMs` has elapsed.
 * Timers are `unref()`ed so they never keep the process alive. Returns a handle
 * with `stop()`, or `null` when `durationMs` is not a positive number.
 */
function scheduleTyping(send, durationMs = 0, intervalMs = 4000) {
    if (!durationMs || durationMs <= 0)
        return null;
    let stopped = false;
    const fire = () => {
        if (stopped)
            return;
        try {
            const r = send();
            if (r && typeof r.catch === "function") {
                r.catch(() => { });
            }
        }
        catch { }
    };
    const timer = setInterval(fire, Math.max(50, intervalMs));
    if (typeof timer.unref === "function")
        timer.unref();
    const end = setTimeout(() => {
        stopped = true;
        clearInterval(timer);
    }, durationMs);
    if (typeof end.unref === "function")
        end.unref();
    return {
        stop: () => {
            if (stopped)
                return;
            stopped = true;
            clearInterval(timer);
            clearTimeout(end);
        }
    };
}
