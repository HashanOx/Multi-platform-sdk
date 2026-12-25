export const LINK_PATTERNS = [
    /chat\.whatsapp\.com\/[^\s]+/gi,
    /https?:\/\/[^\s]*t\.me\/[^\s]+/gi,
    /https?:\/\/[^\s]*wa\.me\/[^\s]+/gi,
    /https?:\/\/[^\s]*telegram\.me\/[^\s]+/gi
];
export const VRX_T = 5000;
export function isLink(text) {
    if (!text)
        return false;
    const s = String(text);
    return LINK_PATTERNS.some((p) => {
        p.lastIndex = 0;
        return p.test(s);
    });
}
export function isVirtex(text) {
    if (!text)
        return false;
    return String(text).length > VRX_T;
}
export function extractLinks(text) {
    if (!text)
        return [];
    const s = String(text);
    const links = [];
    for (const pattern of LINK_PATTERNS) {
        const matches = s.match(pattern);
        if (matches)
            links.push(...matches);
    }
    return [...new Set(links)];
}
export class AntiDelete {
    recentMessages = new Map();
    MAX_SIZE = 1000;
    store(key, msg) {
        this.recentMessages.set(key, msg);
        if (this.recentMessages.size > this.MAX_SIZE) {
            const firstKey = this.recentMessages.keys().next().value;
            if (firstKey !== undefined)
                this.recentMessages.delete(firstKey);
        }
    }
    get(key) {
        return this.recentMessages.get(key);
    }
    delete(key) {
        this.recentMessages.delete(key);
    }
}
