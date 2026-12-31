import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { SessionManager } from "./session-manager.js";
import type { SessionLeaseInfo } from "./session-manager.js";
import { CommandRegistry } from "./commands/registry.js";
import { CommandLoader } from "./commands/loader.js";
import type { LoadedFileInfo } from "./commands/loader.js";
import { PluginLoader } from "./plugins.js";
import { qualifySessionId, parseSessionId } from "./session-types.js";
import { WebhookServer } from "./webhook.js";
import type { WebhookRequest, WebhookResponse, WebhookServerOptions } from "./webhook.js";
import { BroadcastEngine } from "./broadcast.js";
import type { BroadcastOptions } from "./broadcast.js";
import { Logger, silentLogger, createLogger } from "./logger.js";
import type { LogLevel, LogRecord } from "./logger.js";
import { toSyncCommands } from "./commands/sync.js";
import type { SyncCommandsOptions, SyncResult } from "./commands/sync.js";
import { SDK_VERSION } from "./version.js";
import type {
  SessionPlatform,
  SessionStatus,
  SessionInfo,
  SessionOptions,
  SessionManagerOptions,
  PlatformAdapter,
  PlatformAdapterFactory
} from "./session-types.js";
import type {
  CommandCategory,
  CommandContext,
  CommandDefinition,
  CommandMiddleware,
  CommandRegistryOptions
} from "./commands/types.js";
import type { HelpOptions } from "./commands/registry.js";
import type { IncomingMessage } from "./message.js";
import type { Interaction } from "./interactions.js";
import { InteractionRouter, createInteractionRouter } from "./interactions.js";
import { buildNamedArgs } from "./commands/define.js";

/**
 * Component/button ids can name a command, sometimes with the active prefix
 * baked in (`!ping`, `/ping`). Strip leading prefix punctuation so the command
 * registry can resolve it, and keep any whitespace-separated arguments.
 */
function parseComponentCommandId(raw: unknown): { command: string; args: string[] } | null {
  const text = String(raw == null ? "" : raw)
    .trim()
    .replace(/^[^\p{L}\p{N}_]+/u, "")
    .trim();
  if (!text) return null;
  const [first, ...rest] = text.split(/\s+/);
  const command = first.toLowerCase();
  return command ? { command, args: rest } : null;
}

export interface PluginOptions {
  /** Directory containing drop-in plugin files (default: `./plugins`). */
  dir?: string;
  /** Hot-reload added/changed/removed plugin files (default: true when enabled). */
  watch?: boolean;
  /** Load plugins during `createBot()` (default: true). */
  autoLoad?: boolean;
  /** File extensions to load (default: `[".js", ".cjs"]`). */
  extensions?: string[];
  /** Max size per plugin file in bytes (default: 2 MiB, 0 disables). */
  maxFileSize?: number;
}

/** `true` loads `./plugins`, a string sets the directory, `false` disables plugins. */
export type PluginsOption = PluginOptions | string | boolean;

export interface BotPlugins {
  dir: string | null;
  enabled: boolean;
  loader: PluginLoader | null;
  load: () => { categories: number; commands: number };
  reload: () => { categories: number; commands: number };
  list: () => LoadedFileInfo[];
  stop: () => void;
}

export interface BotOptions {
  /** `dir` (or `directory`) is where per-session auth data is stored. */
  sessions?: SessionManagerOptions & { directory?: string };
  commands?: CommandRegistryOptions & { dir?: string; watch?: boolean; syncOnStart?: boolean };
  /** Drop-in plugins directory. Defaults to auto-loading `./plugins` when it exists. */
  plugins?: PluginsOption;
  /** Default command prefix (can also be set as `commands.prefix`). */
  prefix?: string;
  owners?: string[];
  admins?: string[];
  premium?: string[];
  onEvent?: (sessionId: string, event: string, data: unknown) => void;
  /** Structured logger (default: silent). */
  logger?: Logger;
  /** Shorthand: create a console logger at this level when `logger` is not set. */
  logLevel?: LogLevel;
  /** Custom sink for the logger created from `logLevel`. */
  logSink?: (record: LogRecord) => void;
  /** Call `syncCommands()` automatically after `start()` brings sessions online. */
  syncCommandsOnStart?: boolean;
  /** Message middleware applied in order before command parsing/dispatch. */
  middleware?: MessageMiddleware[];
  /** Max time (ms) to wait for in-flight commands during `shutdown()` (default `5000`). */
  shutdownTimeoutMs?: number;
}

export type AddSessionOptions = Omit<SessionOptions, "accountId"> & {
  accountId?: string;
  /** Alias for `accountId` (documented shorthand). */
  id?: string;
  /** Alias for `session_dir`. */
  auth?: string;
};

export interface MessageDispatchResult {
  matched: boolean;
  result?: unknown;
  error?: Error;
}

/**
 * Middleware that runs for every incoming message (including synthetic
 * component-command messages) before command parsing/dispatch. Call `next()`
 * to continue; omit it to drop the message.
 */
export type MessageMiddleware = (
  msg: IncomingMessage,
  next: () => Promise<MessageDispatchResult | null>
) => unknown | Promise<unknown>;

