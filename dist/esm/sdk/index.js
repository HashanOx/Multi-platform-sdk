// Modern SDK surface. Keep this entry free of platform SDKs (lazy-loaded by the
// SessionManager adapters) and free of legacy v1 modules, which live behind
// `@hashanox/sdk/legacy` and `@hashanox/sdk/tools`.
export { SessionManager, createSessionManager, SESSION_LOCK_FILE } from "./session-manager.js";
export { BUILTIN_PLATFORMS, PLATFORM_NAME_RE, isBuiltinPlatform, validatePlatformName, qualifySessionId, parseSessionId, validateAccountId, isValidTransition } from "./session-types.js";
export { HashanBot, AkanoBot, createBot } from "./bot.js";
export { PluginLoader, createPluginLoader } from "./plugins.js";
export { CommandRegistry, createCommandRegistry, CommandLoader, createCommandLoader, defineCommand, buildNamedArgs, normalizeOption, normalizeOptionType, discordOptionType } from "./commands/index.js";
export { toSyncCommands, toTelegramCommands, toDiscordCommands, toGenericCommands, isSyncableCommand } from "./commands/sync.js";
export { textOf, chatTypeOf } from "./message.js";
export { scheduleTyping } from "./actions.js";
export { formatMarkdown, markdown, formatFor, escapeTelegramMarkdownV2, normalizeMarkdownFormat } from "./format.js";
export { isUnifiedContent, normalizeContent, normalizeSelects, selectFallbackText, encodeSelectCallback, parseSelectCallback, buildDiscordModal, unifiedText, buildTelegramContent, buildDiscordContent, buildWhatsAppContent, resolveMediaBuffer } from "./content.js";
export { InteractionRouter, createInteractionRouter } from "./interactions.js";
export { FakeClock, systemClock } from "./clock.js";
export { TypedModel, defineModel, createModel, ModelValidationError } from "./models.js";
export { ScenarioRecorder, createRecorder, replayScenario, replayScenarioFile, saveScenario, loadScenario, serializeScenario, WebhookSimulator, createWebhookSimulator, createDiscordKeyPair, signDiscordInteraction, telegramWebhookRequest, customWebhookRequest, createTelegramUpdate, snapshot, snapshotContent, assertSnapshot, SnapshotMismatchError, runAdapterContract, assertAdapterContract } from "./replay.js";
export { WebhookServer, createWebhookServer, verifyDiscordSignature, headerOf, readRequestBody } from "./webhook.js";
export { BroadcastEngine, createBroadcastEngine, isOptOutMessage, optOutKey } from "./broadcast.js";
export { TestBot, createTestBot, MemoryAdapter, createMemoryAdapter } from "./testing.js";
export { SDK_VERSION } from "./version.js";
export { Logger, createLogger, silentLogger } from "./logger.js";
export { PersistentStore, openStore } from "./store.js";
export { isEncrypted, encryptString, decryptString, encryptJSON, decryptJSON, resolveEncryptionKey } from "./crypto.js";
export * as wizard from "./wizard.js";
// ---------------------------------------------------------------------------
// Modern equivalents for v1 utilities (flat + namespace exports)
// ---------------------------------------------------------------------------
export * from "./core.js";
export * as core from "./core.js";
export * from "./text.js";
export * as text from "./text.js";
export * as menu from "./menu.js";
export * as i18n from "./i18n.js";
export { Spam } from "./spam.js";
export * as spam from "./spam.js";
export * as anti from "./common/anti.js";
export { AntiDelete, isLink, isVirtex, extractLinks } from "./common/anti.js";
export * as queue from "./common/queue.js";
export { Queue } from "./common/queue.js";
export { Cooldown, SpamDetection } from "./common/cooldown.js";
export * as permission from "./common/permission.js";
export { Notifier, getPermission, isOwner, isPremium, isAdmin, isBotAdmin } from "./common/permission.js";
export { loadConfig } from "./config.js";
export { Database } from "../lib/database.js";
export * as auth from "../lib/auth.js";
// Lazy facades (load optional/platform modules only when accessed).
export { whatsapp, senders, telegram, discord, converter, proxy, exif, voip, cards, verify, airich, antidelete, buttons, voice, discordVoice, dcvoice, scheduler, tools } from "./features.js";
export * from "./utils.js";
export * as utils from "./utils.js";
