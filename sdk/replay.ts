import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createTestBot } from "./testing.js";
import type {
  TestBot,
  TestBotOptions,
  TestIncomingInput,
  TestInteractionInput,
  TestSendOptions
} from "./testing.js";
import type { IncomingMessage, PreParsedCommand } from "./message.js";
import type { Interaction, InteractionKind } from "./interactions.js";
import type { SessionPlatform, PlatformAdapter } from "./session-types.js";
import type { WebhookRequest, WebhookResponse } from "./webhook.js";
import { normalizeContent } from "./content.js";
import type { Clock } from "./clock.js";

export interface RecordedMessageEvent {
  kind: "message";
  at: number;
  platform: SessionPlatform;
  sessionId?: string;
  accountId?: string;
  chatId?: string;
  chatType?: "private" | "group" | "channel";
  chatName?: string;
  userId?: string;
  userName?: string;
  username?: string;
  text: string;
  messageId?: string;
  timestamp?: number;
  command?: PreParsedCommand;
  raw?: unknown;
}

export interface RecordedInteractionEvent {
  kind: "interaction";
  at: number;
  platform: SessionPlatform;
  sessionId?: string;
  accountId?: string;
  chatId?: string;
  chatType?: "private" | "group" | "channel";
  chatName?: string;
  userId?: string;
  userName?: string;
  username?: string;
  messageId?: string;
  interaction: {
    kind: InteractionKind;
    id: string;
    value?: string;
    values?: string[];
    fields?: Record<string, string>;
    messageId?: string;
  };
  raw?: unknown;
}

export type RecordedEvent = RecordedMessageEvent | RecordedInteractionEvent;

export interface Scenario {
  version: 1;
  name?: string;
  recordedAt: number;
  durationMs: number;
  events: RecordedEvent[];
}

export interface RecorderOptions {
  name?: string;
  includeRaw?: boolean;
  /** Optional virtual clock; event offsets use `clock.now()` when given. */
  clock?: Clock;
}

function safeRaw(value: unknown, include: boolean): unknown {
  if (!include || value === undefined) return undefined;
  const ancestors = new Set<object>();
  const clean = (val: any): unknown => {
    if (typeof val === "function") return undefined;
    if (typeof val === "bigint") return String(val);
    if (!val || typeof val !== "object") return val;
    if (typeof val.toJSON === "function") {
      try {
        const converted = val.toJSON();
        if (converted !== val) return clean(converted);
      } catch {
        return undefined;
      }
    }
    if (ancestors.has(val)) return "[Circular]";
    ancestors.add(val);
    try {
      if (Array.isArray(val)) return val.map((item) => clean(item));
      const out: Record<string, unknown> = {};
      for (const key of Object.keys(val)) {
        const cleaned = clean(val[key]);
        if (cleaned !== undefined) out[key] = cleaned;
      }
      return out;
    } finally {
      ancestors.delete(val);
    }
  };
  try {
    const cleaned = clean(value);
    if (cleaned === undefined) return undefined;
    return JSON.parse(JSON.stringify(cleaned));
  } catch {
    return undefined;
  }
}

function sourceEmitter(source: any): any {
  if (source && typeof source.on === "function") return source;
  if (source && source.bot && typeof source.bot.on === "function") return source.bot;
  throw new Error("Recorder source must be an EventEmitter (HashanBot, adapter or TestBot)");
}

/**
 * Record normalized incoming messages and interactions from a live bot/adapter
 * into a JSON-safe scenario that can be replayed offline with `replayScenario()`.
 */
export class ScenarioRecorder {
  private readonly emitter: any;
  private readonly options: RecorderOptions;
  private readonly startedAt: number;
  private stopped = false;
  private events: RecordedEvent[] = [];
  private readonly onMessage: (msg: IncomingMessage) => void;
  private readonly onInteraction: (interaction: Interaction) => void;

  constructor(source: any, options: RecorderOptions = {}) {
    this.emitter = sourceEmitter(source);
    this.options = options;
    this.startedAt = this.now();
    this.onMessage = (msg) => this.recordMessage(msg);
    this.onInteraction = (interaction) => this.recordInteraction(interaction);
    this.emitter.on("message", this.onMessage);
    this.emitter.on("interaction", this.onInteraction);
  }

  private now(): number {
    const value = this.options.clock?.now();
    return typeof value === "number" && Number.isFinite(value) ? value : Date.now();
  }

  private at(): number {
    return Math.max(0, this.now() - this.startedAt);
  }