export interface PlatformHandle {
  add(opts: AddSessionOptions): Promise<PlatformAdapter>;
  start(ref?: string): Promise<void>;
  stop(ref?: string): Promise<boolean>;
  destroy(ref?: string): Promise<boolean>;
  restart(ref?: string): Promise<void>;
  get(ref: string): PlatformAdapter | null;
  status(ref: string): SessionStatus | null;
  list(): SessionInfo[];
}

export interface BotCommands {
  registry: CommandRegistry;
  loader: CommandLoader;
  load: (dir?: string) => { categories: number; commands: number };
  reload: () => { categories: number; commands: number };
  register: (cmd: CommandDefinition, category: string) => void;
  registerCategory: (cat: CommandCategory) => void;
  unregister: (name: string) => boolean;
  get: (name: string) => CommandDefinition | null;
  list: () => CommandDefinition[];
  use: (mw: CommandMiddleware) => void;
  parse: (text: unknown, prefix?: string) => ReturnType<CommandRegistry["parse"]>;
  help: (opts?: HelpOptions) => string;
  setPrefix: (prefix: string) => void;
  getPrefix: () => string;
  /** Push the registry to platform command menus (Telegram setMyCommands, Discord slash commands). */
  sync: (opts?: SyncCommandsOptions) => Promise<SyncResult[]>;
}

/** Typed payloads for `bot.on(...)` events (unknown events stay untyped). */
export interface BotEvents {
  message: IncomingMessage;
  interaction: Interaction;
  command: {
    command: string;
    resolved: string;
    ctx: CommandContext;
    result: { matched: boolean; result?: unknown; error?: Error };
    durationMs: number;
  };
  "command:executed": {
    command: string;
    resolved: string;
    ctx: CommandContext;
    result: unknown;
    durationMs: number;
  };
  "command:error": {
    command: string;
    resolved: string;
    ctx: CommandContext;
    error: Error;
    durationMs: number;
  };
  "command:duration": {
    command: string;
    resolved: string;
    platform: string;
    sessionId: string;
    durationMs: number;
  };
  unknown: { command: string; ctx: CommandContext; durationMs: number };
  "commands:loaded": { category: string; count: number };
  "commands:error": { file: string; error: string };
  "plugins:loaded": { category: string; count: number };
  "plugins:error": { file: string; error: string };
  "webhook:listening": { port: number; host: string; basePath: string };
  "session:prepare": {
    sessionId: string;
    platform?: string;
    display?: string;
    message?: string;
    code?: string;
    qr?: string;
    number?: string;
  };
  "session:reconnect": {
    sessionId: string;
    state: "scheduled" | "attempt" | "recovered" | "exhausted";
    attempt?: number;
    attempts?: number;
    delayMs?: number;
    reason?: string;
  };
  "session:lease": SessionLeaseEvent;
  "memory:limit": { rssMb: number; limitMb: number };
  shutdown: ShutdownInfo;
  "bot:error": { error: Error };
  error: Error;
  [event: string]: unknown;
}

export interface BotMetrics {
  startedAt: number;
  messagesReceived: number;
  commandsExecuted: number;
  commandErrors: number;
  unknownCommands: number;
  webhookRequests: number;
  errors: number;
}

export interface ShutdownInfo {
  drained: boolean;
  activeDispatches: number;
}

export interface SessionLeaseEvent {
  state: string;
  epoch?: number;
  reason?: string;
  sessionId?: string;
  at: number;
  [key: string]: unknown;
}

export interface BotHealth {
  ok: boolean;
  status: "idle" | "running" | "degraded";
  version: string;
  startedAt: number;
  uptimeMs: number;
  sessions: { total: number; online: number; byStatus: Record<string, number>; list: SessionInfo[] };
  commands: { total: number; categories: number };
  webhook: { listening: boolean };
  lease: SessionLeaseInfo;
  memory: { rss: number; heapUsed: number; heapTotal: number };
  metrics: Omit<BotMetrics, "startedAt">;
}

function resolvePluginsOption(input: PluginsOption | undefined): {
  dir: string | null;
  watch: boolean;
  autoLoad: boolean;
  extensions?: string[];
  maxFileSize?: number;
} {
  const defaultDir = path.join(process.cwd(), "plugins");
  if (input === false) return { dir: null, watch: false, autoLoad: false };
  if (typeof input === "string") {
    return { dir: path.resolve(input || defaultDir), watch: true, autoLoad: true };
  }
  if (input === true) return { dir: path.resolve(defaultDir), watch: true, autoLoad: true };
  if (input && typeof input === "object") {
    return {
      dir: path.resolve(input.dir || defaultDir),
      watch: input.watch !== false,
      autoLoad: input.autoLoad !== false,
      extensions: input.extensions,
      maxFileSize: input.maxFileSize
    };
  }
  try {
    if (fs.statSync(defaultDir).isDirectory()) {
      return { dir: path.resolve(defaultDir), watch: true, autoLoad: true };
    }
  } catch {}
  return { dir: null, watch: false, autoLoad: false };
}

export class HashanBot extends EventEmitter {
  readonly session: SessionManager;
  readonly commands: BotCommands;
  readonly plugins: BotPlugins;
  readonly whatsapp: PlatformHandle;
  readonly telegram: PlatformHandle;
  readonly discord: PlatformHandle;
  readonly interactions: InteractionRouter;
  readonly logger: Logger;
  readonly startedAt: number;
  private shuttingDown = false;
  private webhookServer: WebhookServer | null = null;
  private autoSyncOnStart: boolean;
  private counters: BotMetrics;
  private shutdownTimeoutMs: number;
  private shutdownPromise: Promise<void> | null = null;
  private activeDispatches = 0;
  private messageMiddleware: MessageMiddleware[] = [];
  private drainWaiters: Array<{
    resolve: (drained: boolean) => void;
    timer: ReturnType<typeof setTimeout> | null;
  }> = [];
  private customHandles = new Map<string, PlatformHandle>();

