import type { WebhookRequest, WebhookResponse } from "./webhook.js";
import type { EncryptionSetting } from "./crypto.js";

/** Platforms implemented by the SDK itself. */
export type BuiltinSessionPlatform = "whatsapp" | "telegram" | "discord";

/**
 * A session platform name. The built-in platforms are `"whatsapp"`,
 * `"telegram"` and `"discord"`; any other lowercase platform name (for
 * example `"slack"`) can be provided with `SessionManager#registerPlatform()`
 * or `customPlatforms` in the session options.
 */
export type SessionPlatform = BuiltinSessionPlatform | (string & {});

export const BUILTIN_PLATFORMS: readonly BuiltinSessionPlatform[] = ["whatsapp", "telegram", "discord"];

/** Platform names are used as directory names, so keep them filesystem-safe. */
export const PLATFORM_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;

export function isBuiltinPlatform(platform: string): platform is BuiltinSessionPlatform {
  return (BUILTIN_PLATFORMS as readonly string[]).includes(platform);
}

export function validatePlatformName(platform: string): boolean {
  return typeof platform === "string" && PLATFORM_NAME_RE.test(platform);
}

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
  /**
   * Proxy URL for this platform connection (`http://`, `https://`, or
   * `socks5://` when `socks-proxy-agent` is installed). Applied to WhatsApp
   * (socket, media upload/download) and Telegram (Bot API + file downloads).
   * Falls back to `HTTPS_PROXY`/`HTTP_PROXY`/`ALL_PROXY` and honors `NO_PROXY`.
   */
  proxy?: string;
  /**
   * Telegram: retry API calls that fail with 429 (rate limit) or 5xx responses
   * (default `true`: 3 retries, at most 60s wait). Pass `false` to disable, or
   * an object of `@grammyjs/auto-retry` options (`maxRetryAttempts`,
   * `maxDelaySeconds`, `rethrowHttpErrors`, `rethrowInternalServerErrors`).
   */
  autoRetry?: boolean | Record<string, unknown>;
  /** Encrypt session data at rest (`true` → SDK_SESSION_KEY env, `{ key }` → explicit, `false` → off). */
  encryption?: EncryptionSetting;
  [key: string]: unknown;
}

/** Creates an adapter for a session. Used for custom platforms and tests. */
export type PlatformAdapterFactory = (
  platform: SessionPlatform,
  sessionId: string,
  accountId: string,
  opts: SessionOptions
) => PlatformAdapter | Promise<PlatformAdapter>;

export interface SessionLockOptions {
  /** Enable the cross-process lock file for active sessions (default `true`). */
  enabled?: boolean;
  /** Steal a lock from a dead PID on the same host (default `true`). */
  stealStale?: boolean;
  /**
   * Treat locks owned by another host as stale after this many milliseconds.
   * Default `0` (never steal another host's lock automatically).
   */
  staleMs?: number;
}

export interface ReconnectPolicy {
  /** Enable automatic recovery after unexpected `failed`/`offline` states (default `true`). */
  enabled?: boolean;
  /** Maximum consecutive reconnect attempts before giving up (default `5`). */
  maxAttempts?: number;
  /** First retry delay in milliseconds; doubles on each attempt (default `1000`). */
  baseDelayMs?: number;
  /** Upper bound for a retry delay (default `30000`). */
  maxDelayMs?: number;
  /** Random jitter fraction applied to each delay, `0`–`1` (default `0.2`). */
  jitter?: number;
}

export interface SessionManagerOptions {
  dir?: string;
  onEvent?: (sessionId: string, event: string, data: unknown) => void;
  /** Encrypt session metadata/auth at rest (`true` → SDK_SESSION_KEY env). */
  encryption?: EncryptionSetting;
  /**
   * Optional adapter factory override (used by the test harness to plug in
   * in-memory adapters instead of real platform connections). It takes
   * precedence over both built-in and custom platform adapters.
   */
  adapterFactory?: PlatformAdapterFactory;
  /**
   * Extra platform adapters keyed by platform name, e.g.
   * `{ slack: (platform, sessionId, accountId, opts) => new SlackAdapter(...) }`.
   * Built-in names (`whatsapp`, `telegram`, `discord`) cannot be redefined here.
   */
  customPlatforms?: Record<string, PlatformAdapterFactory>;
  /** Cross-process lock for active sessions. `true`/omitted enables defaults. */
  lock?: boolean | SessionLockOptions;
  /** Automatic reconnect policy for unexpectedly failed/offline sessions. */
  reconnect?: boolean | ReconnectPolicy;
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
  /** Present on adapters that can receive HTTP webhooks (Telegram, Discord, custom). */
  handleWebhook?(req: WebhookRequest): Promise<WebhookResponse>;
  on(event: string, listener: (data: unknown) => void): void;
  off(event: string, listener: (data: unknown) => void): void;
}

export function qualifySessionId(platform: SessionPlatform, accountId: string): string {
  return `${platform}:${accountId}`;
}

export function parseSessionId(sessionId: string): { platform: SessionPlatform; accountId: string } | null {
  const m = /^([a-z][a-z0-9_-]{0,31}):(.+)$/.exec(String(sessionId));
  if (!m) return null;
  // Reject path traversal and other invalid account ids here, so callers can
  // safely use the parsed accountId in filesystem paths.
  if (!validateAccountId(m[2])) return null;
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
  offline: [
    "starting",
    "connecting",
    "online",
    "reconnecting",
    "stopping",
    "failed",
    "stopped",
    "logged_out"
  ],
  logged_out: ["starting", "connecting", "stopping", "stopped", "failed"],
  failed: ["starting", "connecting", "stopping", "stopped"],
  stopping: ["stopped", "failed"]
};

export function isValidTransition(from: SessionStatus, to: SessionStatus): boolean {
  const allowed = VALID_TRANSITIONS[from];
  return !!allowed && allowed.includes(to);
}
