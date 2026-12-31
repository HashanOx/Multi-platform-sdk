import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BaseAdapter } from "./adapters/base.js";
import type { SessionPlatform } from "./session-types.js";
import type { IncomingMessage, IncomingMessageFields, PreParsedCommand } from "./message.js";
import { textOf } from "./message.js";
import type { Interaction, InteractionFields, InteractionKind } from "./interactions.js";
import { scheduleTyping } from "./actions.js";
import { isUnifiedContent, unifiedText } from "./content.js";
import type { SyncCommand, SyncCommandsOptions } from "./commands/sync.js";
import type { CommandDefinition } from "./commands/types.js";
import { HashanBot, createBot } from "./bot.js";
import type { BotOptions } from "./bot.js";

export interface OutboxRecord {
  id: string;
  platform: SessionPlatform;
  sessionId: string;
  chatId: string;
  kind: "send" | "reply" | "edit" | "delete" | "react" | "typing" | "read" | "forward";
  content?: unknown;
  text?: string;
  emoji?: string;
  targetId?: string;
  to?: string;
  at: number;
}

export interface TestIncomingInput {
  text?: string;
  chatId?: string;
  userId?: string;
  userName?: string;
  chatType?: "private" | "group" | "channel";
  messageId?: string;
  chat?: Partial<IncomingMessage["chat"]>;
  sender?: Partial<IncomingMessage["sender"]>;
  message?: Partial<IncomingMessage["message"]>;
  /** Pre-parsed command (simulates a Discord slash command). */
  command?: PreParsedCommand;
  /** Attach a simulated interaction (button/select/modal) to the incoming message. */
  interaction?: {
    kind?: InteractionKind;
    id?: string;
    value?: string;
    values?: string[];
    fields?: Record<string, string>;
    messageId?: string;
  };
  /** Incoming media metadata for the simulated message. */
  media?: IncomingMessage["media"];
  /** Custom download implementation for the simulated media. */
  download?: IncomingMessage["download"];
  raw?: unknown;
}

export interface TestInteractionInput extends Pick<
  TestIncomingInput,
  "chatId" | "userId" | "userName" | "chatType" | "messageId" | "chat" | "sender" | "raw"
> {
  kind?: InteractionKind;
  id?: string;
  value?: string;
  values?: string[];
  fields?: Record<string, string>;
}

export interface MemoryAdapterOptions {
  sessionId?: string;
  accountId?: string;
  outbox?: OutboxRecord[];
}

/**
 * In-memory platform adapter used by the test harness. It never touches the
 * network: incoming messages are simulated, outgoing actions are recorded in
 * an `outbox` array.
 */
export class MemoryAdapter extends BaseAdapter {
  readonly platform: SessionPlatform;
  readonly sessionId: string;
  readonly accountId: string;
  readonly outbox: OutboxRecord[];
  /** Value returned by `isBotAdmin()` (used to test `botAdminOnly` gates). */
  botAdmin = false;

  private seq = 0;
  private readonly lastSentId = new Map<string, string>();

  constructor(platform: SessionPlatform, sessionId: string, accountId: string, outbox: OutboxRecord[] = []) {
    super();
    this.platform = platform;
    this.sessionId = sessionId;
    this.accountId = accountId;
    this.outbox = outbox;
  }

  private nextId(prefix: string): string {
    return `${prefix}-${++this.seq}`;
  }

  private record(
    kind: OutboxRecord["kind"],
    chatId: string,
    extra: Partial<OutboxRecord> = {}
  ): OutboxRecord {
    this.assertOutboundAllowed();
    const rec: OutboxRecord = {
      id: this.nextId("out"),
      platform: this.platform,
      sessionId: this.sessionId,
      chatId,
      kind,
      at: Date.now(),
      ...extra
    };
    this.outbox.push(rec);
    try {
      this.emit("sent", rec);
    } catch {}
    return rec;
  }

  private previewText(content: unknown): string {
    return isUnifiedContent(content) ? unifiedText(content, this.platform) : textOf(content);
  }

  private recordSend(kind: "send" | "reply", chatId: string, content: unknown): OutboxRecord {
    const rec = this.record(kind, chatId, { content, text: this.previewText(content) });
    this.lastSentId.set(chatId, rec.id);
    return rec;
  }

  private editTarget(chatId: string, messageId: string, content: unknown): OutboxRecord {
    const rec = this.record("edit", chatId, {
      content,
      text: this.previewText(content),
      targetId: messageId
    });
    const original = this.outbox.find((r) => r.id === messageId);
    if (original) {
      original.content = content;
      original.text = this.previewText(content);
    }
    return rec;
  }

