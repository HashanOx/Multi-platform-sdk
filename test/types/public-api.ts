// Compile-only public API type tests. Run via test/types.test.mjs.
import {
  createBot,
  SessionManager,
  createSessionManager,
  qualifySessionId,
  parseSessionId,
  validateAccountId,
  validatePlatformName,
  isBuiltinPlatform,
  isValidTransition,
  type BotEvents,
  type BotHealth,
  type BuiltinSessionPlatform,
  type CommandContext,
  type CommandDefinition,
  type CommandPlatform,
  type IncomingMessage,
  type MessageDispatchResult,
  type MessageMiddleware,
  type PlatformAdapter,
  type PlatformAdapterFactory,
  type ReconnectPolicy,
  type SessionInfo,
  type SessionLeaseEvent,
  type SessionLeaseInfo,
  type SessionLockOptions,
  type SessionManagerOptions,
  type SessionOptions,
  type SessionPlatform,
  type SessionStatus,
  type ShutdownInfo
} from "../../dist/cjs/index.js";

class DemoAdapter implements PlatformAdapter {
  readonly platform: SessionPlatform;
  readonly sessionId: string;
  readonly accountId: string;
  readonly status: SessionStatus = "stopped";
  private listeners = new Map<string, Array<(data: unknown) => void>>();

  constructor(platform: SessionPlatform, sessionId: string, accountId: string, _opts: SessionOptions) {
    this.platform = platform;
    this.sessionId = sessionId;
    this.accountId = accountId;
  }

  async initialize(): Promise<void> {}
  async connect(): Promise<void> {}
  async disconnect(): Promise<void> {}
  async destroy(): Promise<void> {}
  async sendMessage(chatId: string, content: unknown): Promise<unknown> {
    return { chatId, content };
  }
  getCapabilities(): string[] {
    return ["sendMessage"];
  }
  on(event: string, listener: (data: unknown) => void): void {
    const list = this.listeners.get(event) || [];
    list.push(listener);
    this.listeners.set(event, list);
  }
  off(event: string, listener: (data: unknown) => void): void {
    const list = this.listeners.get(event) || [];
    this.listeners.set(
      event,
      list.filter((fn) => fn !== listener)
    );
  }
}

const demoFactory: PlatformAdapterFactory = (platform, sessionId, accountId, opts) =>
  new DemoAdapter(platform, sessionId, accountId, opts);

const lock: SessionLockOptions = {
  enabled: true,
  renewMs: 30_000,
  ttlMs: 90_000,
  retryMs: 5_000,
  startupRetryMs: 30_000,
  renewTimeoutMs: 3_000,
  guardMs: 45_000,
  pollMs: 60_000,
  gracefulShutdownMs: 30_000,
  hardCloseMs: 5_000,
  resumeSkewMs: 1_000,
  store: "auto",
  mongo: {
    uri: "mongodb://localhost:27017",
    dbName: "sdk",
    collection: "sdk_process_leases",
    key: "default"
  },
  stealStale: true,
  staleMs: 30_000
};
const reconnect: ReconnectPolicy = {
  enabled: true,
  maxAttempts: 5,
  baseDelayMs: 500,
  maxDelayMs: 10_000,
  jitter: 0.2
};
const sessionOptions: SessionManagerOptions = {
  dir: "./sessions",
  customPlatforms: { slack: demoFactory },
  lock,
  reconnect
};

