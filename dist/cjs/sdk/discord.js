"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.icons = icons;
exports.engine = engine;
exports.card = card;
exports.button = button;
exports.actionRow = actionRow;
exports.watch = watch;
exports.clear = clear;
exports.attach = attach;
exports.thumb = thumb;
exports.meter = meter;
exports.clock = clock;
exports.md = md;
exports.chop = chop;
exports.typing = typing;
exports.thinking = thinking;
exports.editReply = editReply;
exports.followUp = followUp;
exports.poll = poll;
exports.ui = ui;
exports.readMsg = readMsg;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const loader_js_1 = require("./loader.js");
let iconsDir = null;
function icons(dir) {
    if (dir !== undefined)
        iconsDir = dir || null;
    return iconsDir;
}
function engine() {
    return (0, loader_js_1.need)("discord.js");
}
function card() {
    return new (engine().EmbedBuilder)();
}
function button(id, label, style) {
    const b = engine();
    return new b.ButtonBuilder()
        .setCustomId(id)
        .setLabel(label)
        .setStyle(style || b.ButtonStyle.Primary);
}
function actionRow(buttons) {
    const r = new (engine().ActionRowBuilder)();
    r.addComponents(...(buttons || []));
    return r;
}
async function watch(msg, filter, ms, onEnd, extra) {
    let endCb = null;
    let opts = {};
    if (typeof onEnd === "function")
        endCb = onEnd;
    else if (onEnd && typeof onEnd === "object")
        opts = onEnd;
    if (typeof extra === "function") {
        if (!opts.collect && !opts.onCollect)
            opts = { ...opts, collect: extra };
    }
    else if (extra && typeof extra === "object")
        opts = { ...opts, ...extra };
    if (!endCb && typeof opts.onEnd === "function")
        endCb = opts.onEnd;
    let collectCb = null;
    if (typeof opts.collect === "function")
        collectCb = opts.collect;
    else if (typeof opts.onCollect === "function")
        collectCb = opts.onCollect;
    const cfg = { filter, time: ms };
    if (opts.componentType !== undefined)
        cfg.componentType = opts.componentType;
    if (opts.max !== undefined)
        cfg.max = opts.max;
    if (opts.idle !== undefined)
        cfg.idle = opts.idle;
    let col;
    try {
        col = msg.createMessageComponentCollector(cfg);
    }
    catch {
        return null;
    }
    if (collectCb)
        col.on("collect", (...args) => {
            try {
                collectCb(...args);
            }
            catch { }
        });
    if (endCb)
        col.on("end", () => {
            try {
                endCb(msg);
            }
            catch { }
        });
    return col;
}
function clear(msg) {
    try {
        msg.edit({ components: [] }).catch(() => { });
    }
    catch { }
}
const iconCache = {};
function attach(name, dir) {
    const d = dir || iconsDir;
    if (!d)
        return [];
    const key = d + "|" + name;
    if (!iconCache[key]) {
        try {
            iconCache[key] = node_fs_1.default.readFileSync(node_path_1.default.join(d, name + ".png"));
        }
        catch {
            return [];
        }
    }
    return [{ attachment: iconCache[key], name: name + ".png" }];
}
function thumb(name, embed, dir) {
    const f = attach(name, dir);
    if (f.length) {
        try {
            embed.setThumbnail("attachment://" + name + ".png");
        }
        catch { }
        return f;
    }
    return [];
}
function meter(cur, max, len) {
    const n = Math.max(0, Math.min(len, Math.round((cur / max) * len)));
    return "[" + "#".repeat(n) + "-".repeat(len - n) + "] " + cur + "/" + max;
}
function clock(ms) {
    const s = Math.ceil(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    if (h > 0)
        return h + "h " + m + "m";
    if (m > 0)
        return m + "m " + (s % 60) + "s";
    return s + "s";
}
function md(src) {
    let s = String(src == null ? "" : src);
    s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_m, p) => "```\n" + String(p).trim() + "\n```");
    s = s.replace(/\\\(([\s\S]+?)\\\)/g, (_m, p) => "`" + String(p).trim() + "`");
    s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_m, p) => "```\n" + String(p).trim() + "\n```");
    s = s.replace(/\[([^\]\n[]+)\]\(\s*\)/g, "$1");
    const balance = (t, token) => {
        let count = 0;
        let idx = 0;
        while ((idx = t.indexOf(token, idx)) !== -1) {
            count++;
            idx += token.length;
        }
        if (count % 2 === 1) {
            const last = t.lastIndexOf(token);
            t = t.slice(0, last) + t.slice(last + token.length);
        }
        return t;
    };
    s = balance(s, "```");
    s = balance(s, "**");
    s = balance(s, "~~");
    s = balance(s, "||");
    s = balance(s, "`");
    return s;
}
function chop(text, maxLength) {
    const s = String(text == null ? "" : text);
    const raw = Number(maxLength);
    const m = raw === Infinity ? Infinity : Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 1900;
    if (s.length <= m)
        return [s];
    const out = [];
    let rest = s;
    while (rest.length > m) {
        out.push(rest.slice(0, m));
        rest = rest.slice(m);
    }
    out.push(rest);
    return out;
}
async function typing(target) {
    try {
        const channel = target && target.channel ? target.channel : target;
        if (channel && channel.sendTyping)
            return await channel.sendTyping().catch(() => { });
    }
    catch { }
    return undefined;
}
async function thinking(interaction, ephemeral) {
    if (!ephemeral)
        return interaction.deferReply({});
    let flags = 1 << 6; // MessageFlags.Ephemeral
    try {
        const b = engine();
        const flag = b && b.MessageFlags ? b.MessageFlags.Ephemeral : undefined;
        if (typeof flag === "number")
            flags = flag;
    }
    catch { }
    return interaction.deferReply({ flags });
}
async function editReply(target, content) {
    return target.editReply(content);
}
async function followUp(target, content) {
    return target.followUp(content);
}
function poll(question, answers, opts = {}) {
    // discord.js v14 takes a plain PollData object in `message.reply({ poll })`.
    const q = typeof question === "string"
        ? { text: question }
        : { ...(question || {}), text: String((question && question.text) || "") };
    const list = (Array.isArray(answers) ? answers : [answers])
        .filter((a) => a !== undefined && a !== null)
        .map((a) => (typeof a === "string" ? { text: a } : { ...a, text: String(a.text ?? "") }))
        .map((a, i) => ({
        answer_id: a.answer_id ?? i + 1,
        poll_media: a.poll_media || { text: a.text }
    }));
    if (!q.text)
        throw new Error("Poll question is required.");
    if (list.length < 1)
        throw new Error("Poll needs at least one answer.");
    const multi = opts.multiselect !== undefined ? opts.multiselect : opts.multi;
    const data = {
        question: { text: q.text },
        answers: list,
        duration: Number(opts.duration) > 0 ? Number(opts.duration) : 24,
        allow_multiselect: !!multi,
        layout_type: opts.layoutType !== undefined ? opts.layoutType : 1
    };
    return data;
}
function ui(opts = {}) {
    if (opts.iconsDir)
        icons(opts.iconsDir);
    const dir = opts.iconsDir;
    return {
        embed: () => card(),
        btn: (id, label, style) => button(id, label, style),
        row: (buttons) => actionRow(buttons),
        collect: (msg, filter, ms, onEnd) => watch(msg, filter, ms, onEnd),
        strip: (msg) => clear(msg),
        file: (name) => attach(name, dir),
        art: (name, embed) => thumb(name, embed, dir),
        bar: (cur, max, len) => meter(cur, max, len),
        chunk: (text, maxLength) => chop(text, maxLength),
        fmtTime: (ms) => clock(ms),
        rich: (src) => md(src)
    };
}
function readMsg(message) {
    const atts = [];
    try {
        const col = message.attachments;
        const list = col ? (col.map ? col.map((a) => a) : [...col.values()]) : [];
        for (const a of list) {
            if (a && a.url)
                atts.push({ url: a.url, contentType: a.contentType || "", name: a.name || "", size: a.size || 0 });
        }
    }
    catch { }
    return {
        platform: "discord",
        chatId: String((message.channel && message.channel.id) || ""),
        guildId: String((message.guild && message.guild.id) || ""),
        userId: String((message.author && message.author.id) || ""),
        username: (message.author && message.author.username) || "User",
        text: String(message.content || ""),
        messageId: message.id || null,
        referenceId: (message.reference && message.reference.messageId) || null,
        attachments: atts,
        raw: message,
        reply: (content) => message.reply(content),
        react: (emoji) => message.react(emoji).catch(() => { }),
        editReply: (content) => (message.edit ? message.edit(content) : Promise.resolve(null)),
        followUp: (content) => message.channel && message.channel.send ? message.channel.send(content) : message.reply(content),
        thread: (name, autoArchive) => {
            if (message.startThread)
                return message.startThread({ name, autoArchiveDuration: autoArchive || 1440 });
            return Promise.resolve(null);
        }
    };
}
