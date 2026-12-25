"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.silentLogger = exports.Logger = void 0;
exports.createLogger = createLogger;
const LEVEL_WEIGHT = {
    silent: 100,
    error: 40,
    warn: 30,
    info: 20,
    debug: 10
};
/** Minimal structured logger used by the bot, broadcast engine and webhook server. */
class Logger {
    level;
    sink;
    name;
    bindings;
    constructor(opts = {}) {
        this.level = opts.level || "silent";
        this.name = opts.name;
        this.bindings = opts.bindings || {};
        this.sink =
            opts.sink ||
                ((record) => {
                    const { level, time, msg, name, ...rest } = record;
                    const line = `${new Date(time).toISOString()} [${level}]${name ? " " + name : ""} ${msg}`;
                    const extra = Object.keys(rest).length ? " " + JSON.stringify(rest) : "";
                    const out = level === "error" || level === "warn" ? console.error : console.log;
                    out(line + extra);
                });
    }
    child(bindings, name) {
        return new Logger({
            level: this.level,
            sink: this.sink,
            name: name ?? this.name,
            bindings: { ...this.bindings, ...bindings }
        });
    }
    enabled(level) {
        return LEVEL_WEIGHT[level] >= LEVEL_WEIGHT[this.level];
    }
    write(level, msg, meta) {
        if (!this.enabled(level))
            return;
        const record = {
            ...this.bindings,
            ...(meta || {}),
            level,
            time: Date.now(),
            ...(this.name ? { name: this.name } : {}),
            msg: String(msg)
        };
        try {
            this.sink(record);
        }
        catch { }
    }
    error(msg, meta) {
        this.write("error", msg, meta);
    }
    warn(msg, meta) {
        this.write("warn", msg, meta);
    }
    info(msg, meta) {
        this.write("info", msg, meta);
    }
    debug(msg, meta) {
        this.write("debug", msg, meta);
    }
}
exports.Logger = Logger;
/** A logger that discards everything (default on the bot). */
exports.silentLogger = new Logger({ level: "silent" });
function createLogger(opts = {}) {
    return new Logger(opts);
}
