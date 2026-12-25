"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.menu = exports.stripMd = exports.splitSmart = exports.sanitize = exports.Esc = exports.Link = exports.Strike = exports.Code = exports.I = exports.B = exports.matcher = exports.texted = exports.toTimeShort = exports.toTime = exports.jsonFmt = exports.jsonFormat = exports.isUrl = exports.levelStats = exports.xpForLevel = exports.role = exports.logFile = exports.toBytes = exports.similarity = exports.greeting = exports.ucword = exports.getSize = exports.formatSize = exports.parseMention = exports.mention = void 0;
exports.delay = delay;
exports.uuid = uuid;
exports.makeId = makeId;
exports.fetchUrl = fetchUrl;
exports.getFile = getFile;
exports.fsExists = fsExists;
const core = __importStar(require("../sdk/core.js"));
const WA = __importStar(require("../sdk/whatsapp.js"));
const text = __importStar(require("../sdk/text.js"));
const menu = __importStar(require("../sdk/menu.js"));
exports.menu = menu;
const node_fs_1 = __importDefault(require("node:fs"));
const node_crypto_1 = require("node:crypto");
const filetype_js_1 = require("../sdk/common/filetype.js");
function delay(ms) {
    return new Promise((r) => setTimeout(r, ms));
}
function uuid() {
    return (0, node_crypto_1.randomUUID)();
}
function makeId(len) {
    const n = len || 8;
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    let out = "";
    for (let i = 0; i < n; i++)
        out += chars[Math.floor(Math.random() * chars.length)];
    return out;
}
const MAX_FETCH_SIZE = 50 * 1024 * 1024; // 50 MB
function isBlockedHost(hostname) {
    let host = String(hostname || "").toLowerCase();
    if (host.startsWith("[") && host.endsWith("]"))
        host = host.slice(1, -1);
    const bare = host.replace(/\.$/, "");
    if (!bare)
        return true;
    if (bare === "localhost" || bare.endsWith(".localhost") || bare.endsWith(".local") || bare.endsWith(".internal"))
        return true;
    if (/^127\./.test(bare) || /^10\./.test(bare) || /^192\.168\./.test(bare) || /^169\.254\./.test(bare) || /^0\./.test(bare))
        return true;
    if (/^172\.(1[6-9]|2[0-9]|3[01])\./.test(bare))
        return true;
    if (/^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\./.test(bare))
        return true;
    if (bare === "::" || bare === "::1" || bare === "::ffff:0.0.0.0")
        return true;
    if (/^f[cd][0-9a-f]{0,2}:/.test(bare) || /^fe[89ab][0-9a-f]:/.test(bare))
        return true;
    if (/^::ffff:/.test(bare))
        return true; // IPv4-mapped IPv6
    return false;
}
function isBlockedUrl(url) {
    try {
        const u = new URL(url);
        if (u.protocol !== "http:" && u.protocol !== "https:")
            return true;
        return isBlockedHost(u.hostname);
    }
    catch {
        return true;
    }
}
async function fetchUrl(url, opts = {}) {
    if (isBlockedUrl(url))
        throw new Error("Fetch blocked: URL must be http/https and not point to a private/internal address.");
    const controller = new AbortController();
    const { timeout: _timeout, ...fetchOpts } = opts;
    const timeoutMs = Number(opts.timeout) || 30000;
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const callerSignal = fetchOpts.signal;
        const signal = callerSignal && typeof AbortSignal.any === "function"
            ? AbortSignal.any([controller.signal, callerSignal])
            : controller.signal;
        const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, ...fetchOpts, signal });
        if (res.url && isBlockedUrl(res.url))
            throw new Error("Fetch blocked: redirected to a private/internal address.");
        if (!res.ok)
            throw new Error("Fetch failed: HTTP " + res.status);
        const contentLength = res.headers.get("content-length");
        if (contentLength && Number(contentLength) > MAX_FETCH_SIZE)
            throw new Error("Fetch blocked: response exceeds 50 MB size limit.");
        const chunks = [];
        let total = 0;
        const reader = res.body?.getReader();
        if (!reader)
            return res;
        while (true) {
            const { done, value } = await reader.read();
            if (done)
                break;
            if (value) {
                total += value.length;
                if (total > MAX_FETCH_SIZE)
                    throw new Error("Fetch blocked: response exceeds 50 MB size limit.");
                chunks.push(value);
            }
        }
        return new Response(Buffer.concat(chunks.map((c) => new Uint8Array(c))), { status: res.status, statusText: res.statusText, headers: res.headers });
    }
    finally {
        clearTimeout(timer);
    }
}
async function getFile(src) {
    let data;
    if (Buffer.isBuffer(src)) {
        data = src;
    }
    else if (typeof src === "string" && /^https?:\/\//.test(src)) {
        const res = await fetchUrl(src);
        data = Buffer.from(await res.arrayBuffer());
    }
    else if (typeof src === "string" && fsExists(src)) {
        data = await node_fs_1.default.promises.readFile(src);
    }
    else {
        throw new Error("getFile: unsupported source.");
    }
    let type = { mime: "application/octet-stream", ext: "bin" };
    try {
        const detected = await (0, filetype_js_1.fileTypeFromBuffer)(data);
        if (detected && detected.mime && detected.ext)
            type = { mime: detected.mime, ext: detected.ext };
    }
    catch { }
    return { data, mime: type.mime, ext: type.ext };
}
function fsExists(p) {
    try {
        return node_fs_1.default.existsSync(p);
    }
    catch {
        return false;
    }
}
exports.mention = WA.mention;
exports.parseMention = core.parseMention;
exports.formatSize = core.formatSize;
exports.getSize = core.formatSize;
exports.ucword = core.ucword;
exports.greeting = core.greeting;
exports.similarity = core.similarity;
exports.toBytes = core.toBytes;
exports.logFile = core.logFile;
exports.role = core.role;
exports.xpForLevel = core.xpForLevel;
exports.levelStats = core.levelStats;
exports.isUrl = core.isUrl;
exports.jsonFormat = core.jsonFormat;
exports.jsonFmt = core.jsonFmt;
exports.toTime = core.toTime;
exports.toTimeShort = core.toTimeShort;
exports.texted = core.texted;
exports.matcher = core.matcher;
exports.B = text.B;
exports.I = text.I;
exports.Code = text.Code;
exports.Strike = text.Strike;
exports.Link = text.Link;
exports.Esc = text.Esc;
exports.sanitize = text.sanitize;
exports.splitSmart = text.splitSmart;
exports.stripMd = text.stripMd;
