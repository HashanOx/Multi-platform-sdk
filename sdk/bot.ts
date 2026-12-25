import { EventEmitter } from "node:events";
import { SessionManager } from "./session-manager.js";
import { CommandRegistry } from "./commands/registry.js";
import { CommandLoader } from "./commands/loader.js";
import { qualifySessionId } from "./session-types.js";
import type {
  SessionPlatform,
  SessionStatus,
  SessionInfo,
  SessionOptions,
  SessionManagerOptions,
  PlatformAdapter
} from "./session-types.js";
import type { CommandContext, CommandRegistryOptions } from "./commands/types.js";
import type { HelpOptions } from "./commands/registry.js";
import type { IncomingMessage } from "./message.js";

export interface BotOptions {
  /** `dir` (or `directory`) is where per-session auth data is stored. */
  sessions?: SessionManagerOptions & { directory?: string };
  commands?: CommandRegistryOptions & { dir?: string; watch?: boolean };
  /** Default command prefix (can also be set as `commands.prefix`). */
  prefix?: string;
  owners?: string[];
  admins?: string[];
  premium?: string[];
  onEvent?: (sessionId: string, event: string, data: unknown) => void;
}

export type AddSessionOptions = SessionOptions & {
  /** Alias for `accountId` (documented shorthand). */
  id?: string;
  /** Alias for `session_dir`. */
  auth?: string;
};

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
  register: (cmd: any, category: string) => void;
  registerCategory: (cat: any) => void;
  unregister: (name: string) => boolean;
  get: (name: string) => any;
  list: () => any[];
  use: (mw: any) => void;
  parse: (text: unknown, prefix?: string) => ReturnType<CommandRegistry["parse"]>;
  help: (opts?: HelpOptions) => string;
  setPrefix: (prefix: string) => void;
  getPrefix: () => string;
}

export class AkanoBot extends EventEmitter {
  readonly session: SessionManager;
  readonly commands: BotCommands;
  readonly whatsapp: PlatformHandle;
  readonly telegram: PlatformHandle;
  readonly discord: PlatformHandle;
  private shuttingDown = false;

  constructor(opts: BotOptions = {}) {
    super();
    const sessionsDir = opts.sessions?.dir || opts.sessions?.directory || "./sessions";
    this.session = new SessionManager({
      dir: sessionsDir,
      onEvent: opts.onEvent
    });

    const prefix = opts.commands?.prefix ?? opts.prefix ?? ".";
    const registry = new CommandRegistry({
      prefix,
      owners: opts.owners ?? opts.commands?.owners,
      admins: opts.admins ?? opts.commands?.admins,
      premium: opts.premium ?? opts.commands?.premium
    });
    const loader = new CommandLoader({
      dir: opts.commands?.dir,
      registry,
      watch: opts.commands?.watch,
      onLoad: (cat, count) => this.emit("commands:loaded", { category: cat, count }),
      onError: (file, err) => this.emit("commands:error", { file, error: String(err.message) })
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
      getPrefix: () => registry.getPrefix()
    };

    const makeHandle = (platform: SessionPlatform): PlatformHandle => ({
      add: (o: AddSessionOptions) => this.addSession(platform, o),
      start: (ref?: string) => this.start(this.resolveRef(platform, ref)),
      stop: (ref?: string) => this.stop(this.resolveRef(platform, ref)),
      destroy: (ref?: string) => this.destroy(this.resolveRef(platform, ref)),
      restart: (ref?: string) => this.restart(this.resolveRef(platform, ref)),
      get: (ref: string) => this.session.getSession(this.resolveRef(platform, ref)),
      status: (ref: string) => this.session.getStatus(this.resolveRef(platform, ref)),
      list: () => this.session.listSessions().filter((s) => s.platform === platform)
    });
    this.whatsapp = makeHandle("whatsapp");
    this.telegram = makeHandle("telegram");
    this.discord = makeHandle("discord");

    for (const evt of [
      "status", "error", "ready", "connect", "reconnecting", "disconnected",
      "failed", "destroyed", "stopped", "started", "message_update"
    ]) {
      this.session.on(evt, (data: any) => {
        this.emit("session:" + evt, data);
      });
    }

    // Incoming messages from any platform flow into the command registry.
    this.session.on("message", (msg: IncomingMessage) => {
      this.dispatch(msg).catch((err) => this.safeError(err));
    });
  }

  private safeError(err: unknown): void {
    const data = { error: err instanceof Error ? err : new Error(String(err)) };
    if (this.listenerCount("error") > 0) this.emit("error", data.error);
    this.emit("bot:error", data);
  }

  private async addSession(platform: SessionPlatform, opts: AddSessionOptions): Promise<PlatformAdapter> {
    const { id, auth, ...rest } = opts || ({} as AddSessionOptions);
    const accountId = String(rest.accountId || id || "");
    const session_dir = rest.session_dir || auth;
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

  /** Dispatch a normalized incoming message through the command registry. */
  async dispatch(msg: IncomingMessage): Promise<{ matched: boolean; result?: unknown; error?: Error } | null> {
    if (!msg || !msg.message) return null;
    const sessionOpts = this.session.getSessionOptions(msg.sessionId);
    const prefix = (sessionOpts && typeof sessionOpts.prefix === "string" ? sessionOpts.prefix : undefined) ?? this.commands.registry.getPrefix();

    this.emit("message", msg);

    const parsed = this.commands.registry.parse(msg.message.text, prefix);
    if (!parsed) return null;

    const cmd = this.commands.registry.resolveCommand(parsed.command);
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
      command: { name: parsed.command, aliases: (cmd && cmd.aliases) || [] },
      prefix: parsed.prefix,
      reply: msg.reply,
      send: msg.send,
      react: msg.react,
      delete: msg.delete,
      raw: msg.raw
    };

    const result = await this.commands.registry.execute(ctx);
    if (!result.matched) {
      this.emit("unknown", { command: parsed.command, ctx });
    } else if (result.error) {
      this.emit("command", { command: parsed.command, resolved: cmd ? cmd.name : parsed.command, ctx, result });
      this.emit("command:error", { command: parsed.command, resolved: cmd ? cmd.name : parsed.command, ctx, error: result.error });
    } else {
      this.emit("command", { command: parsed.command, resolved: cmd ? cmd.name : parsed.command, ctx, result });
      this.emit("command:executed", { command: parsed.command, resolved: cmd ? cmd.name : parsed.command, ctx, result: result.result });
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
    if (!sessionId) {
      const ids = this.session.listSessions()
        .filter((s) => s.status === "stopped" || s.status === "failed" || s.status === "logged_out" || s.status === "offline")
        .map((s) => s.sessionId);
      for (const id of ids) await this.session.start(id);
      return;
    }
    await this.session.start(sessionId);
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

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    await this.session.shutdown();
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

export function createBot(opts: BotOptions = {}): AkanoBot {
  return new AkanoBot(opts);
}
