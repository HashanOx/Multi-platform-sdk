"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.markdown = void 0;
exports.normalizeMarkdownFormat = normalizeMarkdownFormat;
exports.escapeTelegramMarkdownV2 = escapeTelegramMarkdownV2;
exports.formatMarkdown = formatMarkdown;
exports.formatFor = formatFor;
function normalizeMarkdownFormat(target) {
    const t = String(target == null ? "" : target)
        .trim()
        .toLowerCase();
    if (t === "wa" || t === "whatsapp")
        return "whatsapp";
    if (t === "tg" || t === "telegram")
        return "telegram";
    if (t === "dc" || t === "discord")
        return "discord";
    return "plain";
}
const TG_RESERVED = /[_*\[\]()~`>#+\-=|{}.!\\]/g;
/** Escape plain text for Telegram MarkdownV2. */
function escapeTelegramMarkdownV2(text) {
    return String(text == null ? "" : text).replace(TG_RESERVED, "\\$&");
}
function escapeTelegramCode(code) {
    return code.replace(/[`\\]/g, "\\$&");
}
function escapeTelegramUrl(url) {
    return url.replace(/[)\\]/g, "\\$&");
}
// Inline tokens: code, link, **bold**, __bold__, ~~strike~~, *italic*, _italic_
const INLINE_SOURCE = "`([^`\\n]+)`" +
    "|\\[([^\\]\\n]+)\\]\\(([^)\\s]+)\\)" +
    "|\\*\\*([^*\\n]+)\\*\\*" +
    "|__([^_\\n]+)__" +
    "|~~([^~\\n]+)~~" +
    "|\\*([^*\\n]+)\\*" +
    "|(?<![A-Za-z0-9])_([^_\\n]+)_(?![A-Za-z0-9])";
function wrap(kind, inner, target) {
    if (target === "plain")
        return inner;
    if (kind === "bold")
        return target === "discord" ? `**${inner}**` : `*${inner}*`;
    if (kind === "italic")
        return `_${inner}_`;
    return target === "discord" ? `~~${inner}~~` : `~${inner}~`;
}
function convertInline(raw, target, depth = 0) {
    if (!raw)
        return "";
    const plain = (s) => (target === "telegram" ? escapeTelegramMarkdownV2(s) : s);
    if (depth > 6)
        return plain(raw);
    const re = new RegExp(INLINE_SOURCE, "g");
    let out = "";
    let last = 0;
    let m;
    while ((m = re.exec(raw)) !== null) {
        out += plain(raw.slice(last, m.index));
        last = m.index + m[0].length;
        if (m[1] !== undefined) {
            if (target === "plain")
                out += m[1];
            else
                out += "`" + (target === "telegram" ? escapeTelegramCode(m[1]) : m[1]) + "`";
        }
        else if (m[2] !== undefined) {
            const label = convertInline(m[2], target, depth + 1);
            const url = m[3];
            if (target === "telegram") {
                out += `[${label}](${escapeTelegramUrl(url)})`;
            }
            else if (label === url) {
                out += url;
            }
            else {
                out += `${label} (${url})`;
            }
        }
        else if (m[4] !== undefined || m[5] !== undefined) {
            out += wrap("bold", convertInline(m[4] ?? m[5], target, depth + 1), target);
        }
        else if (m[6] !== undefined) {
            out += wrap("strike", convertInline(m[6], target, depth + 1), target);
        }
        else if (m[7] !== undefined || m[8] !== undefined) {
            out += wrap("italic", convertInline(m[7] ?? m[8], target, depth + 1), target);
        }
    }
    out += plain(raw.slice(last));
    return out;
}
function convertFence(content, target) {
    let lang = "";
    let code = content;
    const nl = content.indexOf("\n");
    if (nl > 0) {
        const first = content.slice(0, nl).trim();
        if (/^[A-Za-z0-9_+.-]+$/.test(first)) {
            lang = first;
            code = content.slice(nl + 1);
        }
    }
    code = code.replace(/\n$/, "");
    if (target === "plain")
        return code;
    if (target === "telegram") {
        return "```" + lang + "\n" + escapeTelegramCode(code) + "\n```";
    }
    if (target === "discord") {
        return "```" + lang + "\n" + code + "\n```";
    }
    // WhatsApp does not support a language tag on its monospace blocks.
    return "```" + code + "```";
}
function convertProse(text, target) {
    return text
        .split("\n")
        .map((line) => {
        const h = /^(#{1,6})\s+(.*)$/.exec(line);
        if (h)
            return wrap("bold", convertInline(h[2], target), target);
        return convertInline(line, target);
    })
        .join("\n");
}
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
function formatMarkdown(input, target = "plain") {
    const t = normalizeMarkdownFormat(target);
    const src = String(input == null ? "" : input).replace(/\r\n?/g, "\n");
    const parts = src.split(/```([\s\S]*?)```/g);
    let out = "";
    for (let i = 0; i < parts.length; i++) {
        out += i % 2 === 0 ? convertProse(parts[i], t) : convertFence(parts[i], t);
    }
    return out;
}
/** Alias for `formatMarkdown`. */
exports.markdown = formatMarkdown;
/** Build a formatter bound to one platform: `const fmt = formatFor("telegram")`. */
function formatFor(platform) {
    const t = normalizeMarkdownFormat(platform);
    return (input) => formatMarkdown(input, t);
}
