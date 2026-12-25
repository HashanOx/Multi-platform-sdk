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
    poll?: UnifiedPoll;
    embeds: UnifiedEmbed[];
    replyTo?: string;
    silent: boolean;
    parseMode?: string;
}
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
