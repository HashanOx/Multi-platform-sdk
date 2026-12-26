// Legacy v1 compatibility layer. This is the old fat root (`@hashanox/sdk` in
// v1.x): Platform, define, runtime, sessions, plugin helpers, tools, WhatsApp
// helpers, and the modern API re-exported for drop-in migration.
//
// New code should import from `@hashanox/sdk` (modern) or `@hashanox/sdk/tools`.
// See docs/legacy.md for the migration guide.
if (process.env.NODE_ENV !== "production") {
  import("dotenv/config").catch(() => {});
}

import * as modern from "../sdk/index.js";
import * as Func from "./function.js";
import * as Exif from "./exif.js";
import { Spam } from "./spam.js";
import { Database } from "../lib/database.js";
import { Platform } from "./platform-class.js";
import { DiscordVoice } from "../tools/discordVoice.js";
import { loadConfig } from "../sdk/config.js";
import * as telegram from "./telegram.js";
import * as discord from "./discord.js";
import * as voip from "./voip/index.js";
import * as authModule from "../lib/auth.js";
import * as text from "./text.js";
import * as core from "./core.js";
import * as senders from "./senders.js";
import * as whatsapp from "../sdk/whatsapp.js";
import { define, defineBot } from "./define.js";
import * as runtime from "./runtime.js";
import * as sessions from "./sessions.js";
import * as session from "./session.js";
import * as cards from "../tools/cards.js";
import * as verify from "../tools/verify.js";
import * as menu from "../tools/menu.js";
import * as i18n from "../tools/i18n.js";
import * as airich from "../tools/airich.js";
import * as antidelete from "../tools/antidelete.js";
import * as buttons from "../tools/buttons.js";
import * as voice from "../tools/voice.js";
import * as discordVoice from "../tools/discordVoice.js";
import * as anti from "../tools/common/anti.js";
import * as queue from "../tools/common/queue.js";
import * as converter from "../sdk/common/converter.js";
import * as cooldown from "../sdk/common/cooldown.js";
import * as permission from "../sdk/common/permission.js";
import * as proxy from "../sdk/common/proxy.js";
import * as configModule from "../sdk/config.js";
import * as contentModule from "../sdk/content.js";
import * as storeModule from "../sdk/store.js";
import * as cryptoModule from "../sdk/crypto.js";
import * as loggerModule from "../sdk/logger.js";

// Global safety net for unhandled promise rejections (HR-3).
// Kept for legacy users only; the modern root has no import-time side effects.
process.on("unhandledRejection", (reason: unknown) => {
  try {
    const msg = reason instanceof Error ? reason.message : String(reason);
    console.error("[SDK] UnhandledRejection: " + msg);
  } catch {}
});

const common = { anti, converter, cooldown, permission, proxy, queue };
const dcvoice = discordVoice;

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

// Restore the v1 `Platform.*` static helper attachments for legacy consumers.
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
  antidelete,
  buttons,
  session,
  airich,
  sessions,
  cards,
  loadConfig,
  config: configModule,
  content: contentModule,
  store: storeModule,
  crypto: cryptoModule,
  logger: loggerModule,
  dcvoice: discordVoice
};

export {
  Func as Function,
  Exif,
  Spam,
  Database,
  Platform,
  DiscordVoice,
  sdk,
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
  antidelete,
  buttons,
  session,
  airich,
  sessions,
  cards,
  configModule as config,
  dcvoice,
  loadConfig
};
export const callFor = voip.callFor;
export const VoiceCall = voip.VoiceCall;
export const auth = authModule;
export const Config = loadConfig();
export { Cooldown, SpamDetection } from "../sdk/common/cooldown.js";
export { Queue } from "../tools/common/queue.js";
export { isLink, isVirtex, extractLinks, AntiDelete } from "../tools/common/anti.js";
export {
  Notifier,
  getPermission,
  isOwner,
  isPremium,
  isAdmin,
  isBotAdmin
} from "../sdk/common/permission.js";
export {
  getProxyUrl,
  normalizeProxyUrl,
  shouldProxy,
  getProxyAgent,
  createProxyAgent,
  getFetchAgent,
  proxyFetch,
  fetchViaProxy,
  fetchWithRetry
} from "../sdk/common/proxy.js";
export {
  resize,
  toAudio,
  toPTT,
  toVideo,
  ffmpeg,
  addExif,
  makeExif,
  runFfmpeg,
  runFfprobe,
  isReadableStream,
  saveStreamToFile,
  getSpawnEnv
} from "../sdk/common/converter.js";
export {
  texted,
  status,
  userCard,
  spaced,
  formatNumber,
  esc,
  bold,
  sizeLimit,
  matcher,
  formatSize,
  cap,
  example,
  TG_PHOTO_MAX,
  TG_UPLOAD_MAX,
  toTime,
  generateLink,
  socmed
} from "./core.js";
export {
  Esc,
  chop,
  keyboard,
  presence,
  typing,
  sendRetry,
  answerTap,
  sendReact,
  mediaFile,
  isConflict,
  classifyError,
  setMyCommands,
  sendRichMessage,
  sendRichMessageDraft
} from "./telegram.js";
export { card, button, actionRow, watch, clear, attach, thumb, meter, clock, md, ui } from "./discord.js";
export {
  send,
  forward,
  reply,
  poll,
  file,
  sticker,
  react,
  mention,
  delay,
  download,
  media
} from "../sdk/whatsapp.js";
export { sanitize, splitSmart, stripMd } from "./text.js";
export { AIRichBuilder } from "../tools/airich.js";
export { smsg, serializeM } from "../lib/serialize.js";
export {
  sendMessageModify,
  sendMessageModifyV2,
  sendMessageVerify,
  sendMessageVerifyV2,
  sendProgress,
  sndAlb,
  sendAlbumMessage,
  sendAlbum,
  sendVideoAsSticker,
  sendContact,
  pollResult,
  sendPtv,
  groupStatus,
  copyNForward,
  downloadAndSaveMediaMessage
} from "./senders.js";
export * from "../sdk/index.js";
export type * from "../sdk/index.js";
export type { ConnectionOptions, ConnectionPlugin } from "../lib/connection.js";

export default {
  ...modern,
  Function: Func,
  Exif,
  Spam,
  Database,
  Platform,
  DiscordVoice,
  callFor: voip.callFor,
  VoiceCall: voip.VoiceCall,
  define,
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
  loadConfig,
  Config
};
