import { EventEmitter } from "node:events";
import { SessionManager } from "./session-manager.js";
import { CommandRegistry } from "./commands/registry.js";
import { CommandLoader } from "./commands/loader.js";
import { WhatsAppAdapter } from "./adapters/whatsapp.js";
import { TelegramAdapter } from "./adapters/telegram.js";
import { DiscordAdapter } from "./adapters/discord.js";
import type {
  SessionPlatform,
  SessionStatus,
  SessionInfo,
  SessionOptions,
  SessionManagerOptions,
  PlatformAdapter
} from "./session-types.js";
import type { CommandContext, CommandRegistryOptions } from "./commands/types.js";
import type { CommandLoaderOptions } from "./commands/loader.js";

interface BotSessions {
  whatsapp: {
    add: (opts: SessionOptions & { platform?: "whatsapp" }) => Promise<PlatformAdapter>;
    start: (sessionId: string) => Promise<void>;
    stop: (sessionId: string) => Promise<boolean>;
    destroy: (sessionId: string) => Promise<boolean>;
    get: (sessionId: string) => PlatformAdapter | null;
    status: (sessionId: string) => SessionStatus | null;
    list: () => SessionInfo[];
  };
  telegram: {
    add: (opts: SessionOptions & { platform?: "telegram" }) => Promise<PlatformAdapter>;
    start: (sessionId: string) => Promise<void>;
    stop: (sessionId: string) => Promise<boolean>;
    destroy: (sessionId: string) => Promise<boolean>;
    get: (sessionId: string) => PlatformAdapter | null;
    status: (sessionId: string) => SessionStatus | null;
    list: () => SessionInfo[];
  };
  discord: {
    add: (opts: SessionOptions & { platform?: "discord" }) => Promise<PlatformAdapter>;
    start: (sessionId: string) => Promise<void>;
    stop: (sessionId: string) => Promise<boolean>;
    destroy: (sessionId: string) => Promise<boolean>;
    get: (sessionId: string) => PlatformAdapter | null;
    status: (sessionId: string) => SessionStatus | null;
    list: () => SessionInfo[];
  };
}

interface BotCommands {
  registry: CommandRegistry;
  loader: CommandLoader;
  load: (dir?: string) => { categories: string[]; commands: number };
  register: (cmd: any, category: string) => void;
  registerCategory: (cat: any) => void;
  unregister: (name: string) => boolean;
  get: (name: string) => any;
  list: () => any[];
  use: (mw: any) => void;
}

interface BotOptions {
  sessions?: SessionManagerOptions;
  commands?: CommandRegistryOptions & { dir?: string; watch?: boolean };
  prefix?: string;
  owners?: string[];
  onEvent?: (sessionId: string, event: string, data: unknown) => void;
}

export class AkanoBot extends EventEmitter {
  readonly session: SessionManager;
  readonly commands: BotCommands;
  private shuttingDown = false;

  constructor(opts: BotOptions = {}) {
    super();
    this.session = new SessionManager({
      dir: opts.sessions?.dir,
      onEvent: opts.onEvent
    });

    const registry = new CommandRegistry({
      prefix: opts.prefix || ".",
      owners: opts.owners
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
        if (dir) loader.stopWatch();
        return loader.load();
      },
      register: (cmd: any, category: string) => registry.register(cmd, category),
      registerCategory: (cat: any) => registry.registerCategory(cat),
      unregister: (name: string) => registry.unregister(name),
      get: (name: string) => registry.get(name),
      list: () => registry.listCommands(),
      use: (mw: any) => registry.use(mw)
    };

    this.session.on("status", (data: any) => {
      this.emit("session:status", data);
    });
    this.session.on("error", (data: any) => {
      this.emit("session:error", data);
    });
    this.session.on("ready", (data: any) => {
      this.emit("session:ready", data);
    });
    this.session.on("reconnecting", (data: any) => {
      this.emit("session:reconnecting", data);
    });
    this.session.on("disconnected", (data: any) => {
      this.emit("session:disconnected", data);
    });
    this.session.on("failed", (data: any) => {
      this.emit("session:failed", data);
    });
    this.session.on("destroyed", (data: any) => {
      this.emit("session:destroyed", data);
    });
  }

  async whatsappAdd(opts: SessionOptions & { platform?: "whatsapp" }): Promise<PlatformAdapter> {
    return this.session.add({ ...opts, platform: "whatsapp" });
  }

  async telegramAdd(opts: SessionOptions & { platform?: "telegram" }): Promise<PlatformAdapter> {
    return this.session.add({ ...opts, platform: "telegram" });
  }

  async discordAdd(opts: SessionOptions & { platform?: "discord" }): Promise<PlatformAdapter> {
    return this.session.add({ ...opts, platform: "discord" });
  }

  async start(sessionId: string): Promise<void> {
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
