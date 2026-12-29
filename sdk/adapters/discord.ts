import { Client, GatewayIntentBits, REST, Routes } from "discord.js";
import type { SessionPlatform, SessionOptions } from "../session-types.js";
import { BaseAdapter } from "./base.js";
import type { IncomingMessageFields, IncomingMedia, IncomingMediaKind, DownloadedMedia } from "../message.js";
import { textOf } from "../message.js";
import { scheduleTyping } from "../actions.js";
import { headerOf, verifyDiscordSignature } from "../webhook.js";
import { getProxyDispatcher, fetchWithRetry } from "../common/proxy.js";
import { boundedGet, boundedSet } from "../common/lru.js";
import { isUnifiedContent, normalizeContent, buildDiscordContent, buildDiscordModal } from "../content.js";
import type { UnifiedModal } from "../content.js";
import type { InteractionFields } from "../interactions.js";
import type { SyncCommand, DiscordSyncOptions, DiscordSyncResult } from "../commands/sync.js";
import type { WebhookRequest, WebhookResponse } from "../webhook.js";

/** Above this many guilds, fall back to global slash-command registration. */
const AUTO_GUILD_SYNC_LIMIT = 25;

export interface DiscordWebhookOptions {
  /** Application public key from the Discord Developer Portal (required for interaction verification). */
  publicKey?: string;
}

function collectInteractionArgs(options: any[] | undefined): {
  args: string[];
  named: Record<string, unknown>;
} {
  const args: string[] = [];
  const named: Record<string, unknown> = {};
  const walk = (list: any[] | undefined) => {
    if (!Array.isArray(list)) return;
    for (const opt of list) {
      if (!opt || typeof opt !== "object") continue;
      if (Array.isArray(opt.options)) walk(opt.options);
      if (opt.value !== undefined && opt.value !== null) {
        args.push(String(opt.value));
        if (opt.name) named[String(opt.name)] = opt.value;
      }
    }
  };
  walk(options);
  return { args, named };
}

function interactionUserName(user: any): string {
  if (!user) return "User";
  return String(user.globalName || user.global_name || user.username || "User");
}

function collectModalFieldsFromComponents(components: any[] | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (list: any[] | undefined) => {
    if (!Array.isArray(list)) return;
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      if (Array.isArray(item.components)) walk(item.components);
      else if (item.custom_id !== undefined || item.customId !== undefined) {
        const id = String(item.custom_id ?? item.customId);
        if (item.value !== undefined) out[id] = String(item.value);
      }
    }
  };
  walk(components);
  return out;
}

function collectModalFields(interaction: any): Record<string, string> {
  const fromComponents = collectModalFieldsFromComponents(interaction?.components);
  if (Object.keys(fromComponents).length) return fromComponents;
  const fields = interaction?.fields;
  if (!fields) return {};
  const out: Record<string, string> = {};
  if (fields.fields && typeof fields.fields.forEach === "function") {
    fields.fields.forEach((value: any, key: string) => {
      out[String(key)] = String(value && typeof value === "object" && "value" in value ? value.value : value);
    });
    return out;
  }
  if (typeof fields.getTextInputValue === "function" && Array.isArray(interaction?.components)) {
    return collectModalFieldsFromComponents(interaction.components);
  }
  return out;
}

function firstDiscordAttachment(raw: any): any {
  const att = raw && raw.attachments;
  if (!att) return null;
  if (Array.isArray(att)) return att[0] || null;
  if (typeof att.first === "function") return att.first();
  if (typeof att.values === "function") {
    for (const v of att.values()) return v;
  }
  if (typeof att === "object") {
    for (const v of Object.values(att)) return v;
  }
  return null;
}

/** Extract normalized media metadata from a Discord message or payload. */
export function extractDiscordMedia(raw: any): IncomingMedia | undefined {
  const att = firstDiscordAttachment(raw);
  if (!att || typeof att !== "object") return undefined;
  const mime = String(att.contentType || att.content_type || "");
  let kind: IncomingMediaKind = "document";
  if (mime.startsWith("image/")) kind = "image";
  else if (mime.startsWith("video/")) kind = "video";
  else if (mime.startsWith("audio/")) kind = "audio";
  return {
    kind,
    ...(mime ? { mime } : {}),
    ...(att.name || att.filename ? { filename: String(att.name || att.filename) } : {}),
    ...(typeof att.size === "number" ? { size: att.size } : {}),
    ...(att.id ? { id: String(att.id) } : {}),
    ...(att.url ? { url: String(att.url) } : {})
  };
}

/** Convert discord.js PollData (camelCase) to the raw REST poll object (snake_case). */
function discordRestPoll(poll: any): Record<string, unknown> | undefined {
  if (!poll || typeof poll !== "object") return undefined;
  const question = typeof poll.question === "string" ? poll.question : poll.question?.text;
  const rawAnswers = Array.isArray(poll.answers) ? poll.answers : [];
  const answers = rawAnswers
    .slice(0, 10)
    .map((answer: any) => {
      if (
        answer &&
        typeof answer === "object" &&
        answer.poll_media &&
        typeof answer.poll_media === "object"
      ) {
        const media = answer.poll_media;
        const pollMedia: Record<string, unknown> = { ...media };
        const text = media.text === undefined || media.text === null ? "" : String(media.text).slice(0, 55);
        if (text.trim()) pollMedia.text = text;
        else delete pollMedia.text;
        return { poll_media: pollMedia };
      }
      const text = typeof answer === "string" ? answer : (answer?.text ?? "");
      const emoji = answer && typeof answer === "object" ? answer.emoji : undefined;
      const pollMedia: Record<string, unknown> = {};
      if (String(text).trim()) pollMedia.text = String(text).slice(0, 55);
      if (emoji !== undefined && emoji !== null) pollMedia.emoji = emoji;
      return { poll_media: pollMedia };
    })
    .filter((answer: any) => {
      const media = answer.poll_media;
      return (
        String(media.text || "").trim().length > 0 || (media.emoji !== undefined && media.emoji !== null)
      );
    });
  if (!question || !answers.length) return undefined;
  const durationRaw = Number(poll.duration ?? poll.duration_hours ?? 24);
  const duration =
    Number.isFinite(durationRaw) && durationRaw > 0 ? Math.min(768, Math.floor(durationRaw)) : 24;
  const layoutRaw = Number(poll.layoutType ?? poll.layout_type ?? 1);
  const layout = Number.isFinite(layoutRaw) && layoutRaw > 0 ? Math.floor(layoutRaw) : 1;
  return {
    question: { text: String(question).slice(0, 300) },
    answers,
    duration,
    allow_multiselect: !!(poll.allowMultiselect ?? poll.allow_multiselect ?? poll.multiple),
    layout_type: layout
  };
}

