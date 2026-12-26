"use strict";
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
exports.normalizeProxyUrl = exports.getProxyUrl = exports.isBotAdmin = exports.isAdmin = exports.isPremium = exports.isOwner = exports.getPermission = exports.Notifier = exports.AntiDelete = exports.extractLinks = exports.isVirtex = exports.isLink = exports.Queue = exports.SpamDetection = exports.Cooldown = exports.Config = exports.auth = exports.VoiceCall = exports.callFor = exports.loadConfig = exports.dcvoice = exports.config = exports.cards = exports.sessions = exports.airich = exports.session = exports.buttons = exports.antidelete = exports.i18n = exports.runtime = exports.menu = exports.verify = exports.common = exports.core = exports.senders = exports.whatsapp = exports.discordVoice = exports.voice = exports.discord = exports.telegram = exports.text = exports.defineBot = exports.define = exports.sdk = exports.DiscordVoice = exports.Platform = exports.Database = exports.Spam = exports.Exif = exports.Function = void 0;
exports.sendRichMessageDraft = exports.sendRichMessage = exports.setMyCommands = exports.classifyError = exports.isConflict = exports.mediaFile = exports.sendReact = exports.answerTap = exports.sendRetry = exports.typing = exports.presence = exports.keyboard = exports.chop = exports.Esc = exports.socmed = exports.generateLink = exports.toTime = exports.TG_UPLOAD_MAX = exports.TG_PHOTO_MAX = exports.example = exports.cap = exports.formatSize = exports.matcher = exports.sizeLimit = exports.bold = exports.esc = exports.formatNumber = exports.spaced = exports.userCard = exports.status = exports.texted = exports.getSpawnEnv = exports.saveStreamToFile = exports.isReadableStream = exports.runFfprobe = exports.runFfmpeg = exports.makeExif = exports.addExif = exports.ffmpeg = exports.toVideo = exports.toPTT = exports.toAudio = exports.resize = exports.fetchWithRetry = exports.fetchViaProxy = exports.proxyFetch = exports.getFetchAgent = exports.createProxyAgent = exports.getProxyAgent = exports.shouldProxy = void 0;
exports.downloadAndSaveMediaMessage = exports.copyNForward = exports.groupStatus = exports.sendPtv = exports.pollResult = exports.sendContact = exports.sendVideoAsSticker = exports.sendAlbum = exports.sendAlbumMessage = exports.sndAlb = exports.sendProgress = exports.sendMessageVerifyV2 = exports.sendMessageVerify = exports.sendMessageModifyV2 = exports.sendMessageModify = exports.serializeM = exports.smsg = exports.AIRichBuilder = exports.stripMd = exports.splitSmart = exports.sanitize = exports.media = exports.download = exports.delay = exports.mention = exports.react = exports.sticker = exports.file = exports.poll = exports.reply = exports.forward = exports.send = exports.ui = exports.md = exports.clock = exports.meter = exports.thumb = exports.attach = exports.clear = exports.watch = exports.actionRow = exports.button = exports.card = void 0;
exports.createPlatform = createPlatform;
// Legacy v1 compatibility layer. This is the old fat root (`@hashanox/sdk` in
// v1.x): Platform, define, runtime, sessions, plugin helpers, tools, WhatsApp
// helpers, and the modern API re-exported for drop-in migration.
//
// New code should import from `@hashanox/sdk` (modern) or `@hashanox/sdk/tools`.
// See docs/legacy.md for the migration guide.
if (process.env.NODE_ENV !== "production") {
    Promise.resolve().then(() => __importStar(require("dotenv/config"))).catch(() => { });
}
const modern = __importStar(require("../sdk/index.js"));
const Func = __importStar(require("./function.js"));
exports.Function = Func;
const Exif = __importStar(require("./exif.js"));
exports.Exif = Exif;
const spam_js_1 = require("./spam.js");
Object.defineProperty(exports, "Spam", { enumerable: true, get: function () { return spam_js_1.Spam; } });
const database_js_1 = require("../lib/database.js");
Object.defineProperty(exports, "Database", { enumerable: true, get: function () { return database_js_1.Database; } });
const platform_class_js_1 = require("./platform-class.js");
Object.defineProperty(exports, "Platform", { enumerable: true, get: function () { return platform_class_js_1.Platform; } });
const discordVoice_js_1 = require("../tools/discordVoice.js");
Object.defineProperty(exports, "DiscordVoice", { enumerable: true, get: function () { return discordVoice_js_1.DiscordVoice; } });
const config_js_1 = require("../sdk/config.js");
Object.defineProperty(exports, "loadConfig", { enumerable: true, get: function () { return config_js_1.loadConfig; } });
const telegram = __importStar(require("./telegram.js"));
exports.telegram = telegram;
const discord = __importStar(require("./discord.js"));
exports.discord = discord;
const voip = __importStar(require("./voip/index.js"));
const authModule = __importStar(require("../lib/auth.js"));
const text = __importStar(require("./text.js"));
exports.text = text;
const core = __importStar(require("./core.js"));
exports.core = core;
const senders = __importStar(require("./senders.js"));
exports.senders = senders;
const whatsapp = __importStar(require("../sdk/whatsapp.js"));
exports.whatsapp = whatsapp;
const define_js_1 = require("./define.js");
Object.defineProperty(exports, "define", { enumerable: true, get: function () { return define_js_1.define; } });
Object.defineProperty(exports, "defineBot", { enumerable: true, get: function () { return define_js_1.defineBot; } });
const runtime = __importStar(require("./runtime.js"));
exports.runtime = runtime;
const sessions = __importStar(require("./sessions.js"));
exports.sessions = sessions;
const session = __importStar(require("./session.js"));
exports.session = session;
const cards = __importStar(require("../tools/cards.js"));
exports.cards = cards;
const verify = __importStar(require("../tools/verify.js"));
exports.verify = verify;
const menu = __importStar(require("../tools/menu.js"));
exports.menu = menu;
const i18n = __importStar(require("../tools/i18n.js"));
exports.i18n = i18n;
const airich = __importStar(require("../tools/airich.js"));
exports.airich = airich;
const antidelete = __importStar(require("../tools/antidelete.js"));
exports.antidelete = antidelete;
const buttons = __importStar(require("../tools/buttons.js"));
exports.buttons = buttons;
const voice = __importStar(require("../tools/voice.js"));
exports.voice = voice;
const discordVoice = __importStar(require("../tools/discordVoice.js"));
exports.discordVoice = discordVoice;
const anti = __importStar(require("../tools/common/anti.js"));
const queue = __importStar(require("../tools/common/queue.js"));
const converter = __importStar(require("../sdk/common/converter.js"));
const cooldown = __importStar(require("../sdk/common/cooldown.js"));
const permission = __importStar(require("../sdk/common/permission.js"));
const proxy = __importStar(require("../sdk/common/proxy.js"));
const configModule = __importStar(require("../sdk/config.js"));
exports.config = configModule;
const contentModule = __importStar(require("../sdk/content.js"));
const storeModule = __importStar(require("../sdk/store.js"));
const cryptoModule = __importStar(require("../sdk/crypto.js"));
const loggerModule = __importStar(require("../sdk/logger.js"));
// Global safety net for unhandled promise rejections (HR-3).
// Kept for legacy users only; the modern root has no import-time side effects.
process.on("unhandledRejection", (reason) => {
    try {
        const msg = reason instanceof Error ? reason.message : String(reason);
        console.error("[SDK] UnhandledRejection: " + msg);
    }
    catch { }
});
const common = { anti, converter, cooldown, permission, proxy, queue };
exports.common = common;
const dcvoice = discordVoice;
exports.dcvoice = dcvoice;
function createPlatform(kind, opts = {}) {
    const k = String(kind || "").toLowerCase();
    if (k === "telegram" || k === "tg")
        return Object.assign({ kind: "telegram" }, telegram);
    if (k === "discord" || k === "dc") {
        if (opts.iconsDir)
            discord.icons(opts.iconsDir);
        return Object.assign({ kind: "discord" }, discord);
    }
    throw new Error("Unknown platform: " + kind + " (use telegram or discord).");
}
// Restore the v1 `Platform.*` static helper attachments for legacy consumers.
const PlatformAny = platform_class_js_1.Platform;
PlatformAny.createPlatform = createPlatform;
PlatformAny.define = define_js_1.define;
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
PlatformAny.scheduler = modern.scheduler;
PlatformAny.content = contentModule;
PlatformAny.store = storeModule;
PlatformAny.crypto = cryptoModule;
PlatformAny.logger = loggerModule;
PlatformAny.antidelete = antidelete;
PlatformAny.buttons = buttons;
PlatformAny.wizard = modern.wizard;
PlatformAny.session = session;
PlatformAny.airich = airich;
PlatformAny.sessions = sessions;
PlatformAny.cards = cards;
PlatformAny.config = configModule;
const sdk = {
    ...modern,
    Platform: platform_class_js_1.Platform,
    define: define_js_1.define,
    defineBot: define_js_1.defineBot,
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
    antidelete,
    buttons,
    session,
    airich,
    sessions,
    cards,
    loadConfig: config_js_1.loadConfig,
    config: configModule,
    content: contentModule,
    store: storeModule,
    crypto: cryptoModule,
    logger: loggerModule,
    dcvoice: discordVoice
};
exports.sdk = sdk;
exports.callFor = voip.callFor;
exports.VoiceCall = voip.VoiceCall;
exports.auth = authModule;
exports.Config = (0, config_js_1.loadConfig)();
var cooldown_js_1 = require("../sdk/common/cooldown.js");
Object.defineProperty(exports, "Cooldown", { enumerable: true, get: function () { return cooldown_js_1.Cooldown; } });
Object.defineProperty(exports, "SpamDetection", { enumerable: true, get: function () { return cooldown_js_1.SpamDetection; } });
var queue_js_1 = require("../tools/common/queue.js");
Object.defineProperty(exports, "Queue", { enumerable: true, get: function () { return queue_js_1.Queue; } });
var anti_js_1 = require("../tools/common/anti.js");
Object.defineProperty(exports, "isLink", { enumerable: true, get: function () { return anti_js_1.isLink; } });
Object.defineProperty(exports, "isVirtex", { enumerable: true, get: function () { return anti_js_1.isVirtex; } });
Object.defineProperty(exports, "extractLinks", { enumerable: true, get: function () { return anti_js_1.extractLinks; } });
Object.defineProperty(exports, "AntiDelete", { enumerable: true, get: function () { return anti_js_1.AntiDelete; } });
var permission_js_1 = require("../sdk/common/permission.js");
Object.defineProperty(exports, "Notifier", { enumerable: true, get: function () { return permission_js_1.Notifier; } });
Object.defineProperty(exports, "getPermission", { enumerable: true, get: function () { return permission_js_1.getPermission; } });
Object.defineProperty(exports, "isOwner", { enumerable: true, get: function () { return permission_js_1.isOwner; } });
Object.defineProperty(exports, "isPremium", { enumerable: true, get: function () { return permission_js_1.isPremium; } });
Object.defineProperty(exports, "isAdmin", { enumerable: true, get: function () { return permission_js_1.isAdmin; } });
Object.defineProperty(exports, "isBotAdmin", { enumerable: true, get: function () { return permission_js_1.isBotAdmin; } });
var proxy_js_1 = require("../sdk/common/proxy.js");
Object.defineProperty(exports, "getProxyUrl", { enumerable: true, get: function () { return proxy_js_1.getProxyUrl; } });
Object.defineProperty(exports, "normalizeProxyUrl", { enumerable: true, get: function () { return proxy_js_1.normalizeProxyUrl; } });
Object.defineProperty(exports, "shouldProxy", { enumerable: true, get: function () { return proxy_js_1.shouldProxy; } });
Object.defineProperty(exports, "getProxyAgent", { enumerable: true, get: function () { return proxy_js_1.getProxyAgent; } });
Object.defineProperty(exports, "createProxyAgent", { enumerable: true, get: function () { return proxy_js_1.createProxyAgent; } });
Object.defineProperty(exports, "getFetchAgent", { enumerable: true, get: function () { return proxy_js_1.getFetchAgent; } });
Object.defineProperty(exports, "proxyFetch", { enumerable: true, get: function () { return proxy_js_1.proxyFetch; } });
Object.defineProperty(exports, "fetchViaProxy", { enumerable: true, get: function () { return proxy_js_1.fetchViaProxy; } });
Object.defineProperty(exports, "fetchWithRetry", { enumerable: true, get: function () { return proxy_js_1.fetchWithRetry; } });
var converter_js_1 = require("../sdk/common/converter.js");
Object.defineProperty(exports, "resize", { enumerable: true, get: function () { return converter_js_1.resize; } });
Object.defineProperty(exports, "toAudio", { enumerable: true, get: function () { return converter_js_1.toAudio; } });
Object.defineProperty(exports, "toPTT", { enumerable: true, get: function () { return converter_js_1.toPTT; } });
Object.defineProperty(exports, "toVideo", { enumerable: true, get: function () { return converter_js_1.toVideo; } });
Object.defineProperty(exports, "ffmpeg", { enumerable: true, get: function () { return converter_js_1.ffmpeg; } });
Object.defineProperty(exports, "addExif", { enumerable: true, get: function () { return converter_js_1.addExif; } });
Object.defineProperty(exports, "makeExif", { enumerable: true, get: function () { return converter_js_1.makeExif; } });
Object.defineProperty(exports, "runFfmpeg", { enumerable: true, get: function () { return converter_js_1.runFfmpeg; } });
Object.defineProperty(exports, "runFfprobe", { enumerable: true, get: function () { return converter_js_1.runFfprobe; } });
Object.defineProperty(exports, "isReadableStream", { enumerable: true, get: function () { return converter_js_1.isReadableStream; } });
Object.defineProperty(exports, "saveStreamToFile", { enumerable: true, get: function () { return converter_js_1.saveStreamToFile; } });
Object.defineProperty(exports, "getSpawnEnv", { enumerable: true, get: function () { return converter_js_1.getSpawnEnv; } });
var core_js_1 = require("./core.js");
Object.defineProperty(exports, "texted", { enumerable: true, get: function () { return core_js_1.texted; } });
Object.defineProperty(exports, "status", { enumerable: true, get: function () { return core_js_1.status; } });
Object.defineProperty(exports, "userCard", { enumerable: true, get: function () { return core_js_1.userCard; } });
Object.defineProperty(exports, "spaced", { enumerable: true, get: function () { return core_js_1.spaced; } });
Object.defineProperty(exports, "formatNumber", { enumerable: true, get: function () { return core_js_1.formatNumber; } });
Object.defineProperty(exports, "esc", { enumerable: true, get: function () { return core_js_1.esc; } });
Object.defineProperty(exports, "bold", { enumerable: true, get: function () { return core_js_1.bold; } });
Object.defineProperty(exports, "sizeLimit", { enumerable: true, get: function () { return core_js_1.sizeLimit; } });
Object.defineProperty(exports, "matcher", { enumerable: true, get: function () { return core_js_1.matcher; } });
Object.defineProperty(exports, "formatSize", { enumerable: true, get: function () { return core_js_1.formatSize; } });
Object.defineProperty(exports, "cap", { enumerable: true, get: function () { return core_js_1.cap; } });
Object.defineProperty(exports, "example", { enumerable: true, get: function () { return core_js_1.example; } });
Object.defineProperty(exports, "TG_PHOTO_MAX", { enumerable: true, get: function () { return core_js_1.TG_PHOTO_MAX; } });
Object.defineProperty(exports, "TG_UPLOAD_MAX", { enumerable: true, get: function () { return core_js_1.TG_UPLOAD_MAX; } });
Object.defineProperty(exports, "toTime", { enumerable: true, get: function () { return core_js_1.toTime; } });
Object.defineProperty(exports, "generateLink", { enumerable: true, get: function () { return core_js_1.generateLink; } });
Object.defineProperty(exports, "socmed", { enumerable: true, get: function () { return core_js_1.socmed; } });
var telegram_js_1 = require("./telegram.js");
Object.defineProperty(exports, "Esc", { enumerable: true, get: function () { return telegram_js_1.Esc; } });
Object.defineProperty(exports, "chop", { enumerable: true, get: function () { return telegram_js_1.chop; } });
Object.defineProperty(exports, "keyboard", { enumerable: true, get: function () { return telegram_js_1.keyboard; } });
Object.defineProperty(exports, "presence", { enumerable: true, get: function () { return telegram_js_1.presence; } });
Object.defineProperty(exports, "typing", { enumerable: true, get: function () { return telegram_js_1.typing; } });
Object.defineProperty(exports, "sendRetry", { enumerable: true, get: function () { return telegram_js_1.sendRetry; } });
Object.defineProperty(exports, "answerTap", { enumerable: true, get: function () { return telegram_js_1.answerTap; } });
Object.defineProperty(exports, "sendReact", { enumerable: true, get: function () { return telegram_js_1.sendReact; } });
Object.defineProperty(exports, "mediaFile", { enumerable: true, get: function () { return telegram_js_1.mediaFile; } });
Object.defineProperty(exports, "isConflict", { enumerable: true, get: function () { return telegram_js_1.isConflict; } });
Object.defineProperty(exports, "classifyError", { enumerable: true, get: function () { return telegram_js_1.classifyError; } });
Object.defineProperty(exports, "setMyCommands", { enumerable: true, get: function () { return telegram_js_1.setMyCommands; } });
Object.defineProperty(exports, "sendRichMessage", { enumerable: true, get: function () { return telegram_js_1.sendRichMessage; } });
Object.defineProperty(exports, "sendRichMessageDraft", { enumerable: true, get: function () { return telegram_js_1.sendRichMessageDraft; } });
var discord_js_1 = require("./discord.js");
Object.defineProperty(exports, "card", { enumerable: true, get: function () { return discord_js_1.card; } });
Object.defineProperty(exports, "button", { enumerable: true, get: function () { return discord_js_1.button; } });
Object.defineProperty(exports, "actionRow", { enumerable: true, get: function () { return discord_js_1.actionRow; } });
Object.defineProperty(exports, "watch", { enumerable: true, get: function () { return discord_js_1.watch; } });
Object.defineProperty(exports, "clear", { enumerable: true, get: function () { return discord_js_1.clear; } });
Object.defineProperty(exports, "attach", { enumerable: true, get: function () { return discord_js_1.attach; } });
Object.defineProperty(exports, "thumb", { enumerable: true, get: function () { return discord_js_1.thumb; } });
Object.defineProperty(exports, "meter", { enumerable: true, get: function () { return discord_js_1.meter; } });
Object.defineProperty(exports, "clock", { enumerable: true, get: function () { return discord_js_1.clock; } });
Object.defineProperty(exports, "md", { enumerable: true, get: function () { return discord_js_1.md; } });
Object.defineProperty(exports, "ui", { enumerable: true, get: function () { return discord_js_1.ui; } });
var whatsapp_js_1 = require("../sdk/whatsapp.js");
Object.defineProperty(exports, "send", { enumerable: true, get: function () { return whatsapp_js_1.send; } });
Object.defineProperty(exports, "forward", { enumerable: true, get: function () { return whatsapp_js_1.forward; } });
Object.defineProperty(exports, "reply", { enumerable: true, get: function () { return whatsapp_js_1.reply; } });
Object.defineProperty(exports, "poll", { enumerable: true, get: function () { return whatsapp_js_1.poll; } });
Object.defineProperty(exports, "file", { enumerable: true, get: function () { return whatsapp_js_1.file; } });
Object.defineProperty(exports, "sticker", { enumerable: true, get: function () { return whatsapp_js_1.sticker; } });
Object.defineProperty(exports, "react", { enumerable: true, get: function () { return whatsapp_js_1.react; } });
Object.defineProperty(exports, "mention", { enumerable: true, get: function () { return whatsapp_js_1.mention; } });
Object.defineProperty(exports, "delay", { enumerable: true, get: function () { return whatsapp_js_1.delay; } });
Object.defineProperty(exports, "download", { enumerable: true, get: function () { return whatsapp_js_1.download; } });
Object.defineProperty(exports, "media", { enumerable: true, get: function () { return whatsapp_js_1.media; } });
var text_js_1 = require("./text.js");
Object.defineProperty(exports, "sanitize", { enumerable: true, get: function () { return text_js_1.sanitize; } });
Object.defineProperty(exports, "splitSmart", { enumerable: true, get: function () { return text_js_1.splitSmart; } });
Object.defineProperty(exports, "stripMd", { enumerable: true, get: function () { return text_js_1.stripMd; } });
var airich_js_1 = require("../tools/airich.js");
Object.defineProperty(exports, "AIRichBuilder", { enumerable: true, get: function () { return airich_js_1.AIRichBuilder; } });
var serialize_js_1 = require("../lib/serialize.js");
Object.defineProperty(exports, "smsg", { enumerable: true, get: function () { return serialize_js_1.smsg; } });
Object.defineProperty(exports, "serializeM", { enumerable: true, get: function () { return serialize_js_1.serializeM; } });
var senders_js_1 = require("./senders.js");
Object.defineProperty(exports, "sendMessageModify", { enumerable: true, get: function () { return senders_js_1.sendMessageModify; } });
Object.defineProperty(exports, "sendMessageModifyV2", { enumerable: true, get: function () { return senders_js_1.sendMessageModifyV2; } });
Object.defineProperty(exports, "sendMessageVerify", { enumerable: true, get: function () { return senders_js_1.sendMessageVerify; } });
Object.defineProperty(exports, "sendMessageVerifyV2", { enumerable: true, get: function () { return senders_js_1.sendMessageVerifyV2; } });
Object.defineProperty(exports, "sendProgress", { enumerable: true, get: function () { return senders_js_1.sendProgress; } });
Object.defineProperty(exports, "sndAlb", { enumerable: true, get: function () { return senders_js_1.sndAlb; } });
Object.defineProperty(exports, "sendAlbumMessage", { enumerable: true, get: function () { return senders_js_1.sendAlbumMessage; } });
Object.defineProperty(exports, "sendAlbum", { enumerable: true, get: function () { return senders_js_1.sendAlbum; } });
Object.defineProperty(exports, "sendVideoAsSticker", { enumerable: true, get: function () { return senders_js_1.sendVideoAsSticker; } });
Object.defineProperty(exports, "sendContact", { enumerable: true, get: function () { return senders_js_1.sendContact; } });
Object.defineProperty(exports, "pollResult", { enumerable: true, get: function () { return senders_js_1.pollResult; } });
Object.defineProperty(exports, "sendPtv", { enumerable: true, get: function () { return senders_js_1.sendPtv; } });
Object.defineProperty(exports, "groupStatus", { enumerable: true, get: function () { return senders_js_1.groupStatus; } });
Object.defineProperty(exports, "copyNForward", { enumerable: true, get: function () { return senders_js_1.copyNForward; } });
Object.defineProperty(exports, "downloadAndSaveMediaMessage", { enumerable: true, get: function () { return senders_js_1.downloadAndSaveMediaMessage; } });
__exportStar(require("../sdk/index.js"), exports);
exports.default = {
    ...modern,
    Function: Func,
    Exif,
    Spam: spam_js_1.Spam,
    Database: database_js_1.Database,
    Platform: platform_class_js_1.Platform,
    DiscordVoice: discordVoice_js_1.DiscordVoice,
    callFor: voip.callFor,
    VoiceCall: voip.VoiceCall,
    define: define_js_1.define,
    createPlatform,
    verify,
    menu,
    runtime,
    i18n,
    antidelete,
    buttons,
    session,
    airich,
    sessions,
    cards,
    common,
    core,
    text,
    telegram,
    discord,
    whatsapp,
    auth: authModule,
    sdk,
    loadConfig: config_js_1.loadConfig,
    Config: exports.Config
};
