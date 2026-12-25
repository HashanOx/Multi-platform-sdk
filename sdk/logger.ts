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

const LEVEL_WEIGHT: Record<LogLevel, number> = {
  silent: 100,
  error: 40,
  warn: 30,
  info: 20,
  debug: 10
};

/** Minimal structured logger used by the bot, broadcast engine and webhook server. */
export class Logger {
  readonly level: LogLevel;
  private readonly sink: (record: LogRecord) => void;
  private readonly name?: string;
  private readonly bindings: Record<string, unknown>;

  constructor(opts: LoggerOptions = {}) {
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

  child(bindings: Record<string, unknown>, name?: string): Logger {
    return new Logger({
      level: this.level,
      sink: this.sink,
      name: name ?? this.name,
      bindings: { ...this.bindings, ...bindings }
    });
  }

  enabled(level: Exclude<LogLevel, "silent">): boolean {
    return LEVEL_WEIGHT[level] >= LEVEL_WEIGHT[this.level];
  }

  private write(level: Exclude<LogLevel, "silent">, msg: string, meta?: Record<string, unknown>): void {
    if (!this.enabled(level)) return;
    const record: LogRecord = {
      ...this.bindings,
      ...(meta || {}),
      level,
      time: Date.now(),
      ...(this.name ? { name: this.name } : {}),
      msg: String(msg)
    };
    try {
      this.sink(record);
    } catch {}
  }

  error(msg: string, meta?: Record<string, unknown>): void {
    this.write("error", msg, meta);
  }
  warn(msg: string, meta?: Record<string, unknown>): void {
    this.write("warn", msg, meta);
  }
  info(msg: string, meta?: Record<string, unknown>): void {
    this.write("info", msg, meta);
  }
  debug(msg: string, meta?: Record<string, unknown>): void {
    this.write("debug", msg, meta);
  }
}

/** A logger that discards everything (default on the bot). */
export const silentLogger = new Logger({ level: "silent" });

export function createLogger(opts: LoggerOptions = {}): Logger {
  return new Logger(opts);
}