export class DiscordAdapter extends BaseAdapter {
  readonly platform: SessionPlatform = "discord";
  readonly sessionId: string;
  readonly accountId: string;

  private client: Client | null = null;
  private rest: REST | null = null;
  private token: string = "";
  private initialized = false;
  private readonly intentsOverride?: any;
  private readonly webhookMode: boolean;
  private readonly publicKey: string;
  private readonly applicationId: string;
  private readonly proxy?: string;
  private proxyDispatcherCache: unknown | undefined;
  private readonly sentMessages = new Map<string, any>();
  private commandSyncMode: "global" | "guild" | null = null;
  private syncedCommandPayload: any[] | null = null;

  constructor(sessionId: string, accountId: string, opts: Partial<SessionOptions> = {}) {
    super();
    this.sessionId = sessionId;
    this.accountId = accountId;
    this.token = String(opts.token || "");
    this.intentsOverride = opts.intents as any;
    const rawWh: unknown = opts.webhook;
    const whObj: DiscordWebhookOptions =
      rawWh && typeof rawWh === "object" ? (rawWh as DiscordWebhookOptions) : {};
    this.webhookMode = opts.mode === "webhook" || !!rawWh;
    this.publicKey = String(whObj.publicKey || opts.publicKey || "");
    this.applicationId = String((whObj as any).applicationId || opts.applicationId || "");
    if (typeof opts.proxy === "string" && opts.proxy) this.proxy = opts.proxy;
  }

  /** True when this adapter receives HTTP interactions instead of a gateway connection. */
  get isWebhookMode(): boolean {
    return this.webhookMode;
  }

  /** Resolved undici dispatcher for REST/HTTP requests (undefined when no proxy applies). */
  private restDispatcher(): unknown {
    if (this.proxyDispatcherCache === undefined) {
      this.proxyDispatcherCache =
        getProxyDispatcher("https://discord.com/api/v10", this.proxy ? { proxy: this.proxy } : {}) ?? null;
    }
    return this.proxyDispatcherCache ?? undefined;
  }

  private createRest(): REST {
    const agent = this.restDispatcher();
    return new REST({ version: "10", ...(agent ? { agent: agent as any } : {}) }).setToken(this.token);
  }

  /** Merge the proxy dispatcher into a fetch init when a proxy applies. */
  private withDispatcher(init: RequestInit = {}): RequestInit {
    const dispatcher = this.restDispatcher();
    return dispatcher ? ({ ...init, dispatcher } as RequestInit) : init;
  }

  /** Fetch a Discord webhook/API URL with the proxy dispatcher, timeout and retries. */
  private webhookFetch(url: string, init: RequestInit = {}): Promise<Response> {
    return fetchWithRetry(url, this.withDispatcher(init), {
      attempts: 3,
      retryDelayMs: 150,
      maxDelayMs: 1000,
      timeoutMs: 30000
    });
  }

  private rememberSent(chatId: string, result: any): void {
    if (result && typeof result === "object") boundedSet(this.sentMessages, chatId, result);
  }

  async initialize(): Promise<void> {
    if (this.initialized) return;
    if (!this.token) throw new Error(`Discord token required for ${this.sessionId}`);
    if (this.webhookMode) {
      this.rest = this.createRest();
      this.initialized = true;
      return;
    }
    const intents = this.intentsOverride || [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.GuildMessageReactions,
      GatewayIntentBits.DirectMessageReactions
    ];
    const restAgent = this.restDispatcher();
    const client = new Client({ intents, ...(restAgent ? { rest: { agent: restAgent as any } } : {}) });
    this.client = client;

    let readySeen = false;
    const onReady = () => {
      if (readySeen) return;
      readySeen = true;
      const wasWaiting =
        this.status === "connecting" || this.status === "starting" || this.status === "reconnecting";
      if (wasWaiting) this.setStatus("online");
      if (wasWaiting) {
        this.emitEvent("ready", {
          message: "discord logged in as " + (client.user ? client.user.tag : this.accountId)
        });
      }
    };
    // discord.js v14.16+ emits `clientReady` (`ready` is deprecated).
    client.once("clientReady" as any, onReady);
    client.on("messageCreate", (msg: any) => {
      if (!this.ownershipAllowed()) return;
      try {
        this.handleMessage(msg);
      } catch (e: any) {
        this.emitEvent("error", { message: "normalize: " + String(e?.message || e) });
      }
    });
    client.on("messageUpdate", (msg: any) => {
      if (!this.ownershipAllowed()) return;
      this.emitEvent("message_update", msg);
    });
    client.on("interactionCreate", (interaction: any) => {
      if (!this.ownershipAllowed()) return;
      try {
        this.handleGatewayInteraction(interaction);
      } catch (e: any) {
        this.emitEvent("error", { message: "interaction: " + String(e?.message || e) });
      }
    });
    client.on("guildCreate", (guild: any) => {
      if (!this.ownershipAllowed()) return;
      this.registerGuildCommandsFor(guild).catch((e: any) => {
        this.emitEvent("error", { message: "slash command sync: " + String(e?.message || e) });
      });
    });
    client.on("error", (err: Error) => {
      if (this.status === "stopped" || this.status === "stopping") return;
      this.emitEvent("error", { message: err.message });
    });
    client.on("shardDisconnect" as any, () => {
      if (this.status === "stopped" || this.status === "stopping") return;
      this.setStatus("offline");
      this.emitEvent("disconnected", {});
    });
    client.on("shardReconnecting" as any, () => {
      if (this.status === "stopped" || this.status === "stopping") return;
      this.setStatus("reconnecting");
      this.emitEvent("reconnecting", {});
    });

    this.initialized = true;
  }

