import type { SessionPlatform } from "./session-types.js";
import type { UnifiedModal } from "./content.js";

export type InteractionKind = "button" | "select" | "submit";

export interface InteractionChat {
  id: string;
  type: "private" | "group" | "channel";
  name?: string;
}

export interface InteractionSender {
  id: string;
  name: string;
  username?: string;
}

/** Platform-independent interactive component event (button, select menu or modal submit). */
export interface InteractionFields {
  kind: InteractionKind;
  /** Component/callback id (button id, select custom id or modal custom id). */
  id: string;
  chat: InteractionChat;
  sender: InteractionSender;
  /** Message the interaction belongs to, when the platform provides one. */
  messageId?: string;
  /** Convenience value for buttons and single selects. */
  value?: string;
  /** Selected values for select menus. */
  values?: string[];
  /** Submitted modal fields (`custom_id` → value). */
  fields?: Record<string, string>;
  reply: (content: unknown, opts?: unknown) => Promise<unknown>;
  send: (content: unknown, opts?: unknown) => Promise<unknown>;
  edit: (content: unknown, opts?: unknown) => Promise<unknown>;
  delete: (messageId?: string) => Promise<unknown>;
  /** Open a modal/form when the platform supports it (Discord gateway). */
  showModal?: (modal: UnifiedModal) => Promise<unknown>;
  raw?: unknown;
}

export interface Interaction extends InteractionFields {
  platform: SessionPlatform;
  sessionId: string;
  accountId: string;
}

export type InteractionHandler = (interaction: Interaction) => unknown | Promise<unknown>;

export interface InteractionRoute {
  kind: InteractionKind;
  id: string | RegExp;
  handler: InteractionHandler;
}

export interface InteractionWaitOptions {
  /** Timeout in ms (default 60_000; 0 disables the timeout). */
  timeoutMs?: number;
  /** Additional predicate; the first matching interaction resolves the waiter. */
  filter?: (interaction: Interaction) => boolean;
}

export interface InteractionHandleResult {
  matched: boolean;
  result?: unknown;
  error?: Error;
}

function matchesId(pattern: string | RegExp, value: string): boolean {
  if (pattern instanceof RegExp) {
    try {
      pattern.lastIndex = 0;
      return pattern.test(value);
    } catch {
      return false;
    }
  }
  return pattern === "*" || pattern === value;
}

interface Waiter {
  kind: InteractionKind;
  id: string | RegExp;
  filter?: (interaction: Interaction) => boolean;
  resolve: (interaction: Interaction) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}

/**
 * Small router/collector for unified interactions emitted by every adapter.
 *
 * ```js
 * bot.interactions
 *   .onButton("confirm", async (i) => i.edit("Confirmed"))
 *   .onSelect("menu", async (i) => i.reply(`Selected: ${i.values.join(", ")}`))
 *   .onSubmit("feedback", async (i) => i.reply(`Thanks ${i.fields.name}!`));
 * ```
 */
export class InteractionRouter {
  private routes: InteractionRoute[] = [];
  private waiters: Waiter[] = [];

  on(kind: InteractionKind, id: string | RegExp, handler: InteractionHandler): this {
    if (typeof handler !== "function") throw new Error("Interaction handler must be a function");
    this.routes.push({ kind, id, handler });
    return this;
  }

  onButton(id: string | RegExp, handler: InteractionHandler): this {
    return this.on("button", id, handler);
  }

  onSelect(id: string | RegExp, handler: InteractionHandler): this {
    return this.on("select", id, handler);
  }

  onSubmit(id: string | RegExp, handler: InteractionHandler): this {
    return this.on("submit", id, handler);
  }

  /** Remove routes matching kind/id (and optionally a specific handler). */
  off(kind?: InteractionKind, id?: string | RegExp, handler?: InteractionHandler): this {
    this.routes = this.routes.filter(
      (r) => !((!kind || r.kind === kind) && (!id || r.id === id) && (!handler || r.handler === handler))
    );
    return this;
  }

  clear(): this {
    this.routes = [];
    for (const waiter of this.waiters) {
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.reject(new Error("Interaction router cleared"));
    }
    this.waiters = [];
    return this;
  }

  /** Number of registered routes. */
  get size(): number {
    return this.routes.length;
  }

  /**
   * Wait for the next matching interaction (component collector). Resolves with
   * the raw interaction before route handlers run.
   */
  waitFor(
    kind: InteractionKind,
    id: string | RegExp = "*",
    options: InteractionWaitOptions = {}
  ): Promise<Interaction> {
    return new Promise<Interaction>((resolve, reject) => {
      const waiter: Waiter = {
        kind,
        id,
        filter: options.filter,
        resolve,
        reject
      };
      const timeoutMs = options.timeoutMs === undefined ? 60_000 : Number(options.timeoutMs);
      if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
        waiter.timer = setTimeout(() => {
          this.waiters = this.waiters.filter((w) => w !== waiter);
          reject(new Error(`Timed out waiting for ${kind} interaction (${String(id)})`));
        }, timeoutMs);
        if (typeof (waiter.timer as any).unref === "function") (waiter.timer as any).unref();
      }
      this.waiters.push(waiter);
    });
  }

  /** Dispatch an interaction to a matching waiter or route. */
  async handle(interaction: Interaction): Promise<InteractionHandleResult> {
    if (!interaction || !interaction.kind || interaction.id === undefined) {
      return { matched: false };
    }
    for (let i = 0; i < this.waiters.length; i++) {
      const waiter = this.waiters[i];
      if (waiter.kind !== interaction.kind) continue;
      if (!matchesId(waiter.id, interaction.id)) continue;
      if (waiter.filter) {
        try {
          if (!waiter.filter(interaction)) continue;
        } catch {
          continue;
        }
      }
      this.waiters.splice(i, 1);
      if (waiter.timer) clearTimeout(waiter.timer);
      waiter.resolve(interaction);
      return { matched: true };
    }
    for (const route of this.routes) {
      if (route.kind !== interaction.kind) continue;
      if (!matchesId(route.id, interaction.id)) continue;
      try {
        const result = await route.handler(interaction);
        return { matched: true, result };
      } catch (error) {
        return {
          matched: true,
          error: error instanceof Error ? error : new Error(String(error))
        };
      }
    }
    return { matched: false };
  }
}

export function createInteractionRouter(): InteractionRouter {
  return new InteractionRouter();
}
