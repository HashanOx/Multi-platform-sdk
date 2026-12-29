import fs from "node:fs";
import { formatMarkdown, escapeTelegramMarkdownV2 } from "./format.js";
import type { MarkdownFormat } from "./format.js";

/**
 * Unified rich content. Pass a plain string (legacy) or a `UnifiedContent`
 * object to `reply()`, `send()`, `sendMessage()`, broadcast, etc. and each
 * adapter renders it with that platform's native features:
 *
 * - Telegram: sendPhoto/sendVideo/sendDocument/sendAudio/sendSticker/sendPoll + inline keyboards
 * - Discord: embeds (image URLs), inline image attachment embeds, attachments (buffers), components/buttons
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

export interface SelectOption {
  label: string;
  value: string;
  description?: string;
  emoji?: string;
  default?: boolean;
}

export interface UnifiedSelect {
  /** Stable component id (defaults to `select-<index>`). */
  id?: string;
  placeholder?: string;
  options: Array<SelectOption | string>;
  /** Minimum selected values (default 1). */
  min?: number;
  /** Maximum selected values (default 1). */
  max?: number;
  disabled?: boolean;
}

export interface NormalizedSelect {
  id: string;
  placeholder?: string;
  options: SelectOption[];
  min: number;
  max: number;
  disabled?: boolean;
}

export interface UnifiedModalField {
  id: string;
  label: string;
  /** Input type: short text (default), paragraph, number, email or URL. */
  type?: "short" | "paragraph" | "number" | "email" | "url";
  required?: boolean;
  placeholder?: string;
  value?: string;
  minLength?: number;
  maxLength?: number;
}

/** Cross-platform form description (native on Discord, text fallback elsewhere). */
export interface UnifiedModal {
  id?: string;
  title: string;
  fields: UnifiedModalField[];
}

export interface UnifiedPoll {
  question: string;
  options: string[];
  multiple?: boolean;
  anonymous?: boolean;
  /** Discord: poll duration in hours (default 24, max 768). */
  duration?: number;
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
  /** Dropdown/select menus — native on Discord, inline option buttons on Telegram, text fallback on WhatsApp. */
  selects?: UnifiedSelect | UnifiedSelect[];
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
  "selects",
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
  "selects",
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
  selects: NormalizedSelect[];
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
  const toButton = (raw: unknown): ContentButton | null => {
    if (typeof raw === "string") return raw ? { text: raw } : null;
    if (!raw || typeof raw !== "object") return null;
    const b = raw as Record<string, unknown>;
    return {
      ...(b as object),
      text: String(b.text ?? "")
    } as ContentButton;
  };
  const rows = (buttons as unknown[]).map((row) => (Array.isArray(row) ? row : [row]));
  return rows
    .map((row) => (row as unknown[]).map(toButton).filter((b): b is ContentButton => b !== null))
    .map((row) => row.filter((b) => b.text.length > 0 || !!b.url || b.id !== undefined))
    .filter((row) => row.length > 0);
}

/** Truncate to at most `maxBytes` UTF-8 bytes without splitting a code point. */
function truncateUtf8(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text;
  let out = "";
  let bytes = 0;
  for (const ch of text) {
    const n = Buffer.byteLength(ch, "utf8");
    if (bytes + n > maxBytes) break;
    out += ch;
    bytes += n;
  }
  return out;
}

function normalizeSelectOption(option: unknown): SelectOption | null {
  if (typeof option === "string") return { label: option, value: option };
  if (!option || typeof option !== "object") return null;
  const raw = option as Record<string, unknown>;
  const label = String(raw.label ?? raw.text ?? raw.value ?? "").trim();
  const value = String(raw.value ?? raw.label ?? "").trim();
  if (!label || !value) return null;
  return {
    label,
    value,
    ...(raw.description ? { description: String(raw.description) } : {}),
    ...(raw.emoji ? { emoji: String(raw.emoji) } : {}),
    ...(raw.default !== undefined ? { default: !!raw.default } : {})
  };
}