  private handleMessage(msg: any): void {
    if (!this.ownershipAllowed()) return;
    if (!msg || !msg.author) return;
    if (msg.author.bot) return;
    const adapter = this;
    const chatId = String(msg.channelId || (msg.channel && msg.channel.id) || "");
    const channel = msg.channel;
    const isGuild = !!msg.guild || !!(channel && channel.guild);
    const chatName = channel && typeof channel.name === "string" ? channel.name : undefined;
    const msgId = String(msg.id || "");
    const text = typeof msg.content === "string" ? msg.content : "";
    const media = extractDiscordMedia(msg);
    const attachment = firstDiscordAttachment(msg);
    const download = async (): Promise<DownloadedMedia | null> => {
      if (!attachment || !attachment.url) return null;
      try {
        const res = await fetchWithRetry(String(attachment.url), adapter.withDispatcher(), {
          attempts: 3,
          retryDelayMs: 150,
          maxDelayMs: 1000,
          timeoutMs: 30000
        });
        if (!res || !res.ok) return null;
        return {
          buffer: Buffer.from(await res.arrayBuffer()),
          ...(media && media.mime ? { mime: media.mime } : {}),
          ...(media && media.filename ? { filename: media.filename } : {})
        };
      } catch {
        return null;
      }
    };

    const normalized: IncomingMessageFields = {
      chat: {
        id: chatId,
        type: isGuild ? "group" : "private",
        ...(chatName ? { name: chatName } : {})
      },
      sender: {
        id: String(msg.author.id || ""),
        name: String(msg.author.globalName || msg.author.username || "User"),
        ...(msg.author.username ? { username: String(msg.author.username) } : {})
      },
      message: {
        id: msgId,
        text,
        timestamp: Number(msg.createdTimestamp || Date.now())
      },
      reply: async (content: unknown, opts?: unknown) => {
        adapter.assertOutboundAllowed();
        const extra = opts && typeof opts === "object" ? (opts as Record<string, unknown>) : {};
        if (isUnifiedContent(content)) {
          const wantsIncoming = content.replyTo === undefined || content.replyTo === true;
          const merged = wantsIncoming && msgId ? { ...content, replyTo: msgId } : content;
          if (wantsIncoming) {
            try {
              if (typeof msg.reply === "function") {
                const payload = adapter.discordPayload(merged, opts);
                const r = await msg.reply(payload);
                adapter.rememberSent(chatId, r);
                return r;
              }
            } catch {}
          }
          return adapter.sendContent(chatId, merged, opts);
        }
        try {
          if (typeof msg.reply === "function") {
            const r = await msg.reply({ content: textOf(content), ...extra });
            adapter.rememberSent(chatId, r);
            return r;
          }
        } catch {}
        return adapter.sendMessage(chatId, content, opts);
      },
      send: async (content: unknown, opts?: unknown) => {
        adapter.assertOutboundAllowed();
        const resolved =
          isUnifiedContent(content) && content.replyTo === true && msgId
            ? { ...content, replyTo: msgId }
            : content;
        const r = isUnifiedContent(resolved)
          ? await adapter.sendContent(chatId, resolved, opts)
          : await adapter.sendChannel(channel || chatId, resolved, opts);
        adapter.rememberSent(chatId, r);
        return r;
      },
      edit: async (content: unknown, opts?: unknown) => {
        adapter.assertOutboundAllowed();
        try {
          const extra = opts && typeof opts === "object" ? (opts as Record<string, unknown>) : {};
          const targetId =
            typeof opts === "string"
              ? opts
              : extra.messageId !== undefined
                ? String(extra.messageId)
                : undefined;
          const editText = isUnifiedContent(content)
            ? normalizeContent(content, "discord").text || normalizeContent(content, "discord").caption || ""
            : textOf(content);
          if (!targetId) {
            const last = boundedGet(adapter.sentMessages, chatId);
            if (last && typeof last.edit === "function") {
              const { messageId: _m, ...rest } = extra;
              return await last.edit({ content: editText, ...rest });
            }
          }
          const target =
            targetId && channel && channel.messages && typeof channel.messages.fetch === "function"
              ? await channel.messages.fetch(targetId)
              : null;
          if (target && typeof target.edit === "function") {
            const { messageId: _m, ...rest } = extra;
            return await target.edit({ content: editText, ...rest });
          }
        } catch {}
        return undefined;
      },
      react: async (emoji: string) => {
        adapter.assertOutboundAllowed();
        try {
          if (typeof msg.react === "function") return await msg.react(emoji);
        } catch {}
        return undefined;
      },
      delete: async (messageId?: string) => {
        adapter.assertOutboundAllowed();
        try {
          if (!messageId) {
            if (typeof msg.delete === "function") return await msg.delete();
            return undefined;
          }
          const target = channel?.messages?.fetch ? await channel.messages.fetch(messageId) : null;
          return target?.delete ? await target.delete() : undefined;
        } catch {}
        return undefined;
      },
      typing: async (durationMs?: number) => {
        adapter.assertOutboundAllowed();
        const fire = () => {
          if (!adapter.ownershipAllowed("send")) return undefined;
          return channel && typeof channel.sendTyping === "function" ? channel.sendTyping() : undefined;
        };
        let first: unknown;
        try {
          first = await fire();
        } catch {}
        const loop = scheduleTyping(fire, durationMs);
        return loop ? { sent: true, loop } : first;
      },
      read: async () => undefined,
      forward: async (targetChatId: string) => {
        adapter.assertOutboundAllowed();
        try {
          if (!adapter.client) return undefined;
          if (typeof msg.forward !== "function") return undefined;
          const target = await adapter.client.channels.fetch(String(targetChatId)).catch(() => null);
          if (!target) return undefined;
          const r = await msg.forward(target);
          adapter.rememberSent(String(targetChatId), r);
          return r;
        } catch {
          return undefined;
        }
      },
      ...(media ? { media } : {}),
      download,
      raw: msg
    };
    this.emitMessage(normalized);
  }

