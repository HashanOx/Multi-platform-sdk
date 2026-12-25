"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.TG_CALLBACK_MAX = exports.TG_TEXT_MAX = exports.TG_CAPTION_MAX = exports.TG_URL_PHOTO_MAX = exports.TG_PHOTO_MAX = exports.TG_UPLOAD_MAX = exports.TG_DOWNLOAD_MAX = exports.code = exports.quote = exports.underline = exports.strike = exports.mono = exports.italic = exports.bold = exports._status = exports._emoji = void 0;
exports.emoji = emoji;
exports.status = status;
exports.sec = sec;
exports.panel = panel;
exports.texted = texted;
exports.jsonFmt = jsonFmt;
exports.toTime = toTime;
exports.list = list;
exports.matcher = matcher;
exports.pad = pad;
exports.cap = cap;
exports.ucword = ucword;
exports.greeting = greeting;
exports.similarity = similarity;
exports.toBytes = toBytes;
exports.logFile = logFile;
exports.role = role;
exports.xpForLevel = xpForLevel;
exports.levelStats = levelStats;
exports.example = example;
exports.toDate = toDate;
exports.timeReverse = timeReverse;
exports.formatNumber = formatNumber;
exports.isUrl = isUrl;
exports.jsonFormat = jsonFormat;
exports.styled = styled;
exports.spaced = spaced;
exports.esc = esc;
exports.userCard = userCard;
exports.toTimeShort = toTimeShort;
exports.formatSize = formatSize;
exports.isNumber = isNumber;
exports.getRandom = getRandom;
exports.generateLink = generateLink;
exports.socmed = socmed;
exports.parseMention = parseMention;
exports.sizeLimit = sizeLimit;
const node_fs_1 = __importDefault(require("node:fs"));
exports._emoji = {
    owner: "👑",
    premium: "💎",
    group: "👥",
    admin: "🛡️",
    botadmin: "🤖",
    private: "🔒",
    banned: "⛔",
    limit: "⚠️",
    reg: "📝",
    nsfw: "🔞",
    cooldown: "",
    error: "❗",
    success: "✅",
    info: "ℹ️",
    warn: "🚩",
    done: "🚀"
};
exports._status = {
    owner: "Only the owner can use this feature.",
    premium: "This feature is for premium users only.",
    group: "This feature can only be used in groups.",
    admin: "This feature is for group admins only.",
    botadmin: "I need to be an admin to use this feature.",
    private: "This feature can only be used in private chats.",
    banned: "You have been banned from using the bot.",
    limit: "You reached the daily limit. It resets at midnight.",
    reg: "You must register first to use this feature.",
    nsfw: "This feature is marked 18+.",
    cooldown: "Slow down! Wait a moment before using this feature again.",
    error: "Something went wrong, try again later."
};
function emoji(key) {
    return exports._emoji[key] || "";
}
function status(key, custom) {
    const text = custom || exports._status[key] || exports._status.error;
    return exports._emoji[key] ? exports._emoji[key] + " " + text : text;
}
function sec(title) {
    return "\n──── " + title + " ────\n";
}
function panel(title, lines, empty) {
    const body = list(lines, empty);
    return title ? sec(title) + body : body;
}
function texted(style, text) {
    const s = String(text == null ? "" : text);
    switch (style) {
        case "bold":
            return "*" + s + "*";
        case "italic":
            return "_" + s + "_";
        case "mono":
            return "`" + s + "`";
        case "strike":
            return "~" + s + "~";
        case "underline":
            return "__" + s + "__";
        case "quote":
            return "> " + s;
        case "code":
            return "```\n" + s + "\n```";
        default:
            return s;
    }
}
function jsonFmt(obj) {
    try {
        return JSON.stringify(obj, null, 2);
    }
    catch {
        return String(obj);
    }
}
function toTime(ms) {
    const s = Math.floor(ms / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const parts = [];
    if (d)
        parts.push(d + " day" + (d > 1 ? "s" : ""));
    if (h)
        parts.push(h + " hour" + (h > 1 ? "s" : ""));
    if (m)
        parts.push(m + " minute" + (m > 1 ? "s" : ""));
    if (sec || !parts.length)
        parts.push(sec + " second" + (sec !== 1 ? "s" : ""));
    return parts.join(", ");
}
function list(items, empty) {
    if (!items || !items.length)
        return empty || "_Nothing here._";
    return items.map((v, i) => "`" + (i + 1) + ".` " + v).join("\n");
}
function matcher(input, commands) {
    const results = [];
    for (const cmd of commands) {
        const c = String(cmd);
        let accuracy;
        if (input === c) {
            accuracy = 100;
        }
        else if (c.startsWith(input)) {
            accuracy = 80;
        }
        else if (c.includes(input)) {
            accuracy = 70;
        }
        else {
            const ic = input.split("");
            const cc = c.split("");
            let matches = 0;
            for (const ch of ic) {
                if (cc.includes(ch))
                    matches++;
            }
            accuracy = Math.round((matches / Math.max(ic.length, cc.length)) * 60);
        }
        if (accuracy >= 60)
            results.push({ string: c, accuracy });
    }
    return results.sort((a, b) => b.accuracy - a.accuracy);
}
function pad(n, len = 2) {
    return String(n).padStart(len, "0");
}
function cap(text) {
    const s = String(text || "");
    return s.charAt(0).toUpperCase() + s.slice(1);
}
function ucword(text) {
    return String(text || "")
        .split(/\s+/)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
}
function greeting(hour, lang) {
    const h = hour === undefined ? new Date().getHours() : Number(hour);
    if (String(lang || "")
        .toLowerCase()
        .startsWith("en")) {
        if (h >= 18)
            return "Good Night";
        if (h >= 11)
            return "Good Afternoon";
        if (h >= 4)
            return "Good Morning";
        return "Good Night";
    }
    if (h >= 3 && h < 10)
        return "Selamat pagi";
    if (h >= 10 && h < 15)
        return "Selamat siang";
    if (h >= 15 && h < 18)
        return "Selamat sore";
    return "Selamat malam";
}
const SIMILARITY_MAX_LEN = 512;
function similarity(str1, str2) {
    if (!str1 || !str2)
        return 0;
    const a = String(str1).toLowerCase().trim().slice(0, SIMILARITY_MAX_LEN);
    const b = String(str2).toLowerCase().trim().slice(0, SIMILARITY_MAX_LEN);
    if (a === b)
        return 1;
    const pairs = (s) => {
        const res = [];
        for (let i = 0; i < s.length - 1; i++)
            res.push(s.slice(i, i + 2));
        return res;
    };
    const pairs1 = pairs(a);
    const pairs2 = pairs(b);
    const union = pairs1.length + pairs2.length;
    if (!union)
        return 0;
    const counts = new Map();
    for (const p of pairs2)
        counts.set(p, (counts.get(p) || 0) + 1);
    let hits = 0;
    for (const p of pairs1) {
        const c = counts.get(p);
        if (c) {
            hits++;
            counts.set(p, c - 1);
        }
    }
    return (2 * hits) / union;
}
function toBytes(str) {
    const m = String(str == null ? "" : str)
        .trim()
        .match(/^([\d.]+)\s*([kmgt]?b?)?$/i);
    if (!m)
        return 0;
    const n = parseFloat(m[1]);
    const unit = (m[2] || "").toLowerCase();
    const mult = unit.startsWith("t")
        ? 1099511627776
        : unit.startsWith("g")
            ? 1073741824
            : unit.startsWith("m")
                ? 1048576
                : unit.startsWith("k")
                    ? 1024
                    : 1;
    return Math.floor(n * mult);
}
function logFile(msg, file) {
    try {
        node_fs_1.default.appendFileSync(file || "./error.log", `[${new Date().toISOString()}] ${String(msg == null ? "" : msg)}\n`);
        return true;
    }
    catch {
        return false;
    }
}
const ROLES = [
    ["Warrior", 0],
    ["Paladin", 20],
    ["Sorcerer", 40],
    ["Ranger", 60],
    ["Mage", 80],
    ["Cleric", 100],
    ["Thief", 120],
    ["Assassin", 140],
    ["Monk", 160],
    ["Bard", 180],
    ["Necromancer", 200],
    ["Warlock", 220],
    ["Wizard", 240],
    ["Sage", 260],
    ["Priest", 280],
    ["Rogue", 300],
    ["Brawler", 320],
    ["Archer", 340],
    ["Sniper", 360],
    ["Ninja", 380],
    ["Samurai", 400],
    ["Berserker", 420],
    ["Legend", 440],
    ["Champion", 460],
    ["Grandmaster", 480],
    ["Elder", 500],
    ["Immortal", 520],
    ["Nephalem", 540],
    ["Eternal", 560],
    ["Neptune", 580],
    ["Pluto", 600],
    ["Eris", 620],
    ["Ascension", 640],
    ["Elysium", 660],
    ["Ether", 680],
    ["Gaea", 700],
    ["Hades", 720],
    ["Heimdall", 740],
    ["Hyperion", 760],
    ["Iris", 780],
    ["Jupiter", 800],
    ["Kronos", 820],
    ["Lilith", 840],
    ["Maelstrom", 860],
    ["Nova", 880],
    ["Odin", 900],
    ["Osiris", 920],
    ["Poseidon", 940],
    ["Ragnarok", 960],
    ["Saturn", 980],
    ["Titan", 1000],
    ["Uranus", 1020],
    ["Venus", 1040],
    ["Zeus", 1060]
];
function role(level) {
    const n = parseInt(String(level));
    if (isNaN(n))
        return { name: "", level: "" };
    const numerals = ["", "I", "II", "III", "IV", "V"];
    let out = { name: "Warrior V", level: 0 };
    for (const [name, base] of ROLES) {
        for (let tier = 5; tier >= 1; tier--) {
            const at = base + (5 - tier) * 4;
            if (n >= at)
                out = { name: `${name} ${numerals[tier]}`, level: at };
        }
    }
    return out;
}
function xpForLevel(level) {
    const n = Math.max(0, Math.floor(Number(level) || 0));
    return 50 * n * (n + 1);
}
function levelStats(xp) {
    const raw = Number(xp);
    const total = Number.isFinite(raw) ? Math.max(0, Math.floor(raw)) : 0;
    let level = 0;
    if (total > 0) {
        // Invert xpForLevel(n) = 50n(n+1) so non-finite/huge inputs cannot make
        // the linear scan loop forever.
        const estimate = Math.floor((Math.sqrt(1 + total / 12.5) - 1) / 2);
        if (Number.isFinite(estimate) && estimate > 0) {
            level = estimate;
            if (Number.isSafeInteger(total)) {
                while (xpForLevel(level + 1) <= total)
                    level++;
                while (level > 0 && xpForLevel(level) > total)
                    level--;
            }
        }
    }
    const cur = xpForLevel(level);
    const next = xpForLevel(level + 1);
    return {
        level,
        role: role(level > 1076 ? 1076 : level),
        curXp: Math.max(0, total - cur),
        nextXp: Math.max(0, next - cur),
        progress: next > cur ? Math.min(1, Math.max(0, (total - cur) / (next - cur))) : 1
    };
}
function example(isPrefix, command, botname) {
    if (!isPrefix || !command)
        return "";
    return "Example: " + isPrefix + command + " " + botname;
}
function toDate(ms) {
    const n = Number(ms);
    if (!isFinite(n) || n <= 0)
        return "Just now";
    const elapsed = n > 1e11 ? Date.now() - n : n;
    if (elapsed <= 0)
        return "Just now";
    const s = Math.floor(elapsed / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const parts = [];
    if (d)
        parts.push(d + " day" + (d > 1 ? "s" : ""));
    if (h)
        parts.push(h + " hour" + (h > 1 ? "s" : ""));
    if (m)
        parts.push(m + " minute" + (m > 1 ? "s" : ""));
    if (sec || !parts.length)
        parts.push(sec + " second" + (sec !== 1 ? "s" : ""));
    return parts.join(" ") + " ago";
}
function timeReverse(ms) {
    const n = Number(ms);
    if (!isFinite(n) || n <= 0)
        return "0 seconds";
    const s = Math.floor(n / 1000);
    const d = Math.floor(s / 86400);
    const h = Math.floor((s % 86400) / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const parts = [];
    if (d)
        parts.push(d + " day" + (d > 1 ? "s" : ""));
    if (h)
        parts.push(h + " hour" + (h > 1 ? "s" : ""));
    if (m)
        parts.push(m + " minute" + (m > 1 ? "s" : ""));
    if (sec || !parts.length)
        parts.push(sec + " second" + (sec !== 1 ? "s" : ""));
    return parts.join(" ");
}
function formatNumber(n) {
    const num = Number(n);
    if (n == null || isNaN(num))
        return String(n == null ? "0" : n);
    try {
        return num.toLocaleString("id-ID");
    }
    catch {
        return new Intl.NumberFormat("id-ID").format(num);
    }
}
function isUrl(str) {
    return /https?:\/\/[^\s]+/i.test(String(str || ""));
}
function jsonFormat(err) {
    if (err instanceof Error) {
        return "Type: " + err.name + "\nMessage: " + err.message + "\nStack: " + err.stack;
    }
    return jsonFmt(err);
}
const _style = {
    whatsapp: {
        bold: (s) => "*" + s + "*",
        italic: (s) => "_" + s + "_",
        mono: (s) => "`" + s + "`",
        strike: (s) => "~" + s + "~",
        underline: (s) => "__" + s + "__",
        quote: (s) => "> " + s,
        code: (s) => "```\n" + s + "\n```"
    },
    telegram: {
        bold: (s) => "<b>" + s + "</b>",
        italic: (s) => "<i>" + s + "</i>",
        mono: (s) => "<code>" + s + "</code>",
        strike: (s) => "<s>" + s + "</s>",
        underline: (s) => "<u>" + s + "</u>",
        quote: (s) => "<blockquote>" + s + "</blockquote>",
        code: (s) => "<pre>" + s + "</pre>"
    },
    discord: {
        bold: (s) => "**" + s + "**",
        italic: (s) => "*" + s + "*",
        mono: (s) => "`" + s + "`",
        strike: (s) => "~~" + s + "~~",
        underline: (s) => "__" + s + "__",
        quote: (s) => "> " + s,
        code: (s) => "```\n" + s + "\n```",
        spoiler: (s) => "||" + s + "||"
    }
};
function styled(platform, style, text) {
    const k = String(platform || "").toLowerCase();
    const name = k === "whatsapp" || k === "wa" ? "whatsapp" : k === "telegram" || k === "tg" ? "telegram" : "discord";
    const p = _style[name] || _style.whatsapp;
    const fn = p[style] || ((s) => String(s));
    return fn(String(text == null ? "" : text));
}
function mksty(style) {
    const f = ((s) => styled("whatsapp", style, s));
    f.whatsapp = (s) => styled("whatsapp", style, s);
    f.telegram = (s) => styled("telegram", style, s);
    f.discord = (s) => styled("discord", style, s);
    f.wa = f.whatsapp;
    f.tg = f.telegram;
    f.dc = f.discord;
    return f;
}
exports.bold = mksty("bold");
exports.italic = mksty("italic");
exports.mono = mksty("mono");
exports.strike = mksty("strike");
exports.underline = mksty("underline");
exports.quote = mksty("quote");
exports.code = mksty("code");
function spaced(title) {
    return String(title || "")
        .split("")
        .join(" ");
}
function esc(text) {
    return String(text == null ? "" : text)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}
function userCard(platform, d = {}) {
    const B = (s) => styled(platform, "bold", s);
    const E = platform === "telegram" || platform === "tg" ? esc : (s) => s;
    const mark = (v) => (v ? "√" : "×");
    const row = (k, v) => "\t◦  " + B(k) + " : " + (v == null || v === "" ? "-" : E(v));
    const L = [];
    L.push("乂  " + B(spaced("USER-PROFILE")));
    L.push("");
    if (d.name !== undefined)
        L.push(row("Name", d.name));
    if (d.id !== undefined)
        L.push(row("ID", d.id));
    if (d.username !== undefined)
        L.push(row("Username", d.username));
    if (d.limit !== undefined)
        L.push(row("Limit", d.limit));
    if (d.hit !== undefined)
        L.push(row("Hitstat", d.hit));
    if (d.exp !== undefined)
        L.push(row("Exp", d.exp));
    if (d.money !== undefined)
        L.push(row("Money", d.money));
    if (d.warning !== undefined)
        L.push(row("Warning", d.warning));
    if (d.accountCreated !== undefined)
        L.push(row("Created", d.accountCreated));
    if (d.joined !== undefined)
        L.push(row("Joined", d.joined));
    if (d.lastseen !== undefined)
        L.push(row("Last Seen", d.lastseen));
    L.push("");
    L.push("乂  " + B(spaced("USER-STATUS")));
    L.push("");
    if (d.blocked !== undefined)
        L.push(row("Blocked", mark(d.blocked)));
    if (d.banned !== undefined)
        L.push(row("Banned", typeof d.banned === "string" ? d.banned : mark(d.banned)));
    if (d.bot !== undefined)
        L.push(row("Bot", mark(d.bot)));
    if (d.registered !== undefined)
        L.push(row("Registered", mark(d.registered)));
    if (d.usePrivate !== undefined)
        L.push(row("Use In Private", mark(d.usePrivate)));
    if (d.premium !== undefined)
        L.push(row("Premium", mark(d.premium)));
    if (d.expired !== undefined)
        L.push(row("Expired", d.expired));
    if (d.footer) {
        L.push("");
        L.push(platform === "telegram" || platform === "tg" ? esc(d.footer) : d.footer);
    }
    return L.join("\n");
}
function toTimeShort(ms) {
    const s = Math.floor(Number(ms) / 1000);
    if (!isFinite(s) || s < 0)
        return "0s";
    const m = Math.floor(s / 60);
    const h = Math.floor(m / 60);
    const d = Math.floor(h / 24);
    if (d > 0)
        return `${d}d ${h % 24}h ${m % 60}m`;
    if (h > 0)
        return `${h}h ${m % 60}m`;
    if (m > 0)
        return `${m}m ${s % 60}s`;
    return `${s}s`;
}
function formatSize(size) {
    const n = Number(size);
    if (!isFinite(n) || n < 0)
        return "";
    if (n === 0)
        return "0.0B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
    return `${(n / Math.pow(1024, i)).toFixed(1)}${units[i]}`;
}
function isNumber(x) {
    if (typeof x === "number")
        return !isNaN(x);
    if (typeof x !== "string" || !x.trim())
        return false;
    return !isNaN(Number(x));
}
function getRandom(list) {
    if (Array.isArray(list) || typeof list === "string")
        return list[Math.floor(Math.random() * list.length)];
    return Math.floor(Math.random() * Number(list));
}
function generateLink(text) {
    return String(text || "").match(/https?:\/\/[^\s]+/gi) || [];
}
function socmed(url) {
    return [
        /tiktok\.com/,
        /instagram\.com/,
        /facebook\.com/,
        /fb\.watch/,
        /twitter\.com/,
        /x\.com/,
        /youtube\.com/,
        /youtu\.be/,
        /pinterest\.com/,
        /pin\.it/,
        /mediafire\.com/
    ].some((p) => p.test(String(url || "")));
}
function parseMention(text = "", suffix = "@s.whatsapp.net") {
    if (!text || typeof text !== "string")
        return [];
    return [...text.matchAll(/@([0-9]{5,16}|0)/g)].map((v) => v[1] + suffix);
}
function sizeLimit(size, maxMB) {
    const max = Number(maxMB);
    if (typeof size === "number" && isFinite(size)) {
        const mb = size / (1024 * 1024);
        return { oversize: mb > max, size: `${parseFloat(mb.toFixed(1))}MB`, bytes: size };
    }
    const upperStr = String(size ?? "")
        .toUpperCase()
        .trim();
    if (!upperStr)
        return { oversize: true };
    if (/G(B)?|T(B)?/.test(upperStr))
        return { oversize: true };
    const num = parseFloat(upperStr.replace(/MB|M|KB|K|B/gi, "").trim());
    if (isNaN(num))
        return { oversize: true };
    let mb = num;
    if (/K(B)?/.test(upperStr))
        mb = num / 1024;
    else if (!/M(B)?/.test(upperStr))
        mb = num / (1024 * 1024);
    return { oversize: mb > max, size: `${parseFloat(mb.toFixed(1))}MB`, bytes: Math.round(mb * 1024 * 1024) };
}
exports.TG_DOWNLOAD_MAX = 20971520;
exports.TG_UPLOAD_MAX = 52400000;
exports.TG_PHOTO_MAX = 10485760;
exports.TG_URL_PHOTO_MAX = 5242880;
exports.TG_CAPTION_MAX = 1024;
exports.TG_TEXT_MAX = 4096;
exports.TG_CALLBACK_MAX = 64;
