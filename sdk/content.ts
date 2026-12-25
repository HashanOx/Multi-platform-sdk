import fs from "node:fs";
import { formatMarkdown, escapeTelegramMarkdownV2 } from "./format.js";
import type { MarkdownFormat } from "./format.js";

/**
 * Unified rich content. Pass a plain string (legacy) or a `UnifiedContent`
 * object to `reply()`, `send()`, `sendMessage()`, broadcast, etc. and each
 * adapter renders it with that platform's native features:
 *
 * - Telegram: sendPhoto/sendVideo/sendDocument/sendAudio/sendSticker/sendPoll + inline keyboards
 * - Discord: embeds (image URLs), attachments (buffers), components/buttons
 * - WhatsApp: media messages, native polls, reply buttons
 */

export type MediaKind = "image" | "video" | "document" | "audio" | "sticker";

export type MediaSource =
  string | Buffer | { url?: string; path?: string; buffer?: Buffer; filename?: string };

export interface ContentButton {
  /** Stable id / callback data (defaults to the button text). */
  id?: string;
  text: string;
  /** Link button when set. */
  url?: string;
  style?: "primary" | "secondary" | "success" | "danger";
}

export interface UnifiedPoll {
  question: string;
  options: string[];
  multiple?: boolean;
  anonymous?: boolean;
}

export interface UnifiedEmbedField {
  name: string;
  value: string;
  inline?: boolean;
}

/** Rich embed (rendered natively on Discord; text fallback on Telegram/WhatsApp). */
export interface UnifiedEmbed {
  title?: string;
  description?: string;
  url?: string;
  color?: number | string;
  fields?: UnifiedEmbedField[];
  image?: string;
  thumbnail?: string;
  footer?: string;
  author?: string | { name: string; url?: string; icon_url?: string };
  timestamp?: string | number | Date;
}

export interface UnifiedContent {
  /** Plain text message. */
  text?: string;
  /** Markdown (GitHub-style) — formatted per platform automatically. */
  markdown?: string;
  /** Force a Telegram parse mode (`"none"` sends raw text). */
  parseMode?: "MarkdownV2" | "HTML" | "Markdown" | "none";
  /** Caption for media messages (falls back to text/markdown). */
  caption?: string;
  image?: MediaSource;
  video?: MediaSource;
  document?: MediaSource;
  audio?: MediaSource;
  sticker?: MediaSource;
  /** Buttons — flat array (one per row) or an array of rows. */
  buttons?: ContentButton[] | ContentButton[][];
  poll?: UnifiedPoll;
  /** Embed(s) — native Discord embeds, text fallback elsewhere. */
  embed?: UnifiedEmbed | UnifiedEmbed[];
  /** Quote/reply to a message id (boolean `true` = the incoming message). */
  replyTo?: string | boolean;
  /** Send without notification sound. */
  silent?: boolean;
}

const UNIFIED_KEYS = new Set([
  "text",
  "markdown",
  "parseMode",
  "caption",
  "image",
  "video",
  "document",
  "audio",
  "sticker",
  "buttons",
  "poll",
  "embed",
  "replyTo",
  "silent"
]);

const CONTENT_KEYS = [
  "text",
  "markdown",
  "caption",
  "image",
  "video",
  "document",
  "audio",
  "sticker",
  "buttons",
  "poll",
  "embed"
];

/** True when `content` is a `UnifiedContent` object (and not platform-raw). */
export function isUnifiedContent(content: unknown): content is UnifiedContent {
  if (!content || typeof content !== "object" || Buffer.isBuffer(content) || Array.isArray(content))
    return false;
  const keys = Object.keys(content as Record<string, unknown>);
  if (!keys.length) return false;
  if (!keys.every((k) => UNIFIED_KEYS.has(k))) return false;
  return keys.some((k) => CONTENT_KEYS.includes(k));
}

export interface NormalizedContent {
  text: string;
  caption: string;
  media?: { kind: MediaKind; source: MediaSource; filename?: string };
  buttons: ContentButton[][];
  poll?: UnifiedPoll;
  embeds: UnifiedEmbed[];
  replyTo?: string;
  silent: boolean;
  parseMode?: string;
}

function normalizeEmbeds(embed: UnifiedContent["embed"]): UnifiedEmbed[] {
  if (!embed) return [];
  const list = Array.isArray(embed) ? embed : [embed];
  return list.filter((e) => e && typeof e === "object").slice(0, 10);
}