  private makeHandle(chatId: string, id: string) {
    return {
      id,
      chatId,
      edit: async (content: unknown) => this.editTarget(chatId, id, content),
      delete: async () => this.record("delete", chatId, { targetId: id }),
      react: async (emoji: string) => this.record("react", chatId, { emoji, targetId: id }),
      send: async (content: unknown) => {
        const rec = this.recordSend("send", chatId, content);
        return this.makeHandle(chatId, rec.id);
      },
      typing: async (durationMs?: number) => this.typing(chatId, durationMs)
    };
  }

  async typing(chatId: string, durationMs?: number): Promise<unknown> {
    const rec = this.record("typing", chatId, {});
    const interval = durationMs ? Math.min(4000, Math.max(25, Math.floor(durationMs / 3))) : 4000;
    const loop = scheduleTyping(
      () => {
        if (!this.ownershipAllowed("send")) return;
        try {
          this.record("typing", chatId, {});
        } catch {}
      },
      durationMs,
      interval
    );
    return loop ? { sent: true, loop } : rec;
  }

  async initialize(): Promise<void> {
    // Nothing to prepare.
  }

  async connect(): Promise<void> {
    if (this.status === "online") return;
    this.setStatus("connecting");
    if (this.status === "connecting" || this.status === "starting") this.setStatus("online");
    this.emitEvent("ready", { message: "memory adapter ready" });
  }

  async disconnect(): Promise<void> {
    if (this.status === "stopped" || this.status === "stopping") return;
    this.setStatus("stopping");
    this.setStatus("stopped");
  }

  async destroy(): Promise<void> {
    await this.disconnect();
    this.removeAllListeners();
  }

  async sendMessage(chatId: string, content: unknown, _opts?: unknown): Promise<unknown> {
    const rec = this.recordSend("send", String(chatId), content);
    return this.makeHandle(String(chatId), rec.id);
  }

  /** Commands pushed to this adapter via `syncCommands` (for tests). */
  readonly syncedCommands: SyncCommand[] = [];
  syncedOptions: Record<string, unknown> = {};

  async syncCommands(commands: SyncCommand[], opts: SyncCommandsOptions = {}): Promise<{ count: number }> {
    this.syncedCommands.length = 0;
    this.syncedCommands.push(...commands);
    this.syncedOptions = { ...opts };
    return { count: commands.length };
  }

  getCapabilities(): string[] {
    return [
      "sendMessage",
      "reply",
      "edit",
      "typing",
      "react",
      "delete",
      "forward",
      "read",
      "syncCommands",
      "memory"
    ];
  }

  async isBotAdmin(_chatId: string): Promise<boolean> {
    return !!this.botAdmin;
  }

  /** Build a normalized incoming message without emitting it. */
  buildIncoming(partial: TestIncomingInput = {}): IncomingMessage {
    const adapter = this;
    const chatId = String(partial.chatId ?? partial.chat?.id ?? "chat-1");
    const chatType = partial.chat?.type ?? partial.chatType ?? "private";
    const chat = {
      id: chatId,
      type: chatType,
      ...(partial.chat?.name ? { name: String(partial.chat.name) } : {})
    };
    const sender = {
      id: String(partial.userId ?? partial.sender?.id ?? "user-1"),
      name: String(partial.userName ?? partial.sender?.name ?? "Test User"),
      ...(partial.sender?.username ? { username: String(partial.sender.username) } : {})
    };
    const message = {
      id: String(partial.messageId ?? partial.message?.id ?? this.nextId("in")),
      text: String(partial.text ?? partial.message?.text ?? ""),
      timestamp: Number(partial.message?.timestamp ?? Date.now())
    };

    const fields: IncomingMessageFields = {
      chat,
      sender,
      message,
      ...(partial.command
        ? {
            command: {
              name: String(partial.command.name),
              args: (partial.command.args || []).map(String),
              ...(partial.command.named ? { named: partial.command.named } : {})
            }
          }
        : {}),
      ...(partial.media ? { media: partial.media } : {}),
      download: partial.download ?? (async () => null),
      reply: async (content: unknown) => adapter.recordSend("reply", chatId, content),
      send: async (content: unknown) => adapter.recordSend("send", chatId, content),
      edit: async (content: unknown, opts?: unknown) => {
        let targetId = adapter.lastSentId.get(chatId) ?? message.id;
        if (typeof opts === "string" || typeof opts === "number") targetId = String(opts);
        else if (opts && typeof opts === "object" && (opts as any).messageId !== undefined) {
          targetId = String((opts as any).messageId);
        }
        return adapter.editTarget(chatId, targetId, content);
      },
      delete: async (messageId?: string) =>
        adapter.record("delete", chatId, { targetId: messageId ? String(messageId) : message.id }),
      react: async (emoji: string) => adapter.record("react", chatId, { emoji, targetId: message.id }),
      typing: async (durationMs?: number) => adapter.typing(chatId, durationMs),
      read: async () => adapter.record("read", chatId, { targetId: message.id }),
      forward: async (targetChatId: string) =>
        adapter.record("forward", chatId, { to: String(targetChatId), targetId: message.id }),
      raw: partial.raw ?? { simulated: true, platform: this.platform }
    };
    let interactionFields: InteractionFields | undefined;
    if (partial.interaction) {
      const spec = partial.interaction;
      interactionFields = {
        kind: spec.kind || "button",
        id: String(spec.id || "button"),
        ...(spec.value !== undefined ? { value: String(spec.value) } : {}),
        ...(spec.values ? { values: spec.values.map(String) } : {}),
        ...(spec.fields ? { fields: { ...spec.fields } } : {}),
        messageId: String(spec.messageId || message.id),
        chat,
        sender,
        reply: fields.reply,
        send: fields.send,
        edit: fields.edit,
        delete: fields.delete,
        raw: fields.raw
      };
      fields.interaction = interactionFields;
    }
    const interaction = interactionFields
      ? {
          ...interactionFields,
          platform: this.platform,
          sessionId: this.sessionId,
          accountId: this.accountId
        }
      : undefined;
    const { interaction: _rawInteraction, ...fieldsWithoutInteraction } = fields;
    return {
      ...fieldsWithoutInteraction,
      ...(interaction ? { interaction } : {}),
      platform: this.platform,
      sessionId: this.sessionId,
      accountId: this.accountId
    };
  }