  constructor(opts: BotOptions = {}) {
    super();
    this.startedAt = Date.now();
    this.autoSyncOnStart = !!(opts.syncCommandsOnStart ?? (opts.commands as any)?.syncOnStart);
    const drainMs = Number(opts.shutdownTimeoutMs ?? 5000);
    this.shutdownTimeoutMs = Number.isFinite(drainMs) ? Math.max(0, drainMs) : 5000;
    this.logger =
      opts.logger ||
      (opts.logLevel
        ? createLogger({ level: opts.logLevel, sink: opts.logSink, name: "hashan-bot" })
        : silentLogger);
    this.counters = {
      startedAt: this.startedAt,
      messagesReceived: 0,
      commandsExecuted: 0,
      commandErrors: 0,
      unknownCommands: 0,
      webhookRequests: 0,
      errors: 0
    };
    if (opts.middleware !== undefined) {
      if (!Array.isArray(opts.middleware)) {
        throw new TypeError("middleware must be an array of functions");
      }
      for (const middleware of opts.middleware) this.use(middleware);
    }

    const sessionsDir = opts.sessions?.dir || opts.sessions?.directory || "./sessions";
    this.session = new SessionManager({
      dir: sessionsDir,
      onEvent: opts.onEvent,
      adapterFactory: opts.sessions?.adapterFactory,
      encryption: opts.sessions?.encryption,
      customPlatforms: opts.sessions?.customPlatforms,
      lock: opts.sessions?.lock,
      reconnect: opts.sessions?.reconnect
    });

    const prefix = opts.commands?.prefix ?? opts.prefix ?? ".";
    const registry = new CommandRegistry({
      prefix,
      owners: opts.owners ?? opts.commands?.owners,
      admins: opts.admins ?? opts.commands?.admins,
      premium: opts.premium ?? opts.commands?.premium,
      isRegistered: opts.commands?.isRegistered
    });
    const loader = new CommandLoader({
      dir: opts.commands?.dir,
      registry,
      watch: opts.commands?.watch,
      onLoad: (cat, count) => {
        this.logger.debug("commands loaded", { category: cat, count });
        this.emitSafe("commands:loaded", { category: cat, count });
      },
      onError: (file, err) => {
        this.logger.error("commands error", { file, error: String(err.message) });
        this.emitSafe("commands:error", { file, error: String(err.message) });
      }
    });

    this.commands = {
      registry,
      loader,
      load: (dir?: string) => {
        if (dir) loader.setDir(dir);
        return loader.load();
      },
      reload: () => loader.reload(),
      register: (cmd: any, category: string) => registry.register(cmd, category),
      registerCategory: (cat: any) => registry.registerCategory(cat),
      unregister: (name: string) => registry.unregister(name),
      get: (name: string) => registry.get(name),
      list: () => registry.listCommands(),
      use: (mw: any) => registry.use(mw),
      parse: (text: unknown, p?: string) => registry.parse(text, p),
      help: (o?: HelpOptions) => registry.getHelp(o),
      setPrefix: (p: string) => registry.setPrefix(p),
      getPrefix: () => registry.getPrefix(),
      sync: (o?: SyncCommandsOptions) => this.syncCommands(o)
    };

    const pluginOptions = resolvePluginsOption(opts.plugins);
    let pluginLoader: PluginLoader | null = null;
    if (pluginOptions.dir) {
      pluginLoader = new PluginLoader({
        dir: pluginOptions.dir,
        registry,
        watch: pluginOptions.watch,
        ...(pluginOptions.extensions ? { extensions: pluginOptions.extensions } : {}),
        ...(pluginOptions.maxFileSize !== undefined ? { maxFileSize: pluginOptions.maxFileSize } : {}),
        onLoad: (category, count) => {
          this.logger.debug("plugin loaded", { category, count });
          this.emitSafe("plugins:loaded", { category, count });
        },
        onError: (file, err) => {
          this.logger.error("plugin error", { file, error: String(err.message) });
          this.emitSafe("plugins:error", { file, error: String(err.message) });
        }
      });
    }
    this.plugins = {
      dir: pluginOptions.dir,
      enabled: !!pluginLoader,
      loader: pluginLoader,
      load: () => (pluginLoader ? pluginLoader.load() : { categories: 0, commands: 0 }),
      reload: () => (pluginLoader ? pluginLoader.reload() : { categories: 0, commands: 0 }),
      list: () => (pluginLoader ? pluginLoader.listLoaded() : []),
      stop: () => pluginLoader?.stopWatch()
    };
    if (pluginLoader && pluginOptions.autoLoad) {
      try {
        pluginLoader.load();
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.error("plugin error", { file: pluginOptions.dir, error: message });
        this.emitSafe("plugins:error", { file: pluginOptions.dir || "", error: message });
      }
    }

    this.whatsapp = this.createPlatformHandle("whatsapp");
    this.telegram = this.createPlatformHandle("telegram");
    this.discord = this.createPlatformHandle("discord");
    this.interactions = createInteractionRouter();

    for (const evt of [
      "status",
      "error",
      "ready",
      "prepare",
      "connect",
      "reconnecting",
      "disconnected",
      "failed",
      "destroyed",
      "stopped",
      "started",
      "reconnect",
      "message_update",
      "storage:error",
      "lease"
    ]) {
      this.session.on(evt, (data: any) => {
        if (evt === "error" || evt === "failed") {
          this.logger.error("session " + evt, {
            sessionId: data?.sessionId,
            detail: data?.error || data?.message
          });
        } else if (evt === "ready" || evt === "started") {
          this.logger.info("session " + evt, { sessionId: data?.sessionId });
        } else if (evt === "lease") {
          this.logger.debug("session lease", { state: data?.state, epoch: data?.epoch });
        } else {
          this.logger.debug("session " + evt, { sessionId: data?.sessionId, status: data?.status });
        }
        this.emitSafe("session:" + evt, data);
      });
    }

    // Incoming messages from any platform flow into the command registry.
    this.session.on("message", (msg: IncomingMessage) => {
      // Telegram callbacks and WhatsApp taps arrive as both a message and an
      // interaction event. Their message text is the raw button/select id, so
      // leave handling to the interaction event to avoid running it twice.
      if (msg.interaction && msg.platform !== "discord") return;
      this.dispatch(msg).catch((err) => this.safeError(err));
    });
    this.session.on("interaction", (interaction: Interaction) => {
      this.dispatchInteraction(interaction).catch((err) => this.safeError(err));
    });
  }