  private async sendChannel(channelOrId: any, content: unknown, opts?: unknown): Promise<unknown> {
    this.assertOutboundAllowed();
    const extra = opts && typeof opts === "object" ? (opts as Record<string, unknown>) : {};

    if (this.webhookMode) {
      if (!this.rest) throw new Error("Discord not connected");
      const channelId =
        typeof channelOrId === "string" ? channelOrId : String(channelOrId?.id || channelOrId);
      return this.rest.post(Routes.channelMessages(channelId), {
        body: { content: textOf(content), ...extra }
      });
    }

    let channel = channelOrId;
    if (typeof channelOrId === "string" || !channelOrId || typeof channelOrId.send !== "function") {
      if (!this.client) throw new Error("Discord not connected");
      channel = await this.client.channels.fetch(String(channelOrId)).catch(() => null);
    }
    if (!channel || typeof channel.send !== "function") {
      throw new Error("Discord channel not found or not text-based");
    }
    return channel.send({ content: textOf(content), ...extra });
  }

  /**
   * Process one Discord HTTP interaction request.
   * Verifies the Ed25519 signature, answers PING, and converts slash/component
   * interactions into normalized incoming messages (pre-parsed `command`).
   */
  async handleWebhook(req: WebhookRequest): Promise<WebhookResponse> {
    if (!this.ownershipAllowed()) return { status: 200, body: { ok: true } };
    if (!this.publicKey) {
      return {
        status: 500,
        body: { ok: false, error: "discord publicKey is not configured for webhook mode" }
      };
    }
    const raw =
      typeof req.body === "string" || Buffer.isBuffer(req.body) ? req.body : JSON.stringify(req.body ?? {});
    const signature = headerOf(req.headers, "x-signature-ed25519");
    const timestamp = headerOf(req.headers, "x-signature-timestamp");
    if (!verifyDiscordSignature(this.publicKey, signature, timestamp, raw)) {
      return { status: 401, body: { ok: false, error: "invalid request signature" } };
    }
    let payload: any;
    try {
      payload = typeof raw === "string" || Buffer.isBuffer(raw) ? JSON.parse(String(raw)) : raw;
    } catch {
      return { status: 400, body: { ok: false, error: "invalid json" } };
    }
    if (!payload || typeof payload !== "object") {
      return { status: 400, body: { ok: false, error: "invalid interaction" } };
    }
    if (payload.type === 1) return { status: 200, body: { type: 1 } }; // PING
    if (payload.type === 2 || payload.type === 3 || payload.type === 5) {
      // Acknowledge with DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE right away; the
      // normalized message is emitted and commands answer through followups.
      this.handleInteraction(payload);
      return { status: 200, body: { type: 5 } };
    }
    return { status: 400, body: { ok: false, error: "unsupported interaction type" } };
  }

