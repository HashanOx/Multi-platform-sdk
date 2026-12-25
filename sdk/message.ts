import type { SessionPlatform } from "./session-types.js";
import type { UnifiedActions } from "./actions.js";

/** A command already parsed by the platform (e.g. a Discord slash command). */
export interface PreParsedCommand {
  name: string;
  args: string[];
}

/**
 * A platform-independent incoming message emitted by every adapter.
 * Emitted as the `message` event on adapters, SessionManager and AkanoBot.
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
  raw: unknown;
}

/** Minimal shape an adapter needs to fill in; ids/session info are added by the caller. */
export type IncomingMessageFields = Omit<IncomingMessage, "platform" | "sessionId" | "accountId">;

/** Extract plain text from the content shapes that `sendMessage` accepts. */
export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (content == null) return "";
  if (typeof content === "object") {
    const c = content as Record<string, unknown>;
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