/** Normalize a single select or an array of selects. */
export function normalizeSelects(selects: UnifiedContent["selects"]): NormalizedSelect[] {
  if (!selects) return [];
  const list = Array.isArray(selects) ? selects : [selects];
  const out: NormalizedSelect[] = [];
  for (let index = 0; index < list.length && out.length < 5; index++) {
    const raw = list[index] as UnifiedSelect | null;
    if (!raw || typeof raw !== "object") continue;
    const options = (Array.isArray(raw.options) ? raw.options : [])
      .map(normalizeSelectOption)
      .filter((o): o is SelectOption => !!o)
      .slice(0, 25);
    if (!options.length) continue;
    const minRaw = Number(raw.min);
    const min =
      raw.min !== undefined && raw.min !== null && Number.isFinite(minRaw)
        ? Math.max(0, Math.trunc(minRaw))
        : 1;
    const maxRaw = Number(raw.max);
    const max =
      raw.max !== undefined && raw.max !== null && Number.isFinite(maxRaw)
        ? Math.max(min, Math.max(1, Math.trunc(maxRaw)))
        : Math.max(min, 1);
    out.push({
      id: String(raw.id || `select-${index + 1}`),
      ...(raw.placeholder ? { placeholder: String(raw.placeholder) } : {}),
      options,
      min: Math.min(min, options.length),
      max: Math.min(max, options.length),
      ...(raw.disabled ? { disabled: true } : {})
    });
  }
  return out;
}

const SELECT_CALLBACK_PREFIX = "__s:";
const SELECT_CALLBACK_MAX = 64;

/** `encodeURIComponent` that stays within `maxLen` without splitting an escape or character. */
function encodeWithin(text: string, maxLen: number): string {
  const full = encodeURIComponent(text);
  if (full.length <= maxLen) return full;
  if (maxLen <= 0) return "";
  let out = "";
  for (const ch of text) {
    const enc = encodeURIComponent(ch);
    if (out.length + enc.length > maxLen) break;
    out += enc;
  }
  return out;
}

/**
 * Encode a select option into a compact platform callback id (≤ 64 bytes of
 * encoded data). Long ids/values are truncated at a character boundary so the
 * result always decodes instead of cutting an escape sequence in half.
 */
export function encodeSelectCallback(selectId: string, value: string): string {
  const idText = String(selectId ?? "");
  const valText = String(value ?? "");
  const budget = SELECT_CALLBACK_MAX - SELECT_CALLBACK_PREFIX.length - 1;
  const idFull = encodeURIComponent(idText);
  const valFull = encodeURIComponent(valText);
  if (idFull.length + valFull.length <= budget) {
    return SELECT_CALLBACK_PREFIX + idFull + ":" + valFull;
  }
  // Split the budget, keeping at least half of it for the value when the id is long.
  const id = encodeWithin(idText, Math.min(idFull.length, Math.floor(budget / 2)));
  const val = encodeWithin(valText, Math.max(0, budget - id.length));
  return SELECT_CALLBACK_PREFIX + id + ":" + val;
}

/** Decode a callback id produced by `encodeSelectCallback`. */
export function parseSelectCallback(data: string): { selectId: string; value: string } | null {
  const raw = String(data || "");
  if (!raw.startsWith(SELECT_CALLBACK_PREFIX)) return null;
  const rest = raw.slice(SELECT_CALLBACK_PREFIX.length);
  const index = rest.indexOf(":");
  if (index < 0) return null;
  try {
    return {
      selectId: decodeURIComponent(rest.slice(0, index)),
      value: decodeURIComponent(rest.slice(index + 1))
    };
  } catch {
    return null;
  }
}

/** Select options rendered as plain text (for platforms without native selects). */
export function selectFallbackText(selects: NormalizedSelect[]): string {
  if (!selects.length) return "";
  return selects
    .map((select) => {
      const label = select.placeholder || "Choose an option";
      const rows = select.options.map((o) => `• ${o.emoji ? o.emoji + " " : ""}${o.label}`);
      return `${label}\n${rows.join("\n")}`;
    })
    .join("\n\n");
}

