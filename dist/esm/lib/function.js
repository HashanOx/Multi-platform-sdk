import * as core from "../sdk/core.js";
import * as WA from "../sdk/whatsapp.js";
import * as text from "../sdk/text.js";
import * as menu from "../sdk/menu.js";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { fileTypeFromBuffer } from "../sdk/common/filetype.js";
export function delay(ms) {
    return new Promise((r) => setTimeout(r, ms));
}
export function uuid() {
    return randomUUID();
}
export function makeId(len) {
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
export async function fetchUrl(url, opts = {}) {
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
export async function getFile(src) {
    let data;
    if (Buffer.isBuffer(src)) {
        data = src;
    }
    else if (typeof src === "string" && /^https?:\/\//.test(src)) {
        const res = await fetchUrl(src);
        data = Buffer.from(await res.arrayBuffer());
    }
    else if (typeof src === "string" && fsExists(src)) {
        data = await fs.promises.readFile(src);
    }
    else {
        throw new Error("getFile: unsupported source.");
    }
    let type = { mime: "application/octet-stream", ext: "bin" };
    try {
        const detected = await fileTypeFromBuffer(data);
        if (detected && detected.mime && detected.ext)
            type = { mime: detected.mime, ext: detected.ext };
    }
    catch { }
    return { data, mime: type.mime, ext: type.ext };
}
export function fsExists(p) {
    try {
        return fs.existsSync(p);
    }
    catch {
        return false;
    }
}
export const mention = WA.mention;
export const parseMention = core.parseMention;
export const formatSize = core.formatSize;
export const getSize = core.formatSize;
export const ucword = core.ucword;
export const greeting = core.greeting;
export const similarity = core.similarity;
export const toBytes = core.toBytes;
export const logFile = core.logFile;
export const role = core.role;
export const xpForLevel = core.xpForLevel;
export const levelStats = core.levelStats;
export const isUrl = core.isUrl;
export const jsonFormat = core.jsonFormat;
export const jsonFmt = core.jsonFmt;
export const toTime = core.toTime;
export const toTimeShort = core.toTimeShort;
export const texted = core.texted;
export const matcher = core.matcher;
export const B = text.B;
export const I = text.I;
export const Code = text.Code;
export const Strike = text.Strike;
export const Link = text.Link;
export const Esc = text.Esc;
export const sanitize = text.sanitize;
export const splitSmart = text.splitSmart;
export const stripMd = text.stripMd;
export { menu };
