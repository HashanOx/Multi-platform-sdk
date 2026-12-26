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
export declare class InteractionRouter {
    private routes;
    private waiters;
    on(kind: InteractionKind, id: string | RegExp, handler: InteractionHandler): this;
    onButton(id: string | RegExp, handler: InteractionHandler): this;
    onSelect(id: string | RegExp, handler: InteractionHandler): this;
    onSubmit(id: string | RegExp, handler: InteractionHandler): this;
    /** Remove routes matching kind/id (and optionally a specific handler). */
    off(kind?: InteractionKind, id?: string | RegExp, handler?: InteractionHandler): this;
    clear(): this;
    /** Number of registered routes. */
    get size(): number;
    /**
     * Wait for the next matching interaction (component collector). Resolves with
     * the raw interaction before route handlers run.
     */
    waitFor(kind: InteractionKind, id?: string | RegExp, options?: InteractionWaitOptions): Promise<Interaction>;
    /** Dispatch an interaction to a matching waiter or route. */
    handle(interaction: Interaction): Promise<InteractionHandleResult>;
}
export declare function createInteractionRouter(): InteractionRouter;
