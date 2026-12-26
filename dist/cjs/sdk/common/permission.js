"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.Notifier = void 0;
exports.getPermission = getPermission;
exports.isOwner = isOwner;
exports.isPremium = isPremium;
exports.isAdmin = isAdmin;
exports.isBotAdmin = isBotAdmin;
class Notifier {
    sock;
    ownerJid;
    queue = [];
    sending = false;
    constructor(sock, ownerJid) {
        this.sock = sock;
        this.ownerJid = ownerJid;
    }
    async send(text) {
        if (!this.ownerJid || !this.sock)
            return;
        this.queue.push(text);
        if (!this.sending)
            void this.process();
    }
    async process() {
        this.sending = true;
        while (this.queue.length > 0) {
            const msg = this.queue.shift();
            try {
                await this.sock?.sendMessage?.(this.ownerJid, { text: msg });
            }
            catch { }
            await new Promise((resolve) => {
                const timer = setTimeout(resolve, 1000);
                if (typeof timer.unref === "function")
                    timer.unref();
            });
        }
        this.sending = false;
    }
}
exports.Notifier = Notifier;
function normList(list) {
    return (list || []).map((x) => String(x).split("@")[0]);
}
function bareId(value) {
    return String(value || "")
        .split("@")[0]
        .split(":")[0];
}
function getPermission(sender, opts = {}) {
    const num = bareId(sender);
    if (opts.ownerJid && (sender === opts.ownerJid || num === bareId(opts.ownerJid)))
        return "owner";
    const owners = normList(opts.owners).map(bareId);
    if (owners.includes(num) || owners.includes(String(sender)))
        return "owner";
    if (normList(opts.premium).map(bareId).includes(num))
        return "premium";
    if (normList(opts.admins).map(bareId).includes(num))
        return "admin";
    const users = opts.db && opts.db.users;
    const rec = users ? users[String(sender)] || users[num] : undefined;
    if (rec && rec.premium)
        return "premium";
    if (rec && rec.admin)
        return "admin";
    return "user";
}
function isOwner(sender, opts = {}) {
    return getPermission(sender, opts) === "owner";
}
function isPremium(sender, opts = {}) {
    const perm = getPermission(sender, opts);
    return perm === "owner" || perm === "premium";
}
function isAdmin(sender, groupMetadata) {
    if (!groupMetadata?.participants)
        return false;
    const senderJid = String(sender).replace(/:\d+/, "");
    return groupMetadata.participants.some((p) => {
        const pJid = p.id?.replace(/:\d+/, "") || "";
        return (pJid === senderJid || p.id === sender) && !!p.admin;
    });
}
function isBotAdmin(groupMetadata, sock) {
    if (!groupMetadata?.participants)
        return false;
    const botJid = sock?.user?.id?.replace(/:\d+/, "") || "";
    return groupMetadata.participants.some((p) => {
        const pJid = p.id?.replace(/:\d+/, "") || "";
        return (pJid === botJid || p.id === sock?.user?.id) && !!p.admin;
    });
}
