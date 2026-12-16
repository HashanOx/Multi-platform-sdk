import * as core from "../sdk/core.js";
import * as WA from "../sdk/whatsapp.js";
import * as text from "../sdk/text.js";
import * as menu from "../sdk/menu.js";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import { need } from "../sdk/loader.js";

export function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

export function uuid(): string {
  return randomUUID();
}

export function makeId(len?: number): string {
  const n = len || 8;
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < n; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

const MAX_FETCH_SIZE = 50 * 1024 * 1024; // 50 MB

const PRIVATE_IP_RANGES: RegExp[] = [
  /^127\./, /^10\./, /^172\.(1[6-9]|2[0-9]|3[01])\./, /^192\.168\./,
  /^169\.254\./, /^::1$/, /^fc00:/, /^fd00:/, /^fe80:/
];

function isBlockedUrl(url: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "http:" && u.protocol !== "https:") return true;
    const host = u.hostname;
    for (const re of PRIVATE_IP_RANGES) if (re.test(host)) return true;
    return false;
  } catch {
    return true;
  }
}

export async function fetchUrl(url: string, opts: RequestInit = {}): Promise<Response> {
  if (isBlockedUrl(url)) throw new Error("Fetch blocked: URL must be http/https and not point to a private/internal address.");
  const controller = new AbortController();
  const timeoutMs = Number((opts as any).timeout) || 30000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, Object.assign({ headers: { "User-Agent": "Mozilla/5.0" }, signal: controller.signal }, opts || {}));
    if (!res.ok) throw new Error("Fetch failed: HTTP " + res.status);
    const contentLength = res.headers.get("content-length");
    if (contentLength && Number(contentLength) > MAX_FETCH_SIZE) throw new Error("Fetch blocked: response exceeds 50 MB size limit.");
    const chunks: Uint8Array[] = [];
    let total = 0;
    const reader = res.body?.getReader();
    if (!reader) return res;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.length;
        if (total > MAX_FETCH_SIZE) throw new Error("Fetch blocked: response exceeds 50 MB size limit.");
        chunks.push(value);
      }
    }
    return new Response(Buffer.concat(chunks.map((c) => new Uint8Array(c))), { status: res.status, statusText: res.statusText, headers: res.headers as unknown as HeadersInit });
  } finally {
    clearTimeout(timer);
  }
}

export interface FileInfo {
  data: Buffer;
  mime: string;
  ext: string;
}

export async function getFile(src: unknown): Promise<FileInfo> {
  let data: Buffer;
  if (Buffer.isBuffer(src)) {
    data = src;
  } else if (typeof src === "string" && /^https?:\/\//.test(src)) {
    const res = await fetchUrl(src);
    data = Buffer.from(await res.arrayBuffer());
  } else if (typeof src === "string" && fsExists(src)) {
    data = await fs.promises.readFile(src);
  } else {
    throw new Error("getFile: unsupported source.");
  }
  let type = { mime: "application/octet-stream", ext: "bin" };
  try {
    const FileType = need("file-type");
    type = (await FileType.fromBuffer(data)) || type;
  } catch {  }
  return { data, mime: type.mime, ext: type.ext };
}

export function fsExists(p: string): boolean {
  try {
    return fs.existsSync(p);
  } catch {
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