  private recordMessage(msg: IncomingMessage): void {
    if (this.stopped || !msg) return;
    // Telegram/WhatsApp component interactions synthesize a command message
    // internally; recording it alongside the interaction would run the command
    // twice on replay.
    if (msg.platform !== "discord" && msg.interaction) return;
    const event: RecordedMessageEvent = {
      kind: "message",
      at: this.at(),
      platform: msg.platform,
      ...(msg.sessionId ? { sessionId: msg.sessionId } : {}),
      ...(msg.accountId ? { accountId: msg.accountId } : {}),
      chatId: msg.chat?.id,
      chatType: msg.chat?.type,
      ...(msg.chat?.name ? { chatName: msg.chat.name } : {}),
      userId: msg.sender?.id,
      userName: msg.sender?.name,
      ...(msg.sender?.username ? { username: msg.sender.username } : {}),
      text: String(msg.message?.text ?? ""),
      ...(msg.message?.id ? { messageId: msg.message.id } : {}),
      ...(msg.message?.timestamp !== undefined && Number.isFinite(msg.message.timestamp)
        ? { timestamp: msg.message.timestamp }
        : {}),
      ...(msg.command
        ? {
            command: {
              name: String(msg.command.name),
              args: (msg.command.args || []).map(String),
              ...(msg.command.named ? { named: msg.command.named } : {})
            }
          }
        : {})
    };
    const raw = safeRaw(msg.raw, !!this.options.includeRaw);
    if (raw !== undefined) event.raw = raw;
    this.events.push(event);
  }

  private recordInteraction(interaction: Interaction): void {
    if (this.stopped || !interaction) return;
    const event: RecordedInteractionEvent = {
      kind: "interaction",
      at: this.at(),
      platform: interaction.platform,
      ...(interaction.sessionId ? { sessionId: interaction.sessionId } : {}),
      ...(interaction.accountId ? { accountId: interaction.accountId } : {}),
      chatId: interaction.chat?.id,
      chatType: interaction.chat?.type,
      ...(interaction.chat?.name ? { chatName: interaction.chat.name } : {}),
      userId: interaction.sender?.id,
      userName: interaction.sender?.name,
      ...(interaction.sender?.username ? { username: interaction.sender.username } : {}),
      ...(interaction.messageId ? { messageId: interaction.messageId } : {}),
      interaction: {
        kind: interaction.kind,
        id: interaction.id,
        ...(interaction.value !== undefined ? { value: interaction.value } : {}),
        ...(interaction.values ? { values: [...interaction.values] } : {}),
        ...(interaction.fields ? { fields: { ...interaction.fields } } : {}),
        ...(interaction.messageId ? { messageId: interaction.messageId } : {})
      }
    };
    const raw = safeRaw(interaction.raw, !!this.options.includeRaw);
    if (raw !== undefined) event.raw = raw;
    this.events.push(event);
  }

  /** Current recording snapshot (does not stop the recorder). */
  get recording(): Scenario {
    return {
      version: 1,
      ...(this.options.name ? { name: this.options.name } : {}),
      recordedAt: this.startedAt,
      durationMs: this.at(),
      events: this.events.map((e) => ({ ...e }))
    };
  }

  /** Detach listeners and return the final scenario. */
  stop(): Scenario {
    if (!this.stopped) {
      this.stopped = true;
      const detach =
        typeof this.emitter.off === "function"
          ? this.emitter.off.bind(this.emitter)
          : typeof this.emitter.removeListener === "function"
            ? this.emitter.removeListener.bind(this.emitter)
            : null;
      if (detach) {
        detach("message", this.onMessage);
        detach("interaction", this.onInteraction);
      }
    }
    return this.recording;
  }

  /** Persist the recording to a scenario JSON file. */
  async save(filePath: string): Promise<Scenario> {
    const scenario = this.stop();
    await saveScenario(filePath, scenario);
    return scenario;
  }
}

/** Attach a scenario recorder to a HashanBot, TestBot, or adapter. */
export function createRecorder(source: any, options: RecorderOptions = {}): ScenarioRecorder {
  return new ScenarioRecorder(source, options);
}

export function serializeScenario(scenario: Scenario): string {
  return JSON.stringify(scenario, null, 2);
}

export async function saveScenario(filePath: string, scenario: Scenario): Promise<void> {
  const file = path.resolve(String(filePath));
  await fs.promises.mkdir(path.dirname(file), { recursive: true });
  await fs.promises.writeFile(file, serializeScenario(scenario), "utf8");
}

