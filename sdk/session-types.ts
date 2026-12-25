import type { WebhookRequest, WebhookResponse } from "./webhook.js";
import type { EncryptionSetting } from "./crypto.js";

export type SessionPlatform = "whatsapp" | "telegram" | "discord";

export type SessionStatus =
  | "stopped"
  | "starting"
  | "connecting"
  | "awaiting_auth"
  | "online"
  | "reconnecting"
  | "offline"
  | "logged_out"
  | "failed"
  | "stopping";

export interface SessionInfo {
  sessionId: string;
  platform: SessionPlatform;
  accountId: string;
  status: SessionStatus;
  updatedAt: number;
  error?: string;
}

export interface SessionOptions {
  platform?: SessionPlatform;
  accountId: string;
  dir?: string;
  token?: string;
  pairing?: { state?: boolean; number?: string; code?: string };
  session_dir?: string;
  online?: boolean;
  presence?: boolean | Record<string, unknown>;
  prefix?: string;
  /** Encrypt session data at rest (`true` → SDK_SESSION_KEY env, `{ key }` → explicit, `false` → off). */
  encryption?: EncryptionSetting;
  [key: string]: unknown;
}

export interface SessionManagerOptions {
  dir?: string;
  onEvent?: (sessionId: string, event: string, data: unknown) => void;
  /** Encrypt session metadata/auth at rest (`true` → SDK_SESSION_KEY env). */
  encryption?: EncryptionSetting;
  /**
   * Optional custom adapter factory (used by the test harness to plug in
   * in-memory adapters instead of real platform connections).
   */
  adapterFactory?: (
    platform: SessionPlatform,
    sessionId: string,
    accountId: string,
    opts: SessionOptions
  ) => PlatformAdapter;
}

export interface PlatformAdapter {
  readonly platform: SessionPlatform;
  readonly sessionId: string;
  readonly accountId: string;
  readonly status: SessionStatus;
  initialize(): Promise<void>;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  destroy(): Promise<void>;
  sendMessage(chatId: string, content: unknown, opts?: unknown): Promise<unknown>;
  getCapabilities(): string[];
  /** Optional admin check used by `botAdminOnly` command gates. */
  isBotAdmin?(chatId: string, raw?: unknown): Promise<boolean>;
  /** Present on adapters that can receive HTTP webhooks (Telegram, Discord). */
  handleWebhook?(req: WebhookRequest): Promise<WebhookResponse>;
  on(event: string, listener: (data: unknown) => void): void;
  off(event: string, listener: (data: unknown) => void): void;
}

export function qualifySessionId(platform: SessionPlatform, accountId: string): string {
  return `${platform}:${accountId}`;
}

export function parseSessionId(sessionId: string): { platform: SessionPlatform; accountId: string } | null {
  const m = /^(whatsapp|telegram|discord):(.+)$/.exec(String(sessionId));
  if (!m) return null;
  return { platform: m[1] as SessionPlatform, accountId: m[2] };
}

export function validateAccountId(accountId: string): boolean {
  if (!accountId || typeof accountId !== "string") return false;
  if (accountId.length < 1 || accountId.length > 128) return false;
  if (accountId === "." || accountId === "..") return false;
  // Allow alphanumeric, dash, underscore, dot only
  return /^[A-Za-z0-9._-]+$/.test(accountId);
}

export const VALID_TRANSITIONS: Record<SessionStatus, SessionStatus[]> = {
  stopped: ["starting", "connecting", "stopping", "failed"],
  starting: ["connecting", "awaiting_auth", "online", "stopping", "failed", "stopped"],
  connecting: ["online", "awaiting_auth", "reconnecting", "stopping", "failed", "stopped", "logged_out"],
  awaiting_auth: ["online", "failed", "stopping", "stopped", "logged_out", "connecting"],
  online: ["reconnecting", "offline", "stopping", "failed", "logged_out"],
  reconnecting: ["online", "offline", "stopping", "failed", "stopped", "logged_out"],
  offline: ["starting", "connecting", "online", "stopping", "failed", "stopped", "logged_out"],
  logged_out: ["starting", "connecting", "stopping", "stopped", "failed"],
  failed: ["starting", "connecting", "stopping", "stopped"],
  stopping: ["stopped", "failed"]
};

export function isValidTransition(from: SessionStatus, to: SessionStatus): boolean {
  const allowed = VALID_TRANSITIONS[from];
  return !!allowed && allowed.includes(to);
}