  private handleInteraction(payload: any): void {
    const data = payload.data || {};
    const isModal = payload.type === 5;
    const isComponent = payload.type === 3;
    const name = isModal || isComponent ? String(data.custom_id || "") : String(data.name || "");
    if (!name) return;
    const collected = isModal || isComponent ? { args: [], named: {} } : collectInteractionArgs(data.options);
    const args = collected.args;
    const chatId = String(payload.channel_id || payload.channel?.id || "interaction");
    const user = payload.member?.user || payload.user || {};
    const senderId = String(user.id || "");
    if (user.bot) return;

    const adapter = this;
    const appId = String(payload.application_id || "");
    const token = String(payload.token || "");
    const apiBase = "https://discord.com/api/v10";
    let replied = false;
    let lastReplyId: string | undefined;
    let lastReplyTarget = "@original";

    const rememberReply = (result: any, original: boolean) => {
      if (result && typeof result === "object" && result.id !== undefined && result.id !== null) {
        lastReplyId = String(result.id);
        lastReplyTarget = original ? "@original" : lastReplyId;
      }
      return result;
    };
    const buildWebhookRequest = (content: unknown, opts?: unknown) => {
      const payload = adapter.discordPayload(content, opts, true);
      const rawFiles = Array.isArray(payload.files)
        ? (payload.files as Array<{ attachment: Buffer; name: string }>)
        : [];
      const { files: _files, ...rest } = payload;
      const body = DiscordAdapter.toRestBody(rest) as Record<string, any>;
      if (!rawFiles.length) {
        return {
          headers: { "content-type": "application/json" } as Record<string, string> | undefined,
          body: JSON.stringify(body) as any
        };
      }
      if (body.attachments === undefined) {
        body.attachments = rawFiles.map((file, index) => ({
          id: String(index),
          filename: file.name
        }));
      }
      const form = new FormData();
      form.append("payload_json", JSON.stringify(body));
      rawFiles.forEach((file, index) => {
        form.append(`files[${index}]`, new Blob([file.attachment as any]), file.name);
      });
      return { headers: undefined as Record<string, string> | undefined, body: form as any };
    };
    const patchOriginal = async (content: unknown, opts?: unknown) => {
      const request = buildWebhookRequest(content, opts);
      const res = await adapter.webhookFetch(`${apiBase}/webhooks/${appId}/${token}/messages/@original`, {
        method: "PATCH",
        ...(request.headers ? { headers: request.headers } : {}),
        body: request.body
      });
      if (!res.ok) throw new Error(`Discord interaction webhook failed: HTTP ${res.status}`);
      return rememberReply(await res.json().catch(() => undefined), true);
    };
    const followup = async (content: unknown, opts?: unknown) => {
      const request = buildWebhookRequest(content, opts);
      const res = await adapter.webhookFetch(`${apiBase}/webhooks/${appId}/${token}?wait=true`, {
        method: "POST",
        ...(request.headers ? { headers: request.headers } : {}),
        body: request.body
      });
      if (!res.ok) throw new Error(`Discord interaction webhook failed: HTTP ${res.status}`);
      return rememberReply(await res.json().catch(() => undefined), false);
    };
    const reportReplyError = (e: unknown) => {
      adapter.emitEvent("error", { message: "discord reply: " + String((e as Error)?.message || e) });
      return undefined;
    };
    const replyAction = async (content: unknown, opts?: unknown) => {
      adapter.assertOutboundAllowed();
      try {
        if (!replied) {
          replied = true;
          return await patchOriginal(content, opts);
        }
        return await followup(content, opts);
      } catch (e) {
        return reportReplyError(e);
      }
    };
    const sendAction = async (content: unknown, opts?: unknown) => {
      adapter.assertOutboundAllowed();
      try {
        return await followup(content, opts);
      } catch (e) {
        return reportReplyError(e);
      }
    };
    const editAction = async (content: unknown, opts?: unknown) => {
      adapter.assertOutboundAllowed();
      try {
        return await patchOriginal(content, opts);
      } catch (e) {
        return reportReplyError(e);
      }
    };
    const values = Array.isArray(data.values) ? data.values.map(String) : undefined;
    const fields = isModal ? collectModalFieldsFromComponents(data.components) : undefined;
    const messageId = payload.message?.id !== undefined ? String(payload.message.id) : undefined;
    const deleteWebhookMessage = async (target?: string) => {
      adapter.assertOutboundAllowed();
      try {
        const rawKey = target ?? lastReplyTarget;
        const key = rawKey === "@original" ? rawKey : encodeURIComponent(rawKey);
        const url =
          key === "@original"
            ? `${apiBase}/webhooks/${appId}/${token}/messages/@original`
            : `${apiBase}/webhooks/${appId}/${token}/messages/${key}`;
        const res = await adapter.webhookFetch(url, { method: "DELETE" });
        if (!res.ok && res.status !== 404) {
          throw new Error(`Discord interaction delete failed: HTTP ${res.status}`);
        }
        return undefined;
      } catch (e) {
        return reportReplyError(e);
      }
    };
    const reactToInteractionMessage = async (emoji: string) => {
      adapter.assertOutboundAllowed();
      const targetId = lastReplyId ?? messageId;
      if (!targetId) return undefined;
      try {
        if (!adapter.rest) await adapter.initialize();
        if (!adapter.rest) return undefined;
        return await adapter.rest.put(
          Routes.channelMessageOwnReaction(chatId, targetId, encodeURIComponent(String(emoji))) as any
        );
      } catch (e) {
        return reportReplyError(e);
      }
    };
    const typingInInteractionChannel = async (durationMs?: number) => {
      adapter.assertOutboundAllowed();
      if (!adapter.rest) await adapter.initialize();
      if (!adapter.rest || !chatId) return undefined;
      const fire = () => {
        if (!adapter.ownershipAllowed("send")) return undefined;
        return adapter.rest!.post(Routes.channelTyping(chatId) as any);
      };
      let first: unknown;
      try {
        first = await fire();
      } catch {}
      const loop = scheduleTyping(fire, durationMs);
      return loop ? { sent: true, loop } : first;
    };
    const forwardInteractionMessage = async (targetChatId: string) => {
      adapter.assertOutboundAllowed();
      const sourceId = lastReplyId || messageId;
      if (!sourceId || !targetChatId) return undefined;
      try {
        if (!adapter.rest) await adapter.initialize();
        if (!adapter.rest) return undefined;
        const body: Record<string, unknown> = {
          message_reference: {
            type: 1,
            message_id: sourceId,
            channel_id: chatId,
            ...(payload.guild_id ? { guild_id: String(payload.guild_id) } : {})
          }
        };
        return await adapter.rest.post(Routes.channelMessages(String(targetChatId)), { body });
      } catch (e) {
        return reportReplyError(e);
      }
    };
    const chatInfo: InteractionFields["chat"] = {
      id: chatId,
      type: payload.guild_id ? "group" : "private"
    };
    const senderInfo: InteractionFields["sender"] = {
      id: senderId,
      name: interactionUserName(user),
      ...(user.username ? { username: String(user.username) } : {})
    };
    const interaction: InteractionFields = {
      kind: isModal ? "submit" : isComponent ? (values ? "select" : "button") : "button",
      id: name,
      ...(values ? { values } : {}),
      ...(values && values.length ? { value: values[0] } : isComponent ? { value: name } : {}),
      ...(fields ? { fields } : {}),
      ...(messageId ? { messageId } : {}),
      chat: chatInfo,
      sender: senderInfo,
      reply: isModal ? sendAction : replyAction,
      send: sendAction,
      edit: editAction,
      delete: () => deleteWebhookMessage("@original"),
      raw: payload
    };

    if (isModal) {
      this.emitInteraction(interaction);
      return;
    }

    const msg: IncomingMessageFields = {
      chat: chatInfo,
      sender: senderInfo,
      message: {
        id: String(payload.id || ""),
        text: "/" + name + (args.length ? " " + args.join(" ") : ""),
        timestamp: Date.now()
      },
      command: { name, args, named: collected.named },
      reply: replyAction,
      send: sendAction,
      edit: editAction,
      react: reactToInteractionMessage,
      delete: (targetId?: string) => deleteWebhookMessage(targetId),
      typing: typingInInteractionChannel,
      // Discord bots have no mark-read API (acks are gateway-only); best-effort no-op.
      read: async () => undefined,
      forward: forwardInteractionMessage,
      ...(isComponent ? { interaction } : {}),
      raw: payload
    };
    this.emitMessage(msg);
  }

  async connect(): Promise<void> {
    if (this.status === "online") return;
    if (this.webhookMode) {
      if (!this.rest) await this.initialize();
      this.setStatus("connecting");
      if (this.status === "connecting" || this.status === "starting") this.setStatus("online");
      this.emitEvent("ready", { message: "discord webhook ready" });
      return;
    }
    if (!this.client) await this.initialize();
    if (!this.client) throw new Error("Discord client not initialized");
    this.setStatus("connecting");
    try {
      await this.client.login(this.token);
    } catch (e: any) {
      const msg = String(e?.message || e);
      this.setStatus("failed", msg);
      throw e;
    }
    if (this.status === "connecting" || this.status === "starting") {
      this.setStatus("online");
      this.emitEvent("ready", { message: "discord logged in" });
    }
  }

