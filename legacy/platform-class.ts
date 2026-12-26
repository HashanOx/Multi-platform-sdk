import fs from "node:fs";
import path from "node:path";
import { Connection } from "../lib/connection.js";
import { freshRequire, need } from "../sdk/loader.js";
import * as proxy from "../sdk/common/proxy.js";

export interface PlatformPlugin {
  run?: (...args: any[]) => unknown;
  names?: string[];
  command?: string | string[];
  name?: string;
  description?: string;
  [key: string]: unknown;
}

export interface BotPlugin {
  whatsapp?: PlatformPlugin;
  telegram?: PlatformPlugin;
  discord?: PlatformPlugin;
  wa?: PlatformPlugin;
  tg?: PlatformPlugin;
  dc?: PlatformPlugin;
  run?: (...args: any[]) => unknown;
  description?: string;
  [key: string]: unknown;
}

const PLUGIN_EXTENSIONS = new Set([".js", ".cjs"]);
const MAX_PLUGIN_FILE_SIZE = 2 * 1024 * 1024;

function isPluginFileName(name: string): boolean {
  if (!name || name.startsWith(".") || name.startsWith("#") || name.endsWith("~") || name.endsWith(".swp")) {
    return false;
  }
  return PLUGIN_EXTENSIONS.has(path.extname(name).toLowerCase());
}

function isValidBotPlugin(pl: unknown): pl is BotPlugin {
  if (!pl || typeof pl !== "object" || Array.isArray(pl)) return false;
  const plugin = pl as BotPlugin;
  const handlers = [plugin.whatsapp, plugin.wa, plugin.telegram, plugin.tg, plugin.discord, plugin.dc].filter(
    (handler): handler is PlatformPlugin => !!handler && typeof handler === "object"
  );
  const hasRun =
    typeof plugin.run === "function" || handlers.some((handler) => typeof handler.run === "function");
  if (!hasRun) return false;
  return (
    namesOf(plugin as PlatformPlugin).length > 0 || handlers.some((handler) => namesOf(handler).length > 0)
  );
}

export function loadPlugins(dir: string): BotPlugin[] {
  const out: BotPlugin[] = [];
  const root = path.resolve(dir);
  let files: string[];
  try {
    files = fs
      .readdirSync(root)
      .filter((f) => isPluginFileName(f))
      .sort();
  } catch {
    return out;
  }
  for (const f of files) {
    try {
      const full = path.resolve(root, f);
      const rel = path.relative(root, full);
      if (rel.startsWith("..") || path.isAbsolute(rel)) continue;
      const lstat = fs.lstatSync(full);
      if (lstat.isSymbolicLink()) {
        const realRoot = fs.realpathSync(root);
        const realFile = fs.realpathSync(full);
        const realRel = path.relative(realRoot, realFile);
        if (realRel.startsWith("..") || path.isAbsolute(realRel)) continue;
      }
      const stat = fs.statSync(full);
      if (!stat.isFile() || stat.size > MAX_PLUGIN_FILE_SIZE) continue;
      const loaded = freshRequire(full) as any;
      let pl = loaded;
      if (pl && typeof pl === "object" && !Array.isArray(pl) && "default" in pl) {
        const others = Object.keys(pl).filter((key) => key !== "default" && key !== "__esModule");
        if (!others.length) pl = pl.default;
      }
      if (isValidBotPlugin(pl)) out.push(pl);
    } catch {}
  }
  return out;
}

export function namesOf(pl: PlatformPlugin): string[] {
  if (Array.isArray(pl.names) && pl.names.length) return pl.names;
  if (Array.isArray(pl.command) && pl.command.length) return pl.command;
  if (typeof pl.name === "string" && pl.name) return [pl.name];
  if (typeof pl.command === "string" && pl.command) return [pl.command];
  return [];
}

export interface PairingOptions {
  state?: boolean;
  number?: string;
  code?: string;
}

export interface PlatformOptions {
  platform?: string;
  plugins_dir?: string;
  session_dir?: string;
  online?: boolean;
  presence?: boolean | Record<string, unknown>;
  pairing?: PairingOptions;
  token?: string;
  telegram_token?: string;
  discord_token?: string;
  discord_guild_id?: string | string[];
  [key: string]: unknown;
}

export interface ResolvedPlatformOptions {
  platform: string;
  plugins_dir: string;
  session_dir: string;
  online: boolean;
  presence: boolean | Record<string, unknown>;
  pairing: PairingOptions;
  token: string;
  telegram_token: string;
  discord_token: string;
  discord_guild_id?: string | string[];
}

