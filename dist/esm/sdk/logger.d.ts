export type LogLevel = "silent" | "error" | "warn" | "info" | "debug";
export interface LogRecord {
    level: Exclude<LogLevel, "silent">;
    time: number;
    name?: string;
    msg: string;
    [key: string]: unknown;
}
export interface LoggerOptions {
    level?: LogLevel;
    /** Where records go (default: no output for `silent`, console otherwise). */
    sink?: (record: LogRecord) => void;
    name?: string;
    /** Static fields added to every record. */
    bindings?: Record<string, unknown>;
}
/** Minimal structured logger used by the bot, broadcast engine and webhook server. */
export declare class Logger {
    readonly level: LogLevel;
    private readonly sink;
    private readonly name?;
    private readonly bindings;
    constructor(opts?: LoggerOptions);
    child(bindings: Record<string, unknown>, name?: string): Logger;
    enabled(level: Exclude<LogLevel, "silent">): boolean;
    private write;
    error(msg: string, meta?: Record<string, unknown>): void;
    warn(msg: string, meta?: Record<string, unknown>): void;
    info(msg: string, meta?: Record<string, unknown>): void;
    debug(msg: string, meta?: Record<string, unknown>): void;
}
/** A logger that discards everything (default on the bot). */
export declare const silentLogger: Logger;
export declare function createLogger(opts?: LoggerOptions): Logger;