/** Build a Discord modal payload (interaction response type 9). */
export function buildDiscordModal(modal: UnifiedModal): Record<string, unknown> {
  const styles: Record<string, number> = { short: 1, paragraph: 2, number: 1, email: 1, url: 1 };
  const fields = (Array.isArray(modal.fields) ? modal.fields : []).slice(0, 5).filter((f) => f && f.id);
  return {
    custom_id: String(modal.id || "modal").slice(0, 100),
    title: String(modal.title || "Form").slice(0, 45),
    components: fields.map((field) => {
      const hasMin = Number.isFinite(Number(field.minLength));
      const hasMax = Number.isFinite(Number(field.maxLength));
      const minLength = hasMin ? Math.min(4000, Math.max(0, Math.trunc(Number(field.minLength)))) : undefined;
      const maxLength = hasMax ? Math.min(4000, Math.max(1, Math.trunc(Number(field.maxLength)))) : undefined;
      return {
        type: 1,
        components: [
          {
            type: 4,
            custom_id: String(field.id).slice(0, 100),
            label: String(field.label || field.id).slice(0, 45),
            style: styles[String(field.type || "short")] || 1,
            required: field.required !== false,
            ...(field.placeholder ? { placeholder: String(field.placeholder).slice(0, 100) } : {}),
            ...(field.value ? { value: String(field.value).slice(0, 4000) } : {}),
            ...(minLength !== undefined ? { min_length: minLength } : {}),
            ...(maxLength !== undefined
              ? { max_length: minLength !== undefined ? Math.max(maxLength, minLength) : maxLength }
              : {})
          }
        ]
      };
    })
  };
}