  async disconnect(): Promise<void> {
    this.setStatus("stopping");
    try {
      await this.client?.destroy();
    } catch {}
    this.client = null;
    this.rest = null;
    this.initialized = false;
    this.commandSyncMode = null;
    this.syncedCommandPayload = null;
    this.setStatus("stopped");
  }

  async destroy(): Promise<void> {
    await this.disconnect();
    this.client = null;
    this.rest = null;
    this.initialized = false;
    this.removeAllListeners();
  }

  /** Build a Discord message payload from unified content (or legacy text). */
  private discordPayload(content: unknown, opts?: unknown, keepFiles = true): Record<string, unknown> {
    const extra = opts && typeof opts === "object" ? (opts as Record<string, unknown>) : {};
    if (isUnifiedContent(content)) {
      const c = normalizeContent(content, "discord");
      const payload = buildDiscordContent(c) as Record<string, unknown>;
      if (c.replyTo) payload.reply = { messageReference: String(c.replyTo) };
      if (!keepFiles && payload.files) delete payload.files;
      return { ...payload, ...extra };
    }
    return { content: textOf(content), ...extra };
  }

  /** Convert a discord.js payload (reply option) into raw REST JSON (message_reference, poll). */
  private static toRestBody(payload: Record<string, unknown>): Record<string, unknown> {
    const { reply, ...rest } = payload;
    if (rest.poll !== undefined) {
      const poll = discordRestPoll(rest.poll);
      if (poll) rest.poll = poll;
      else delete rest.poll;
    }
    const ref =
      reply && typeof reply === "object" ? (reply as Record<string, unknown>).messageReference : undefined;
    if (ref !== undefined && ref !== null) rest.message_reference = { message_id: String(ref) };
    return rest;
  }

  /** Send unified rich content (text/markdown/media/buttons) on Discord. */
  async sendContent(chatId: string, content: unknown, opts?: unknown): Promise<unknown> {
    this.assertOutboundAllowed();
    const payload = this.discordPayload(content, opts, true);
    return this.dispatchPayload(String(chatId), payload, true);
  }

  private async dispatchPayload(
    channelId: string,
    payload: Record<string, unknown>,
    allowFiles: boolean
  ): Promise<unknown> {
    if (this.webhookMode) {
      if (!this.rest) throw new Error("Discord not connected");
      const files =
        allowFiles && Array.isArray(payload.files)
          ? (payload.files as Array<{ attachment: Buffer; name: string }>)
          : [];
      const { files: _files, ...rest } = payload;
      const body = DiscordAdapter.toRestBody(rest);
      const request: any = { body };
      if (files.length) request.files = files.map((f) => ({ name: f.name, data: f.attachment }));
      return this.rest.post(Routes.channelMessages(channelId), request);
    }
    if (!this.client) throw new Error("Discord not connected");
    const channel = await this.client.channels.fetch(channelId).catch(() => null);
    if (!channel || typeof (channel as any).send !== "function") {
      throw new Error("Discord channel not found or not text-based");
    }
    return (channel as any).send(payload);
  }