  /** Build a normalized incoming message and emit it as a `message` event. */
  inject(partial: TestIncomingInput = {}): IncomingMessage {
    const msg = this.buildIncoming(partial);
    this.emitMessage(msg);
    return msg;
  }

  /** Build a standalone interaction (button/select/modal submit). */
  buildInteraction(input: TestInteractionInput = {}): Interaction {
    const msg = this.buildIncoming({
      ...(input.chatId !== undefined ? { chatId: input.chatId } : {}),
      ...(input.userId !== undefined ? { userId: input.userId } : {}),
      ...(input.userName !== undefined ? { userName: input.userName } : {}),
      ...(input.chatType !== undefined ? { chatType: input.chatType } : {}),
      ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
      ...(input.chat ? { chat: input.chat } : {}),
      ...(input.sender ? { sender: input.sender } : {}),
      ...(input.raw !== undefined ? { raw: input.raw } : {}),
      interaction: {
        kind: input.kind || "button",
        id: input.id || "button",
        ...(input.value !== undefined ? { value: input.value } : {}),
        ...(input.values ? { values: input.values } : {}),
        ...(input.fields ? { fields: input.fields } : {})
      }
    });
    return msg.interaction as Interaction;
  }

  /** Build and emit a standalone interaction event. */
  injectInteraction(input: TestInteractionInput = {}): Interaction {
    const interaction = this.buildInteraction(input);
    this.emitInteraction(interaction);
    return interaction;
  }
}

export function createMemoryAdapter(
  platform: SessionPlatform,
  opts: MemoryAdapterOptions = {}
): MemoryAdapter {
  const accountId = opts.accountId || "test";
  const sessionId = opts.sessionId || `${platform}:${accountId}`;
  return new MemoryAdapter(platform, sessionId, accountId, opts.outbox);
}

export interface TestSendOptions extends TestIncomingInput {
  platform?: SessionPlatform;
}

export interface TestSendResult {
  matched: boolean;
  result?: unknown;
  error?: Error;
  message: IncomingMessage;
}

export interface TestBotOptions extends Omit<BotOptions, "sessions"> {
  sessions?: BotOptions["sessions"];
  /** Platforms to register test adapters for (default: all three). */
  platforms?: SessionPlatform[];
  /** Account id used for the test sessions (default `"test"`). */
  accountId?: string;
}

const ALL_PLATFORMS: SessionPlatform[] = ["telegram", "discord", "whatsapp"];

/**
 * In-memory bot for testing commands, middleware and integrations without
 * real tokens or network access.
 *
 * ```js
 * const tb = await createTestBot({ prefix: "!" })
 * tb.command("ping", { execute: (ctx) => ctx.reply("Pong!") })
 * await tb.send("!ping")
 * tb.lastReply().text // "Pong!"
 * await tb.close()
 * ```
 */
export class TestBot {
  readonly bot: HashanBot;
  readonly outbox: OutboxRecord[] = [];
  readonly adapters: Partial<Record<SessionPlatform, MemoryAdapter>> = {};
  readonly platforms: SessionPlatform[];
  readonly accountId: string;
  readonly tempDir: string;