export async function typecheckPublicApi(): Promise<void> {
  const messageMiddleware: MessageMiddleware = async (msg, next) => {
    const platform: SessionPlatform = msg.platform;
    void platform;
    return next();
  };
  const bot = createBot({
    sessions: { ...sessionOptions, directory: "./sessions" },
    commands: { dir: "./commands", prefix: "!" },
    prefix: "!",
    middleware: [messageMiddleware],
    shutdownTimeoutMs: 3000,
    syncCommandsOnStart: true
  });
  bot.use(async (msg, next) => {
    const text: string = msg.message.text;
    void text;
    return next();
  });

  // Custom platform handles and registration.
  bot.registerPlatform("matrix", demoFactory);
  const slack: PlatformAdapter = await bot.platform("slack").add({ id: "team1" });
  const slackInfo: SessionInfo | undefined = bot.platform("slack").list()[0];
  const status: SessionStatus | null = bot.platform("slack").status("team1");
  const session: PlatformAdapter | null = bot.getSession("slack:team1");
  const slackPlatform: SessionPlatform = "slack";
  const builtin: BuiltinSessionPlatform = "discord";

  // Session manager API.
  const manager = createSessionManager(sessionOptions);
  manager.registerPlatform("zulip", demoFactory);
  const managerLease: SessionLeaseInfo = manager.leaseInfo();
  const managerLeaseHeld: boolean = managerLease.held;
  const platformNames: SessionPlatform[] = manager.listPlatforms();
  const manager2 = new SessionManager({ customPlatforms: { slack: demoFactory } });

  // IDs / validation helpers.
  const sessionId: string = qualifySessionId(slackPlatform, "team1");
  const parsed = parseSessionId(sessionId);
  const parsedPlatform: SessionPlatform | undefined = parsed?.platform;
  const validId: boolean = validateAccountId("team1");
  const validPlatform: boolean = validatePlatformName("slack");
  const builtinCheck: boolean = isBuiltinPlatform("telegram");
  const transition: boolean = isValidTransition("offline", "reconnecting");

  // Command platform filters accept built-in and custom names.
  const cmdPlatform: CommandPlatform = "slack";
  const command: CommandDefinition = {
    name: "hello",
    description: "Says hello",
    platform: ["all", "slack"],
    execute: async (ctx: CommandContext) => {
      const platform: SessionPlatform = ctx.platform;
      const adapter: PlatformAdapter | null | undefined = ctx.adapter;
      return ctx.reply(`${String(platform)} ${adapter ? "adapter" : "none"}`);
    }
  };
  bot.commands.register(command, "general");
  bot.commands.registerCategory({
    category: "tools",
    description: "Tool commands",
    commands: [{ name: "tool", execute: async () => "tool" }]
  });
  const commandList: CommandDefinition[] = bot.commands.list();
  const fetchedCommand: CommandDefinition | null = bot.commands.get("hello");
  const hasCommand: boolean = bot.commands.unregister("hello");

  // Typed events including reconnect/shutdown.
  bot.on("message", (msg: IncomingMessage) => {
    const p: SessionPlatform = msg.platform;
    return p;
  });
  bot.on("session:reconnect", (event) => {
    const state: "scheduled" | "attempt" | "recovered" | "exhausted" = event.state;
    const attempt: number | undefined = event.attempt;
    return [state, attempt];
  });
  bot.on("shutdown", (event) => {
    const drained: boolean = event.drained;
    const active: number = event.activeDispatches;
    return [drained, active];
  });
  bot.on("session:lease", (event) => {
    const state: string = event.state;
    const at: number = event.at;
    const epoch: number | undefined = event.epoch;
    return [state, at, epoch];
  });
  bot.on("memory:limit", (event) => {
    const rssMb: number = event.rssMb;
    const limitMb: number = event.limitMb;
    return [rssMb, limitMb];
  });
  const dispatchMessage: (msg: IncomingMessage) => Promise<MessageDispatchResult | null> = (msg) =>
    bot.dispatch(msg);
  const leaseEvent: SessionLeaseEvent = { state: "acquired", epoch: 1, at: Date.now() };

  // Lifecycle: drain + shutdown with timeout.
  const drained: boolean = await bot.drain(1000);
  await bot.shutdown(2500);

  const health: BotHealth = bot.health();
  const lease: SessionLeaseInfo = health.lease;
  const leaseHeld: boolean = lease.held;
  const events: BotEvents["shutdown"] = { drained, activeDispatches: 0 };
  const shutdownInfo: ShutdownInfo = events;
  void [
    managerLease,
    managerLeaseHeld,
    commandList,
    fetchedCommand,
    hasCommand,
    dispatchMessage,
    leaseEvent,
    lease,
    leaseHeld,
    slack,
    slackInfo,
    status,
    session,
    builtin,
    manager2,
    platformNames,
    parsedPlatform,
    validId,
    validPlatform,
    builtinCheck,
    transition,
    cmdPlatform,
    health,
    shutdownInfo
  ];
}

// Type-level negative checks.
export function typeErrors(): void {
  // @ts-expect-error invalid session status
  const badStatus: SessionStatus = "not-a-status";
  // @ts-expect-error accountId is required on SessionOptions
  const missingAccount: SessionOptions = { platform: "telegram" };
  // @ts-expect-error lock must be boolean or options object
  const badLock: SessionManagerOptions = { lock: "yes" };
  // @ts-expect-error reconnect maxAttempts must be a number
  const badReconnect: ReconnectPolicy = { maxAttempts: "five" };
  // @ts-expect-error BotCommands.register requires a CommandDefinition with execute
  createBot().commands.register({ name: "missing" }, "general");
  // @ts-expect-error middleware option must be an array
  createBot({ middleware: messageMiddleware });
  const badMiddleware: MessageMiddleware = async (_msg, next) => {
    // @ts-expect-error message middleware next() returns a dispatch result, not a number
    const n: number = await next();
    return n;
  };
  void [badStatus, missingAccount, badLock, badReconnect, badMiddleware];

  void demoFactory;
  void customPlatformCheck;
}

export const customPlatformCheck: { name: string; create: PlatformAdapterFactory } = {
  name: "slack",
  create: demoFactory
};