export async function loadScenario(input: string | Scenario): Promise<Scenario> {
  let raw: unknown = input;
  if (typeof input === "string") {
    raw = JSON.parse(await fs.promises.readFile(input, "utf8"));
  }
  const scenario = raw as Scenario;
  if (!scenario || typeof scenario !== "object" || !Array.isArray(scenario.events)) {
    throw new Error("Invalid scenario: expected an object with an events array");
  }
  return {
    version: 1,
    ...(scenario.name ? { name: scenario.name } : {}),
    recordedAt: Number(scenario.recordedAt) || 0,
    durationMs: Number(scenario.durationMs) || 0,
    events: scenario.events.map((event) => ({ ...event }))
  };
}

export interface ReplayStepResult {
  event: RecordedEvent;
  matched: boolean;
  result?: unknown;
  error?: Error;
  interaction?: Interaction;
}

export interface ReplayResult {
  bot: TestBot;
  ownsBot: boolean;
  steps: ReplayStepResult[];
}

export interface ReplayOptions extends TestBotOptions {
  /** Existing TestBot to replay into (not created/closed by this call). */
  bot?: TestBot;
  /** Register commands and interaction handlers before replay. */
  setup?: (tb: TestBot) => void | Promise<void>;
  limit?: number;
  stepDelayMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Replay a recorded scenario against a fresh (or supplied) TestBot. Records
 * matched results for every step and returns the bot so tests can assert on
 * its outbox.
 */
export async function replayScenario(
  input: Scenario | string,
  options: ReplayOptions = {}
): Promise<ReplayResult> {
  const scenario = await loadScenario(input);
  const { bot: providedBot, setup, limit, stepDelayMs, ...testOpts } = options;
  const ownsBot = !providedBot;
  const tb = providedBot || (await createTestBot(testOpts));
  if (setup) await setup(tb);
  const steps: ReplayStepResult[] = [];
  const events = scenario.events.slice(0, limit === undefined ? scenario.events.length : Math.max(0, limit));
  for (const event of events) {
    if (event.kind === "message") {
      const input: TestSendOptions = {
        platform: event.platform,
        text: event.text,
        ...(event.chatId ? { chatId: event.chatId } : {}),
        ...(event.chatType ? { chatType: event.chatType } : {}),
        ...(event.chatName ? { chat: { name: event.chatName } } : {}),
        ...(event.userId ? { userId: event.userId } : {}),
        ...(event.userName ? { userName: event.userName } : {}),
        ...(event.username ? { sender: { username: event.username } } : {}),
        ...(event.messageId ? { messageId: event.messageId } : {}),
        ...(event.command ? { command: event.command } : {}),
        ...(event.timestamp ? { message: { timestamp: event.timestamp } } : {}),
        ...(event.raw !== undefined ? { raw: event.raw } : {})
      };
      const res = await tb.send(input);
      steps.push({ event, matched: res.matched, result: res.result, error: res.error });
    } else {
      const input: TestInteractionInput & { platform: SessionPlatform } = {
        platform: event.platform,
        kind: event.interaction.kind,
        id: event.interaction.id,
        ...(event.interaction.value !== undefined ? { value: event.interaction.value } : {}),
        ...(event.interaction.values ? { values: event.interaction.values } : {}),
        ...(event.interaction.fields ? { fields: event.interaction.fields } : {}),
        ...(event.chatId ? { chatId: event.chatId } : {}),
        ...(event.chatType ? { chatType: event.chatType } : {}),
        ...(event.chatName ? { chat: { name: event.chatName } } : {}),
        ...(event.userId ? { userId: event.userId } : {}),
        ...(event.userName ? { userName: event.userName } : {}),
        ...(event.username ? { sender: { username: event.username } } : {}),
        ...(event.messageId ? { messageId: event.messageId } : {})
      };
      const res = await tb.interaction(input);
      steps.push({
        event,
        matched: res.matched,
        result: res.result,
        error: res.error,
        interaction: res.interaction
      });
    }
    if (stepDelayMs && stepDelayMs > 0) await sleep(stepDelayMs);
  }
  return { bot: tb, ownsBot, steps };
}

export async function replayScenarioFile(
  filePath: string,
  options: ReplayOptions = {}
): Promise<ReplayResult> {
  return replayScenario(await loadScenario(filePath), options);
}

// ---------------------------------------------------------------------------
// Webhook simulator
// ---------------------------------------------------------------------------

export interface DiscordKeyPair {
  publicKeyHex: string;
  privateKey: crypto.KeyObject;
}

export function createDiscordKeyPair(): DiscordKeyPair {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const der = publicKey.export({ format: "der", type: "spki" });
  return { publicKeyHex: der.subarray(der.length - 32).toString("hex"), privateKey };
}

export interface DiscordInteractionRequestOptions {
  accountId?: string;
  basePath?: string;
  url?: string;
  timestamp?: string;
  clock?: Clock;
}

export function signDiscordInteraction(
  privateKey: crypto.KeyLike,
  payload: unknown,
  options: DiscordInteractionRequestOptions = {}
): WebhookRequest {
  const body =
    typeof payload === "string" || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload ?? {});
  const timestamp = options.timestamp ?? String(Math.floor((options.clock?.now() ?? Date.now()) / 1000));
  const signature = crypto
    .sign(
      null,
      Buffer.concat([Buffer.from(timestamp), Buffer.isBuffer(body) ? body : Buffer.from(String(body))]),
      privateKey
    )
    .toString("hex");
  const base = String(options.basePath || "/webhooks").replace(/\/+$/, "");
  const url = options.url || `${base}/discord/${encodeURIComponent(String(options.accountId || "main"))}`;
  return {
    method: "POST",
    url,
    headers: {
      "content-type": "application/json",
      "x-signature-ed25519": signature,
      "x-signature-timestamp": timestamp
    },
    body: Buffer.isBuffer(body) ? body.toString("utf8") : String(body)
  };
}

