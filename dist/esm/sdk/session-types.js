export const BUILTIN_PLATFORMS = ["whatsapp", "telegram", "discord"];
/** Platform names are used as directory names, so keep them filesystem-safe. */
export const PLATFORM_NAME_RE = /^[a-z][a-z0-9_-]{0,31}$/;
export function isBuiltinPlatform(platform) {
    return BUILTIN_PLATFORMS.includes(platform);
}
export function validatePlatformName(platform) {
    return typeof platform === "string" && PLATFORM_NAME_RE.test(platform);
}
export function qualifySessionId(platform, accountId) {
    return `${platform}:${accountId}`;
}
export function parseSessionId(sessionId) {
    const m = /^([a-z][a-z0-9_-]{0,31}):(.+)$/.exec(String(sessionId));
    if (!m)
        return null;
    // Reject path traversal and other invalid account ids here, so callers can
    // safely use the parsed accountId in filesystem paths.
    if (!validateAccountId(m[2]))
        return null;
    return { platform: m[1], accountId: m[2] };
}
export function validateAccountId(accountId) {
    if (!accountId || typeof accountId !== "string")
        return false;
    if (accountId.length < 1 || accountId.length > 128)
        return false;
    if (accountId === "." || accountId === "..")
        return false;
    // Allow alphanumeric, dash, underscore, dot only
    return /^[A-Za-z0-9._-]+$/.test(accountId);
}
export const VALID_TRANSITIONS = {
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
export function isValidTransition(from, to) {
    const allowed = VALID_TRANSITIONS[from];
    return !!allowed && allowed.includes(to);
}