  /**
   * Register message middleware that runs before command parsing/dispatch.
   * Call `next()` to continue to the next middleware/command, or omit it to
   * drop the message. Middleware errors are reported through `bot:error`.
   */
  use(middleware: MessageMiddleware): this {
    if (typeof middleware !== "function") {
      throw new TypeError("message middleware must be a function");
    }
    this.messageMiddleware.push(middleware);
    return this;
  }

  // --- typed EventEmitter overloads -------------------------------------
  on<K extends keyof BotEvents>(event: K, listener: (payload: BotEvents[K]) => void): this;
  on(event: string | symbol, listener: (...args: any[]) => void): this;
  on(event: string | symbol, listener: (...args: any[]) => void): this {
    return super.on(event, listener) as this;
  }

  once<K extends keyof BotEvents>(event: K, listener: (payload: BotEvents[K]) => void): this;
  once(event: string | symbol, listener: (...args: any[]) => void): this;
  once(event: string | symbol, listener: (...args: any[]) => void): this {
    return super.once(event, listener) as this;
  }

  off<K extends keyof BotEvents>(event: K, listener: (payload: BotEvents[K]) => void): this;
  off(event: string | symbol, listener: (...args: any[]) => void): this;
  off(event: string | symbol, listener: (...args: any[]) => void): this {
    return super.off(event, listener) as this;
  }

  emit<K extends keyof BotEvents>(event: K, payload: BotEvents[K]): boolean;
  emit(event: string | symbol, ...args: any[]): boolean;
  emit(event: string | symbol, ...args: any[]): boolean {
    return super.emit(event, ...args);
  }

  private emitSafe(event: string, ...args: unknown[]): void {
    try {
      this.emit(event, ...args);
    } catch (error) {
      this.logger.error("event listener failed", {
        event,
        error: (error as Error)?.message || String(error)
      });
    }
  }

  private safeError(err: unknown): void {
    const error = err instanceof Error ? err : new Error(String(err));
    this.counters.errors++;
    this.logger.error("bot error", { error: error.message });
    const data = { error };
    try {
      if (this.listenerCount("error") > 0) this.emitSafe("error", error);
    } catch {}
    try {
      this.emitSafe("bot:error", data);
    } catch {}
  }

  private createPlatformHandle(platform: SessionPlatform): PlatformHandle {
    return {
      add: (o: AddSessionOptions) => this.addSession(platform, o),
      start: (ref?: string) => this.start(this.resolveRef(platform, ref)),
      stop: (ref?: string) => this.stop(this.resolveRef(platform, ref)),
      destroy: (ref?: string) => this.destroy(this.resolveRef(platform, ref)),
      restart: (ref?: string) => this.restart(this.resolveRef(platform, ref)),
      get: (ref: string) => this.session.getSession(this.resolveRef(platform, ref)),
      status: (ref: string) => this.session.getStatus(this.resolveRef(platform, ref)),
      list: () => this.session.listSessions().filter((s) => s.platform === platform)
    };
  }

  /**
   * Handle for any platform, including custom ones registered with
   * `bot.registerPlatform()` / `sessions.customPlatforms`.
   */
  platform(name: SessionPlatform): PlatformHandle {
    if (name === "whatsapp") return this.whatsapp;
    if (name === "telegram") return this.telegram;
    if (name === "discord") return this.discord;
    let handle = this.customHandles.get(name);
    if (!handle) {
      handle = this.createPlatformHandle(name);
      this.customHandles.set(name, handle);
    }
    return handle;
  }

  /** Register a custom platform adapter factory (see `SessionManager#registerPlatform`). */
  registerPlatform(name: string, factory: PlatformAdapterFactory): this {
    this.session.registerPlatform(name, factory);
    return this;
  }

