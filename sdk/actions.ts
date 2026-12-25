/**
 * Unified cross-platform message actions.
 *
 * Every normalized incoming message exposes the same action surface no matter
 * which platform it arrived on. Implementations are best-effort: platforms
 * that cannot do an action resolve to `undefined` instead of throwing.
 */
export interface UnifiedActions {
  /** Reply to the incoming message (quoted where the platform supports it). */
  reply(content: unknown, opts?: unknown): Promise<unknown>;
  /** Send a message to the same chat. */
  send(content: unknown, opts?: unknown): Promise<unknown>;
  /**
   * Edit a previously sent message. With no id, edits the last message the bot
   * sent to this chat (the result of `reply`/`send`); an id can be passed as
   * `edit(content, "msgId")` or `edit(content, { messageId })`.
   */
  edit(content: unknown, opts?: unknown): Promise<unknown>;
  /** Delete the incoming message, or another message by id. */
  delete(messageId?: string): Promise<unknown>;
  /** React to the incoming message with an emoji. */
  react(emoji: string): Promise<unknown>;
  /**
   * Show a typing indicator in the chat. When `durationMs` is given the
   * indicator is refreshed until the time elapses (the returned object has a
   * `stop()` method).
   */
  typing(durationMs?: number): Promise<unknown>;
  /** Mark the incoming message as read (best-effort; no-op where unsupported). */
  read(): Promise<unknown>;
  /** Forward the incoming message to another chat. */
  forward(chatId: string): Promise<unknown>;
}

/**
 * Repeatedly call `send` every `intervalMs` until `durationMs` has elapsed.
 * Timers are `unref()`ed so they never keep the process alive. Returns a handle
 * with `stop()`, or `null` when `durationMs` is not a positive number.
 */
export function scheduleTyping(
  send: () => Promise<unknown> | unknown,
  durationMs = 0,
  intervalMs = 4000
): { stop: () => void } | null {
  if (!durationMs || durationMs <= 0) return null;
  let stopped = false;
  const fire = () => {
    if (stopped) return;
    try {
      const r = send();
      if (r && typeof (r as Promise<unknown>).catch === "function") {
        (r as Promise<unknown>).catch(() => {});
      }
    } catch {}
  };
  const timer = setInterval(fire, Math.max(50, intervalMs));
  if (typeof (timer as any).unref === "function") (timer as any).unref();
  const end = setTimeout(() => {
    stopped = true;
    clearInterval(timer);
  }, durationMs);
  if (typeof (end as any).unref === "function") (end as any).unref();
  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      clearTimeout(end);
    }
  };
}
