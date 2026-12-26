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
export type MediaSource = string | Buffer | {
    url?: string;
    path?: string;
    buffer?: Buffer;
    filename?: string;
};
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
    author?: string | {
        name: string;
        url?: string;
        icon_url?: string;
    };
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
/** True when `content` is a `UnifiedContent` object (and not platform-raw). */
export declare function isUnifiedContent(content: unknown): content is UnifiedContent;
export interface NormalizedContent {
    text: string;
    caption: string;
    media?: {
        kind: MediaKind;
        source: MediaSource;
        filename?: string;
    };
    buttons: ContentButton[][];
    selects: NormalizedSelect[];
    poll?: UnifiedPoll;
    embeds: UnifiedEmbed[];
    replyTo?: string;
    silent: boolean;
    parseMode?: string;
}
/** Normalize a single select or an array of selects. */
export declare function normalizeSelects(selects: UnifiedContent["selects"]): NormalizedSelect[];
/**
 * Encode a select option into a compact platform callback id (≤ 64 bytes of
 * encoded data). Long ids/values are truncated at a character boundary so the
 * result always decodes instead of cutting an escape sequence in half.
 */
export declare function encodeSelectCallback(selectId: string, value: string): string;
/** Decode a callback id produced by `encodeSelectCallback`. */
export declare function parseSelectCallback(data: string): {
    selectId: string;
    value: string;
} | null;
/** Select options rendered as plain text (for platforms without native selects). */
export declare function selectFallbackText(selects: NormalizedSelect[]): string;
/** Build a Discord modal payload (interaction response type 9). */
export declare function buildDiscordModal(modal: UnifiedModal): Record<string, unknown>;
/** Best-effort human text for logs, outboxes and previews. */
export declare function unifiedText(content: unknown, platform?: MarkdownFormat | string): string;
/** Normalize legacy strings and unified objects into one internal shape. */
export declare function normalizeContent(content: unknown, platform: string): NormalizedContent;
/** Read a media source into a URL string or Buffer (for adapters that upload bytes). */
export declare function resolveMediaBuffer(source: MediaSource): {
    buffer?: Buffer;
    url?: string;
    filename: string;
};
export interface TelegramPayload {
    method: "sendMessage" | "sendPhoto" | "sendVideo" | "sendDocument" | "sendAudio" | "sendSticker" | "sendPoll";
    chatId: string;
    text?: string;
    media?: MediaSource;
    filename?: string;
    caption?: string;
    question?: string;
    options?: string[];
    extra: Record<string, unknown>;
}
export declare function buildTelegramContent(chatId: string, c: NormalizedContent): TelegramPayload;
export interface DiscordPayload {
    content?: string;
    embeds?: Array<Record<string, unknown>>;
    components?: Array<Record<string, unknown>>;
    files?: Array<{
        attachment: Buffer;
        name: string;
    }>;
    flags?: number;
}
export declare function buildDiscordContent(c: NormalizedContent): DiscordPayload;
export declare function buildWhatsAppContent(c: NormalizedContent): Record<string, unknown>;