function guildIds(v: unknown): string[] {
  if (!v) return [];
  const list = Array.isArray(v) ? v : String(v).split(/[,\s]+/);
  return list.map((g) => String(g).trim()).filter(Boolean);
}

let globalShutdownArmed = false;

function armGlobalShutdown(): void {
  if (globalShutdownArmed) return;
  globalShutdownArmed = true;
  const stop = () => {
    for (const b of globalShutdownBots) {
      try {
        if (!b) continue;
        if (typeof b.stop === "function") b.stop();
        else if (typeof b.close === "function") b.close();
        else if (typeof b.destroy === "function") b.destroy();
      } catch {}
    }
  };
  try {
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch {}
}

const globalShutdownBots: any[] = [];

export interface PlatformStartResult {
  whatsapp?: unknown;
  telegram?: unknown;
  discord?: unknown;
  wa?: unknown;
  tg?: unknown;
  dc?: unknown;
}

export class Platform {
  opts: ResolvedPlatformOptions;
  extra: Record<string, any>;
  events: Record<string, ((data: any) => void)[]>;
  client: any = null;
  plugins: BotPlugin[] = [];
  private shutdownBots: any[] = [];

  constructor(opts: PlatformOptions = {}, extra: Record<string, any> = {}) {
    this.opts = Object.assign(
      {
        platform: "all",
        plugins_dir: "./bot/plugins",
        session_dir: "./session-legacy",
        online: false,
        presence: false,
        pairing: { state: false, number: "" },
        token: "",
        telegram_token: "",
        discord_token: ""
      },
      opts
    ) as Platform["opts"];
    if (this.opts.token) {
      if (!this.opts.telegram_token) this.opts.telegram_token = this.opts.token;
      if (!this.opts.discord_token) this.opts.discord_token = this.opts.token;
    }
    const optExtra = (opts as Record<string, unknown>).extra;
    this.extra = Object.assign({}, optExtra && typeof optExtra === "object" ? optExtra : {}, extra || {});
    this.events = {};
  }

  private translatedEvents(): string[] {
    const platform = String(this.opts.platform || "all").toLowerCase();
    if (platform === "telegram" || platform === "tg") return ["ready", "error", "message"];
    if (platform === "discord" || platform === "dc") return ["ready", "error", "message"];
    if (platform === "whatsapp" || platform === "wa")
      return ["prepare", "ready", "connect", "error", "call", "reconnecting"];
    return ["prepare", "ready", "connect", "error", "call", "reconnecting", "message"];
  }

  private attachStoredToClient(): void {
    if (!this.client || typeof this.client.on !== "function") return;
    const translated = new Set(this.translatedEvents());
    for (const evt of Object.keys(this.events)) {
      if (translated.has(evt)) continue; // Platform.emit already dispatches these
      for (const fn of this.events[evt]) {
        try {
          this.client.on(evt, fn);
        } catch {}
      }
    }
  }

  on(evt: string, fn: (data: any) => void): this {
    if (!this.events[evt]) this.events[evt] = [];
    this.events[evt].push(fn);
    if (this.client && typeof this.client.on === "function" && !new Set(this.translatedEvents()).has(evt)) {
      try {
        this.client.on(evt, fn);
      } catch {}
    }
    return this;
  }

  off(evt: string, fn: (data: any) => void): this {
    if (this.events[evt]) {
      this.events[evt] = this.events[evt].filter((f) => f !== fn);
      if (this.events[evt].length === 0) delete this.events[evt];
    }
    if (this.client && typeof this.client.off === "function") {
      try {
        this.client.off(evt, fn);
      } catch {}
    }
    return this;
  }

  emit(evt: string, data: unknown): void {
    for (const fn of this.events[evt] || []) {
      try {
        fn(data);
      } catch {}
    }
  }

  private registerShutdown(bot: any): void {
    if (bot) this.shutdownBots.push(bot);
    armGlobalShutdown();
    globalShutdownBots.push(bot);
  }

  async stop(): Promise<void> {
    const targets = new Set<any>([...this.shutdownBots, this.client]);
    for (const b of targets) {
      if (!b) continue;
      for (const method of ["stop", "close", "destroy"]) {
        if (typeof b[method] !== "function") continue;
        try {
          const res = b[method]();
          if (res && typeof res.then === "function") await res.catch(() => {});
        } catch {}
        break;
      }
    }
    this.client = null;
    this.events = {};
    this.shutdownBots = [];
    this.plugins = [];
  }

  loadPlugins(): BotPlugin[] {
    const dir = path.isAbsolute(this.opts.plugins_dir)
      ? this.opts.plugins_dir
      : path.join(process.cwd(), this.opts.plugins_dir);
    this.plugins = loadPlugins(dir);
    return this.plugins;
  }

  async start(): Promise<unknown> {
    const raw = String(this.opts.platform || "all").toLowerCase();
    const platform = raw === "tg" ? "telegram" : raw === "dc" ? "discord" : raw === "wa" ? "whatsapp" : raw;
    this.loadPlugins();
    if (platform === "telegram") return this.startTelegram();
    if (platform === "discord") return this.startDiscord();
    if (platform === "whatsapp") return this.startWhatsapp();
    const out: PlatformStartResult = {
      whatsapp: null,
      telegram: null,
      discord: null,
      wa: null,
      tg: null,
      dc: null
    };
    const tasks: Promise<void>[] = [];
    tasks.push(
      this.startWhatsapp()
        .then((inst) => {
          out.whatsapp = inst;
          out.wa = inst;
        })
        .catch((e: any) => {
          this.emit("error", { message: "[whatsapp] " + String((e && e.message) || e).slice(0, 80) });
        })
    );
    if (this.opts.telegram_token) {
      tasks.push(
        this.startTelegram()
          .then((inst) => {
            out.telegram = inst;
            out.tg = inst;
          })
          .catch((e) => this.emit("error", e))
      );
    } else {
      this.emit("ready", { message: "[telegram] skipped (no telegram_token)" });
    }
    if (this.opts.discord_token) {
      tasks.push(
        this.startDiscord()
          .then((inst) => {
            out.discord = inst;
            out.dc = inst;
          })
          .catch((e) => this.emit("error", e))
      );
    } else {
      this.emit("ready", { message: "[discord] skipped (no discord_token)" });
    }
    await Promise.all(tasks);
    return out;
  }

  async startWhatsapp(): Promise<unknown> {
    const inst = new Connection(
      Object.assign(
        {
          plugins_dir: this.opts.plugins_dir,
          session_dir: this.opts.session_dir,
          online: this.opts.online,
          presence: this.opts.presence,
          pairing: this.opts.pairing
        },
        this.extra
      )
    );
    this.client = inst;
    inst.on("prepare", (x: unknown) => this.emit("ready", x));
    inst.on("connect", (x: unknown) => {
      this.emit("connect", x);
      if (x && (x as any).display === "connect") this.emit("ready", x);
    });
    inst.on("reconnecting", (x: unknown) => this.emit("reconnecting", x));
    inst.on("error", (x: unknown) => this.emit("error", x));
    inst.on("call", (x: unknown) => this.emit("call", x));
    this.attachStoredToClient();
    this.registerShutdown(inst);
    inst.connect().catch((e: any) => {
      this.emit("error", { message: "[whatsapp] " + String((e && e.message) || e).slice(0, 120) });
    });
    return inst;
  }

  async rejectCall(callId: string, callFrom: string): Promise<unknown> {
    const client = this.client as {
      rejectCall?: (id: string, from: string) => Promise<unknown>;
      sock?: { rejectCall?: (id: string, from: string) => Promise<unknown> } | null;
    } | null;
    if (client && typeof client.rejectCall === "function") return client.rejectCall(callId, callFrom);
    if (client && client.sock && typeof client.sock.rejectCall === "function")
      return client.sock.rejectCall(callId, callFrom);
    if (client && !client.sock) throw new Error("WhatsApp socket is not connected yet.");
    throw new Error("No WhatsApp client started.");
  }

  watchCalls(fn: (call: any) => void): void {
    this.on("call", (calls: unknown) => {
      for (const c of (calls as any[]) || []) {
        if (c.status === "offer") fn(c);
      }
    });
  }

  watchPoll(fn: (key: any, tally: unknown, updates: unknown[]) => void): void {
    const client = this.client as {
      watchPoll?: (fn: (key: any, tally: unknown, updates: unknown[]) => void) => void;
      sock?: unknown;
    } | null;
    if (client && typeof client.watchPoll === "function") {
      if (!client.sock) throw new Error("WhatsApp socket is not connected yet.");
      return client.watchPoll(fn);
    }
    throw new Error("No WhatsApp client started.");
  }

  getCachedMessage(key: any): unknown {
    const client = this.client as { getCachedMessage?: (key: any) => unknown } | null;
    if (client && typeof client.getCachedMessage === "function") return client.getCachedMessage(key);
    return undefined;
  }

  async startTelegram(): Promise<unknown> {
    const token = this.opts.telegram_token;
    if (!token) throw new Error("set telegram_token in config");
    const { Bot } = need("grammy");
    const botOpts: Record<string, any> = Object.assign({}, this.extra.botOptions || {});
    const proxyAgent = proxy.getProxyAgent("https://api.telegram.org", this.opts as any);
    if (proxyAgent) {
      const client = Object.assign({}, botOpts.client);
      client.baseFetchConfig = Object.assign({}, client.baseFetchConfig, { agent: proxyAgent });
      botOpts.client = client;
    }
    const bot = new Bot(token, botOpts);
    this.client = bot;
    this.attachStoredToClient();
    try {
      const { autoRetry } = need("@grammyjs/auto-retry");
      if (autoRetry && bot.api && bot.api.config) {
        // Bounded defaults (grammY's own default is unlimited); matches the modern adapter.
        bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 60 }));
      }
    } catch {}
    try {
      const { hydrateFiles } = need("@grammyjs/files");
      if (hydrateFiles && bot.api && bot.api.config) bot.api.config.use(hydrateFiles(token));
    } catch {}
    if (this.opts.presence) {
      bot.use(async (ctx: any, next: () => Promise<void>) => {
        try {
          await ctx.replyWithChatAction("typing");
        } catch {}
        await next();
      });
    }
    const commands: { command: string; description: string }[] = [];
    for (const pl of this.plugins) {
      const handler = (pl.telegram || pl.tg) as PlatformPlugin | undefined;
      if (handler && typeof handler.run === "function") {
        for (const n of namesOf(handler)) {
          try {
            bot.command(n, (ctx: unknown) => (handler.run as (...a: any[]) => unknown)(ctx));
          } catch {}
          if (!commands.some((c) => c.command === n)) {
            commands.push({
              command: n,
              description: String(
                pl.description || (handler as { description?: unknown }).description || n
              ).slice(0, 256)
            });
          }
        }
      }
    }
    if (commands.length) {
      bot.api.setMyCommands(commands).catch(() => {});
    }
    this.registerShutdown(bot);
    bot.catch((e: unknown) => this.emit("error", e));
    bot.on("message", (ctx: unknown) => this.emit("message", ctx));
    bot.start().catch((e: unknown) => this.emit("error", e));
    this.emit("ready", { message: "telegram polling started" });
    return bot;
  }

  async startTg(): Promise<unknown> {
    return this.startTelegram();
  }

  async startDiscord(): Promise<unknown> {
    const token = this.opts.discord_token;
    if (!token) throw new Error("set discord_token in config");
    const { Client, GatewayIntentBits, REST, Routes } = need("discord.js");
    const defaultIntents = [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.GuildMessageReactions
    ];
    const client = new Client(Object.assign({ intents: defaultIntents }, this.extra.clientOptions || {}));
    this.client = client;
    client.on("error", (e: unknown) => this.emit("error", e));
    this.attachStoredToClient();
    this.registerShutdown(client);
    const routes: { name: string; description: string; options?: unknown[] }[] = [];
    for (const pl of this.plugins) {
      const handler = (pl.discord || pl.dc) as PlatformPlugin | undefined;
      if (handler && typeof handler.run === "function") {
        const n = namesOf(handler)[0];
        if (n)
          routes.push({
            name: n,
            description: String(pl.description || handler.description || n).slice(0, 100),
            options: (handler as { options?: unknown[] }).options || []
          });
      }
    }
    const byName: Record<string, PlatformPlugin> = {};
    for (const pl of this.plugins) {
      const handler = (pl.discord || pl.dc) as PlatformPlugin | undefined;
      if (handler) for (const n of namesOf(handler)) byName[n] = handler;
    }
    client.on("interactionCreate", async (interaction: any) => {
      try {
        if (interaction.isChatInputCommand() && byName[interaction.commandName]) {
          await byName[interaction.commandName].run!(interaction);
        }
      } catch {}
      this.emit("message", interaction);
    });
    client.once("clientReady", async () => {
      try {
        if (this.opts.presence || this.opts.online) {
          const data =
            typeof this.opts.presence === "object" && this.opts.presence !== null
              ? this.opts.presence
              : { status: "online" };
          client.user.setPresence(data);
        }
        const rest = new REST().setToken(token);
        const guilds = guildIds(
          this.opts.discord_guild_id ?? (this.extra as Record<string, unknown>).discordGuildId
        );
        if (guilds.length) {
          for (const gid of guilds)
            await rest.put(Routes.applicationGuildCommands(client.user.id, gid), { body: routes });
        } else {
          await rest.put(Routes.applicationCommands(client.user.id), { body: routes });
        }
        this.emit("ready", { message: "discord logged in as " + client.user.tag });
      } catch (e) {
        this.emit("error", e);
      }
    });
    await client.login(token);
    return client;
  }

  async startDc(): Promise<unknown> {
    return this.startDiscord();
  }

  async startWa(): Promise<unknown> {
    return this.startWhatsapp();
  }
}
