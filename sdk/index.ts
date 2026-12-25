import * as text from "./text.js";
import * as telegram from "./telegram.js";
import * as discord from "./discord.js";
import * as voice from "./voice.js";
import * as discordVoice from "./discordVoice.js";
import * as whatsapp from "./whatsapp.js";
import * as core from "./core.js";
import * as anti from "./common/anti.js";
import * as converter from "./common/converter.js";
import * as cooldown from "./common/cooldown.js";
import * as permission from "./common/permission.js";
import * as proxy from "./common/proxy.js";
import * as queue from "./common/queue.js";
import * as senders from "./senders.js";
import { define, defineBot } from "./define.js";
import { Platform } from "./platform-class.js";
import * as verify from "./verify.js";
import * as menu from "./menu.js";
import * as runtime from "./runtime.js";
import * as i18n from "./i18n.js";
import * as scheduler from "./scheduler.js";
import * as content from "./content.js";
import * as storeModule from "./store.js";
import * as cryptoModule from "./crypto.js";
import * as loggerModule from "./logger.js";
import * as antidelete from "./antidelete.js";
import * as buttons from "./buttons.js";
import * as wizard from "./wizard.js";
import * as session from "./session.js";
import * as airich from "./airich.js";
import * as sessions from "./sessions.js";
import * as cards from "./cards.js";
import * as configModule from "./config.js";
import { loadConfig } from "./config.js";

const common = { anti, converter, cooldown, permission, proxy, queue };

export function createPlatform(
  kind: string,
  opts: { iconsDir?: string } = {}
): { kind: string } & Record<string, unknown> {
  const k = String(kind || "").toLowerCase();
  if (k === "telegram" || k === "tg") return Object.assign({ kind: "telegram" }, telegram);
  if (k === "discord" || k === "dc") {
    if (opts.iconsDir) discord.icons(opts.iconsDir);
    return Object.assign({ kind: "discord" }, discord);
  }
  throw new Error("Unknown platform: " + kind + " (use telegram or discord).");
}

const PlatformAny = Platform as any;
PlatformAny.createPlatform = createPlatform;
PlatformAny.define = define;
PlatformAny.text = text;
PlatformAny.telegram = telegram;
PlatformAny.discord = discord;
PlatformAny.voice = voice;
PlatformAny.discordVoice = discordVoice;
PlatformAny.whatsapp = whatsapp;
PlatformAny.core = core;
PlatformAny.common = common;
PlatformAny.verify = verify;
PlatformAny.menu = menu;
PlatformAny.runtime = runtime;
PlatformAny.i18n = i18n;
PlatformAny.scheduler = scheduler;
PlatformAny.content = content;
PlatformAny.store = storeModule;
PlatformAny.crypto = cryptoModule;
PlatformAny.logger = loggerModule;
PlatformAny.antidelete = antidelete;
PlatformAny.buttons = buttons;
PlatformAny.wizard = wizard;
PlatformAny.session = session;
PlatformAny.airich = airich;
PlatformAny.sessions = sessions;
PlatformAny.cards = cards;
PlatformAny.config = configModule;

export {
  Platform,
  define,
  defineBot,
  text,
  telegram,
  discord,
  voice,
  discordVoice,
  whatsapp,
  senders,
  core,
  common,
  verify,
  menu,
  runtime,
  i18n,
  scheduler,
  antidelete,
  buttons,
  wizard,
  session,
  airich,
  sessions,
  cards,
  loadConfig,
  content
};
export { ui } from "./discord.js";
export const dcvoice = discordVoice;
export const config = configModule;
export { SessionManager, createSessionManager } from "./session-manager.js";
export { AkanoBot, createBot } from "./bot.js";
export {
  CommandRegistry,
  createCommandRegistry,
  CommandLoader,
  createCommandLoader
} from "./commands/index.js";
export type {
  SessionPlatform,
  SessionStatus,
  SessionInfo,
  SessionOptions,
  SessionManagerOptions,
  PlatformAdapter
} from "./session-types.js";
export type { IncomingMessage, IncomingMessageFields } from "./message.js";
export { textOf, chatTypeOf } from "./message.js";
export type { PreParsedCommand } from "./message.js";
export type { BotOptions, AddSessionOptions, PlatformHandle, BotCommands } from "./bot.js";
export { qualifySessionId, parseSessionId, validateAccountId, isValidTransition } from "./session-types.js";
export { scheduleTyping } from "./actions.js";
export type { UnifiedActions } from "./actions.js";
export {
  formatMarkdown,
  markdown,
  formatFor,
  escapeTelegramMarkdownV2,
  normalizeMarkdownFormat
} from "./format.js";
export type { MarkdownFormat } from "./format.js";
export {
  WebhookServer,
  createWebhookServer,
  verifyDiscordSignature,
  headerOf,
  readRequestBody
} from "./webhook.js";
export type {
  WebhookRequest,
  WebhookResponse,
  WebhookAdapter,
  WebhookServerOptions,
  WebhookBotLike
} from "./webhook.js";
export { BroadcastEngine, createBroadcastEngine, isOptOutMessage, optOutKey } from "./broadcast.js";
export type {
  BroadcastOptions,
  BroadcastRecipient,
  BroadcastMessage,
  BroadcastResult,
  BroadcastItemResult,
  BroadcastProgress,
  BroadcastBotLike
} from "./broadcast.js";
export { TestBot, createTestBot, MemoryAdapter, createMemoryAdapter } from "./testing.js";
export type {
  TestBotOptions,
  TestSendOptions,
  TestSendResult,
  TestIncomingInput,
  OutboxRecord,
  MemoryAdapterOptions
} from "./testing.js";
export type {
  CommandContext,
  CommandDefinition,
  CommandCategory,
  CommandMiddleware,
  CommandRegistryOptions,
  CommandMatch,
  CommandPlatform
} from "./commands/types.js";
export type * from "./whatsapp.js";
export type * from "./verify.js";
export type * from "./menu.js";
export type * from "./runtime.js";
export type * from "./define.js";
export type * from "./platform-class.js";
export type * from "./common/permission.js";
export type * from "./text.js";

export { SDK_VERSION } from "./version.js";
export { Logger, createLogger, silentLogger } from "./logger.js";
export type { LoggerOptions, LogLevel, LogRecord } from "./logger.js";
export { PersistentStore, openStore } from "./store.js";
export type { StoreOptions } from "./store.js";
export {
  isEncrypted,
  encryptString,
  decryptString,
  encryptJSON,
  decryptJSON,
  resolveEncryptionKey
} from "./crypto.js";
export type { EncryptionSetting } from "./crypto.js";
export {
  isUnifiedContent,
  normalizeContent,
  unifiedText,
  buildTelegramContent,
  buildDiscordContent,
  buildWhatsAppContent,
  resolveMediaBuffer
} from "./content.js";
export type {
  UnifiedContent,
  ContentButton,
  UnifiedPoll,
  MediaSource,
  MediaKind,
  NormalizedContent,
  TelegramPayload,
  DiscordPayload
} from "./content.js";
export { toSyncCommands, toTelegramCommands, toDiscordCommands, isSyncableCommand } from "./commands/sync.js";
export type { SyncCommand, SyncCommandsOptions, DiscordSyncOptions, SyncResult } from "./commands/sync.js";
export type { BotEvents, BotMetrics, BotHealth } from "./bot.js";
export type { WizardState } from "./wizard.js";
export type { SchedulerRestoreResult, CreateSchedulerOptions } from "./scheduler.js";