export interface TelegramRequestOptions {
  accountId?: string;
  basePath?: string;
  url?: string;
  secret?: string;
}

export function telegramWebhookRequest(
  update: unknown,
  options: TelegramRequestOptions = {}
): WebhookRequest {
  const base = String(options.basePath || "/webhooks").replace(/\/+$/, "");
  const url = options.url || `${base}/telegram/${encodeURIComponent(String(options.accountId || "main"))}`;
  return {
    method: "POST",
    url,
    headers: {
      "content-type": "application/json",
      ...(options.secret ? { "x-telegram-bot-api-secret-token": String(options.secret) } : {})
    },
    body: JSON.stringify(update ?? {})
  };
}

export interface CustomWebhookRequestOptions {
  basePath?: string;
  url?: string;
  method?: string;
  headers?: Record<string, string>;
}

export function customWebhookRequest(
  platform: string,
  accountId: string,
  payload: unknown,
  options: CustomWebhookRequestOptions = {}
): WebhookRequest {
  const base = String(options.basePath || "/webhooks").replace(/\/+$/, "");
  const body =
    typeof payload === "string" || Buffer.isBuffer(payload) ? payload : JSON.stringify(payload ?? {});
  return {
    method: options.method || "POST",
    url:
      options.url ||
      `${base}/${encodeURIComponent(String(platform))}/${encodeURIComponent(String(accountId))}`,
    headers: { "content-type": "application/json", ...(options.headers || {}) },
    body: Buffer.isBuffer(body) ? body.toString("utf8") : String(body)
  };
}

export interface TelegramUpdateOptions {
  updateId?: number;
  messageId?: number;
  chatId?: number | string;
  userId?: number | string;
  userName?: string;
  text?: string;
  date?: number;
  callbackData?: string;
}

/** Build a minimal Telegram update for webhook tests. */
export function createTelegramUpdate(options: TelegramUpdateOptions = {}): Record<string, unknown> {
  const updateId = Number(options.updateId ?? 1);
  const messageId = Number(options.messageId ?? 1);
  const date = Number(options.date ?? Math.floor(Date.now() / 1000));
  const rawChat = options.chatId ?? 42;
  const rawUser = options.userId ?? 7;
  const chatId = typeof rawChat === "string" && !/^-?\d+$/.test(rawChat) ? rawChat : Number(rawChat);
  const userId = typeof rawUser === "string" && !/^-?\d+$/.test(rawUser) ? rawUser : Number(rawUser);
  const firstName = String(options.userName || "Tester");
  const from = {
    id: userId,
    is_bot: false,
    first_name: firstName,
    username: options.userName?.toLowerCase()
  };
  if (options.callbackData !== undefined) {
    return {
      update_id: updateId,
      callback_query: {
        id: `cb-${updateId}`,
        from,
        data: String(options.callbackData),
        message: {
          message_id: messageId,
          date,
          chat: { id: chatId, type: "private", first_name: firstName }
        }
      }
    };
  }
  return {
    update_id: updateId,
    message: {
      message_id: messageId,
      date,
      chat: { id: chatId, type: "private", first_name: firstName },
      from,
      text: String(options.text ?? "")
    }
  };
}