function filenameFromSource(source: MediaSource, fallback: string): string {
  if (typeof source === "string") {
    try {
      const clean = source.split(/[?#]/)[0];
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
    return { text: "", caption: "", buttons: [], selects: [], embeds: [], silent: false };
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
    return { text, caption: text, buttons: [], selects: [], embeds: [], silent: false };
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
    selects: normalizeSelects(content.selects),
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
  if (c.replyTo) {
    const replyId = Number(c.replyTo);
    if (Number.isSafeInteger(replyId) && replyId > 0) extra.reply_parameters = { message_id: replyId };
  }
  const inlineKeyboard: Array<Array<Record<string, unknown>>> = c.buttons.map((row) =>
    row.map((b) =>
      b.url
        ? { text: b.text.slice(0, 64), url: b.url }
        : {
            text: b.text.slice(0, 64),
            callback_data: truncateUtf8(String(b.id ?? b.text), 64)
          }
    )
  );
  for (const select of c.selects) {
    for (const option of select.options) {
      inlineKeyboard.push([
        {
          text: `${option.emoji ? option.emoji + " " : ""}${option.label}`.slice(0, 64),
          callback_data: encodeSelectCallback(select.id || "select", option.value)
        }
      ]);
    }
  }
  if (inlineKeyboard.length) extra.reply_markup = { inline_keyboard: inlineKeyboard };
  const fallback = c.embeds.length ? embedToText(c.embeds) : "";
  const fb = fallback
    ? c.parseMode === "MarkdownV2"
      ? escapeTelegramMarkdownV2(fallback)
      : c.parseMode === "HTML"
        ? fallback.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        : fallback
    : "";
  let messageText = c.text;
  if (fb) messageText = messageText ? messageText + "\n\n" + fb : fb;
  const caption = fb ? (c.caption ? c.caption + "\n\n" + fb : fb) : c.caption;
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
      question: String(c.poll.question ?? "").slice(0, 300),
      options: (Array.isArray(c.poll.options) ? c.poll.options : [])
        .slice(0, 10)
        .map((option) => String(option ?? "").slice(0, 100)),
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
  poll?: Record<string, unknown>;
  components?: Array<Record<string, unknown>>;
  files?: Array<{ attachment: Buffer; name: string }>;
  flags?: number;
}

const DISCORD_MEDIA_EXTENSIONS: Record<MediaKind, string> = {
  image: ".png",
  video: ".mp4",
  document: ".bin",
  audio: ".mp3",
  sticker: ".png"
};

function bufferImageExtension(buffer: Buffer): string | null {
  if (
    buffer.length >= 8 &&
    buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return ".png";
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return ".jpg";
  if (buffer.length >= 6 && buffer.subarray(0, 4).toString("ascii") === "GIF8") return ".gif";
  if (
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
    buffer.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return ".webp";
  }
  if (buffer.length >= 2 && buffer[0] === 0x42 && buffer[1] === 0x4d) return ".bmp";
  return null;
}

function discordFilename(name: string | undefined, kind: MediaKind, buffer?: Buffer): string {
  const base = String(name || "")
    .split(/[\\/]/)
    .pop()!
    .trim()
    .replace(/\s+/g, "_")
    .replace(/[^A-Za-z0-9._-]/g, "_");
  let clean = base && base !== "file" && base !== kind ? base : kind;
  if (!/\.[A-Za-z0-9]{2,5}$/.test(clean)) {
    const sniffed = (kind === "image" || kind === "sticker") && buffer ? bufferImageExtension(buffer) : null;
    clean += sniffed || DISCORD_MEDIA_EXTENSIONS[kind];
  }
  return clean.slice(0, 120);
}

export function buildDiscordContent(c: NormalizedContent): DiscordPayload {
  const payload: DiscordPayload = {};
  let content = c.media ? c.caption : c.text;
  const embeds: Array<Record<string, unknown>> = [];
  const files: Array<{ attachment: Buffer; name: string }> = [];

  if (c.media) {
    const resolved = resolveMediaBuffer(c.media.source);
    if (resolved.buffer) {
      const filename = discordFilename(resolved.filename, c.media.kind, resolved.buffer);
      files.push({ attachment: resolved.buffer, name: filename });
      if (c.media.kind === "image" || c.media.kind === "sticker") {
        // Reference the uploaded buffer from an embed so Discord renders it
        // inline as an image instead of showing a downloadable attachment.
        embeds.push({ image: { url: "attachment://" + filename } });
      }
    } else if (resolved.url) {
      if (c.media.kind === "image") {
        embeds.push({ image: { url: resolved.url } });
      } else {
        content = (content ? content + "\n" : "") + resolved.url;
      }
    }
  }

  if (c.poll) {
    const question = String(c.poll.question || "")
      .trim()
      .slice(0, 300);
    const options = (c.poll.options || [])
      .map((option) => String(option || "").trim())
      .filter(Boolean)
      .slice(0, 10);
    if (question && options.length) {
      // discord.js expects PollData (camelCase) for gateway sends; the adapter
      // converts it to the raw snake_case REST shape for webhook requests.
      const duration = Number(c.poll.duration);
      payload.poll = {
        question: { text: question },
        answers: options.map((text) => ({ text: text.slice(0, 55) })),
        duration: Number.isFinite(duration) && duration > 0 ? Math.min(768, Math.floor(duration)) : 24,
        allowMultiselect: !!c.poll.multiple,
        layoutType: 1
      };
      // Avoid repeating the poll question as the message body.
      if (content && content.trim() === question) content = "";
    } else {
      const lines = [`📊 **${c.poll.question}**`, ...c.poll.options.map((o) => `• ${o}`)];
      content = (content ? content + "\n" : "") + lines.join("\n");
    }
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

  const componentRows: Array<Record<string, unknown>> = [];
  if (c.buttons.length) {
    const styleMap: Record<string, number> = { primary: 1, secondary: 2, success: 3, danger: 4 };
    for (const row of c.buttons.slice(0, 5)) {
      componentRows.push({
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
      });
    }
  }
  for (const select of c.selects) {
    if (componentRows.length >= 5) break;
    const min = Math.max(0, Math.min(select.min ?? 1, select.options.length));
    const max = Math.max(min, Math.min(select.max ?? 1, select.options.length));
    componentRows.push({
      type: 1,
      components: [
        {
          type: 3, // STRING_SELECT
          custom_id: String(select.id || "select").slice(0, 100),
          ...(select.placeholder ? { placeholder: String(select.placeholder).slice(0, 150) } : {}),
          min_values: min,
          max_values: max,
          ...(select.disabled ? { disabled: true } : {}),
          options: select.options.slice(0, 25).map((option) => ({
            label: String(option.label).slice(0, 100),
            value: String(option.value).slice(0, 100),
            ...(option.description ? { description: String(option.description).slice(0, 100) } : {}),
            ...(option.emoji ? { emoji: option.emoji } : {}),
            ...(option.default ? { default: true } : {})
          }))
        }
      ]
    });
  }
  if (componentRows.length) payload.components = componentRows.slice(0, 5);
  return payload;
}

// ---------------------------------------------------------------------------
// WhatsApp
// ---------------------------------------------------------------------------

function whatsappMedia(source: MediaSource): unknown {
  const resolved = resolveMediaBuffer(source);
  if (resolved.buffer) return resolved.buffer;
  // Baileys' sendMessage expects `{ url }` for remote media — a bare string
  // reaches its stream parser and throws ("Cannot use 'in' operator ...").
  if (resolved.url) return { url: resolved.url };
  throw new Error("Invalid media source");
}

/** Generic WhatsApp button input shared by unified content and WA.buttons(). */
export interface WhatsAppActionButton {
  text: string;
  id?: string;
  url?: string;
  copy?: string;
  call?: string;
  rawName?: string;
  rawParams?: string;
}

export interface WhatsAppActionRow {
  id: string;
  title: string;
  description?: string;
}

export interface WhatsAppActionSection {
  title?: string;
  rows: WhatsAppActionRow[];
}

export interface WhatsAppActionSelect {
  id?: string;
  placeholder?: string;
  options: Array<{ label: string; value: string; description?: string; emoji?: string }>;
}

export interface WhatsAppActionMedia {
  image?: unknown;
  video?: unknown;
  gif?: boolean;
  title?: string;
  location?: { lat?: number; lng?: number; latitude?: number; longitude?: number; lon?: number };
}

export interface WhatsAppActionPayloadOptions {
  text?: string;
  footer?: string | null;
  buttons?: WhatsAppActionButton[];
  /** Pre-built list sections (low-level WA.buttons() sections/rows input). */
  listSections?: WhatsAppActionSection[];
  selects?: WhatsAppActionSelect[];
  media?: WhatsAppActionMedia | null;
  flow?: { messageParamsJson?: string };
  /** Extra fallback content (e.g. formatted embeds) included in the message body. */
  fallbackText?: string;
}

function whatsappInteractiveHeader(media: WhatsAppActionMedia): Record<string, unknown> {
  const header: Record<string, unknown> = {};
  if (media.title) header.title = String(media.title);
  if (media.location) {
    const loc = media.location;
    header.location = {
      degreesLatitude: Number(loc.lat ?? loc.latitude),
      degreesLongitude: Number(loc.lng ?? loc.lon ?? loc.longitude)
    };
    return header;
  }
  let src: unknown = media.video || media.image;
  if (!src) throw new Error("media needs { image } or { video }.");
  if (typeof src === "string" && /^https?:\/\//.test(src)) src = { url: src };
  if (media.video) header.video = src;
  else header.image = src;
  return header;
}

/**
 * Single WhatsApp action-message builder: sends a native `list` when selects
 * or list sections are present (WhatsApp Web/iPhone hide single_select), and a
 * native-flow `interactive` message for quick replies / CTA buttons. Baileys
 * `sock.sendMessage()` turns this into the message plus required binary nodes.
 */
export function buildWhatsAppActionPayload(
  opts: WhatsAppActionPayloadOptions
): Record<string, unknown> | null {
  const quick: Array<Record<string, unknown>> = [];
  const cta: Array<Record<string, unknown>> = [];
  const ctaText: string[] = [];
  const raw: Array<Record<string, unknown>> = [];
  for (const button of opts.buttons || []) {
    if (!button) continue;
    if (button.rawName) {
      raw.push({
        name: String(button.rawName),
        ...(button.rawParams !== undefined ? { buttonParamsJson: String(button.rawParams) } : {})
      });
      continue;
    }
    const label = String(button.text || button.id || button.url || "");
    if (button.url) {
      cta.push({ type: "cta_url", text: label || String(button.url), url: String(button.url) });
      ctaText.push(`${label || button.url}: ${button.url}`);
      continue;
    }
    if (button.copy) {
      cta.push({ type: "cta_copy", text: label || "Copy", code: String(button.copy) });
      ctaText.push(`${label || button.copy}: ${button.copy}`);
      continue;
    }
    if (button.call) {
      const phone = String(button.call).replace(/\D/g, "");
      cta.push({ type: "cta_call", text: label || "Call", phoneNumber: phone });
      ctaText.push(`${label || button.call}: ${button.call}`);
      continue;
    }
    const id = String(button.id ?? label);
    quick.push({ type: "quick_reply", id, text: label || id });
  }

  // Build list rows from explicit sections and selects. Lists are capped at
  // 10 rows total, measured across all sections.
  const selectSections: WhatsAppActionSection[] = [];
  let remainingRows = 10;
  const pushSection = (title: string | undefined, rows: WhatsAppActionRow[]) => {
    if (remainingRows <= 0) return;
    const kept = rows
      .slice(0, remainingRows)
      .map((row) => ({
        id: String(row.id).slice(0, 200),
        title: String(row.title || row.id).slice(0, 24),
        ...(row.description ? { description: String(row.description).slice(0, 72) } : {})
      }))
      .filter((row) => row.id && row.title);
    if (!kept.length) return;
    remainingRows -= kept.length;
    selectSections.push({ ...(title ? { title: String(title).slice(0, 24) } : {}), rows: kept });
  };
  for (const section of opts.listSections || []) {
    pushSection(section.title, section.rows || []);
  }
  for (const select of opts.selects || []) {
    const rows: WhatsAppActionRow[] = (select.options || []).slice(0, remainingRows).map((option) => ({
      id: encodeSelectCallback(select.id || "select", option.value),
      title: `${option.emoji ? option.emoji + " " : ""}${option.label}`,
      ...(option.description ? { description: option.description } : {})
    }));
    pushSection(select.placeholder || "Options", rows);
  }

  const baseBody = [String(opts.text ?? ""), String(opts.fallbackText || "")].filter(Boolean).join("\n\n");

  // Native list message for selects/sections without media or raw flows.
  if (selectSections.length && !opts.media && !raw.length) {
    const sections = selectSections.slice();
    if (quick.length && remainingRows > 0) {
      sections.push({
        title: "Actions",
        rows: quick.slice(0, remainingRows).map((button) => ({
          id: String(button.id).slice(0, 200),
          title: String(button.text).slice(0, 24)
        }))
      });
    }
    const body = [baseBody, ...ctaText].filter(Boolean).join("\n\n");
    return {
      list: {
        title: String(selectSections[0]?.title || "Choose an option").slice(0, 60),
        body: body || "Choose an option:",
        buttonText: "Choose an option",
        ...(opts.footer ? { footer: String(opts.footer) } : {}),
        sections
      }
    };
  }

  let body = baseBody;
  const buttonsOut: Array<Record<string, unknown>> = [];
  if (quick.length) {
    buttonsOut.push(...quick.slice(0, 10));
    if (cta.length) {
      const fallback = ctaText.join("\n");
      body = body ? body + "\n" + fallback : fallback;
    }
    if (raw.length) buttonsOut.push(...raw.slice(0, Math.max(0, 10 - buttonsOut.length)));
  } else if (cta.length) {
    buttonsOut.push(...cta.slice(0, 3));
    if (raw.length && buttonsOut.length < 3) {
      buttonsOut.push(...raw.slice(0, 3 - buttonsOut.length));
    }
  } else if (raw.length) {
    buttonsOut.push(...raw.slice(0, 10));
  }
  if (selectSections.length) {
    const listSections = selectSections.map((section) => ({
      ...(section.title ? { title: section.title } : {}),
      rows: section.rows
    }));
    buttonsOut.push({
      type: "single_select",
      title: String(selectSections[0]?.title || "Choose an option"),
      sections: listSections
    });
  }
  if (!buttonsOut.length) return null;

  const nativeFlow: Record<string, unknown> = { buttons: buttonsOut };
  if (opts.flow?.messageParamsJson) nativeFlow.messageParamsJson = opts.flow.messageParamsJson;
  return {
    interactive: {
      ...(body ? { body } : {}),
      ...(opts.footer ? { footer: String(opts.footer) } : {}),
      ...(opts.media ? { header: whatsappInteractiveHeader(opts.media) } : {}),
      nativeFlow
    }
  };
}

export function buildWhatsAppContent(c: NormalizedContent): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const embedFallback = c.embeds.length ? embedToText(c.embeds) : "";
  const selectFallback = selectFallbackText(c.selects);
  const fallbackParts = [embedFallback, selectFallback].filter(Boolean);
  const withFallback = (text: string): string => {
    if (!fallbackParts.length) return text;
    return text ? text + "\n\n" + fallbackParts.join("\n\n") : fallbackParts.join("\n\n");
  };
  if (c.poll) {
    const pollValues = (Array.isArray(c.poll.options) ? c.poll.options : [])
      .map((option) => String(option ?? "").slice(0, 100))
      .filter(Boolean)
      .slice(0, 12);
    return {
      poll: {
        name: String(c.poll.question ?? "").slice(0, 300),
        values: pollValues,
        selectableCount: c.poll.multiple ? pollValues.length : 1
      }
    };
  }
  if (c.media) {
    const kind = c.media.kind === "sticker" ? "sticker" : c.media.kind;
    if ((c.media.kind === "image" || c.media.kind === "video") && c.buttons.length && !c.selects.length) {
      const actions = buildWhatsAppActionPayload({
        text: c.caption || c.text || "",
        buttons: c.buttons
          .flat()
          .filter((b) => b && b.text)
          .map((b) => ({ text: b.text, id: b.id, url: b.url })),
        media: { [kind]: whatsappMedia(c.media.source) },
        fallbackText: embedFallback
      });
      if (actions) return actions;
    }
    out[kind] = whatsappMedia(c.media.source);
    if (c.media.kind === "document" && c.media.filename) {
      out.fileName = c.media.filename;
    }
    const caption = withFallback(c.caption || c.text);
    if (caption) out.caption = caption;
    if (c.buttons.length) {
      // Media types without an interactive header (audio/sticker/document) and
      // select+media messages fall back to appending labels to the caption.
      const inline = c.buttons.map((row) => row.map((b) => b.text).join(" | ")).join("\n");
      out.caption = (out.caption ? String(out.caption) + "\n" : "") + inline;
    }
    return out;
  }
  const actions = buildWhatsAppActionPayload({
    text: c.text || c.caption || "",
    buttons: c.buttons
      .flat()
      .filter((b) => b && b.text)
      .map((b) => ({ text: b.text, id: b.id, url: b.url })),
    selects: c.selects.map((select) => ({
      id: select.id,
      placeholder: select.placeholder,
      options: select.options
    })),
    fallbackText: embedFallback
  });
  if (actions) return actions;
  out.text = withFallback(c.text || c.caption || "");
  return out;
}