  private handleGatewayInteraction(interaction: any): void {
    if (!this.ownershipAllowed()) return;
    if (!interaction) return;
    const isSlash = typeof interaction.isChatInputCommand === "function" && interaction.isChatInputCommand();
    const isComponent =
      typeof interaction.isMessageComponent === "function" && interaction.isMessageComponent();
    const isSelect =
      (typeof interaction.isStringSelectMenu === "function" && interaction.isStringSelectMenu()) ||
      (typeof interaction.isAnySelectMenu === "function" && interaction.isAnySelectMenu()) ||
      Array.isArray(interaction.values);
    const isModal = typeof interaction.isModalSubmit === "function" && interaction.isModalSubmit();
    if (!isSlash && !isComponent && !isModal) return;
    const name = isSlash ? String(interaction.commandName || "") : String(interaction.customId || "");
    if (!name) return;
    const collected = isSlash
      ? collectInteractionArgs(interaction.options?.data as any[])
      : { args: [], named: {} };
    const args = collected.args;
    const chatId = String(interaction.channelId || "interaction");
    const user = interaction.user || {};
    if (user.bot) return;
    const adapter = this;
    let replied = false;
    let lastResponse: any = null;
    const rememberResponse = (result: any) => {
      if (result && (typeof result === "object" || typeof result === "function")) lastResponse = result;
      return result;
    };
    const reportInteractionError = (e: unknown) => {
      adapter.emitEvent("error", { message: "discord interaction: " + String((e as Error)?.message || e) });
      return undefined;
    };
    const respond = async (kind: "reply" | "edit" | "followup", content: unknown, opts?: unknown) => {
      adapter.assertOutboundAllowed();
      try {
        const payload = adapter.discordPayload(content, opts, true);
        if (kind === "reply" && !replied && !interaction.replied && !interaction.deferred) {
          replied = true;
          return rememberResponse(await interaction.reply(payload));
        }
        if (kind === "edit" && (interaction.deferred || interaction.replied)) {
          replied = true;
          return rememberResponse(await interaction.editReply(payload));
        }
        if (!interaction.replied && !interaction.deferred) {
          replied = true;
          return rememberResponse(await interaction.reply(payload));
        }
        replied = true;
        return rememberResponse(await interaction.followUp(payload));
      } catch (e) {
        adapter.emitEvent("error", { message: "discord reply: " + String((e as Error)?.message || e) });
        return undefined;
      }
    };
    const showModal = async (modal: UnifiedModal) => {
      adapter.assertOutboundAllowed();
      try {
        if (typeof interaction.showModal === "function") {
          return await interaction.showModal(buildDiscordModal(modal));
        }
      } catch (e) {
        adapter.emitEvent("error", { message: "discord modal: " + String((e as Error)?.message || e) });
      }
      return undefined;
    };
    const resolveInteractionMessage = async (method: "react" | "forward"): Promise<any> => {
      if (lastResponse && typeof lastResponse[method] === "function") return lastResponse;
      if (interaction.message && typeof interaction.message[method] === "function")
        return interaction.message;
      const id =
        (lastResponse && lastResponse.id !== undefined ? String(lastResponse.id) : undefined) ||
        (interaction.message && interaction.message.id !== undefined
          ? String(interaction.message.id)
          : undefined);
      if (
        id &&
        interaction.channel &&
        interaction.channel.messages &&
        typeof interaction.channel.messages.fetch === "function"
      ) {
        const fetched = await interaction.channel.messages.fetch(id).catch(() => null);
        if (fetched) return fetched;
      }
      return null;
    };
    const deleteInteractionReply = async () => {
      adapter.assertOutboundAllowed();
      try {
        if (lastResponse && typeof lastResponse.delete === "function") return await lastResponse.delete();
        if (typeof interaction.deleteReply === "function") return await interaction.deleteReply();
        return undefined;
      } catch (e) {
        return reportInteractionError(e);
      }
    };
    const reactToInteractionMessage = async (emoji: string) => {
      adapter.assertOutboundAllowed();
      try {
        const source = await resolveInteractionMessage("react");
        if (source && typeof source.react === "function") return await source.react(emoji);
      } catch (e) {
        return reportInteractionError(e);
      }
      return undefined;
    };
    const typingInInteractionChannel = async (durationMs?: number) => {
      adapter.assertOutboundAllowed();
      const channel = interaction.channel;
      if (!channel || typeof channel.sendTyping !== "function") return undefined;
      const fire = () => {
        if (!adapter.ownershipAllowed("send")) return undefined;
        return channel.sendTyping();
      };
      let first: unknown;
      try {
        first = await fire();
      } catch {}
      const loop = scheduleTyping(fire, durationMs);
      return loop ? { sent: true, loop } : first;
    };
    const forwardInteractionMessage = async (targetChatId: string) => {
      adapter.assertOutboundAllowed();
      try {
        const source = await resolveInteractionMessage("forward");
        if (!source || typeof source.forward !== "function" || !adapter.client) return undefined;
        const channels = adapter.client.channels as any;
        if (!channels || typeof channels.fetch !== "function") return undefined;
        const target = await channels.fetch(String(targetChatId)).catch(() => null);
        if (!target) return undefined;
        return await source.forward(target);
      } catch (e) {
        return reportInteractionError(e);
      }
    };

    const values = Array.isArray(interaction.values) ? interaction.values.map(String) : undefined;
    const fields = isModal ? collectModalFields(interaction) : undefined;
    const messageId = interaction.message?.id !== undefined ? String(interaction.message.id) : undefined;
    const chatInfo: InteractionFields["chat"] = {
      id: chatId,
      type: interaction.guildId ? "group" : "private"
    };
    const senderInfo: InteractionFields["sender"] = {
      id: String(user.id || ""),
      name: interactionUserName(user),
      ...(user.username ? { username: String(user.username) } : {})
    };
    const interactionInfo: InteractionFields = {
      kind: isModal ? "submit" : isComponent ? (isSelect || values ? "select" : "button") : "button",
      id: name,
      ...(values ? { values } : {}),
      ...(values && values.length ? { value: values[0] } : isComponent ? { value: name } : {}),
      ...(fields ? { fields } : {}),
      ...(messageId ? { messageId } : {}),
      chat: chatInfo,
      sender: senderInfo,
      reply: (content: unknown, opts?: unknown) => respond("reply", content, opts),
      send: (content: unknown, opts?: unknown) => respond("followup", content, opts),
      edit: (content: unknown, opts?: unknown) => respond("edit", content, opts),
      delete: deleteInteractionReply,
      showModal,
      raw: interaction
    };

    if (isModal) {
      this.emitInteraction(interactionInfo);
      return;
    }

    const msg: IncomingMessageFields = {
      chat: chatInfo,
      sender: senderInfo,
      message: {
        id: String(interaction.id || ""),
        text: "/" + name + (args.length ? " " + args.join(" ") : ""),
        timestamp: Date.now()
      },
      command: { name, args, named: collected.named },
      reply: (content: unknown, opts?: unknown) => respond("reply", content, opts),
      send: (content: unknown, opts?: unknown) => respond("followup", content, opts),
      edit: (content: unknown, opts?: unknown) => respond("edit", content, opts),
      showModal,
      react: reactToInteractionMessage,
      delete: deleteInteractionReply,
      typing: typingInInteractionChannel,
      // Discord bots have no mark-read API (acks are gateway-only); best-effort no-op.
      read: async () => undefined,
      forward: forwardInteractionMessage,
      ...(isComponent ? { interaction: interactionInfo } : {}),
      raw: interaction
    };
    this.emitMessage(msg);
  }

  async sendMessage(chatId: string, content: unknown, opts?: unknown): Promise<unknown> {
    this.assertOutboundAllowed();
    if (isUnifiedContent(content)) return this.sendContent(chatId, content, opts);
    return this.sendChannel(chatId, content, opts);
  }

  /** Push slash commands to Discord (global by default, or per guild). */
  private resolveApplicationId(opts?: DiscordSyncOptions): string {
    return String(
      opts?.applicationId ||
        this.applicationId ||
        (this.client as any)?.application?.id ||
        (this.client as any)?.user?.id ||
        ""
    );
  }

  /** Register the last synced payload in a newly joined guild (guild-sync mode only). */
  private async registerGuildCommandsFor(guild: any): Promise<void> {
    if (!this.ownershipAllowed()) return;
    if (this.commandSyncMode !== "guild" || !this.syncedCommandPayload) return;
    const guildId = String(guild?.id || "");
    if (!guildId) return;
    const appId = this.resolveApplicationId();
    if (!appId) return;
    const rest = this.rest || this.createRest();
    await rest.put(Routes.applicationGuildCommands(appId, guildId), {
      body: this.syncedCommandPayload
    } as any);
  }

