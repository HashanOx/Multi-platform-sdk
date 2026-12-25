if (process.env.NODE_ENV !== "production") {
  import("dotenv/config").catch(() => {});
}
import fs from "node:fs";
import path from "node:path";
import * as Func from "./function.js";
import * as Exif from "./exif.js";
import { Spam } from "./spam.js";
import { Database } from "./database.js";
import { Platform } from "../sdk/platform-class.js";
import { DiscordVoice } from "../sdk/discordVoice.js";
import { loadConfig } from "../sdk/config.js";
import * as sdk from "../sdk/index.js";
import * as voip from "./voip/index.js";
import * as authModule from "./auth.js";

// Global safety net for unhandled promise rejections (HR-3).
// Prevents silent failures in async event handlers across all platforms.
process.on("unhandledRejection", (reason: unknown) => {
  try {
    const msg = reason instanceof Error ? reason.message : String(reason);
    console.error("[SDK] UnhandledRejection: " + msg);
  } catch {}
});
export {
  Func as Function,
  Exif,
  Spam,
  Database,
  Platform,
  DiscordVoice,
  sdk
};
export const callFor = voip.callFor;
export const VoiceCall = voip.VoiceCall;
export const define = sdk.define;
export const createPlatform = sdk.createPlatform;
export const verify = sdk.verify;
export const menu = sdk.menu;
export const runtime = sdk.runtime;
export const i18n = sdk.i18n;
export const scheduler = sdk.scheduler;
export const antidelete = sdk.antidelete;
export const buttons = sdk.buttons;
export const wizard = sdk.wizard;
export const session = sdk.session;
export const airich = sdk.airich;
export const sessions = sdk.sessions;
export const cards = sdk.cards;
export const common = sdk.common;
export const core = sdk.core;
export const text = sdk.text;
export const telegram = sdk.telegram;
export const discord = sdk.discord;
export const whatsapp = sdk.whatsapp;
export { Cooldown, SpamDetection } from "../sdk/common/cooldown.js";
export { Queue } from "../sdk/common/queue.js";
export { isLink, isVirtex, extractLinks, AntiDelete } from "../sdk/common/anti.js";
export { Notifier, getPermission, isOwner, isPremium, isAdmin, isBotAdmin } from "../sdk/common/permission.js";
export { getProxyUrl, normalizeProxyUrl, shouldProxy, getProxyAgent, createProxyAgent, getFetchAgent, proxyFetch } from "../sdk/common/proxy.js";
export { resize, toAudio, toPTT, toVideo, ffmpeg, addExif, makeExif, runFfmpeg, runFfprobe, isReadableStream, saveStreamToFile, getSpawnEnv } from "../sdk/common/converter.js";
export { texted, status, userCard, spaced, formatNumber, esc, bold, sizeLimit, matcher, formatSize, cap, example, TG_PHOTO_MAX, TG_UPLOAD_MAX, toTime, generateLink, socmed } from "../sdk/core.js";
export { Esc, chop, keyboard, presence, typing, sendRetry, answerTap, sendReact, mediaFile, isConflict, classifyError, setMyCommands, sendRichMessage, sendRichMessageDraft } from "../sdk/telegram.js";
export { card, button, actionRow, watch, clear, attach, thumb, meter, clock, md } from "../sdk/discord.js";
export { send, forward, reply, poll, file, sticker, react, mention, delay, download, media } from "../sdk/whatsapp.js";
export { sanitize, splitSmart, stripMd } from "../sdk/text.js";
export { AIRichBuilder } from "../sdk/airich.js";
export { ui } from "../sdk/discord.js";
export { defineBot } from "../sdk/define.js";
export { smsg, serializeM } from "./serialize.js";
export { sendMessageModify, sendMessageModifyV2, sendMessageVerify, sendMessageVerifyV2, sendProgress, sndAlb, sendAlbumMessage, sendAlbum, sendVideoAsSticker, sendContact, pollResult, sendPtv, groupStatus, copyNForward, downloadAndSaveMediaMessage } from "../sdk/senders.js";
export const auth = authModule;
export { SessionManager, createSessionManager } from "../sdk/session-manager.js";
export { AkanoBot, createBot } from "../sdk/bot.js";
export { CommandRegistry, createCommandRegistry, CommandLoader, createCommandLoader } from "../sdk/commands/index.js";
export { toSyncCommands, toTelegramCommands, toDiscordCommands, isSyncableCommand } from "../sdk/commands/sync.js";
export { Logger, createLogger, silentLogger } from "../sdk/logger.js";
export { PersistentStore, openStore } from "../sdk/store.js";
export { isEncrypted, encryptString, decryptString, encryptJSON, decryptJSON, resolveEncryptionKey } from "../sdk/crypto.js";
export { isUnifiedContent, unifiedText, normalizeContent, buildTelegramContent, buildDiscordContent, buildWhatsAppContent } from "../sdk/content.js";
export { SDK_VERSION } from "../sdk/version.js";
export { textOf, chatTypeOf } from "../sdk/message.js";
export { formatMarkdown, markdown, formatFor, escapeTelegramMarkdownV2, normalizeMarkdownFormat } from "../sdk/format.js";
export { WebhookServer, createWebhookServer, verifyDiscordSignature } from "../sdk/webhook.js";
export { BroadcastEngine, createBroadcastEngine, isOptOutMessage, optOutKey } from "../sdk/broadcast.js";
export { TestBot, createTestBot, MemoryAdapter, createMemoryAdapter } from "../sdk/testing.js";
export { scheduleTyping } from "../sdk/actions.js";
export * as message from "../sdk/message.js";
export { loadConfig } from "../sdk/config.js";
export * as senders from "../sdk/senders.js";
export const Config = loadConfig();
export type * from "../sdk/index.js";
export type { ConnectionOptions, ConnectionPlugin } from "./connection.js";
export default {
  Function: Func,
  Exif,
  Spam,
  Database,
  Platform,
  DiscordVoice,
  callFor: voip.callFor,
  VoiceCall: voip.VoiceCall,
  define: sdk.define,
  createPlatform: sdk.createPlatform,
  verify: sdk.verify,
  menu: sdk.menu,
  runtime: sdk.runtime,
  i18n: sdk.i18n,
  scheduler: sdk.scheduler,
  antidelete: sdk.antidelete,
  buttons: sdk.buttons,
  wizard: sdk.wizard,
  session: sdk.session,
  airich: sdk.airich,
  sessions: sdk.sessions,
  cards: sdk.cards,
  auth: authModule,
  sdk,
  SessionManager: sdk.SessionManager,
  createSessionManager: sdk.createSessionManager,
  AkanoBot: sdk.AkanoBot,
  createBot: sdk.createBot,
  CommandRegistry: sdk.CommandRegistry,
  createCommandRegistry: sdk.createCommandRegistry,
  CommandLoader: sdk.CommandLoader,
  createCommandLoader: sdk.createCommandLoader,
  formatMarkdown: sdk.formatMarkdown,
  markdown: sdk.markdown,
  formatFor: sdk.formatFor,
  WebhookServer: sdk.WebhookServer,
  createWebhookServer: sdk.createWebhookServer,
  verifyDiscordSignature: sdk.verifyDiscordSignature,
  BroadcastEngine: sdk.BroadcastEngine,
  createBroadcastEngine: sdk.createBroadcastEngine,
  TestBot: sdk.TestBot,
  createTestBot: sdk.createTestBot,
  MemoryAdapter: sdk.MemoryAdapter,
  createMemoryAdapter: sdk.createMemoryAdapter,
  PersistentStore: sdk.PersistentStore,
  Logger: sdk.Logger,
  createLogger: sdk.createLogger,
  SDK_VERSION: sdk.SDK_VERSION,
  content: sdk.content,
  loadConfig,
  Config: loadConfig()
};
