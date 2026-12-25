/**
 * Unified markdown formatter.
 *
 * Write one message in standard (GitHub-style) markdown and render it in each
 * platform's native dialect:
 *
 *   **bold**  *italic*  ~~strike~~  `code`  [label](url)  # heading  ```fences```
 *
 * Target dialects:
 *  - whatsapp: *bold* _italic_ ~strike~ `code` (links become "label (url)")
 *  - telegram: MarkdownV2 (reserved characters escaped, links stay [label](url))
 *  - discord:  **bold** _italic_ ~~strike~~ `code` (links become "label (url)")
 *  - plain:    formatting stripped, links become "label (url)"
 */
export type MarkdownFormat = "whatsapp" | "telegram" | "discord" | "plain";
export declare function normalizeMarkdownFormat(target: unknown): MarkdownFormat;
/** Escape plain text for Telegram MarkdownV2. */
export declare function escapeTelegramMarkdownV2(text: unknown): string;
/**
 * Convert standard markdown to a platform's native dialect.
 *
 * ```js
 * formatMarkdown("Hello **world** — [docs](https://example.com)", "whatsapp")
 * // "Hello *world* — docs (https://example.com)"
 * formatMarkdown("Hello **world**!", "telegram")
 * // "Hello *world*\\!"
 * ```
 */
export declare function formatMarkdown(input: unknown, target?: unknown): string;
/** Alias for `formatMarkdown`. */
export declare const markdown: typeof formatMarkdown;
/** Build a formatter bound to one platform: `const fmt = formatFor("telegram")`. */
export declare function formatFor(platform: unknown): (input: unknown) => string;
