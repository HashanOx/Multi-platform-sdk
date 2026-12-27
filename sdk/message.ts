import type { SessionPlatform } from "./session-types.js";
import type { UnifiedActions } from "./actions.js";
import type { Interaction, InteractionFields } from "./interactions.js";
import type { UnifiedModal } from "./content.js";

/** A command already parsed by the platform (e.g. a Discord slash command). */
export interface PreParsedCommand {
  name: string;
  args: string[];
  /** Named option values from structured interactions (Discord slash options). */
  named?: Record<string, unknown>;
}

export type IncomingMediaKind = "image" | "video" | "document" | "audio" | "sticker";

/** Media metadata extracted from an incoming message. */
export interface IncomingMedia {
  kind: IncomingMediaKind;
  mime?: string;
  filename?: string;
  size?: number;
  /** Platform file id (Telegram file_id, Discord attachment id, ...). */
  id?: string;
  url?: string;
}

export interface DownloadedMedia {
  buffer: Buffer;
  mime?: string;
  filename?: string;
}

/**
 * A platform-independent incoming message emitted by every adapter.
 * Emitted as the `message` event on adapters, SessionManager and HashanBot.
 */
export interface IncomingMessage extends UnifiedActions {
  platform: SessionPlatform;
  sessionId: string;
  accountId: string;
  chat: {
    id: string;
    type: "private" | "group" | "channel";
    name?: string;
  };
  sender: {
    id: string;
    name: string;
    username?: string;
  };
  message: {
    id: string;
    text: string;
    timestamp: number;
  };
  /** Pre-parsed commands (Discord slash/component interactions) bypass the prefix parser. */
  command?: PreParsedCommand;
  /** Unified interaction carried by this message (buttons, selects, modal submits). */
  interaction?: Interaction;
  /** Present when the platform supports opening a modal/form (Discord gateway). */
  showModal?: (modal: UnifiedModal) => Promise<unknown>;
  /** Incoming media metadata (when the message carries an attachment). */
  media?: IncomingMedia;
  /** Download the incoming media as a Buffer (null when there is none). */
  download?: () => Promise<DownloadedMedia | null>;
  raw: unknown;
}

/** Minimal shape an adapter needs to fill in; ids/session info are added by the caller. */
export type IncomingMessageFields = Omit<
  IncomingMessage,
  "platform" | "sessionId" | "accountId" | "interaction"
> & {
  interaction?: InteractionFields;
};

/** Extract plain text from the content shapes that `sendMessage` accepts. */
export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (content == null) return "";
  if (typeof content === "object") {
    const c = content as Record<string, unknown>;
    if (typeof c.markdown === "string") return c.markdown;
    if (typeof c.text === "string") return c.text;
    if (typeof c.caption === "string") return c.caption;
  }
  try {
    return String(content);
  } catch {
    return "";
  }
}

/** Convert a chat type from platform-specific names to the unified union. */
export function chatTypeOf(type: unknown): "private" | "group" | "channel" {
  const t = String(type || "").toLowerCase();
  if (t === "private" || t === "dm" || t === "direct") return "private";
  if (t === "channel" || t === "newsletter" || t === "announcement") return "channel";
  return "group";
}
