"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.AntiDeleteStore = void 0;
exports.trackFromSerialized = trackFromSerialized;
exports.watchAntiDelete = watchAntiDelete;
exports.watchAntiDeleteDiscord = watchAntiDeleteDiscord;
class AntiDeleteStore {
    items = new Map();
    max;
    constructor(max = 500) {
        this.max = max > 0 ? max : 500;
    }
    track(msg) {
        if (!msg || !msg.id)
            return;
        if (!this.items.has(msg.id) && this.items.size >= this.max) {
            const first = this.items.keys().next().value;
            if (first !== undefined)
                this.items.delete(first);
        }
        this.items.set(msg.id, msg);
    }
    resolve(keyOrId) {
        const id = typeof keyOrId === "string" ? keyOrId : keyOrId?.id;
        if (!id)
            return null;
        return this.items.get(String(id)) || null;
    }
    forget(id) {
        return this.items.delete(String(id));
    }
    clear(chat) {
        if (!chat) {
            const n = this.items.size;
            this.items.clear();
            return n;
        }
        let n = 0;
        for (const [id, m] of this.items) {
            if (m.chat === chat) {
                this.items.delete(id);
                n++;
            }
        }
        return n;
    }
    get size() {
        return this.items.size;
    }
}
exports.AntiDeleteStore = AntiDeleteStore;
function trackFromSerialized(m) {
    if (!m || !m.key || !m.key.id)
        return null;
    return {
        id: String(m.key.id),
        chat: String(m.chat || m.key.remoteJid || ""),
        sender: String(m.sender || m.key.participant || ""),
        text: String(m.text || ""),
        mtype: String(m.mtype || ""),
        at: Date.now(),
        raw: m
    };
}
function watchAntiDelete(conn, fn, store = new AntiDeleteStore()) {
    conn.on("import", (payload) => {
        try {
            const tracked = trackFromSerialized(payload && payload.m);
            if (tracked)
                store.track(tracked);
        }
        catch { }
    });
    conn.on("message.delete", (key) => {
        try {
            const stored = store.resolve(key);
            if (stored) {
                store.forget(stored.id);
                fn(stored, key);
            }
        }
        catch { }
    });
    return store;
}
function watchAntiDeleteDiscord(client, fn) {
    client.on("messageDelete", (msg) => {
        try {
            if (!msg || msg.author?.bot)
                return;
            fn({
                id: String(msg.id || ""),
                chat: String(msg.channel?.id || ""),
                author: String(msg.author?.id || ""),
                text: String(msg.content || msg.cleanContent || ""),
                raw: msg
            });
        }
        catch { }
    });
}
