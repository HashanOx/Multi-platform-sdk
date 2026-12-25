// Modern SDK surface. Keep this entry free of platform SDKs (lazy-loaded by the
// SessionManager adapters) and free of legacy v1 modules, which live behind
// `@hashan/sdk/legacy` and `@hashan/sdk/tools`.

export { SessionManager, createSessionManager } from "./session-manager.js";
export { qualifySessionId, parseSessionId, validateAccountId, isValidTransition } from "./session-types.js";
export type {
  SessionPlatform,
  SessionStatus,
  SessionInfo,
  SessionOptions,
  SessionManagerOptions,
  PlatformAdapter
} from "./session-types.js";

export { AkanoBot, createBot } from "./bot.js";
export type {
  BotOptions,
  AddSessionOptions,
  PlatformHandle,
  BotCommands,
  BotEvents,
  BotMetrics,
  BotHealth
} from "./bot.js";

export {
  CommandRegistry,
  createCommandRegistry,
  CommandLoader,
  createCommandLoader
} from "./commands/index.js";
export { toSyncCommands, toTelegramCommands, toDiscordCommands, isSyncableCommand } from "./commands/sync.js";
export type { SyncCommand, SyncCommandsOptions, DiscordSyncOptions, SyncResult } from "./commands/sync.js";
export type {
  CommandContext,
  CommandDefinition,
  CommandCategory,
  CommandMiddleware,
  CommandRegistryOptions,
  CommandMatch,
  CommandPlatform
} from "./commands/types.js";

export { textOf, chatTypeOf } from "./message.js";
export type { IncomingMessage, IncomingMessageFields, PreParsedCommand } from "./message.js";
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

export * as wizard from "./wizard.js";
export type { WizardState } from "./wizard.js";
export * as scheduler from "./scheduler.js";
export type { SchedulerRestoreResult, CreateSchedulerOptions } from "./scheduler.js";