export interface WebhookSimulatorOptions {
  keys?: DiscordKeyPair;
  basePath?: string;
  clock?: Clock;
}

export interface WebhookTarget {
  handleWebhookRequest?: (req: WebhookRequest, opts?: unknown) => Promise<WebhookResponse>;
  handleRequest?: (req: WebhookRequest) => Promise<WebhookResponse>;
  handleWebhook?: (req: WebhookRequest) => Promise<WebhookResponse>;
}

/** Dispatch simulated Telegram/Discord/custom webhook requests to a bot or adapter. */
export class WebhookSimulator {
  readonly target: WebhookTarget;
  private readonly options: WebhookSimulatorOptions;

  constructor(target: WebhookTarget, options: WebhookSimulatorOptions = {}) {
    this.target = target;
    this.options = options;
  }

  async dispatch(req: WebhookRequest): Promise<WebhookResponse> {
    if (typeof this.target.handleWebhookRequest === "function") {
      return this.target.handleWebhookRequest(req);
    }
    if (typeof this.target.handleRequest === "function") {
      return this.target.handleRequest(req);
    }
    if (typeof this.target.handleWebhook === "function") {
      return this.target.handleWebhook(req);
    }
    throw new Error("Webhook target must provide handleWebhookRequest(), handleRequest() or handleWebhook()");
  }

  async telegram(
    accountId: string,
    update: unknown,
    options: TelegramRequestOptions = {}
  ): Promise<WebhookResponse> {
    const req = telegramWebhookRequest(update, {
      accountId,
      ...(this.options.basePath ? { basePath: this.options.basePath } : {}),
      ...options
    });
    return this.dispatch(req);
  }

  async discord(
    accountId: string,
    payload: unknown,
    options: DiscordInteractionRequestOptions & { privateKey?: crypto.KeyLike } = {}
  ): Promise<WebhookResponse> {
    const privateKey = options.privateKey || this.options.keys?.privateKey;
    if (!privateKey) {
      throw new Error("Discord simulator needs a privateKey (pass keys or options.privateKey)");
    }
    const req = signDiscordInteraction(privateKey, payload, {
      accountId,
      ...(this.options.basePath ? { basePath: this.options.basePath } : {}),
      ...(this.options.clock && !options.timestamp ? { clock: this.options.clock } : {}),
      ...options
    });
    return this.dispatch(req);
  }

  async post(
    platform: string,
    accountId: string,
    payload: unknown,
    options: CustomWebhookRequestOptions = {}
  ): Promise<WebhookResponse> {
    const req = customWebhookRequest(platform, accountId, payload, {
      ...(this.options.basePath ? { basePath: this.options.basePath } : {}),
      ...options
    });
    return this.dispatch(req);
  }
}

export function createWebhookSimulator(
  target: WebhookTarget,
  options: WebhookSimulatorOptions = {}
): WebhookSimulator {
  return new WebhookSimulator(target, options);
}

// ---------------------------------------------------------------------------
// Snapshots
// ---------------------------------------------------------------------------

export interface SnapshotOptions {
  indent?: number;
  /** Buffer representation: content hash (default), base64, or placeholder. */
  buffers?: "hash" | "base64" | "omit";
}

function snapshotValue(value: unknown, options: SnapshotOptions, seen: WeakSet<object>): unknown {
  if (value === null) return null;
  if (value === undefined) return undefined;
  const type = typeof value;
  if (type === "function") return "[Function]";
  if (type === "bigint") return `${String(value)}n`;
  if (type === "symbol") return String(value);
  if (type === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (value === Infinity) return "Infinity";
    if (value === -Infinity) return "-Infinity";
    if (Object.is(value, -0)) return 0;
    return value;
  }
  if (type === "string" || type === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) {
    if (options.buffers === "omit") return "[Buffer]";
    if (options.buffers === "base64") return { $buffer: value.toString("base64") };
    const digest = crypto.createHash("sha256").update(value).digest("hex");
    return { $buffer: `${value.length}:${digest}` };
  }
  if (seen.has(value as object)) return "[Circular]";
  seen.add(value as object);
  try {
    if (Array.isArray(value)) {
      return value.map((item) => snapshotValue(item, options, seen));
    }
    if (value instanceof Map) {
      const entries = [...value.entries()].map(([k, v]) => [
        snapshotValue(k, options, seen),
        snapshotValue(v, options, seen)
      ]);
      entries.sort((a, b) => JSON.stringify(a[0]).localeCompare(JSON.stringify(b[0])));
      return { $map: entries };
    }
    if (value instanceof Set) {
      const entries = [...value].map((item) => snapshotValue(item, options, seen));
      entries.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      return { $set: entries };
    }
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const normalized = snapshotValue((value as Record<string, unknown>)[key], options, seen);
      if (normalized !== undefined) out[key] = normalized;
    }
    return out;
  } finally {
    seen.delete(value as object);
  }
}