  /**
   * Find guilds for instant per-server command registration. Returns an empty
   * list when the bot is in too many guilds (global sync is the right choice
   * for large bots) or when guilds cannot be determined.
   */
  private async discoverGuildIds(rest: REST): Promise<string[]> {
    const cache = (this.client as any)?.guilds?.cache;
    let ids: string[] = [];
    if (cache && typeof cache.size === "number" && cache.size > 0) {
      if (cache.size > AUTO_GUILD_SYNC_LIMIT) return [];
      if (typeof cache.keys === "function") ids = Array.from(cache.keys()).map(String);
      else if (typeof cache.values === "function") {
        ids = Array.from(cache.values()).map((g: any) => String(g?.id || ""));
      }
    } else if (this.client && !this.webhookMode && this.status === "online") {
      // Gateway ready with no cached guilds means the bot is not in any guild.
      return [];
    } else if (typeof (rest as any).get === "function") {
      try {
        const raw: any = await (rest as any).get(Routes.userGuilds());
        const list = Array.isArray(raw) ? raw : Array.isArray(raw?.guilds) ? raw.guilds : [];
        ids = list.map((g: any) => String(g?.id || ""));
      } catch {
        return [];
      }
    }
    ids = Array.from(new Set(ids.filter(Boolean)));
    if (!ids.length || ids.length > AUTO_GUILD_SYNC_LIMIT) return [];
    return ids;
  }

  async syncCommands(commands: SyncCommand[], opts: DiscordSyncOptions = {}): Promise<DiscordSyncResult> {
    this.assertOutboundAllowed();
    if (!this.initialized) await this.initialize();
    const payload = (commands || []).map((c) => ({
      name: String(c.name).toLowerCase().slice(0, 32),
      description: String(c.description || c.name).slice(0, 100),
      type: 1,
      ...(Array.isArray(c.options) && c.options.length ? { options: c.options } : {})
    }));
    const rest = this.rest || this.createRest();
    const appId = this.resolveApplicationId(opts);
    if (!appId) {
      throw new Error(
        "Discord applicationId is required to sync slash commands (pass applicationId in the session/webhook options or syncCommands options)"
      );
    }
    const explicitGuilds = Array.isArray(opts.guildIds)
      ? opts.guildIds.map(String)
      : opts.guildIds
        ? [String(opts.guildIds)]
        : [];
    const autoMode = !explicitGuilds.length && opts.autoGuildSync !== false;
    const guilds = autoMode ? await this.discoverGuildIds(rest) : explicitGuilds;
    if (!guilds.length) {
      await rest.put(Routes.applicationCommands(String(appId)), { body: payload } as any);
      this.commandSyncMode = "global";
      this.syncedCommandPayload = null;
      return { count: payload.length, scope: "global", guilds: 0 };
    }

    const succeeded: string[] = [];
    let firstError: unknown = null;
    for (const gid of guilds) {
      try {
        await rest.put(Routes.applicationGuildCommands(String(appId), String(gid)), {
          body: payload
        } as any);
        succeeded.push(String(gid));
      } catch (error) {
        if (!autoMode) throw error;
        if (!firstError) firstError = error;
      }
    }

    if (autoMode && !succeeded.length) {
      // Per-guild registration failed (usually because the bot was invited
      // without the applications.commands scope). Fall back to global commands.
      await rest.put(Routes.applicationCommands(String(appId)), { body: payload } as any);
      this.commandSyncMode = "global";
      this.syncedCommandPayload = null;
      const reason =
        firstError && (firstError as any).message
          ? String((firstError as any).message)
          : String(firstError || "unknown error");
      return {
        count: payload.length,
        scope: "global",
        guilds: 0,
        warning: `Could not register per-server slash commands (${reason}); registered globally instead. Commands can take up to an hour to appear, and the bot needs the applications.commands scope in the server.`
      };
    }

    if (autoMode) {
      // Guild and global commands with the same name both appear in the picker,
      // so clear the global list; per-guild registration updates instantly.
      try {
        await rest.put(Routes.applicationCommands(String(appId)), { body: [] } as any);
      } catch {}
      this.commandSyncMode = "guild";
      this.syncedCommandPayload = payload;
      return { count: payload.length, scope: "guild", guilds: succeeded.length };
    }

    this.commandSyncMode = null;
    this.syncedCommandPayload = null;
    return { count: payload.length, scope: "guild", guilds: succeeded.length };
  }

  /** True when the bot has administrator/manage-messages permissions in the guild/channel. */
  async isBotAdmin(chatId: string, raw?: unknown): Promise<boolean> {
    try {
      if (this.client) {
        let guild: any = this.client.guilds.cache.get(String(chatId));
        if (!guild) guild = await this.client.guilds.fetch(String(chatId)).catch(() => null);
        if (!guild) {
          const channel = await this.client.channels.fetch(String(chatId)).catch(() => null);
          guild = channel && (channel as any).guild ? (channel as any).guild : null;
        }
        if (!guild) return false;
        let me: any = guild.members && guild.members.me;
        if (!me && this.client.user && guild.members && typeof guild.members.fetch === "function") {
          me = await guild.members.fetch(this.client.user.id).catch(() => null);
        }
        const perms = me && me.permissions;
        if (perms && typeof perms.has === "function") {
          return !!(
            typeof (perms as any).has === "function" &&
            ((perms as any).has("Administrator") || (perms as any).has("ManageMessages"))
          );
        }
        return false;
      }
      const payload = raw && typeof raw === "object" ? (raw as any) : null;
      const appPerms = payload && payload.app_permissions;
      if (appPerms !== undefined && appPerms !== null) {
        try {
          const bits = BigInt(String(appPerms));
          return (bits & ((1n << 3n) | (1n << 13n))) !== 0n;
        } catch {
          return false;
        }
      }
      return false;
    } catch {
      return false;
    }
  }

  getCapabilities(): string[] {
    if (this.webhookMode) {
      return [
        "sendMessage",
        "sendContent",
        "webhook",
        "interactions",
        "buttons",
        "selects",
        "modals",
        "syncCommands",
        "download"
      ];
    }
    return [
      "sendMessage",
      "sendContent",
      "slashCommands",
      "buttons",
      "selects",
      "modals",
      "embeds",
      "components",
      "syncCommands",
      "download"
    ];
  }

  get clientInstance(): Client | null {
    return this.client;
  }
}