  private async addSession(platform: SessionPlatform, opts: AddSessionOptions): Promise<PlatformAdapter> {
    const { id, auth, ...rest } = opts || ({} as AddSessionOptions);
    const accountId = String(rest.accountId || id || "");
    const session_dir = typeof rest.session_dir === "string" && rest.session_dir ? rest.session_dir : auth;
    return this.session.add({
      ...rest,
      ...(session_dir ? { session_dir } : {}),
      accountId,
      platform
    });
  }

  private resolveRef(platform: SessionPlatform, ref?: string): string {
    if (ref) {
      if (ref.includes(":")) return ref;
      return qualifySessionId(platform, ref);
    }
    const list = this.session.listSessions().filter((s) => s.platform === platform);
    if (list.length === 1) return list[0].sessionId;
    throw new Error(`Session id required for ${platform} (have ${list.length} sessions)`);
  }

  /** Dispatch a unified interaction to the interaction router and emit it to listeners. */
  async dispatchInteraction(interaction: Interaction): Promise<MessageDispatchResult> {
    if (!interaction || this.shuttingDown) return { matched: false };
    this.activeDispatches++;
    try {
      try {
        this.emitSafe("interaction", interaction);
      } catch {}
      const result = await this.interactions.handle(interaction);
      if (result.matched) return result;
      // Telegram callbacks and WhatsApp taps emit only an interaction (no
      // command message). A button whose id names a command (e.g. "!ping")
      // runs that command; Discord already handles it through msg.command.
      if (interaction.kind === "button" && interaction.platform !== "discord") {
        const dispatched = await this.dispatchButtonCommand(interaction);
        if (dispatched && dispatched.matched) return dispatched;
      }
      return result;
    } finally {
      this.finishDispatch();
    }
  }

  private dispatchButtonCommand(interaction: Interaction): Promise<MessageDispatchResult | null> {
    const parsed = parseComponentCommandId(interaction.id);
    if (!parsed || !this.commands.registry.resolveCommand(parsed.command)) return Promise.resolve(null);
    const text = "/" + parsed.command + (parsed.args.length ? " " + parsed.args.join(" ") : "");
    const synthetic: IncomingMessage = {
      platform: interaction.platform,
      sessionId: interaction.sessionId,
      accountId: interaction.accountId,
      chat: interaction.chat,
      sender: interaction.sender,
      message: {
        id: interaction.messageId || String(interaction.id || ""),
        text,
        timestamp: Date.now()
      },
      command: { name: parsed.command, args: parsed.args, named: {} },
      reply: interaction.reply,
      send: interaction.send,
      edit: interaction.edit,
      delete: interaction.delete,
      react: async () => undefined,
      typing: async () => undefined,
      read: async () => undefined,
      forward: async () => undefined,
      ...(interaction.showModal ? { showModal: interaction.showModal } : {}),
      interaction,
      raw: interaction.raw
    };
    return this.dispatchMessage(synthetic);
  }

  /** Dispatch a normalized incoming message through the command registry. */
  async dispatch(msg: IncomingMessage): Promise<MessageDispatchResult | null> {
    if (!msg || !msg.message) return null;
    if (this.shuttingDown) return null;
    this.activeDispatches++;
    try {
      return await this.dispatchMessage(msg);
    } finally {
      this.finishDispatch();
    }
  }