function embedToText(embeds: UnifiedEmbed[]): string {
  const parts: string[] = [];
  for (const e of embeds) {
    const lines: string[] = [];
    if (e.title) lines.push(e.title);
    if (e.description) lines.push(e.description);
    for (const f of e.fields || []) {
      if (!f) continue;
      lines.push(String(f.name || "") + ": " + String(f.value || ""));
    }
    if (e.footer) lines.push(e.footer);
    if (e.url) lines.push(e.url);
    if (lines.length) parts.push(lines.join("\n"));
  }
  return parts.join("\n\n");
}

function embedColor(color: number | string | undefined): number | undefined {
  if (typeof color === "number" && Number.isFinite(color)) return color;
  if (typeof color === "string") {
    const hex = color.replace(/^#/, "").trim();
    if (/^[0-9a-f]{6}$/i.test(hex)) return parseInt(hex, 16);
  }
  return undefined;
}

function normalizeButtons(buttons: UnifiedContent["buttons"]): ContentButton[][] {
  if (!Array.isArray(buttons) || !buttons.length) return [];
  const rows = (buttons as unknown[]).map((row) => (Array.isArray(row) ? row : [row]));
  return rows
    .map((row) => (row as ContentButton[]).filter(Boolean).map((b) => ({ ...b, text: String(b.text ?? "") })))
    .filter((row) => row.length > 0);
}

function filenameFromSource(source: MediaSource, fallback: string): string {
  if (typeof source === "string") {
    try {
      const clean = source.split("?")[0];
      const base = clean.substring(clean.lastIndexOf("/") + 1);
      if (base && base.includes(".")) return base;
    } catch {}
  } else if (source && typeof source === "object" && !Buffer.isBuffer(source)) {
    if (source.filename) return source.filename;
    if (source.path) {
      const base = String(source.path).split(/[\\/]/).pop();
      if (base) return base;
    }
  }
  return fallback;
}

/** Best-effort human text for logs, outboxes and previews. */
export function unifiedText(content: unknown, platform: MarkdownFormat | string = "plain"): string {
  if (typeof content === "string") return content;
  if (!content || typeof content !== "object") return String(content ?? "");
  if (!isUnifiedContent(content)) {
    const c = content as Record<string, unknown>;
    if (typeof c.text === "string") return c.text;
    if (typeof c.caption === "string") return c.caption;
    return "";
  }
  if (typeof content.markdown === "string") return formatMarkdown(content.markdown, platform);
  if (typeof content.text === "string") return content.text;
  if (typeof content.caption === "string") return content.caption;
  if (content.poll) return content.poll.question;
  if (content.embed) {
    const t = embedToText(normalizeEmbeds(content.embed));
    if (t) return t;
  }
  for (const kind of ["image", "video", "document", "audio", "sticker"] as const) {
    if (content[kind] !== undefined) return `[${kind}]`;
  }
  return "";
}

/** Normalize legacy strings and unified objects into one internal shape. */
export function normalizeContent(content: unknown, platform: string): NormalizedContent {
  if (content == null) {
    return { text: "", caption: "", buttons: [], embeds: [], silent: false };
  }
  if (typeof content !== "object" || !isUnifiedContent(content)) {
    const c = content as Record<string, unknown> | null;
    const text =
      typeof content === "string"
        ? content
        : typeof c?.text === "string"
          ? c.text
          : typeof c?.caption === "string"
            ? c.caption
            : String(content);
    return { text, caption: text, buttons: [], embeds: [], silent: false };
  }
  const fmt = platform as MarkdownFormat;
  let text = "";
  let formattedMarkdown = false;
  const rawMarkdown = platform === "telegram" && content.parseMode === "none";
  if (typeof content.markdown === "string") {
    if (rawMarkdown) {
      text = content.markdown;
    } else {
      text = formatMarkdown(content.markdown, fmt);
      formattedMarkdown = true;
    }
  } else if (typeof content.text === "string") {
    text = content.text;
  }
  let caption: string;
  if (typeof content.caption === "string") caption = content.caption;
  else caption = text;

  const mediaKinds: MediaKind[] = ["image", "video", "document", "audio", "sticker"];
  let media: NormalizedContent["media"];
  for (const kind of mediaKinds) {
    const src = (content as Record<string, unknown>)[kind];
    if (src !== undefined && src !== null) {
      media = { kind, source: src as MediaSource, filename: filenameFromSource(src as MediaSource, kind) };
      break;
    }
  }

  let parseMode: string | undefined;
  if (platform === "telegram") {
    if (content.parseMode === "none") parseMode = undefined;
    else if (content.parseMode) parseMode = content.parseMode;
    else if (formattedMarkdown) parseMode = "MarkdownV2";
  }

  return {
    text,
    caption,
    ...(media ? { media } : {}),
    buttons: normalizeButtons(content.buttons),
    embeds: normalizeEmbeds(content.embed),
    ...(content.poll ? { poll: content.poll } : {}),
    ...(typeof content.replyTo === "string" ? { replyTo: content.replyTo } : {}),
    silent: !!content.silent,
    ...(parseMode ? { parseMode } : {})
  };
}

/** Read a media source into a URL string or Buffer (for adapters that upload bytes). */
export function resolveMediaBuffer(source: MediaSource): { buffer?: Buffer; url?: string; filename: string } {
  if (Buffer.isBuffer(source)) return { buffer: source, filename: "file" };
  if (typeof source === "string") return { url: source, filename: filenameFromSource(source, "file") };
  if (source.buffer) return { buffer: source.buffer, filename: source.filename || "file" };
  if (source.path) {
    const buf = fs.readFileSync(source.path);
    return { buffer: buf, filename: source.filename || filenameFromSource(source, "file") };
  }
  if (source.url) return { url: source.url, filename: source.filename || filenameFromSource(source, "file") };
  throw new Error("Invalid media source");
}

// ---------------------------------------------------------------------------
// Telegram
// ---------------------------------------------------------------------------

export interface TelegramPayload {
  method:
    "sendMessage" | "sendPhoto" | "sendVideo" | "sendDocument" | "sendAudio" | "sendSticker" | "sendPoll";
  chatId: string;
  text?: string;
  media?: MediaSource;
  filename?: string;
  caption?: string;
  question?: string;
  options?: string[];
  extra: Record<string, unknown>;
}

export function buildTelegramContent(chatId: string, c: NormalizedContent): TelegramPayload {
  const extra: Record<string, unknown> = {};
  if (c.parseMode && c.parseMode !== "none") extra.parse_mode = c.parseMode;
  if (c.silent) extra.disable_notification = true;
  if (c.replyTo) extra.reply_parameters = { message_id: Number(c.replyTo) };
  if (c.buttons.length) {
    extra.reply_markup = {
      inline_keyboard: c.buttons.map((row) =>
        row.map((b) =>
          b.url
            ? { text: b.text.slice(0, 64), url: b.url }
            : { text: b.text.slice(0, 64), callback_data: String(b.id ?? b.text).slice(0, 64) }
        )
      )
    };
  }
  const fallback = c.embeds.length ? embedToText(c.embeds) : "";
  let messageText = c.text;
  if (fallback) {
    const fb =
      c.parseMode === "MarkdownV2"
        ? escapeTelegramMarkdownV2(fallback)
        : c.parseMode === "HTML"
          ? fallback.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
          : fallback;
    messageText = messageText ? messageText + "\n\n" + fb : fb;
  }
  const caption = c.caption && fallback && !c.text ? c.caption + "\n\n" + fallback : c.caption;
  if (c.poll) {
    const pollExtra: Record<string, unknown> = {
      ...extra,
      is_anonymous: c.poll.anonymous !== false,
      allows_multiple_answers: !!c.poll.multiple
    };
    // Telegram's sendPoll has no top-level parse_mode parameter.
    delete pollExtra.parse_mode;
    return {
      method: "sendPoll",
      chatId,
      question: c.poll.question,
      options: c.poll.options,
      extra: pollExtra
    };
  }
  if (c.media) {
    const map: Record<MediaKind, TelegramPayload["method"]> = {
      image: "sendPhoto",
      video: "sendVideo",
      document: "sendDocument",
      audio: "sendAudio",
      sticker: "sendSticker"
    };
    const payload: TelegramPayload = {
      method: map[c.media.kind],
      chatId,
      media: c.media.source,
      filename: c.media.filename,
      caption,
      extra
    };
    return payload;
  }
  return { method: "sendMessage", chatId, text: messageText, extra };
}

// ---------------------------------------------------------------------------
// Discord
// ---------------------------------------------------------------------------

export interface DiscordPayload {
  content?: string;
  embeds?: Array<Record<string, unknown>>;
  components?: Array<Record<string, unknown>>;
  files?: Array<{ attachment: Buffer; name: string }>;
  flags?: number;
}

export function buildDiscordContent(c: NormalizedContent): DiscordPayload {
  const payload: DiscordPayload = {};
  let content = c.media ? c.caption : c.text;
  const embeds: Array<Record<string, unknown>> = [];
  const files: Array<{ attachment: Buffer; name: string }> = [];

  if (c.media) {
    const resolved = resolveMediaBuffer(c.media.source);
    if (resolved.buffer) {
      files.push({ attachment: resolved.buffer, name: resolved.filename });
    } else if (resolved.url) {
      if (c.media.kind === "image") {
        embeds.push({ image: { url: resolved.url } });
      } else {
        content = (content ? content + "\n" : "") + resolved.url;
      }
    }
  }

  if (c.poll) {
    const lines = [`📊 **${c.poll.question}**`, ...c.poll.options.map((o) => `• ${o}`)];
    content = (content ? content + "\n" : "") + lines.join("\n");
  }

  for (const e of c.embeds) {
    const embed: Record<string, unknown> = {};
    if (e.title) embed.title = String(e.title).slice(0, 256);
    if (e.description) embed.description = String(e.description).slice(0, 4096);
    if (e.url) embed.url = String(e.url);
    const color = embedColor(e.color);
    if (color !== undefined) embed.color = color;
    if (Array.isArray(e.fields) && e.fields.length) {
      embed.fields = e.fields.slice(0, 25).map((f) => ({
        name: String(f.name || "").slice(0, 256),
        value: String(f.value || "").slice(0, 1024),
        inline: !!f.inline
      }));
    }
    if (e.image) embed.image = { url: String(e.image) };
    if (e.thumbnail) embed.thumbnail = { url: String(e.thumbnail) };
    if (e.footer) embed.footer = { text: String(e.footer).slice(0, 2048) };
    if (e.author) {
      embed.author = typeof e.author === "string" ? { name: String(e.author).slice(0, 256) } : e.author;
    }
    if (e.timestamp !== undefined) {
      const d = e.timestamp instanceof Date ? e.timestamp : new Date(e.timestamp);
      if (!Number.isNaN(d.getTime())) embed.timestamp = d.toISOString();
    }
    embeds.push(embed);
  }

  if (content) payload.content = content.slice(0, 2000);
  if (embeds.length) payload.embeds = embeds.slice(0, 10);
  if (files.length) payload.files = files;
  if (c.silent) payload.flags = 1 << 12; // SUPPRESS_NOTIFICATIONS

  if (c.buttons.length) {
    const styleMap: Record<string, number> = { primary: 1, secondary: 2, success: 3, danger: 4 };
    payload.components = c.buttons.slice(0, 5).map((row) => ({
      type: 1, // ACTION_ROW
      components: row.slice(0, 5).map((b) =>
        b.url
          ? { type: 2, style: 5, label: b.text.slice(0, 80), url: b.url }
          : {
              type: 2,
              style: styleMap[b.style || "primary"] || 1,
              label: b.text.slice(0, 80),
              custom_id: String(b.id ?? b.text).slice(0, 100)
            }
      )
    }));
  }
  return payload;
}

// ---------------------------------------------------------------------------
// WhatsApp
// ---------------------------------------------------------------------------

function whatsappMedia(source: MediaSource): unknown {
  const resolved = resolveMediaBuffer(source);
  if (resolved.buffer) return resolved.buffer;
  return resolved.url;
}

export function buildWhatsAppContent(c: NormalizedContent): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const embedFallback = c.embeds.length ? embedToText(c.embeds) : "";
  const withEmbed = (text: string): string =>
    embedFallback ? (text ? text + "\n\n" + embedFallback : embedFallback) : text;
  if (c.poll) {
    return {
      poll: {
        name: c.poll.question,
        values: c.poll.options,
        selectableCount: c.poll.multiple ? c.poll.options.length : 1
      }
    };
  }
  if (c.media) {
    const kind = c.media.kind === "sticker" ? "sticker" : c.media.kind;
    out[kind] = whatsappMedia(c.media.source);
    if (c.media.kind === "document" && c.media.filename) {
      out.fileName = c.media.filename;
    }
    const caption = withEmbed(c.caption || c.text);
    if (caption) out.caption = caption;
    if (c.buttons.length) {
      // WhatsApp media messages cannot carry reply buttons — append them as text.
      const inline = c.buttons.map((row) => row.map((b) => b.text).join(" | ")).join("\n");
      out.caption = (out.caption ? String(out.caption) + "\n" : "") + inline;
    }
    return out;
  }
  if (c.buttons.length) {
    out.text = withEmbed(c.text || c.caption || "");
    out.footer = "";
    out.buttons = c.buttons
      .flat()
      .slice(0, 3)
      .map((b) => ({
        buttonId: String(b.id ?? b.text).slice(0, 64),
        buttonText: { displayText: b.text.slice(0, 20) },
        type: 1,
        ...(b.url ? { url: b.url } : {})
      }));
    return out;
  }
  out.text = withEmbed(c.text || c.caption || "");
  return out;
}
