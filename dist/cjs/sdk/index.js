"use strict";
// Modern SDK surface. Keep this entry free of platform SDKs (lazy-loaded by the
// SessionManager adapters) and free of legacy v1 modules, which live behind
// `@hashan/sdk/legacy` and `@hashan/sdk/tools`.
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.isOptOutMessage = exports.createBroadcastEngine = exports.BroadcastEngine = exports.readRequestBody = exports.headerOf = exports.verifyDiscordSignature = exports.createWebhookServer = exports.WebhookServer = exports.resolveMediaBuffer = exports.buildWhatsAppContent = exports.buildDiscordContent = exports.buildTelegramContent = exports.unifiedText = exports.normalizeContent = exports.isUnifiedContent = exports.normalizeMarkdownFormat = exports.escapeTelegramMarkdownV2 = exports.formatFor = exports.markdown = exports.formatMarkdown = exports.scheduleTyping = exports.chatTypeOf = exports.textOf = exports.isSyncableCommand = exports.toGenericCommands = exports.toDiscordCommands = exports.toTelegramCommands = exports.toSyncCommands = exports.discordOptionType = exports.normalizeOptionType = exports.normalizeOption = exports.buildNamedArgs = exports.defineCommand = exports.createCommandLoader = exports.CommandLoader = exports.createCommandRegistry = exports.CommandRegistry = exports.createBot = exports.AkanoBot = exports.isValidTransition = exports.validateAccountId = exports.parseSessionId = exports.qualifySessionId = exports.validatePlatformName = exports.isBuiltinPlatform = exports.PLATFORM_NAME_RE = exports.BUILTIN_PLATFORMS = exports.SESSION_LOCK_FILE = exports.createSessionManager = exports.SessionManager = void 0;
exports.proxy = exports.converter = exports.discord = exports.telegram = exports.senders = exports.whatsapp = exports.auth = exports.Database = exports.loadConfig = exports.isBotAdmin = exports.isAdmin = exports.isPremium = exports.isOwner = exports.getPermission = exports.Notifier = exports.permission = exports.SpamDetection = exports.Cooldown = exports.Queue = exports.queue = exports.extractLinks = exports.isVirtex = exports.isLink = exports.AntiDelete = exports.anti = exports.spam = exports.Spam = exports.i18n = exports.menu = exports.text = exports.core = exports.scheduler = exports.wizard = exports.resolveEncryptionKey = exports.decryptJSON = exports.encryptJSON = exports.decryptString = exports.encryptString = exports.isEncrypted = exports.openStore = exports.PersistentStore = exports.silentLogger = exports.createLogger = exports.Logger = exports.SDK_VERSION = exports.createMemoryAdapter = exports.MemoryAdapter = exports.createTestBot = exports.TestBot = exports.optOutKey = void 0;
exports.utils = exports.tools = exports.dcvoice = exports.discordVoice = exports.voice = exports.buttons = exports.antidelete = exports.airich = exports.verify = exports.cards = exports.voip = exports.exif = void 0;
var session_manager_js_1 = require("./session-manager.js");
Object.defineProperty(exports, "SessionManager", { enumerable: true, get: function () { return session_manager_js_1.SessionManager; } });
Object.defineProperty(exports, "createSessionManager", { enumerable: true, get: function () { return session_manager_js_1.createSessionManager; } });
Object.defineProperty(exports, "SESSION_LOCK_FILE", { enumerable: true, get: function () { return session_manager_js_1.SESSION_LOCK_FILE; } });
var session_types_js_1 = require("./session-types.js");
Object.defineProperty(exports, "BUILTIN_PLATFORMS", { enumerable: true, get: function () { return session_types_js_1.BUILTIN_PLATFORMS; } });
Object.defineProperty(exports, "PLATFORM_NAME_RE", { enumerable: true, get: function () { return session_types_js_1.PLATFORM_NAME_RE; } });
Object.defineProperty(exports, "isBuiltinPlatform", { enumerable: true, get: function () { return session_types_js_1.isBuiltinPlatform; } });
Object.defineProperty(exports, "validatePlatformName", { enumerable: true, get: function () { return session_types_js_1.validatePlatformName; } });
Object.defineProperty(exports, "qualifySessionId", { enumerable: true, get: function () { return session_types_js_1.qualifySessionId; } });
Object.defineProperty(exports, "parseSessionId", { enumerable: true, get: function () { return session_types_js_1.parseSessionId; } });
Object.defineProperty(exports, "validateAccountId", { enumerable: true, get: function () { return session_types_js_1.validateAccountId; } });
Object.defineProperty(exports, "isValidTransition", { enumerable: true, get: function () { return session_types_js_1.isValidTransition; } });
var bot_js_1 = require("./bot.js");
Object.defineProperty(exports, "AkanoBot", { enumerable: true, get: function () { return bot_js_1.AkanoBot; } });
Object.defineProperty(exports, "createBot", { enumerable: true, get: function () { return bot_js_1.createBot; } });
var index_js_1 = require("./commands/index.js");
Object.defineProperty(exports, "CommandRegistry", { enumerable: true, get: function () { return index_js_1.CommandRegistry; } });
Object.defineProperty(exports, "createCommandRegistry", { enumerable: true, get: function () { return index_js_1.createCommandRegistry; } });
Object.defineProperty(exports, "CommandLoader", { enumerable: true, get: function () { return index_js_1.CommandLoader; } });
Object.defineProperty(exports, "createCommandLoader", { enumerable: true, get: function () { return index_js_1.createCommandLoader; } });
Object.defineProperty(exports, "defineCommand", { enumerable: true, get: function () { return index_js_1.defineCommand; } });
Object.defineProperty(exports, "buildNamedArgs", { enumerable: true, get: function () { return index_js_1.buildNamedArgs; } });
Object.defineProperty(exports, "normalizeOption", { enumerable: true, get: function () { return index_js_1.normalizeOption; } });
Object.defineProperty(exports, "normalizeOptionType", { enumerable: true, get: function () { return index_js_1.normalizeOptionType; } });
Object.defineProperty(exports, "discordOptionType", { enumerable: true, get: function () { return index_js_1.discordOptionType; } });
var sync_js_1 = require("./commands/sync.js");
Object.defineProperty(exports, "toSyncCommands", { enumerable: true, get: function () { return sync_js_1.toSyncCommands; } });
Object.defineProperty(exports, "toTelegramCommands", { enumerable: true, get: function () { return sync_js_1.toTelegramCommands; } });
Object.defineProperty(exports, "toDiscordCommands", { enumerable: true, get: function () { return sync_js_1.toDiscordCommands; } });
Object.defineProperty(exports, "toGenericCommands", { enumerable: true, get: function () { return sync_js_1.toGenericCommands; } });
Object.defineProperty(exports, "isSyncableCommand", { enumerable: true, get: function () { return sync_js_1.isSyncableCommand; } });
var message_js_1 = require("./message.js");
Object.defineProperty(exports, "textOf", { enumerable: true, get: function () { return message_js_1.textOf; } });
Object.defineProperty(exports, "chatTypeOf", { enumerable: true, get: function () { return message_js_1.chatTypeOf; } });
var actions_js_1 = require("./actions.js");
Object.defineProperty(exports, "scheduleTyping", { enumerable: true, get: function () { return actions_js_1.scheduleTyping; } });
var format_js_1 = require("./format.js");
Object.defineProperty(exports, "formatMarkdown", { enumerable: true, get: function () { return format_js_1.formatMarkdown; } });
Object.defineProperty(exports, "markdown", { enumerable: true, get: function () { return format_js_1.markdown; } });
Object.defineProperty(exports, "formatFor", { enumerable: true, get: function () { return format_js_1.formatFor; } });
Object.defineProperty(exports, "escapeTelegramMarkdownV2", { enumerable: true, get: function () { return format_js_1.escapeTelegramMarkdownV2; } });
Object.defineProperty(exports, "normalizeMarkdownFormat", { enumerable: true, get: function () { return format_js_1.normalizeMarkdownFormat; } });
var content_js_1 = require("./content.js");
Object.defineProperty(exports, "isUnifiedContent", { enumerable: true, get: function () { return content_js_1.isUnifiedContent; } });
Object.defineProperty(exports, "normalizeContent", { enumerable: true, get: function () { return content_js_1.normalizeContent; } });
Object.defineProperty(exports, "unifiedText", { enumerable: true, get: function () { return content_js_1.unifiedText; } });
Object.defineProperty(exports, "buildTelegramContent", { enumerable: true, get: function () { return content_js_1.buildTelegramContent; } });
Object.defineProperty(exports, "buildDiscordContent", { enumerable: true, get: function () { return content_js_1.buildDiscordContent; } });
Object.defineProperty(exports, "buildWhatsAppContent", { enumerable: true, get: function () { return content_js_1.buildWhatsAppContent; } });
Object.defineProperty(exports, "resolveMediaBuffer", { enumerable: true, get: function () { return content_js_1.resolveMediaBuffer; } });
var webhook_js_1 = require("./webhook.js");
Object.defineProperty(exports, "WebhookServer", { enumerable: true, get: function () { return webhook_js_1.WebhookServer; } });
Object.defineProperty(exports, "createWebhookServer", { enumerable: true, get: function () { return webhook_js_1.createWebhookServer; } });
Object.defineProperty(exports, "verifyDiscordSignature", { enumerable: true, get: function () { return webhook_js_1.verifyDiscordSignature; } });
Object.defineProperty(exports, "headerOf", { enumerable: true, get: function () { return webhook_js_1.headerOf; } });
Object.defineProperty(exports, "readRequestBody", { enumerable: true, get: function () { return webhook_js_1.readRequestBody; } });
var broadcast_js_1 = require("./broadcast.js");
Object.defineProperty(exports, "BroadcastEngine", { enumerable: true, get: function () { return broadcast_js_1.BroadcastEngine; } });
Object.defineProperty(exports, "createBroadcastEngine", { enumerable: true, get: function () { return broadcast_js_1.createBroadcastEngine; } });
Object.defineProperty(exports, "isOptOutMessage", { enumerable: true, get: function () { return broadcast_js_1.isOptOutMessage; } });
Object.defineProperty(exports, "optOutKey", { enumerable: true, get: function () { return broadcast_js_1.optOutKey; } });
var testing_js_1 = require("./testing.js");
Object.defineProperty(exports, "TestBot", { enumerable: true, get: function () { return testing_js_1.TestBot; } });
Object.defineProperty(exports, "createTestBot", { enumerable: true, get: function () { return testing_js_1.createTestBot; } });
Object.defineProperty(exports, "MemoryAdapter", { enumerable: true, get: function () { return testing_js_1.MemoryAdapter; } });
Object.defineProperty(exports, "createMemoryAdapter", { enumerable: true, get: function () { return testing_js_1.createMemoryAdapter; } });
var version_js_1 = require("./version.js");
Object.defineProperty(exports, "SDK_VERSION", { enumerable: true, get: function () { return version_js_1.SDK_VERSION; } });
var logger_js_1 = require("./logger.js");
Object.defineProperty(exports, "Logger", { enumerable: true, get: function () { return logger_js_1.Logger; } });
Object.defineProperty(exports, "createLogger", { enumerable: true, get: function () { return logger_js_1.createLogger; } });
Object.defineProperty(exports, "silentLogger", { enumerable: true, get: function () { return logger_js_1.silentLogger; } });
var store_js_1 = require("./store.js");
Object.defineProperty(exports, "PersistentStore", { enumerable: true, get: function () { return store_js_1.PersistentStore; } });
Object.defineProperty(exports, "openStore", { enumerable: true, get: function () { return store_js_1.openStore; } });
var crypto_js_1 = require("./crypto.js");
Object.defineProperty(exports, "isEncrypted", { enumerable: true, get: function () { return crypto_js_1.isEncrypted; } });
Object.defineProperty(exports, "encryptString", { enumerable: true, get: function () { return crypto_js_1.encryptString; } });
Object.defineProperty(exports, "decryptString", { enumerable: true, get: function () { return crypto_js_1.decryptString; } });
Object.defineProperty(exports, "encryptJSON", { enumerable: true, get: function () { return crypto_js_1.encryptJSON; } });
Object.defineProperty(exports, "decryptJSON", { enumerable: true, get: function () { return crypto_js_1.decryptJSON; } });
Object.defineProperty(exports, "resolveEncryptionKey", { enumerable: true, get: function () { return crypto_js_1.resolveEncryptionKey; } });
exports.wizard = __importStar(require("./wizard.js"));
exports.scheduler = __importStar(require("./scheduler.js"));
// ---------------------------------------------------------------------------
// Modern equivalents for v1 utilities (flat + namespace exports)
// ---------------------------------------------------------------------------
__exportStar(require("./core.js"), exports);
exports.core = __importStar(require("./core.js"));
__exportStar(require("./text.js"), exports);
exports.text = __importStar(require("./text.js"));
exports.menu = __importStar(require("./menu.js"));
exports.i18n = __importStar(require("./i18n.js"));
var spam_js_1 = require("./spam.js");
Object.defineProperty(exports, "Spam", { enumerable: true, get: function () { return spam_js_1.Spam; } });
exports.spam = __importStar(require("./spam.js"));
exports.anti = __importStar(require("./common/anti.js"));
var anti_js_1 = require("./common/anti.js");
Object.defineProperty(exports, "AntiDelete", { enumerable: true, get: function () { return anti_js_1.AntiDelete; } });
Object.defineProperty(exports, "isLink", { enumerable: true, get: function () { return anti_js_1.isLink; } });
Object.defineProperty(exports, "isVirtex", { enumerable: true, get: function () { return anti_js_1.isVirtex; } });
Object.defineProperty(exports, "extractLinks", { enumerable: true, get: function () { return anti_js_1.extractLinks; } });
exports.queue = __importStar(require("./common/queue.js"));
var queue_js_1 = require("./common/queue.js");
Object.defineProperty(exports, "Queue", { enumerable: true, get: function () { return queue_js_1.Queue; } });
var cooldown_js_1 = require("./common/cooldown.js");
Object.defineProperty(exports, "Cooldown", { enumerable: true, get: function () { return cooldown_js_1.Cooldown; } });
Object.defineProperty(exports, "SpamDetection", { enumerable: true, get: function () { return cooldown_js_1.SpamDetection; } });
exports.permission = __importStar(require("./common/permission.js"));
var permission_js_1 = require("./common/permission.js");
Object.defineProperty(exports, "Notifier", { enumerable: true, get: function () { return permission_js_1.Notifier; } });
Object.defineProperty(exports, "getPermission", { enumerable: true, get: function () { return permission_js_1.getPermission; } });
Object.defineProperty(exports, "isOwner", { enumerable: true, get: function () { return permission_js_1.isOwner; } });
Object.defineProperty(exports, "isPremium", { enumerable: true, get: function () { return permission_js_1.isPremium; } });
Object.defineProperty(exports, "isAdmin", { enumerable: true, get: function () { return permission_js_1.isAdmin; } });
Object.defineProperty(exports, "isBotAdmin", { enumerable: true, get: function () { return permission_js_1.isBotAdmin; } });
var config_js_1 = require("./config.js");
Object.defineProperty(exports, "loadConfig", { enumerable: true, get: function () { return config_js_1.loadConfig; } });
var database_js_1 = require("../lib/database.js");
Object.defineProperty(exports, "Database", { enumerable: true, get: function () { return database_js_1.Database; } });
exports.auth = __importStar(require("../lib/auth.js"));
// Lazy facades (load optional/platform modules only when accessed).
var features_js_1 = require("./features.js");
Object.defineProperty(exports, "whatsapp", { enumerable: true, get: function () { return features_js_1.whatsapp; } });
Object.defineProperty(exports, "senders", { enumerable: true, get: function () { return features_js_1.senders; } });
Object.defineProperty(exports, "telegram", { enumerable: true, get: function () { return features_js_1.telegram; } });
Object.defineProperty(exports, "discord", { enumerable: true, get: function () { return features_js_1.discord; } });
Object.defineProperty(exports, "converter", { enumerable: true, get: function () { return features_js_1.converter; } });
Object.defineProperty(exports, "proxy", { enumerable: true, get: function () { return features_js_1.proxy; } });
Object.defineProperty(exports, "exif", { enumerable: true, get: function () { return features_js_1.exif; } });
Object.defineProperty(exports, "voip", { enumerable: true, get: function () { return features_js_1.voip; } });
Object.defineProperty(exports, "cards", { enumerable: true, get: function () { return features_js_1.cards; } });
Object.defineProperty(exports, "verify", { enumerable: true, get: function () { return features_js_1.verify; } });
Object.defineProperty(exports, "airich", { enumerable: true, get: function () { return features_js_1.airich; } });
Object.defineProperty(exports, "antidelete", { enumerable: true, get: function () { return features_js_1.antidelete; } });
Object.defineProperty(exports, "buttons", { enumerable: true, get: function () { return features_js_1.buttons; } });
Object.defineProperty(exports, "voice", { enumerable: true, get: function () { return features_js_1.voice; } });
Object.defineProperty(exports, "discordVoice", { enumerable: true, get: function () { return features_js_1.discordVoice; } });
Object.defineProperty(exports, "dcvoice", { enumerable: true, get: function () { return features_js_1.dcvoice; } });
Object.defineProperty(exports, "tools", { enumerable: true, get: function () { return features_js_1.tools; } });
__exportStar(require("./utils.js"), exports);
exports.utils = __importStar(require("./utils.js"));