  private finishDispatch(): void {
    this.activeDispatches = Math.max(0, this.activeDispatches - 1);
    if (this.activeDispatches > 0) return;
    const waiters = this.drainWaiters;
    this.drainWaiters = [];
    for (const waiter of waiters) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.resolve(true);
    }
  }

  /**
   * Wait for in-flight command dispatches to finish. Resolves `true` when all
   * drained in time, `false` when the timeout elapsed first.
   */
  async drain(timeoutMs: number = this.shutdownTimeoutMs): Promise<boolean> {
    if (this.activeDispatches === 0) return true;
    const raw = Number(timeoutMs);
    const ms = Number.isFinite(raw) ? Math.max(0, raw) : this.shutdownTimeoutMs;
    if (ms === 0) return false;
    return new Promise<boolean>((resolve) => {
      const waiter: { resolve: (drained: boolean) => void; timer: ReturnType<typeof setTimeout> | null } = {
        resolve,
        timer: null
      };
      waiter.timer = setTimeout(() => {
        this.drainWaiters = this.drainWaiters.filter((w) => w !== waiter);
        resolve(false);
      }, ms);
      this.drainWaiters.push(waiter);
    });
  }

  private async dispatchMessage(msg: IncomingMessage): Promise<MessageDispatchResult | null> {
    if (!msg || !msg.message) return null;
    this.counters.messagesReceived++;
    const chain = [...this.messageMiddleware];
    if (!chain.length) return this.executeMessage(msg);
    let outcome: MessageDispatchResult | null = null;
    let index = 0;
    let executed = false;
    const next = async (): Promise<MessageDispatchResult | null> => {
      if (index < chain.length) {
        const middleware = chain[index++];
        await middleware(msg, next);
        return outcome;
      }
      if (!executed) {
        executed = true;
        outcome = await this.executeMessage(msg);
      }
      return outcome;
    };
    try {
      await next();
    } catch (error) {
      this.safeError(error);
    }
    return outcome;
  }

  private async executeMessage(msg: IncomingMessage): Promise<MessageDispatchResult | null> {
    if (!msg || !msg.message) return null;
    const sessionOpts = this.session.peekSessionOptions(msg.sessionId);
    const prefix =
      (sessionOpts && typeof sessionOpts.prefix === "string" ? sessionOpts.prefix : undefined) ??
      this.commands.registry.getPrefix();

    if (this.logger.enabled("debug")) {
      this.logger.debug("message received", {
        platform: msg.platform,
        sessionId: msg.sessionId,
        chatId: msg.chat?.id,
        senderId: msg.sender?.id
      });
    }
    this.emitSafe("message", msg);

    let parsed = msg.command
      ? {
          command: String(msg.command.name).toLowerCase(),
          args: Array.isArray(msg.command.args) ? msg.command.args.map(String) : [],
          named: msg.command.named,
          prefix: "/",
          raw: "/" + msg.command.name
        }
      : this.commands.registry.parse(msg.message.text, prefix);
    if (!parsed) return null;

    let cmd = this.commands.registry.resolveCommand(parsed.command);
    if (!cmd && msg.command) {
      // Discord component custom_ids sometimes carry the active prefix
      // ("!ping", "/ping"). Retry with the prefix stripped.
      const normalized = parseComponentCommandId(msg.command.name);
      if (normalized) {
        const normalizedCmd = this.commands.registry.resolveCommand(normalized.command);
        if (normalizedCmd) {
          cmd = normalizedCmd;
          parsed = {
            ...parsed,
            command: normalized.command,
            args: parsed.args.length ? parsed.args : normalized.args,
            raw: "/" + normalized.command
          };
        }
      }
    }
    const adapter = this.session.getSession(msg.sessionId);
    const parsedNamed = (parsed as { named?: Record<string, unknown> }).named;
    const named =
      parsedNamed && Object.keys(parsedNamed).length > 0
        ? parsedNamed
        : buildNamedArgs(cmd?.options || undefined, parsed.args);
    let botAdmin: boolean | undefined;
    if (cmd && cmd.botAdminOnly) {
      try {
        botAdmin =
          adapter && typeof (adapter as any).isBotAdmin === "function"
            ? !!(await (adapter as any).isBotAdmin(msg.chat.id, msg.raw))
            : false;
      } catch {
        botAdmin = false;
      }
    }
    const ctx: CommandContext = {
      platform: msg.platform,
      sessionId: msg.sessionId,
      accountId: msg.accountId,
      sender: msg.sender,
      chat: msg.chat,
      message: {
        id: msg.message.id,
        text: msg.message.text,
        timestamp: msg.message.timestamp,
        raw: msg.raw
      },
      args: parsed.args,
      named,
      command: { name: parsed.command, aliases: (cmd && cmd.aliases) || [] },
      prefix: parsed.prefix,
      reply: msg.reply,
      send: msg.send,
      react: msg.react,
      delete: msg.delete,
      edit: msg.edit,
      typing: msg.typing,
      read: msg.read,
      forward: msg.forward,
      ...(msg.media ? { media: msg.media } : {}),
      ...(msg.download ? { download: msg.download } : {}),
      ...(msg.interaction ? { interaction: msg.interaction } : {}),
      ...(msg.showModal ? { showModal: msg.showModal } : {}),
      ...(botAdmin !== undefined ? { botAdmin } : {}),
      adapter,
      raw: msg.raw
    };

    const startedAt = Date.now();
    const result = await this.commands.registry.execute(ctx);
    const durationMs = Date.now() - startedAt;
    const resolved = cmd ? cmd.name : parsed.command;

    if (!result.matched) {
      this.counters.unknownCommands++;
      if (this.logger.enabled("debug")) {
        this.logger.debug("unknown command", { command: parsed.command, platform: msg.platform });
      }
      this.emitSafe("unknown", { command: parsed.command, ctx, durationMs });
      return result;
    }

    this.emitSafe("command:duration", {
      command: parsed.command,
      resolved,
      platform: msg.platform,
      sessionId: msg.sessionId,
      durationMs
    });

    if (result.error) {
      this.counters.commandErrors++;
      if (this.logger.enabled("warn")) {
        this.logger.warn("command failed", {
          command: resolved,
          platform: msg.platform,
          durationMs,
          error: result.error.message
        });
      }
      this.emitSafe("command", { command: parsed.command, resolved, ctx, result, durationMs });
      this.emitSafe("command:error", {
        command: parsed.command,
        resolved,
        ctx,
        error: result.error,
        durationMs
      });
    } else {
      this.counters.commandsExecuted++;
      if (this.logger.enabled("info")) {
        this.logger.info("command executed", {
          command: resolved,
          platform: msg.platform,
          durationMs
        });
      }
      this.emitSafe("command", { command: parsed.command, resolved, ctx, result, durationMs });
      this.emitSafe("command:executed", {
        command: parsed.command,
        resolved,
        ctx,
        result: result.result,
        durationMs
      });
    }
    return result;
  }

  // Backwards-compatible convenience methods.
  async whatsappAdd(opts: AddSessionOptions): Promise<PlatformAdapter> {
    return this.addSession("whatsapp", opts);
  }

  async telegramAdd(opts: AddSessionOptions): Promise<PlatformAdapter> {
    return this.addSession("telegram", opts);
  }

  async discordAdd(opts: AddSessionOptions): Promise<PlatformAdapter> {
    return this.addSession("discord", opts);
  }

  async start(sessionId?: string): Promise<void> {
    const started = new Set<SessionPlatform>();
    if (!sessionId) {
      const ids = this.session
        .listSessions()
        .filter(
          (s) =>
            s.status === "stopped" ||
            s.status === "failed" ||
            s.status === "logged_out" ||
            s.status === "offline"
        )
        .map((s) => s.sessionId);
      for (const id of ids) {
        await this.session.start(id);
        const parsed = parseSessionId(id);
        if (parsed) started.add(parsed.platform);
      }
    } else {
      await this.session.start(sessionId);
      const parsed = parseSessionId(sessionId);
      if (parsed) started.add(parsed.platform);
    }
    if (this.autoSyncOnStart && started.size) {
      try {
        await this.syncCommands({ platforms: [...started] });
      } catch (e) {
        this.safeError(e);
      }
    }
  }

  async stop(sessionId: string): Promise<boolean> {
    return this.session.stop(sessionId);
  }

  async destroy(sessionId: string): Promise<boolean> {
    return this.session.destroy(sessionId);
  }

  async restart(sessionId: string): Promise<void> {
    await this.session.restart(sessionId);
  }

  async stopAll(): Promise<void> {
    await this.session.stopAll();
  }

  async destroyAll(): Promise<void> {
    await this.session.destroyAll();
  }

  shutdown(timeoutMs: number = this.shutdownTimeoutMs): Promise<void> {
    if (this.shutdownPromise) return this.shutdownPromise;
    this.shuttingDown = true;
    this.shutdownPromise = (async () => {
      await this.closeWebhookServer();
      const drained = await this.drain(timeoutMs);
      if (!drained) {
        this.logger.warn("shutdown drain timed out", { activeDispatches: this.activeDispatches });
      }
      try {
        this.emitSafe("shutdown", { drained, activeDispatches: this.activeDispatches });
      } catch {}
      try {
        this.commands.loader.stopWatch();
      } catch {}
      try {
        this.plugins.stop();
      } catch {}
      await this.session.shutdown();
    })();
    return this.shutdownPromise;
  }

  /**
   * Start an HTTP server that receives platform webhooks and routes them to
   * the matching session adapter (`/webhooks/:platform/:accountId`, e.g.
   * `/webhooks/telegram/:accountId`, `/webhooks/discord/:accountId`, plus
   * `GET /webhooks/health` and `GET /webhooks/metrics`).
   */
  async startWebhookServer(
    opts: WebhookServerOptions = {}
  ): Promise<{ port: number; host: string; basePath: string }> {
    if (this.webhookServer) await this.webhookServer.close();
    const userOnRequest = opts.onRequest;
    const server = new WebhookServer(this, {
      ...opts,
      onRequest: (info) => {
        this.counters.webhookRequests++;
        try {
          userOnRequest?.(info);
        } catch {}
      }
    });
    this.webhookServer = server;
    let info: { port: number; host: string; basePath: string };
    try {
      info = await server.listen(opts.port, opts.host);
    } catch (e) {
      if (this.webhookServer === server) this.webhookServer = null;
      throw e;
    }
    this.logger.info("webhook server listening", info);
    this.emitSafe("webhook:listening", info);
    return info;
  }

  /** Stop the webhook HTTP server started by `startWebhookServer()`. */
  async closeWebhookServer(): Promise<void> {
    const server = this.webhookServer;
    this.webhookServer = null;
    if (server) await server.close();
  }

  /**
   * Handle one webhook request yourself (for Express/Fastify/other HTTP
   * frameworks). `req.url` must end with `/<platform>/:accountId`; for Discord
   * pass the raw body string so the signature can be verified.
   */
  async handleWebhookRequest(req: WebhookRequest, opts: WebhookServerOptions = {}): Promise<WebhookResponse> {
    this.counters.webhookRequests++;
    const server = new WebhookServer(this, opts);
    return server.handleRequest(req);
  }

  /**
   * Wire SIGINT/SIGTERM to graceful `shutdown()` (v1 Platform did this globally).
   * Returns an uninstall function.
   */
  installShutdownHandlers(signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM"]): () => void {
    const handlers: Array<{ signal: NodeJS.Signals; handler: () => void }> = [];
    for (const signal of signals) {
      const handler = () => {
        void this.shutdown().then(
          () => {
            try {
              process.exit(0);
            } catch {}
          },
          (error) => {
            this.safeError(error);
            try {
              process.exit(1);
            } catch {}
          }
        );
      };
      try {
        process.on(signal, handler);
        handlers.push({ signal, handler });
      } catch {}
    }
    return () => {
      for (const { signal, handler } of handlers) {
        try {
          process.off(signal, handler);
        } catch {}
      }
    };
  }

  /**
   * Modern replacement for the v1 runtime RAM watchdog: polls RSS and calls
   * `onLimit(rssMb)` (and emits `memory:limit`) whenever it reaches `limitMb`.
   * The timer is unref'd; returns a stop function.
   */
  watchMemory(opts: {
    limitMb: number;
    intervalMs?: number;
    onLimit?: (rssMb: number, limitMb: number) => void;
  }): () => void {
    if (!opts || typeof opts !== "object") throw new TypeError("watchMemory requires an options object");
    const limitMb = Number(opts.limitMb) || 0;
    const intervalMs = Math.max(10, Number(opts.intervalMs) || 60000);
    const timer = setInterval(() => {
      if (limitMb <= 0) return;
      const rssMb = process.memoryUsage().rss / (1024 * 1024);
      if (rssMb >= limitMb) {
        try {
          this.emitSafe("memory:limit", { rssMb, limitMb });
        } catch {}
        try {
          opts.onLimit?.(rssMb, limitMb);
        } catch {}
      }
    }, intervalMs);
    if (typeof (timer as any).unref === "function") (timer as any).unref();
    return () => clearInterval(timer);
  }

  /** Create a cross-platform broadcast engine bound to this bot. */
  createBroadcast(opts: BroadcastOptions = {}): BroadcastEngine {
    return new BroadcastEngine(this, { logger: this.logger, ...opts });
  }

  /**
   * Push the command registry to platform command menus: Telegram
   * `setMyCommands` and Discord application slash commands.
   */
  async syncCommands(opts: SyncCommandsOptions = {}): Promise<SyncResult[]> {
    const platforms = opts.platforms && opts.platforms.length ? opts.platforms : this.session.listPlatforms();
    const all = this.commands.registry.listCommands();
    const results: SyncResult[] = [];
    for (const session of this.session.listSessions()) {
      if (!platforms.includes(session.platform)) continue;
      const adapter = this.session.getSession(session.sessionId) as
        | (PlatformAdapter & {
            syncCommands?: (
              commands: unknown[],
              o?: unknown
            ) => Promise<{ count?: number; warning?: string }>;
          })
        | null;
      if (!adapter || typeof adapter.syncCommands !== "function") {
        results.push({
          sessionId: session.sessionId,
          platform: session.platform,
          ok: false,
          error: "syncCommands is not supported on this adapter"
        });
        continue;
      }
      const commands = toSyncCommands(all, session.platform, opts);
      try {
        const out = await adapter.syncCommands(commands, opts);
        const count = out && typeof out.count === "number" ? out.count : commands.length;
        this.logger.info("commands synced", { sessionId: session.sessionId, count });
        const warning = out && typeof out.warning === "string" ? out.warning : undefined;
        if (warning) this.logger.warn("command sync warning", { sessionId: session.sessionId, warning });
        results.push({
          sessionId: session.sessionId,
          platform: session.platform,
          ok: true,
          count,
          ...(warning ? { warning } : {})
        });
      } catch (e: any) {
        const error = String(e?.message || e);
        this.logger.warn("command sync failed", { sessionId: session.sessionId, error });
        results.push({ sessionId: session.sessionId, platform: session.platform, ok: false, error });
      }
    }
    return results;
  }

  /** Snapshot of runtime counters. */
  metrics(): Omit<BotMetrics, "startedAt"> & { uptimeMs: number } {
    return {
      messagesReceived: this.counters.messagesReceived,
      commandsExecuted: this.counters.commandsExecuted,
      commandErrors: this.counters.commandErrors,
      unknownCommands: this.counters.unknownCommands,
      webhookRequests: this.counters.webhookRequests,
      errors: this.counters.errors,
      uptimeMs: Date.now() - this.startedAt
    };
  }

  /** Health/status snapshot for monitoring endpoints (`GET /webhooks/health`). */
  health(): BotHealth {
    const sessions = this.session.listSessions();
    const byStatus: Record<string, number> = {};
    let online = 0;
    for (const s of sessions) {
      byStatus[s.status] = (byStatus[s.status] || 0) + 1;
      if (s.status === "online") online++;
    }
    let commands = 0;
    try {
      commands = this.commands.registry.listCommands().length;
    } catch {}
    let categories = 0;
    try {
      categories = this.commands.registry.listCategories().length;
    } catch {}
    const mem = process.memoryUsage();
    const anyFailed = sessions.some((s) => s.status === "failed");
    const status = sessions.length === 0 ? "idle" : anyFailed && online === 0 ? "degraded" : "running";
    return {
      ok: status !== "degraded",
      status,
      version: SDK_VERSION,
      startedAt: this.startedAt,
      uptimeMs: Date.now() - this.startedAt,
      sessions: { total: sessions.length, online, byStatus, list: sessions },
      commands: { total: commands, categories },
      webhook: { listening: !!this.webhookServer?.listening },
      lease: this.session.leaseInfo(),
      memory: { rss: mem.rss, heapUsed: mem.heapUsed, heapTotal: mem.heapTotal },
      metrics: {
        messagesReceived: this.counters.messagesReceived,
        commandsExecuted: this.counters.commandsExecuted,
        commandErrors: this.counters.commandErrors,
        unknownCommands: this.counters.unknownCommands,
        webhookRequests: this.counters.webhookRequests,
        errors: this.counters.errors
      }
    };
  }

  getStatus(sessionId: string): SessionStatus | null {
    return this.session.getStatus(sessionId);
  }

  getSession(sessionId: string): PlatformAdapter | null {
    return this.session.getSession(sessionId);
  }

  listSessions(): SessionInfo[] {
    return this.session.listSessions();
  }

  async recover(): Promise<{ recovered: string[]; failed: { sessionId: string; error: string }[] }> {
    return this.session.recover();
  }
}

/** @deprecated Use HashanBot. Kept as an alias for backward compatibility. */
export { HashanBot as AkanoBot };

export function createBot(opts: BotOptions = {}): HashanBot {
  return new HashanBot(opts);
}
