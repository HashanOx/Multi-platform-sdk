"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.normInteractive = exports.Buttons = void 0;
exports.buttons = buttons;
const whatsapp_js_1 = require("../sdk/whatsapp.js");
Object.defineProperty(exports, "normInteractive", { enumerable: true, get: function () { return whatsapp_js_1.normInteractive; } });
class Buttons {
    titleText = "";
    subtitleText = "";
    bodyText = "";
    footerText = "";
    overflowLimit = null;
    overflowTitles = { list: "action list", button: "choose action" };
    overflowDividers = [];
    media = null;
    rows = [];
    setTitle(t) {
        this.titleText = String(t || "");
        return this;
    }
    setSubtitle(t) {
        this.subtitleText = String(t || "");
        return this;
    }
    setBody(t) {
        this.bodyText = String(t || "");
        return this;
    }
    setFooter(t) {
        this.footerText = String(t || "");
        return this;
    }
    setImage(src, title) {
        this.media = { image: src, title };
        return this;
    }
    setVideo(src, title) {
        this.media = { video: src, title };
        return this;
    }
    addReply(id, label) {
        this.rows.push({ kind: "reply", id: String(id), label: String(label) });
        return this;
    }
    addUrl(label, url) {
        this.rows.push({ kind: "url", label: String(label), url: String(url) });
        return this;
    }
    addCopy(label, code) {
        this.rows.push({ kind: "copy", label: String(label), code: String(code) });
        return this;
    }
    addCall(label, number) {
        this.rows.push({ kind: "call", label: String(label), number: String(number) });
        return this;
    }
    addList(title, sections) {
        this.rows.push({ kind: "list", label: title, title, sections });
        return this;
    }
    setButtonLimit(limit = 1, opts = {}) {
        this.overflowLimit = Math.max(1, Number(limit) || 1);
        this.overflowTitles = {
            list: opts.listTitle || "action list",
            button: opts.buttonTitle || "choose action"
        };
        const dividers = opts.dividers === "all" ? this.rows.map((_, i) => i + 1) : opts.dividers || [];
        this.overflowDividers = dividers;
        return this;
    }
    toInputs() {
        return this.rows.map((r) => {
            if (r.kind === "url")
                return { url: r.url, text: r.label };
            if (r.kind === "copy")
                return { copy: r.code, text: r.label };
            if (r.kind === "call")
                return { call: r.number, text: r.label };
            if (r.kind === "list")
                return { title: r.title, sections: r.sections };
            return { id: r.id, text: r.label };
        });
    }
    build(platform) {
        const text = this.titleText ? `*${this.titleText}*\n${this.bodyText}` : this.bodyText;
        if (platform === "telegram") {
            const inline_keyboard = this.rows.map((r) => {
                if (r.kind === "url")
                    return [{ text: r.label, url: r.url }];
                return [{ text: r.label, callback_data: r.id || r.label }];
            });
            return { text, reply_markup: { inline_keyboard } };
        }
        if (platform === "discord") {
            const components = [];
            for (let i = 0; i < this.rows.length; i += 5) {
                components.push({
                    type: 1,
                    components: this.rows.slice(i, i + 5).map((r, j) => {
                        const idx = i + j;
                        if (r.kind === "url")
                            return { type: 2, style: 5, label: r.label.slice(0, 80), url: r.url };
                        return { type: 2, style: 1, label: r.label.slice(0, 80), custom_id: r.id || `btn_${idx}` };
                    })
                });
            }
            return { content: text.slice(0, 2000), components };
        }
        return {
            text: this.bodyText,
            title: this.titleText,
            subtitle: this.subtitleText,
            footer: this.footerText,
            media: this.media,
            buttons: this.toInputs()
        };
    }
    async sendWhatsApp(sock, chat, quoted) {
        const media = this.media
            ? {
                ...(this.media.image ? { image: this.media.image } : { video: this.media.video }),
                title: this.media.title || this.titleText
            }
            : null;
        const body = this.titleText && !media ? `*${this.titleText}*\n${this.bodyText}` : this.bodyText;
        const flow = this.overflowLimit
            ? {
                messageParamsJson: JSON.stringify({
                    bottom_sheet: {
                        in_thread_buttons_limit: this.overflowLimit,
                        divider_indices: this.overflowDividers,
                        list_title: this.overflowTitles.list,
                        button_title: this.overflowTitles.button
                    }
                })
            }
            : undefined;
        return (0, whatsapp_js_1.buttons)(sock, chat, body, this.toInputs(), this.footerText || undefined, quoted, media, flow);
    }
    async sendTelegram(ctx) {
        const payload = this.build("telegram");
        const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        const text = this.titleText ? `<b>${esc(this.titleText)}</b>\n${esc(this.bodyText)}` : esc(this.bodyText);
        return ctx.reply(text, { reply_markup: payload.reply_markup, parse_mode: "HTML" });
    }
    async sendDiscord(target) {
        const payload = this.build("discord");
        if (target && typeof target.reply === "function") {
            try {
                return await target.reply(payload);
            }
            catch { }
        }
        return target.send(payload);
    }
}
exports.Buttons = Buttons;
function buttons() {
    return new Buttons();
}