  constructor(opts: TestBotOptions = {}) {
    const { platforms, accountId, ...botOpts } = opts;
    this.platforms = platforms && platforms.length ? [...platforms] : [...ALL_PLATFORMS];
    this.accountId = accountId || "test";
    this.tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "hashan-sdk-test-"));
    this.bot = createBot({
      ...botOpts,
      sessions: {
        ...(botOpts.sessions || {}),
        dir: path.join(this.tempDir, "sessions"),
        adapterFactory: (platform, sessionId, acctId) => {
          const adapter = new MemoryAdapter(platform, sessionId, acctId, this.outbox);
          this.adapters[platform] = adapter;
          return adapter;
        }
      }
    });
  }

  /** Add + connect the test sessions (called automatically by `createTestBot`). */
  async start(platforms: SessionPlatform[] = this.platforms): Promise<this> {
    for (const platform of platforms) {
      if (this.adapters[platform]) continue;
      await this.bot.platform(platform).add({ id: this.accountId });
      await this.bot.start(`${platform}:${this.accountId}`);
    }
    return this;
  }

  /** Toggle the `isBotAdmin` result for a platform's memory adapter. */
  setBotAdmin(platform: SessionPlatform, value = true): this {
    const adapter = this.adapters[platform];
    if (adapter) adapter.botAdmin = value;
    return this;
  }

  /** Register a command quickly (same options as `bot.commands.register`). */
  command(name: string, definition: Record<string, unknown> = {}, category = "general"): this {
    this.bot.commands.register({ name, ...definition } as CommandDefinition, category);
    return this;
  }

  /** Simulate an incoming message and run it through the bot's command dispatch. */
  async send(
    textOrInput: string | TestSendOptions = "",
    overrides: TestSendOptions = {}
  ): Promise<TestSendResult> {
    const input: TestSendOptions =
      typeof textOrInput === "string" ? { text: textOrInput } : { ...textOrInput };
    const merged: TestSendOptions = { ...input, ...overrides };
    const platform = (merged.platform || "telegram") as SessionPlatform;
    const adapter = this.adapters[platform];
    if (!adapter) {
      throw new Error(
        `Test platform "${platform}" is not enabled (enabled: ${Object.keys(this.adapters).join(", ") || "none"})`
      );
    }
    const msg = adapter.buildIncoming(merged);
    const result: any = await this.bot.dispatch(msg);
    return {
      matched: !!(result && result.matched),
      result: result ? result.result : undefined,
      error: result ? result.error : undefined,
      message: msg
    };
  }

  /** Simulate a standalone interaction (button, select menu or modal submit). */
  async interaction(input: TestInteractionInput & { platform?: SessionPlatform } = {}): Promise<{
    matched: boolean;
    result?: unknown;
    error?: Error;
    interaction: Interaction;
  }> {
    const platform = (input.platform || "telegram") as SessionPlatform;
    const adapter = this.adapters[platform];
    if (!adapter) {
      throw new Error(
        `Test platform "${platform}" is not enabled (enabled: ${Object.keys(this.adapters).join(", ") || "none"})`
      );
    }
    const interaction = adapter.buildInteraction(input);
    const result = await this.bot.dispatchInteraction(interaction);
    return { ...result, interaction };
  }

  /** Outbox records, optionally filtered by chat id and/or kind. */
  outboxFor(
    filter: { chatId?: string; kind?: OutboxRecord["kind"]; platform?: SessionPlatform } = {}
  ): OutboxRecord[] {
    return this.outbox.filter(
      (r) =>
        (filter.chatId === undefined || r.chatId === filter.chatId) &&
        (filter.kind === undefined || r.kind === filter.kind) &&
        (filter.platform === undefined || r.platform === filter.platform)
    );
  }

  /** Last reply/send record (optionally for one chat). */
  lastReply(chatId?: string): OutboxRecord | undefined {
    for (let i = this.outbox.length - 1; i >= 0; i--) {
      const r = this.outbox[i];
      if (chatId !== undefined && r.chatId !== chatId) continue;
      if (r.kind === "reply" || r.kind === "send") return r;
    }
    return undefined;
  }

  /** All reply/send records (optionally for one chat). */
  replies(chatId?: string): OutboxRecord[] {
    return this.outbox.filter(
      (r) => (r.kind === "reply" || r.kind === "send") && (chatId === undefined || r.chatId === chatId)
    );
  }

  clearOutbox(): void {
    this.outbox.length = 0;
  }

  /** Shut the bot down and remove the temporary session directory. */
  async close(): Promise<void> {
    try {
      await this.bot.shutdown();
    } catch {}
    try {
      fs.rmSync(this.tempDir, { recursive: true, force: true });
    } catch {}
    this.bot.removeAllListeners();
  }
}

/** Create a ready-to-use in-memory bot with test sessions connected. */
export async function createTestBot(opts: TestBotOptions = {}): Promise<TestBot> {
  const tb = new TestBot(opts);
  await tb.start();
  return tb;
}
