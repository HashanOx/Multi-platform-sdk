"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.textOf = textOf;
exports.chatTypeOf = chatTypeOf;
/** Extract plain text from the content shapes that `sendMessage` accepts. */
function textOf(content) {
    if (typeof content === "string")
        return content;
    if (content == null)
        return "";
    if (typeof content === "object") {
        const c = content;
        if (typeof c.markdown === "string")
            return c.markdown;
        if (typeof c.text === "string")
            return c.text;
        if (typeof c.caption === "string")
            return c.caption;
    }
    try {
        return String(content);
    }
    catch {
        return "";
    }
}
/** Convert a chat type from platform-specific names to the unified union. */
function chatTypeOf(type) {
    const t = String(type || "").toLowerCase();
    if (t === "private" || t === "dm" || t === "direct")
        return "private";
    if (t === "channel" || t === "newsletter" || t === "announcement")
        return "channel";
    return "group";
}