/** Deterministic JSON snapshot with sorted keys, stable dates and buffer hashing. */
export function snapshot(value: unknown, options: SnapshotOptions = {}): string {
  const normalized = snapshotValue(value, { buffers: "hash", ...options }, new WeakSet());
  return JSON.stringify(normalized, null, options.indent ?? 2);
}

/** Snapshot normalized unified content (menus, cards, formatted messages, ...). */
export function snapshotContent(content: unknown, platform = "plain", options: SnapshotOptions = {}): string {
  return snapshot(normalizeContent(content, platform), options);
}

export class SnapshotMismatchError extends Error {
  readonly expected: string;
  readonly actual: string;

  constructor(expected: string, actual: string) {
    super("Snapshot mismatch");
    this.name = "SnapshotMismatchError";
    this.expected = expected;
    this.actual = actual;
  }
}

/** Compare `actual` with an expected snapshot string, throwing on mismatch. */
export function assertSnapshot(actual: unknown, expected: string, options: SnapshotOptions = {}): string {
  const got = snapshot(actual, options);
  if (got !== expected) throw new SnapshotMismatchError(expected, got);
  return got;
}

// ---------------------------------------------------------------------------
// Adapter contract checks
// ---------------------------------------------------------------------------

export interface AdapterContractCheck {
  name: string;
  ok: boolean;
  error?: string;
}

export interface AdapterContractReport {
  ok: boolean;
  checks: AdapterContractCheck[];
}

/** Run structural/action contract checks on an adapter (full action checks on MemoryAdapter). */
export async function runAdapterContract(
  adapter: PlatformAdapter,
  input: TestIncomingInput = {}
): Promise<AdapterContractReport> {
  const checks: AdapterContractCheck[] = [];
  const add = async (name: string, fn: () => unknown | Promise<unknown>) => {
    try {
      const result = await fn();
      checks.push({ name, ok: result !== false });
    } catch (error: any) {
      checks.push({ name, ok: false, error: String(error?.message || error) });
    }
  };
  await add("adapter shape", () => {
    const required = [
      "initialize",
      "connect",
      "disconnect",
      "destroy",
      "sendMessage",
      "getCapabilities",
      "on",
      "off"
    ];
    const missing = required.filter((name) => typeof (adapter as any)[name] !== "function");
    if (missing.length) throw new Error(`missing methods: ${missing.join(", ")}`);
    return true;
  });
  await add("capabilities", () => {
    const caps = adapter.getCapabilities();
    if (!Array.isArray(caps) || !caps.includes("sendMessage")) {
      throw new Error("getCapabilities() must return an array containing sendMessage");
    }
    return true;
  });
  await add("status", () => {
    if (typeof (adapter as any).status !== "string") throw new Error("adapter.status must be a string");
    return true;
  });
  const testable = adapter as any;
  if (typeof testable.buildIncoming === "function") {
    await add("normalized message", () => {
      const msg = testable.buildIncoming({ text: input.text ?? "contract", ...input });
      if (!msg || msg.platform !== adapter.platform || msg.sessionId !== adapter.sessionId) {
        throw new Error("invalid normalized message identity");
      }
      for (const action of ["reply", "send", "edit", "delete", "react", "typing", "read", "forward"]) {
        if (typeof msg[action] !== "function") throw new Error(`missing unified action: ${action}`);
      }
      return true;
    });
    await add("sendMessage returns promise/result", async () => {
      const chatId = input.chatId || "contract-chat";
      const result = await adapter.sendMessage(chatId, "contract");
      if (result === undefined) throw new Error("sendMessage resolved undefined");
      return true;
    });
  }
  return { ok: checks.every((c) => c.ok), checks };
}

export function assertAdapterContract(report: AdapterContractReport): void {
  if (report.ok) return;
  const failures = report.checks.filter((c) => !c.ok);
  throw new Error(
    `Adapter contract failed: ${failures.map((f) => `${f.name}${f.error ? ` (${f.error})` : ""}`).join("; ")}`
  );
}
